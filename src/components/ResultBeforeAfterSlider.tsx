import { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import type { PublicTrackingResponse } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import {
  clampSplitPercent,
  formatBytes,
  formatResolutionLabel,
} from '../utils/studioRules';

interface ResultBeforeAfterSliderProps {
  tracking: PublicTrackingResponse;
  t: TranslationBundle;
}

export function ResultBeforeAfterSlider({
  tracking,
  t,
}: ResultBeforeAfterSliderProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const beforeVideoRef = useRef<HTMLVideoElement | null>(null);
  const afterVideoRef = useRef<HTMLVideoElement | null>(null);

  const [splitPercent, setSplitPercent] = useState(50);
  const [isDragging, setIsDragging] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [zoom2x, setZoom2x] = useState(false);
  const [streamError, setStreamError] = useState(false);

  const originalSrc =
    tracking.id && tracking.mediaToken
      ? `/api/my/jobs/${encodeURIComponent(tracking.id)}/stream/original?token=${encodeURIComponent(tracking.mediaToken)}`
      : `/api/jobs/track/${encodeURIComponent(tracking.personCode)}/stream/original`;
  const enhancedSrc =
    tracking.id && tracking.mediaToken
      ? `/api/my/jobs/${encodeURIComponent(tracking.id)}/stream/enhanced?token=${encodeURIComponent(tracking.mediaToken)}`
      : `/api/jobs/track/${encodeURIComponent(tracking.personCode)}/stream/enhanced`;

  // Reset comparison state whenever job changes
  useEffect(() => {
    setSplitPercent(50);
    setStreamError(false);
    setIsPlaying(true);
    setZoom2x(false);
  }, [tracking.id, tracking.personCode]);

  // Keep Before and After video playback tightly synchronized
  useEffect(() => {
    const before = beforeVideoRef.current;
    const after = afterVideoRef.current;
    if (!before || !after || streamError) return;

    const syncInterval = window.setInterval(() => {
      if (Math.abs(before.currentTime - after.currentTime) > 0.12) {
        before.currentTime = after.currentTime;
      }
    }, 400);

    return () => window.clearInterval(syncInterval);
  }, [streamError, tracking.id, tracking.personCode]);

  function updateSplitFromClientX(clientX: number) {
    const box = viewportRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawPercent = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(clampSplitPercent(rawPercent));
  }

  function togglePlayback() {
    const before = beforeVideoRef.current;
    const after = afterVideoRef.current;
    if (!before || !after) return;

    if (after.paused) {
      before.currentTime = after.currentTime;
      void before.play();
      void after.play();
      setIsPlaying(true);
    } else {
      before.pause();
      after.pause();
      setIsPlaying(false);
    }
  }

  if (!tracking.enhancedFile) {
    return null;
  }

  const originalMetaLabel = formatResolutionLabel(tracking.originalFile);
  const enhancedMetaLabel = formatResolutionLabel(tracking.enhancedFile);

  return (
    <div
      data-testid="result-before-after-slider"
      className="mt-6 rounded-xl border border-zinc-800 bg-zinc-950 p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div className="space-y-1">
          <h4 className="font-display text-base font-bold text-zinc-100 sm:text-lg">
            {t.resultCompareTitle}
          </h4>
          <p className="text-xs leading-relaxed text-zinc-400">
            {t.resultCompareSub}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSplitPercent(100)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              splitPercent === 100
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-zinc-800 bg-[#111114] text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {t.baBeforeOnly}
          </button>
          <button
            type="button"
            onClick={() => setSplitPercent(50)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              splitPercent === 50
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-zinc-800 bg-[#111114] text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {t.baSplit}
          </button>
          <button
            type="button"
            onClick={() => setSplitPercent(0)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              splitPercent === 0
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-zinc-800 bg-[#111114] text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {t.baAfterOnly}
          </button>
          <button
            type="button"
            onClick={() => setZoom2x((prev) => !prev)}
            aria-pressed={zoom2x}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              zoom2x
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
            }`}
          >
            {zoom2x ? (
              <>
                <Minimize2 className="h-3.5 w-3.5 text-amber-400" />
                <span>{t.resultCompareZoom1x}</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5 text-amber-400" />
                <span>{t.resultCompareZoom2x}</span>
              </>
            )}
          </button>
          {!streamError ? (
            <button
              type="button"
              onClick={togglePlayback}
              aria-label={isPlaying ? 'Pause result comparison' : 'Play result comparison'}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5 text-amber-400" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 text-amber-400" />
                  <span>Play</span>
                </>
              )}
            </button>
          ) : null}
        </div>
      </div>

      {/* Specs comparison strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#111114] px-3.5 py-2.5 text-xs">
          <span className="font-medium text-zinc-400">
            {t.resultCompareBeforeTag}
          </span>
          <span
            dir="ltr"
            className="font-mono font-semibold text-zinc-200 tabular-nums"
          >
            {originalMetaLabel} · {formatBytes(tracking.originalFile.sizeBytes)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs">
          <span className="font-semibold text-emerald-300">
            {t.resultCompareAfterTag}
          </span>
          <span
            dir="ltr"
            className="font-mono font-semibold text-emerald-200 tabular-nums"
          >
            {enhancedMetaLabel} · {formatBytes(tracking.enhancedFile.sizeBytes)}
          </span>
        </div>
      </div>

      {streamError ? (
        <div className="rounded-xl border border-zinc-800 bg-[#111114] p-6 text-center text-xs leading-relaxed text-zinc-300">
          {t.resultCompareUnsupported}
        </div>
      ) : (
        <>
          <div
            ref={viewportRef}
            dir="ltr"
            onPointerDown={(e) => {
              setIsDragging(true);
              e.currentTarget.setPointerCapture(e.pointerId);
              updateSplitFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!isDragging) return;
              updateSplitFromClientX(e.clientX);
            }}
            onPointerUp={(e) => {
              if (isDragging) {
                setIsDragging(false);
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            onPointerCancel={() => setIsDragging(false)}
            className="relative aspect-video w-full overflow-hidden rounded-xl border border-zinc-800 bg-black select-none touch-none cursor-ew-resize"
          >
            {/* Base layer: After (Enhanced 8K Master) */}
            <video
              ref={afterVideoRef}
              src={enhancedSrc}
              autoPlay
              loop
              muted
              playsInline
              onError={() => setStreamError(true)}
              className={`h-full w-full object-contain transition-transform duration-200 ${
                zoom2x ? 'scale-200' : 'scale-100'
              }`}
            />

            {/* Top clipped layer: Before (Original Upload) */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
              }}
            >
              <video
                ref={beforeVideoRef}
                src={originalSrc}
                autoPlay
                loop
                muted
                playsInline
                onError={() => setStreamError(true)}
                className={`h-full w-full object-contain transition-transform duration-200 ${
                  zoom2x ? 'scale-200' : 'scale-100'
                }`}
              />
            </div>

            {/* Vertical interactive divider */}
            {splitPercent > 0 && splitPercent < 100 ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.75)]"
                style={{ left: `${splitPercent}%` }}
              >
                <div className="absolute top-1/2 left-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-amber-300 bg-zinc-950/90 text-amber-400 shadow-lg">
                  <SlidersHorizontal className="h-4 w-4" />
                </div>
              </div>
            ) : null}

            {/* Clean overlay labels */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/35 to-transparent px-4 py-3 text-xs font-medium">
              <span className="text-zinc-200">
                {t.resultCompareBeforeTag} ({tracking.originalFile.qualityLabel})
              </span>
              <span className="text-emerald-300">
                {t.resultCompareAfterTag} ({tracking.enhancedFile.qualityLabel})
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4 px-1">
            <label
              htmlFor="result-before-after-slider"
              className="text-xs font-medium text-zinc-400 whitespace-nowrap"
            >
              {t.resultCompareDragHint}
            </label>
            <input
              id="result-before-after-slider"
              type="range"
              min={0}
              max={100}
              value={splitPercent}
              onChange={(e) => setSplitPercent(clampSplitPercent(Number(e.target.value)))}
              className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
            />
            <span className="w-10 text-right font-mono text-xs tabular-nums text-zinc-300">
              {splitPercent}%
            </span>
          </div>
        </>
      )}
    </div>
  );
}
