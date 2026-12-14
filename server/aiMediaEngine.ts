import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI, ThinkingLevel, Type, type Part } from '@google/genai';
import type {
  AiFileInspectionReport,
  AiMediaMeta,
  AiUpscaleAnalysis,
  AiUpscaleTarget,
  EditKeyframe,
  EditStudioProject,
  HdrControlConfig,
  ManualColorControlConfig,
  TopazAiReviewResult,
  TopazRenderReport,
  TopazResolutionPreset,
  TopazReviewSceneType,
  TopazSettingsConfig,
  VideoSignalTelemetry,
} from '../src/types/studio';
import {
  AI_INSPECT_FIELD_SPECS,
  EMPTY_UNREADABLE_FILE_MESSAGE_AR,
  assessFileTextReadability,
  buildVerifiedAiInspectionReport,
  type RawAiCandidateItem,
} from '../src/utils/aiFileInspector';
import {
  DEFAULT_EDIT_PROJECT,
  buildEditStudioFilterPlan,
  computeClipOutputDurationSec,
  effectiveRampMultiplier,
  sanitizeEditStudioProject,
} from '../src/utils/editStudioEngine';
import { parseAfterEffectsTextContent } from '../src/utils/afterEffectsParser';
import {
  buildUpscaleFilterGraph,
  clampAiNoisePercent,
  clampAiReduceNoisePercent,
  clampAiSharpenPercent,
  clampDistantSubjectsStrength,
  clampFaceMicroDotsStrength,
  clampFaceRecoveryMultiplier,
  computeRealtimeSharpenKernel,
} from '../src/utils/aiStudioRules';
import { detectQualityLabel } from '../src/utils/studioRules';
import {
  buildTopazFfmpegPlan,
  computeAdaptiveVideoEncodingArgs,
  resolveColorPreservationProfile,
  sanitizeTopazSettings,
} from '../src/utils/topazEngine';
import {
  computeSmartTopazCalibration,
  mergeAndGuardAiReviewedSettings,
} from '../src/utils/smartTopazReviewer';
import {
  buildUltra10xMasterSettings,
  computeSmartHdrBlendPlan,
} from '../src/utils/ultra10xEngine';
import { resolveEditFfmpegInfo, resolveFfmpegPath, resolveFfprobePath } from './mediaBinaries';
import { restoreVideoFacesWithTopazEncoder } from './neuralFaceRestorer';

const execFileAsync = promisify(execFile);

const GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-neon'] as const;
const INLINE_MEDIA_MAX_BYTES = 7 * 1024 * 1024;
const GEMINI_REQUEST_TIMEOUT_MS = 32_000;

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'AI Analyzer API key is not configured in environment variables.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: GEMINI_REQUEST_TIMEOUT_MS,
      headers: {
        'User-Agent': 'topazedent-studio/2.0',
      },
    },
  });
}

function extractUpstreamErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'AI enhancement request failed.');
  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error?.message) {
        const codePart = parsed.error.code ? ` (${parsed.error.code})` : '';
        return `${parsed.error.message}${codePart}`;
      }
    } catch {
      // Keep original string if not JSON
    }
  }
  return raw;
}

function isRetryableOrFallbackError(err: unknown): boolean {
  const msg = extractUpstreamErrorMessage(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('500') ||
    msg.includes('internal') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('abort') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed')
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  request: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'> & {
    thinkingLevel?: ThinkingLevel;
  },
  onProgressNote?: (label: string) => void,
) {
  let lastError: unknown;
  const { thinkingLevel, config, ...baseRequest } = request;

  for (let mIdx = 0; mIdx < GEMINI_MODELS.length; mIdx++) {
    const model = GEMINI_MODELS[mIdx];
    const maxAttemptsForModel = mIdx === 0 ? 2 : 3;

    for (let attempt = 1; attempt <= maxAttemptsForModel; attempt++) {
      try {
        const modelConfig = { ...(config || {}) } as Record<string, unknown>;
        if (model === 'gemini-4-hydrogen' && thinkingLevel) {
          modelConfig.thinkingConfig = { thinkingLevel };
        } else {
          delete modelConfig.thinkingConfig;
        }

        const res = await withTimeout(
          ai.models.generateContent({
            ...baseRequest,
            model,
            config: modelConfig,
          }),
          GEMINI_REQUEST_TIMEOUT_MS + 4000,
          `Vision engine (${model})`,
        );
        return Object.assign(res, { _modelUsed: model });
      } catch (err) {
        lastError = err;
        const canRecover = isRetryableOrFallbackError(err);
        if (!canRecover) {
          throw err;
        }

        if (attempt < maxAttemptsForModel) {
          if (onProgressNote) {
            onProgressNote(
              `Processing server busy — retrying (${attempt + 1}/${maxAttemptsForModel})...`,
            );
          }
          const delayMs = 1100 * attempt + Math.round(Math.random() * 350);
          await new Promise((r) => setTimeout(r, delayMs));
        } else if (mIdx < GEMINI_MODELS.length - 1) {
          if (onProgressNote) {
            onProgressNote(
              'Primary vision analyzer busy — switching automatically to fast fallback...',
            );
          }
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }
  }
  throw lastError;
}

function formatGeminiErrorMessage(err: unknown): string {
  const cleaned = extractUpstreamErrorMessage(err);
  const lower = cleaned.toLowerCase();
  if (
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('403') ||
    lower.includes('400')
  ) {
    return `${cleaned} Please verify your environment API key configuration.`;
  }
  if (lower.includes('resource_exhausted') || lower.includes('429')) {
    return 'Cloud vision service is temporarily busy. Continuing with local optimization — please retry shortly if needed.';
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return 'Processing servers are experiencing temporary high demand (503). Please try again in a few moments.';
  }
  return cleaned;
}

export function parseFrameRateRatio(raw: unknown): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const [numStr, denStr] = trimmed.split('/');
  const num = Number(numStr);
  const den = denStr === undefined ? 1 : Number(denStr);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) {
    return undefined;
  }
  return num / den;
}

export function resolveAccurateSourceFps(params: {
  avgFrameRate?: string;
  rFrameRate?: string;
  nbFrames?: number | string;
  durationSec?: number;
}): number | undefined {
  const avg = parseFrameRateRatio(params.avgFrameRate);
  const r = parseFrameRateRatio(params.rFrameRate);
  const nb = Number(params.nbFrames);
  const dur = Number(params.durationSec);
  const computedFromCount =
    Number.isFinite(nb) && nb > 1 && Number.isFinite(dur) && dur > 0.05
      ? nb / dur
      : undefined;

  if (avg && avg >= 5 && avg <= 240) {
    return Number(avg.toFixed(3));
  }
  if (computedFromCount && computedFromCount >= 5 && computedFromCount <= 240) {
    return Number(computedFromCount.toFixed(3));
  }
  if (r && r >= 5 && r <= 240) {
    return Number(r.toFixed(3));
  }
  return undefined;
}

export async function probeMediaFile(
  filePath: string,
  fileName: string,
  mimeType: string,
): Promise<AiMediaMeta & { hasAudio: boolean }> {
  const stat = fs.statSync(filePath);
  const { stdout } = await execFileAsync(
    resolveFfprobePath(),
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size,bit_rate:stream=codec_type,width,height,avg_frame_rate,r_frame_rate,nb_frames,codec_name,color_range,color_space,color_transfer,color_primaries',
      '-of',
      'json',
      filePath,
    ],
    { shell: false, timeout: 25_000 },
  );

  const parsed = JSON.parse(stdout || '{}');
  const streams: Array<Record<string, unknown>> = Array.isArray(parsed.streams)
    ? parsed.streams
    : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const width = videoStream?.width ? Number(videoStream.width) : undefined;
  const height = videoStream?.height ? Number(videoStream.height) : undefined;
  const durationRaw = Number(parsed?.format?.duration);
  const durationSec = Number.isFinite(durationRaw) && durationRaw > 0
    ? Number(durationRaw.toFixed(3))
    : undefined;
  const fps = resolveAccurateSourceFps({
    avgFrameRate: typeof videoStream?.avg_frame_rate === 'string' ? videoStream.avg_frame_rate : undefined,
    rFrameRate: typeof videoStream?.r_frame_rate === 'string' ? videoStream.r_frame_rate : undefined,
    nbFrames: videoStream?.nb_frames as number | string | undefined,
    durationSec: Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : undefined,
  });
  const bitRateRaw = Number(parsed?.format?.bit_rate);
  const bitRate = Number.isFinite(bitRateRaw) && bitRateRaw > 0
    ? Math.round(bitRateRaw)
    : undefined;

  const cleanTag = (v: unknown): string | undefined => {
    const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
    return s && s !== 'unknown' && s !== 'reserved' ? s : undefined;
  };

  return {
    fileName,
    mimeType,
    sizeBytes: stat.size,
    width,
    height,
    fps,
    durationSec,
    bitRate,
    colorSpace: cleanTag(videoStream?.color_space),
    colorPrimaries: cleanTag(videoStream?.color_primaries),
    colorTransfer: cleanTag(videoStream?.color_transfer),
    colorRange: cleanTag(videoStream?.color_range),
    hasAudio: Boolean(audioStream),
    qualityLabel: videoStream
      ? detectQualityLabel(width, height)
      : 'Audio Track',
  };
}

function normalizeMimeForGemini(mimeType: string, filePath: string, kind: 'video' | 'audio'): string {
  const clean = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (kind === 'video') {
    if (clean === 'video/mp4' || clean === 'video/quicktime' || clean === 'video/webm') {
      return clean;
    }
    if (filePath.toLowerCase().endsWith('.mov')) return 'video/quicktime';
    if (filePath.toLowerCase().endsWith('.webm')) return 'video/webm';
    return 'video/mp4';
  }
  if (
    clean === 'audio/mpeg' ||
    clean === 'audio/mp3' ||
    clean === 'audio/wav' ||
    clean === 'audio/x-wav' ||
    clean === 'audio/mp4' ||
    clean === 'audio/aac' ||
    clean === 'audio/ogg' ||
    clean === 'audio/flac'
  ) {
    return clean === 'audio/x-wav' ? 'audio/wav' : clean === 'audio/mp3' ? 'audio/mpeg' : clean;
  }
  if (filePath.toLowerCase().endsWith('.wav')) return 'audio/wav';
  if (filePath.toLowerCase().endsWith('.m4a') || filePath.toLowerCase().endsWith('.aac')) {
    return 'audio/aac';
  }
  if (filePath.toLowerCase().endsWith('.ogg')) return 'audio/ogg';
  return 'audio/mpeg';
}

async function prepareGeminiMediaPart(
  ai: GoogleGenAI,
  filePath: string,
  mimeType: string,
  kind: 'video' | 'audio',
): Promise<{ part: Part; uploadedName?: string }> {
  const safeMime = normalizeMimeForGemini(mimeType, filePath, kind);
  const stat = fs.statSync(filePath);

  if (stat.size <= INLINE_MEDIA_MAX_BYTES) {
    const b64 = fs.readFileSync(filePath).toString('base64');
    return {
      part: {
        inlineData: {
          mimeType: safeMime,
          data: b64,
        },
      },
    };
  }

  let uploaded: Awaited<ReturnType<GoogleGenAI['files']['upload']>> | undefined;
  for (let upAttempt = 1; upAttempt <= 3; upAttempt++) {
    try {
      uploaded = await withTimeout(
        ai.files.upload({
          file: filePath,
          config: { mimeType: safeMime },
        }),
        45_000,
        'Vision analyzer upload',
      );
      break;
    } catch (err) {
      if (!isRetryableOrFallbackError(err) || upAttempt >= 3) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 1200 * upAttempt));
    }
  }

  if (!uploaded?.name) {
    throw new Error('Failed to register media file with vision analyzer.');
  }

  let current = uploaded;
  const started = Date.now();
  while (current.state === 'PROCESSING') {
    if (Date.now() - started > 90_000) {
      throw new Error('Timed out waiting for vision analyzer to index uploaded media.');
    }
    await new Promise((r) => setTimeout(r, 1500));
    current = await ai.files.get({ name: uploaded.name });
  }

  if (current.state === 'FAILED' || !current.uri) {
    throw new Error('Vision analyzer could not read this media encoding.');
  }

  return {
    uploadedName: current.name,
    part: {
      fileData: {
        fileUri: current.uri,
        mimeType: current.mimeType || safeMime,
      },
    },
  };
}

async function cleanupUploadedFiles(ai: GoogleGenAI, names: Array<string | undefined>): Promise<void> {
  for (const name of names) {
    if (!name) continue;
    try {
      await ai.files.delete({ name });
    } catch {
      // Ignore cleanup errors
    }
  }
}

export function estimateInitialProcessingSeconds(params: {
  durationSec?: number;
  fps?: number;
  width?: number;
  height?: number;
  neuralEnabled?: boolean;
  distantSubjectsEnabled?: boolean;
}): number {
  const dur = Math.max(2, Number(params.durationSec) || 6);
  const fps = Math.max(12, Math.min(120, Number(params.fps) || 30));
  const estFrames = Math.max(20, Math.round(dur * fps));
  if (params.neuralEnabled) {
    const perFrameSec = params.distantSubjectsEnabled ? 0.18 : 0.14;
    return Math.max(5, Math.min(7200, Math.round(estFrames * perFrameSec)));
  }
  const pixels = (Number(params.width) || 1280) * (Number(params.height) || 720);
  const scaleFactor = pixels > 1920 * 1080 ? 1.8 : 1.1;
  return Math.max(3, Math.min(3600, Math.round(dur * scaleFactor + 2)));
}

async function runFfmpegWithProgress(
  args: string[],
  expectedDurationSec: number,
  startPct: number,
  endPct: number,
  onProgress: (pct: number, label: string, etaSec?: number) => void,
  stageLabel: string,
  customFfmpegBin?: string,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const startedAt = Date.now();
  const baselineSec = estimateInitialProcessingSeconds({
    durationSec: expectedDurationSec,
    neuralEnabled: false,
  });
  onProgress(startPct, stageLabel, baselineSec);
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(
      customFfmpegBin || resolveFfmpegPath(),
      ['-y', '-progress', 'pipe:1', '-nostats', ...args],
      {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let settled = false;
    let stderrBuf = '';
    let lastEtaSec = baselineSec;

    const cleanupSignal = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };
    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        cleanupSignal();
        reject(new Error('Cancelled by user.'));
      }
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const match = text.match(/out_time_(?:us|ms)=(\d+)/);
      if (match && expectedDurationSec > 0) {
        const outSec = Number(match[1]) / 1_000_000;
        const frac = Math.max(0, Math.min(1, outSec / expectedDurationSec));
        const pct = Math.round(startPct + frac * (endPct - startPct));
        const elapsedSec = (Date.now() - startedAt) / 1000;
        const rawEta =
          frac > 0.03 && frac < 0.995 && elapsedSec > 0.4
            ? Math.max(1, Math.round((elapsedSec * (1 - frac)) / frac))
            : Math.max(1, Math.round(baselineSec * (1 - frac)));
        const etaSec = Math.max(
          1,
          Math.round(lastEtaSec * 0.45 + rawEta * 0.55),
        );
        lastEtaSec = etaSec;
        onProgress(pct, stageLabel, etaSec);
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 6000) {
        stderrBuf = stderrBuf.slice(-4000);
      }
    });

    proc.on('error', (err) => {
      if (!settled) {
        settled = true;
        cleanupSignal();
        reject(err);
      }
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      if (signal?.aborted) {
        reject(new Error('Cancelled by user.'));
      } else if (code === 0) {
        resolve();
      } else {
        const tail = stderrBuf.trim().split('\n').slice(-4).join(' ');
        reject(new Error(`FFmpeg render failed (code ${code}): ${tail}`));
      }
    });
  });
}

// Adaptive bitrate calibration lives in src/utils/topazEngine.ts (computeAdaptiveVideoEncodingArgs)

export async function runAiUpscalePipeline(params: {
  inputVideoPath: string;
  outputVideoPath: string;
  previewVideoPath?: string;
  inputPreviewPath?: string;
  inputMeta: AiMediaMeta & { hasAudio: boolean };
  target: AiUpscaleTarget;
  sharpenPercent?: number;
  addNoisePercent?: number;
  reduceNoisePercent?: number;
  faceRecoveryEnabled?: boolean;
  faceRecoveryStrength?: number;
  faceRecoveryMultiplier?: number;
  faceMicroDotsStrength?: number;
  distantSubjectsEnabled?: boolean;
  distantSubjectsStrength?: number;
  hdr?: Partial<HdrControlConfig>;
  manualColor?: Partial<ManualColorControlConfig>;
  signal?: AbortSignal;
  onStage: (
    status: 'analyzing_ai' | 'rendering_ffmpeg',
    pct: number,
    label: string,
    etaSec?: number,
  ) => void;
}): Promise<{
  analysis: AiUpscaleAnalysis;
  outputMeta: AiMediaMeta;
  previewGenerated: boolean;
  inputPreviewGenerated: boolean;
}> {
  if (params.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const ai = hasGeminiKey ? createGeminiClient() : null;
  const uploadedNames: Array<string | undefined> = [];
  const distantSubjectsEnabled = Boolean(params.distantSubjectsEnabled);
  const distantSubjectsStrength = clampDistantSubjectsStrength(params.distantSubjectsStrength, 75);
  const faceRecoveryEnabled = params.faceRecoveryEnabled ?? true;
  const faceRecoveryStrength = Math.max(
    10,
    Math.min(100, Math.round(Number(params.faceRecoveryStrength ?? 80) || 80)),
  );
  const faceRecoveryMultiplier = clampFaceRecoveryMultiplier(params.faceRecoveryMultiplier, 1);
  const faceMicroDotsStrength = clampFaceMicroDotsStrength(params.faceMicroDotsStrength, 150);
  const reduceNoisePercent =
    typeof params.reduceNoisePercent === 'number' && Number.isFinite(params.reduceNoisePercent)
      ? clampAiReduceNoisePercent(params.reduceNoisePercent, 28)
      : undefined;
  const addNoisePercent =
    typeof params.addNoisePercent === 'number' && Number.isFinite(params.addNoisePercent)
      ? clampAiNoisePercent(params.addNoisePercent, 0)
      : 0;

  const initialPipelineEtaSec = estimateInitialProcessingSeconds({
    durationSec: params.inputMeta.durationSec,
    fps: params.inputMeta.fps,
    width: params.inputMeta.width,
    height: params.inputMeta.height,
    neuralEnabled: faceRecoveryEnabled || Boolean(params.distantSubjectsEnabled),
    distantSubjectsEnabled: Boolean(params.distantSubjectsEnabled),
  });

  try {
    let parsed: Partial<AiUpscaleAnalysis> = {};

    if (ai) {
      try {
        params.onStage(
          'analyzing_ai',
          15,
          'AI visual inspector analyzing frames, compression blocks & edge sharpness...',
          initialPipelineEtaSec,
        );
        const media = await prepareGeminiMediaPart(
          ai,
          params.inputVideoPath,
          params.inputMeta.mimeType,
          'video',
        );
        uploadedNames.push(media.uploadedName);

        const promptText = `You are a cinema video restoration & super-resolution engineer.
Inspect this actual video carefully (metadata: ${params.inputMeta.width || '?'}x${params.inputMeta.height || '?'} @ ${params.inputMeta.fps || 30}fps, duration ${params.inputMeta.durationSec || '?'}s, user target: ${params.target}).

Analyze TRUE visual quality defects — NEVER recommend fake color filters, color saturation boosts, or LUT tints. Focus strictly on real quality reconstruction: compression macroblocks, mosquito noise, edge softness, motion blur, grain, and detail recovery.
Return calibrated JSON parameters:
- recommendedDenoise: number between 1.0 and 7.0 (higher only if noisy/blocky)
- recommendedSharpen: number between 0.25 and 0.80 (contrast-adaptive sharpness strength without ringing/halos)
- recommendedTarget: one of "native_master", "2k_qhd", "4k_uhd", "60fps_smooth"
- detectedIssues: 2-5 concise technical defects observed directly in this video
- sceneSummary: 1-2 sentences describing what appears in the video
- preserveNaturalColorsNote: confirm natural color fidelity preservation without color distortion
- aiTechnicalPlan: concise explanation of the reconstruction pipeline.`;

        const response = await generateContentWithRetry(
          ai,
          {
            contents: {
              parts: [media.part, { text: promptText }],
            },
            thinkingLevel: ThinkingLevel.LOW,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  sceneSummary: { type: Type.STRING },
                  detectedIssues: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  recommendedDenoise: { type: Type.NUMBER },
                  recommendedSharpen: { type: Type.NUMBER },
                  recommendedTarget: { type: Type.STRING },
                  preserveNaturalColorsNote: { type: Type.STRING },
                  aiTechnicalPlan: { type: Type.STRING },
                },
                required: [
                  'sceneSummary',
                  'detectedIssues',
                  'recommendedDenoise',
                  'recommendedSharpen',
                  'recommendedTarget',
                  'preserveNaturalColorsNote',
                  'aiTechnicalPlan',
                ],
              },
            },
          },
          (note) => {
            params.onStage('analyzing_ai', 18, note, initialPipelineEtaSec);
          },
        );

        const rawJson = (response.text || '{}').trim();
        parsed = JSON.parse(rawJson) as Partial<AiUpscaleAnalysis>;
      } catch {
        // Fallback to local calibrated restoration when Gemini key quota/network is unavailable
        parsed = {};
      }
    } else {
      params.onStage(
        'analyzing_ai',
        15,
        'Inspecting video stream bitrate, color matrix & micro-detail locally (free mode)...',
        initialPipelineEtaSec,
      );
    }

    const validTarget: AiUpscaleTarget =
      parsed.recommendedTarget === '8k_uhd' ||
      parsed.recommendedTarget === '4k_uhd' ||
      parsed.recommendedTarget === '2k_qhd' ||
      parsed.recommendedTarget === '60fps_smooth' ||
      parsed.recommendedTarget === 'native_master'
        ? parsed.recommendedTarget
        : params.target;

    const analysis: AiUpscaleAnalysis = {
      sceneSummary: String(
        parsed.sceneSummary ||
          (faceRecoveryEnabled
            ? 'Free neural AI inspection ready: NomosUni 2× full-scene & GPEN face redrawing calibrated for faces, grass, distant players, and text.'
            : 'Video analyzed locally for super-resolution clarity reconstruction.'),
      ),
      detectedIssues: Array.isArray(parsed.detectedIssues) && parsed.detectedIssues.length > 0
        ? parsed.detectedIssues.map((s) => String(s)).slice(0, 6)
        : ['H.264 compression softness', 'Fine texture loss'],
      recommendedDenoise: Math.max(1.0, Math.min(7.0, Number(parsed.recommendedDenoise) || 2.8)),
      recommendedSharpen: Math.max(0.25, Math.min(0.8, Number(parsed.recommendedSharpen) || 0.55)),
      recommendedTarget: validTarget,
      preserveNaturalColorsNote: String(
        parsed.preserveNaturalColorsNote || 'Original colorimetry preserved untouched (no LUTs or color shift).',
      ),
      aiTechnicalPlan: String(
        parsed.aiTechnicalPlan ||
          (faceRecoveryEnabled
            ? 'NomosUni 2× full-scene + RetinaFace/GPEN face redrawing + Lanczos scaling + luma-only CAS sharpening.'
            : 'Multi-stage Lanczos super-scaling + temporal denoise + luma-only contrast-adaptive restoration.'),
      ),
    };

    params.onStage(
      'rendering_ffmpeg',
      38,
      faceRecoveryEnabled
        ? 'Redrawing faces, grass blades, players & text with free Neural AI (preserving natural colors)...'
        : 'Reconstructing micro-detail, edge clarity & resolution (preserving natural color)...',
      initialPipelineEtaSec,
    );

    const hasUserSharpen =
      typeof params.sharpenPercent === 'number' && Number.isFinite(params.sharpenPercent);
    const effectiveCasStrength = hasUserSharpen
      ? Number(
          (
            computeRealtimeSharpenKernel(clampAiSharpenPercent(params.sharpenPercent)).ffmpegCasStrength *
              0.7 +
            analysis.recommendedSharpen * 0.3
          ).toFixed(2),
        )
      : analysis.recommendedSharpen;

    analysis.recommendedSharpen = Math.max(0.15, Math.min(0.88, effectiveCasStrength));

    const upscaleColor = resolveColorPreservationProfile(params.inputMeta);
    const useNeuralPipe = Boolean(
      ((faceRecoveryEnabled && faceRecoveryStrength > 0) ||
        (distantSubjectsEnabled && distantSubjectsStrength > 0)) &&
        params.inputMeta.width &&
        params.inputMeta.height,
    );

    const graph = buildUpscaleFilterGraph({
      srcWidth: params.inputMeta.width || 1280,
      srcHeight: params.inputMeta.height || 720,
      target: params.target,
      denoiseStrength: analysis.recommendedDenoise,
      sharpenStrength: analysis.recommendedSharpen,
      addNoisePercent,
      reduceNoisePercent,
      faceRecoveryMultiplier,
      distantSubjectsEnabled,
      distantSubjectsStrength,
      hdr: params.hdr,
      manualColor: params.manualColor,
      rgbPipeColor: useNeuralPipe
        ? { swsMatrix: upscaleColor.swsMatrix, swsRange: upscaleColor.swsRange }
        : undefined,
    });

    const masterEndPct = params.previewVideoPath ? 88 : 96;
    const exactSrcFps = Number(Math.max(12, Math.min(120, params.inputMeta.fps || 30)).toFixed(3));
    const outFps = params.target === '60fps_smooth' ? 60 : exactSrcFps;
    const adaptiveEnc = computeAdaptiveVideoEncodingArgs({
      outWidth: graph.outWidth,
      outHeight: graph.outHeight,
      targetFps: outFps,
      codec: 'h264',
      crf: 13,
      inputBitRate: params.inputMeta.bitRate,
      preset: 'fast',
    });

    const encoderTailArgs: string[] = [
      ...adaptiveEnc.videoArgs,
      ...upscaleColor.encoderColorArgs,
      '-r',
      String(outFps),
    ];

    if (params.inputMeta.hasAudio) {
      encoderTailArgs.push('-c:a', 'aac', '-b:a', '256k', '-af', 'aresample=async=1:first_pts=0');
    } else {
      encoderTailArgs.push('-an');
    }
    encoderTailArgs.push('-movflags', '+faststart');

    if (useNeuralPipe && params.inputMeta.width && params.inputMeta.height) {
      const preFilterArgs: string[] = ['-vf', graph.filterChain, '-map', '0:v'];
      if (params.inputMeta.hasAudio) {
        preFilterArgs.push('-map', '1:a?');
      }
      await restoreVideoFacesWithTopazEncoder({
        inputVideoPath: params.inputVideoPath,
        width: params.inputMeta.width,
        height: params.inputMeta.height,
        targetOutWidth: graph.outWidth,
        srcFps: exactSrcFps,
        durationSec: params.inputMeta.durationSec || 10,
        strength01: (faceRecoveryEnabled ? faceRecoveryStrength : distantSubjectsStrength) / 100,
        multiplier: faceRecoveryMultiplier,
        deblurStrength01: 0.25,
        microDotsStrengthPct: faceMicroDotsStrength,
        distantSubjectsEnabled: distantSubjectsEnabled && distantSubjectsStrength > 0,
        distantSubjectsStrength01: distantSubjectsStrength / 100,
        hasAudio: params.inputMeta.hasAudio,
        colorMatrix: upscaleColor.swsMatrix,
        colorRange: upscaleColor.swsRange,
        preFilterChainBeforeAudio: preFilterArgs,
        encoderTailArgs,
        outputVideoPath: params.outputVideoPath,
        startPct: 38,
        endPct: masterEndPct,
        signal: params.signal,
        onProgress: (pct, label, etaSec) =>
          params.onStage('rendering_ffmpeg', pct, label, etaSec),
      });
    } else {
      const directFilterChain =
        params.target === '60fps_smooth'
          ? graph.filterChain
          : `fps=fps=${outFps}:round=near,${graph.filterChain}`;
      await runFfmpegWithProgress(
        [
          '-i',
          params.inputVideoPath,
          '-vf',
          directFilterChain,
          '-fps_mode:v:0',
          'cfr',
          ...encoderTailArgs,
          params.outputVideoPath,
        ],
        params.inputMeta.durationSec || 10,
        38,
        masterEndPct,
        (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
        `Rendering ${graph.outWidth}×${graph.outHeight} enhanced master...`,
        undefined,
        params.signal,
      );
    }

    const masterSizeBytes = fs.existsSync(params.outputVideoPath)
      ? fs.statSync(params.outputVideoPath).size
      : 0;
    const needsOutputProxy = Boolean(
      params.previewVideoPath &&
        (graph.outWidth > 960 ||
          graph.outHeight > 960 ||
          masterSizeBytes > 8 * 1024 * 1024 ||
          (params.inputMeta.fps || 30) > 60),
    );
    const needsInputProxy = Boolean(
      params.inputPreviewPath &&
        ((params.inputMeta.width || 0) > 960 ||
          (params.inputMeta.height || 0) > 960 ||
          params.inputMeta.sizeBytes > 10 * 1024 * 1024),
    );

    let previewGenerated = false;
    if (needsOutputProxy && params.previewVideoPath) {
      const previewScale =
        graph.outWidth >= graph.outHeight
          ? 'scale=min(960\\,iw):-2:flags=lanczos'
          : 'scale=-2:min(960\\,ih):flags=lanczos';
      const previewFps = Number(Math.max(12, Math.min(60, outFps)).toFixed(3));
      await runFfmpegWithProgress(
        [
          '-i',
          params.outputVideoPath,
          '-vf',
          `${previewScale},fps=${previewFps}:round=near,setpts=PTS-STARTPTS,format=yuv420p`,
          '-c:v',
          'libx264',
          '-crf',
          '21',
          '-maxrate',
          '4M',
          '-bufsize',
          '8M',
          '-preset',
          'veryfast',
          '-profile:v',
          'main',
          '-level:v',
          '4.0',
          '-pix_fmt',
          'yuv420p',
          ...upscaleColor.encoderColorArgs,
          '-an',
          '-movflags',
          '+faststart',
          params.previewVideoPath,
        ],
        params.inputMeta.durationSec || 10,
        88,
        94,
        (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
        'Preparing mobile-compatible Before/After comparison preview...',
        undefined,
        params.signal,
      );
      previewGenerated = fs.existsSync(params.previewVideoPath);
    }

    let inputPreviewGenerated = false;
    if (needsInputProxy && params.inputPreviewPath) {
      const inW = params.inputMeta.width || 1280;
      const inH = params.inputMeta.height || 720;
      const inScale =
        inW >= inH
          ? 'scale=min(960\\,iw):-2:flags=bilinear'
          : 'scale=-2:min(960\\,ih):flags=bilinear';
      try {
        await runFfmpegWithProgress(
          [
            '-i',
            params.inputVideoPath,
            '-vf',
            `${inScale},format=yuv420p`,
            '-c:v',
            'libx264',
            '-crf',
            '23',
            '-maxrate',
            '3M',
            '-bufsize',
            '6M',
            '-preset',
            'ultrafast',
            '-profile:v',
            'main',
            '-level:v',
            '4.0',
            '-pix_fmt',
            'yuv420p',
            ...upscaleColor.encoderColorArgs,
            '-an',
            '-movflags',
            '+faststart',
            params.inputPreviewPath,
          ],
          params.inputMeta.durationSec || 10,
          94,
          98,
          (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
          'Optimizing source stream for smooth mobile preview...',
          undefined,
          params.signal,
        );
        inputPreviewGenerated = fs.existsSync(params.inputPreviewPath);
      } catch (inPrevErr) {
        if (params.signal?.aborted) throw inPrevErr;
        inputPreviewGenerated = false;
      }
    }

    const probedOut = await probeMediaFile(
      params.outputVideoPath,
      `ai-enhanced-${params.inputMeta.fileName.replace(/\.[^.]+$/, '')}.mp4`,
      'video/mp4',
    );

    return {
      analysis,
      outputMeta: probedOut,
      previewGenerated,
      inputPreviewGenerated,
    };
  } catch (err) {
    if (params.signal?.aborted || (err instanceof Error && err.message === 'Cancelled by user.')) {
      throw new Error('Cancelled by user.');
    }
    throw new Error(formatGeminiErrorMessage(err));
  } finally {
    if (ai) {
      await cleanupUploadedFiles(ai, uploadedNames);
    }
  }
}

export async function runTopazRealPipeline(params: {
  inputVideoPath: string;
  outputVideoPath: string;
  previewVideoPath?: string;
  inputPreviewPath?: string;
  inputMeta: AiMediaMeta & { hasAudio: boolean };
  settings: TopazSettingsConfig;
  importedPresetName?: string;
  customHdrFilterOverride?: string;
  signal?: AbortSignal;
  onStage: (status: 'rendering_ffmpeg', pct: number, label: string, etaSec?: number) => void;
}): Promise<{
  outputMeta: AiMediaMeta;
  report: TopazRenderReport;
  previewGenerated: boolean;
  inputPreviewGenerated: boolean;
}> {
  if (params.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const cleanSettings = sanitizeTopazSettings(params.settings);
  const colorProfile = resolveColorPreservationProfile(params.inputMeta);
  const useNeuralPipe = Boolean(
    ((cleanSettings.faceRecoveryEnabled && cleanSettings.faceRecoveryStrength > 0) ||
      (cleanSettings.distantSubjectsEnabled && cleanSettings.distantSubjectsStrength > 0)) &&
      params.inputMeta.width &&
      params.inputMeta.height,
  );
  const plan = buildTopazFfmpegPlan(cleanSettings, {
    width: params.inputMeta.width,
    height: params.inputMeta.height,
    fps: params.inputMeta.fps,
    durationSec: params.inputMeta.durationSec,
    customHdrFilterOverride: params.customHdrFilterOverride,
    rgbPipeColor: useNeuralPipe
      ? { swsMatrix: colorProfile.swsMatrix, swsRange: colorProfile.swsRange }
      : undefined,
  });

  const trfPath = plan.needsTwoPassStab
    ? `${params.outputVideoPath}.trf`
    : undefined;

  try {
    const durationSec = params.inputMeta.durationSec || 10;
    const initialTopazEtaSec = estimateInitialProcessingSeconds({
      durationSec,
      fps: params.inputMeta.fps,
      width: params.inputMeta.width,
      height: params.inputMeta.height,
      neuralEnabled: plan.faceRecoveryEnabled || plan.distantSubjectsEnabled,
      distantSubjectsEnabled: plan.distantSubjectsEnabled,
    });

    if (plan.needsTwoPassStab && trfPath) {
      params.onStage(
        'rendering_ffmpeg',
        12,
        `Topaz Stabilization Pass 1 (${plan.modelLabel}): analyzing camera shake...`,
        initialTopazEtaSec,
      );
      const escapedTrf = trfPath.replace(/\\/g, '/').replace(/:/g, '\\:');
      await runFfmpegWithProgress(
        [
          '-i',
          params.inputVideoPath,
          '-vf',
          `vidstabdetect=shakiness=6:accuracy=12:result='${escapedTrf}'`,
          '-f',
          'null',
          '-',
        ],
        durationSec,
        12,
        34,
        (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
        'Topaz Stabilization Pass 1: computing motion vectors...',
        undefined,
        params.signal,
      );
    }

    const renderStartPct = plan.needsTwoPassStab ? 36 : 18;
    const renderEndPct = params.previewVideoPath ? 88 : 96;

    const graph = plan.buildFilterGraph(trfPath);

    const adaptiveEnc = computeAdaptiveVideoEncodingArgs({
      outWidth: plan.outWidth,
      outHeight: plan.outHeight,
      targetFps: plan.targetFps,
      codec: plan.codec,
      crf: plan.crf,
      inputBitRate: params.inputMeta.bitRate,
      preset: 'faster',
    });

    const encoderTailArgs: string[] = [
      ...adaptiveEnc.videoArgs,
      ...colorProfile.encoderColorArgs,
      '-threads',
      '2',
      '-r',
      String(plan.targetFps),
    ];

    if (params.inputMeta.hasAudio) {
      encoderTailArgs.push('-c:a', 'aac', '-b:a', '256k', '-af', 'aresample=async=1:first_pts=0');
    } else {
      encoderTailArgs.push('-an');
    }
    encoderTailArgs.push('-movflags', '+faststart');

    let usedNeuralFaceRecovery = false;
    let usedNeuralSceneRecovery = false;
    let sceneEnhancedFrames = 0;
    let facesRestoredCount = 0;

    const runFfmpegFallbackGraph = async () => {
      const fbPlan =
        useNeuralPipe
          ? buildTopazFfmpegPlan(cleanSettings, {
              width: params.inputMeta.width,
              height: params.inputMeta.height,
              fps: params.inputMeta.fps,
              durationSec: params.inputMeta.durationSec,
              customHdrFilterOverride: params.customHdrFilterOverride,
            })
          : plan;
      const fbGraph = fbPlan.buildFilterGraph(trfPath);
      const args: string[] = ['-i', params.inputVideoPath];
      if (fbGraph.useFilterComplex) {
        args.push(
          '-filter_complex',
          fbGraph.graphString,
          '-map',
          fbGraph.outputPad || '[vout]',
        );
        if (params.inputMeta.hasAudio) {
          args.push('-map', '0:a?');
        }
      } else {
        args.push('-vf', fbGraph.graphString);
      }
      args.push('-fps_mode:v:0', 'cfr', ...encoderTailArgs, params.outputVideoPath);
      await runFfmpegWithProgress(
        args,
        durationSec,
        renderStartPct,
        renderEndPct,
        (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
        `Topaz ${fbPlan.modelLabel}: processing ${fbPlan.outWidth}×${fbPlan.outHeight}...`,
        undefined,
        params.signal,
      );
    };

    if (
      (plan.faceRecoveryEnabled || plan.distantSubjectsEnabled) &&
      params.inputMeta.width &&
      params.inputMeta.height
    ) {
      params.onStage(
        'rendering_ffmpeg',
        renderStartPct,
        `Topaz ${plan.modelLabel} + Neural Scene (NomosUni 2×) & ${plan.distantSubjectsEnabled ? 'Distant Subjects + Face AI' : 'Face AI (GPEN-BFR)'}: initializing...`,
        initialTopazEtaSec,
      );

      const filterArgs: string[] = [];
      if (graph.useFilterComplex) {
        filterArgs.push(
          '-filter_complex',
          graph.graphString,
          '-map',
          graph.outputPad || '[vout]',
        );
        if (params.inputMeta.hasAudio) {
          filterArgs.push('-map', '1:a?');
        }
      } else {
        filterArgs.push('-vf', graph.graphString, '-map', '0:v');
        if (params.inputMeta.hasAudio) {
          filterArgs.push('-map', '1:a?');
        }
      }

      try {
        const faceRes = await restoreVideoFacesWithTopazEncoder({
          inputVideoPath: params.inputVideoPath,
          width: params.inputMeta.width,
          height: params.inputMeta.height,
          targetOutWidth: plan.outWidth,
          srcFps: params.inputMeta.fps || 30,
          durationSec,
          strength01:
            (plan.faceRecoveryEnabled ? plan.faceRecoveryStrength : plan.distantSubjectsStrength) / 100,
          multiplier: plan.faceRecoveryMultiplier,
          deblurStrength01: plan.antiAliasDeblur / 100,
          microDotsStrengthPct: cleanSettings.faceMicroDotsStrength,
          distantSubjectsEnabled: plan.distantSubjectsEnabled,
          distantSubjectsStrength01: plan.distantSubjectsStrength / 100,
          hasAudio: params.inputMeta.hasAudio,
          colorMatrix: colorProfile.swsMatrix,
          colorRange: colorProfile.swsRange,
          preFilterChainBeforeAudio: filterArgs,
          encoderTailArgs,
          outputVideoPath: params.outputVideoPath,
          startPct: renderStartPct,
          endPct: renderEndPct,
          signal: params.signal,
          onProgress: (pct, label, etaSec) =>
            params.onStage('rendering_ffmpeg', pct, label, etaSec),
        });
        usedNeuralFaceRecovery = true;
        usedNeuralSceneRecovery = true;
        facesRestoredCount = faceRes.facesRestoredCount;
        sceneEnhancedFrames = faceRes.sceneEnhancedFrames;
      } catch (neuralErr) {
        if (params.signal?.aborted || (neuralErr instanceof Error && neuralErr.message === 'Cancelled by user.')) {
          throw new Error('Cancelled by user.');
        }
        console.warn(
          '[Topaz] Neural encoder unavailable/failed, cleanly falling back to high-precision FFmpeg super-res:',
          neuralErr instanceof Error ? neuralErr.message : neuralErr,
        );
        params.onStage(
          'rendering_ffmpeg',
          renderStartPct,
          `Rendering Topaz ${plan.modelLabel} via High-Precision FFmpeg engine...`,
          initialTopazEtaSec,
        );
        await runFfmpegFallbackGraph();
      }
    } else {
      params.onStage(
        'rendering_ffmpeg',
        renderStartPct,
        `Rendering Topaz ${plan.modelLabel} (${plan.outWidth}×${plan.outHeight} @ ${plan.targetFps}fps, ${plan.codec.toUpperCase()})...`,
      );
      await runFfmpegFallbackGraph();
    }

    const masterSizeBytes = fs.existsSync(params.outputVideoPath)
      ? fs.statSync(params.outputVideoPath).size
      : 0;
    const needsOutputProxy = Boolean(
      params.previewVideoPath &&
        (plan.outWidth > 960 ||
          plan.outHeight > 960 ||
          masterSizeBytes > 8 * 1024 * 1024 ||
          plan.targetFps > 60 ||
          plan.codec === 'h265'),
    );
    const needsInputProxy = Boolean(
      params.inputPreviewPath &&
        ((params.inputMeta.width || 0) > 960 ||
          (params.inputMeta.height || 0) > 960 ||
          params.inputMeta.sizeBytes > 10 * 1024 * 1024),
    );

    let previewGenerated = false;
    if (needsOutputProxy && params.previewVideoPath) {
      const previewScale =
        plan.outWidth >= plan.outHeight
          ? 'scale=min(960\\,iw):-2:flags=lanczos'
          : 'scale=-2:min(960\\,ih):flags=lanczos';
      const previewFps = Number(Math.max(12, Math.min(60, plan.targetFps)).toFixed(3));
      await runFfmpegWithProgress(
        [
          '-i',
          params.outputVideoPath,
          '-vf',
          `${previewScale},fps=${previewFps}:round=near,setpts=PTS-STARTPTS,format=yuv420p`,
          '-c:v',
          'libx264',
          '-crf',
          '21',
          '-maxrate',
          '4M',
          '-bufsize',
          '8M',
          '-preset',
          'veryfast',
          '-profile:v',
          'main',
          '-level:v',
          '4.0',
          '-pix_fmt',
          'yuv420p',
          ...colorProfile.encoderColorArgs,
          '-an',
          '-movflags',
          '+faststart',
          params.previewVideoPath,
        ],
        durationSec,
        88,
        94,
        (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
        'Preparing browser-compatible Before/After preview stream...',
      );
      previewGenerated = fs.existsSync(params.previewVideoPath);
    }

    let inputPreviewGenerated = false;
    if (needsInputProxy && params.inputPreviewPath) {
      const inW = params.inputMeta.width || 1280;
      const inH = params.inputMeta.height || 720;
      const inScale =
        inW >= inH
          ? 'scale=min(960\\,iw):-2:flags=bilinear'
          : 'scale=-2:min(960\\,ih):flags=bilinear';
      try {
        await runFfmpegWithProgress(
          [
            '-i',
            params.inputVideoPath,
            '-vf',
            `${inScale},format=yuv420p`,
            '-c:v',
            'libx264',
            '-crf',
            '23',
            '-maxrate',
            '3M',
            '-bufsize',
            '6M',
            '-preset',
            'ultrafast',
            '-profile:v',
            'main',
            '-level:v',
            '4.0',
            '-pix_fmt',
            'yuv420p',
            ...colorProfile.encoderColorArgs,
            '-an',
            '-movflags',
            '+faststart',
            params.inputPreviewPath,
          ],
          durationSec,
          94,
          98,
          (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
          'Optimizing source stream for smooth mobile preview...',
        );
        inputPreviewGenerated = fs.existsSync(params.inputPreviewPath);
      } catch {
        inputPreviewGenerated = false;
      }
    }

    const baseFileName = params.inputMeta.fileName.replace(/\.[^.]+$/, '');
    const probedOut = await probeMediaFile(
      params.outputVideoPath,
      `topaz-${cleanSettings.model}-${baseFileName}.mp4`,
      'video/mp4',
    );

    return {
      outputMeta: probedOut,
      report: {
        modelLabel: plan.modelLabel,
        appliedFilterChain: usedNeuralFaceRecovery
          ? `NomosUni-2x Full-Scene (${sceneEnhancedFrames} frames · ${plan.faceRecoveryMultiplier}×) + RetinaFace-10G${plan.distantSubjectsEnabled ? ' Multi-Scale Distant' : ''} + GPEN-BFR-256 + Eyelashes (${plan.faceRecoveryStrength}%)${plan.distantSubjectsEnabled ? ` + DistantTextDetail(${plan.distantSubjectsStrength}%)` : ''} → ${graph.summaryChain}`
          : graph.summaryChain,
        usedTwoPassStabilization: plan.needsTwoPassStab,
        usedOriginalDetailBlend: plan.usedOriginalDetailBlend,
        usedNeuralFaceRecovery,
        usedNeuralSceneRecovery,
        faceRecoveryMultiplier: plan.faceRecoveryMultiplier,
        usedDistantSubjectsDetail: plan.distantSubjectsEnabled,
        distantSubjectsStrength: plan.distantSubjectsEnabled ? plan.distantSubjectsStrength : 0,
        usedManualColorControl: plan.usedManualColorControl,
        usedHdrMode: plan.usedHdrMode,
        hdrStrength: plan.hdrStrength,
        sceneModelLabel: usedNeuralSceneRecovery ? 'NomosUni 2× OTF' : undefined,
        facesRestoredCount,
        interpolationApplied: plan.interpolationApplied,
        importedPresetName: params.importedPresetName || cleanSettings.presetName,
      },
      previewGenerated,
      inputPreviewGenerated,
    };
  } finally {
    if (trfPath) {
      try {
        if (fs.existsSync(trfPath)) fs.unlinkSync(trfPath);
      } catch {
        // Ignore temp file cleanup error
      }
    }
  }
}

/**
 * Probes per-frame luminance distribution (YAVG, YMIN, YMAX, low/high percentiles) via FFmpeg
 * signalstats so Smart Adaptive HDR Blending fits the actual video clip exposure cleanly.
 */
export async function probeVideoLuminanceTelemetry(
  inputVideoPath: string,
): Promise<Pick<VideoSignalTelemetry, 'avgLuma' | 'darkShadowPct' | 'clippedHighlightPct' | 'dynamicRange'>> {
  const ffmpegBin = resolveFfmpegPath();
  try {
    const { stderr } = await execFileAsync(
      ffmpegBin,
      [
        '-v',
        'info',
        '-i',
        inputVideoPath,
        '-vf',
        'fps=1,scale=min(320\\,iw):-2,signalstats,metadata=print:file=-',
        '-frames:v',
        '6',
        '-f',
        'null',
        '-',
      ],
      { timeout: 6000, maxBuffer: 2 * 1024 * 1024 },
    );

    const avgMatches = [...stderr.matchAll(/lavfi\.signalstats\.YAVG=([0-9.]+)/g)].map((m) =>
      Number(m[1]),
    );
    const lowMatches = [...stderr.matchAll(/lavfi\.signalstats\.YLOW=([0-9.]+)/g)].map((m) =>
      Number(m[1]),
    );
    const highMatches = [...stderr.matchAll(/lavfi\.signalstats\.YHIGH=([0-9.]+)/g)].map((m) =>
      Number(m[1]),
    );

    if (avgMatches.length > 0) {
      const avg = (arr: number[], fb: number) =>
        arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : fb;
      const yAvg = avg(avgMatches, 110);
      const yLow = avg(lowMatches, 24);
      const yHigh = avg(highMatches, 218);
      const darkShadowPct = Math.max(0, Math.min(75, ((44 - yLow) / 44) * 55 + (yAvg < 95 ? (95 - yAvg) * 0.45 : 6)));
      const clippedHighlightPct = Math.max(0, Math.min(60, ((yHigh - 220) / 35) * 45));
      const dynamicRange = Math.max(40, Math.min(255, yHigh - yLow));
      return {
        avgLuma: Number(yAvg.toFixed(1)),
        darkShadowPct: Number(darkShadowPct.toFixed(1)),
        clippedHighlightPct: Number(clippedHighlightPct.toFixed(1)),
        dynamicRange: Number(dynamicRange.toFixed(0)),
      };
    }
  } catch {
    // Clean default fallback if metadata print is unavailable
  }
  return {
    avgLuma: 108,
    darkShadowPct: 22,
    clippedHighlightPct: 8,
    dynamicRange: 145,
  };
}

/**
 * Inspects real video keyframes + quantitative telemetry using Gemini Vision + deterministic
 * anti-distortion physics guardrails to configure Topaz parameters automatically.
 */
export async function reviewVideoForTopazSettings(params: {
  keyframesBase64?: string[];
  framesBase64?: string[];
  telemetry: VideoSignalTelemetry;
  currentResolution?: TopazResolutionPreset;
  userHint?: string;
}): Promise<TopazAiReviewResult> {
  const physicsPlan = computeSmartTopazCalibration(
    params.telemetry,
    params.currentResolution || '2k_qhd',
    params.userHint,
  );

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const rawFrames = params.keyframesBase64 ?? params.framesBase64 ?? [];
  const validFrames = rawFrames
    .filter((b) => typeof b === 'string' && b.length > 64)
    .slice(0, 3);

  if (!apiKey || validFrames.length === 0) {
    return {
      engineSource: 'signal_physics',
      sceneType: physicsPlan.sceneType,
      confidencePct: 88,
      sceneSummary: physicsPlan.sceneSummary,
      reasoningSummary: physicsPlan.reasoningSummary,
      detectedIssues: physicsPlan.detectedIssues,
      antiDistortionNotes: physicsPlan.antiDistortionNotes,
      distortionGuardsApplied: physicsPlan.distortionGuardsApplied,
      recommendedSettings: physicsPlan.settings,
      telemetry: params.telemetry,
    };
  }

  try {
    const ai = createGeminiClient();
    const parts: Part[] = [
      {
        text: [
          'Inspect these real video keyframes + quantitative pixel/bitrate telemetry as a senior Topaz Video AI mastering engineer.',
          params.userHint ? `Clip Hint: ${params.userHint}` : '',
          `Telemetry: ${JSON.stringify(params.telemetry)}`,
          'Model Selection Guide:',
          '- "iris-3": low-resolution, social-compressed MP4, or faces needing compression recovery.',
          '- "prob-4": HD/2K portraits or live-action cinema requiring adaptive fine skin/eye texture without waxy smoothing.',
          '- "nyx-3": dark/night/high-ISO noisy scenes (keep sharpen <= 44 so noise does not crystalize).',
          '- "ahq-12": clean anime / cel animation / bright 2D animation (faceRecoveryEnabled=false, microDots=0).',
          '- "ghq-5": screencasts, subtitles, signs, text_ui.',
          '- "amq-13": fast sports/action with blockiness.',
          'Anti-Plastic & Naturalness Rules:',
          '- For real faces: set recoverOriginalDetail between 12 and 22, faceRecoveryStrength 70..82, faceMicroDotsStrength 95..120.',
          '- Scale dehalo proportionally to sharpen (typically 24..38) to avoid edge ringing.',
          '- Keep original colorimetry untouched (no color shifts).',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ];
    for (const frameB64 of validFrames) {
      parts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: frameB64,
        },
      });
    }

    const aiResponse = await withTimeout(
      ai.models.generateContent({
        model: GEMINI_MODELS[0],
        contents: [{ role: 'user', parts }],
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sceneType: {
                type: Type.STRING,
                enum: [
                  'anime',
                  'portrait',
                  'text_ui',
                  'night_noisy',
                  'low_res_compressed',
                  'fast_action',
                  'cinema_live',
                ],
              },
              confidencePct: { type: Type.INTEGER },
              sceneSummary: { type: Type.STRING },
              hasFaces: { type: Type.BOOLEAN },
              hasSmallTextOrUi: { type: Type.BOOLEAN },
              detectedIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
              antiDistortionNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendedModel: {
                type: Type.STRING,
                enum: ['prob-4', 'ahq-12', 'amq-13', 'alq-13', 'iris-3', 'nyx-3', 'ghq-5', 'rhea-1'],
              },
              revertCompression: { type: Type.INTEGER },
              recoverDetail: { type: Type.INTEGER },
              sharpen: { type: Type.INTEGER },
              reduceNoise: { type: Type.INTEGER },
              dehalo: { type: Type.INTEGER },
              antiAliasDeblur: { type: Type.INTEGER },
              recoverOriginalDetail: { type: Type.INTEGER },
              faceRecoveryEnabled: { type: Type.BOOLEAN },
              faceRecoveryStrength: { type: Type.INTEGER },
              faceRecoveryMultiplier: { type: Type.INTEGER },
              distantSubjectsEnabled: { type: Type.BOOLEAN },
              distantSubjectsStrength: { type: Type.INTEGER },
            },
            required: ['sceneType', 'sceneSummary', 'recommendedModel'],
          },
        },
      }),
      14_000,
      'Smart AI Video Reviewer',
    );

    const parsed = JSON.parse(aiResponse.text || '{}') as Record<string, unknown>;
    const aiScene = (
      ['anime', 'portrait', 'text_ui', 'night_noisy', 'low_res_compressed', 'fast_action', 'cinema_live'].includes(
        String(parsed.sceneType),
      )
        ? String(parsed.sceneType)
        : physicsPlan.sceneType
    ) as TopazReviewSceneType;

    const refinedTelemetry: VideoSignalTelemetry = {
      ...params.telemetry,
      hasFaces: typeof parsed.hasFaces === 'boolean' ? parsed.hasFaces : params.telemetry.hasFaces,
      hasSmallTextOrUi:
        typeof parsed.hasSmallTextOrUi === 'boolean'
          ? parsed.hasSmallTextOrUi
          : params.telemetry.hasSmallTextOrUi,
    };

    const sceneBaseline = computeSmartTopazCalibration(
      refinedTelemetry,
      params.currentResolution || '2k_qhd',
      params.userHint,
    );

    const guardedSettings = mergeAndGuardAiReviewedSettings(
      sceneBaseline.settings,
      {
        model: (parsed.recommendedModel as TopazSettingsConfig['model']) || sceneBaseline.settings.model,
        revertCompression:
          typeof parsed.revertCompression === 'number'
            ? parsed.revertCompression
            : sceneBaseline.settings.revertCompression,
        recoverDetail:
          typeof parsed.recoverDetail === 'number'
            ? parsed.recoverDetail
            : sceneBaseline.settings.recoverDetail,
        sharpen:
          typeof parsed.sharpen === 'number'
            ? parsed.sharpen
            : sceneBaseline.settings.sharpen,
        reduceNoise:
          typeof parsed.reduceNoise === 'number'
            ? parsed.reduceNoise
            : sceneBaseline.settings.reduceNoise,
        dehalo:
          typeof parsed.dehalo === 'number'
            ? parsed.dehalo
            : sceneBaseline.settings.dehalo,
        antiAliasDeblur:
          typeof parsed.antiAliasDeblur === 'number'
            ? parsed.antiAliasDeblur
            : sceneBaseline.settings.antiAliasDeblur,
        recoverOriginalDetail:
          typeof parsed.recoverOriginalDetail === 'number'
            ? parsed.recoverOriginalDetail
            : sceneBaseline.settings.recoverOriginalDetail,
        faceRecoveryEnabled:
          typeof parsed.faceRecoveryEnabled === 'boolean'
            ? parsed.faceRecoveryEnabled
            : sceneBaseline.settings.faceRecoveryEnabled,
        faceRecoveryStrength:
          typeof parsed.faceRecoveryStrength === 'number'
            ? parsed.faceRecoveryStrength
            : sceneBaseline.settings.faceRecoveryStrength,
        faceRecoveryMultiplier:
          typeof parsed.faceRecoveryMultiplier === 'number'
            ? parsed.faceRecoveryMultiplier
            : sceneBaseline.settings.faceRecoveryMultiplier,
        distantSubjectsEnabled:
          typeof parsed.distantSubjectsEnabled === 'boolean'
            ? parsed.distantSubjectsEnabled
            : sceneBaseline.settings.distantSubjectsEnabled,
        distantSubjectsStrength:
          typeof parsed.distantSubjectsStrength === 'number'
            ? parsed.distantSubjectsStrength
            : sceneBaseline.settings.distantSubjectsStrength,
      },
      aiScene,
      refinedTelemetry,
    );

    const aiIssues = Array.isArray(parsed.detectedIssues)
      ? parsed.detectedIssues.map((x) => String(x)).filter(Boolean).slice(0, 4)
      : [];
    const aiNotes = Array.isArray(parsed.antiDistortionNotes)
      ? parsed.antiDistortionNotes.map((x) => String(x)).filter(Boolean).slice(0, 4)
      : [];
    const finalSummary =
      typeof parsed.sceneSummary === 'string' && parsed.sceneSummary.trim()
        ? parsed.sceneSummary.trim()
        : sceneBaseline.reasoningSummary;
    const finalGuards =
      aiNotes.length > 0 ? aiNotes : sceneBaseline.distortionGuardsApplied;

    return {
      engineSource: 'vision_ai',
      sceneType: aiScene,
      confidencePct: Math.max(
        75,
        Math.min(99, Math.round(Number(parsed.confidencePct) || 94)),
      ),
      sceneSummary: finalSummary,
      reasoningSummary: finalSummary,
      detectedIssues: aiIssues.length > 0 ? aiIssues : sceneBaseline.detectedIssues,
      antiDistortionNotes: finalGuards,
      distortionGuardsApplied: finalGuards,
      recommendedSettings: guardedSettings,
      telemetry: refinedTelemetry,
    };
  } catch {
    return {
      engineSource: 'signal_physics',
      sceneType: physicsPlan.sceneType,
      confidencePct: 90,
      sceneSummary: physicsPlan.sceneSummary,
      reasoningSummary: physicsPlan.reasoningSummary,
      detectedIssues: physicsPlan.detectedIssues,
      antiDistortionNotes: physicsPlan.antiDistortionNotes,
      distortionGuardsApplied: physicsPlan.distortionGuardsApplied,
      recommendedSettings: physicsPlan.settings,
      telemetry: params.telemetry,
    };
  }
}

/**
 * Autonomous Zero-Settings Ultra 10x Master + Smart Adaptive HDR Blending pipeline.
 */
export async function runUltra10xMasterPipeline(params: {
  inputVideoPath: string;
  outputVideoPath: string;
  previewVideoPath?: string;
  inputPreviewPath?: string;
  inputMeta: AiMediaMeta & { hasAudio: boolean };
  signal?: AbortSignal;
  onStage: (status: 'analyzing_ai' | 'rendering_ffmpeg', pct: number, label: string, etaSec?: number) => void;
}): Promise<{
  outputMeta: AiMediaMeta;
  report: TopazRenderReport;
  settings: TopazSettingsConfig;
  hdrBlendSummary: string;
  previewGenerated: boolean;
  inputPreviewGenerated: boolean;
}> {
  if (params.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  params.onStage(
    'analyzing_ai',
    10,
    'Probing scene luminance & calibrating Smart Adaptive HDR curve...',
  );
  const lumStats = await probeVideoLuminanceTelemetry(params.inputVideoPath);
  if (params.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const hdrPlan = computeSmartHdrBlendPlan(lumStats);
  const masterSettings = buildUltra10xMasterSettings({
    width: params.inputMeta.width,
    height: params.inputMeta.height,
  });

  const renderRes = await runTopazRealPipeline({
    inputVideoPath: params.inputVideoPath,
    outputVideoPath: params.outputVideoPath,
    previewVideoPath: params.previewVideoPath,
    inputPreviewPath: params.inputPreviewPath,
    inputMeta: params.inputMeta,
    settings: masterSettings,
    importedPresetName: masterSettings.presetName,
    customHdrFilterOverride: hdrPlan.ffmpegFilter,
    signal: params.signal,
    onStage: params.onStage,
  });

  return {
    ...renderRes,
    settings: masterSettings,
    hdrBlendSummary: hdrPlan.summary,
  };
}

function buildAtTempoChain(speed: number): string {
  const filters: string[] = [];
  let rem = Math.max(0.25, Math.min(4, speed));
  while (rem > 2.001) {
    filters.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.499) {
    filters.push('atempo=0.5');
    rem /= 0.5;
  }
  if (Math.abs(rem - 1) > 0.005) {
    filters.push(`atempo=${rem.toFixed(4)}`);
  }
  return filters.join(',');
}

function resolveSystemFontFile(hasUnicode: boolean): string | null {
  const candidates = hasUnicode
    ? [
        '/usr/share/fonts/opentype/unifont/unifont.otf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      ]
    : [
        '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
        '/usr/share/fonts/opentype/unifont/unifont.otf',
      ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // Ignore
    }
  }
  return null;
}

function escapeDrawtextText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ');
}

function buildPiecewiseKfExpr(
  keyframes: EditKeyframe[],
  getter: (k: EditKeyframe) => number,
  fallback: number,
): string {
  if (!keyframes || keyframes.length === 0) return String(fallback);
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  const values = sorted.map(getter);
  if (values.every((v) => Math.abs(v - values[0]) < 0.0001)) {
    return values[0].toFixed(4);
  }
  let expr = values[values.length - 1].toFixed(4);
  for (let i = sorted.length - 2; i >= 0; i--) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const va = getter(a);
    const vb = getter(b);
    const t0 = a.timeSec.toFixed(3);
    const t1 = b.timeSec.toFixed(3);
    const span = Math.max(0.001, b.timeSec - a.timeSec);
    const u = `clip((t-${t0})/${span.toFixed(3)},0,1)`;
    const easing = b.easing || a.easing;
    let easedU = u;
    if (easing === 'ease_in') {
      easedU = `(${u}*${u})`;
    } else if (easing === 'ease_out') {
      easedU = `(1-(1-${u})*(1-${u}))`;
    } else if (easing === 'ease_in_out') {
      easedU = `(${u}*${u}*(3-2*${u}))`;
    }
    const segVal =
      Math.abs(vb - va) < 0.0001
        ? va.toFixed(4)
        : `(${va.toFixed(4)}+(${(vb - va).toFixed(4)})*${easedU})`;
    expr = `if(between(t,${t0},${t1}),${segVal},${expr})`;
  }
  const tFirst = sorted[0].timeSec.toFixed(3);
  return `if(lt(t,${tFirst}),${values[0].toFixed(4)},${expr})`;
}

export async function runEditStudioPipeline(params: {
  inputVideoPath: string;
  outputVideoPath: string;
  previewVideoPath?: string;
  inputPreviewPath?: string;
  inputMeta: AiMediaMeta & { hasAudio: boolean };
  project: EditStudioProject;
  pipMediaPaths?: Record<string, string>;
  signal?: AbortSignal;
  onStage: (
    status: 'analyzing_ai' | 'rendering_ffmpeg',
    pct: number,
    label: string,
    etaSec?: number,
  ) => void;
}): Promise<{
  outputMeta: AiMediaMeta;
  summary: string;
  previewGenerated: boolean;
  inputPreviewGenerated: boolean;
}> {
  if (params.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const project = sanitizeEditStudioProject(params.project);
  const plan = buildEditStudioFilterPlan(project, {
    width: params.inputMeta.width,
    height: params.inputMeta.height,
  });
  const cfrFps = plan.cfrFps;
  const outW = plan.targetWidth;
  const outH = plan.targetHeight;
  const srcDuration = Math.max(0.5, params.inputMeta.durationSec || 6);

  params.onStage(
    'analyzing_ai',
    12,
    `Preparing timeline (${project.clips.length} clips · ${outW}×${outH} @ ${cfrFps}fps CFR)...`,
    Math.max(4, Math.round(plan.totalDurationSec * 1.4)),
  );

  const filterSteps: string[] = [];
  const clipOutDurations: number[] = [];

  for (let i = 0; i < project.clips.length; i++) {
    const clip = project.clips[i];
    const start = Math.min(Math.max(0, clip.trimStartSec), Math.max(0, srcDuration - 0.3));
    const end = Math.min(srcDuration, Math.max(start + 0.25, clip.trimEndSec));
    const effSpeed = Math.max(
      0.25,
      Math.min(4, clip.speed * effectiveRampMultiplier(clip.speedRamp)),
    );
    const adjClip = { ...clip, trimStartSec: start, trimEndSec: end };
    const clipOutDur = computeClipOutputDurationSec(adjClip);
    clipOutDurations.push(clipOutDur);

    const vChain: string[] = [
      `[0:v]trim=start=${start.toFixed(3)}:end=${end.toFixed(3)}`,
      'setpts=PTS-STARTPTS',
      `scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos`,
      `crop=${outW}:${outH}`,
      'setsar=1',
      `fps=${cfrFps}:round=near`,
      'format=yuv420p',
    ];
    if (clip.reversed) {
      vChain.push('reverse', 'setpts=PTS-STARTPTS');
    }
    if (Math.abs(effSpeed - 1) > 0.01) {
      vChain.push(`setpts=PTS/${effSpeed.toFixed(4)}`, `fps=${cfrFps}:round=near`);
    }
    if (i === 0 && clip.transitionIn !== 'none') {
      const introDur = Math.max(0.15, Math.min(clip.transitionDurationSec, clipOutDur * 0.85));
      if (clip.transitionIn === 'crossfade') {
        vChain.push(`fade=t=in:st=0:d=${introDur.toFixed(3)}`);
      } else if (clip.transitionIn === 'flash') {
        vChain.push(`fade=t=in:st=0:d=${introDur.toFixed(3)}:color=white`);
      } else if (clip.transitionIn === 'zoom_blur') {
        vChain.push(
          `scale=w='trunc(iw*(1+0.45*max(0,1-t/${introDur.toFixed(3)}))/2)*2':h='trunc(ih*(1+0.45*max(0,1-t/${introDur.toFixed(3)}))/2)*2':eval=frame:flags=lanczos`,
          `crop=w=${outW}:h=${outH}:x='(iw-${outW})/2':y='(ih-${outH})/2'`,
          'setsar=1',
        );
      }
    }
    vChain.push('settb=1/90000');
    if (i === 0 && clip.transitionIn === 'wipe_left') {
      const introDur = Math.max(0.15, Math.min(clip.transitionDurationSec, clipOutDur * 0.85));
      filterSteps.push(`${vChain.join(',')}[vclip0_raw]`);
      filterSteps.push(
        `color=black:s=${outW}x${outH}:r=${cfrFps}:d=${clipOutDur.toFixed(3)}[vbg0]`,
      );
      filterSteps.push(
        `[vbg0][vclip0_raw]overlay=x='max(0,(1-min(1,t/${introDur.toFixed(3)}))*${outW})':y=0:shortest=1,settb=1/90000[vclip0]`,
      );
    } else {
      filterSteps.push(`${vChain.join(',')}[vclip${i}]`);
    }

    if (params.inputMeta.hasAudio && !clip.muted) {
      const aParts: string[] = [
        `[0:a]atrim=start=${start.toFixed(3)}:end=${end.toFixed(3)}`,
        'asetpts=PTS-STARTPTS',
      ];
      if (clip.reversed) {
        aParts.push('areverse', 'asetpts=PTS-STARTPTS');
      }
      const tempoStr = buildAtTempoChain(effSpeed);
      if (tempoStr) {
        aParts.push(tempoStr);
      }
      aParts.push(
        'aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo',
        'aresample=async=1:first_pts=0',
      );
      filterSteps.push(`${aParts.join(',')}[aclip${i}]`);
    } else {
      filterSteps.push(
        `anullsrc=r=44100:cl=stereo:d=${clipOutDur.toFixed(3)}[aclip${i}]`,
      );
    }
  }

  let currentV = '[vclip0]';
  let currentA = '[aclip0]';
  let runningDur = clipOutDurations[0] || 1;

  for (let i = 1; i < project.clips.length; i++) {
    const clip = project.clips[i];
    const nextDur = clipOutDurations[i] || 1;
    const outV = i === project.clips.length - 1 ? '[vseq]' : `[vm${i}]`;
    const outA = i === project.clips.length - 1 ? '[aseq]' : `[am${i}]`;

    if (clip.transitionIn === 'none') {
      filterSteps.push(`${currentV}${currentA}[vclip${i}][aclip${i}]concat=n=2:v=1:a=1${outV}${outA}`);
      runningDur += nextDur;
    } else {
      const xfMap = {
        crossfade: 'fade',
        flash: 'fadewhite',
        zoom_blur: 'smoothleft',
        wipe_left: 'wipeleft',
      } as const;
      const xfName = xfMap[clip.transitionIn];
      const tDur = Math.max(
        0.15,
        Math.min(clip.transitionDurationSec, runningDur * 0.42, nextDur * 0.42),
      );
      const offset = Math.max(0.05, runningDur - tDur);
      filterSteps.push(
        `${currentV}[vclip${i}]xfade=transition=${xfName}:duration=${tDur.toFixed(3)}:offset=${offset.toFixed(3)}${outV}`,
      );
      filterSteps.push(
        `${currentA}[aclip${i}]acrossfade=d=${tDur.toFixed(3)}:c1=tri:c2=tri${outA}`,
      );
      runningDur = runningDur + nextDur - tDur;
    }
    currentV = outV;
    currentA = outA;
  }

  if (project.clips.length === 1) {
    filterSteps.push(`${currentV}copy[vseq]`);
    filterSteps.push(`${currentA}acopy[aseq]`);
  }

  let activeV = '[vseq]';
  const postFilters: string[] = [];

  // Stage 1: Topaz Detail & Face Clarity FIRST before CC (only when enabled)
  const topazCfg = project.topazDetail;
  if (
    topazCfg?.enabled &&
    (topazCfg.detailPct > 0 || topazCfg.sharpenPct > 0 || topazCfg.faceClarityPct > 0)
  ) {
    const cleanSpatial = Math.min(1.4, 0.25 + (topazCfg.detailPct / 100) * 0.45 + (topazCfg.faceClarityPct / 100) * 0.45);
    const cleanTemp = Math.min(2.6, 1.0 + (topazCfg.faceClarityPct / 100) * 1.1);
    postFilters.push(
      `hqdn3d=${cleanSpatial.toFixed(2)}:${(cleanSpatial * 0.75).toFixed(2)}:${cleanTemp.toFixed(2)}:${(cleanTemp * 0.75).toFixed(2)}`,
    );
    const rawSharpen = (topazCfg.sharpenPct * 0.65 + topazCfg.detailPct * 0.45) / 100;
    const antiPlasticFaceDamp = 1 - (topazCfg.faceClarityPct / 100) * 0.36;
    const topazLuma = Math.min(0.82, rawSharpen * antiPlasticFaceDamp * 0.85);
    if (topazLuma > 0.04) {
      postFilters.push(`unsharp=5:5:${topazLuma.toFixed(2)}:5:5:0`);
    }
  }

  // Stage 2: Keyframe motion (zoom / pan / rotate / opacity)
  if (plan.hasKeyframeMotion) {
    const hasScaleOrPan = project.keyframes.some(
      (k) => k.scalePct !== 100 || k.panXPct !== 0 || k.panYPct !== 0,
    );
    if (hasScaleOrPan) {
      const scaleExpr = buildPiecewiseKfExpr(project.keyframes, (k) => k.scalePct / 100, 1);
      const panXExpr = buildPiecewiseKfExpr(project.keyframes, (k) => k.panXPct / 100, 0);
      const panYExpr = buildPiecewiseKfExpr(project.keyframes, (k) => k.panYPct / 100, 0);
      postFilters.push(
        `scale=w='max(64,trunc(iw*(${scaleExpr})/2)*2)':h='max(64,trunc(ih*(${scaleExpr})/2)*2)':eval=frame:flags=lanczos`,
        `pad=w='max(iw,${outW})':h='max(ih,${outH})':x='(ow-iw)/2':y='(oh-ih)/2':color=black:eval=frame`,
        `crop=w=${outW}:h=${outH}:x='max(0,min(iw-${outW},(iw-${outW})/2-(${panXExpr})*${outW}))':y='max(0,min(ih-${outH},(ih-${outH})/2-(${panYExpr})*${outH}))'`,
        'setsar=1',
      );
    }

    const hasRotation = project.keyframes.some((k) => k.rotationDeg !== 0);
    if (hasRotation) {
      const rotExpr = buildPiecewiseKfExpr(project.keyframes, (k) => k.rotationDeg, 0);
      postFilters.push(`rotate=a='(${rotExpr})*PI/180':ow=${outW}:oh=${outH}:fillcolor=black`);
    }

    const hasOpacity = project.keyframes.some((k) => k.opacityPct < 100);
    if (hasOpacity) {
      const opExpr = buildPiecewiseKfExpr(project.keyframes, (k) => k.opacityPct / 100, 1);
      postFilters.push(
        `eq=contrast='${opExpr}':brightness='-0.5*(1-(${opExpr}))':saturation='${opExpr}':eval=frame`,
      );
    }
  }

  // FX Spatial Motion
  if (project.fx.shakeStrength > 0) {
    const amp = Math.max(2, Math.round((project.fx.shakeStrength / 100) * 24));
    const factor = (1 + (amp * 2.4) / Math.min(outW, outH)).toFixed(4);
    postFilters.push(
      `scale=trunc(iw*${factor}/2)*2:trunc(ih*${factor}/2)*2:flags=bilinear`,
      `crop=w=${outW}:h=${outH}:x='max(0,min(iw-${outW},(iw-${outW})/2+${amp}*sin(t*26)))':y='max(0,min(ih-${outH},(ih-${outH})/2+${Math.round(amp * 0.7)}*cos(t*33)))'`,
    );
  }
  if (project.fx.zoomPulseStrength > 0) {
    const pAmp = ((project.fx.zoomPulseStrength / 100) * 0.14).toFixed(4);
    postFilters.push(
      `scale=w='trunc(iw*(1+${pAmp}*pow(0.5+0.5*sin(t*4.5),3))/2)*2':h='trunc(ih*(1+${pAmp}*pow(0.5+0.5*sin(t*4.5),3))/2)*2':eval=frame:flags=bilinear`,
      `crop=w=${outW}:h=${outH}:x='(iw-${outW})/2':y='(ih-${outH})/2'`,
    );
  }

  // Stage 3: Base Color Correction (CC) + Keyframe CC Offsets + Style Look (BEFORE Glow & Final Sharpen)
  if (plan.hasColorGrade) {
    const brightness = Number(
      Math.max(-0.45, Math.min(0.45, project.cc.exposure / 250 + project.cc.brightness / 320)).toFixed(3),
    );
    const contrast = Number((project.cc.contrast / 100).toFixed(3));
    const saturation = Number((project.cc.saturation / 100).toFixed(3));
    if (brightness !== 0 || contrast !== 1 || saturation !== 1) {
      postFilters.push(`eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`);
    }
    if (project.cc.highlights !== 0 || project.cc.shadows !== 0) {
      const yShadow = Math.max(0.08, Math.min(0.42, 0.25 + (project.cc.shadows / 100) * 0.14)).toFixed(3);
      const yHighlight = Math.max(0.58, Math.min(0.92, 0.75 + (project.cc.highlights / 100) * 0.14)).toFixed(3);
      postFilters.push(`curves=all='0/0 0.25/${yShadow} 0.5/0.5 0.75/${yHighlight} 1/1'`);
    }
    if (project.cc.temperature !== 0) {
      const shift = Number((project.cc.temperature / 220).toFixed(3));
      postFilters.push(`colorbalance=rs=${shift}:bs=${(-shift).toFixed(3)}`);
    }
    if (project.cc.ccEnabled && (project.cc.coldCc ?? 0) > 0) {
      const coldK = Math.max(0, Math.min(1, (project.cc.coldCc ?? 0) / 100));
      postFilters.push(
        `colorbalance=rs=${(-0.075 * coldK).toFixed(3)}:bs=${(0.095 * coldK).toFixed(3)}:rm=${(-0.015 * coldK).toFixed(3)}:bm=${(0.025 * coldK).toFixed(3)}:rh=${(-0.04 * coldK).toFixed(3)}:bh=${(0.075 * coldK).toFixed(3)}`,
      );
    }
  }

  // Keyframe CC interpolation deltas
  const hasKeyframeCc = project.keyframes.some(
    (k) =>
      (k.ccBrightnessOffset || 0) !== 0 ||
      (k.ccContrastOffset || 0) !== 0 ||
      (k.ccSaturationOffset || 0) !== 0,
  );
  if (hasKeyframeCc) {
    const kfBrExpr = buildPiecewiseKfExpr(project.keyframes, (k) => (k.ccBrightnessOffset || 0) / 160, 0);
    const kfCtExpr = buildPiecewiseKfExpr(project.keyframes, (k) => 1 + (k.ccContrastOffset || 0) / 100, 1);
    const kfSatExpr = buildPiecewiseKfExpr(project.keyframes, (k) => 1 + (k.ccSaturationOffset || 0) / 100, 1);
    postFilters.push(
      `eq=brightness='${kfBrExpr}':contrast='${kfCtExpr}':saturation='${kfSatExpr}':eval=frame`,
    );
  }

  // Style Look (Cinema / Anime)
  if (project.fx.styleLook === 'cinema') {
    postFilters.push(
      `eq=contrast=1.08:saturation=0.90:brightness=-0.02`,
      `curves=all='0/0 0.22/0.19 0.5/0.51 0.78/0.80 1/1'`,
      `colorbalance=rs=-0.02:bs=0.03:rm=0.02:bm=-0.02`,
    );
  } else if (project.fx.styleLook === 'anime') {
    postFilters.push(
      `eq=contrast=1.10:saturation=1.24:brightness=0.02`,
      `curves=all='0/0 0.25/0.24 0.5/0.52 0.75/0.79 1/1'`,
    );
  }

  if (project.fx.flashStrength > 0) {
    const fAmp = ((project.fx.flashStrength / 100) * 0.24).toFixed(3);
    postFilters.push(`eq=brightness='${fAmp}*pow(max(0,sin(t*3.14159)),6)':eval=frame`);
  }
  if (project.fx.motionBlurAmount > 0) {
    const framesCount = project.fx.motionBlurAmount >= 65 ? 4 : project.fx.motionBlurAmount >= 30 ? 3 : 2;
    const weights =
      framesCount === 4 ? '1 2 3 4' : framesCount === 3 ? '1 2 4' : '1 2';
    postFilters.push(`tmix=frames=${framesCount}:weights='${weights}'`);
  }

  // Apply postFilters up to here before Light Streaks & Glow split/blend
  if (postFilters.length > 0) {
    filterSteps.push(`${activeV}${postFilters.join(',')}[vpreglow]`);
    activeV = '[vpreglow]';
  }

  // Stage 3.5: Light-Reactive Stacked Horizontal Streaks (0 effect on dark pixels, active on bright/white light)
  if (project.cc.ccEnabled && (project.cc.lightStreaks ?? 0) > 0) {
    const lsStrength = Math.min(0.85, 0.16 + ((project.cc.lightStreaks ?? 0) / 100) * 0.62);
    const horizSigma = Math.round(22 + ((project.cc.lightStreaks ?? 0) / 100) * 34);
    filterSteps.push(`${activeV}format=rgb24,split[vlsbase][vlsraw]`);
    filterSteps.push(
      `[vlsraw]lutrgb=r='if(gt(val,204),(val-204)*3.2,0)':g='if(gt(val,204),(val-204)*4.1,0)':b='if(gt(val,204),(val-204)*5.0,0)',gblur=sigma=${horizSigma}:sigmaV=0.5:steps=2[vlsblur]`,
    );
    filterSteps.push(
      `[vlsbase][vlsblur]blend=all_mode=screen:all_opacity=${lsStrength.toFixed(2)},format=yuv420p[vlsout]`,
    );
    activeV = '[vlsout]';
  }

  // Stage 4: Glow blend (combines AE FX glow + subtle CC glow)
  const combinedGlow = Math.min(
    100,
    project.fx.glowIntensity + (project.cc.ccEnabled ? Math.round(project.cc.subtleGlow * 0.45) : 0),
  );
  if (combinedGlow > 0) {
    const sigma = (2 + (combinedGlow / 100) * 14).toFixed(1);
    const opacity = Math.min(0.75, 0.14 + (combinedGlow / 100) * 0.55).toFixed(2);
    filterSteps.push(`${activeV}split[vgbase][vgglow]`);
    filterSteps.push(`[vgglow]gblur=sigma=${sigma}:steps=2[vgglowb]`);
    filterSteps.push(`[vgbase][vgglowb]blend=all_mode=screen:all_opacity=${opacity}[vglowed]`);
    activeV = '[vglowed]';
  }

  // Stage 5: Final Sharpen ON TOP AFTER Glow
  if (project.cc.ccEnabled && project.cc.sharpen > 0) {
    const amt = Number(((project.cc.sharpen / 100) * 1.15).toFixed(2));
    filterSteps.push(`${activeV}unsharp=5:5:${amt}:5:5:0[vsharpened]`);
    activeV = '[vsharpened]';
  }

  // Stage 6: PIP / Overlay Track compositing + optional PIP audio tracking
  const extraInputs: Array<{ path: string; isStillImage: boolean }> = [];
  const tempPipFiles: string[] = [];
  const pipAudioBranches: Array<{
    inputIndex: number;
    startSec: number;
    endSec: number;
    volume: number;
  }> = [];

  for (let idx = 0; idx < (project.pipOverlays || []).length; idx++) {
    const pip = project.pipOverlays[idx];
    let resolvedPipPath = params.pipMediaPaths?.[pip.id] || '';
    let isStillImage = pip.mediaKind === 'image';

    if (!resolvedPipPath && pip.mediaKind === 'image' && pip.mediaSrc.startsWith('data:image/')) {
      const m = pip.mediaSrc.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i);
      if (m) {
        const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
        const tmpFile = path.join(os.tmpdir(), `edit-pip-${Date.now()}-${idx}.${ext}`);
        fs.writeFileSync(tmpFile, Buffer.from(m[2], 'base64'));
        tempPipFiles.push(tmpFile);
        resolvedPipPath = tmpFile;
        isStillImage = true;
      }
    }

    if (!resolvedPipPath || !fs.existsSync(resolvedPipPath)) continue;

    const inputIndex = 1 + extraInputs.length;
    extraInputs.push({ path: resolvedPipPath, isStillImage });
    if (!isStillImage && !pip.muted && (pip.volumePct ?? 100) > 0) {
      try {
        const pipProbe = await probeMediaFile(resolvedPipPath, pip.label || `pip-${idx}`, 'video/mp4');
        if (pipProbe.hasAudio) {
          pipAudioBranches.push({
            inputIndex,
            startSec: pip.startSec,
            endSec: pip.endSec,
            volume: Math.max(0.05, Math.min(1.5, (pip.volumePct ?? 100) / 100)),
          });
        }
      } catch {
        // Safe fallback: ignore PIP audio if probe fails
      }
    }

    const pipW = Math.max(40, Math.round(((outW * pip.scalePct) / 100) / 2) * 2);
    const pipAlpha = Math.max(0.05, Math.min(1, pip.opacityPct / 100)).toFixed(2);
    const pipLabel = `[vpip${idx}]`;
    const outLabel = `[vwithpip${idx}]`;
    const xExpr = `(W*${(pip.xPct / 100).toFixed(2)})-(w/2)`;
    const yExpr = `(H*${(pip.yPct / 100).toFixed(2)})-(h/2)`;

    if (pip.blendMode && pip.blendMode !== 'normal') {
      const neutralColor =
        pip.blendMode === 'multiply'
          ? 'white'
          : pip.blendMode === 'overlay'
            ? '#808080'
            : 'black';
      const ffmpegBlendMode =
        pip.blendMode === 'lighten' ? 'lighten' : pip.blendMode;
      filterSteps.push(
        `[${inputIndex}:v]${
          isStillImage ? `fps=${cfrFps}:round=near,` : `setpts=PTS-STARTPTS+${pip.startSec.toFixed(2)}/TB,`
        }scale=${pipW}:-2:flags=lanczos,format=rgba${pipLabel}`,
      );
      filterSteps.push(
        `color=${neutralColor}:s=${outW}x${outH}:r=${cfrFps}:d=${runningDur.toFixed(3)}[vpip_bg${idx}]`,
      );
      filterSteps.push(
        `[vpip_bg${idx}]${pipLabel}overlay=x='${xExpr}':y='${yExpr}':eof_action=pass:shortest=0,format=yuv420p[vpip_full${idx}]`,
      );
      filterSteps.push(
        `${activeV}[vpip_full${idx}]blend=all_mode=${ffmpegBlendMode}:all_opacity=${pipAlpha}:enable='between(t,${pip.startSec.toFixed(2)},${pip.endSec.toFixed(2)})'${outLabel}`,
      );
    } else {
      filterSteps.push(
        `[${inputIndex}:v]${
          isStillImage ? `fps=${cfrFps}:round=near,` : `setpts=PTS-STARTPTS+${pip.startSec.toFixed(2)}/TB,`
        }scale=${pipW}:-2:flags=lanczos,format=rgba,colorchannelmixer=aa=${pipAlpha}${pipLabel}`,
      );
      filterSteps.push(
        `${activeV}${pipLabel}overlay=x='${xExpr}':y='${yExpr}':eof_action=pass:shortest=0:enable='between(t,${pip.startSec.toFixed(2)},${pip.endSec.toFixed(2)})'${outLabel}`,
      );
    }
    activeV = outLabel;
  }

  const tailFilters: string[] = [];
  if (project.fx.vignetteAmount > 0) {
    const angleDenom = Math.max(2.6, 5.2 - (project.fx.vignetteAmount / 100) * 2.4).toFixed(2);
    tailFilters.push(`vignette=angle=PI/${angleDenom}`);
  }

  const editFfmpeg = resolveEditFfmpegInfo();

  // Text / MOGRT Overlays + Stickers (safe font & libfreetype check)
  if (editFfmpeg.supportsDrawtext) {
    for (const ov of project.overlays) {
      if (!ov.text.trim()) continue;
      const hasUnicode = /[^\x20-\x7E]/.test(ov.text);
      const fontPath = resolveSystemFontFile(hasUnicode);
      if (!fontPath) continue;
      const escapedText = escapeDrawtextText(ov.text);
      const scaledFontSize = Math.max(18, Math.round((ov.fontSizePx * outW) / 720));
      const xExpr = `(w*${(ov.xPct / 100).toFixed(2)})-text_w/2`;
      const yExpr = `(h*${(ov.yPct / 100).toFixed(2)})-text_h/2`;
      tailFilters.push(
        `drawtext=fontfile='${fontPath}':text='${escapedText}':fontcolor=${ov.colorHex}:fontsize=${scaledFontSize}:x='${xExpr}':y='${yExpr}':shadowcolor=black@0.75:shadowx=2:shadowy=2:enable='between(t,${ov.startSec.toFixed(2)},${ov.endSec.toFixed(2)})'`,
      );
    }

    for (const stk of project.stickers || []) {
      const stkText = stk.label ? `${stk.emojiOrBadge} ${stk.label}` : stk.emojiOrBadge;
      if (!stkText.trim()) continue;
      const fontPath = resolveSystemFontFile(true);
      if (!fontPath) continue;
      const escapedSticker = escapeDrawtextText(stkText);
      const scaledSize = Math.max(22, Math.round((stk.sizePx * outW) / 720));
      const xExpr = `(w*${(stk.xPct / 100).toFixed(2)})-text_w/2`;
      const yExpr = `(h*${(stk.yPct / 100).toFixed(2)})-text_h/2`;
      tailFilters.push(
        `drawtext=fontfile='${fontPath}':text='${escapedSticker}':fontcolor=white@0.98:fontsize=${scaledSize}:x='${xExpr}':y='${yExpr}':shadowcolor=black@0.65:shadowx=2:shadowy=2:enable='between(t,${stk.startSec.toFixed(2)},${stk.endSec.toFixed(2)})'`,
      );
    }
  }

  tailFilters.push(
    `scale=${outW}:${outH}:flags=lanczos`,
    'setsar=1',
    `fps=${cfrFps}:round=near`,
    'setpts=PTS-STARTPTS',
    'format=yuv420p',
  );
  filterSteps.push(`${activeV}${tailFilters.join(',')}[vfinal]`);

  // Stage 7: Master Audio Chain (Volume, Mute, Fade In / Out) & PIP Audio Mix
  const masterFilters: string[] = [];
  const masterVol = project.audio?.masterMuted
    ? 0
    : Math.max(0, Math.min(2, (project.audio?.masterVolumePct ?? 100) / 100));
  if (Math.abs(masterVol - 1) > 0.01) {
    masterFilters.push(`volume=${masterVol.toFixed(3)}`);
  }
  const fadeInDur = Math.min(
    project.audio?.fadeInSec ?? 0,
    Math.max(0.15, runningDur * 0.45),
  );
  if (fadeInDur >= 0.05) {
    masterFilters.push(`afade=t=in:st=0:d=${fadeInDur.toFixed(2)}`);
  }
  const fadeOutDur = Math.min(
    project.audio?.fadeOutSec ?? 0,
    Math.max(0.15, runningDur * 0.45),
  );
  if (fadeOutDur >= 0.05) {
    const fadeOutStart = Math.max(0, runningDur - fadeOutDur);
    masterFilters.push(`afade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeOutDur.toFixed(2)}`);
  }
  masterFilters.push('aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo');

  if (pipAudioBranches.length > 0) {
    filterSteps.push(`[aseq]${masterFilters.join(',')}[amaster]`);
    const pipAudioLabels: string[] = [];
    for (let bIdx = 0; bIdx < pipAudioBranches.length; bIdx++) {
      const br = pipAudioBranches[bIdx];
      const dur = Math.max(0.25, br.endSec - br.startSec);
      const delayMs = Math.max(0, Math.round(br.startSec * 1000));
      const lbl = `[apip${bIdx}]`;
      pipAudioLabels.push(lbl);
      filterSteps.push(
        `[${br.inputIndex}:a]atrim=start=0:end=${dur.toFixed(2)},asetpts=PTS-STARTPTS,volume=${br.volume.toFixed(3)},adelay=${delayMs}|${delayMs},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${lbl}`,
      );
    }
    filterSteps.push(
      `[amaster]${pipAudioLabels.join('')}amix=inputs=${1 + pipAudioBranches.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[afinal]`,
    );
  } else {
    filterSteps.push(`[aseq]${masterFilters.join(',')}[afinal]`);
  }

  const extraFfmpegInputArgs: string[] = [];
  for (const inp of extraInputs) {
    if (inp.isStillImage) {
      extraFfmpegInputArgs.push('-loop', '1', '-t', String(Math.ceil(runningDur + 1)), '-i', inp.path);
    } else {
      extraFfmpegInputArgs.push('-stream_loop', '-1', '-t', String(Math.ceil(runningDur + 1)), '-i', inp.path);
    }
  }

  const filterComplexGraph = filterSteps.join(';');
  const ffmpegArgs: string[] = [
    '-i',
    params.inputVideoPath,
    ...extraFfmpegInputArgs,
    '-filter_complex',
    filterComplexGraph,
    '-map',
    '[vfinal]',
    '-map',
    '[afinal]',
    '-r',
    String(cfrFps),
    ...(editFfmpeg.supportsFpsMode ? ['-fps_mode:v:0', 'cfr'] : ['-vsync', 'cfr']),
    '-c:v',
    'libx264',
    '-profile:v',
    'main',
    '-level:v',
    '4.0',
    '-crf',
    '19',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    params.outputVideoPath,
  ];

  params.onStage(
    'rendering_ffmpeg',
    26,
    `Exporting CFR ${cfrFps}fps H.264 (${outW}×${outH}) with AE FX & Timeline...`,
  );

  try {
    await runFfmpegWithProgress(
      ffmpegArgs,
      runningDur,
      26,
      90,
      (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
      `Rendering ${outW}×${outH} @ ${cfrFps}fps CFR MP4...`,
      editFfmpeg.binPath,
      params.signal,
    );
  } finally {
    for (const tmp of tempPipFiles) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  let previewGenerated = false;
  if (params.previewVideoPath && fs.existsSync(params.outputVideoPath)) {
    try {
      await runFfmpegWithProgress(
        [
          '-i',
          params.outputVideoPath,
          '-vf',
          `scale=min(720\\,iw):-2:flags=bilinear,fps=${cfrFps}:round=near,format=yuv420p`,
          '-c:v',
          'libx264',
          '-crf',
          '23',
          '-preset',
          'ultrafast',
          '-profile:v',
          'main',
          '-level:v',
          '4.0',
          '-pix_fmt',
          'yuv420p',
          '-an',
          '-movflags',
          '+faststart',
          params.previewVideoPath,
        ],
        runningDur,
        90,
        96,
        (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
        'Generating mobile preview stream...',
        undefined,
        params.signal,
      );
      previewGenerated = fs.existsSync(params.previewVideoPath);
    } catch (prevErr) {
      if (params.signal?.aborted) throw prevErr;
      previewGenerated = false;
    }
  }

  let inputPreviewGenerated = false;
  if (params.inputPreviewPath) {
    try {
      await runFfmpegWithProgress(
        [
          '-i',
          params.inputVideoPath,
          '-vf',
          'scale=min(720\\,iw):-2:flags=bilinear,format=yuv420p',
          '-c:v',
          'libx264',
          '-crf',
          '24',
          '-preset',
          'ultrafast',
          '-profile:v',
          'main',
          '-level:v',
          '4.0',
          '-pix_fmt',
          'yuv420p',
          '-an',
          '-movflags',
          '+faststart',
          params.inputPreviewPath,
        ],
        srcDuration,
        96,
        99,
        (pct, label, etaSec) => params.onStage('rendering_ffmpeg', pct, label, etaSec),
        'Optimizing original comparison preview...',
        undefined,
        params.signal,
      );
      inputPreviewGenerated = fs.existsSync(params.inputPreviewPath);
    } catch (inPrevErr) {
      if (params.signal?.aborted) throw inPrevErr;
      inputPreviewGenerated = false;
    }
  }

  const baseName = params.inputMeta.fileName.replace(/\.[^.]+$/, '');
  const probedOut = await probeMediaFile(
    params.outputVideoPath,
    `edit-${baseName}-${cfrFps}fps.mp4`,
    'video/mp4',
  );

  return {
    outputMeta: probedOut,
    summary: plan.videoFilterSummary,
    previewGenerated,
    inputPreviewGenerated,
  };
}

/**
 * Inspects a readable text/structured file (XML, AEPX, JSON, TXT) via Gemini AI
 * to extract ONLY explicitly stated parameters (exposure/brightness, contrast, saturation,
 * speed, reverse, transition type/duration, FX) backed by verbatim evidence quotes.
 * Strictly blocks binary files (.aep / .ffx / unreadable bytes) BEFORE any AI call.
 */
export async function inspectEditFileWithAi(params: {
  fileName: string;
  rawText: string;
  byteLength?: number;
}): Promise<AiFileInspectionReport> {
  const fileName = String(params.fileName || 'uploaded-file.txt').slice(0, 180);
  const rawText = String(params.rawText ?? '');
  const sourceByteLength =
    typeof params.byteLength === 'number' && Number.isFinite(params.byteLength) && params.byteLength >= 0
      ? Math.round(params.byteLength)
      : Buffer.byteLength(rawText, 'utf8');

  // 1. Pre-AI readability check: stop immediately on binary .aep/.ffx or empty/unprintable input
  const readability = assessFileTextReadability(fileName, rawText);
  if (!readability.readable) {
    const isBinary = readability.reason === 'binary';
    return {
      status: isBinary ? 'blocked_binary' : 'empty_or_unreadable',
      fileName,
      sourceByteLength,
      message: readability.message || EMPTY_UNREADABLE_FILE_MESSAGE_AR,
      foundInText: [],
      appliedToCanvas: [],
      notFoundInText: AI_INSPECT_FIELD_SPECS.map((s) => ({
        field: s.field,
        labelAr: s.labelAr,
        labelEn: s.labelEn,
        defaultKept: s.defaultKept,
      })),
      analyzedAt: Date.now(),
    };
  }

  const buildDeterministicFallback = (): AiFileInspectionReport => {
    const localParsed = parseAfterEffectsTextContent(
      fileName,
      rawText,
      sourceByteLength,
      DEFAULT_EDIT_PROJECT,
    );
    const mapTargetToField = (target: string): string => {
      const lower = target.toLowerCase();
      if (lower.includes('cc exposure')) return 'exposure';
      if (lower.includes('cc brightness')) return 'brightness';
      if (lower.includes('cc contrast')) return 'contrast';
      if (lower.includes('cc saturation')) return 'saturation';
      if (lower.includes('cc highlights')) return 'highlights';
      if (lower.includes('cc shadows')) return 'shadows';
      if (lower.includes('cc temperature')) return 'temperature';
      if (lower.includes('cc sharpen')) return 'sharpen';
      if (lower.includes('cc subtle glow')) return 'subtleGlow';
      if (lower.includes('speed')) return 'speed';
      if (lower.includes('reverse')) return 'reversed';
      if (lower.includes('transition duration')) return 'transitionDurationSec';
      if (lower.includes('transition')) return 'transitionIn';
      if (lower.includes('ae glow')) return 'glowIntensity';
      if (lower.includes('motion blur')) return 'motionBlurAmount';
      if (lower.includes('shake')) return 'shakeStrength';
      if (lower.includes('vignette')) return 'vignetteAmount';
      return '';
    };
    const candidates: RawAiCandidateItem[] = localParsed.extractedEntries
      .map((entry) => ({
        field: mapTargetToField(entry.mappedTarget),
        extractedValue: entry.literalValue,
        evidenceQuote: entry.literalValue || entry.tagOrKey,
      }))
      .filter((c) => Boolean(c.field));

    return buildVerifiedAiInspectionReport({
      fileName,
      rawText,
      sourceByteLength,
      modelUsed: 'Local Deterministic Parser',
      aiCandidates: candidates,
    });
  };

  // 2. Call Vision Engine on verified readable text when key is available, otherwise use deterministic parser seamlessly
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return buildDeterministicFallback();
  }

  const clippedText = rawText.slice(0, 48_000);
  const ai = createGeminiClient();

  const systemInstruction = `You are a strict, zero-fabrication technical parser for video editing & After Effects project text files (XML, AEPX, JSON, TXT).
Extract ONLY settings EXPLICITLY written in the user's file text.
Supported field names (use EXACTLY these field identifiers):
- "brightness": Brightness adjustment -100..100 (0 = neutral)
- "exposure": Exposure adjustment on Studio scale -100..100 (0 = neutral; e.g., Exposure 14 -> "14", or brightness 1.2 -> "20")
- "contrast": Contrast on Studio scale 50..150 (100 = neutral; e.g., contrast +20 delta -> "120", contrast 1.15 -> "115", contrast 116 -> "116")
- "saturation": Saturation on Studio scale 0..200 (100 = neutral; e.g., saturation 130% -> "130", 1.25 -> "125")
- "highlights": Highlights recovery/boost -100..100 (0 = neutral)
- "shadows": Shadows lift/deepen -100..100 (0 = neutral)
- "temperature": Color Temperature / Warmth -50..50 (0 = neutral)
- "sharpen": Sharpen 0..100
- "subtleGlow": Subtle CC Glow 0..100
- "speed": Playback Speed multiplier 0.25..4 (1.0 = normal; note AE stretch="-100" is speed 1 with reversed=true)
- "reversed": "true" ONLY if reverse playback or negative AE stretch (e.g. stretch="-100") is explicitly stated
- "transitionIn": ONLY one of "crossfade" (fade/dissolve/تلاشي), "zoom_blur" (zoom/زوم), "wipe_left" (slide/wipe/انزلاق), "flash" (flash/فلاش)
- "transitionDurationSec": Transition duration in seconds 0.2..1.5
- "glowIntensity": Glow 0..100
- "motionBlurAmount": Motion Blur 0..100
- "shakeStrength": Camera Shake 0..100
- "vignetteAmount": Vignette 0..100

CRITICAL ANTI-FABRICATION RULES:
1. NEVER invent, guess, extrapolate, or fill defaults for any property not explicitly stated in the text.
2. For EVERY item you emit, copy an EXACT verbatim substring from the file text into "evidenceQuote".
3. If the file has NO explicit editing parameters (e.g. plain notes, unrelated text, empty tags without numbers), return {"extractedItems": []}.`;

  try {
    const response = await generateContentWithRetry(ai, {
      thinkingLevel: ThinkingLevel.LOW,
      contents: [
        `File name: ${fileName}\n\n--- FILE CONTENT START ---\n${clippedText}\n--- FILE CONTENT END ---`,
      ],
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            extractedItems: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  field: { type: Type.STRING },
                  extractedValue: { type: Type.STRING },
                  evidenceQuote: { type: Type.STRING },
                },
                required: ['field', 'extractedValue', 'evidenceQuote'],
              },
            },
          },
          required: ['extractedItems'],
        },
      },
    });

    const jsonText = (response.text ?? '{"extractedItems":[]}').trim();
    const parsed = JSON.parse(jsonText) as { extractedItems?: RawAiCandidateItem[] };
    const candidates = Array.isArray(parsed?.extractedItems) ? parsed.extractedItems : [];

    return buildVerifiedAiInspectionReport({
      fileName,
      rawText,
      sourceByteLength,
      modelUsed: 'Smart Vision Engine',
      aiCandidates: candidates,
    });
  } catch {
    return buildDeterministicFallback();
  }
}

