import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __TOPAZ_BOOTED__?: boolean;
    __topazRecoverBoot?: () => void;
  }
}

async function clearStudioCachesAndSw(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistrations) {
      const regs = await navigator.serviceWorker.getRegistrations();
      if (regs.length > 0) {
        await Promise.all(regs.map((r) => r.unregister()));
      }
    }
  } catch {
    // Ignore SW cleanup errors in restricted webviews
  }
  try {
    if ('caches' in window) {
      const keys = await window.caches.keys();
      if (keys.length > 0) {
        await Promise.all(keys.map((key) => window.caches.delete(key)));
      }
    }
  } catch {
    // Ignore cache cleanup errors
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    window.__topazRecoverBoot?.();
  });
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected render error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Studio UI boundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#09090B] text-zinc-100 px-6 text-center space-y-4">
          <div className="text-lg font-bold text-amber-400">topazedent.hup</div>
          <p className="max-w-md text-sm text-zinc-300 leading-relaxed">
            حدث خطأ مؤقت في عرض الواجهة. اضغط لتنظيف الكاش وتحميل أحدث نسخة من الاستوديو.
            <br />
            Reload to load the latest studio interface cleanly.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-zinc-100 hover:bg-zinc-800 cursor-pointer"
            >
              إعادة المحاولة بدون مسح · Retry View
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  window.localStorage.removeItem('topazedent_theme_v1');
                } catch {
                  // ignore
                }
                void clearStudioCachesAndSw().finally(() => {
                  const u = new URL(window.location.href);
                  u.searchParams.set('_r', String(Date.now()));
                  window.location.replace(u.toString());
                });
              }}
              className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-amber-400 cursor-pointer"
            >
              تحديث وإصلاح التطبيق · Reload Studio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

try {
  const rootEl = document.getElementById('root');
  if (!rootEl) {
    throw new Error('Root element missing');
  }
  createRoot(rootEl).render(
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>,
  );
  window.__TOPAZ_BOOTED__ = true;
} catch (err) {
  console.error('Fatal mount error:', err);
  window.__topazRecoverBoot?.();
}
