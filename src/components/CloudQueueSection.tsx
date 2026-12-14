import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AiStudioJobPublic, UserProfilePublic } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import {
  CLOUD_JOBS_UPDATED_EVENT,
  computeCloudQueueSummary,
  filterCloudJobsByTab,
  forgetAiJobFromStorage,
  isActiveCloudJobStatus,
  readRememberedAiJobs,
  rememberAiJobInStorage,
  upsertCloudJobInList,
  type CloudJobFilterTab,
} from '../utils/cloudJobsStorage';
import {
  formatBytes,
  isRateLimitResponse,
  parseRetryAfterMs,
  sanitizeFriendlyNetworkError,
} from '../utils/studioRules';
import {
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
import { parseJsonSafely } from '../utils/safeJson';

import { resolveEditOwnerKey } from '../utils/editStudioStorage';

interface CloudQueueSectionProps {
  t: TranslationBundle;
  userToken: string;
  currentUser: UserProfilePublic | null;
  visitorId?: string;
  onOpenUltra10x?: () => void;
  onOpenTopaz: () => void;
  onOpenAiUpscale: () => void;
  onOpenReels?: () => void;
}

export function CloudQueueSection({
  t,
  userToken,
  currentUser,
  visitorId,
  onOpenUltra10x,
  onOpenTopaz,
  onOpenAiUpscale,
  onOpenReels,
}: CloudQueueSectionProps) {
  const ownerKey = useMemo(
    () => resolveEditOwnerKey(currentUser?.id, visitorId),
    [currentUser?.id, visitorId],
  );
  const [jobs, setJobs] = useState<AiStudioJobPublic[]>([]);
  const [filterTab, setFilterTab] = useState<CloudJobFilterTab>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [previewJobId, setPreviewJobId] = useState<string | null>(null);
  const [dismissedPreviewIds, setDismissedPreviewIds] = useState<Record<string, boolean>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [publishedReelIds, setPublishedReelIds] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadPct, setDownloadPct] = useState(0);
  const [downloadLoadedBytes, setDownloadLoadedBytes] = useState(0);
  const [downloadTotalBytes, setDownloadTotalBytes] = useState(0);
  const [downloadEtaSec, setDownloadEtaSec] = useState<number | undefined>(undefined);
  const [readyDownloadUrls, setReadyDownloadUrls] = useState<Record<string, string>>({});

  const fetchCloudJobs = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      try {
        const savedRefs = readRememberedAiJobs(undefined, ownerKey);
        if (!userToken && !visitorId && savedRefs.length === 0) {
          setJobs([]);
          setErrorMsg('');
          return;
        }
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
        if (isRateLimitResponse(res)) {
          return parseRetryAfterMs(res) ?? 6500;
        }
        const data = await parseJsonSafely<{ jobs?: AiStudioJobPublic[] }>(res);
        if (!res.ok) {
          throw new Error(data.error || 'Could not load cloud background jobs.');
        }
        const list: AiStudioJobPublic[] = Array.isArray(data.jobs) ? data.jobs : [];
        for (const job of list) {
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
        setJobs(list);
        setErrorMsg('');
        return 2600;
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            sanitizeFriendlyNetworkError(
              err instanceof Error ? err.message : 'Unable to refresh cloud queue.',
            ),
          );
        }
        return -1;
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [userToken, ownerKey, visitorId],
  );

  useEffect(() => {
    void fetchCloudJobs(false);
    const onCloudUpdated = () => {
      void fetchCloudJobs(true);
    };
    window.addEventListener(CLOUD_JOBS_UPDATED_EVENT, onCloudUpdated);
    return () => {
      window.removeEventListener(CLOUD_JOBS_UPDATED_EVENT, onCloudUpdated);
    };
  }, [fetchCloudJobs]);

  useEffect(() => {
    if (previewJobId !== null) return;
    const newestCompleted = jobs.find(
      (job) => job.status === 'completed' && !dismissedPreviewIds[job.id],
    );
    if (newestCompleted) {
      setPreviewJobId(newestCompleted.id);
    }
  }, [jobs, previewJobId, dismissedPreviewIds]);

  const hasActiveJobs = useMemo(
    () => jobs.some((job) => isActiveCloudJobStatus(job.status)),
    [jobs],
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    let stopped = false;
    let timerId: number | null = null;
    let consecutiveFailures = 0;

    const scheduleNext = (delayMs: number) => {
      if (stopped) return;
      timerId = window.setTimeout(() => void runPoll(), delayMs);
    };

    const runPoll = async () => {
      if (stopped) return;
      if (document.visibilityState !== 'visible') {
        scheduleNext(3500);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setErrorMsg('Connection offline — waiting to reconnect...');
        scheduleNext(5000);
        return;
      }
      const nextMs = await fetchCloudJobs(true);
      if (typeof nextMs === 'number' && nextMs < 0) {
        consecutiveFailures++;
        if (consecutiveFailures >= 3) {
          setErrorMsg('Cloud connection interrupted — retrying automatically...');
        }
        scheduleNext(Math.min(10_000, 3000 * consecutiveFailures));
      } else {
        consecutiveFailures = 0;
        scheduleNext(typeof nextMs === 'number' ? nextMs : 2600);
      }
    };

    scheduleNext(2600);
    return () => {
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [fetchCloudJobs, hasActiveJobs]);

  const summary = useMemo(() => computeCloudQueueSummary(jobs), [jobs]);
  const visibleJobs = useMemo(
    () => filterCloudJobsByTab(jobs, filterTab),
    [jobs, filterTab],
  );

  async function handleRetryJob(job: AiStudioJobPublic) {
    if (busyActionId) return;
    setErrorMsg('');
    setBusyActionId(job.id);
    try {
      const tokenQ = job.jobToken
        ? `?jobToken=${encodeURIComponent(job.jobToken)}`
        : '';
      const res = await fetch(
        `/api/cloud-jobs/${encodeURIComponent(job.id)}/retry${tokenQ}`,
        {
          method: 'POST',
          headers: {
            ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
            ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
          },
        },
      );
      const data = await parseJsonSafely<{ job?: AiStudioJobPublic }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not retry cloud task.');
      }
      if (data.job) {
        rememberAiJobInStorage(
          {
            id: data.job.id,
            jobToken: data.job.jobToken,
            createdAt: data.job.createdAt,
          },
          undefined,
          ownerKey,
        );
        const updatedJob = data.job;
        setJobs((prev) => upsertCloudJobInList(prev, updatedJob));
      }
    } catch (err) {
      setErrorMsg(
        sanitizeFriendlyNetworkError(err instanceof Error ? err.message : 'Retry request failed.'),
      );
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleCancelJob(job: AiStudioJobPublic) {
    if (busyActionId) return;
    setErrorMsg('');
    setBusyActionId(job.id);
    try {
      const tokenQ = job.jobToken
        ? `?jobToken=${encodeURIComponent(job.jobToken)}`
        : '';
      const res = await fetch(
        `/api/cloud-jobs/${encodeURIComponent(job.id)}/cancel${tokenQ}`,
        {
          method: 'POST',
          headers: {
            ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
            ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
          },
        },
      );
      const data = await parseJsonSafely<{ job?: AiStudioJobPublic; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not cancel cloud task.');
      }
      if (data.job) {
        setJobs((prev) => upsertCloudJobInList(prev, data.job!));
      }
    } catch (err) {
      setErrorMsg(
        sanitizeFriendlyNetworkError(err instanceof Error ? err.message : 'Cancel request failed.'),
      );
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleRemoveJob(job: AiStudioJobPublic) {
    if (busyActionId) return;
    setErrorMsg('');
    setBusyActionId(job.id);
    try {
      const tokenQ = job.jobToken
        ? `?jobToken=${encodeURIComponent(job.jobToken)}`
        : '';
      const res = await fetch(
        `/api/cloud-jobs/${encodeURIComponent(job.id)}${tokenQ}`,
        {
          method: 'DELETE',
          headers: {
            ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
            ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
          },
        },
      );
      if (res.status !== 404) {
        const data = await parseJsonSafely(res);
        if (!res.ok) {
          throw new Error(data.error || 'Could not remove cloud task.');
        }
      }
      forgetAiJobFromStorage(job.id, undefined, ownerKey);
      if (previewJobId === job.id) setPreviewJobId(null);
      setJobs((prev) => prev.filter((item) => item.id !== job.id));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove task.');
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleDownloadJob(job: AiStudioJobPublic) {
    if (downloadingId || job.status !== 'completed') return;
    setErrorMsg('');
    setDownloadingId(job.id);
    setDownloadPct(0);
    setDownloadLoadedBytes(0);
    setDownloadTotalBytes(job.outputVideo?.sizeBytes || 0);
    setDownloadEtaSec(undefined);
    try {
      const tokenQ = job.jobToken
        ? `?jobToken=${encodeURIComponent(job.jobToken)}`
        : '';
      await downloadFileViaBlob({
        url: `/api/ai/jobs/${encodeURIComponent(job.id)}/download${tokenQ}`,
        fileName:
          job.outputVideo?.fileName ||
          (job.type === 'ultra_10x'
            ? 'ultra-10x-hdr-master.mp4'
            : job.type === 'topaz_studio'
              ? 'topaz-master.mp4'
              : job.type === 'edit_studio'
                ? 'ae-capcut-edit-cfr.mp4'
                : 'ai-enhanced.mp4'),
        authToken: userToken || undefined,
        expectedTotalBytes: job.outputVideo?.sizeBytes,
        onReadyUrl: (href) =>
          setReadyDownloadUrls((prev) => ({ ...prev, [job.id]: href })),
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
          err instanceof Error ? err.message : 'Could not download finished cloud video.',
        ),
      );
    } finally {
      setDownloadingId(null);
    }
  }

  async function handlePublishJobToReels(job: AiStudioJobPublic) {
    if (publishingId || job.status !== 'completed') return;
    setErrorMsg('');
    setPublishingId(job.id);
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
          jobId: job.id,
          jobToken: job.jobToken,
          viewerId,
          authorName: currentUser?.displayName || undefined,
        }),
      });
      const data = await parseJsonSafely<{ reel?: { id?: string } }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not publish video to Reels.');
      }
      setPublishedReelIds((prev) => ({
        ...prev,
        [job.id]: data.reel?.id || 'published',
      }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to publish Reel.');
    } finally {
      setPublishingId(null);
    }
  }

  async function handleCopyJobSettings(job: AiStudioJobPublic) {
    const ok = await copyTextReliable(buildJobQualitySnapshotText(job));
    if (ok) {
      setCopiedId(job.id);
      window.setTimeout(() => setCopiedId(null), 2200);
    }
  }

  function formatStatusBadge(job: AiStudioJobPublic): {
    label: string;
    className: string;
  } {
    if (job.status === 'completed') {
      return {
        label: t.cloudQueueFilterCompleted,
        className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
      };
    }
    if (job.status === 'failed') {
      return {
        label: t.cloudQueueFilterFailed,
        className: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
      };
    }
    if (job.status === 'queued') {
      const posSuffix =
        typeof job.queuePosition === 'number' && job.queuePosition > 0
          ? ` #${job.queuePosition}`
          : '';
      return {
        label: `${t.cloudQueuePositionLabel}${posSuffix}`,
        className: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
      };
    }
    return {
      label: `${job.progressPct}%`,
      className: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
    };
  }

  function getDisplayEta(job: AiStudioJobPublic): number | undefined {
    return typeof job.estimatedRemainingSec === 'number'
      ? job.estimatedRemainingSec
      : undefined;
  }

  const filterButtons: Array<{ id: CloudJobFilterTab; label: string; count: number }> = [
    { id: 'all', label: t.cloudQueueFilterAll, count: summary.total },
    { id: 'active', label: t.cloudQueueFilterActive, count: summary.active },
    { id: 'completed', label: t.cloudQueueFilterCompleted, count: summary.completed },
    { id: 'failed', label: t.cloudQueueFilterFailed, count: summary.failed },
  ];

  return (
    <section id="cloud-queue" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-14 space-y-6">
        {/* Top Bar Contract */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-3xl space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <Cloud className="h-4 w-4 shrink-0" />
              <span>Cloud Background Render Queue · Auto-Resume Enabled</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.cloudQueueTitle}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              {t.cloudQueueSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="cloud-queue-refresh-btn"
              onClick={() => void fetchCloudJobs(false)}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>{t.cloudQueueRefreshBtn}</span>
            </button>
            <button
              type="button"
              onClick={onOpenTopaz}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>{t.cloudQueueOpenTopazBtn}</span>
            </button>
          </div>
        </div>

        {/* Single-Surface Summary Grid (Tabular Numerals) */}
        <div className="grid grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-zinc-800 rounded-2xl border border-zinc-800 bg-[#111114] sm:grid-cols-4">
          <div className="p-4">
            <div className="text-xs text-zinc-400">{t.cloudQueueSummaryTotal}</div>
            <div
              data-testid="cloud-summary-total"
              className="mt-1 font-mono text-2xl font-bold tabular-nums text-zinc-100"
            >
              {summary.total}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-zinc-400">{t.cloudQueueSummaryActive}</div>
            <div
              data-testid="cloud-summary-active"
              className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-400"
            >
              {summary.active}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-zinc-400">{t.cloudQueueSummaryCompleted}</div>
            <div
              data-testid="cloud-summary-completed"
              className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-400"
            >
              {summary.completed}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-zinc-400">{t.cloudQueueSummaryFailed}</div>
            <div
              data-testid="cloud-summary-failed"
              className="mt-1 font-mono text-2xl font-bold tabular-nums text-rose-400"
            >
              {summary.failed}
            </div>
          </div>
        </div>

        {/* Segmented Status Filter */}
        <div className="flex flex-wrap items-center gap-2">
          {filterButtons.map((btn) => {
            const active = filterTab === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                data-testid={`cloud-filter-${btn.id}`}
                onClick={() => setFilterTab(btn.id)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-amber-500/60 bg-amber-500 text-zinc-950'
                    : 'border-zinc-800 bg-[#111114] text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                }`}
              >
                <span>{btn.label}</span>
                <span className="font-mono text-[11px] tabular-nums opacity-80">
                  {btn.count}
                </span>
              </button>
            );
          })}
        </div>

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          >
            {errorMsg}
          </div>
        ) : null}

        {/* Loading State / Empty State / Jobs List */}
        {isLoading && jobs.length === 0 ? (
          <div className="space-y-3">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="h-28 rounded-2xl border border-zinc-800 bg-[#111114] animate-pulse"
              />
            ))}
          </div>
        ) : visibleJobs.length === 0 ? (
          <div
            data-testid="cloud-queue-empty"
            className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-[#111114] p-8 text-center space-y-4"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950">
              <Cloud className="h-5 w-5 text-amber-400" />
            </div>
            <div className="max-w-md space-y-1.5">
              <h3 className="font-display text-base font-bold text-zinc-100">
                {t.cloudQueueEmptyTitle}
              </h3>
              <p className="text-xs leading-relaxed text-zinc-400">
                {t.cloudQueueEmptyDesc}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onOpenUltra10x ? (
                <button
                  type="button"
                  onClick={onOpenUltra10x}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{t.cloudQueueOpenUltra10xBtn}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={onOpenTopaz}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer"
              >
                <Sliders className="h-3.5 w-3.5" />
                <span>{t.cloudQueueOpenTopazBtn}</span>
              </button>
              <button
                type="button"
                onClick={onOpenAiUpscale}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                <span>{t.cloudQueueOpenAiBtn}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleJobs.map((job) => {
              const statusBadge = formatStatusBadge(job);
              const isJobActive = isActiveCloudJobStatus(job.status);
              const isCompleted = job.status === 'completed';
              const isFailed = job.status === 'failed';
              const isPreviewOpen = previewJobId === job.id;
              const isThisDownloading = downloadingId === job.id;
              const isThisBusy = busyActionId === job.id;
              const remainingSec = getDisplayEta(job);
              const tokenQ = job.jobToken
                ? `?jobToken=${encodeURIComponent(job.jobToken)}`
                : '';
              const previewTokenQ = job.jobToken
                ? `?jobToken=${encodeURIComponent(job.jobToken)}&preview=1`
                : '?preview=1';
              const inputStreamUrl = `/api/ai/jobs/${encodeURIComponent(job.id)}/stream/input${previewTokenQ}`;
              const outputStreamUrl = `/api/ai/jobs/${encodeURIComponent(job.id)}/stream/output${previewTokenQ}`;
              const downloadUrl = `/api/ai/jobs/${encodeURIComponent(job.id)}/download${tokenQ}`;

              return (
                <div
                  key={job.id}
                  data-testid={`cloud-job-card-${job.id}`}
                  className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${statusBadge.className}`}
                        >
                          {isCompleted ? (
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                          ) : isFailed ? (
                            <AlertCircle className="h-3 w-3 shrink-0" />
                          ) : (
                            <Clock className="h-3 w-3 shrink-0" />
                          )}
                          <span>{statusBadge.label}</span>
                        </span>

                        <span className="font-mono text-[11px] text-zinc-400">
                          {job.type === 'ultra_10x'
                            ? 'Ultra 10× Master · Smart HDR'
                            : job.type === 'topaz_studio'
                              ? `Topaz ${job.topazSettings?.model || 'Video AI'}`
                              : job.type === 'edit_studio'
                                ? `AE × CapCut Edit (${job.editProject?.targetCfrFps || 30}fps CFR)`
                                : `AI Upscaler (${job.upscaleTarget || '2k_qhd'})`}
                        </span>

                        {job.distantSubjectsEnabled ? (
                          <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-amber-300 tabular-nums">
                            {t.distantSubjectsLabel}: {job.distantSubjectsStrength ?? 75}%
                          </span>
                        ) : null}
                        {(job.topazSettings?.hdrEnabled && job.topazSettings.hdrMode !== 'off') ||
                        (job.hdrEnabled && job.hdrMode !== 'off') ? (
                          <span className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-300 tabular-nums">
                            {job.hdrBlendSummary
                              ? job.hdrBlendSummary
                              : `HDR: ${(job.topazSettings?.hdrMode || job.hdrMode || 'auto').toUpperCase()} (${job.topazSettings?.hdrStrength ?? job.hdrStrength ?? 55}%)`}
                          </span>
                        ) : null}
                      </div>

                      <div className="truncate text-sm font-semibold text-zinc-100">
                        {job.inputVideo.fileName}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-zinc-400">
                        <span>
                          {job.inputVideo.width && job.inputVideo.height
                            ? `${job.inputVideo.width}×${job.inputVideo.height}`
                            : job.inputVideo.qualityLabel}
                        </span>
                        {job.outputVideo ? (
                          <>
                            <span aria-hidden="true">→</span>
                            <span className="font-semibold text-amber-300">
                              {job.outputVideo.width && job.outputVideo.height
                                ? `${job.outputVideo.width}×${job.outputVideo.height}`
                                : job.outputVideo.qualityLabel}
                              {job.outputVideo.fps ? ` @ ${job.outputVideo.fps}fps` : ''}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-zinc-200">
                              {formatBytes(job.outputVideo.sizeBytes)}
                            </span>
                          </>
                        ) : (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{formatBytes(job.inputVideo.sizeBytes)}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="text-zinc-500">
                          {new Date(job.createdAt).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    {/* Action Controls */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isCompleted ? (
                        <>
                          <button
                            type="button"
                            data-testid={`cloud-preview-btn-${job.id}`}
                            onClick={() => {
                              if (previewJobId === job.id) {
                                setDismissedPreviewIds((prev) => ({ ...prev, [job.id]: true }));
                                setPreviewJobId(null);
                              } else {
                                setDismissedPreviewIds((prev) => {
                                  const next = { ...prev };
                                  delete next[job.id];
                                  return next;
                                });
                                setPreviewJobId(job.id);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {isPreviewOpen ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {isPreviewOpen
                                ? t.cloudQueueHidePreviewBtn
                                : t.cloudQueuePreviewBtn}
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid={`cloud-download-btn-${job.id}`}
                            onClick={() => void handleDownloadJob(job)}
                            disabled={Boolean(downloadingId)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-70"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>
                              {isThisDownloading
                                ? `${downloadPct}% · ${t.downloadRemainingLabel}: ${formatRemainingDuration(downloadEtaSec)}`
                                : t.topazDownloadBtn}
                            </span>
                          </button>

                          <button
                            type="button"
                            data-testid={`cloud-publish-reel-btn-${job.id}`}
                            onClick={() => void handlePublishJobToReels(job)}
                            disabled={publishingId === job.id || Boolean(publishedReelIds[job.id])}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-70"
                          >
                            <Film className="h-3.5 w-3.5" />
                            <span>
                              {publishedReelIds[job.id]
                                ? t.reelPublishedBadge
                                : publishingId === job.id
                                  ? t.publishingReelBtn
                                  : t.publishToReelsBtn}
                            </span>
                          </button>

                          {publishedReelIds[job.id] && onOpenReels ? (
                            <button
                              type="button"
                              onClick={onOpenReels}
                              className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {t.navReels}
                            </button>
                          ) : null}

                          <button
                            type="button"
                            data-testid={`cloud-copy-settings-btn-${job.id}`}
                            onClick={() => void handleCopyJobSettings(job)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {copiedId === job.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5 text-amber-400" />
                            )}
                            <span>
                              {copiedId === job.id
                                ? t.settingsCopiedBtn
                                : t.copyQualitySettingsBtn}
                            </span>
                          </button>

                          <a
                            href={readyDownloadUrls[job.id] || getDirectDownloadHref(downloadUrl)}
                            download={sanitizeDownloadFileName(
                              job.outputVideo?.fileName,
                              'cloud-enhanced.mp4',
                            )}
                            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-[11px] text-zinc-400 hover:text-zinc-200 whitespace-nowrap shrink-0"
                          >
                            {t.directBackupDownloadLabel}
                          </a>
                        </>
                      ) : null}

                      {isJobActive ? (
                        <button
                          type="button"
                          data-testid={`cloud-cancel-btn-${job.id}`}
                          onClick={() => void handleCancelJob(job)}
                          disabled={isThisBusy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Cancel</span>
                        </button>
                      ) : null}

                      {isFailed || isCompleted ? (
                        <button
                          type="button"
                          data-testid={`cloud-retry-btn-${job.id}`}
                          onClick={() => void handleRetryJob(job)}
                          disabled={isThisBusy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{t.cloudQueueRetryBtn}</span>
                        </button>
                      ) : null}

                      {!isJobActive ? (
                        <button
                          type="button"
                          data-testid={`cloud-remove-btn-${job.id}`}
                          onClick={() => void handleRemoveJob(job)}
                          disabled={isThisBusy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-400 hover:border-rose-500/40 hover:text-rose-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>{t.cloudQueueRemoveBtn}</span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {isThisDownloading ? (
                    <div
                      data-testid={`cloud-download-progress-${job.id}`}
                      className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2 text-xs"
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

                  {/* Active Progress Bar & Stage */}
                  {isJobActive ? (
                    <div className="space-y-2 border-t border-zinc-800 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-zinc-300">{job.stageLabel}</span>
                        <span className="font-mono font-semibold tabular-nums text-amber-300">
                          {job.progressPct}%
                          {typeof remainingSec === 'number'
                            ? ` · ${formatRemainingDuration(remainingSec)}`
                            : ''}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                        <div
                          className="h-full bg-amber-500 transition-all duration-300"
                          style={{ width: `${job.progressPct}%` }}
                        />
                      </div>
                    </div>
                  ) : null}

                  {/* Clear Failure Cause */}
                  {isFailed ? (
                    <div
                      role="alert"
                      className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                    >
                      {job.error || job.stageLabel || 'Cloud processing failed.'}
                    </div>
                  ) : null}

                  {/* Inline Before/After Preview Slider */}
                  {isCompleted && isPreviewOpen ? (
                    <div className="border-t border-zinc-800 pt-4">
                      <AiUpscalePreviewSlider
                        t={t}
                        beforeSrc={inputStreamUrl}
                        afterSrc={outputStreamUrl}
                        sharpenPercent={job.topazSettings?.sharpen ?? 55}
                        isLivePreviewMode={false}
                        beforeLabel={t.aiBeforeOriginalTag}
                        afterLabel={
                          job.type === 'ultra_10x'
                            ? 'Ultra 10× + Smart HDR Master'
                            : job.type === 'topaz_studio'
                              ? `Topaz ${job.topazReport?.modelLabel || job.topazSettings?.model || ''}`
                              : job.type === 'edit_studio'
                                ? `AE × CapCut CFR (${job.editProject?.targetCfrFps || 30}fps)`
                                : t.aiAfterRestoredTag
                        }
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
