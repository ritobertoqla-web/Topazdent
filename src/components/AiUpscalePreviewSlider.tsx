import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { computeRealtimeSharpenKernel } from '../utils/aiStudioRules';
import type { HdrControlConfig, ManualColorControlConfig } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import { clampSplitPercent } from '../utils/studioRules';

interface AiUpscalePreviewSliderProps {
  t: TranslationBundle;
  beforeSrc: string;
  afterSrc: string;
  sharpenPercent: number;
  onChangeSharpenPercent?: (pct: number) => void;
  manualColor?: Partial<ManualColorControlConfig>;
  hdr?: Partial<HdrControlConfig>;
  isLivePreviewMode: boolean;
  beforeLabel: string;
  afterLabel: string;
}

export function AiUpscalePreviewSlider({
  t,
  beforeSrc,
  afterSrc,
  sharpenPercent,
  onChangeSharpenPercent,
  manualColor,
  hdr,
  isLivePreviewMode,
  beforeLabel,
  afterLabel,
}: AiUpscalePreviewSliderProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const beforeVideoRef = useRef<HTMLVideoElement | null>(null);
  const afterVideoRef = useRef<HTMLVideoElement | null>(null);

  const [splitPercent, setSplitPercent] = useState(50);
  const [isDragging, setIsDragging] = useState(false);
  const [zoom2x, setZoom2x] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [afterReady, setAfterReady] = useState(false);
  const [afterLoadError, setAfterLoadError] = useState(false);

  // Single-decoder mode prevents Chrome mobile from allocating 2 simultaneous hardware decoders + SVG buffers
  const isSingleStream = isLivePreviewMode && beforeSrc === afterSrc;

  const kernel = useMemo(
    () => computeRealtimeSharpenKernel(sharpenPercent),
    [sharpenPercent],
  );

  useEffect(() => {
    setAfterReady(false);
    setAfterLoadError(false);
  }, [afterSrc]);

  // Synchronize Before and After decoders only when two distinct streams are loaded
  useEffect(() => {
    if (isSingleStream) return;
    const before = beforeVideoRef.current;
    const after = afterVideoRef.current;
    if (!before || !after) return;

    const syncTimer = window.setInterval(() => {
      if (
        after.readyState >= 2 &&
        before.readyState >= 2 &&
        !after.seeking &&
        !before.seeking
      ) {
        if (Math.abs(before.currentTime - after.currentTime) > 0.12) {
          before.currentTime = after.currentTime;
        }
        if (isPlaying && after.paused) {
          void after.play().catch(() => undefined);
        }
        if (isPlaying && before.paused) {
          void before.play().catch(() => undefined);
        }
      }
    }, 300);

    return () => window.clearInterval(syncTimer);
  }, [beforeSrc, afterSrc, isPlaying, isSingleStream]);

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
    if (!after) return;

    if (after.paused) {
      if (before && after.readyState >= 2) {
        before.currentTime = after.currentTime;
      }
      if (before) {
        void before.play().catch(() => undefined);
      }
      void after.play().catch(() => undefined);
      setIsPlaying(true);
    } else {
      before?.pause();
      after.pause();
      setIsPlaying(false);
    }
  }

  const hasHdrActive = Boolean(
    hdr?.hdrEnabled && hdr.hdrMode && hdr.hdrMode !== 'off',
  );
  const hdrFactor = hasHdrActive
    ? (hdr?.hdrMode === 'auto' ? 0.55 : Math.max(0, Math.min(1, (hdr?.hdrStrength ?? 55) / 100)))
    : 0;

  const hasManualColorAdjust = Boolean(
    manualColor?.colorAdjustmentEnabled &&
      ((manualColor.colorSaturation ?? 100) !== 100 ||
        (manualColor.colorContrast ?? 100) !== 100 ||
        (manualColor.colorBrightness ?? 0) !== 0 ||
        (manualColor.colorGamma ?? 100) !== 100),
  );
  const effectiveContrast =
    (hasManualColorAdjust ? (manualColor?.colorContrast ?? 100) / 100 : 1) + hdrFactor * 0.08;
  const effectiveBrightness =
    (hasManualColorAdjust ? 1 + (manualColor?.colorBrightness ?? 0) / 100 : 1) + hdrFactor * 0.03;
  const effectiveSaturation = hasManualColorAdjust
    ? (manualColor?.colorSaturation ?? 100) / 100
    : 1;

  const previewBackdropFilter =
    hasManualColorAdjust || hasHdrActive
      ? `contrast(${effectiveContrast.toFixed(2)}) brightness(${effectiveBrightness.toFixed(2)}) saturate(${effectiveSaturation.toFixed(2)})`
      : 'none';

  return (
    <div
      data-testid="ai-upscale-before-after"
      className="space-y-4 rounded-2xl border border-zinc-800 bg-[#111114] p-5 sm:p-6"
    >
      {/* Header + Quick Presets */}
      <div className="flex flex-col gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>{t.aiRealtimePreviewTitle}</span>
          </div>
          <p className="text-xs leading-relaxed text-zinc-400">
            {t.aiRealtimePreviewSub}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSplitPercent(100)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              splitPercent === 100
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {t.baBeforeOnly}
          </button>
          <button
            type="button"
            onClick={() => setSplitPercent(50)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              splitPercent === 50
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {t.baSplit}
          </button>
          <button
            type="button"
            onClick={() => setSplitPercent(0)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              splitPercent === 0
                ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {t.baAfterOnly}
          </button>

          <button
            type="button"
            onClick={() => setZoom2x((prev) => !prev)}
            aria-pressed={zoom2x}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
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

          <button
            type="button"
            onClick={togglePlayback}
            aria-label={isPlaying ? 'Pause comparison preview' : 'Play comparison preview'}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-800 transition-colors whitespace-nowrap cursor-pointer"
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
        </div>
      </div>

      {/* Live Pointer-Draggable Before / After Split Viewport */}
      <div
        ref={viewportRef}
        dir="ltr"
        data-testid="ai-upscale-compare-viewport"
        style={{ isolation: 'isolate' }}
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
        {/* Base Layer: After (Single video decoder when live-previewing raw input; full restored output stream after render) */}
        <video
          key={afterSrc}
          ref={afterVideoRef}
          src={afterSrc}
          preload="metadata"
          autoPlay
          loop
          muted
          playsInline
          onLoadedData={() => {
            setAfterReady(true);
            setAfterLoadError(false);
            if (isPlaying) {
              void afterVideoRef.current?.play().catch(() => undefined);
            }
          }}
          onCanPlay={() => setAfterReady(true)}
          onError={() => {
            setAfterLoadError(true);
          }}
          style={{ transform: 'translateZ(0)' }}
          className={`h-full w-full object-contain transition-transform duration-200 ${
            zoom2x ? 'scale-[2]' : 'scale-100'
          }`}
        />

        {isSingleStream ? (
          /* Neutral-color lock by default; only previews manual color filters if explicitly enabled */
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              clipPath: `inset(0 0 0 ${splitPercent}%)`,
              WebkitClipPath: `inset(0 0 0 ${splitPercent}%)`,
              backdropFilter: previewBackdropFilter,
              WebkitBackdropFilter: previewBackdropFilter,
            }}
          />
        ) : (
          /* Top Clipped Layer: Before (Original Unfiltered Source Stream when comparing Before vs After Master) */
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
              WebkitClipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
              transform: 'translateZ(0)',
            }}
          >
            <video
              key={beforeSrc}
              ref={beforeVideoRef}
              src={beforeSrc}
              preload="metadata"
              autoPlay
              loop
              muted
              playsInline
              style={{ transform: 'translateZ(0)' }}
              onLoadedData={() => {
                if (isPlaying) {
                  void beforeVideoRef.current?.play().catch(() => undefined);
                }
              }}
              className={`h-full w-full object-contain transition-transform duration-200 ${
                zoom2x ? 'scale-[2]' : 'scale-100'
              }`}
            />
          </div>
        )}

        {!afterReady && !afterLoadError ? (
          <div className="pointer-events-none absolute top-3 right-3 rounded-lg border border-amber-500/40 bg-zinc-950/85 px-2.5 py-1 text-[11px] font-medium text-amber-300">
            {t.previewLoadingClip}
          </div>
        ) : null}

        {afterLoadError ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/75 p-4 text-center text-xs text-rose-200">
            {t.previewDecodeError}
          </div>
        ) : null}

        {/* Interactive Divider Line + Handle */}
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

        {/* Bottom Overlay Labels */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/35 to-transparent px-4 py-3 text-xs font-medium">
          <span className="text-zinc-200">{beforeLabel}</span>
          <span className="text-amber-300">
            {afterLabel}
            {isLivePreviewMode ? ` (${sharpenPercent}%)` : ''}
          </span>
        </div>
      </div>

      {/* Interactive Comparison Split & Real-Time Sharpen Intensity Controls */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-800 bg-zinc-950 p-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label
              htmlFor="ai-upscale-split-slider"
              className="font-medium text-zinc-300"
            >
              {t.resultCompareDragHint}
            </label>
            <span className="font-mono font-semibold tabular-nums text-amber-300">
              {splitPercent}%
            </span>
          </div>
          <input
            id="ai-upscale-split-slider"
            aria-label="AI Before After comparison split"
            type="range"
            min={0}
            max={100}
            value={splitPercent}
            onChange={(e) =>
              setSplitPercent(clampSplitPercent(Number(e.target.value)))
            }
            className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
          />
        </div>

        {onChangeSharpenPercent ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label
                htmlFor="ai-upscale-sharpen-slider"
                className="font-medium text-zinc-300 truncate"
              >
                {t.aiSharpenIntensityLabel}
              </label>
              <span
                data-testid="ai-sharpen-intensity-value"
                className="font-mono font-semibold tabular-nums text-emerald-300 whitespace-nowrap shrink-0"
              >
                {sharpenPercent}% · CAS {kernel.ffmpegCasStrength}
              </span>
            </div>
            <input
              id="ai-upscale-sharpen-slider"
              aria-label={t.aiSharpenIntensityLabel}
              type="range"
              min={0}
              max={100}
              value={sharpenPercent}
              onChange={(e) => onChangeSharpenPercent(Number(e.target.value))}
              className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-emerald-500"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
