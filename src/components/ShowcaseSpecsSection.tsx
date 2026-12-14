import { useEffect, useRef, useState } from 'react';
import { Pause, Play, SlidersHorizontal } from 'lucide-react';
import type { TranslationBundle } from '../utils/i18n';

const SAMPLE_VIDEO_SRC = './assets/aistudio/VID_20261128_150320_a4a0b44e.mp4';

interface ShowcaseSpecsSectionProps {
  t: TranslationBundle;
}

export function ShowcaseSpecsSection({ t }: ShowcaseSpecsSectionProps) {
  const beforeVideoRef = useRef<HTMLVideoElement | null>(null);
  const afterVideoRef = useRef<HTMLVideoElement | null>(null);

  const [splitPercent, setSplitPercent] = useState(50);
  const [isPlaying, setIsPlaying] = useState(true);
  const [videoError, setVideoError] = useState(false);
  const [afterReady, setAfterReady] = useState(false);

  // Keep Before and After video playback synchronized only while playing
  useEffect(() => {
    if (!afterReady || !isPlaying) return;
    const before = beforeVideoRef.current;
    const after = afterVideoRef.current;
    if (!before || !after) return;

    const syncInterval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Math.abs(before.currentTime - after.currentTime) > 0.14) {
        before.currentTime = after.currentTime;
      }
    }, 600);

    return () => window.clearInterval(syncInterval);
  }, [afterReady, isPlaying]);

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

  return (
    <>
      <section id="before-after" className="border-b border-zinc-800/80 bg-[#09090B]">
        <div className="mx-auto max-w-6xl px-6 py-16">
          <div className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
                {t.baTitle}
              </h2>
              <p className="text-sm leading-relaxed text-zinc-400">
                {t.baSubtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
                onClick={togglePlayback}
                aria-label={isPlaying ? 'Pause comparison video' : 'Play comparison video'}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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

          <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-4 sm:p-5 space-y-4">
            <div className="relative mx-auto aspect-square w-full max-w-[540px] overflow-hidden rounded-xl border border-zinc-800 bg-black">
              {videoError ? (
                <div className="flex h-full w-full items-center justify-center text-sm text-zinc-400">
                  Preview video could not be loaded.
                </div>
              ) : (
                <>
                  {/* Base layer: After (Enhanced Full Clarity) */}
                  <video
                    ref={afterVideoRef}
                    src={SAMPLE_VIDEO_SRC}
                    autoPlay
                    loop
                    muted
                    playsInline
                    preload="metadata"
                    onLoadedData={() => setAfterReady(true)}
                    onError={() => setVideoError(true)}
                    className="h-full w-full object-contain"
                  />

                  {/* Top clipped layer: Before (Raw / Soft Unenhanced Preview — attaches after base caches) */}
                  {afterReady ? (
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{
                        clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
                      }}
                    >
                      <video
                        ref={beforeVideoRef}
                        src={SAMPLE_VIDEO_SRC}
                        autoPlay={isPlaying}
                        loop
                        muted
                        playsInline
                        preload="auto"
                        style={{
                          filter: 'blur(2px) contrast(0.9) saturate(0.84) brightness(0.93)',
                        }}
                        className="h-full w-full object-contain"
                      />
                    </div>
                  ) : null}

                  {/* Vertical divider line */}
                  {splitPercent > 0 && splitPercent < 100 ? (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.7)]"
                      style={{ left: `${splitPercent}%` }}
                    >
                      <div className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-amber-300 bg-zinc-950/90 text-amber-400">
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                      </div>
                    </div>
                  ) : null}

                  {/* Clean unboxed comparison labels */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 via-black/30 to-transparent px-4 py-3 text-xs font-medium">
                    <span className="text-zinc-300">{t.baBeforeLabel}</span>
                    <span className="text-amber-300">{t.baAfterLabel}</span>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center gap-4 px-1">
              <label
                htmlFor="before-after-slider"
                className="text-xs font-medium text-zinc-400 whitespace-nowrap"
              >
                Comparison Split
              </label>
              <input
                id="before-after-slider"
                type="range"
                min={0}
                max={100}
                value={splitPercent}
                onChange={(e) => setSplitPercent(Number(e.target.value))}
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-800 accent-amber-500"
              />
              <span className="font-mono text-xs tabular-nums text-zinc-300 w-10 text-right">
                {splitPercent}%
              </span>
            </div>
          </div>
        </div>
      </section>

      <section id="workflow" className="border-b border-zinc-800/80 bg-[#09090B]">
        <div className="mx-auto max-w-6xl px-6 py-16">
          <div className="mb-10 max-w-2xl space-y-2">
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              How Manual Enhancement Works
            </h2>
            <p className="text-sm text-zinc-400">
              Instead of automated presets, a real specialist downloads your raw
              video, enhances it manually according to your Sharpen percentage,
              and sends back the full-quality master.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-6 space-y-3">
              <div className="font-mono text-xs font-semibold text-amber-400">
                01. Submit Raw Video
              </div>
              <h3 className="font-display text-lg font-bold text-zinc-100">
                Daily Intake 18:00 — 20:00
              </h3>
              <p className="text-sm leading-relaxed text-zinc-400">
                Sign in once, upload any video resolution up to 8K, and choose
                your exact Sharpen percentage — no extra codes needed.
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-6 space-y-3">
              <div className="font-mono text-xs font-semibold text-amber-400">
                02. Manual Restoration
              </div>
              <h3 className="font-display text-lg font-bold text-zinc-100">
                10-Minute Minimum Wait Lock
              </h3>
              <p className="text-sm leading-relaxed text-zinc-400">
                The specialist retrieves your original file, performs manual
                color and sharpness work, while results stay hidden for at least
                10 minutes.
              </p>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-6 space-y-3">
              <div className="font-mono text-xs font-semibold text-amber-400">
                03. Full-Quality Delivery
              </div>
              <h3 className="font-display text-lg font-bold text-zinc-100">
                Delivered Straight to Your Account
              </h3>
              <p className="text-sm leading-relaxed text-zinc-400">
                Once at least 10 minutes have elapsed and the enhanced file is
                uploaded, unlock and download the full uncompressed video inside
                your account.
              </p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
