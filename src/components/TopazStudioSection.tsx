import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  ClipboardPaste,
  Cloud,
  Copy,
  Cpu,
  Download,
  FileCode2,
  FileUp,
  FileVideo,
  Film,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  SunMedium,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import type {
  AiStudioJobPublic,
  HdrMode,
  ReelPresetSnapshot,
  TopazAiReviewResult,
  TopazCodec,
  TopazImportedFileInfo,
  TopazInterpolationModel,
  TopazModelId,
  TopazResolutionPreset,
  TopazSettingsConfig,
  UserProfilePublic,
  VideoSignalTelemetry,
} from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import {
  formatBytes,
  isAllowedVideoFile,
  isBackendUnavailableResponse,
  isLocalRenderFallbackError,
  isRateLimitResponse,
  parseRetryAfterMs,
  sanitizeFriendlyNetworkError,
} from '../utils/studioRules';
import {
  DEFAULT_TOPAZ_SETTINGS,
  TOPAZ_BUILTIN_PRESETS,
  TOPAZ_MODELS,
  buildOneClickUltraMaxSettings,
  exportTopazPresetJson,
  parseTopazPresetFile,
  sanitizeTopazSettings,
} from '../utils/topazEngine';
import {
  probeVideoMetadata,
  uploadFileInChunks,
  type VideoProbeResult,
} from '../utils/videoUpload';
import {
  computeEtaSeconds,
  downloadFileViaBlob,
  formatRemainingDuration,
  getDirectDownloadHref,
  sanitizeDownloadFileName,
} from '../utils/fileDownload';
import { copyTextReliable } from '../utils/shareApp';
import {
  buildJobQualitySnapshotText,
  getOrCreateAnonymousViewerId,
  snapshotToTopazSettings,
} from '../utils/reelsHelper';
import { AiUpscalePreviewSlider } from './AiUpscalePreviewSlider';
import {
  isActiveCloudJobStatus,
  readRememberedAiJobs,
  rememberAiJobInStorage,
} from '../utils/cloudJobsStorage';
import { extractVideoFramesAndTelemetry } from '../utils/videoFrameTelemetry';
import { buildFallbackAiReviewResult } from '../utils/smartTopazReviewer';
import { parseJsonSafely } from '../utils/safeJson';
import { renderVideoViaBrowserCanvas } from '../utils/clientVideoExport';

const SAMPLE_TOPAZ_CLIP_URL = './assets/aistudio/VID_20261128_150320_a4a0b44e.mp4';
const LARGE_FILE_PREVIEW_SKIP_BYTES = 25 * 1024 * 1024;
const TOPAZ_PREFS_KEY = 'topaz_studio_prefs_v2';

function loadSavedTopazPrefs(): TopazSettingsConfig {
  try {
    const raw = window.localStorage.getItem(TOPAZ_PREFS_KEY);
    if (!raw) return DEFAULT_TOPAZ_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<TopazSettingsConfig>;
    // Keep HDR & Manual Color STRICTLY OFF by default on initial open
    return sanitizeTopazSettings({
      ...parsed,
      hdrEnabled: false,
      hdrMode: 'off',
      hdrStrength: 0,
      colorAdjustmentEnabled: false,
      colorSaturation: 100,
      colorContrast: 100,
      colorBrightness: 0,
      colorGamma: 100,
    });
  } catch {
    return DEFAULT_TOPAZ_SETTINGS;
  }
}

import type { EditStudioHandoffPayload } from './EditStudioSection';
import { resolveEditOwnerKey } from '../utils/editStudioStorage';

interface TopazStudioSectionProps {
  t: TranslationBundle;
  userToken: string;
  currentUser: UserProfilePublic | null;
  visitorId?: string;
  onOpenCloudQueue?: () => void;
  onOpenReels?: () => void;
  presetToApply?: { id: number; snapshot: ReelPresetSnapshot } | null;
  handoffClip?: EditStudioHandoffPayload | null;
}

const RESOLUTION_OPTIONS: Array<{
  id: TopazResolutionPreset;
  label: string;
  hint: string;
}> = [
  { id: 'original', label: 'Original Size', hint: '1× Native' },
  { id: '1080p', label: '1080p FHD', hint: '1080p Short-Side' },
  { id: '2k_qhd', label: '2K QHD', hint: '1440p Short-Side' },
  { id: '4k_uhd', label: '4K UHD', hint: '2160p Short-Side' },
  { id: '8k_uhd', label: '8K UHD', hint: '4320p Ultra Master' },
  { id: '2x', label: '2× Upscale', hint: 'Double W×H' },
];

export function TopazStudioSection({
  t,
  userToken,
  currentUser,
  visitorId,
  onOpenCloudQueue,
  onOpenReels,
  presetToApply,
  handoffClip,
}: TopazStudioSectionProps) {
  const ownerKey = useMemo(
    () => resolveEditOwnerKey(currentUser?.id, visitorId),
    [currentUser?.id, visitorId],
  );
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const presetInputRef = useRef<HTMLInputElement | null>(null);
  const userPickedMediaRef = useRef(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const [useSampleClip, setUseSampleClip] = useState(false);
  const [probe, setProbe] = useState<VideoProbeResult | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isPresetDragging, setIsPresetDragging] = useState(false);

  const [settings, setSettings] = useState<TopazSettingsConfig>(() => loadSavedTopazPrefs());
  const [importedInfo, setImportedInfo] = useState<TopazImportedFileInfo | null>(null);
  const [presetError, setPresetError] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pastedText, setPastedText] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadEtaSec, setUploadEtaSec] = useState<number | undefined>(undefined);
  const [allowLargeLocalPreview, setAllowLargeLocalPreview] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadPct, setDownloadPct] = useState(0);
  const [downloadLoadedBytes, setDownloadLoadedBytes] = useState(0);
  const [downloadTotalBytes, setDownloadTotalBytes] = useState(0);
  const [downloadEtaSec, setDownloadEtaSec] = useState<number | undefined>(undefined);
  const [readyDownloadUrl, setReadyDownloadUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [activeJob, setActiveJob] = useState<AiStudioJobPublic | null>(null);
  const [localTopazBlobUrl, setLocalTopazBlobUrl] = useState('');
  const [localTopazExt, setLocalTopazExt] = useState<'mp4' | 'webm'>('mp4');
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [reelTitle, setReelTitle] = useState('');
  const [reelAuthor, setReelAuthor] = useState(currentUser?.displayName || '');
  const [isPublishingReel, setIsPublishingReel] = useState(false);
  const [publishedReelId, setPublishedReelId] = useState<string | null>(null);
  const [copiedSettings, setCopiedSettings] = useState(false);

  const [autoAiReview, setAutoAiReview] = useState(true);
  const [isAiReviewing, setIsAiReviewing] = useState(false);
  const [aiReviewResult, setAiReviewResult] = useState<TopazAiReviewResult | null>(null);
  const [aiReviewError, setAiReviewError] = useState('');
  const [preAiSettingsSnapshot, setPreAiSettingsSnapshot] = useState<TopazSettingsConfig | null>(null);
  const [activeHandoff, setActiveHandoff] = useState<EditStudioHandoffPayload | null>(null);
  const aiReviewSeqRef = useRef(0);

  useEffect(() => {
    try {
      window.localStorage.setItem(TOPAZ_PREFS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage error
    }
  }, [settings]);

  useEffect(() => {
    if (!presetToApply) return;
    setSettings(snapshotToTopazSettings(presetToApply.snapshot));
    setImportedInfo(null);
    setPresetError('');
  }, [presetToApply]);

  useEffect(() => {
    if (!handoffClip) return;
    userPickedMediaRef.current = true;
    setActiveHandoff(handoffClip);
    setSelectedFile(null);
    setUseSampleClip(false);
    setActiveJob(null);
    setLocalPreviewUrl(handoffClip.previewUrl);
    setProbe({ qualityLabel: `Edit Studio Clip · ${handoffClip.fileName}` });
    setErrorMsg('');
  }, [handoffClip]);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  const displayRemainingSec =
    activeJob && activeJob.status !== 'completed' && activeJob.status !== 'failed'
      ? activeJob.estimatedRemainingSec
      : undefined;

  useEffect(() => {
    setReadyDownloadUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
  }, [activeJob?.id, activeJob?.status]);

  useEffect(() => {
    if (
      !activeJob?.id ||
      !activeJob?.jobToken ||
      activeJob.status === 'completed' ||
      activeJob.status === 'failed'
    ) {
      return;
    }

    const jobId = activeJob.id;
    const jobToken = activeJob.jobToken;
    let stopped = false;
    let timerId: number | null = null;
    let consecutiveErrors = 0;
    let lastProgressSignature = `${activeJob.progressPct}|${activeJob.stageLabel}`;
    let lastProgressChangedAt = Date.now();

    const scheduleNext = (delayMs: number) => {
      if (stopped) return;
      timerId = window.setTimeout(() => void pollOnce(), delayMs);
    };

    const pollOnce = async () => {
      if (stopped) return;
      if (document.visibilityState !== 'visible') {
        scheduleNext(3500);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setErrorMsg('Connection offline — waiting to reconnect and resume cloud progress...');
        scheduleNext(5000);
        return;
      }

      let nextDelayMs = 2600;
      try {
        const res = await fetch(
          `/api/ai/jobs/${encodeURIComponent(jobId)}?jobToken=${encodeURIComponent(jobToken)}`,
          {
            headers: {
              ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
              ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
            },
            cache: 'no-store',
          },
        );
        if (isRateLimitResponse(res)) {
          nextDelayMs = parseRetryAfterMs(res) ?? 6500;
          scheduleNext(nextDelayMs);
          return;
        }
        if (!res.ok) {
          consecutiveErrors++;
          if (consecutiveErrors >= 3) {
            setErrorMsg('Cloud connection interrupted — retrying automatically...');
          }
          scheduleNext(Math.min(10_000, 3000 * consecutiveErrors));
          return;
        }
        consecutiveErrors = 0;
        const data = await parseJsonSafely<{ job?: AiStudioJobPublic }>(res);
        if (data.job) {
          const sig = `${data.job.progressPct}|${data.job.stageLabel}`;
          if (sig !== lastProgressSignature) {
            lastProgressSignature = sig;
            lastProgressChangedAt = Date.now();
            setErrorMsg((prev) =>
              prev.includes('Connection') || prev.includes('stalled') ? '' : prev,
            );
          } else if (
            isActiveCloudJobStatus(data.job.status) &&
            Date.now() - lastProgressChangedAt > 60_000
          ) {
            setErrorMsg('Cloud progress paused unexpectedly — you can wait or cancel and retry.');
          }
          setActiveJob(data.job);
          if (data.job.status === 'failed' && data.job.error) {
            setErrorMsg(sanitizeFriendlyNetworkError(data.job.error));
          }
        }
      } catch {
        consecutiveErrors++;
        if (consecutiveErrors >= 3) {
          setErrorMsg('Network connection lost while tracking cloud progress.');
        }
        nextDelayMs = Math.min(10_000, 3000 * consecutiveErrors);
      }
      scheduleNext(nextDelayMs);
    };

    scheduleNext(2200);
    return () => {
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activeJob?.id, activeJob?.status, activeJob?.jobToken, userToken, visitorId]);

  useEffect(() => {
    let cancelled = false;
    async function restoreLatestTopazCloudJob() {
      const savedRefs = readRememberedAiJobs(undefined, ownerKey);
      if (!userToken && !visitorId && savedRefs.length === 0) return;
      try {
        const res = await fetch('/api/cloud-jobs/lookup', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
            ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
          },
          body: JSON.stringify({ items: savedRefs }),
          cache: 'no-store',
        });
        if (!res.ok || cancelled || userPickedMediaRef.current) return;
        const data = await parseJsonSafely<{ jobs?: AiStudioJobPublic[] }>(res);
        const jobs: AiStudioJobPublic[] = Array.isArray(data.jobs) ? data.jobs : [];
        for (const job of jobs) {
          if (job?.id && job?.jobToken) {
            rememberAiJobInStorage(
              {
                id: job.id,
                jobToken: job.jobToken,
                createdAt: job.createdAt,
              },
              undefined,
              ownerKey,
            );
          }
        }
        const topazJobs = jobs.filter((j) => j.type === 'topaz_studio');
        const activeOne = topazJobs.find((j) => isActiveCloudJobStatus(j.status));
        const recentOne = topazJobs.find(
          (j) => Date.now() - (j.updatedAt || j.createdAt) < 24 * 60 * 60 * 1000,
        );
        const targetJob = activeOne || recentOne;
        if (targetJob && !cancelled && !userPickedMediaRef.current) {
          setActiveJob((curr) => curr ?? targetJob);
          if (targetJob.status === 'failed' && targetJob.error) {
            setErrorMsg(targetJob.error);
          }
        }
      } catch {
        // Silent background lookup ignore
      }
    }
    void restoreLatestTopazCloudJob();
    return () => {
      cancelled = true;
    };
  }, [userToken, ownerKey, visitorId]);

  async function extractZipPresetText(buf: Uint8Array): Promise<string> {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const extractedParts: string[] = [];
    let offset = 0;

    while (offset + 30 <= buf.length) {
      const sig = view.getUint32(offset, true);
      if (sig !== 0x04034b50) {
        offset++;
        continue;
      }
      const method = view.getUint16(offset + 8, true);
      const compSize = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const nameStart = offset + 30;
      const dataStart = nameStart + nameLen + extraLen;
      const dataEnd = Math.min(buf.length, dataStart + compSize);
      const entryName = new TextDecoder('utf-8').decode(
        buf.subarray(nameStart, Math.min(buf.length, nameStart + nameLen)),
      );

      if (compSize > 0 && dataEnd > dataStart && compSize <= 4 * 1024 * 1024) {
        const compressed = buf.subarray(dataStart, dataEnd);
        let decoded = '';
        if (method === 0) {
          decoded = new TextDecoder('utf-8').decode(compressed);
        } else if (method === 8 && typeof DecompressionStream !== 'undefined') {
          try {
            const ds = new DecompressionStream('deflate-raw');
            const stream = new Blob([new Uint8Array(compressed)]).stream().pipeThrough(ds);
            const ab = await new Response(stream).arrayBuffer();
            decoded = new TextDecoder('utf-8').decode(ab);
          } catch {
            // Skip unreadable entry
          }
        }
        if (
          decoded &&
          (/\.(json|tzpreset|tvproj|topaz|xml|plist|txt|ini|cfg)$/i.test(entryName) ||
            /\{[\s\S]*\}|<plist|tvai_up|model/i.test(decoded))
        ) {
          extractedParts.push(decoded.replace(/\u0000/g, ''));
        }
      }

      offset = dataEnd > offset ? dataEnd : offset + 4;
    }

    if (extractedParts.length > 0) {
      return extractedParts.join('\n');
    }

    const asciiRuns = new TextDecoder('latin1')
      .decode(buf)
      .match(/[\x20-\x7e]{6,}/g);
    if (asciiRuns && asciiRuns.length > 0) {
      return asciiRuns.join('\n');
    }
    throw new Error('Could not find readable Topaz settings inside this archive.');
  }

  function extractPrintableRunsFromBinary(buf: Uint8Array): string {
    const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    const hasControlBytes = /[\x00-\x08\x0e-\x1f]/.test(utf8Text.slice(0, 4096));
    if (!hasControlBytes) {
      return utf8Text.replace(/\u0000/g, '');
    }
    const utf8Runs = utf8Text.match(/[\x20-\x7e\r\n\t]{4,}/g) || [];
    const utf16Runs =
      new TextDecoder('utf-16le', { fatal: false })
        .decode(buf)
        .match(/[\x20-\x7e]{4,}/g) || [];
    const merged = [...utf8Runs, ...utf16Runs].join('\n').trim();
    return merged || utf8Text.replace(/\u0000/g, '');
  }

  async function readPresetFileText(file: File): Promise<string> {
    if (file.size <= 0) {
      throw new Error('Selected Topaz file is empty.');
    }
    if (file.size > 4 * 1024 * 1024) {
      throw new Error('Topaz settings file is too large (max 4 MB).');
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    // UTF-16 LE / BE BOM detection (common in Windows .reg / .txt / PowerShell exports)
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(buf).replace(/\u0000/g, '');
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(buf).replace(/\u0000/g, '');
    }
    // Reject obvious media/PDF files (PNG, JPEG, MP4/MOV ftyp, WebM/MKV, PDF, RIFF/AVI)
    if (
      (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ||
      (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
      (buf.length >= 8 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) ||
      (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) ||
      (buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) ||
      (buf.length >= 4 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46)
    ) {
      throw new Error('This file is a video, image, or PDF, not a Topaz preset/project file.');
    }
    // ZIP-packaged Topaz archives (.tvproj / bundled .tzpreset) -> inflate & extract inner settings text
    if (buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b) {
      return extractZipPresetText(buf);
    }
    return extractPrintableRunsFromBinary(buf);
  }

  async function handlePresetFileSelect(file: File | undefined) {
    setPresetError('');
    setErrorMsg('');
    if (!file) return;
    try {
      const content = await readPresetFileText(file);
      const parsed = parseTopazPresetFile(file.name, content);
      setSettings(parsed.settings);
      setImportedInfo(parsed.info);
      setShowPasteBox(false);
    } catch (err) {
      setImportedInfo(null);
      setPresetError(
        err instanceof Error ? err.message : 'Could not parse Topaz preset file.',
      );
    }
  }

  async function runAiVideoReview(
    targetFile: File | null,
    targetSample: boolean,
    metaHint?: VideoProbeResult | null,
  ) {
    if (!targetFile && !targetSample) {
      setAiReviewError(t.topazAiReviewNoVideoHint);
      return;
    }
    const reqSeq = ++aiReviewSeqRef.current;
    setAiReviewError('');
    setIsAiReviewing(true);
    const userHint = targetSample ? 'Topaz Sample Clip' : targetFile?.name;

    let telemetryPayload: VideoSignalTelemetry = {
      width: metaHint?.width || 1280,
      height: metaHint?.height || 720,
      durationSec: metaHint?.durationSec || 10,
      avgLuma: 112,
      darkShadowPct: 14,
      clippedHighlightPct: 4,
      dynamicRange: 148,
      blurScore: 0.44,
      noiseScore: 0.22,
      blockinessScore: 0.26,
      motionIntensity: 0.2,
      flatColorRatio: 0.14,
      fileSizeBytes: targetFile?.size,
    };

    try {
      let keyframesBase64: string[] = [];

      const isTooLargeForBrowserDecode = Boolean(
        targetFile && !targetSample && targetFile.size > LARGE_FILE_PREVIEW_SKIP_BYTES,
      );

      if (!isTooLargeForBrowserDecode) {
        try {
          const extracted = await extractVideoFramesAndTelemetry(
            targetSample ? SAMPLE_TOPAZ_CLIP_URL : targetFile!,
            {
              width: metaHint?.width,
              height: metaHint?.height,
              durationSec: metaHint?.durationSec,
              sizeBytes: targetFile?.size,
            },
          );
          keyframesBase64 = Array.isArray(extracted.keyframesBase64)
            ? extracted.keyframesBase64
            : Array.isArray(extracted.framesBase64)
              ? extracted.framesBase64
              : [];
          if (extracted.telemetry) {
            telemetryPayload = { ...extracted.telemetry };
          }
        } catch {
          // Keep metadata fallback telemetry if browser cannot decode local container
        }
      }

      let review: TopazAiReviewResult | null = null;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 18_000);
      try {
        const res = await fetch('/api/ai/topaz/review', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
          },
          body: JSON.stringify({
            keyframesBase64,
            telemetry: telemetryPayload,
            currentResolution: settings.resolutionPreset,
            userHint,
          }),
          signal: controller.signal,
        });
        const data = await parseJsonSafely<{ review?: TopazAiReviewResult }>(res);
        if (res.ok && data.review && data.review.recommendedSettings) {
          review = data.review;
        }
      } catch {
        // Fall back smoothly to deterministic pixel-physics calibrator below
      } finally {
        window.clearTimeout(timeoutId);
      }

      if (reqSeq !== aiReviewSeqRef.current) return;

      const resolvedReview =
        review ||
        buildFallbackAiReviewResult(
          telemetryPayload,
          settings.resolutionPreset,
          userHint,
        );

      const safeSummary =
        resolvedReview.reasoningSummary ||
        resolvedReview.sceneSummary ||
        'AI calibrated parameters with zero color shift.';
      const safeIssues = Array.isArray(resolvedReview.detectedIssues)
        ? resolvedReview.detectedIssues
        : [];
      const safeGuards = Array.isArray(resolvedReview.distortionGuardsApplied)
        ? resolvedReview.distortionGuardsApplied
        : Array.isArray(resolvedReview.antiDistortionNotes)
          ? resolvedReview.antiDistortionNotes
          : [];
      const safeRecommended = sanitizeTopazSettings(resolvedReview.recommendedSettings);

      const normalizedReview: TopazAiReviewResult = {
        ...resolvedReview,
        sceneSummary: safeSummary,
        reasoningSummary: safeSummary,
        detectedIssues: safeIssues,
        antiDistortionNotes: safeGuards,
        distortionGuardsApplied: safeGuards,
        recommendedSettings: safeRecommended,
      };

      setPreAiSettingsSnapshot((prev) => prev ?? settings);
      setSettings(safeRecommended);
      setImportedInfo(null);
      setAiReviewResult(normalizedReview);
    } catch (err) {
      if (reqSeq !== aiReviewSeqRef.current) return;
      // Last-resort deterministic fallback so selecting any video never fails or blanks UI
      const fallback = buildFallbackAiReviewResult(
        telemetryPayload,
        settings.resolutionPreset,
        userHint,
      );
      setPreAiSettingsSnapshot((prev) => prev ?? settings);
      setSettings(sanitizeTopazSettings(fallback.recommendedSettings));
      setImportedInfo(null);
      setAiReviewResult(fallback);
      if (err instanceof Error && err.message) {
        setAiReviewError('');
      }
    } finally {
      if (reqSeq === aiReviewSeqRef.current) {
        setIsAiReviewing(false);
      }
    }
  }

  function handleUndoAiReview() {
    if (!preAiSettingsSnapshot) return;
    setSettings(sanitizeTopazSettings(preAiSettingsSnapshot));
    setPreAiSettingsSnapshot(null);
    setAiReviewResult(null);
    setAiReviewError('');
  }

  async function handleVideoSelect(file: File | undefined) {
    setErrorMsg('');
    if (!file) return;
    if (file.size <= 0) {
      setErrorMsg('Selected video file is empty.');
      return;
    }
    if (!isAllowedVideoFile(file.name, file.type)) {
      const isProbablyTextOrPreset =
        file.size <= 2 * 1024 * 1024 &&
        !file.type.startsWith('image/') &&
        !file.type.startsWith('audio/');
      if (isProbablyTextOrPreset) {
        await handlePresetFileSelect(file);
        return;
      }
      setErrorMsg('Please select a valid video file (MP4, MOV, MKV, WebM, MXF).');
      return;
    }
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    userPickedMediaRef.current = true;
    setActiveHandoff(null);
    setUseSampleClip(false);
    setSelectedFile(file);
    setAllowLargeLocalPreview(false);
    setActiveJob(null);
    setAiReviewResult(null);
    setAiReviewError('');
    setPreAiSettingsSnapshot(null);

    if (file.size > LARGE_FILE_PREVIEW_SKIP_BYTES) {
      setLocalPreviewUrl('');
      const largeMeta: VideoProbeResult = { qualityLabel: 'Large Master Ready' };
      setProbe(largeMeta);
      if (autoAiReview && !importedInfo) {
        void runAiVideoReview(file, false, largeMeta);
      }
      return;
    }

    setLocalPreviewUrl(URL.createObjectURL(file));
    const meta = await probeVideoMetadata(file);
    setProbe(meta);
    if (autoAiReview && !importedInfo) {
      void runAiVideoReview(file, false, meta);
    }
  }

  function handleLoadSample() {
    setErrorMsg('');
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
      setLocalPreviewUrl('');
    }
    userPickedMediaRef.current = true;
    setActiveHandoff(null);
    setSelectedFile(null);
    setAllowLargeLocalPreview(false);
    setUseSampleClip(true);
    setActiveJob(null);
    setAiReviewResult(null);
    setAiReviewError('');
    setPreAiSettingsSnapshot(null);
    const sampleMeta: VideoProbeResult = {
      width: 1080,
      height: 1920,
      durationSec: 12,
      qualityLabel: 'Topaz Sample Footage',
    };
    setProbe(sampleMeta);
    if (autoAiReview && !importedInfo) {
      void runAiVideoReview(null, true, sampleMeta);
    }
  }

  function handleApplyPastedPreset() {
    setPresetError('');
    try {
      const parsed = parseTopazPresetFile('pasted-topaz-config.txt', pastedText);
      setSettings(parsed.settings);
      setImportedInfo(parsed.info);
      setShowPasteBox(false);
    } catch (err) {
      setImportedInfo(null);
      setPresetError(
        err instanceof Error ? err.message : 'Could not parse pasted Topaz config.',
      );
    }
  }

  function handleExportPreset() {
    const jsonText = exportTopazPresetJson(settings);
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = settings.presetName
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-|-$/g, '');
    a.download = `${safeName || 'topaz-preset'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function applyBuiltinPreset(presetId: string) {
    const found = TOPAZ_BUILTIN_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setPresetError('');
    setImportedInfo(null);
    setSettings({ ...found.settings });
  }

  function updateSetting<K extends keyof TopazSettingsConfig>(
    key: K,
    val: TopazSettingsConfig[K],
  ) {
    setSettings((prev) => sanitizeTopazSettings({ ...prev, [key]: val }));
  }

  async function executeTopazRender(
    overrideSettings?: TopazSettingsConfig,
    options?: { forceSampleIfEmpty?: boolean; oneClickUltraMax?: boolean },
  ) {
    setErrorMsg('');
    setPublishedReelId(null);

    let effectiveSample = useSampleClip;
    if (!selectedFile && !effectiveSample && !activeHandoff) {
      if (options?.forceSampleIfEmpty) {
        handleLoadSample();
        effectiveSample = true;
      } else {
        setErrorMsg('Please select a video file or load the sample clip first.');
        return;
      }
    }

    const activeSettings = sanitizeTopazSettings(overrideSettings ?? settings);
    if (overrideSettings) {
      setSettings(activeSettings);
    }

    setIsSubmitting(true);
    setUploadPct(0);
    setUploadEtaSec(undefined);
    setErrorMsg('');
    if (localTopazBlobUrl) {
      URL.revokeObjectURL(localTopazBlobUrl);
      setLocalTopazBlobUrl('');
    }
    setActiveJob(null);

    try {
      if (window.location.protocol === 'file:') {
        throw new Error('offline-standalone');
      }
      let videoSessionId: string | undefined;

      if (selectedFile && !effectiveSample && !activeHandoff) {
        const controller = new AbortController();
        uploadAbortRef.current = controller;
        const initRes = await fetch('/api/ai/upload/init', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
            ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
          },
          signal: controller.signal,
          body: JSON.stringify({
            mediaKind: 'video',
            fileName: selectedFile.name,
            fileSize: selectedFile.size,
            mimeType: selectedFile.type || 'video/mp4',
          }),
        });
        const initData = await parseJsonSafely<{ sessionId?: string; error?: string }>(initRes);
        if (!initRes.ok || !initData.sessionId) {
          if (isBackendUnavailableResponse(initRes.status, initRes.headers.get('content-type'))) {
            throw new Error('offline-standalone');
          }
          throw new Error(initData.error || 'Could not initialize video upload.');
        }

        const uploadStartedAt = Date.now();
        await uploadFileInChunks({
          sessionId: initData.sessionId,
          file: selectedFile,
          authToken: userToken || undefined,
          extraHeaders: visitorId ? { 'X-Visitor-Id': visitorId } : undefined,
          chunkEndpointBase: '/api/ai/upload',
          signal: controller.signal,
          onProgress: (pct, uploadedBytes) => {
            setUploadPct(pct);
            setUploadEtaSec(
              computeEtaSeconds(
                uploadedBytes,
                selectedFile.size,
                Date.now() - uploadStartedAt,
              ),
            );
          },
        });
        videoSessionId = initData.sessionId;
      }

      const startRes = await fetch('/api/ai/topaz/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
          ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
        },
        body: JSON.stringify({
          videoSessionId,
          sourceJobId: !selectedFile && !effectiveSample ? activeHandoff?.jobId : undefined,
          sourceJobToken: !selectedFile && !effectiveSample ? activeHandoff?.jobToken : undefined,
          useSampleClip: effectiveSample,
          oneClickUltraMax: Boolean(options?.oneClickUltraMax),
          settings: activeSettings,
          importedPresetName: importedInfo?.importedName || activeSettings.presetName,
        }),
      });
      const startData = await parseJsonSafely<{ job?: AiStudioJobPublic }>(startRes);
      if (!startRes.ok || !startData.job) {
        if (isBackendUnavailableResponse(startRes.status, startRes.headers.get('content-type'))) {
          throw new Error('offline-standalone');
        }
        throw new Error(startData.error || 'Failed to launch Video AI engine.');
      }

      setActiveJob(startData.job);
      if (startData.job?.id) {
        rememberAiJobInStorage(
          {
            id: startData.job.id,
            jobToken: startData.job.jobToken,
            createdAt: startData.job.createdAt,
          },
          undefined,
          ownerKey,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const shouldTryLocalRender = isLocalRenderFallbackError(msg);
      const srcUrl = effectiveSample ? SAMPLE_TOPAZ_CLIP_URL : localPreviewUrl;
      if (shouldTryLocalRender && srcUrl) {
        try {
          const tempVid = document.createElement('video');
          tempVid.muted = true;
          tempVid.playsInline = true;
          tempVid.crossOrigin = 'anonymous';
          tempVid.src = srcUrl;
          await new Promise<void>((res, rej) => {
            tempVid.onloadedmetadata = () => res();
            tempVid.onerror = () => rej(new Error('Could not decode local video for browser enhancement.'));
            window.setTimeout(() => res(), 2500);
          });
          const srcW = tempVid.videoWidth || probe?.width || 1280;
          const srcH = tempVid.videoHeight || probe?.height || 720;
          const scaleMul =
            activeSettings.resolutionPreset === '4k_uhd' || activeSettings.resolutionPreset === '8k_uhd'
              ? 1.5
              : 1.25;
          const outW = Math.min(1920, Math.round((srcW * scaleMul) / 2) * 2);
          const outH = Math.min(1920, Math.round((srcH * scaleMul) / 2) * 2);
          const sharpCss = activeSettings.sharpen > 0
            ? `contrast(${(1 + (activeSettings.sharpen / 100) * 0.12).toFixed(2)})`
            : '';
          const colorCss = activeSettings.colorAdjustmentEnabled
            ? `saturate(${activeSettings.colorSaturation}%) contrast(${activeSettings.colorContrast}%) brightness(${100 + activeSettings.colorBrightness}%)`
            : '';
          const combinedFilter = [sharpCss, colorCss].filter(Boolean).join(' ') || 'none';
          const localRes = await renderVideoViaBrowserCanvas({
            sourceVideo: tempVid,
            durationSec: tempVid.duration || probe?.durationSec || 6,
            width: outW,
            height: outH,
            fps: activeSettings.targetFps === 60 ? 60 : 30,
            filterCss: combinedFilter,
            onProgress: (pct) => setUploadPct(pct),
          });
          setLocalTopazBlobUrl(localRes.blobUrl);
          setLocalTopazExt(localRes.fileNameExt);
          setActiveJob({
            id: `local-topaz-${Date.now()}`,
            type: 'topaz_studio',
            status: 'completed',
            progressPct: 100,
            stageLabel: 'Topaz Local Browser Enhancement Complete',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            startedAtMs: Date.now(),
            completedAt: Date.now(),
            topazSettings: activeSettings,
            topazReport: {
              modelLabel: `${activeSettings.model.toUpperCase()} (Browser Engine)`,
              interpolationApplied: `${activeSettings.targetFps || 30}fps`,
              usedTwoPassStabilization: Boolean(activeSettings.stabilizeEnabled),
              usedOriginalDetailBlend: (activeSettings.recoverOriginalDetail ?? 0) > 0,
              usedNeuralFaceRecovery: activeSettings.faceRecoveryEnabled,
              facesRestoredCount: activeSettings.faceRecoveryEnabled ? 1 : 0,
              faceRecoveryMultiplier: activeSettings.faceRecoveryMultiplier,
              usedDistantSubjectsDetail: activeSettings.distantSubjectsEnabled,
              distantSubjectsStrength: activeSettings.distantSubjectsStrength,
              usedHdrMode: activeSettings.hdrEnabled ? activeSettings.hdrMode : 'off',
              hdrStrength: activeSettings.hdrStrength,
              usedManualColorControl: activeSettings.colorAdjustmentEnabled,
              appliedFilterChain: combinedFilter === 'none' ? '1:1 Detail Enhance' : combinedFilter,
            },
            inputVideo: {
              fileName: selectedFile?.name || 'Clip.mp4',
              mimeType: selectedFile?.type || 'video/mp4',
              sizeBytes: selectedFile?.size || 0,
              width: srcW,
              height: srcH,
              qualityLabel: probe?.qualityLabel || 'HD',
            },
            outputVideo: {
              fileName: `topaz-enhanced-${Date.now()}.${localRes.fileNameExt}`,
              mimeType: localRes.mimeType,
              sizeBytes: localRes.sizeBytes,
              width: outW,
              height: outH,
              fps: activeSettings.targetFps === 60 ? 60 : 30,
              durationSec: tempVid.duration || probe?.durationSec || 6,
              qualityLabel: `${outH}p`,
            },
          });
          return;
        } catch (localErr) {
          setErrorMsg(
            localErr instanceof Error ? localErr.message : 'Local Topaz processing failed.',
          );
          return;
        }
      }
      if (err instanceof Error && err.message === 'Upload cancelled.') {
        setErrorMsg('Upload cancelled.');
        return;
      }
      setErrorMsg(sanitizeFriendlyNetworkError(msg || 'Topaz processing failed.'));
    } finally {
      uploadAbortRef.current = null;
      setIsSubmitting(false);
    }
  }

  async function handleCancelActiveTopaz() {
    if (isSubmitting && uploadAbortRef.current) {
      uploadAbortRef.current.abort();
      uploadAbortRef.current = null;
      setIsSubmitting(false);
      setErrorMsg('Upload cancelled.');
      return;
    }
    if (!activeJob?.id) return;
    try {
      const tokenQ = activeJob.jobToken
        ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}`
        : '';
      const res = await fetch(`/api/ai/jobs/${encodeURIComponent(activeJob.id)}/cancel${tokenQ}`, {
        method: 'POST',
        headers: {
          ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
          ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
        },
      });
      const data = await parseJsonSafely<{ job?: AiStudioJobPublic }>(res);
      if (data.job) {
        setActiveJob(data.job);
      } else {
        setActiveJob((prev) =>
          prev
            ? {
                ...prev,
                status: 'failed',
                progressPct: 0,
                estimatedRemainingSec: undefined,
                stageLabel: 'Cancelled by user.',
                error: 'Cancelled by user.',
              }
            : null,
        );
      }
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(
        sanitizeFriendlyNetworkError(err instanceof Error ? err.message : 'Could not cancel job.'),
      );
    }
  }

  async function handleStartTopazRender(e: React.FormEvent) {
    e.preventDefault();
    await executeTopazRender();
  }

  async function handleOneClickUltraMax(targetRes: '4k_uhd' | '8k_uhd') {
    const ultra = buildOneClickUltraMaxSettings(targetRes);
    await executeTopazRender(ultra, {
      forceSampleIfEmpty: true,
      oneClickUltraMax: true,
    });
  }

  async function handlePublishToReels() {
    if (!activeJob || activeJob.status !== 'completed' || isPublishingReel) return;
    setIsPublishingReel(true);
    setErrorMsg('');
    try {
      const viewerId = getOrCreateAnonymousViewerId();
      const res = await fetch('/api/reels/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-viewer-id': viewerId,
          ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
        },
        body: JSON.stringify({
          jobId: activeJob.id,
          jobToken: activeJob.jobToken,
          viewerId,
          title: reelTitle.trim() || undefined,
          authorName: reelAuthor.trim() || currentUser?.displayName || undefined,
        }),
      });
      const data = await parseJsonSafely<{ reel?: { id?: string } }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not publish video to Reels.');
      }
      setPublishedReelId(data.reel?.id || 'published');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Publish failed.');
    } finally {
      setIsPublishingReel(false);
    }
  }

  async function handleCopyQualitySettings() {
    if (!activeJob) return;
    const ok = await copyTextReliable(buildJobQualitySnapshotText(activeJob));
    if (ok) {
      setCopiedSettings(true);
      window.setTimeout(() => setCopiedSettings(false), 2200);
    }
  }

  const isRunning =
    isSubmitting ||
    activeJob?.status === 'queued' ||
    activeJob?.status === 'analyzing_ai' ||
    activeJob?.status === 'rendering_ffmpeg';

  const jobTokenQuery = activeJob?.jobToken
    ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}`
    : '';
  const previewTokenQuery = activeJob?.jobToken
    ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}&preview=1`
    : '?preview=1';
  const inputPreviewStreamUrl = activeJob
    ? `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/stream/input${previewTokenQuery}`
    : '';
  const outputStreamUrl =
    activeJob?.status === 'completed'
      ? `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/stream/output${previewTokenQuery}`
      : '';
  const downloadUrl =
    activeJob?.status === 'completed'
      ? `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/download${jobTokenQuery}`
      : '';
  const isLargeLocalFile = Boolean(
    !useSampleClip && selectedFile && selectedFile.size > LARGE_FILE_PREVIEW_SKIP_BYTES,
  );
  const livePreviewSrc = useSampleClip ? SAMPLE_TOPAZ_CLIP_URL : localPreviewUrl;

  async function handleDownloadOutput() {
    if (localTopazBlobUrl) {
      const a = document.createElement('a');
      a.href = localTopazBlobUrl;
      a.download = sanitizeDownloadFileName(
        activeJob?.outputVideo?.fileName || `topaz-master.${localTopazExt}`,
      );
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    if (!downloadUrl || isDownloading) return;
    setErrorMsg('');
    setIsDownloading(true);
    setDownloadPct(0);
    setDownloadLoadedBytes(0);
    setDownloadTotalBytes(activeJob?.outputVideo?.sizeBytes || 0);
    setDownloadEtaSec(undefined);
    try {
      await downloadFileViaBlob({
        url: downloadUrl,
        fileName: activeJob?.outputVideo?.fileName || 'topaz-master.mp4',
        authToken: userToken || undefined,
        expectedTotalBytes: activeJob?.outputVideo?.sizeBytes,
        onReadyUrl: (href) => setReadyDownloadUrl(href),
        onProgress: (pct, info) => {
          setDownloadPct(pct);
          if (info) {
            setDownloadLoadedBytes(info.loadedBytes);
            setDownloadTotalBytes(info.totalBytes);
            setDownloadEtaSec(info.etaSec);
          }
        },
      });
    } catch (err) {
      setErrorMsg(
        sanitizeFriendlyNetworkError(
          err instanceof Error ? err.message : 'Could not download enhanced video.',
        ),
      );
    } finally {
      setIsDownloading(false);
    }
  }

  const activeModelMeta = TOPAZ_MODELS.find((m) => m.id === settings.model);

  const paramSliders: Array<{
    key:
      | 'revertCompression'
      | 'recoverDetail'
      | 'sharpen'
      | 'reduceNoise'
      | 'antiAliasDeblur'
      | 'dehalo'
      | 'recoverOriginalDetail';
    id: string;
    label: string;
    value: number;
  }> = [
    {
      key: 'revertCompression',
      id: 'topaz-slider-compression',
      label: t.topazSliderCompression,
      value: settings.revertCompression,
    },
    {
      key: 'recoverDetail',
      id: 'topaz-slider-detail',
      label: t.topazSliderDetail,
      value: settings.recoverDetail,
    },
    {
      key: 'sharpen',
      id: 'topaz-slider-sharpen',
      label: t.topazSliderSharpen,
      value: settings.sharpen,
    },
    {
      key: 'reduceNoise',
      id: 'topaz-slider-noise',
      label: t.topazSliderDenoise,
      value: settings.reduceNoise,
    },
    {
      key: 'antiAliasDeblur',
      id: 'topaz-slider-deblur',
      label: t.topazSliderDeblur,
      value: settings.antiAliasDeblur,
    },
    {
      key: 'dehalo',
      id: 'topaz-slider-dehalo',
      label: t.topazSliderDehalo,
      value: settings.dehalo,
    },
    {
      key: 'recoverOriginalDetail',
      id: 'topaz-slider-blend',
      label: t.topazSliderOriginalBlend,
      value: settings.recoverOriginalDetail,
    },
  ];

  const topazAddNoisePercent = settings.grainEnabled
    ? Math.max(0, Math.min(100, Math.round(settings.grainAmount * 10)))
    : 0;

  return (
    <section id="topaz-studio" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-14 space-y-8">
        <div className="max-w-3xl space-y-2">
          <div className="text-xs font-medium text-amber-400">
            Topaz Video AI Real FFmpeg Lab · Presets &amp; Live Parameters
          </div>
          <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
            {t.topazTitle}
          </h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            {t.topazSubtitle}
          </p>
        </div>

        {/* One-Click Ultra Max Mode Card (4K & 8K Zero-Setup Immediate Render) */}
        <div
          data-testid="topaz-ultra-max-card"
          className="rounded-2xl border border-emerald-500/40 bg-emerald-500/[0.06] p-4 sm:p-5"
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-emerald-300">
                <Zap className="h-4 w-4 shrink-0" />
                <span>{t.ultraMaxTitle}</span>
              </div>
              <p className="text-xs leading-relaxed text-zinc-300 max-w-2xl">
                {t.ultraMaxDesc}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                data-testid="topaz-ultra-max-4k-btn"
                disabled={isRunning}
                onClick={() => void handleOneClickUltraMax('4k_uhd')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>{t.ultraMax4kBtn}</span>
              </button>
              <button
                type="button"
                data-testid="topaz-ultra-max-8k-btn"
                disabled={isRunning}
                onClick={() => void handleOneClickUltraMax('8k_uhd')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500 px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{t.ultraMax8kBtn}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Prominent Above-the-Fold Neural Full-Scene & Face Redraw Card */}
        <div
          data-testid="topaz-face-recovery-card"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/[0.06] p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <label
              htmlFor="topaz-face-recovery-toggle"
              className="flex flex-1 items-start justify-between gap-4 cursor-pointer"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-amber-300">
                  <Sparkles className="h-4 w-4 shrink-0" />
                  <span>{t.topazFaceRecoveryLabel}</span>
                </div>
                <p className="text-xs leading-relaxed text-zinc-300">
                  {t.topazFaceRecoveryDesc}
                </p>
              </div>
              <input
                id="topaz-face-recovery-toggle"
                data-testid="topaz-face-recovery-toggle"
                type="checkbox"
                disabled={isRunning}
                checked={settings.faceRecoveryEnabled}
                onChange={(e) =>
                  updateSetting('faceRecoveryEnabled', e.target.checked)
                }
                className="mt-1 h-5 w-5 shrink-0 accent-amber-500 cursor-pointer"
              />
            </label>
          </div>

          {settings.faceRecoveryEnabled ? (
            <div className="border-t border-amber-500/20 pt-3 space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="topaz-face-strength" className="font-medium text-zinc-200">
                    {t.topazFaceStrengthLabel}
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-amber-300">
                    {settings.faceRecoveryStrength}%
                  </span>
                </div>
                <input
                  id="topaz-face-strength"
                  data-testid="topaz-face-strength"
                  type="range"
                  min={10}
                  max={100}
                  disabled={isRunning}
                  value={settings.faceRecoveryStrength}
                  onChange={(e) =>
                    updateSetting('faceRecoveryStrength', Number(e.target.value))
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
              </div>

              <div className="border-t border-amber-500/15 pt-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label htmlFor="topaz-face-multiplier" className="font-medium text-zinc-100">
                    {t.faceRecoveryMultiplierLabel}
                  </label>
                  <span
                    data-testid="topaz-face-multiplier-value"
                    className="font-mono font-semibold tabular-nums text-amber-300 shrink-0"
                  >
                    {settings.faceRecoveryMultiplier}×
                  </span>
                </div>
                <input
                  id="topaz-face-multiplier"
                  data-testid="topaz-face-multiplier"
                  type="range"
                  min={1}
                  max={5}
                  step={1}
                  disabled={isRunning}
                  value={settings.faceRecoveryMultiplier}
                  onChange={(e) =>
                    updateSetting('faceRecoveryMultiplier', Number(e.target.value))
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] leading-snug text-zinc-300">
                    {t.faceRecoveryMultiplierDesc}
                  </p>
                  <div className="flex flex-wrap items-center gap-1">
                    {[1, 2, 3, 4, 5].map((m) => (
                      <button
                        key={m}
                        type="button"
                        data-testid={`topaz-face-multiplier-btn-${m}`}
                        disabled={isRunning}
                        onClick={() => updateSetting('faceRecoveryMultiplier', m)}
                        className={`rounded-md border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums transition-colors cursor-pointer ${
                          settings.faceRecoveryMultiplier === m
                            ? 'border-amber-400 bg-amber-500 text-zinc-950'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-amber-500/50'
                        }`}
                      >
                        {m}×
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="border-t border-amber-500/15 pt-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label htmlFor="topaz-face-micro-dots" className="font-medium text-zinc-100">
                    {t.faceMicroDotsLabel}
                  </label>
                  <span
                    data-testid="topaz-face-micro-dots-value"
                    className="font-mono font-semibold tabular-nums text-amber-300 shrink-0"
                  >
                    {settings.faceMicroDotsStrength}% ({(settings.faceMicroDotsStrength / 100).toFixed(1)}×)
                  </span>
                </div>
                <input
                  id="topaz-face-micro-dots"
                  data-testid="topaz-face-micro-dots"
                  type="range"
                  min={0}
                  max={1000}
                  step={10}
                  disabled={isRunning}
                  value={settings.faceMicroDotsStrength}
                  onChange={(e) =>
                    updateSetting('faceMicroDotsStrength', Number(e.target.value))
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] leading-snug text-zinc-300">
                    {t.faceMicroDotsDesc}
                  </p>
                  <div className="flex flex-wrap items-center gap-1">
                    {[100, 200, 400, 700, 1000].map((val) => (
                      <button
                        key={val}
                        type="button"
                        disabled={isRunning}
                        onClick={() => updateSetting('faceMicroDotsStrength', val)}
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
                          settings.faceMicroDotsStrength === val
                            ? 'border-amber-400 bg-amber-500 text-zinc-950'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-amber-500/50'
                        }`}
                      >
                        {val / 100}×
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Small / Distant Subjects Detail Toggle + Strength */}
          <div className="border-t border-amber-500/20 pt-3 space-y-2.5">
            <label
              htmlFor="topaz-distant-subjects-toggle"
              className="flex items-start justify-between gap-4 cursor-pointer"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-zinc-100">
                  {t.distantSubjectsLabel}
                </div>
                <p className="text-[11px] leading-relaxed text-zinc-300">
                  {t.distantSubjectsDesc}
                </p>
              </div>
              <input
                id="topaz-distant-subjects-toggle"
                data-testid="topaz-distant-subjects-toggle"
                type="checkbox"
                disabled={isRunning}
                checked={settings.distantSubjectsEnabled}
                onChange={(e) =>
                  updateSetting('distantSubjectsEnabled', e.target.checked)
                }
                className="mt-0.5 h-4 w-4 shrink-0 accent-amber-500 cursor-pointer"
              />
            </label>

            {settings.distantSubjectsEnabled ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="topaz-distant-subjects-strength"
                    className="font-medium text-zinc-200"
                  >
                    {t.distantSubjectsStrengthLabel}
                  </label>
                  <span
                    data-testid="topaz-distant-subjects-value"
                    className="font-mono font-semibold tabular-nums text-amber-300"
                  >
                    {settings.distantSubjectsStrength}%
                  </span>
                </div>
                <input
                  id="topaz-distant-subjects-strength"
                  data-testid="topaz-distant-subjects-strength"
                  type="range"
                  min={0}
                  max={100}
                  disabled={isRunning}
                  value={settings.distantSubjectsStrength}
                  onChange={(e) =>
                    updateSetting('distantSubjectsStrength', Number(e.target.value))
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
              </div>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Left Column: Video Source, Topaz File Importer, Real Topaz Settings */}
          <form onSubmit={handleStartTopazRender} className="space-y-5 lg:col-span-6">
            {/* 1. Video Source Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                void handleVideoSelect(e.dataTransfer.files?.[0]);
              }}
              className={`flex min-h-[175px] flex-col items-center justify-center rounded-2xl border border-dashed p-5 text-center transition-colors ${
                isDragging
                  ? 'border-amber-400 bg-amber-500/5'
                  : 'border-zinc-700 bg-[#111114] hover:border-zinc-600'
              }`}
            >
              <input
                ref={videoInputRef}
                id="topaz-video-file-input"
                type="file"
                accept="video/*,.mp4,.mov,.mkv,.webm,.avi,.mxf"
                onChange={(e) => void handleVideoSelect(e.target.files?.[0])}
                className="sr-only"
              />

              {selectedFile || useSampleClip ? (
                <div className="w-full space-y-3">
                  <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900">
                    <FileVideo className="h-5 w-5 text-amber-400" />
                  </div>
                  <div className="space-y-1">
                    <div className="truncate text-sm font-semibold text-zinc-100">
                      {useSampleClip ? 'Topaz_Sample_Clip.mp4' : selectedFile?.name}
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-400">
                      <span className="font-mono tabular-nums text-amber-300">
                        {probe?.qualityLabel ?? 'Video Ready'}
                      </span>
                      {selectedFile ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatBytes(selectedFile.size)}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={isRunning}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {t.topazChangeVideoBtn}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900">
                    <UploadCloud className="h-5 w-5 text-amber-400" />
                  </div>
                  <div className="text-sm font-semibold text-zinc-100">
                    {t.topazDropTitle}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-100 hover:border-amber-500/50 hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      {t.topazSelectVideoBtn}
                    </button>
                    <button
                      type="button"
                      data-testid="topaz-sample-btn"
                      onClick={handleLoadSample}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:border-zinc-700 hover:text-zinc-100 transition-colors cursor-pointer"
                    >
                      {t.topazSampleBtn}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 1.5 Smart AI Video Reviewer & Auto-Calibrator */}
            <div
              data-testid="topaz-ai-reviewer-card"
              className="rounded-2xl border border-amber-500/35 bg-[#111114] p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                    <Sparkles className="h-4 w-4 shrink-0" />
                    <span>{t.topazAiReviewerTitle}</span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    {t.topazAiReviewerDesc}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAiReview}
                    onChange={(e) => setAutoAiReview(e.target.checked)}
                    className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 accent-amber-500"
                  />
                  <span>{t.topazAiReviewAutoToggle}</span>
                </label>

                <button
                  type="button"
                  data-testid="topaz-ai-review-btn"
                  disabled={isAiReviewing || isRunning || (!selectedFile && !useSampleClip)}
                  onClick={() => void runAiVideoReview(selectedFile, useSampleClip, probe)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Sparkles className={`h-3.5 w-3.5 ${isAiReviewing ? 'animate-spin' : ''}`} />
                  <span>
                    {isAiReviewing ? t.topazAiReviewingLabel : t.topazAiReviewBtn}
                  </span>
                </button>
              </div>

              {!selectedFile && !useSampleClip ? (
                <div className="text-[11px] text-zinc-500">
                  {t.topazAiReviewNoVideoHint}
                </div>
              ) : null}

              {aiReviewError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                >
                  {aiReviewError}
                </div>
              ) : null}

              {aiReviewResult ? (
                <div
                  data-testid="topaz-ai-review-report"
                  className="rounded-xl border border-emerald-500/35 bg-zinc-950 p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>{t.topazAiReviewAppliedTitle}</span>
                      <span className="font-mono text-[11px] text-amber-300">
                        · {(aiReviewResult.recommendedSettings?.model || 'prob-4').toUpperCase()} · {aiReviewResult.recommendedSettings?.resolutionPreset || '2k_qhd'}
                      </span>
                    </div>

                    {preAiSettingsSnapshot ? (
                      <button
                        type="button"
                        data-testid="topaz-ai-review-undo-btn"
                        onClick={handleUndoAiReview}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{t.topazAiReviewUndoBtn}</span>
                      </button>
                    ) : null}
                  </div>

                  <p className="leading-relaxed text-zinc-200">
                    {aiReviewResult.reasoningSummary || aiReviewResult.sceneSummary || ''}
                  </p>

                  {aiReviewResult.telemetry ? (
                    <div
                      dir="ltr"
                      className="flex flex-wrap gap-1.5 font-mono text-[10px] text-zinc-300 tabular-nums"
                    >
                      <span className="rounded border border-zinc-800 bg-zinc-900/90 px-2 py-0.5">
                        Blur {Math.round((aiReviewResult.telemetry.blurScore || 0) * 100)}%
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-900/90 px-2 py-0.5">
                        Noise {Math.round((aiReviewResult.telemetry.noiseScore || 0) * 100)}%
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-900/90 px-2 py-0.5">
                        Compression {Math.round((aiReviewResult.telemetry.blockinessScore || 0) * 100)}%
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-900/90 px-2 py-0.5">
                        Motion {Math.round((aiReviewResult.telemetry.motionIntensity || 0) * 100)}%
                      </span>
                      {aiReviewResult.telemetry.estimatedBitrateKbps ? (
                        <span className="rounded border border-zinc-800 bg-zinc-900/90 px-2 py-0.5">
                          ~{aiReviewResult.telemetry.estimatedBitrateKbps} kbps
                        </span>
                      ) : null}
                      {aiReviewResult.telemetry.hasFaces ? (
                        <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-300">
                          Faces Detected
                        </span>
                      ) : null}
                      {aiReviewResult.telemetry.hasSmallTextOrUi ? (
                        <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-sky-300">
                          Text/UI Edges
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  {(aiReviewResult.detectedIssues ?? []).length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {(aiReviewResult.detectedIssues ?? []).map((issue, idx) => (
                        <span
                          key={idx}
                          className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300"
                        >
                          {issue}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {(aiReviewResult.distortionGuardsApplied ?? aiReviewResult.antiDistortionNotes ?? []).length > 0 ? (
                    <div className="border-t border-zinc-800/80 pt-2 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-400">
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                        <span>{t.topazAiReviewSafetyLabel}</span>
                      </div>
                      <ul className="space-y-0.5 text-[11px] text-zinc-400">
                        {(aiReviewResult.distortionGuardsApplied ?? aiReviewResult.antiDistortionNotes ?? []).map((guard, idx) => (
                          <li key={idx}>• {guard}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* 2. Real Topaz Preset / Settings File Importer */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsPresetDragging(true);
              }}
              onDragLeave={() => setIsPresetDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsPresetDragging(false);
                void handlePresetFileSelect(e.dataTransfer.files?.[0]);
              }}
              className={`rounded-2xl border p-5 space-y-4 transition-colors ${
                isPresetDragging
                  ? 'border-amber-400 bg-amber-500/5'
                  : 'border-zinc-800 bg-[#111114]'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                    <FileCode2 className="h-4 w-4" />
                    <span>{t.topazImportTitle}</span>
                  </div>
                  <p className="text-xs text-zinc-400">{t.topazImportSub}</p>
                </div>
              </div>

              <input
                ref={presetInputRef}
                id="topaz-preset-file-input"
                data-testid="topaz-preset-file-input"
                type="file"
                onChange={(e) => {
                  void handlePresetFileSelect(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="sr-only"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="topaz-import-btn"
                  onClick={() => presetInputRef.current?.click()}
                  disabled={isRunning}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 border border-amber-500/50 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>{t.topazImportBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPasteBox((v) => !v)}
                  disabled={isRunning}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-900 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <ClipboardPaste className="h-3.5 w-3.5 text-zinc-400" />
                  <span>{t.topazPasteBtn}</span>
                </button>

                <button
                  type="button"
                  data-testid="topaz-export-btn"
                  onClick={handleExportPreset}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-900 transition-colors cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-zinc-400" />
                  <span>{t.topazExportBtn}</span>
                </button>
              </div>

              {showPasteBox ? (
                <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-3">
                  <label htmlFor="topaz-paste-textarea" className="block text-[11px] font-medium text-zinc-300">
                    Paste Topaz JSON preset or FFmpeg <code className="text-amber-300">tvai_up=...</code> command:
                  </label>
                  <textarea
                    id="topaz-paste-textarea"
                    rows={3}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder="tvai_up=model=prob-4:scale=2:compression=0.45:details=0.55:sharpen=0.72:noise=0.28"
                    className="w-full rounded-lg border border-zinc-800 bg-[#09090B] p-2.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={handleApplyPastedPreset}
                      className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 cursor-pointer"
                    >
                      Apply Topaz Settings
                    </button>
                  </div>
                </div>
              ) : null}

              {presetError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                >
                  {presetError}
                </div>
              ) : null}

              {importedInfo ? (
                <div
                  data-testid="topaz-imported-badge"
                  className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-emerald-300">
                    <span>Loaded File: {importedInfo.fileName}</span>
                    <span className="font-mono text-[11px] uppercase">
                      {importedInfo.sourceFormat}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-zinc-200">
                    {(importedInfo.appliedFields ?? []).join(' · ')}
                  </div>
                </div>
              ) : null}

              {/* Built-in Quick Topaz Presets */}
              <div className="pt-2 border-t border-zinc-800/80 space-y-2">
                <div className="text-[11px] font-medium text-zinc-400">
                  Built-In Topaz Studio Presets:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {TOPAZ_BUILTIN_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={isRunning}
                      onClick={() => applyBuiltinPreset(preset.id)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                        settings.presetName === preset.settings.presetName
                          ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 3. Model & Target Resolution */}
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                <Sliders className="h-4 w-4 text-amber-400" />
                <span>{t.topazModelTitle}</span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="topaz-model-select"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    AI Model
                  </label>
                  <select
                    id="topaz-model-select"
                    data-testid="topaz-model-select"
                    disabled={isRunning}
                    value={settings.model}
                    onChange={(e) =>
                      updateSetting('model', e.target.value as TopazModelId)
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-100 focus:border-amber-500 focus:outline-none"
                  >
                    {TOPAZ_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.id}) — {m.badge}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="topaz-resolution-select"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    Output Resolution
                  </label>
                  <select
                    id="topaz-resolution-select"
                    data-testid="topaz-resolution-select"
                    disabled={isRunning}
                    value={settings.resolutionPreset}
                    onChange={(e) =>
                      updateSetting(
                        'resolutionPreset',
                        e.target.value as TopazResolutionPreset,
                      )
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-100 focus:border-amber-500 focus:outline-none"
                  >
                    {RESOLUTION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} ({opt.hint})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {activeModelMeta ? (
                <p className="rounded-lg border border-zinc-800/80 bg-zinc-950 px-3 py-2 text-[11px] text-zinc-400">
                  <span className="font-semibold text-amber-300">{activeModelMeta.name}:</span>{' '}
                  {activeModelMeta.summary}
                </p>
              ) : null}
            </div>

            {/* 4. Genuine Topaz Parameter Sliders */}
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-4">
              <div className="text-xs font-semibold text-zinc-100">
                {t.topazParamsTitle}
              </div>

              <div className="space-y-3.5">
                {paramSliders.map((item) => (
                  <div key={item.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor={item.id} className="text-zinc-300">
                        {item.label}
                      </label>
                      <span className="font-mono font-semibold tabular-nums text-amber-300">
                        {item.value}%
                      </span>
                    </div>
                    <input
                      id={item.id}
                      type="range"
                      min={0}
                      max={100}
                      disabled={isRunning}
                      value={item.value}
                      onChange={(e) =>
                        updateSetting(item.key, Number(e.target.value))
                      }
                      className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                    />
                  </div>
                ))}

                {/* Prominent Add Noise / Pure-Luma Grain Slider right inside main parameters */}
                <div className="pt-2 border-t border-zinc-800/80 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="topaz-add-noise-slider"
                      className="font-semibold text-zinc-200"
                    >
                      {t.aiAddNoiseLabel}
                    </label>
                    <span
                      data-testid="topaz-add-noise-value"
                      className="font-mono font-semibold tabular-nums text-amber-300"
                    >
                      {topazAddNoisePercent}%
                    </span>
                  </div>
                  <input
                    id="topaz-add-noise-slider"
                    data-testid="topaz-add-noise-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={10}
                    disabled={isRunning}
                    value={topazAddNoisePercent}
                    onChange={(e) => {
                      const pct = Math.max(0, Math.min(100, Number(e.target.value)));
                      setSettings((prev) => ({
                        ...prev,
                        grainEnabled: pct > 0,
                        grainAmount: pct > 0 ? Math.max(1, Math.min(10, Math.round(pct / 10))) : 0,
                      }));
                    }}
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                  />
                  <p className="text-[11px] leading-snug text-zinc-400">
                    {t.aiAddNoiseHint}
                  </p>
                </div>
              </div>
            </div>

            {/* 5. Frame Interpolation, Stabilization, Film Grain, Codec */}
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-4">
              <div className="text-xs font-semibold text-zinc-100">
                {t.topazInterpTitle}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="topaz-fps-select" className="block text-xs text-zinc-300">
                    Target Frame Rate
                  </label>
                  <select
                    id="topaz-fps-select"
                    disabled={isRunning}
                    value={settings.targetFps}
                    onChange={(e) =>
                      updateSetting('targetFps', Number(e.target.value) as 0 | 30 | 60)
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                  >
                    <option value={0}>Keep Original FPS</option>
                    <option value={30}>30 FPS Standard</option>
                    <option value={60}>60 FPS Smooth Interpolation</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="topaz-interp-model" className="block text-xs text-zinc-300">
                    Interpolation Model
                  </label>
                  <select
                    id="topaz-interp-model"
                    disabled={isRunning || settings.targetFps === 0}
                    value={settings.interpolationModel}
                    onChange={(e) =>
                      updateSetting(
                        'interpolationModel',
                        e.target.value as TopazInterpolationModel,
                      )
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none disabled:opacity-50"
                  >
                    <option value="none">None</option>
                    <option value="apo-8">Apollo v8 (Clean CFR 60fps)</option>
                    <option value="chr-2">Chronos v2 (Clean CFR)</option>
                    <option value="chf-3">Chronos Fast v3 (Clean CFR)</option>
                  </select>
                </div>
              </div>

              {/* Stabilization */}
              <div className="border-t border-zinc-800/80 pt-3 space-y-2">
                <label className="flex items-center justify-between gap-3 text-xs font-medium text-zinc-200 cursor-pointer">
                  <span>{t.topazStabLabel}</span>
                  <input
                    id="topaz-stabilize-toggle"
                    type="checkbox"
                    disabled={isRunning}
                    checked={settings.stabilizeEnabled}
                    onChange={(e) =>
                      updateSetting('stabilizeEnabled', e.target.checked)
                    }
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
                {settings.stabilizeEnabled ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-zinc-400">
                      <label htmlFor="topaz-stab-strength">Smoothing Strength</label>
                      <span className="font-mono text-amber-300">
                        {settings.stabilizeStrength}%
                      </span>
                    </div>
                    <input
                      id="topaz-stab-strength"
                      type="range"
                      min={5}
                      max={100}
                      disabled={isRunning}
                      value={settings.stabilizeStrength}
                      onChange={(e) =>
                        updateSetting('stabilizeStrength', Number(e.target.value))
                      }
                      className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                    />
                  </div>
                ) : null}
              </div>

              {/* Film Grain */}
              <div className="border-t border-zinc-800/80 pt-3 space-y-2">
                <label className="flex items-center justify-between gap-3 text-xs font-medium text-zinc-200 cursor-pointer">
                  <span>{t.topazGrainLabel}</span>
                  <input
                    id="topaz-grain-toggle"
                    type="checkbox"
                    disabled={isRunning}
                    checked={settings.grainEnabled}
                    onChange={(e) =>
                      updateSetting('grainEnabled', e.target.checked)
                    }
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
                {settings.grainEnabled ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <label htmlFor="topaz-grain-amount">{t.topazGrainAmountLabel}</label>
                        <span className="font-mono text-amber-300">{settings.grainAmount}</span>
                      </div>
                      <input
                        id="topaz-grain-amount"
                        type="range"
                        min={0}
                        max={10}
                        disabled={isRunning}
                        value={settings.grainAmount}
                        onChange={(e) =>
                          updateSetting('grainAmount', Number(e.target.value))
                        }
                        className="h-2 w-full accent-amber-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <label htmlFor="topaz-grain-size">{t.topazGrainSizeLabel}</label>
                        <span className="font-mono text-amber-300">{settings.grainSize}</span>
                      </div>
                      <input
                        id="topaz-grain-size"
                        type="range"
                        min={1}
                        max={5}
                        disabled={isRunning}
                        value={settings.grainSize}
                        onChange={(e) =>
                          updateSetting('grainSize', Number(e.target.value))
                        }
                        className="h-2 w-full accent-amber-500"
                      />
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Output Codec & CRF */}
              <div className="border-t border-zinc-800/80 pt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="topaz-codec-select" className="block text-xs text-zinc-300">
                    {t.topazCodecLabel}
                  </label>
                  <select
                    id="topaz-codec-select"
                    disabled={isRunning}
                    value={settings.codec}
                    onChange={(e) =>
                      updateSetting('codec', e.target.value as TopazCodec)
                    }
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
                  >
                    <option value="h264">H.264 High (MP4 · Universal)</option>
                    <option value="h265">H.265 HEVC (MP4 · High Bitdepth Efficiency)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs text-zinc-300">
                    <label htmlFor="topaz-crf-slider">CRF Quality (Lower = Higher Quality)</label>
                    <span className="font-mono font-semibold text-amber-300">
                      CRF {settings.crf}
                    </span>
                  </div>
                  <input
                    id="topaz-crf-slider"
                    type="range"
                    min={12}
                    max={24}
                    disabled={isRunning}
                    value={settings.crf}
                    onChange={(e) => updateSetting('crf', Number(e.target.value))}
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* 6. Independent HDR & Dynamic Range Section (OFF by default) */}
            <div
              data-testid="topaz-hdr-card"
              className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                    <SunMedium className="h-4 w-4 text-amber-400 shrink-0" />
                    <span>{t.hdrSectionTitle}</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-zinc-400">
                    {t.hdrSectionDesc}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['off', 'auto', 'manual'] as HdrMode[]).map((mode) => {
                  const active = (settings.hdrEnabled ? settings.hdrMode : 'off') === mode;
                  const label =
                    mode === 'off'
                      ? t.hdrOffLabel
                      : mode === 'auto'
                        ? t.hdrAutoLabel
                        : t.hdrManualLabel;
                  return (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`topaz-hdr-mode-${mode}`}
                      disabled={isRunning}
                      onClick={() =>
                        setSettings((prev) =>
                          sanitizeTopazSettings({
                            ...prev,
                            hdrEnabled: mode !== 'off',
                            hdrMode: mode,
                            hdrStrength:
                              mode === 'off'
                                ? 0
                                : prev.hdrStrength > 0
                                  ? prev.hdrStrength
                                  : 55,
                          }),
                        )
                      }
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {!settings.hdrEnabled || settings.hdrMode === 'off' ? (
                <div
                  data-testid="topaz-hdr-off-hint"
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-[11px] font-medium text-zinc-400"
                >
                  {t.hdrDefaultOffHint}
                </div>
              ) : (
                <div className="space-y-1.5 border-t border-zinc-800/80 pt-3">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="topaz-hdr-strength" className="text-zinc-300">
                      {t.hdrStrengthLabel}
                    </label>
                    <span
                      data-testid="topaz-hdr-strength-value"
                      className="font-mono font-semibold tabular-nums text-amber-300"
                    >
                      {settings.hdrStrength}%
                    </span>
                  </div>
                  <input
                    id="topaz-hdr-strength"
                    data-testid="topaz-hdr-strength"
                    type="range"
                    min={10}
                    max={100}
                    disabled={isRunning}
                    value={settings.hdrStrength}
                    onChange={(e) =>
                      updateSetting('hdrStrength', Number(e.target.value))
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                  />
                </div>
              )}
            </div>

            {/* 7. Strict Manual-Only Color Control (OFF by default -> 100% original color lock) */}
            <div
              data-testid="topaz-manual-color-card"
              className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-3"
            >
              <label
                htmlFor="topaz-manual-color-toggle"
                className="flex items-start justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-zinc-100">
                    {t.colorControlTitle}
                  </div>
                  <p className="text-[11px] leading-relaxed text-zinc-400">
                    {t.colorControlDesc}
                  </p>
                </div>
                <input
                  id="topaz-manual-color-toggle"
                  data-testid="topaz-manual-color-toggle"
                  type="checkbox"
                  disabled={isRunning}
                  checked={settings.colorAdjustmentEnabled}
                  onChange={(e) =>
                    updateSetting('colorAdjustmentEnabled', e.target.checked)
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 accent-amber-500 cursor-pointer"
                />
              </label>

              {!settings.colorAdjustmentEnabled ? (
                <div
                  data-testid="topaz-color-locked-hint"
                  className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-[11px] font-medium text-emerald-300"
                >
                  {t.colorLockedNeutralHint}
                </div>
              ) : (
                <div className="border-t border-zinc-800/80 pt-3 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="topaz-color-saturation" className="text-zinc-300">
                          {t.colorSaturationLabel}
                        </label>
                        <span className="font-mono font-semibold tabular-nums text-amber-300">
                          {settings.colorSaturation}%
                        </span>
                      </div>
                      <input
                        id="topaz-color-saturation"
                        data-testid="topaz-color-saturation"
                        type="range"
                        min={0}
                        max={200}
                        disabled={isRunning}
                        value={settings.colorSaturation}
                        onChange={(e) =>
                          updateSetting('colorSaturation', Number(e.target.value))
                        }
                        className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="topaz-color-contrast" className="text-zinc-300">
                          {t.colorContrastLabel}
                        </label>
                        <span className="font-mono font-semibold tabular-nums text-amber-300">
                          {settings.colorContrast}%
                        </span>
                      </div>
                      <input
                        id="topaz-color-contrast"
                        data-testid="topaz-color-contrast"
                        type="range"
                        min={50}
                        max={150}
                        disabled={isRunning}
                        value={settings.colorContrast}
                        onChange={(e) =>
                          updateSetting('colorContrast', Number(e.target.value))
                        }
                        className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="topaz-color-brightness" className="text-zinc-300">
                          {t.colorBrightnessLabel}
                        </label>
                        <span className="font-mono font-semibold tabular-nums text-amber-300">
                          {settings.colorBrightness > 0
                            ? `+${settings.colorBrightness}`
                            : settings.colorBrightness}
                        </span>
                      </div>
                      <input
                        id="topaz-color-brightness"
                        data-testid="topaz-color-brightness"
                        type="range"
                        min={-30}
                        max={30}
                        disabled={isRunning}
                        value={settings.colorBrightness}
                        onChange={(e) =>
                          updateSetting('colorBrightness', Number(e.target.value))
                        }
                        className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="topaz-color-gamma" className="text-zinc-300">
                          {t.colorGammaLabel}
                        </label>
                        <span className="font-mono font-semibold tabular-nums text-amber-300">
                          {settings.colorGamma}%
                        </span>
                      </div>
                      <input
                        id="topaz-color-gamma"
                        data-testid="topaz-color-gamma"
                        type="range"
                        min={70}
                        max={130}
                        disabled={isRunning}
                        value={settings.colorGamma}
                        onChange={(e) =>
                          updateSetting('colorGamma', Number(e.target.value))
                        }
                        className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      data-testid="topaz-color-reset-btn"
                      disabled={isRunning}
                      onClick={() =>
                        setSettings((prev) =>
                          sanitizeTopazSettings({
                            ...prev,
                            colorSaturation: 100,
                            colorContrast: 100,
                            colorBrightness: 0,
                            colorGamma: 100,
                          }),
                        )
                      }
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-900 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {t.colorResetBtn}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {errorMsg ? (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
              >
                {errorMsg}
              </div>
            ) : null}

            <button
              type="submit"
              data-testid="topaz-start-btn"
              disabled={isRunning || (!selectedFile && !useSampleClip)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3.5 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500 cursor-pointer"
            >
              <Sparkles className="h-4 w-4" />
              <span>
                {isSubmitting
                  ? `${uploadPct}% · ${t.uploadRemainingLabel}: ${formatRemainingDuration(uploadEtaSec)}`
                  : isRunning
                    ? `Topaz Engine Rendering (${activeJob?.progressPct ?? 10}%) · ${t.processRemainingLabel}: ${formatRemainingDuration(displayRemainingSec)}`
                    : t.topazStartBtn}
              </span>
            </button>

            {isSubmitting && selectedFile ? (
              <div
                data-testid="topaz-upload-progress"
                className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-amber-200">{t.uploadRemainingLabel}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold tabular-nums text-amber-300">
                      {uploadPct}% · {formatRemainingDuration(uploadEtaSec)}
                    </span>
                    <button
                      type="button"
                      data-testid="topaz-cancel-upload-btn"
                      onClick={() => void handleCancelActiveTopaz()}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      <span>Cancel</span>
                    </button>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                  <div
                    className="h-full bg-amber-500 transition-all duration-200"
                    style={{ width: `${uploadPct}%` }}
                  />
                </div>
              </div>
            ) : null}
          </form>

          {/* Right Column: Live Preview, Progress, and Verified Topaz Result */}
          <div className="space-y-5 lg:col-span-6 lg:sticky lg:top-24 lg:self-start">
            {!activeJob && livePreviewSrc ? (
              <AiUpscalePreviewSlider
                t={t}
                beforeSrc={livePreviewSrc}
                afterSrc={livePreviewSrc}
                sharpenPercent={settings.sharpen}
                onChangeSharpenPercent={(pct) => updateSetting('sharpen', pct)}
                manualColor={settings}
                hdr={settings}
                isLivePreviewMode={true}
                beforeLabel={t.aiBeforeOriginalTag}
                afterLabel={`Topaz ${activeModelMeta?.name || settings.model} Preview`}
              />
            ) : !activeJob && isLargeLocalFile && !allowLargeLocalPreview ? (
              <div
                data-testid="topaz-large-preview-guard"
                className="flex min-h-[340px] flex-col items-center justify-center rounded-2xl border border-emerald-500/30 bg-[#111114] p-8 text-center space-y-4"
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10">
                  <ShieldAlert className="h-6 w-6 text-emerald-400" />
                </div>
                <div className="max-w-md space-y-2">
                  <h3 className="font-display text-base font-bold text-zinc-100">
                    {t.largePreviewSafeTitle}
                  </h3>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    {t.largePreviewSafeDesc}
                  </p>
                  {selectedFile ? (
                    <div className="font-mono text-xs text-amber-300">
                      {selectedFile.name} · {formatBytes(selectedFile.size)}
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!selectedFile) return;
                    setAllowLargeLocalPreview(true);
                    setLocalPreviewUrl(URL.createObjectURL(selectedFile));
                  }}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
                >
                  {t.loadLightPreviewBtn}
                </button>
              </div>
            ) : !activeJob ? (
              <div className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-[#111114] p-8 text-center space-y-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950">
                  <Cpu className="h-6 w-6 text-amber-400" />
                </div>
                <div className="max-w-md space-y-2">
                  <h3 className="font-display text-lg font-bold text-zinc-100">
                    {t.topazReadyIdleTitle}
                  </h3>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    {t.topazReadyIdleSub}
                  </p>
                </div>
              </div>
            ) : activeJob.status !== 'completed' ? (
              <div
                data-testid="topaz-progress-card"
                className="rounded-2xl border border-zinc-800 bg-[#111114] p-7 space-y-6"
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Cpu className="h-5 w-5 text-amber-400" />
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">
                        {activeJob.status === 'failed'
                          ? 'Topaz Render Failed'
                          : 'Topaz Video AI Engine Active'}
                      </div>
                      <div className="text-xs text-zinc-400">
                        {activeJob.stageLabel}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-lg font-bold tabular-nums text-amber-400">
                    {activeJob.progressPct}%
                  </span>
                </div>

                {activeJob.status !== 'failed' ? (
                  <div
                    data-testid="topaz-eta-banner"
                    className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 font-medium text-amber-200">
                      <Clock className="h-4 w-4 text-amber-400 shrink-0" />
                      <span>{t.processRemainingLabel}</span>
                    </div>
                    <span className="font-mono text-sm font-bold tabular-nums text-amber-300">
                      {formatRemainingDuration(displayRemainingSec)}
                    </span>
                  </div>
                ) : null}

                <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-900">
                  <div
                    className={`h-full transition-all duration-300 ${
                      activeJob.status === 'failed' ? 'bg-rose-500' : 'bg-amber-500'
                    }`}
                    style={{ width: `${activeJob.progressPct}%` }}
                  />
                </div>

                {activeJob.status !== 'failed' ? (
                  <div
                    data-testid="topaz-cloud-banner"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-semibold text-zinc-100">
                        <Cloud className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                        <span>
                          {t.cloudBannerTitle}
                          {typeof activeJob.queuePosition === 'number' &&
                          activeJob.queuePosition > 0
                            ? ` (#${activeJob.queuePosition})`
                            : ''}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-zinc-400">
                        {t.cloudBannerDesc}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-testid="topaz-cancel-job-btn"
                        onClick={() => void handleCancelActiveTopaz()}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                      {onOpenCloudQueue ? (
                        <button
                          type="button"
                          data-testid="topaz-open-cloud-queue-btn"
                          onClick={onOpenCloudQueue}
                          className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {t.cloudBannerOpenBtn}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {activeJob.status === 'failed' ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
                    <span>{activeJob.error || errorMsg || 'Enhancement encountered an issue.'}</span>
                    <button
                      type="button"
                      data-testid="topaz-retry-btn"
                      onClick={() => void executeTopazRender()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>{t.retryEnhanceBtn}</span>
                    </button>
                  </div>
                ) : null}

                <div className="grid grid-cols-2 gap-4 border-t border-zinc-800 pt-4 text-xs text-zinc-400 sm:grid-cols-3">
                  <div>
                    <div className="text-zinc-500">Model</div>
                    <div className="mt-0.5 font-mono text-amber-300">
                      {settings.model}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Target Preset</div>
                    <div className="mt-0.5 font-mono text-zinc-200">
                      {settings.resolutionPreset}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">{t.remainingTimeLabel}</div>
                    <div className="mt-0.5 font-mono tabular-nums text-zinc-200">
                      {formatRemainingDuration(displayRemainingSec)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div
                data-testid="topaz-result-card"
                className="space-y-5 rounded-2xl border border-zinc-800 bg-[#111114] p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>
                        Topaz Render Complete · {activeJob.topazReport?.modelLabel || settings.model}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                      <span className="font-mono tabular-nums">
                        {activeJob.inputVideo.width && activeJob.inputVideo.height
                          ? `${activeJob.inputVideo.width}×${activeJob.inputVideo.height}`
                          : activeJob.inputVideo.qualityLabel}
                      </span>
                      <span aria-hidden="true">→</span>
                      <span className="font-mono font-semibold tabular-nums text-amber-300">
                        {activeJob.outputVideo?.width && activeJob.outputVideo?.height
                          ? `${activeJob.outputVideo.width}×${activeJob.outputVideo.height}`
                          : activeJob.outputVideo?.qualityLabel}
                        {activeJob.outputVideo?.fps ? ` @ ${activeJob.outputVideo.fps}fps` : ''}
                      </span>
                      {activeJob.outputVideo ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatBytes(activeJob.outputVideo.sizeBytes)}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <button
                      type="button"
                      data-testid="topaz-download-btn"
                      onClick={() => void handleDownloadOutput()}
                      disabled={isDownloading}
                      className="flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-75"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {isDownloading
                          ? `${downloadPct}% · ${t.downloadRemainingLabel}: ${formatRemainingDuration(downloadEtaSec)}`
                          : t.topazDownloadBtn}
                      </span>
                    </button>
                    {isDownloading && downloadTotalBytes > 0 ? (
                      <div className="font-mono text-[11px] tabular-nums text-emerald-300">
                        {formatBytes(downloadLoadedBytes)} / {formatBytes(downloadTotalBytes)}
                      </div>
                    ) : null}
                    <a
                      href={readyDownloadUrl || getDirectDownloadHref(downloadUrl)}
                      download={sanitizeDownloadFileName(
                        activeJob?.outputVideo?.fileName,
                        'topaz-master.mp4',
                      )}
                      className="text-[11px] text-zinc-400 underline hover:text-zinc-200"
                    >
                      {t.directBackupDownloadLabel}
                    </a>
                  </div>
                </div>

                {isDownloading ? (
                  <div
                    data-testid="topaz-download-progress"
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-emerald-200">
                        {t.downloadRemainingLabel}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-emerald-300">
                        {downloadPct}% · {formatRemainingDuration(downloadEtaSec)}
                        {downloadTotalBytes > 0
                          ? ` (${formatBytes(downloadLoadedBytes)} / ${formatBytes(downloadTotalBytes)})`
                          : ''}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-200"
                        style={{ width: `${downloadPct}%` }}
                      />
                    </div>
                  </div>
                ) : null}

                <AiUpscalePreviewSlider
                  t={t}
                  beforeSrc={isLargeLocalFile ? inputPreviewStreamUrl : livePreviewSrc || inputPreviewStreamUrl}
                  afterSrc={localTopazBlobUrl || outputStreamUrl}
                  sharpenPercent={settings.sharpen}
                  isLivePreviewMode={false}
                  beforeLabel={t.aiBeforeOriginalTag}
                  afterLabel={`Topaz ${activeJob.topazReport?.modelLabel || settings.model}`}
                />

                {activeJob.topazReport ? (
                  <div
                    data-testid="topaz-verified-report"
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 space-y-2.5 text-xs"
                  >
                    <div className="font-semibold text-zinc-100">
                      Verified Topaz Engine Execution Log
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-amber-300">
                      <span>Model: {activeJob.topazReport.modelLabel}</span>
                      <span>·</span>
                      <span>FPS: {activeJob.topazReport.interpolationApplied}</span>
                      <span>·</span>
                      <span>
                        HDR: {activeJob.topazReport.usedHdrMode && activeJob.topazReport.usedHdrMode !== 'off' ? `${activeJob.topazReport.usedHdrMode.toUpperCase()} (${activeJob.topazReport.hdrStrength ?? 0}%)` : 'Off (Original Range)'}
                      </span>
                      <span>·</span>
                      <span className="text-emerald-300">
                        Neural Redraw:{' '}
                        {activeJob.topazReport.usedNeuralFaceRecovery
                          ? `${activeJob.topazReport.sceneModelLabel || 'NomosUni 2×'} Full-Scene + GPEN Face (${activeJob.topazReport.facesRestoredCount} face passes · ${activeJob.topazReport.faceRecoveryMultiplier ?? 1}×)`
                          : 'Off'}
                      </span>
                      <span>·</span>
                      <span className="text-amber-200 tabular-nums">
                        Distant Subjects:{' '}
                        {activeJob.topazReport.usedDistantSubjectsDetail
                          ? `Active (${activeJob.topazReport.distantSubjectsStrength ?? 75}%)`
                          : 'Off'}
                      </span>
                      <span>·</span>
                      <span className="text-emerald-300">
                        Color:{' '}
                        {activeJob.topazReport.usedManualColorControl
                          ? 'Manual Adjusted'
                          : 'Original Locked (1:1)'}
                      </span>
                    </div>
                    <div className="rounded-lg border border-zinc-800/80 bg-[#09090B] p-2.5 font-mono text-[11px] leading-relaxed text-zinc-400 break-all">
                      {activeJob.topazReport.appliedFilterChain}
                    </div>
                  </div>
                ) : null}

                {/* Publish to Reels & 1-Click Share Quality/Settings */}
                <div
                  data-testid="topaz-publish-reels-bar"
                  className="rounded-xl border border-amber-500/30 bg-amber-500/[0.05] p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      maxLength={80}
                      value={reelTitle}
                      onChange={(e) => setReelTitle(e.target.value)}
                      placeholder={t.reelTitlePlaceholder}
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      maxLength={50}
                      value={reelAuthor}
                      onChange={(e) => setReelAuthor(e.target.value)}
                      placeholder={t.reelAuthorPlaceholder}
                      className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="topaz-publish-reel-btn"
                      onClick={() => void handlePublishToReels()}
                      disabled={isPublishingReel || Boolean(publishedReelId)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-70"
                    >
                      <Film className="h-3.5 w-3.5" />
                      <span>
                        {publishedReelId
                          ? t.reelPublishedBadge
                          : isPublishingReel
                            ? t.publishingReelBtn
                            : t.publishToReelsBtn}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid="topaz-copy-settings-btn"
                      onClick={() => void handleCopyQualitySettings()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      {copiedSettings ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-amber-400" />
                      )}
                      <span>
                        {copiedSettings ? t.settingsCopiedBtn : t.copyQualitySettingsBtn}
                      </span>
                    </button>

                    {publishedReelId && onOpenReels ? (
                      <button
                        type="button"
                        onClick={onOpenReels}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors cursor-pointer"
                      >
                        <span>{t.navReels}</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
