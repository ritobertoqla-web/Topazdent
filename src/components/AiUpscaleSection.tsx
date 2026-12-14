import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Copy,
  Cpu,
  Download,
  FileVideo,
  Film,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  SunMedium,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import type {
  AiStudioJobPublic,
  AiUpscaleTarget,
  HdrMode,
  UserProfilePublic,
} from '../types/studio';
import {
  clampAiNoisePercent,
  clampAiReduceNoisePercent,
  clampAiSharpenPercent,
  clampDistantSubjectsStrength,
  clampFaceMicroDotsStrength,
  clampFaceRecoveryMultiplier,
} from '../utils/aiStudioRules';
import { sanitizeHdrControl } from '../utils/topazEngine';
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
import { probeVideoMetadata, uploadFileInChunks, type VideoProbeResult } from '../utils/videoUpload';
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
} from '../utils/reelsHelper';
import { AiUpscalePreviewSlider } from './AiUpscalePreviewSlider';
import { renderVideoViaBrowserCanvas } from '../utils/clientVideoExport';
import {
  isActiveCloudJobStatus,
  readRememberedAiJobs,
  rememberAiJobInStorage,
} from '../utils/cloudJobsStorage';
import { parseJsonSafely } from '../utils/safeJson';

const SAMPLE_UPSCALE_CLIP_URL = './assets/aistudio/YouCut_20261128_202950133_84585821.mp4';
const LARGE_FILE_PREVIEW_SKIP_BYTES = 25 * 1024 * 1024;
const AI_UPSCALE_PREFS_KEY = 'ai_upscale_prefs_v2';

interface SavedAiUpscalePrefs {
  target: AiUpscaleTarget;
  sharpenPercent: number;
  reduceNoisePercent: number;
  addNoisePercent: number;
  faceRecoveryEnabled: boolean;
  faceRecoveryStrength: number;
  faceRecoveryMultiplier: number;
  faceMicroDotsStrength: number;
  distantSubjectsEnabled: boolean;
  distantSubjectsStrength: number;
}

function loadSavedAiUpscalePrefs(): SavedAiUpscalePrefs {
  const defaults: SavedAiUpscalePrefs = {
    target: '2k_qhd',
    sharpenPercent: 55,
    reduceNoisePercent: 28,
    addNoisePercent: 15,
    faceRecoveryEnabled: true,
    faceRecoveryStrength: 80,
    faceRecoveryMultiplier: 1,
    faceMicroDotsStrength: 150,
    distantSubjectsEnabled: false,
    distantSubjectsStrength: 75,
  };
  try {
    const raw = window.localStorage.getItem(AI_UPSCALE_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SavedAiUpscalePrefs>;
    const validTargets: AiUpscaleTarget[] = ['2k_qhd', '4k_uhd', '8k_uhd', 'native_master', '60fps_smooth'];
    return {
      target: parsed.target && validTargets.includes(parsed.target) ? parsed.target : defaults.target,
      sharpenPercent: clampAiSharpenPercent(parsed.sharpenPercent, defaults.sharpenPercent),
      reduceNoisePercent: clampAiReduceNoisePercent(parsed.reduceNoisePercent, defaults.reduceNoisePercent),
      addNoisePercent: clampAiNoisePercent(parsed.addNoisePercent, defaults.addNoisePercent),
      faceRecoveryEnabled:
        typeof parsed.faceRecoveryEnabled === 'boolean'
          ? parsed.faceRecoveryEnabled
          : defaults.faceRecoveryEnabled,
      faceRecoveryStrength:
        typeof parsed.faceRecoveryStrength === 'number'
          ? Math.max(10, Math.min(100, Math.round(parsed.faceRecoveryStrength)))
          : defaults.faceRecoveryStrength,
      faceRecoveryMultiplier: clampFaceRecoveryMultiplier(
        parsed.faceRecoveryMultiplier,
        defaults.faceRecoveryMultiplier,
      ),
      faceMicroDotsStrength: clampFaceMicroDotsStrength(
        parsed.faceMicroDotsStrength,
        defaults.faceMicroDotsStrength,
      ),
      distantSubjectsEnabled: Boolean(parsed.distantSubjectsEnabled),
      distantSubjectsStrength: clampDistantSubjectsStrength(
        parsed.distantSubjectsStrength,
        defaults.distantSubjectsStrength,
      ),
    };
  } catch {
    return defaults;
  }
}

import { resolveEditOwnerKey } from '../utils/editStudioStorage';

interface AiUpscaleSectionProps {
  t: TranslationBundle;
  userToken: string;
  currentUser: UserProfilePublic | null;
  visitorId?: string;
  onOpenCloudQueue?: () => void;
  onOpenReels?: () => void;
}

const TARGET_OPTIONS: Array<{
  id: AiUpscaleTarget;
  title: string;
  detail: string;
}> = [
  {
    id: '2k_qhd',
    title: '2K QHD Reconstruction',
    detail: '2560px super-scaled + denoise + contrast-adaptive sharpness',
  },
  {
    id: '4k_uhd',
    title: '4K UHD Master',
    detail: '3840px cinema upscale + micro-detail & debanding',
  },
  {
    id: '8k_uhd',
    title: '8K UHD Ultra Master',
    detail: '7680px flagship reconstruction + crisp micro-detail',
  },
  {
    id: 'native_master',
    title: 'Native Detail Clean',
    detail: 'Restore sharpness & clean blocks at source resolution',
  },
  {
    id: '60fps_smooth',
    title: '60fps Smooth + Detail',
    detail: 'Clean 60fps CFR output + crisp edge reconstruction',
  },
];

export function AiUpscaleSection({
  t,
  userToken,
  currentUser,
  visitorId,
  onOpenCloudQueue,
  onOpenReels,
}: AiUpscaleSectionProps) {
  const ownerKey = useMemo(
    () => resolveEditOwnerKey(currentUser?.id, visitorId),
    [currentUser?.id, visitorId],
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const userPickedMediaRef = useRef(false);

  const [initialPrefs] = useState<SavedAiUpscalePrefs>(() => loadSavedAiUpscalePrefs());
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const [useSampleClip, setUseSampleClip] = useState(false);
  const [probe, setProbe] = useState<VideoProbeResult | null>(null);
  const [target, setTarget] = useState<AiUpscaleTarget>(initialPrefs.target);
  const [sharpenPercent, setSharpenPercent] = useState(initialPrefs.sharpenPercent);
  const [reduceNoisePercent, setReduceNoisePercent] = useState(initialPrefs.reduceNoisePercent);
  const [addNoisePercent, setAddNoisePercent] = useState(initialPrefs.addNoisePercent);
  const [faceRecoveryEnabled, setFaceRecoveryEnabled] = useState(initialPrefs.faceRecoveryEnabled);
  const [faceRecoveryStrength, setFaceRecoveryStrength] = useState(initialPrefs.faceRecoveryStrength);
  const [faceRecoveryMultiplier, setFaceRecoveryMultiplier] = useState(initialPrefs.faceRecoveryMultiplier);
  const [faceMicroDotsStrength, setFaceMicroDotsStrength] = useState(initialPrefs.faceMicroDotsStrength);
  const [distantSubjectsEnabled, setDistantSubjectsEnabled] = useState(initialPrefs.distantSubjectsEnabled);
  const [distantSubjectsStrength, setDistantSubjectsStrength] = useState(initialPrefs.distantSubjectsStrength);
  // Independent HDR section strictly OFF by default
  const [hdrEnabled, setHdrEnabled] = useState(false);
  const [hdrMode, setHdrMode] = useState<HdrMode>('off');
  const [hdrStrength, setHdrStrength] = useState(0);
  // Strict Manual-Only Color Control strictly OFF (100% original) by default
  const [colorAdjustmentEnabled, setColorAdjustmentEnabled] = useState(false);
  const [colorSaturation, setColorSaturation] = useState(100);
  const [colorContrast, setColorContrast] = useState(100);
  const [colorBrightness, setColorBrightness] = useState(0);
  const [colorGamma, setColorGamma] = useState(100);
  const [isDragging, setIsDragging] = useState(false);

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
  const [localUpscaleBlobUrl, setLocalUpscaleBlobUrl] = useState('');
  const [localUpscaleExt, setLocalUpscaleExt] = useState<'mp4' | 'webm'>('webm');
  const [isPublishingReel, setIsPublishingReel] = useState(false);
  const [publishedReelId, setPublishedReelId] = useState<string | null>(null);
  const [copiedSettings, setCopiedSettings] = useState(false);
  const [reelTitle, setReelTitle] = useState('');
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [reelAuthor, setReelAuthor] = useState(currentUser?.displayName || '');

  useEffect(() => {
    try {
      const toSave: SavedAiUpscalePrefs = {
        target,
        sharpenPercent,
        reduceNoisePercent,
        addNoisePercent,
        faceRecoveryEnabled,
        faceRecoveryStrength,
        faceRecoveryMultiplier,
        faceMicroDotsStrength,
        distantSubjectsEnabled,
        distantSubjectsStrength,
      };
      window.localStorage.setItem(AI_UPSCALE_PREFS_KEY, JSON.stringify(toSave));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    target,
    sharpenPercent,
    reduceNoisePercent,
    addNoisePercent,
    faceRecoveryEnabled,
    faceRecoveryStrength,
    faceRecoveryMultiplier,
    faceMicroDotsStrength,
    distantSubjectsEnabled,
    distantSubjectsStrength,
  ]);

  useEffect(() => {
    setPublishedReelId(null);
  }, [activeJob?.id]);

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
    async function restoreLatestUpscaleCloudJob() {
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
        const upscaleJobs = jobs.filter((j) => j.type === 'upscale');
        const activeOne = upscaleJobs.find((j) => isActiveCloudJobStatus(j.status));
        const recentOne = upscaleJobs.find(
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
    void restoreLatestUpscaleCloudJob();
    return () => {
      cancelled = true;
    };
  }, [userToken, ownerKey, visitorId]);

  async function handleFileSelect(file: File | undefined) {
    setErrorMsg('');
    if (!file) return;
    if (file.size <= 0) {
      setErrorMsg('Selected video file is empty.');
      return;
    }
    if (!isAllowedVideoFile(file.name, file.type)) {
      setErrorMsg('Please select a valid video file (MP4, MOV, MKV, WebM, MXF).');
      return;
    }
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    userPickedMediaRef.current = true;
    setUseSampleClip(false);
    setSelectedFile(file);
    setAllowLargeLocalPreview(false);
    setActiveJob(null);

    if (file.size > LARGE_FILE_PREVIEW_SKIP_BYTES) {
      setLocalPreviewUrl('');
      setProbe({ qualityLabel: 'Large Master Ready' });
      return;
    }

    setLocalPreviewUrl(URL.createObjectURL(file));
    const meta = await probeVideoMetadata(file);
    setProbe(meta);
  }

  function handleLoadSample() {
    setErrorMsg('');
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
      setLocalPreviewUrl('');
    }
    userPickedMediaRef.current = true;
    setSelectedFile(null);
    setAllowLargeLocalPreview(false);
    setUseSampleClip(true);
    setActiveJob(null);
    setProbe({
      qualityLabel: 'Studio Sample MP4',
    });
  }

  async function executeUpscale(options?: {
    targetOverride?: AiUpscaleTarget;
    forceSampleIfEmpty?: boolean;
    oneClickUltraMax?: boolean;
  }) {
    setErrorMsg('');

    let effectiveSample = useSampleClip;
    if (!selectedFile && !useSampleClip) {
      if (options?.forceSampleIfEmpty) {
        effectiveSample = true;
        userPickedMediaRef.current = true;
        setUseSampleClip(true);
        setProbe({ qualityLabel: 'Studio Sample MP4' });
      } else {
        setErrorMsg('Please select a video file or load the sample clip first.');
        return;
      }
    }

    const effectiveTarget = options?.targetOverride ?? target;
    const effectiveSharpen = options?.oneClickUltraMax ? 68 : sharpenPercent;
    const effectiveReduceNoise = options?.oneClickUltraMax ? 24 : reduceNoisePercent;
    const effectiveAddNoise = options?.oneClickUltraMax ? 10 : addNoisePercent;
    const effectiveFaceEnabled = options?.oneClickUltraMax ? true : faceRecoveryEnabled;
    const effectiveFaceStrength = options?.oneClickUltraMax ? 88 : faceRecoveryStrength;
    const effectiveMultiplier = options?.oneClickUltraMax ? 3 : faceRecoveryMultiplier;
    const effectiveMicroDots = options?.oneClickUltraMax ? 220 : faceMicroDotsStrength;
    const effectiveDistantEnabled = options?.oneClickUltraMax ? true : distantSubjectsEnabled;
    const effectiveDistantStrength = options?.oneClickUltraMax ? 82 : distantSubjectsStrength;

    setIsSubmitting(true);
    setUploadPct(0);
    setUploadEtaSec(undefined);
    setErrorMsg('');
    if (localUpscaleBlobUrl) {
      URL.revokeObjectURL(localUpscaleBlobUrl);
      setLocalUpscaleBlobUrl('');
    }
    setActiveJob(null);

    try {
      if (window.location.protocol === 'file:') {
        throw new Error('offline-standalone');
      }
      let videoSessionId: string | undefined;

      if (selectedFile) {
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
          throw new Error(initData.error || 'Could not initialize AI video upload.');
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

      const startRes = await fetch('/api/ai/upscale/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
          ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
        },
        body: JSON.stringify({
          videoSessionId,
          useSampleClip: effectiveSample,
          oneClickUltraMax: Boolean(options?.oneClickUltraMax),
          target: effectiveTarget,
          sharpenPercent: clampAiSharpenPercent(effectiveSharpen),
          addNoisePercent: clampAiNoisePercent(effectiveAddNoise, 0),
          reduceNoisePercent: clampAiReduceNoisePercent(effectiveReduceNoise, 28),
          faceRecoveryEnabled: effectiveFaceEnabled,
          faceRecoveryStrength: effectiveFaceStrength,
          faceRecoveryMultiplier: clampFaceRecoveryMultiplier(effectiveMultiplier, 1),
          faceMicroDotsStrength: clampFaceMicroDotsStrength(effectiveMicroDots, 150),
          distantSubjectsEnabled: effectiveDistantEnabled,
          distantSubjectsStrength: clampDistantSubjectsStrength(effectiveDistantStrength, 75),
          hdrEnabled: hdrEnabled && hdrMode !== 'off',
          hdrMode: hdrEnabled ? hdrMode : 'off',
          hdrStrength:
            hdrEnabled && hdrMode !== 'off'
              ? sanitizeHdrControl({ hdrEnabled, hdrMode, hdrStrength }).hdrStrength
              : 0,
          colorAdjustmentEnabled,
          colorSaturation,
          colorContrast,
          colorBrightness,
          colorGamma,
        }),
      });
      const startData = await parseJsonSafely<{ job?: AiStudioJobPublic }>(startRes);
      if (!startRes.ok || !startData.job) {
        if (isBackendUnavailableResponse(startRes.status, startRes.headers.get('content-type'))) {
          throw new Error('offline-standalone');
        }
        throw new Error(startData.error || 'Failed to launch AI enhancement.');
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
      const srcUrl = effectiveSample ? SAMPLE_UPSCALE_CLIP_URL : localPreviewUrl;
      if (shouldTryLocalRender && srcUrl) {
        try {
          const tempVid = document.createElement('video');
          tempVid.muted = true;
          tempVid.playsInline = true;
          tempVid.crossOrigin = 'anonymous';
          tempVid.src = srcUrl;
          await new Promise<void>((res, rej) => {
            tempVid.onloadedmetadata = () => res();
            tempVid.onerror = () =>
              rej(new Error('Could not decode local video for browser AI upscale.'));
            window.setTimeout(() => res(), 2500);
          });
          const srcW = tempVid.videoWidth || probe?.width || 1280;
          const srcH = tempVid.videoHeight || probe?.height || 720;
          const scaleMul =
            effectiveTarget === '4k_uhd' || effectiveTarget === '8k_uhd' ? 1.5 : 1.25;
          const outW = Math.min(1920, Math.round((srcW * scaleMul) / 2) * 2);
          const outH = Math.min(1920, Math.round((srcH * scaleMul) / 2) * 2);
          const sharpCss =
            effectiveSharpen > 0
              ? `contrast(${(1 + (effectiveSharpen / 100) * 0.12).toFixed(2)})`
              : '';
          const colorCss = colorAdjustmentEnabled
            ? `saturate(${colorSaturation}%) contrast(${colorContrast}%) brightness(${100 + colorBrightness}%)`
            : '';
          const combinedFilter = [sharpCss, colorCss].filter(Boolean).join(' ') || 'none';
          const localRes = await renderVideoViaBrowserCanvas({
            sourceVideo: tempVid,
            durationSec: tempVid.duration || probe?.durationSec || 6,
            width: outW,
            height: outH,
            fps: 30,
            filterCss: combinedFilter,
            onProgress: (pct) => setUploadPct(pct),
          });
          setLocalUpscaleBlobUrl(localRes.blobUrl);
          setLocalUpscaleExt(localRes.fileNameExt);
          setActiveJob({
            id: `local-upscale-${Date.now()}`,
            type: 'upscale',
            status: 'completed',
            progressPct: 100,
            stageLabel: 'AI Local Browser Upscale Complete',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            startedAtMs: Date.now(),
            completedAt: Date.now(),
            upscaleTarget: effectiveTarget,
            faceRecoveryMultiplier: effectiveMultiplier,
            faceMicroDotsStrength: effectiveMicroDots,
            distantSubjectsEnabled: effectiveDistantEnabled,
            distantSubjectsStrength: effectiveDistantStrength,
            inputVideo: {
              fileName: selectedFile?.name || 'Clip.mp4',
              mimeType: selectedFile?.type || 'video/mp4',
              sizeBytes: selectedFile?.size || 0,
              width: srcW,
              height: srcH,
              qualityLabel: probe?.qualityLabel || 'HD',
            },
            outputVideo: {
              fileName: `ai-enhanced-${Date.now()}.${localRes.fileNameExt}`,
              mimeType: localRes.mimeType,
              sizeBytes: localRes.sizeBytes,
              width: outW,
              height: outH,
              fps: 30,
              durationSec: tempVid.duration || probe?.durationSec || 6,
              qualityLabel: `${outH}p`,
            },
          });
          return;
        } catch (localErr) {
          setErrorMsg(
            localErr instanceof Error ? localErr.message : 'Local AI upscale failed.',
          );
          return;
        }
      }
      if (err instanceof Error && err.message === 'Upload cancelled.') {
        setErrorMsg('Upload cancelled.');
        return;
      }
      setErrorMsg(sanitizeFriendlyNetworkError(msg || 'AI enhancement failed.'));
    } finally {
      uploadAbortRef.current = null;
      setIsSubmitting(false);
    }
  }

  async function handleCancelActiveProcess() {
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

  async function handleStartUpscale(e: React.FormEvent) {
    e.preventDefault();
    await executeUpscale();
  }

  async function handleOneClickUltraMax(targetRes: '4k_uhd' | '8k_uhd') {
    setTarget(targetRes);
    setSharpenPercent(68);
    setReduceNoisePercent(24);
    setAddNoisePercent(10);
    setFaceRecoveryEnabled(true);
    setFaceRecoveryStrength(88);
    setFaceRecoveryMultiplier(3);
    setFaceMicroDotsStrength(220);
    setDistantSubjectsEnabled(true);
    setDistantSubjectsStrength(82);
    await executeUpscale({
      targetOverride: targetRes,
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
    localUpscaleBlobUrl ||
    (activeJob?.status === 'completed'
      ? `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/stream/output${previewTokenQuery}`
      : '');
  const downloadUrl =
    localUpscaleBlobUrl ||
    (activeJob?.status === 'completed'
      ? `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/download${jobTokenQuery}`
      : '');
  const isLargeLocalFile = Boolean(
    !useSampleClip && selectedFile && selectedFile.size > LARGE_FILE_PREVIEW_SKIP_BYTES,
  );
  const livePreviewSrc = useSampleClip ? SAMPLE_UPSCALE_CLIP_URL : localPreviewUrl;

  async function handleDownloadOutput() {
    if (localUpscaleBlobUrl) {
      const a = document.createElement('a');
      a.href = localUpscaleBlobUrl;
      a.download = sanitizeDownloadFileName(
        activeJob?.outputVideo?.fileName,
        `ai-enhanced.${localUpscaleExt}`,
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
        fileName: activeJob?.outputVideo?.fileName || 'ai-enhanced.mp4',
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
          err instanceof Error ? err.message : 'Could not save the enhanced video.',
        ),
      );
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <section id="ai-upscale" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-14 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-2">
            <div className="text-xs font-medium text-amber-400">
              AI Video Quality Lab · Available 24/7
            </div>
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.aiUpscaleTitle}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              {t.aiUpscaleSubtitle}
            </p>
          </div>
        </div>

        {/* 1-Click Ultra Max 4K / 8K Instant Preset Bar */}
        <div
          data-testid="ai-upscale-ultra-max-card"
          className="rounded-2xl border border-emerald-500/40 bg-emerald-500/[0.06] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-2xl space-y-1">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-emerald-300">
                <Zap className="h-4 w-4 shrink-0" />
                <span>{t.ultraMaxTitle}</span>
              </div>
              <p className="text-xs leading-relaxed text-zinc-300">
                {t.ultraMaxDesc}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                data-testid="ai-upscale-ultra-max-4k-btn"
                disabled={isRunning}
                onClick={() => void handleOneClickUltraMax('4k_uhd')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>{t.ultraMax4kBtn}</span>
              </button>
              <button
                type="button"
                data-testid="ai-upscale-ultra-max-8k-btn"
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

        {/* Prominent Above-the-Fold Neural Faces, Grass, Players & Text Redraw Card */}
        <div
          data-testid="ai-upscale-face-recovery-card"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/[0.06] p-4 sm:p-5 space-y-3"
        >
          <label
            htmlFor="ai-upscale-face-recovery-toggle"
            className="flex items-start justify-between gap-4 cursor-pointer"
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
              id="ai-upscale-face-recovery-toggle"
              data-testid="ai-upscale-face-recovery-toggle"
              type="checkbox"
              disabled={isRunning}
              checked={faceRecoveryEnabled}
              onChange={(e) => setFaceRecoveryEnabled(e.target.checked)}
              className="mt-1 h-5 w-5 shrink-0 accent-amber-500 cursor-pointer"
            />
          </label>

          {faceRecoveryEnabled ? (
            <div className="border-t border-amber-500/20 pt-3 space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="ai-upscale-face-strength" className="font-medium text-zinc-200">
                    {t.topazFaceStrengthLabel}
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-amber-300">
                    {faceRecoveryStrength}%
                  </span>
                </div>
                <input
                  id="ai-upscale-face-strength"
                  data-testid="ai-upscale-face-strength"
                  type="range"
                  min={10}
                  max={100}
                  disabled={isRunning}
                  value={faceRecoveryStrength}
                  onChange={(e) => setFaceRecoveryStrength(Number(e.target.value))}
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
              </div>

              <div className="border-t border-amber-500/15 pt-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label htmlFor="ai-upscale-face-multiplier" className="font-medium text-zinc-100">
                    {t.faceRecoveryMultiplierLabel}
                  </label>
                  <span
                    data-testid="ai-upscale-face-multiplier-value"
                    className="font-mono font-semibold tabular-nums text-amber-300 shrink-0"
                  >
                    {faceRecoveryMultiplier}×
                  </span>
                </div>
                <input
                  id="ai-upscale-face-multiplier"
                  data-testid="ai-upscale-face-multiplier"
                  type="range"
                  min={1}
                  max={5}
                  step={1}
                  disabled={isRunning}
                  value={faceRecoveryMultiplier}
                  onChange={(e) =>
                    setFaceRecoveryMultiplier(clampFaceRecoveryMultiplier(Number(e.target.value), 1))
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
                        data-testid={`ai-upscale-face-multiplier-btn-${m}`}
                        disabled={isRunning}
                        onClick={() => setFaceRecoveryMultiplier(m)}
                        className={`rounded-md border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums transition-colors cursor-pointer ${
                          faceRecoveryMultiplier === m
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
                  <label htmlFor="ai-upscale-face-micro-dots" className="font-medium text-zinc-100">
                    {t.faceMicroDotsLabel}
                  </label>
                  <span
                    data-testid="ai-upscale-face-micro-dots-value"
                    className="font-mono font-semibold tabular-nums text-amber-300 shrink-0"
                  >
                    {faceMicroDotsStrength}% ({(faceMicroDotsStrength / 100).toFixed(1)}×)
                  </span>
                </div>
                <input
                  id="ai-upscale-face-micro-dots"
                  data-testid="ai-upscale-face-micro-dots"
                  type="range"
                  min={0}
                  max={1000}
                  step={10}
                  disabled={isRunning}
                  value={faceMicroDotsStrength}
                  onChange={(e) =>
                    setFaceMicroDotsStrength(clampFaceMicroDotsStrength(Number(e.target.value)))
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
                        onClick={() => setFaceMicroDotsStrength(val)}
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors cursor-pointer ${
                          faceMicroDotsStrength === val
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
              htmlFor="ai-upscale-distant-subjects-toggle"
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
                id="ai-upscale-distant-subjects-toggle"
                data-testid="ai-upscale-distant-subjects-toggle"
                type="checkbox"
                disabled={isRunning}
                checked={distantSubjectsEnabled}
                onChange={(e) => setDistantSubjectsEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-amber-500 cursor-pointer"
              />
            </label>

            {distantSubjectsEnabled ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="ai-upscale-distant-subjects-strength"
                    className="font-medium text-zinc-200"
                  >
                    {t.distantSubjectsStrengthLabel}
                  </label>
                  <span
                    data-testid="ai-upscale-distant-subjects-value"
                    className="font-mono font-semibold tabular-nums text-amber-300"
                  >
                    {distantSubjectsStrength}%
                  </span>
                </div>
                <input
                  id="ai-upscale-distant-subjects-strength"
                  data-testid="ai-upscale-distant-subjects-strength"
                  type="range"
                  min={0}
                  max={100}
                  disabled={isRunning}
                  value={distantSubjectsStrength}
                  onChange={(e) =>
                    setDistantSubjectsStrength(
                      clampDistantSubjectsStrength(Number(e.target.value), 75),
                    )
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
              </div>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Left: Video input + Target restoration preset */}
          <form onSubmit={handleStartUpscale} className="space-y-5 lg:col-span-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                void handleFileSelect(e.dataTransfer.files?.[0]);
              }}
              className={`flex min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed p-6 text-center transition-colors ${
                isDragging
                  ? 'border-amber-400 bg-amber-500/5'
                  : 'border-zinc-700 bg-[#111114] hover:border-zinc-600'
              }`}
            >
              <input
                ref={fileInputRef}
                id="ai-upscale-file-input"
                type="file"
                accept="video/*,.mp4,.mov,.mkv,.webm,.avi,.mxf"
                onChange={(e) => void handleFileSelect(e.target.files?.[0])}
                className="sr-only"
              />

              {selectedFile || useSampleClip ? (
                <div className="w-full space-y-3">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900">
                    <FileVideo className="h-5 w-5 text-amber-400" />
                  </div>
                  <div className="space-y-1">
                    <div className="truncate text-sm font-semibold text-zinc-100">
                      {useSampleClip ? 'Studio_Sample_Footage.mp4' : selectedFile?.name}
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
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isRunning}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Change Video
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900">
                    <UploadCloud className="h-5 w-5 text-amber-400" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-zinc-100">
                      Drop your video or choose from device
                    </div>
                    <div className="text-xs text-zinc-400">
                      AI inspects frames and boosts real detail &amp; resolution
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-100 hover:border-amber-500/50 hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      Select Video
                    </button>
                    <button
                      type="button"
                      onClick={handleLoadSample}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:border-zinc-700 hover:text-zinc-100 transition-colors cursor-pointer"
                    >
                      {t.aiUpscaleSampleBtn}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-3">
              <div className="text-xs font-semibold text-zinc-200">
                {t.aiUpscaleModeTitle}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {TARGET_OPTIONS.map((opt) => {
                  const selected = target === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTarget(opt.id)}
                      disabled={isRunning}
                      className={`rounded-xl border p-3 text-start transition-colors cursor-pointer ${
                        selected
                          ? 'border-amber-500 bg-amber-500/10 text-zinc-100'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <div className="text-xs font-semibold text-zinc-100">
                        {opt.title}
                      </div>
                      <div className="mt-1 text-[11px] leading-snug text-zinc-400">
                        {opt.detail}
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="pt-2 border-t border-zinc-800/80 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="ai-upscale-form-sharpen"
                    className="font-semibold text-zinc-200"
                  >
                    {t.aiSharpenIntensityLabel}
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-amber-300">
                    {sharpenPercent}%
                  </span>
                </div>
                <input
                  id="ai-upscale-form-sharpen"
                  type="range"
                  min={0}
                  max={100}
                  disabled={isRunning}
                  value={sharpenPercent}
                  onChange={(e) =>
                    setSharpenPercent(clampAiSharpenPercent(Number(e.target.value)))
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
              </div>

              <div className="pt-2 border-t border-zinc-800/80 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="ai-upscale-reduce-noise"
                    className="font-semibold text-zinc-200"
                  >
                    {t.aiReduceNoiseLabel}
                  </label>
                  <span
                    data-testid="ai-upscale-reduce-noise-value"
                    className="font-mono font-semibold tabular-nums text-amber-300"
                  >
                    {reduceNoisePercent}%
                  </span>
                </div>
                <input
                  id="ai-upscale-reduce-noise"
                  data-testid="ai-upscale-reduce-noise"
                  type="range"
                  min={0}
                  max={100}
                  disabled={isRunning}
                  value={reduceNoisePercent}
                  onChange={(e) =>
                    setReduceNoisePercent(clampAiReduceNoisePercent(Number(e.target.value), 28))
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
                <p className="text-[11px] leading-snug text-zinc-400">
                  {t.aiReduceNoiseHint}
                </p>
              </div>

              <div className="pt-2 border-t border-zinc-800/80 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="ai-upscale-add-noise"
                    className="font-semibold text-zinc-200"
                  >
                    {t.aiAddNoiseLabel}
                  </label>
                  <span
                    data-testid="ai-upscale-add-noise-value"
                    className="font-mono font-semibold tabular-nums text-amber-300"
                  >
                    {addNoisePercent}%
                  </span>
                </div>
                <input
                  id="ai-upscale-add-noise"
                  data-testid="ai-upscale-add-noise"
                  type="range"
                  min={0}
                  max={100}
                  disabled={isRunning}
                  value={addNoisePercent}
                  onChange={(e) =>
                    setAddNoisePercent(clampAiNoisePercent(Number(e.target.value), 0))
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500 disabled:opacity-50"
                />
                <p className="text-[11px] leading-snug text-zinc-400">
                  {t.aiAddNoiseHint}
                </p>
              </div>
            </div>

            {/* Independent HDR & Dynamic Range Card (OFF by default) */}
            <div
              data-testid="ai-upscale-hdr-card"
              className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-3"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                  <SunMedium className="h-4 w-4 text-amber-400 shrink-0" />
                  <span>{t.hdrSectionTitle}</span>
                </div>
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  {t.hdrSectionDesc}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['off', 'auto', 'manual'] as HdrMode[]).map((mode) => {
                  const active = (hdrEnabled ? hdrMode : 'off') === mode;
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
                      data-testid={`ai-upscale-hdr-mode-${mode}`}
                      disabled={isRunning}
                      onClick={() => {
                        setHdrEnabled(mode !== 'off');
                        setHdrMode(mode);
                        setHdrStrength((prev) =>
                          mode === 'off' ? 0 : prev > 0 ? prev : 55,
                        );
                      }}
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

              {!hdrEnabled || hdrMode === 'off' ? (
                <div
                  data-testid="ai-upscale-hdr-off-hint"
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-[11px] font-medium text-zinc-400"
                >
                  {t.hdrDefaultOffHint}
                </div>
              ) : (
                <div className="space-y-1.5 border-t border-zinc-800/80 pt-3">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="ai-upscale-hdr-strength" className="text-zinc-300">
                      {t.hdrStrengthLabel}
                    </label>
                    <span
                      data-testid="ai-upscale-hdr-strength-value"
                      className="font-mono font-semibold tabular-nums text-amber-300"
                    >
                      {hdrStrength}%
                    </span>
                  </div>
                  <input
                    id="ai-upscale-hdr-strength"
                    data-testid="ai-upscale-hdr-strength"
                    type="range"
                    min={10}
                    max={100}
                    disabled={isRunning}
                    value={hdrStrength}
                    onChange={(e) =>
                      setHdrStrength(
                        sanitizeHdrControl({
                          hdrEnabled: true,
                          hdrMode: 'manual',
                          hdrStrength: Number(e.target.value),
                        }).hdrStrength,
                      )
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                  />
                </div>
              )}
            </div>

            {/* Independent Color Control Card (OFF by default -> 100% original colors) */}
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-3">
              <div
                data-testid="ai-upscale-manual-color-card"
                className="space-y-2.5"
              >
                <label
                  htmlFor="ai-upscale-manual-color-toggle"
                  className="flex items-start justify-between gap-3 cursor-pointer"
                >
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-zinc-100">
                      {t.colorControlTitle}
                    </div>
                    <p className="text-[11px] leading-snug text-zinc-400">
                      {t.colorControlDesc}
                    </p>
                  </div>
                  <input
                    id="ai-upscale-manual-color-toggle"
                    data-testid="ai-upscale-manual-color-toggle"
                    type="checkbox"
                    disabled={isRunning}
                    checked={colorAdjustmentEnabled}
                    onChange={(e) => setColorAdjustmentEnabled(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-amber-500 cursor-pointer"
                  />
                </label>

                {!colorAdjustmentEnabled ? (
                  <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-1.5 text-[11px] font-medium text-emerald-300">
                    {t.colorLockedNeutralHint}
                  </div>
                ) : (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor="ai-color-saturation" className="text-zinc-300">
                            {t.colorSaturationLabel}
                          </label>
                          <span className="font-mono font-semibold tabular-nums text-amber-300">
                            {colorSaturation}%
                          </span>
                        </div>
                        <input
                          id="ai-color-saturation"
                          type="range"
                          min={0}
                          max={200}
                          disabled={isRunning}
                          value={colorSaturation}
                          onChange={(e) => setColorSaturation(Number(e.target.value))}
                          className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor="ai-color-contrast" className="text-zinc-300">
                            {t.colorContrastLabel}
                          </label>
                          <span className="font-mono font-semibold tabular-nums text-amber-300">
                            {colorContrast}%
                          </span>
                        </div>
                        <input
                          id="ai-color-contrast"
                          type="range"
                          min={50}
                          max={150}
                          disabled={isRunning}
                          value={colorContrast}
                          onChange={(e) => setColorContrast(Number(e.target.value))}
                          className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor="ai-color-brightness" className="text-zinc-300">
                            {t.colorBrightnessLabel}
                          </label>
                          <span className="font-mono font-semibold tabular-nums text-amber-300">
                            {colorBrightness > 0 ? `+${colorBrightness}` : colorBrightness}
                          </span>
                        </div>
                        <input
                          id="ai-color-brightness"
                          type="range"
                          min={-30}
                          max={30}
                          disabled={isRunning}
                          value={colorBrightness}
                          onChange={(e) => setColorBrightness(Number(e.target.value))}
                          className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor="ai-color-gamma" className="text-zinc-300">
                            {t.colorGammaLabel}
                          </label>
                          <span className="font-mono font-semibold tabular-nums text-amber-300">
                            {colorGamma}%
                          </span>
                        </div>
                        <input
                          id="ai-color-gamma"
                          type="range"
                          min={70}
                          max={130}
                          disabled={isRunning}
                          value={colorGamma}
                          onChange={(e) => setColorGamma(Number(e.target.value))}
                          className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => {
                          setColorSaturation(100);
                          setColorContrast(100);
                          setColorBrightness(0);
                          setColorGamma(100);
                        }}
                        className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
                      >
                        {t.colorResetBtn}
                      </button>
                    </div>
                  </div>
                )}
              </div>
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
              disabled={isRunning || (!selectedFile && !useSampleClip)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3.5 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500 cursor-pointer"
            >
              <Sparkles className="h-4 w-4" />
              <span>
                {isSubmitting
                  ? `${uploadPct}% · ${t.uploadRemainingLabel}: ${formatRemainingDuration(uploadEtaSec)}`
                  : isRunning
                    ? `AI Enhancing (${activeJob?.progressPct ?? 10}%) · ${t.processRemainingLabel}: ${formatRemainingDuration(displayRemainingSec)}`
                    : t.aiUpscaleStartBtn}
              </span>
            </button>

            {isSubmitting && selectedFile ? (
              <div
                data-testid="ai-upscale-upload-progress"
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
                      data-testid="ai-upscale-cancel-upload-btn"
                      onClick={() => void handleCancelActiveProcess()}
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

          {/* Right: Live AI Inspection + Real-Time Interactive Before/After Slider */}
          <div className="space-y-5 lg:col-span-7 lg:sticky lg:top-24 lg:self-start">
            {!activeJob && livePreviewSrc ? (
              <AiUpscalePreviewSlider
                t={t}
                beforeSrc={livePreviewSrc}
                afterSrc={livePreviewSrc}
                sharpenPercent={sharpenPercent}
                onChangeSharpenPercent={(pct) => setSharpenPercent(clampAiSharpenPercent(pct))}
                manualColor={{
                  colorAdjustmentEnabled,
                  colorSaturation,
                  colorContrast,
                  colorBrightness,
                  colorGamma,
                }}
                hdr={{
                  hdrEnabled,
                  hdrMode,
                  hdrStrength,
                }}
                isLivePreviewMode={true}
                beforeLabel={t.aiBeforeOriginalTag}
                afterLabel={t.aiAfterSharpenTag}
              />
            ) : !activeJob && isLargeLocalFile && !allowLargeLocalPreview ? (
              <div
                data-testid="ai-upscale-large-preview-guard"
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
              <div className="flex min-h-[380px] lg:h-full flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-[#111114] p-8 text-center space-y-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950">
                  <Cpu className="h-6 w-6 text-amber-400" />
                </div>
                <div className="max-w-md space-y-1.5">
                  <h3 className="font-display text-lg font-bold text-zinc-100">
                    True AI Frame Inspection &amp; Super-Resolution
                  </h3>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    Neural AI examines compression blocks, blur, and soft edges in
                    your video, then runs multi-stage Lanczos upscaling, clean per-frame
                    denoising, and contrast-adaptive sharpening while keeping
                    natural colors intact.
                  </p>
                </div>
              </div>
            ) : activeJob.status !== 'completed' ? (
              <div
                data-testid="ai-upscale-progress"
                className="rounded-2xl border border-zinc-800 bg-[#111114] p-8 space-y-6"
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Cpu className="h-5 w-5 text-amber-400" />
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">
                        {activeJob.status === 'failed'
                          ? 'AI Processing Stopped'
                          : 'AI Quality Restoration Running'}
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
                    data-testid="ai-upscale-eta-banner"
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
                    data-testid="ai-upscale-cloud-banner"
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
                        data-testid="ai-upscale-cancel-job-btn"
                        onClick={() => void handleCancelActiveProcess()}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                      {onOpenCloudQueue ? (
                        <button
                          type="button"
                          data-testid="ai-upscale-open-cloud-queue-btn"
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
                    <span>{activeJob.error || errorMsg || 'AI processing encountered an issue.'}</span>
                    <button
                      type="button"
                      data-testid="ai-upscale-retry-btn"
                      onClick={() => void executeUpscale()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>{t.retryEnhanceBtn}</span>
                    </button>
                  </div>
                ) : null}

                <div className="grid grid-cols-2 gap-4 border-t border-zinc-800 pt-4 text-xs text-zinc-400 sm:grid-cols-3">
                  <div>
                    <div className="text-zinc-500">Source Resolution</div>
                    <div className="mt-0.5 font-mono tabular-nums text-zinc-200">
                      {activeJob.inputVideo.width && activeJob.inputVideo.height
                        ? `${activeJob.inputVideo.width}×${activeJob.inputVideo.height}`
                        : activeJob.inputVideo.qualityLabel}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">Source Size</div>
                    <div className="mt-0.5 font-mono tabular-nums text-zinc-200">
                      {formatBytes(activeJob.inputVideo.sizeBytes)}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-500">{t.remainingTimeLabel}</div>
                    <div className="mt-0.5 font-mono tabular-nums text-amber-300">
                      {formatRemainingDuration(displayRemainingSec)}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div
                data-testid="ai-upscale-result"
                className="space-y-5 rounded-2xl border border-zinc-800 bg-[#111114] p-6"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>AI Detail &amp; Resolution Restoration Complete</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                      <span className="font-mono tabular-nums">
                        Before:{' '}
                        {activeJob.inputVideo.width && activeJob.inputVideo.height
                          ? `${activeJob.inputVideo.width}×${activeJob.inputVideo.height}`
                          : activeJob.inputVideo.qualityLabel}
                      </span>
                      <span aria-hidden="true">→</span>
                      <span className="font-mono font-semibold tabular-nums text-amber-300">
                        After:{' '}
                        {activeJob.outputVideo?.width && activeJob.outputVideo?.height
                          ? `${activeJob.outputVideo.width}×${activeJob.outputVideo.height}`
                          : activeJob.outputVideo?.qualityLabel}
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
                      data-testid="ai-upscale-download-btn"
                      onClick={() => void handleDownloadOutput()}
                      disabled={isDownloading}
                      className="flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-75"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {isDownloading
                          ? `${downloadPct}% · ${t.downloadRemainingLabel}: ${formatRemainingDuration(downloadEtaSec)}`
                          : 'Download Enhanced MP4'}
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
                        'ai-enhanced.mp4',
                      )}
                      className="text-[11px] text-zinc-400 underline hover:text-zinc-200"
                    >
                      {t.directBackupDownloadLabel}
                    </a>
                  </div>
                </div>

                {isDownloading ? (
                  <div
                    data-testid="ai-upscale-download-progress"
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

                {/* Interactive Before / After Comparison Slider */}
                <AiUpscalePreviewSlider
                  t={t}
                  beforeSrc={isLargeLocalFile ? inputPreviewStreamUrl : livePreviewSrc || inputPreviewStreamUrl}
                  afterSrc={outputStreamUrl}
                  sharpenPercent={sharpenPercent}
                  isLivePreviewMode={false}
                  beforeLabel={t.aiBeforeOriginalTag}
                  afterLabel={t.aiAfterRestoredTag}
                />

                {/* Neural Inspection Report */}
                {activeJob.upscaleAnalysis ? (
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 space-y-3 text-xs">
                    <div className="font-semibold text-zinc-100">
                      AI Video Diagnostic Report
                    </div>
                    <p className="leading-relaxed text-zinc-400">
                      {activeJob.upscaleAnalysis.sceneSummary}
                    </p>
                    <div className="text-zinc-300">
                      <span className="text-zinc-500">Detected defects: </span>
                      {(activeJob.upscaleAnalysis.detectedIssues ?? []).join(' · ')}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-amber-300">
                      <span>
                        Denoise: {activeJob.upscaleAnalysis.recommendedDenoise.toFixed(1)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        CAS Sharpen:{' '}
                        {Math.round(activeJob.upscaleAnalysis.recommendedSharpen * 100)}%
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans text-emerald-300">
                        {activeJob.upscaleAnalysis.preserveNaturalColorsNote}
                      </span>
                      {typeof activeJob.faceRecoveryMultiplier === 'number' ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-300 tabular-nums">
                            {t.faceRecoveryMultiplierLabel}: {activeJob.faceRecoveryMultiplier}×
                          </span>
                        </>
                      ) : null}
                      {activeJob.distantSubjectsEnabled ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-200 tabular-nums">
                            {t.distantSubjectsLabel}: {activeJob.distantSubjectsStrength ?? 75}%
                          </span>
                        </>
                      ) : null}
                      <span>·</span>
                      <span className="text-amber-200 tabular-nums">
                        HDR: {activeJob.hdrEnabled && activeJob.hdrMode && activeJob.hdrMode !== 'off' ? `${activeJob.hdrMode.toUpperCase()} (${activeJob.hdrStrength ?? 0}%)` : 'Off'}
                      </span>
                    </div>
                  </div>
                ) : null}

                {/* Publish to Reels & 1-Click Share Quality/Settings */}
                <div
                  data-testid="ai-upscale-publish-reels-bar"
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
                      data-testid="ai-upscale-publish-reel-btn"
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
                      data-testid="ai-upscale-copy-settings-btn"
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
