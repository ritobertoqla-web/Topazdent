import {
  CalendarClock,
  Cloud,
  Crown,
  Download,
  Film,
  Home,
  MessageSquare,
  Scissors,
  Sliders,
  Sparkles,
  Upload,
  Users,
  Zap,
} from 'lucide-react';
import type { StudioView } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';

interface WorkspaceTabsBarProps {
  t: TranslationBundle;
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
}

export function WorkspaceTabsBar({
  t,
  activeView,
  onSelectView,
}: WorkspaceTabsBarProps) {
  const tabs: Array<{
    id: StudioView;
    label: string;
    icon: typeof Home;
  }> = [
    { id: 'home', label: t.navHome, icon: Home },
    { id: 'edit-studio', label: t.navEditStudio, icon: Scissors },
    { id: 'ultra-10x', label: t.navUltra10x, icon: Zap },
    { id: 'topaz-studio', label: t.navTopazStudio, icon: Sliders },
    { id: 'ai-upscale', label: t.navAiUpscale, icon: Sparkles },
    { id: 'cloud-queue', label: t.navCloudQueue, icon: Cloud },
    { id: 'reels', label: t.navReels, icon: Film },
    { id: 'submit', label: t.navSubmit, icon: Upload },
    { id: 'results', label: t.navTrack, icon: Film },
    { id: 'reserve', label: t.navReserve, icon: CalendarClock },
    { id: 'public-chat', label: t.navPublicChat, icon: Users },
    { id: 'community', label: t.navCommunity, icon: Crown },
    { id: 'chat', label: t.navChat, icon: MessageSquare },
    { id: 'app', label: t.navApps, icon: Download },
  ];

  return (
    <nav
      aria-label="Studio feature workspaces"
      className="border-b border-zinc-800/80 bg-[#0A0A0D]"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-1.5 px-4 sm:px-6 py-2.5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectView(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'border-amber-500/60 bg-amber-500 text-zinc-950'
                  : 'border-zinc-800 bg-[#111114] text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
