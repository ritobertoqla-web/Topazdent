import { useState } from 'react';
import { Clock, Film, ShieldCheck } from 'lucide-react';
import type { IntakeWindowStatus } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';

interface HeroSectionProps {
  t: TranslationBundle;
  intake: IntakeWindowStatus | null;
  studioClock: string;
  onStartUpload: () => void;
  onOpenEditStudio: () => void;
  onOpenUltra10x: () => void;
  onOpenTopaz: () => void;
  onOpenAiUpscale: () => void;
  onOpenReels: () => void;
  onOpenReserve: () => void;
  onOpenTracking: () => void;
}

export function HeroSection({
  t,
  intake,
  studioClock,
  onStartUpload,
  onOpenEditStudio,
  onOpenUltra10x,
  onOpenTopaz,
  onOpenAiUpscale,
  onOpenReels,
  onOpenReserve,
  onOpenTracking,
}: HeroSectionProps) {
  const [heroMediaFailed, setHeroMediaFailed] = useState(false);

  const isOpen = intake ? intake.isOpen : true;
  const countdownText = intake?.formattedTransition ?? '24/7';

  return (
    <section id="top" className="border-b border-zinc-800/80 bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-6 py-14 lg:py-20">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
          <div className="flex flex-col justify-between gap-8 lg:col-span-6">
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span>{t.heroKicker}</span>
              </div>

              <h1
                className="font-display text-3xl font-extrabold leading-tight tracking-tight text-zinc-50 sm:text-5xl"
                style={{ textWrap: 'balance' }}
              >
                {t.heroTitle}
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-zinc-400">
                {t.heroLead}
              </p>
            </div>

            <div className="space-y-6">
              <div className="rounded-xl border border-zinc-800 bg-[#111114] p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Clock className="h-5 w-5 text-amber-400 shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">
                        {isOpen ? t.heroWindowOpen : t.heroWindowClosed}
                      </div>
                      <div className="mt-0.5 text-xs text-zinc-400">
                        {t.heroIntakeHours}
                        {studioClock ? (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span
                              dir="ltr"
                              className="font-mono tabular-nums text-zinc-300"
                            >
                              {studioClock.slice(0, 5)}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="text-right">
                    {intake?.reason === 'override_open' ? (
                      <span className="font-mono text-xs font-medium text-emerald-400">
                        Open Worldwide Now
                      </span>
                    ) : intake?.reason === 'override_closed' ? (
                      <span className="font-mono text-xs font-medium text-rose-400">
                        Temporarily Paused
                      </span>
                    ) : (
                      <div>
                        <div className="text-[11px] text-zinc-400">
                          {isOpen ? 'Window closes in' : 'Window opens in'}
                        </div>
                        <div
                          dir="ltr"
                          className="font-mono text-lg font-semibold tabular-nums text-amber-400"
                        >
                          {countdownText}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  data-testid="hero-edit-studio-cta"
                  onClick={onOpenEditStudio}
                  className="rounded-lg border border-amber-400/70 bg-amber-500/20 px-4 py-2.5 text-xs sm:text-sm font-bold text-amber-200 hover:bg-amber-500/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.heroEditStudioCta}
                </button>
                <button
                  type="button"
                  data-testid="hero-ultra10x-cta"
                  onClick={onOpenUltra10x}
                  className="rounded-lg bg-amber-500 px-4 py-2.5 text-xs sm:text-sm font-bold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.heroUltra10xCta}
                </button>
                <button
                  type="button"
                  data-testid="hero-topaz-cta"
                  onClick={onOpenTopaz}
                  className="rounded-lg border border-amber-500/60 bg-amber-500/15 px-4 py-2.5 text-xs sm:text-sm font-semibold text-amber-300 hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.heroTopazCta}
                </button>
                <button
                  type="button"
                  data-testid="hero-ai-upscale-cta"
                  onClick={onOpenAiUpscale}
                  className="rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-4 py-2.5 text-xs sm:text-sm font-semibold text-emerald-300 hover:bg-emerald-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.heroAiUpscaleCta}
                </button>
                <button
                  type="button"
                  data-testid="hero-reels-cta"
                  onClick={onOpenReels}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs sm:text-sm font-medium text-zinc-100 hover:border-amber-500/50 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.heroReelsCta}
                </button>
                <button
                  type="button"
                  onClick={onStartUpload}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs sm:text-sm font-semibold text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.heroSubmitCta}
                </button>
                <button
                  type="button"
                  onClick={onOpenReserve}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs sm:text-sm font-medium text-zinc-100 hover:border-zinc-500 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.heroReserveCta}
                </button>
                <button
                  type="button"
                  onClick={onOpenTracking}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-xs sm:text-sm font-medium text-zinc-100 hover:border-zinc-500 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.heroTrackCta}
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-full min-h-[320px] overflow-hidden rounded-2xl border border-zinc-800 bg-[#111114]">
              {!heroMediaFailed ? (
                <video
                  src="./assets/aistudio/VID_20261128_150320_a4a0b44e.mp4"
                  autoPlay
                  loop
                  muted
                  playsInline
                  onError={() => setHeroMediaFailed(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full min-h-[320px] flex-col items-center justify-center bg-gradient-to-br from-zinc-900 to-zinc-950 p-8 text-center">
                  <Film className="mb-3 h-10 w-10 text-amber-400" />
                  <p className="font-display text-lg font-semibold text-zinc-200">
                    8K Cinema Color &amp; Mastering Suite
                  </p>
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-4 p-5 text-xs text-zinc-200">
                <span className="font-medium">
                  Frame-by-frame manual restoration with lossless delivery
                </span>
                <span dir="ltr" className="font-mono tabular-nums text-amber-300">
                  7680 × 4320 · 8K
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Full-width KPI strip below hero split */}
        <div className="mt-10 grid grid-cols-2 gap-4 border-t border-zinc-800/80 pt-8 md:grid-cols-4">
          <div className="space-y-1">
            <div className="text-xs text-zinc-400">{t.kpiMaxRes}</div>
            <div dir="ltr" className="font-mono text-xl font-semibold tabular-nums text-zinc-100">
              8K RAW / UHD
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-zinc-400">{t.kpiWindow}</div>
            <div dir="ltr" className="font-mono text-xl font-semibold tabular-nums text-amber-400">
              {intake?.reason === 'override_open' ? '24/7 Open' : '18:00 — 20:00'}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-zinc-400">{t.kpiWait}</div>
            <div className="font-display text-xl font-semibold text-zinc-100">
              Instant
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs text-zinc-400">
              <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
              <span>{t.kpiOutput}</span>
            </div>
            <div className="font-display text-xl font-semibold text-zinc-100">
              <span dir="ltr" className="font-mono tabular-nums">100%</span> Full Quality
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
