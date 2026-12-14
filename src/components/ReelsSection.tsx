import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Film,
  Heart,
  RefreshCw,
  Share2,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ReelItem, ReelPresetSnapshot } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import { formatBytes } from '../utils/studioRules';
import { copyTextReliable, shareAppLink } from '../utils/shareApp';
import {
  buildReelSettingsText,
  getOrCreateAnonymousViewerId,
} from '../utils/reelsHelper';

interface ReelsSectionProps {
  t: TranslationBundle;
  onOpenTopaz: () => void;
  onOpenAiUpscale: () => void;
  onApplyReelSettings: (snapshot: ReelPresetSnapshot) => void;
}

export function ReelsSection({
  t,
  onOpenTopaz,
  onOpenAiUpscale,
  onApplyReelSettings,
}: ReelsSectionProps) {
  const [viewerId] = useState<string>(() => getOrCreateAnonymousViewerId());
  const [reels, setReels] = useState<ReelItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState<string | null>(null);

  const loadReels = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(
        `/api/reels?viewerId=${encodeURIComponent(viewerId)}`,
        { cache: 'no-store' },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not load Reels showcase.');
      }
      setReels(Array.isArray(data.reels) ? data.reels : []);
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to fetch Reels showcase.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [viewerId]);

  useEffect(() => {
    void loadReels();
  }, [loadReels]);

  async function handleToggleLike(reel: ReelItem) {
    try {
      const res = await fetch(`/api/reels/${encodeURIComponent(reel.id)}/like`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-viewer-id': viewerId,
        },
        body: JSON.stringify({ viewerId }),
      });
      const data = await res.json();
      if (res.ok && data.reel) {
        setReels((prev) =>
          prev.map((item) => (item.id === reel.id ? data.reel : item)),
        );
      }
    } catch {
      // Ignore transient failure
    }
  }

  async function handleShareReel(reel: ReelItem) {
    const base =
      typeof window !== 'undefined'
        ? `${window.location.origin}/#reels`
        : '';
    const outcome = await shareAppLink({
      url: base,
      title: `${reel.title} — topazedent.hup`,
      text: `${reel.qualityLabel} showcase reel on topazedent.hup`,
    });
    if (outcome === 'copied' || outcome === 'shared') {
      setSharedId(reel.id);
      window.setTimeout(() => setSharedId(null), 2200);
    }
  }

  async function handleCopyQualitySettings(reel: ReelItem) {
    const ok = await copyTextReliable(buildReelSettingsText(reel));
    if (ok) {
      setCopiedId(reel.id);
      window.setTimeout(() => setCopiedId(null), 2200);
    }
  }

  async function handleDeleteReel(reelId: string) {
    try {
      const res = await fetch(
        `/api/reels/${encodeURIComponent(reelId)}?viewerId=${encodeURIComponent(viewerId)}`,
        {
          method: 'DELETE',
          headers: { 'x-viewer-id': viewerId },
        },
      );
      if (res.ok) {
        setReels((prev) => prev.filter((item) => item.id !== reelId));
      }
    } catch {
      // Ignore error
    }
  }

  return (
    <section
      id="reels"
      data-testid="reels-section"
      className="border-b border-zinc-800/80 bg-[#09090B]"
    >
      <div className="mx-auto max-w-6xl px-6 py-14 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-3xl space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <Film className="h-4 w-4 shrink-0" />
              <span>Real Output Showcase · 1-Click Quality &amp; Settings Sharing</span>
            </div>
            <h2 className="font-display text-2xl font-bold text-zinc-50 sm:text-3xl">
              {t.reelsTitle}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-400">
              {t.reelsSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="reels-refresh-btn"
              onClick={() => void loadReels()}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>{t.cloudQueueRefreshBtn}</span>
            </button>
            <button
              type="button"
              onClick={onOpenTopaz}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>{t.reelsEmptyTopazCta}</span>
            </button>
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

        {isLoading ? (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="h-80 rounded-2xl border border-zinc-800 bg-[#111114] animate-pulse"
              />
            ))}
          </div>
        ) : reels.length === 0 ? (
          <div
            data-testid="reels-empty-state"
            className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-[#111114] p-8 text-center space-y-4"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950">
              <Film className="h-6 w-6 text-amber-400" />
            </div>
            <div className="max-w-lg space-y-1.5">
              <h3 className="font-display text-lg font-bold text-zinc-100">
                {t.reelsEmptyTitle}
              </h3>
              <p className="text-xs leading-relaxed text-zinc-400">
                {t.reelsEmptyDesc}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onOpenTopaz}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
              >
                <Sliders className="h-3.5 w-3.5" />
                <span>{t.reelsEmptyTopazCta}</span>
              </button>
              <button
                type="button"
                onClick={onOpenAiUpscale}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                <span>{t.reelsEmptyAiCta}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {reels.map((reel) => (
              <article
                key={reel.id}
                data-testid={`reel-card-${reel.id}`}
                className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-[#111114] overflow-hidden"
              >
                <div className="aspect-video w-full bg-black">
                  <video
                    src={`/api/reels/${encodeURIComponent(reel.id)}/stream`}
                    controls
                    playsInline
                    preload="metadata"
                    className="h-full w-full object-contain"
                  />
                </div>

                <div className="p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <h3 className="truncate font-display text-base font-bold text-zinc-100">
                        {reel.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                        <span className="font-medium text-zinc-200">{reel.authorName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(reel.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-amber-300">
                        {reel.qualityLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteReel(reel.id)}
                        aria-label={`Remove reel ${reel.title}`}
                        className="rounded-md border border-zinc-800 p-1.5 text-zinc-500 hover:border-rose-500/40 hover:text-rose-300 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-zinc-800/80 bg-zinc-950 px-3 py-2 font-mono text-[11px] leading-relaxed text-zinc-300">
                    <div>{reel.settingsSnapshot.qualitySummary}</div>
                    <div className="mt-1 text-zinc-500 tabular-nums">
                      {reel.width && reel.height ? `${reel.width}×${reel.height}` : reel.qualityLabel}
                      {reel.fps ? ` · ${reel.fps}fps CFR` : ''}
                      {` · ${formatBytes(reel.sizeBytes)}`}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      data-testid={`reel-like-btn-${reel.id}`}
                      onClick={() => void handleToggleLike(reel)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        reel.likedByViewer
                          ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
                      }`}
                    >
                      <Heart
                        className={`h-3.5 w-3.5 ${reel.likedByViewer ? 'fill-rose-400 text-rose-400' : ''}`}
                      />
                      <span>{reel.likedByViewer ? t.likedBtn : t.likeBtn}</span>
                      <span className="font-mono tabular-nums">({reel.likesCount})</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`reel-share-btn-${reel.id}`}
                      onClick={() => void handleShareReel(reel)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      {sharedId === reel.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Share2 className="h-3.5 w-3.5 text-amber-400" />
                      )}
                      <span>
                        {sharedId === reel.id ? t.reelLinkCopied : t.shareReelBtn}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid={`reel-copy-settings-btn-${reel.id}`}
                      onClick={() => void handleCopyQualitySettings(reel)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 transition-colors cursor-pointer"
                    >
                      {copiedId === reel.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-amber-400" />
                      )}
                      <span>
                        {copiedId === reel.id
                          ? t.settingsCopiedBtn
                          : t.copyQualitySettingsBtn}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-testid={`reel-apply-settings-btn-${reel.id}`}
                      onClick={() => {
                        onApplyReelSettings(reel.settingsSnapshot);
                        setAppliedId(reel.id);
                        window.setTimeout(() => setAppliedId(null), 2000);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
                    >
                      <Sliders className="h-3.5 w-3.5" />
                      <span>
                        {appliedId === reel.id
                          ? t.settingsAppliedNotice
                          : t.applySettingsBtn}
                      </span>
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
