import { Palette, RotateCcw, Sparkles, X } from 'lucide-react';
import type { StudioThemeConfig } from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import {
  CORNER_PRESETS,
  DECOR_PRESETS,
  DEFAULT_THEME_CONFIG,
  FONT_PRESETS,
  GLOW_PRESETS,
  NEON_PRESETS,
} from '../utils/themeDecor';

interface ThemeDecorModalProps {
  isOpen: boolean;
  onClose: () => void;
  t: TranslationBundle;
  theme: StudioThemeConfig;
  onChangeTheme: (next: StudioThemeConfig) => void;
}

export function ThemeDecorModal({
  isOpen,
  onClose,
  t,
  theme,
  onChangeTheme,
}: ThemeDecorModalProps) {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.customizeTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-800 bg-[#111114] p-6 sm:p-7 shadow-2xl space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900">
              <Palette className="h-5 w-5 text-amber-400" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-zinc-50">
                {t.customizeTitle}
              </h2>
              <p className="text-xs text-zinc-400">{t.customizeSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Customization Studio"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 1. Colored Neon Swatches */}
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            <span>{t.customizeNeonLabel}</span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {NEON_PRESETS.map((preset) => {
              const active = theme.neon === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`neon-option-${preset.id}`}
                  onClick={() => onChangeTheme({ ...theme, neon: preset.id })}
                  className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition-all cursor-pointer ${
                    active
                      ? 'border-zinc-200 bg-zinc-900 text-zinc-50'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                  }`}
                  style={
                    active
                      ? {
                          borderColor: preset.hex,
                          boxShadow: `0 0 18px ${preset.hex}55`,
                        }
                      : undefined
                  }
                >
                  <span
                    className="h-4 w-4 shrink-0 rounded-full"
                    style={{
                      backgroundColor: preset.hex,
                      boxShadow: `0 0 10px ${preset.hex}`,
                    }}
                  />
                  <span className="truncate">{preset.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Font / Typography Selector */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-zinc-200">
            {t.customizeFontLabel}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {FONT_PRESETS.map((fontPreset) => {
              const active = theme.font === fontPreset.id;
              return (
                <button
                  key={fontPreset.id}
                  type="button"
                  data-testid={`font-option-${fontPreset.id}`}
                  onClick={() => onChangeTheme({ ...theme, font: fontPreset.id })}
                  className={`flex flex-col items-start gap-0.5 rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-amber-500 bg-amber-500/10 text-zinc-50'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  <span
                    className="text-sm font-bold"
                    style={{ fontFamily: fontPreset.familyCss }}
                  >
                    {fontPreset.name}
                  </span>
                  <span
                    className="text-xs text-zinc-400"
                    style={{ fontFamily: fontPreset.familyCss }}
                  >
                    {fontPreset.sample}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Background Decoration Pattern */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-zinc-200">
            {t.customizeDecorLabel}
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {DECOR_PRESETS.map((decor) => {
              const active = theme.decor === decor.id;
              return (
                <button
                  key={decor.id}
                  type="button"
                  data-testid={`decor-option-${decor.id}`}
                  onClick={() => onChangeTheme({ ...theme, decor: decor.id })}
                  className={`rounded-xl border px-3 py-2.5 text-center text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  {decor.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* 4. Glow Intensity & Frame Corners */}
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-zinc-200">
              {t.customizeGlowLabel}
            </div>
            <div className="flex flex-wrap gap-2">
              {GLOW_PRESETS.map((g) => {
                const active = theme.glow === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    data-testid={`glow-option-${g.id}`}
                    onClick={() => onChangeTheme({ ...theme, glow: g.id })}
                    className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {g.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-zinc-200">
              {t.customizeCornersLabel}
            </div>
            <div className="flex flex-wrap gap-2">
              {CORNER_PRESETS.map((c) => {
                const active = theme.corners === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    data-testid={`corner-option-${c.id}`}
                    onClick={() => onChangeTheme({ ...theme, corners: c.id })}
                    className={`flex-1 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-4">
          <button
            type="button"
            onClick={() => onChangeTheme(DEFAULT_THEME_CONFIG)}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t.customizeResetBtn}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-amber-500 px-5 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer"
          >
            {t.customizeDoneBtn}
          </button>
        </div>
      </div>
    </div>
  );
}
