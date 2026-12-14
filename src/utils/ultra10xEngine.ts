import type {
  SmartHdrBlendPlan,
  TopazSettingsConfig,
  VideoSignalTelemetry,
} from '../types/studio';
import { DEFAULT_TOPAZ_SETTINGS } from './topazEngine';

/**
 * Resolves the target resolution for Ultra 10x Auto-Master:
 * - Standard HD/FHD/portrait sources -> crisp 4K UHD master
 * - High-res 2K/4K sources -> massive 8K UHD master
 */
export function resolveUltra10xTargetPreset(
  width?: number,
  height?: number,
): '4k_uhd' | '8k_uhd' {
  const maxDim = Math.max(Number(width) || 0, Number(height) || 0);
  const minDim = Math.min(Number(width) || 0, Number(height) || 0);
  if (maxDim >= 2560 || minDim >= 1440) {
    return '8k_uhd';
  }
  return '4k_uhd';
}

/**
 * Computes an adaptive dual-tone Smart HDR Blend FFmpeg filter graph strictly
 * in luminance space (0% hue/saturation shift):
 * - Lifts dark shadow pockets gently without washing out blacks
 * - Rolls off clipped specular highlights softly without greying white peaks
 * - Blends wide 13x13 local midtone micro-contrast cleanly to restore depth
 */
export function computeSmartHdrBlendPlan(
  stats: Pick<
    VideoSignalTelemetry,
    'avgLuma' | 'darkShadowPct' | 'clippedHighlightPct' | 'dynamicRange'
  >,
): SmartHdrBlendPlan {
  const avgLuma = Math.max(15, Math.min(240, Number(stats.avgLuma) || 110));
  const darkPct = Math.max(0, Math.min(100, Number(stats.darkShadowPct) || 0));
  const clipPct = Math.max(0, Math.min(100, Number(stats.clippedHighlightPct) || 0));
  const dynRange = Math.max(20, Math.min(255, Number(stats.dynamicRange) || 140));

  const underExposedNeed = avgLuma < 92 ? (92 - avgLuma) / 70 : 0;
  const shadowLift = Number(
    Math.max(0.14, Math.min(0.68, 0.16 + (darkPct / 100) * 0.58 + underExposedNeed * 0.25)).toFixed(2),
  );

  const highlightProtect = Number(
    Math.max(0.18, Math.min(0.75, 0.22 + (clipPct / 100) * 0.72)).toFixed(2),
  );

  const flatPenalty = dynRange < 110 ? (110 - dynRange) / 110 : 0;
  const midtoneBlend = Number(
    Math.max(0.22, Math.min(0.58, 0.28 + flatPenalty * 0.26 - clipPct * 0.002)).toFixed(2),
  );

  // Curve control points in [0..1] luminance domain:
  // 0.00 -> 0.00 (true black anchor, prevents milky haze)
  // 0.16 -> 0.16 + shadowLift * 0.09 (deep shadow recovery)
  // 0.50 -> 0.50 + (shadowLift - highlightProtect) * 0.025 (balanced midtone punch)
  // 0.85 -> 0.85 - highlightProtect * 0.045 (smooth specular highlight shoulder)
  // 1.00 -> 1.00 - highlightProtect * 0.015 (anti-clip white ceiling)
  const p16 = Math.min(0.26, 0.16 + shadowLift * 0.09).toFixed(3);
  const p50 = Math.max(0.47, Math.min(0.54, 0.5 + (shadowLift - highlightProtect) * 0.025)).toFixed(3);
  const p85 = Math.max(0.79, 0.85 - highlightProtect * 0.045).toFixed(3);
  const p100 = Math.max(0.975, 1.0 - highlightProtect * 0.015).toFixed(3);

  const localContrastAmt = (0.14 + midtoneBlend * 0.34).toFixed(2);
  const ffmpegFilter = [
    `curves=master='0/0 0.16/${p16} 0.50/${p50} 0.85/${p85} 1/${p100}'`,
    `unsharp=13:13:${localContrastAmt}:3:3:0.0`,
  ].join(',');

  const summary = `Smart HDR Blend (Shadow Lift +${Math.round(shadowLift * 100)}% · Highlight Shield ${Math.round(highlightProtect * 100)}% · Midtone Micro-Contrast ${Math.round(midtoneBlend * 100)}%)`;

  return {
    shadowLift,
    highlightProtect,
    midtoneBlend,
    ffmpegFilter,
    summary,
  };
}

/**
 * Zero-settings autonomous Ultra 10x Master profile:
 * Maximum 5x scene/face redraw, distant text/eyelash reconstruction,
 * Smart Adaptive HDR blending, and strictly original locked chroma colors.
 */
export function buildUltra10xMasterSettings(params: {
  width?: number;
  height?: number;
  telemetry?: Partial<VideoSignalTelemetry>;
}): TopazSettingsConfig {
  const resolutionPreset = resolveUltra10xTargetPreset(params.width, params.height);
  const blur = Number(params.telemetry?.blurScore ?? 0.48);
  const noise = Number(params.telemetry?.noiseScore ?? 0.25);
  const blocks = Number(params.telemetry?.blockinessScore ?? 0.35);

  const revertCompression = Math.round(Math.max(42, Math.min(72, 46 + blocks * 28)));
  const reduceNoise = Math.round(Math.max(16, Math.min(48, 18 + noise * 34)));
  const recoverDetail = Math.round(Math.max(66, Math.min(84, 70 + blur * 14)));
  const sharpen = Math.round(Math.max(72, Math.min(86, 76 + blur * 10)));
  const antiAliasDeblur = Math.round(Math.max(36, Math.min(54, 40 + blur * 16)));
  const dehalo = Math.round(Math.max(26, Math.min(38, sharpen * 0.38)));

  return {
    ...DEFAULT_TOPAZ_SETTINGS,
    presetName:
      resolutionPreset === '8k_uhd'
        ? 'Ultra 10× Master · 8K Smart HDR'
        : 'Ultra 10× Master · 4K Smart HDR',
    model: blocks > 0.55 ? 'iris-3' : 'rhea-1',
    resolutionPreset,
    revertCompression,
    recoverDetail,
    sharpen,
    reduceNoise,
    dehalo,
    antiAliasDeblur,
    recoverOriginalDetail: 0,
    targetFps: 0,
    interpolationModel: 'none',
    stabilizeEnabled: false,
    stabilizeStrength: 0,
    grainEnabled: false,
    grainAmount: 0,
    grainSize: 2,
    codec: 'h264',
    crf: 12,
    faceRecoveryEnabled: true,
    faceRecoveryStrength: 96,
    faceRecoveryMultiplier: 5,
    faceMicroDotsStrength: 220,
    distantSubjectsEnabled: true,
    distantSubjectsStrength: 95,
    hdrEnabled: true,
    hdrMode: 'auto',
    hdrStrength: 78,
    colorAdjustmentEnabled: false,
    colorSaturation: 100,
    colorContrast: 100,
    colorBrightness: 0,
    colorGamma: 100,
  };
}
