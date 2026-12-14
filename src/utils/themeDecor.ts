import type {
  CornerStyleId,
  DecorPatternId,
  FontStyleId,
  GlowLevel,
  NeonColorId,
  StudioThemeConfig,
} from '../types/studio';

export const DEFAULT_THEME_CONFIG: StudioThemeConfig = {
  neon: 'amber',
  font: 'outfit',
  decor: 'aurora',
  glow: 'subtle',
  corners: 'rounded',
};

export const NEON_PRESETS: Array<{
  id: NeonColorId;
  name: string;
  hex: string;
}> = [
  { id: 'amber', name: 'Amber Gold', hex: '#f59e0b' },
  { id: 'cyan', name: 'Cyber Cyan', hex: '#06b6d4' },
  { id: 'violet', name: 'Hyper Violet', hex: '#a855f7' },
  { id: 'emerald', name: 'Matrix Emerald', hex: '#10b981' },
  { id: 'rose', name: 'Crimson Neon', hex: '#f43f5e' },
  { id: 'blue', name: 'Electric Blue', hex: '#3b82f6' },
];

export const FONT_PRESETS: Array<{
  id: FontStyleId;
  name: string;
  sample: string;
  familyCss: string;
}> = [
  {
    id: 'outfit',
    name: 'Outfit Studio',
    sample: 'Clean Cinema Display',
    familyCss: '"Outfit", sans-serif',
  },
  {
    id: 'grotesk',
    name: 'Space Grotesk',
    sample: 'Tech Editorial Sharp',
    familyCss: '"Space Grotesk", sans-serif',
  },
  {
    id: 'syne',
    name: 'Syne Bold',
    sample: 'Avant-Garde Studio',
    familyCss: '"Syne", sans-serif',
  },
  {
    id: 'orbitron',
    name: 'Orbitron HUD',
    sample: '8K Cyber Neon',
    familyCss: '"Orbitron", sans-serif',
  },
  {
    id: 'cairo',
    name: 'Cairo Modern',
    sample: 'عربي & English',
    familyCss: '"Cairo", sans-serif',
  },
];

export const DECOR_PRESETS: Array<{ id: DecorPatternId; name: string }> = [
  { id: 'aurora', name: 'Neon Aurora Halo' },
  { id: 'grid', name: 'Studio Blueprint Grid' },
  { id: 'scanlines', name: 'Cinema Scanlines' },
  { id: 'clean', name: 'Pure Obsidian' },
];

export const GLOW_PRESETS: Array<{ id: GlowLevel; name: string }> = [
  { id: 'matte', name: 'Matte Flat' },
  { id: 'subtle', name: 'Subtle Glow' },
  { id: 'vivid', name: 'Vivid Neon' },
];

export const CORNER_PRESETS: Array<{ id: CornerStyleId; name: string }> = [
  { id: 'rounded', name: 'Balanced Curves' },
  { id: 'sharp', name: 'Sharp Precision' },
  { id: 'cinema', name: 'Cinema Frames' },
];

const VALID_NEONS = new Set<NeonColorId>(NEON_PRESETS.map((p) => p.id));
const VALID_FONTS = new Set<FontStyleId>(FONT_PRESETS.map((p) => p.id));
const VALID_DECORS = new Set<DecorPatternId>(DECOR_PRESETS.map((p) => p.id));
const VALID_GLOWS = new Set<GlowLevel>(GLOW_PRESETS.map((p) => p.id));
const VALID_CORNERS = new Set<CornerStyleId>(CORNER_PRESETS.map((p) => p.id));

export function sanitizeThemeConfig(raw: unknown): StudioThemeConfig {
  const input =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const neon = VALID_NEONS.has(input.neon as NeonColorId)
    ? (input.neon as NeonColorId)
    : DEFAULT_THEME_CONFIG.neon;
  const font = VALID_FONTS.has(input.font as FontStyleId)
    ? (input.font as FontStyleId)
    : DEFAULT_THEME_CONFIG.font;
  const decor = VALID_DECORS.has(input.decor as DecorPatternId)
    ? (input.decor as DecorPatternId)
    : DEFAULT_THEME_CONFIG.decor;
  const glow = VALID_GLOWS.has(input.glow as GlowLevel)
    ? (input.glow as GlowLevel)
    : DEFAULT_THEME_CONFIG.glow;
  const corners = VALID_CORNERS.has(input.corners as CornerStyleId)
    ? (input.corners as CornerStyleId)
    : DEFAULT_THEME_CONFIG.corners;

  return { neon, font, decor, glow, corners };
}

export function applyThemeToDocument(theme: StudioThemeConfig): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.neon = theme.neon;
  root.dataset.font = theme.font;
  root.dataset.decor = theme.decor;
  root.dataset.glow = theme.glow;
  root.dataset.corners = theme.corners;
}
