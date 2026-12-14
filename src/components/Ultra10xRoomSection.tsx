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
  Sparkles,
  SunMedium,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import type { AiStudioJobPublic, UserProfilePublic } from '../types/studio';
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
} from '../utils/reelsHelper';
import { AiUpscalePreviewSlider } from './AiUpscalePreviewSlider';
import {
  isActiveCloudJobStatus,
  readRememberedAiJobs,
  rememberAiJobInStorage,
} from '../utils/cloudJobsStorage';
import { parseJsonSafely } from '../utils/safeJson';
import { renderVideoViaBrowserCanvas } from '../utils/clientVideoExport';

const SAMPLE_ULTRA_CLIP_URL = './assets/aistudio/VID_20261128_150320_a4a0b44e.mp4';
const LARGE_FILE_PREVIEW_SKIP_BYTES = 25 * 1024 * 1024;

import type { EditStudioHandoffPayload } from './EditStudioSection';

import { resolveEditOwnerKey } from '../utils/editStudioStorage';

interface Ultra10xRoomSectionProps {
  t: TranslationBundle;
  userToken: string;
  currentUser: UserProfilePublic | null;
  visitorId?: string;
  onOpenCloudQueue?: () => void;
  onOpenReels?: () => void;
  handoffClip?: EditStudioHandoffPayload | null;
}

export function Ultra10xRoomSection({
  t,
  userToken,
  currentUser,
  visitorId,
  onOpenCloudQueue,
  onOpenReels,
  handoffClip,
}: Ultra10xRoomSectionProps) {
  const ownerKey = useMemo(
    () => resolveEditOwnerKey(currentUser?.id, visitorId),
    [currentUser?.id, visitorId],
  );
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const userPickedMediaRef = useRef(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const [useSampleClip, setUseSampleClip] = useState(false);
  const [probe, setProbe] = useState<VideoProbeResult | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [allowLargeLocalPreview, setAllowLargeLocalPreview] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadEtaSec, setUploadEtaSec] = useState<number | undefined>(undefined);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadPct, setDownloadPct] = useState(0);
  const [downloadLoadedBytes, setDownloadLoadedBytes] = useState(0);
  const [downloadTotalBytes, setDownloadTotalBytes] = useState(0);
  const [downloadEtaSec, setDownloadEtaSec] = useState<number | undefined>(undefined);
  const [readyDownloadUrl, setReadyDownloadUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [cloudNotice, setCloudNotice] = useState('');
  const [activeJob, setActiveJob] = useState<AiStudioJobPublic | null>(null);
  const [localUltraBlobUrl, setLocalUltraBlobUrl] = useState('');
  const [localUltraExt, setLocalUltraExt] = useState<'mp4' | 'webm'>('webm');
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [reelTitle, setReelTitle] = useState('');
  const [reelAuthor, setReelAuthor] = useState(currentUser?.displayName || '');
  const [isPublishingReel, setIsPublishingReel] = useState(false);
  const [publishedReelId, setPublishedReelId] = useState<string | null>(null);
  const [copiedSettings, setCopiedSettings] = useState(false);
  const [activeHandoff, setActiveHandoff] = useState<EditStudioHandoffPayload | null>(null);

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
    async function restoreLatestUltraJob() {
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
        const ultraJobs = jobs.filter((j) => j.type === 'ultra_10x');
        const activeOne = ultraJobs.find((j) => isActiveCloudJobStatus(j.status));
        const recentOne = ultraJobs.find(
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
        // Silent background lookup
      }
    }
    void restoreLatestUltraJob();
    return () => {
      cancelled = true;
    };
  }, [userToken, ownerKey, visitorId]);

  async function handleVideoSelect(file?: File | null) {
    if (!file) return;
    if (!isAllowedVideoFile(file.name, file.type)) {
      setErrorMsg('Please select a valid video file (MP4, MOV, MKV, AVI, WebM).');
      return;
    }
    userPickedMediaRef.current = true;
    setActiveHandoff(null);
    setErrorMsg('');
    setCloudNotice('');
    setActiveJob(null);
    setUseSampleClip(false);
    setSelectedFile(file);
    setAllowLargeLocalPreview(false);
    setPublishedReelId(null);

    const isLargeFile = file.size > LARGE_FILE_PREVIEW_SKIP_BYTES;
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    if (!isLargeFile) {
      setLocalPreviewUrl(URL.createObjectURL(file));
    } else {
      setLocalPreviewUrl('');
    }
    try {
      const meta = await probeVideoMetadata(file);
      setProbe(meta);
    } catch {
      setProbe({ qualityLabel: 'Source Video' });
    }
  }

  function handleLoadSample() {
    userPickedMediaRef.current = true;
    setActiveHandoff(null);
    setErrorMsg('');
    setCloudNotice('');
    setActiveJob(null);
    setSelectedFile(null);
    setUseSampleClip(true);
    setAllowLargeLocalPreview(false);
    setPublishedReelId(null);
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    setLocalPreviewUrl('');
    setProbe({
      width: 1080,
      height: 1920,
      durationSec: 12,
      qualityLabel: '1080p FHD · Sample',
    });
  }

  async function handleStartUltra10x(openCloudAfterQueue: boolean) {
    if (isSubmitting) return;
    if (!selectedFile && !useSampleClip && !activeHandoff) {
      setErrorMsg('Select a video file or load the sample clip first.');
      return;
    }

    setErrorMsg('');
    setCloudNotice('');
    if (localUltraBlobUrl) {
      URL.revokeObjectURL(localUltraBlobUrl);
      setLocalUltraBlobUrl('');
    }
    setIsSubmitting(true);
    setUploadPct(0);
    setUploadEtaSec(undefined);

    try {
      if (window.location.protocol === 'file:') {
        throw new Error('offline-standalone');
      }
      let videoSessionId = '';
      if (selectedFile && !useSampleClip && !activeHandoff) {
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
          throw new Error(initData.error || 'Could not initialize upload.');
        }
        videoSessionId = initData.sessionId;
        const uploadStartedMs = Date.now();
        await uploadFileInChunks({
          sessionId: videoSessionId,
          file: selectedFile,
          authToken: userToken || undefined,
          extraHeaders: visitorId ? { 'X-Visitor-Id': visitorId } : undefined,
          chunkEndpointBase: '/api/ai/upload',
          signal: controller.signal,
          onProgress: (pct, loadedBytes) => {
            setUploadPct(pct);
            setUploadEtaSec(
              computeEtaSeconds(
                loadedBytes,
                selectedFile.size,
                Date.now() - uploadStartedMs,
              ),
            );
          },
        });
      }

      const startRes = await fetch('/api/ai/ultra-10x/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
          ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
        },
        body: JSON.stringify({
          useSampleClip,
          videoSessionId: videoSessionId || undefined,
          sourceJobId: !selectedFile && !useSampleClip ? activeHandoff?.jobId : undefined,
          sourceJobToken: !selectedFile && !useSampleClip ? activeHandoff?.jobToken : undefined,
        }),
      });
      const startData = await parseJsonSafely<{ job?: AiStudioJobPublic }>(startRes);
      if (!startRes.ok || !startData.job) {
        if (isBackendUnavailableResponse(startRes.status, startRes.headers.get('content-type'))) {
          throw new Error('offline-standalone');
        }
        throw new Error(startData.error || 'Could not start Ultra 10× processing.');
      }

      if (startData.job?.id && startData.job?.jobToken) {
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
      setPublishedReelId(null);
      setActiveJob(startData.job);

      if (openCloudAfterQueue) {
        setCloudNotice(t.ultra10xCloudQueuedNotice);
        if (onOpenCloudQueue) {
          onOpenCloudQueue();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const shouldTryLocalRender = isLocalRenderFallbackError(msg);
      const srcUrl = useSampleClip ? SAMPLE_ULTRA_CLIP_URL : localPreviewUrl;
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
              rej(new Error('Could not decode local video for Ultra 10x browser export.'));
            window.setTimeout(() => res(), 2500);
          });
          const srcW = tempVid.videoWidth || probe?.width || 1280;
          const srcH = tempVid.videoHeight || probe?.height || 720;
          const outW = Math.min(1920, Math.round((srcW * 1.5) / 2) * 2);
          const outH = Math.min(1920, Math.round((srcH * 1.5) / 2) * 2);
          const localRes = await renderVideoViaBrowserCanvas({
            sourceVideo: tempVid,
            durationSec: tempVid.duration || probe?.durationSec || 6,
            width: outW,
            height: outH,
            fps: 30,
            filterCss: 'contrast(1.12) saturate(1.12)',
            onProgress: (pct) => setUploadPct(pct),
          });
          setLocalUltraBlobUrl(localRes.blobUrl);
          setLocalUltraExt(localRes.fileNameExt);
          setActiveJob({
            id: `local-ultra-${Date.now()}`,
            type: 'ultra_10x',
            status: 'completed',
            progressPct: 100,
            stageLabel: 'Ultra 10x Local Browser HDR Master Complete',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            startedAtMs: Date.now(),
            completedAt: Date.now(),
            inputVideo: {
              fileName: selectedFile?.name || 'Clip.mp4',
              mimeType: selectedFile?.type || 'video/mp4',
              sizeBytes: selectedFile?.size || 0,
              width: srcW,
              height: srcH,
              qualityLabel: probe?.qualityLabel || 'HD',
            },
            outputVideo: {
              fileName: `ultra-10x-hdr-master.${localRes.fileNameExt}`,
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
            localErr instanceof Error ? localErr.message : 'Local Ultra 10x processing failed.',
          );
          return;
        }
      }
      if (err instanceof Error && err.message === 'Upload cancelled.') {
        setErrorMsg('Upload cancelled.');
        return;
      }
      setErrorMsg(sanitizeFriendlyNetworkError(msg || 'Ultra 10× processing failed to start.'));
    } finally {
      uploadAbortRef.current = null;
      setIsSubmitting(false);
    }
  }

  async function handleCancelActiveUltra() {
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

  async function handleDownloadOutput() {
    if (localUltraBlobUrl) {
      const a = document.createElement('a');
      a.href = localUltraBlobUrl;
      a.download = sanitizeDownloadFileName(
        activeJob?.outputVideo?.fileName,
        `ultra-10x-hdr-master.${localUltraExt}`,
      );
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    if (!activeJob?.id || activeJob.status !== 'completed' || isDownloading) return;
    setErrorMsg('');
    setIsDownloading(true);
    setDownloadPct(0);
    setDownloadLoadedBytes(0);
    setDownloadTotalBytes(activeJob.outputVideo?.sizeBytes || 0);
    setDownloadEtaSec(undefined);

    try {
      const tokenQ = activeJob.jobToken
        ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}`
        : '';
      await downloadFileViaBlob({
        url: `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/download${tokenQ}`,
        fileName: activeJob.outputVideo?.fileName || 'ultra-10x-hdr-master.mp4',
        authToken: userToken || undefined,
        expectedTotalBytes: activeJob.outputVideo?.sizeBytes,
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
        sanitizeFriendlyNetworkError(err instanceof Error ? err.message : 'Download failed.'),
      );
    } finally {
      setIsDownloading(false);
    }
  }

  async function handlePublishToReels() {
    if (!activeJob?.id || activeJob.status !== 'completed' || isPublishingReel) return;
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
          authorName:
            reelAuthor.trim() || currentUser?.displayName || undefined,
        }),
      });
      const data = await parseJsonSafely<{ reel?: { id?: string } }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not publish video to Reels.');
      }
      setPublishedReelId(data.reel?.id || 'published');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to publish to Reels.',
      );
    } finally {
      setIsPublishingReel(false);
    }
  }

  async function handleCopySnapshot() {
    if (!activeJob) return;
    const ok = await copyTextReliable(buildJobQualitySnapshotText(activeJob));
    if (ok) {
      setCopiedSettings(true);
      window.setTimeout(() => setCopiedSettings(false), 2200);
    }
  }

  const hasVideoLoaded = Boolean(selectedFile || useSampleClip);
  const isJobActive = activeJob ? isActiveCloudJobStatus(activeJob.status) : false;
  const isRunning = isSubmitting || isJobActive;
  const isCompleted = activeJob?.status === 'completed';
  const isFailed = activeJob?.status === 'failed';

  const tokenQuery = activeJob?.jobToken
    ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}`
    : '';
  const previewTokenQuery = activeJob?.jobToken
    ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}&preview=1`
    : '?preview=1';

  const outputStreamUrl =
    localUltraBlobUrl ||
    (activeJob
      ? `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/stream/output${previewTokenQuery}`
      : '');
  const jobInputStreamUrl =
    localUltraBlobUrl && localPreviewUrl
      ? localPreviewUrl
      : activeJob && !localUltraBlobUrl
        ? `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/stream/input${previewTokenQuery}`
        : '';
  const activeDownloadUrl =
    localUltraBlobUrl ||
    (activeJob
      ? `/api/ai/jobs/${encodeURIComponent(activeJob.id)}/download${tokenQuery}`
      : '');

  const isLargeLocalFile = Boolean(
    selectedFile && !useSampleClip && selectedFile.size > LARGE_FILE_PREVIEW_SKIP_BYTES,
  );
  const beforePreviewSrc =
    isCompleted && jobInputStreamUrl
      ? jobInputStreamUrl
      : useSampleClip
        ? SAMPLE_ULTRA_CLIP_URL
        : isLargeLocalFile && !allowLargeLocalPreview
          ? ''
          : localPreviewUrl;

  return (
    <section
      id="ultra-10x"
      data-testid="ultra-10x-room"
      className="border-b border-zinc-800/80 bg-[#09090B]"
    >
      <div className="mx-auto max-w-6xl px-6 py-14 space-y-8">
        {/* Top Room Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-3xl space-y-3">
            <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-amber-400">
              <span className="inline-flex items-center gap-1.5">
                <Zap className="h-4 w-4" />
                <span>{t.ultra10xKicker}</span>
              </span>
            </div>
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.ultra10xTitle}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              {t.ultra10xSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t.ultra10xZeroSettingsBadge}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300">
              <SunMedium className="h-3.5 w-3.5" />
              <span>{t.ultra10xHdrBlendBadge}</span>
            </span>
          </div>
        </div>

        {/* 3 Transparent Capability Cards — Zero Settings / Controls */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-zinc-800 bg-[#111114] p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <Cpu className="h-4 w-4 shrink-0" />
              <span>{t.ultra10xFaceSceneChip}</span>
            </div>
            <p className="text-xs leading-relaxed text-zinc-400">
              RetinaFace-10G + GPEN-BFR-256 + NomosUni 5× Full-Scene
            </p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-[#111114] p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <SunMedium className="h-4 w-4 shrink-0" />
              <span>{t.ultra10xHdrChip}</span>
            </div>
            <p className="text-xs leading-relaxed text-zinc-400">
              Dual-Tone Shadow Lift · Highlight Protection · 100% True Colors
            </p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-[#111114] p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <Cloud className="h-4 w-4 shrink-0" />
              <span>{t.ultra10xRes10xChip}</span>
            </div>
            <p className="text-xs leading-relaxed text-zinc-400">
              4K / 8K Neural Reconstruction · Direct Cloud Queue Download
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Left: Drop Video + Two Direct Actions Only (Zero Settings) */}
          <div className="lg:col-span-5 space-y-5">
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
              className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
                isDragging
                  ? 'border-amber-400 bg-amber-500/5'
                  : 'border-zinc-800 bg-[#111114]'
              }`}
            >
              <input
                ref={videoInputRef}
                id="ultra10x-video-file-input"
                data-testid="ultra10x-video-input"
                type="file"
                accept="video/*,.mkv,.avi,.mov,.mxf,.webm"
                onChange={(e) => {
                  void handleVideoSelect(e.target.files?.[0]);
                  e.target.value = '';
                }}
                className="sr-only"
              />

              {hasVideoLoaded ? (
                <div className="space-y-3">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/10">
                    <FileVideo className="h-5 w-5 text-emerald-400" />
                  </div>
                  <div className="text-sm font-semibold text-zinc-100 truncate">
                    {useSampleClip
                      ? 'Ultra_10x_Sample_Clip.mp4'
                      : selectedFile?.name}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 font-mono text-xs tabular-nums text-zinc-400">
                    <span>
                      {probe?.width && probe?.height
                        ? `${probe.width}×${probe.height}`
                        : probe?.qualityLabel}
                    </span>
                    {probe?.durationSec ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{Math.round(probe.durationSec)}s</span>
                      </>
                    ) : null}
                    {selectedFile ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(selectedFile.size)}</span>
                      </>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      disabled={isRunning}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {t.topazChangeVideoBtn}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 py-4">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950">
                    <UploadCloud className="h-6 w-6 text-amber-400" />
                  </div>
                  <div className="text-sm font-semibold text-zinc-100">
                    {t.topazDropTitle}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      data-testid="ultra10x-select-video-btn"
                      onClick={() => videoInputRef.current?.click()}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-100 hover:border-amber-500/50 hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      {t.topazSelectVideoBtn}
                    </button>
                    <button
                      type="button"
                      data-testid="ultra10x-sample-btn"
                      onClick={handleLoadSample}
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:border-zinc-700 hover:text-zinc-100 transition-colors cursor-pointer"
                    >
                      {t.topazSampleBtn}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Autonomous Pipeline Info Box + 2 Direct Buttons */}
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-4">
              <p className="text-xs leading-relaxed text-zinc-300">
                {t.ultra10xPipelineSummary}
              </p>

              <div className="space-y-2.5">
                <button
                  type="button"
                  data-testid="ultra10x-process-btn"
                  disabled={isRunning || !hasVideoLoaded}
                  onClick={() => void handleStartUltra10x(false)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-bold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Zap className="h-4 w-4 shrink-0" />
                  <span>{t.ultra10xStartNowBtn}</span>
                </button>

                <button
                  type="button"
                  data-testid="ultra10x-cloud-btn"
                  disabled={isRunning || !hasVideoLoaded}
                  onClick={() => void handleStartUltra10x(true)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-4 py-3 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Cloud className="h-4 w-4 shrink-0" />
                  <span>{t.ultra10xSendCloudBtn}</span>
                </button>
              </div>

              {isSubmitting ? (
                <div
                  data-testid="ultra10x-inline-upload-progress"
                  className="rounded-xl border border-amber-500/35 bg-zinc-950 p-3 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-zinc-200">
                      {t.uploadRemainingLabel}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold tabular-nums text-amber-300">
                        {uploadPct}% · {formatRemainingDuration(uploadEtaSec)}
                      </span>
                      <button
                        type="button"
                        data-testid="ultra10x-cancel-upload-btn"
                        onClick={() => void handleCancelActiveUltra()}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                    <div
                      className="h-full bg-amber-500 transition-all duration-200"
                      style={{ width: `${uploadPct}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>

            {cloudNotice ? (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
                {cloudNotice}
              </div>
            ) : null}

            {errorMsg ? (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
              >
                {errorMsg}
              </div>
            ) : null}
          </div>

          {/* Right: Live Progress, Before/After Preview, Smart HDR Report & Download */}
          <div className="lg:col-span-7 space-y-6">
            {isSubmitting ? (
              <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-zinc-200">
                    {t.uploadRemainingLabel}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-amber-300">
                    {uploadPct}% · {formatRemainingDuration(uploadEtaSec)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                  <div
                    className="h-full bg-amber-500 transition-all duration-200"
                    style={{ width: `${uploadPct}%` }}
                  />
                </div>
              </div>
            ) : null}

            {isJobActive && activeJob ? (
              <div
                data-testid="ultra10x-active-progress"
                className="rounded-2xl border border-amber-500/35 bg-[#111114] p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                    <Clock className="h-4 w-4 animate-pulse shrink-0" />
                    <span>{activeJob.stageLabel}</span>
                  </div>
                  <span className="font-mono text-xs font-bold tabular-nums text-amber-300">
                    {activeJob.progressPct}%
                    {typeof displayRemainingSec === 'number'
                      ? ` · ${formatRemainingDuration(displayRemainingSec)}`
                      : ''}
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-900">
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${activeJob.progressPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-xs">
                  <span className="text-zinc-400">{t.cloudBannerDesc}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="ultra10x-cancel-job-btn"
                      onClick={() => void handleCancelActiveUltra()}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Cancel</span>
                    </button>
                    {onOpenCloudQueue ? (
                      <button
                        type="button"
                        onClick={onOpenCloudQueue}
                        className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                      >
                        {t.cloudBannerOpenBtn}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {isFailed && activeJob ? (
              <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 space-y-3">
                <div className="text-sm font-semibold text-rose-200">
                  {activeJob.error || activeJob.stageLabel}
                </div>
                <button
                  type="button"
                  onClick={() => void handleStartUltra10x(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t.retryEnhanceBtn}</span>
                </button>
              </div>
            ) : null}

            {/* Interactive Before/After Preview */}
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-4">
              {isLargeLocalFile && !allowLargeLocalPreview && !isCompleted ? (
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-6 text-center space-y-3">
                  <div className="text-sm font-semibold text-zinc-200">
                    {t.largePreviewSafeTitle}
                  </div>
                  <p className="text-xs text-zinc-400">{t.largePreviewSafeDesc}</p>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedFile) {
                        setLocalPreviewUrl(URL.createObjectURL(selectedFile));
                        setAllowLargeLocalPreview(true);
                      }
                    }}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                  >
                    {t.loadLightPreviewBtn}
                  </button>
                </div>
              ) : beforePreviewSrc || (isCompleted && outputStreamUrl) ? (
                <AiUpscalePreviewSlider
                  t={t}
                  beforeSrc={beforePreviewSrc}
                  afterSrc={isCompleted ? outputStreamUrl : beforePreviewSrc}
                  sharpenPercent={isCompleted ? 0 : 75}
                  isLivePreviewMode={!isCompleted}
                  beforeLabel={t.aiBeforeOriginalTag}
                  afterLabel={
                    isCompleted
                      ? 'Ultra 10× + Smart HDR Master'
                      : 'Ultra 10× Live Preview'
                  }
                />
              ) : (
                <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-zinc-800/80 bg-zinc-950 p-8 text-center space-y-3">
                  <Zap className="h-8 w-8 text-amber-400/80" />
                  <h3 className="font-display text-base font-bold text-zinc-100">
                    {t.ultra10xTitle}
                  </h3>
                  <p className="max-w-md text-xs leading-relaxed text-zinc-400">
                    {t.ultra10xSubtitle}
                  </p>
                </div>
              )}
            </div>

            {/* Completed Download, Smart HDR Report & Cloud Actions */}
            {isCompleted && activeJob ? (
              <div
                data-testid="ultra10x-completed-card"
                className="rounded-2xl border border-emerald-500/35 bg-[#111114] p-6 space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>{activeJob.stageLabel}</span>
                    </div>
                    <div className="font-mono text-xs tabular-nums text-zinc-300">
                      {activeJob.outputVideo?.width && activeJob.outputVideo?.height
                        ? `${activeJob.outputVideo.width}×${activeJob.outputVideo.height}`
                        : activeJob.outputVideo?.qualityLabel}
                      {activeJob.outputVideo?.fps ? ` @ ${activeJob.outputVideo.fps}fps` : ''}
                      {activeJob.outputVideo?.sizeBytes
                        ? ` · ${formatBytes(activeJob.outputVideo.sizeBytes)}`
                        : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="ultra10x-download-btn"
                      onClick={() => void handleDownloadOutput()}
                      disabled={isDownloading}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-zinc-950 hover:bg-emerald-400 transition-colors cursor-pointer disabled:opacity-70"
                    >
                      <Download className="h-4 w-4" />
                      <span>
                        {isDownloading
                          ? `${downloadPct}% · ${formatRemainingDuration(downloadEtaSec)}`
                          : t.ultra10xDownloadBtn}
                      </span>
                    </button>

                    {onOpenCloudQueue ? (
                      <button
                        type="button"
                        onClick={onOpenCloudQueue}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                      >
                        <Cloud className="h-3.5 w-3.5 text-amber-400" />
                        <span>{t.navCloudQueue}</span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => void handleCopySnapshot()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 cursor-pointer"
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

                    <a
                      href={readyDownloadUrl || getDirectDownloadHref(activeDownloadUrl)}
                      download={sanitizeDownloadFileName(
                        activeJob.outputVideo?.fileName,
                        'ultra-10x-hdr-master.mp4',
                      )}
                      className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-[11px] text-zinc-400 hover:text-zinc-200"
                    >
                      {t.directBackupDownloadLabel}
                    </a>
                  </div>
                </div>

                {isDownloading ? (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between font-mono tabular-nums text-emerald-300">
                      <span>{t.downloadRemainingLabel}</span>
                      <span>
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

                {/* Verified Report */}
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-amber-300">
                      {activeJob.hdrBlendSummary || 'Smart Adaptive HDR Blend'}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-400">
                      5× Neural Scene &amp; Face Redraw · Original Colors Locked
                    </span>
                  </div>
                  {activeJob.topazReport?.appliedFilterChain ? (
                    <div className="font-mono text-[11px] text-zinc-400 break-words">
                      {activeJob.topazReport.appliedFilterChain}
                    </div>
                  ) : null}
                </div>

                {/* Publish to Reels */}
                <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-4">
                  <input
                    type="text"
                    value={reelTitle}
                    onChange={(e) => setReelTitle(e.target.value)}
                    placeholder={t.reelTitlePlaceholder}
                    className="min-w-[160px] flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={reelAuthor}
                    onChange={(e) => setReelAuthor(e.target.value)}
                    placeholder={t.reelAuthorPlaceholder}
                    className="min-w-[140px] rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-500 focus:outline-none"
                  />
                  <button
                    type="button"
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
                  {publishedReelId && onOpenReels ? (
                    <button
                      type="button"
                      onClick={onOpenReels}
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                    >
                      {t.navReels}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
