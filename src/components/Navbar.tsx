import type { StudioView } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';

interface NavbarProps {
  t: TranslationBundle;
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
}

export function Navbar({ t, activeView, onSelectView }: NavbarProps) {
  const navItems: Array<{ view: StudioView; label: string; accent?: boolean }> = [
    { view: 'home', label: t.navHome },
    { view: 'edit-studio', label: t.navEditStudio, accent: true },
    { view: 'ultra-10x', label: t.navUltra10x, accent: true },
    { view: 'topaz-studio', label: t.navTopazStudio, accent: true },
    { view: 'ai-upscale', label: t.navAiUpscale, accent: true },
    { view: 'cloud-queue', label: t.navCloudQueue, accent: true },
    { view: 'reels', label: t.navReels, accent: true },
    { view: 'submit', label: t.navSubmit },
    { view: 'results', label: t.navTrack },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#09090B]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
        <a
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            onSelectView('home');
          }}
          className="font-display text-lg font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0"
        >
          {t.brandName}
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden lg:flex items-center gap-5 text-sm font-medium text-zinc-400"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.view;
            return (
              <a
                key={item.view}
                href={`#${item.view}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  onSelectView(item.view);
                }}
                className={`transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'text-amber-400 font-semibold'
                    : item.accent
                      ? 'text-amber-300/90 hover:text-amber-300'
                      : 'hover:text-zinc-100'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => onSelectView('submit')}
            className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 cursor-pointer"
          >
            {t.navCta}
          </button>
        </div>
      </div>
    </header>
  );
}
