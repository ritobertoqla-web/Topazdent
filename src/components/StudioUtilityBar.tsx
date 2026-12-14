import { Check, Crown, Globe, Palette, Share2, User, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SupportedLanguage, UserProfilePublic } from '../types/studio';
import { LANGUAGE_OPTIONS, type TranslationBundle } from '../utils/i18n';
import { shareAppLink } from '../utils/shareApp';
import { buildShareableAppUrl } from '../utils/studioRules';
import { PWAInstallButton } from './PWAInstallButton';

interface StudioUtilityBarProps {
  lang: SupportedLanguage;
  onChangeLang: (lang: SupportedLanguage) => void;
  t: TranslationBundle;
  currentUser: UserProfilePublic | null;
  onOpenAccount: () => void;
  onOpenDecor: () => void;
  onOpenDownload: () => void;
  presenceStats?: {
    onlineCount: number;
    totalUsersCount: number;
  } | null;
}

export function StudioUtilityBar({
  lang,
  onChangeLang,
  t,
  currentUser,
  onOpenAccount,
  onOpenDecor,
  onOpenDownload,
  presenceStats,
}: StudioUtilityBarProps) {
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'shared'>(
    'idle',
  );

  const [avatarFailed, setAvatarFailed] = useState(false);

  const [serverPublicUrl, setServerPublicUrl] = useState('');
  const [manualShareUrl, setManualShareUrl] = useState('');

  useEffect(() => {
    setAvatarFailed(false);
  }, [currentUser?.avatarUrl]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.location.protocol === 'file:') return;
    let active = true;
    fetch('/api/public-url', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { publicUrl?: string } | null) => {
        if (active && data?.publicUrl) {
          setServerPublicUrl(data.publicUrl);
        }
      })
      .catch(() => {
        // Fallback to window origin
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleShareOrCopy() {
    const isFileProtocol = window.location.protocol === 'file:';
    const isLocalOrDev =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname.startsWith('ais-dev-');
    const localUrl = isFileProtocol
      ? ''
      : buildShareableAppUrl(window.location.origin, window.location.pathname || '/') ||
        window.location.href;
    const activeHash =
      window.location.hash && window.location.hash !== '#home'
        ? window.location.hash
        : '';
    const baseUrl =
      isLocalOrDev && serverPublicUrl
        ? serverPublicUrl
        : localUrl || serverPublicUrl;
    const shareUrl = baseUrl ? `${baseUrl}${activeHash}` : '';
    if (!shareUrl) {
      onOpenDownload();
      return;
    }
    const outcome = await shareAppLink({
      url: shareUrl,
      title: 'topazedent.hup — Manual 8K Video Enhancement Studio',
      text: 'Send raw videos up to 8K for manual quality enhancement on topazedent.hup:',
    });
    if (outcome === 'copied' || outcome === 'shared') {
      setManualShareUrl('');
      setShareState(outcome);
      window.setTimeout(() => setShareState('idle'), 2400);
    } else {
      setManualShareUrl(shareUrl);
    }
  }

  return (
    <div className="border-b border-zinc-800/60 bg-[#0C0C0F]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenAccount}
            className="flex items-center gap-2.5 rounded-lg border border-zinc-800 bg-[#111114] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-700 hover:bg-zinc-900 transition-colors cursor-pointer"
          >
            {currentUser?.avatarUrl && !avatarFailed ? (
              <img
                key={currentUser.avatarUrl}
                src={currentUser.avatarUrl}
                alt={currentUser.displayName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="h-5 w-5 rounded-full object-cover"
              />
            ) : (
              <User className="h-3.5 w-3.5 text-amber-400" />
            )}
            <span>
              {currentUser ? currentUser.displayName : t.accountSignInBtn}
            </span>
            {currentUser?.isVip ? (
              <span className="inline-flex items-center gap-1 text-amber-400 font-semibold">
                <Crown className="h-3.5 w-3.5" />
                <span>VIP</span>
              </span>
            ) : null}
          </button>

          <div
            data-testid="live-users-counter"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-zinc-200"
          >
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse"
              />
              <span
                data-testid="live-online-count"
                dir="ltr"
                className="font-mono font-bold tabular-nums text-emerald-300"
              >
                {presenceStats ? presenceStats.onlineCount.toLocaleString() : '—'}
              </span>
              <span>{t.liveUsersOnlineLabel}</span>
            </span>
            <span aria-hidden="true" className="text-zinc-600">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <Users className="h-3.5 w-3.5 text-amber-400" />
              <span
                data-testid="live-total-users-count"
                dir="ltr"
                className="font-mono font-semibold tabular-nums text-zinc-100"
              >
                {presenceStats
                  ? presenceStats.totalUsersCount.toLocaleString()
                  : '—'}
              </span>
              <span className="text-zinc-400">{t.liveUsersTotalLabel}</span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <PWAInstallButton t={t} onOpenDownloadSection={onOpenDownload} />

          <button
            type="button"
            onClick={() => void handleShareOrCopy()}
            className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-[#111114] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-amber-500/60 hover:bg-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {shareState !== 'idle' ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Share2 className="h-3.5 w-3.5 text-amber-400" />
            )}
            <span>
              {shareState === 'copied'
                ? t.shareAppCopied
                : shareState === 'shared'
                  ? t.shareAppShared
                  : t.shareAppBtn}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenDecor}
            className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-[#111114] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-amber-500/60 hover:bg-zinc-900 transition-colors cursor-pointer"
          >
            <Palette className="h-3.5 w-3.5 text-amber-400" />
            <span>{t.customizeBtn}</span>
          </button>

          <div className="flex items-center gap-2">
            <Globe className="h-3.5 w-3.5 text-zinc-400" />
            <label
              htmlFor="language-selector"
              className="text-xs text-zinc-400 whitespace-nowrap"
            >
              {t.languageLabel}
            </label>
            <select
              id="language-selector"
              value={lang}
              onChange={(e) => onChangeLang(e.target.value as SupportedLanguage)}
              className="rounded-lg border border-zinc-800 bg-[#111114] px-2.5 py-1.5 text-xs font-medium text-zinc-100 focus:border-amber-500 focus:outline-none cursor-pointer"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {manualShareUrl ? (
        <div
          data-testid="utility-manual-share-bar"
          className="border-t border-zinc-800/80 bg-[#09090B] px-6 py-2.5"
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-amber-300 shrink-0">
              {t.shareCardTitle}:
            </span>
            <input
              type="text"
              readOnly
              dir="ltr"
              value={manualShareUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-[200px] flex-1 rounded-lg border border-zinc-800 bg-[#111114] px-3 py-1.5 font-mono text-xs text-zinc-200 focus:border-amber-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setManualShareUrl('')}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 cursor-pointer"
            >
              ×
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
