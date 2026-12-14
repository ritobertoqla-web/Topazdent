import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Crown,
  FileVideo,
  LogIn,
  SlidersHorizontal,
  UploadCloud,
} from 'lucide-react';
import type { IntakeWindowStatus, UserProfilePublic } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import { formatBytes, isAllowedVideoFile } from '../utils/studioRules';
import {
  probeVideoMetadata,
  uploadFileInChunks,
  type VideoProbeResult,
} from '../utils/videoUpload';
import {
  computeEtaSeconds,
  formatRemainingDuration,
} from '../utils/fileDownload';

interface UploadSectionProps {
  t: TranslationBundle;
  intake: IntakeWindowStatus | null;
  currentUser: UserProfilePublic | null;
  userToken: string;
  onOpenAccount: () => void;
  onViewMyVideos: () => void;
  onSubmitted: () => void;
}

interface SubmissionReceipt {
  personCode: string;
  fileName: string;
  qualityLabel: string;
  sizeBytes: number;
  sharpenEnabled: boolean;
  sharpenPercent: number;
  unlockAt: number;
}

export function UploadSection({
  t,
  intake,
  currentUser,
  userToken,
  onOpenAccount,
  onViewMyVideos,
  onSubmitted,
}: UploadSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [probe, setProbe] = useState<VideoProbeResult | null>(null);
  const [clientNotes, setClientNotes] = useState('');
  const [sharpenEnabled, setSharpenEnabled] = useState(true);
  const [sharpenPercent, setSharpenPercent] = useState(65);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadedBytes, setUploadedBytes] = useState(0);
  const [uploadEtaSec, setUploadEtaSec] = useState<number | undefined>(undefined);
  const [errorMsg, setErrorMsg] = useState('');
  const [receipt, setReceipt] = useState<SubmissionReceipt | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const isPaused = intake?.mode === 'closed';
  const isOpen = !isPaused;

  async function handleFileSelect(file: File | undefined) {
    setErrorMsg('');
    if (!file) return;
    if (file.size <= 0) {
      setErrorMsg('Selected file is empty (0 bytes). Please select a valid video.');
      return;
    }
    if (!isAllowedVideoFile(file.name, file.type)) {
      setErrorMsg(
        'Please select a valid video file (supports MP4, MOV, MKV, MXF, RAW, up to 8K).',
      );
      return;
    }
    setSelectedFile(file);
    const meta = await probeVideoMetadata(file);
    setProbe(meta);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');

    if (!currentUser || !userToken) {
      onOpenAccount();
      return;
    }

    if (!isOpen) {
      setErrorMsg(
        'Submission window is closed. Videos are accepted daily from 18:00 to 20:00.',
      );
      return;
    }
    if (!selectedFile) {
      setErrorMsg('Please select a video file to enhance first.');
      return;
    }

    setIsUploading(true);
    setProgress(0);
    setUploadedBytes(0);
    setUploadEtaSec(undefined);

    try {
      const initRes = await fetch('/api/uploads/init', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({
          clientNotes: clientNotes.trim(),
          sharpenEnabled,
          sharpenPercent: sharpenEnabled ? sharpenPercent : 0,
          fileName: selectedFile.name,
          fileSize: selectedFile.size,
          mimeType: selectedFile.type || 'video/mp4',
          width: probe?.width,
          height: probe?.height,
          durationSec: probe?.durationSec,
        }),
      });

      const initData = await initRes.json();
      if (!initRes.ok) {
        throw new Error(initData.error || 'Could not initialize upload.');
      }

      const uploadStartedAt = Date.now();
      await uploadFileInChunks({
        sessionId: initData.sessionId,
        file: selectedFile,
        authToken: userToken,
        onProgress: (pct, bytes) => {
          setProgress(pct);
          setUploadedBytes(bytes);
          setUploadEtaSec(
            computeEtaSeconds(bytes, selectedFile.size, Date.now() - uploadStartedAt),
          );
        },
      });

      const completeRes = await fetch(
        `/api/uploads/${encodeURIComponent(initData.sessionId)}/complete`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${userToken}`,
          },
        },
      );
      const completeData = await completeRes.json();
      if (!completeRes.ok) {
        throw new Error(completeData.error || 'Failed to finalize upload.');
      }

      setReceipt({
        personCode: String(completeData.personCode || initData.personCode || ''),
        fileName: selectedFile.name,
        qualityLabel: completeData.qualityLabel,
        sizeBytes: completeData.sizeBytes,
        sharpenEnabled: Boolean(completeData.sharpenEnabled),
        sharpenPercent: Number(completeData.sharpenPercent || 0),
        unlockAt: completeData.unlockAt,
      });
      setSelectedFile(null);
      setProbe(null);
      setClientNotes('');
      onSubmitted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <section id="submit-video" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div className="mb-10 max-w-2xl space-y-3">
          <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
            {t.submitTitle}
          </h2>
          <p className="text-sm leading-relaxed text-zinc-400">
            {t.submitSubtitle}
          </p>
        </div>

        {!currentUser || !userToken ? (
          <div
            data-testid="upload-signin-gate"
            className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-zinc-800 bg-[#111114] p-8 md:flex-row md:items-center"
          >
            <div className="space-y-2 max-w-xl">
              <h3 className="font-display text-xl font-bold text-zinc-100">
                {t.signInToContinueTitle}
              </h3>
              <p className="text-sm leading-relaxed text-zinc-400">
                {t.signInToContinueSub}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAccount}
              className="flex items-center gap-2 rounded-lg bg-amber-500 px-6 py-3 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="h-4 w-4" />
              <span>{t.signInNowBtn}</span>
            </button>
          </div>
        ) : receipt ? (
          <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-6 sm:p-8">
            <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Original video received in full quality</span>
                </div>
                <h3 className="font-display text-xl font-bold text-zinc-50">
                  Delivered directly to your account (@{currentUser.username})
                </h3>
                <p className="max-w-xl text-sm text-zinc-400">
                  Your footage is linked to your signed-in account and queued in
                  the specialist workspace. As soon as enhancement finishes, it unlocks
                  immediately inside My Videos.
                </p>
                {receipt.personCode ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs text-zinc-400">Tracking Code:</span>
                    <span
                      data-testid="upload-receipt-code"
                      className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 font-mono text-xs font-bold text-amber-300"
                    >
                      {receipt.personCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(receipt.personCode).then(() => {
                          setCopiedCode(true);
                          window.setTimeout(() => setCopiedCode(false), 1600);
                        }).catch(() => undefined);
                      }}
                      className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800 cursor-pointer"
                    >
                      {copiedCode ? t.submitCopied : t.submitCopy}
                    </button>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-zinc-400">
                  <span className="text-zinc-200 font-medium">{receipt.fileName}</span>
                  <span aria-hidden="true">·</span>
                  <span>Source: {receipt.qualityLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatBytes(receipt.sizeBytes)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Sharpen:{' '}
                    {receipt.sharpenEnabled ? `${receipt.sharpenPercent}%` : 'Off'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={onViewMyVideos}
                  className="rounded-lg bg-amber-500 px-5 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {t.heroTrackCta}
                </button>
                <button
                  type="button"
                  onClick={() => setReceipt(null)}
                  className="rounded-lg border border-zinc-700 px-4 py-2.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Send Another
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="grid grid-cols-1 gap-8 lg:grid-cols-12"
          >
            {/* Left column: Video Dropzone + Sharpen Control */}
            <div className="space-y-5 lg:col-span-7">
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
                className={`flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed p-8 text-center transition-colors ${
                  isDragging
                    ? 'border-amber-400 bg-amber-500/5'
                    : 'border-zinc-700 bg-[#111114] hover:border-zinc-600'
                }`}
              >
                <input
                  ref={fileInputRef}
                  id="video-file-input"
                  type="file"
                  accept="video/*,.mp4,.mov,.mkv,.webm,.avi,.mxf"
                  onChange={(e) => void handleFileSelect(e.target.files?.[0])}
                  className="sr-only"
                />

                {selectedFile ? (
                  <div className="w-full max-w-md space-y-4">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900">
                      <FileVideo className="h-6 w-6 text-amber-400" />
                    </div>
                    <div className="space-y-1">
                      <div className="truncate text-sm font-semibold text-zinc-100">
                        {selectedFile.name}
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-400">
                        <span className="font-mono tabular-nums text-amber-300">
                          {probe?.qualityLabel ?? 'Inspecting'}
                        </span>
                        {probe?.width && probe?.height ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {probe.width}×{probe.height}
                            </span>
                          </>
                        ) : null}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatBytes(selectedFile.size)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isUploading}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Change Video
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900">
                      <UploadCloud className="h-6 w-6 text-amber-400" />
                    </div>
                    <div className="space-y-1.5">
                      <div className="text-sm font-semibold text-zinc-100">
                        Drag and drop your video here, or browse from device
                      </div>
                      <div className="text-xs text-zinc-400">
                        Accepts all resolutions up to 8K (7680×4320) &amp;
                        cinema formats (MP4, MOV, MKV, MXF, ProRes)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-5 py-2.5 text-xs font-semibold text-zinc-100 hover:border-amber-500/60 hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      {t.submitSelectBtn}
                    </button>
                  </div>
                )}
              </div>

              {/* Sharpen Option & Percentage Selector */}
              <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    <SlidersHorizontal className="h-4 w-4 text-amber-400 shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">
                        {t.submitSharpenTitle}
                      </div>
                      <div className="text-xs text-zinc-400">
                        {t.submitSharpenSub}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={sharpenEnabled}
                    aria-label="Toggle Sharpen option"
                    onClick={() => setSharpenEnabled((prev) => !prev)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      sharpenEnabled
                        ? 'bg-amber-500 text-zinc-950'
                        : 'border border-zinc-700 bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {sharpenEnabled ? 'Sharpen Enabled' : 'Sharpen Off'}
                  </button>
                </div>

                {sharpenEnabled ? (
                  <div className="space-y-3 pt-1">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="sharpen-range" className="text-zinc-300">
                        Sharpen Intensity
                      </label>
                      <span
                        data-testid="sharpen-percent-value"
                        className="font-mono text-sm font-bold tabular-nums text-amber-400"
                      >
                        {sharpenPercent}%
                      </span>
                    </div>

                    <input
                      id="sharpen-range"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={sharpenPercent}
                      onChange={(e) => setSharpenPercent(Number(e.target.value))}
                      className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {[25, 50, 75, 100].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setSharpenPercent(preset)}
                          className={`flex-1 rounded-md border px-2.5 py-1.5 font-mono text-xs tabular-nums transition-colors cursor-pointer ${
                            sharpenPercent === preset
                              ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                          }`}
                        >
                          {preset}%
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {isUploading ? (
                <div className="rounded-xl border border-zinc-800 bg-[#111114] p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-zinc-300">
                      {t.uploadRemainingLabel}
                    </span>
                    <span className="font-mono tabular-nums text-amber-400">
                      {progress}% · {formatRemainingDuration(uploadEtaSec)} ({formatBytes(uploadedBytes)})
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full bg-amber-500 transition-all duration-150"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {!isOpen ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs text-amber-200">
                  <div className="flex items-start gap-3">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <div className="space-y-1">
                      <div className="font-semibold">
                        Live upload window is daily 18:00 — 20:00 (Bookings open 24/7)
                      </div>
                      <div className="text-amber-200/80">
                        {intake?.reason === 'override_closed'
                          ? 'Submissions are temporarily paused by the studio owner.'
                          : `Next live upload window opens in: ${intake?.formattedTransition ?? '--:--'}`}
                      </div>
                    </div>
                  </div>
                  <a
                    href="#reserve-video"
                    className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-semibold text-amber-300 hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0"
                  >
                    Reserve 24/7
                  </a>
                </div>
              ) : null}
            </div>

            {/* Right column: Account Identity Badge + Enhancement Notes + Submit */}
            <div className="flex flex-col justify-between gap-5 rounded-2xl border border-zinc-800 bg-[#111114] p-6 lg:col-span-5">
              <div className="space-y-5">
                <div className="flex items-center gap-3.5 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                    {currentUser.avatarUrl ? (
                      <img
                        src={currentUser.avatarUrl}
                        alt={currentUser.displayName}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center font-display text-base font-bold text-amber-400">
                        {currentUser.displayName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[11px] text-zinc-400">
                      {t.sendingAsLabel}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-display text-sm font-bold text-zinc-100">
                        {currentUser.displayName}
                      </span>
                      {currentUser.isVip ? (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          <Crown className="h-3 w-3" />
                          <span>VIP</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs text-zinc-400 truncate">
                      @{currentUser.username} · {currentUser.country}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="client-notes-input"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    {t.submitNotesLabel}
                  </label>
                  <textarea
                    id="client-notes-input"
                    rows={5}
                    value={clientNotes}
                    onChange={(e) => setClientNotes(e.target.value)}
                    placeholder="e.g. Denoise night sky, preserve skin tones, upscale to 8K..."
                    className="w-full resize-none rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-3">
                {errorMsg ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                  >
                    {errorMsg}
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={isUploading || !isOpen}
                  className="w-full rounded-lg bg-amber-500 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-amber-400 transition-colors disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500 cursor-pointer"
                >
                  {isUploading
                    ? `${progress}% · ${t.uploadRemainingLabel}: ${formatRemainingDuration(uploadEtaSec)}`
                    : isOpen
                      ? t.submitButtonOpen
                      : t.submitButtonClosed}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
