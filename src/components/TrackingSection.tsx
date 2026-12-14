import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Download,
  Film,
  LogIn,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import type {
  AiStudioJobPublic,
  PublicTrackingResponse,
  UserProfilePublic,
} from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import { formatBytes } from '../utils/studioRules';
import { downloadFileViaBlob, formatRemainingDuration } from '../utils/fileDownload';
import { CLOUD_JOBS_UPDATED_EVENT, readRememberedAiJobs } from '../utils/cloudJobsStorage';
import { resolveEditOwnerKey } from '../utils/editStudioStorage';
import { ResultBeforeAfterSlider } from './ResultBeforeAfterSlider';

interface TrackingSectionProps {
  t: TranslationBundle;
  currentUser: UserProfilePublic | null;
  userToken: string;
  visitorId?: string;
  refreshTrigger?: number;
  onOpenAccount: () => void;
}

export function TrackingSection({
  t,
  currentUser,
  userToken,
  visitorId,
  refreshTrigger = 0,
  onOpenAccount,
}: TrackingSectionProps) {
  const ownerKey = useMemo(
    () => resolveEditOwnerKey(currentUser?.id, visitorId),
    [currentUser?.id, visitorId],
  );
  const [jobs, setJobs] = useState<PublicTrackingResponse[]>([]);
  const [aiJobs, setAiJobs] = useState<AiStudioJobPublic[]>([]);
  const [codeInput, setCodeInput] = useState('');
  const [lookupResult, setLookupResult] = useState<PublicTrackingResponse | null>(null);
  const [lookupCodeForDownload, setLookupCodeForDownload] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [downloadingJobId, setDownloadingJobId] = useState<string | null>(null);
  const [downloadPct, setDownloadPct] = useState(0);
  const [downloadEtaSec, setDownloadEtaSec] = useState<number | undefined>(undefined);
  const [readyDownload, setReadyDownload] = useState<{
    jobId: string;
    url: string;
    fileName: string;
  } | null>(null);

  const fetchMyVideos = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      if (!silent) setErrorMsg('');
      try {
        if (userToken) {
          const res = await fetch('/api/my/jobs', {
            headers: { Authorization: `Bearer ${userToken}` },
            cache: 'no-store',
          });
          if (res.ok) {
            const data = await res.json();
            setJobs(data.jobs || []);
          }
        } else {
          setJobs([]);
        }

        const primaryRefs = readRememberedAiJobs(undefined, ownerKey);
        const deviceOwnerKey = visitorId ? resolveEditOwnerKey(undefined, visitorId) : '';
        const deviceRefs =
          deviceOwnerKey && deviceOwnerKey !== ownerKey
            ? readRememberedAiJobs(undefined, deviceOwnerKey)
            : [];
        const mergedRefsMap = new Map(primaryRefs.map((r) => [r.id, r]));
        for (const ref of deviceRefs) {
          if (!mergedRefsMap.has(ref.id)) mergedRefsMap.set(ref.id, ref);
        }
        const savedRefs = Array.from(mergedRefsMap.values()).slice(0, 30);
        if (userToken || visitorId || savedRefs.length > 0) {
          const aiRes = await fetch('/api/ai/jobs/batch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
              ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
            },
            body: JSON.stringify({ items: savedRefs }),
            cache: 'no-store',
          });
          if (aiRes.ok) {
            const aiData = await aiRes.json();
            setAiJobs(aiData.jobs || []);
          }
        } else {
          setAiJobs([]);
        }
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to load your videos.',
          );
        }
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [userToken, ownerKey, visitorId],
  );

  useEffect(() => {
    void fetchMyVideos();
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchMyVideos(true);
      }
    }, 10_000);
    const onCloudUpdated = () => {
      void fetchMyVideos(true);
    };
    window.addEventListener(CLOUD_JOBS_UPDATED_EVENT, onCloudUpdated);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener(CLOUD_JOBS_UPDATED_EVENT, onCloudUpdated);
    };
  }, [fetchMyVideos, refreshTrigger]);

  async function handleLookupCode(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    setLookupResult(null);
    const cleaned = codeInput.trim();
    if (!cleaned) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/jobs/track/${encodeURIComponent(cleaned)}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'No video request found for that code.');
      }
      setLookupResult(data);
      setLookupCodeForDownload(data.personCode || cleaned);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Tracking lookup failed.');
    } finally {
      setIsLoading(false);
    }
  }

  function renderJobCard(job: PublicTrackingResponse, publicCode?: string) {
    const isReadyToDownload = Boolean(job.canRevealResult && job.enhancedFile);
    const downloadUrl = publicCode
      ? `/api/jobs/track/${encodeURIComponent(publicCode)}/download`
      : job.mediaToken
        ? `/api/my/jobs/${encodeURIComponent(job.id)}/download?token=${encodeURIComponent(job.mediaToken)}`
        : '#';

    return (
      <div
        key={job.id}
        data-testid="tracking-result-card"
        className="rounded-2xl border border-zinc-800 bg-[#111114] p-6 sm:p-8"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 pb-5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span className="font-mono tabular-nums text-amber-400">
                {new Date(job.submittedAt).toLocaleString()}
              </span>
              {job.personCode ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                    {job.personCode}
                  </span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <span>
                {job.senderName}
                {job.senderUsername ? ` (@${job.senderUsername})` : ''}
              </span>
            </div>
            <h3 className="font-display text-lg font-bold text-zinc-100">
              {job.originalFile.fileName}
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span>Source: {job.originalFile.qualityLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {formatBytes(job.originalFile.sizeBytes)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Sharpen: {job.sharpenEnabled ? `${job.sharpenPercent}%` : 'Off'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void fetchMyVideos()}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Refresh Status
          </button>
        </div>

        {isReadyToDownload && job.enhancedFile ? (
          <>
            <div className="mt-6 flex flex-col items-start justify-between gap-6 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-6 md:flex-row md:items-center">
              <div className="flex items-start gap-4">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10">
                  <Sparkles className="h-5 w-5 text-emerald-400" />
                </div>
                <div className="space-y-1.5">
                  <div className="text-sm font-semibold text-emerald-300">
                    Enhancement Complete — Full-Quality Master Delivered
                  </div>
                  <div className="text-xs text-zinc-300">
                    {job.enhancedFile.fileName}
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">
                      {job.enhancedFile.qualityLabel}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">
                      {formatBytes(job.enhancedFile.sizeBytes)}
                    </span>
                  </div>
                  {job.enhancedFile.adminNotes ? (
                    <p className="text-xs text-zinc-400">
                      Specialist Note: {job.enhancedFile.adminNotes}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="tracking-download-btn"
                  onClick={async () => {
                    if (downloadUrl === '#' || downloadingJobId) return;
                    setErrorMsg('');
                    setDownloadingJobId(job.id);
                    setDownloadPct(0);
                    setDownloadEtaSec(undefined);
                    setReadyDownload(null);
                    try {
                      await downloadFileViaBlob({
                        url: downloadUrl,
                        fileName: job.enhancedFile!.fileName,
                        authToken: userToken || undefined,
                        expectedTotalBytes: job.enhancedFile?.sizeBytes,
                        onProgress: (pct, info) => {
                          setDownloadPct(pct);
                          setDownloadEtaSec(info?.etaSec);
                        },
                        onReadyUrl: (blobUrl: string) => {
                          setReadyDownload({
                            jobId: job.id,
                            url: blobUrl,
                            fileName: job.enhancedFile!.fileName,
                          });
                        },
                      });
                    } catch (err) {
                      setErrorMsg(
                        err instanceof Error
                          ? err.message
                          : 'Could not download enhanced video.',
                      );
                    } finally {
                      setDownloadingJobId(null);
                    }
                  }}
                  disabled={downloadingJobId === job.id}
                  className="flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-70"
                >
                  <Download className="h-4 w-4" />
                  <span>
                    {downloadingJobId === job.id
                      ? `${downloadPct}% · ${t.downloadRemainingLabel}: ${formatRemainingDuration(downloadEtaSec)}`
                      : 'Download Full-Quality Video'}
                  </span>
                </button>
                {readyDownload && readyDownload.jobId === job.id ? (
                  <a
                    href={readyDownload.url}
                    download={readyDownload.fileName}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.directBackupDownloadLabel}</span>
                  </a>
                ) : null}
              </div>
            </div>

            <ResultBeforeAfterSlider tracking={job} t={t} />
          </>
        ) : (
          <div className="mt-6 flex items-start gap-4 rounded-xl border border-zinc-800 bg-zinc-950 p-6">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900">
              <Clock className="h-5 w-5 text-amber-400" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-zinc-100">
                {job.status === 'processing'
                  ? 'Enhancement Currently Processing'
                  : 'Queued in Specialist Workspace'}
              </div>
              <p className="text-xs text-zinc-400">
                Your video has arrived on the studio server. As soon as the enhanced
                master finishes rendering or is uploaded, it appears here immediately.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <section id="track-order" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-16 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.trackTitle}
            </h2>
            <p className="text-sm text-zinc-400">
              {t.trackSubtitle}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void fetchMyVideos()}
            disabled={isLoading}
            className="flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-zinc-100 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{t.trackButton}</span>
          </button>
        </div>

        {/* Tracking Code Lookup Bar */}
        <form
          onSubmit={handleLookupCode}
          className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-[#111114] p-4 sm:flex-row sm:items-center"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-300 shrink-0">
            <Search className="h-4 w-4 text-amber-400" />
            <span>Track by Code:</span>
          </div>
          <input
            type="text"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="NK-1234-AB"
            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isLoading || !codeInput.trim()}
            className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            Check Code
          </button>
        </form>

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
          >
            {errorMsg}
          </div>
        ) : null}

        {lookupResult ? (
          <div className="space-y-3">
            <div className="text-xs font-semibold text-amber-400">
              Code Lookup Result
            </div>
            {renderJobCard(lookupResult, lookupCodeForDownload)}
          </div>
        ) : null}

        {!currentUser || !userToken ? (
          <div
            data-testid="my-videos-signin-gate"
            className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-zinc-800 bg-[#111114] p-8 md:flex-row md:items-center"
          >
            <div className="space-y-2 max-w-xl">
              <h3 className="font-display text-lg font-bold text-zinc-100">
                {t.signInToContinueTitle}
              </h3>
              <p className="text-sm text-zinc-400">
                {t.signInToContinueSub}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAccount}
              className="flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-3 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="h-4 w-4" />
              <span>{t.signInNowBtn}</span>
            </button>
          </div>
        ) : jobs.length === 0 && aiJobs.length === 0 ? (
          <div
            data-testid="my-videos-empty"
            className="rounded-2xl border border-zinc-800 bg-[#111114] p-10 text-center space-y-2"
          >
            <Film className="mx-auto h-8 w-8 text-zinc-600" />
            <p className="text-sm text-zinc-300">{t.myVideosEmpty}</p>
          </div>
        ) : null}

        {jobs.length > 0 ? (
          <div className="space-y-6" data-testid="my-videos-list">
            {jobs.map((job) => renderJobCard(job))}
          </div>
        ) : null}

        {aiJobs.length > 0 ? (
          <div className="space-y-4" data-testid="my-ai-videos-list">
            <h3 className="font-display text-lg font-bold text-zinc-100">
              Cloud Renders &amp; Upscaled Masters ({aiJobs.length})
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {aiJobs.map((aj) => {
                const tokQuery = aj.jobToken
                  ? `?jobToken=${encodeURIComponent(aj.jobToken)}`
                  : '';
                const previewQuery = aj.jobToken
                  ? `?jobToken=${encodeURIComponent(aj.jobToken)}&preview=1`
                  : '?preview=1';
                const streamUrl =
                  aj.status === 'completed'
                    ? `/api/ai/jobs/${encodeURIComponent(aj.id)}/stream/output${previewQuery}`
                    : '';
                const dlUrl =
                  aj.status === 'completed'
                    ? `/api/ai/jobs/${encodeURIComponent(aj.id)}/download${tokQuery}`
                    : '';
                return (
                  <div
                    key={aj.id}
                    className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="font-mono text-[11px] text-amber-400">
                          {aj.type === 'topaz_studio' ? 'Topaz Video AI Studio' : 'AI Quality Upscale'} ·{' '}
                          {new Date(aj.createdAt).toLocaleString()}
                        </div>
                        <div className="truncate font-semibold text-sm text-zinc-100">
                          {aj.outputVideo?.fileName || aj.inputVideo.fileName}
                        </div>
                        <div className="font-mono text-[11px] text-zinc-400">
                          {aj.outputVideo?.qualityLabel || aj.inputVideo.qualityLabel}
                          {aj.outputVideo?.sizeBytes ? ` · ${formatBytes(aj.outputVideo.sizeBytes)}` : ''}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          aj.status === 'completed'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : aj.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {aj.status === 'completed' ? 'Ready' : aj.stageLabel}
                      </span>
                    </div>

                    {streamUrl ? (
                      <div className="overflow-hidden rounded-xl border border-zinc-800 bg-black">
                        <video
                          src={streamUrl}
                          preload="metadata"
                          controls
                          playsInline
                          className="max-h-56 w-full object-contain"
                        />
                      </div>
                    ) : null}

                    {dlUrl ? (
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={async () => {
                            if (downloadingJobId) return;
                            setDownloadingJobId(aj.id);
                            setDownloadPct(0);
                            setDownloadEtaSec(undefined);
                            setReadyDownload(null);
                            try {
                              await downloadFileViaBlob({
                                url: dlUrl,
                                fileName: aj.outputVideo?.fileName || 'ai-master.mp4',
                                authToken: userToken || undefined,
                                expectedTotalBytes: aj.outputVideo?.sizeBytes,
                                onProgress: (pct, info) => {
                                  setDownloadPct(pct);
                                  setDownloadEtaSec(info?.etaSec);
                                },
                                onReadyUrl: (blobUrl: string) => {
                                  setReadyDownload({
                                    jobId: aj.id,
                                    url: blobUrl,
                                    fileName: aj.outputVideo?.fileName || 'ai-master.mp4',
                                  });
                                },
                              });
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error ? err.message : 'Download failed.',
                              );
                            } finally {
                              setDownloadingJobId(null);
                            }
                          }}
                          disabled={downloadingJobId === aj.id}
                          className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors cursor-pointer disabled:opacity-70"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>
                            {downloadingJobId === aj.id
                              ? `${downloadPct}% · ${t.downloadRemainingLabel}: ${formatRemainingDuration(downloadEtaSec)}`
                              : 'Download Master MP4'}
                          </span>
                        </button>
                        {readyDownload && readyDownload.jobId === aj.id ? (
                          <a
                            href={readyDownload.url}
                            download={readyDownload.fileName}
                            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>{t.directBackupDownloadLabel}</span>
                          </a>
                        ) : null}
                      </div>
                    ) : aj.status !== 'completed' && aj.status !== 'failed' && typeof aj.estimatedRemainingSec === 'number' ? (
                      <div className="flex items-center justify-between rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
                        <span>{t.processRemainingLabel}</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatRemainingDuration(aj.estimatedRemainingSec)}
                        </span>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
