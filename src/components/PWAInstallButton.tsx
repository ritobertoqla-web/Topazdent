import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useState } from 'react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import type { TranslationBundle } from '../utils/i18n';

interface PWAInstallButtonProps {
  t: TranslationBundle;
  onOpenDownloadSection?: () => void;
}

export function PWAInstallButton({
  t,
  onOpenDownloadSection,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="flex items-center gap-2 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" />
        <span>{t.installBtnHeader}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-[#111114] px-3 py-1.5 text-xs font-medium text-amber-300 hover:border-amber-500 hover:bg-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Smartphone className="h-3.5 w-3.5" />
          <span>{t.installBtnIOS}</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-[#111114] p-6 shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <h3
                  id="ios-install-title"
                  className="font-display text-lg font-bold text-zinc-100"
                >
                  {t.appAndroidGuideTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close installation guide"
                  className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm text-zinc-300">
                <li className="rounded-lg border border-zinc-800 bg-[#09090B] p-3">
                  1. {t.appIOSStep1}
                </li>
                <li className="rounded-lg border border-zinc-800 bg-[#09090B] p-3">
                  2. {t.appIOSStep2}
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
              >
                {t.customizeDoneBtn}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        if (onOpenDownloadSection) {
          onOpenDownloadSection();
        } else {
          document
            .getElementById('download-app')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }}
      className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-[#111114] px-3 py-1.5 text-xs font-medium text-amber-300 hover:border-amber-500 hover:bg-zinc-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <Download className="h-3.5 w-3.5 text-amber-400" />
      <span>{t.navApps}</span>
    </button>
  );
}

export function OfflineIndicator({ t }: { t: TranslationBundle }) {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 shadow-lg"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>{t.offlineBanner}</span>
    </div>
  );
}
