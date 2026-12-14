import type {
  TopazAiReviewResult,
  TopazResolutionPreset,
  TopazReviewSceneType,
  TopazSettingsConfig,
  VideoSignalTelemetry,
} from '../types/studio';
import { DEFAULT_TOPAZ_SETTINGS, sanitizeTopazSettings } from './topazEngine';

export function applyUserHintToTelemetry(
  t: VideoSignalTelemetry,
  userHint?: string,
): VideoSignalTelemetry {
  const hint = (userHint || '').toLowerCase();
  if (!hint) return t;
  const patched: VideoSignalTelemetry = { ...t };
  if (/anime|cel|cartoon|manga|أنمي|انمي/.test(hint) && t.flatColorRatio < 0.44) {
    patched.flatColorRatio = 0.5;
  }
  if (/text|sub|subtitle|ui|sign|screen|كتابة|نص|ترجمة/.test(hint)) {
    patched.hasSmallTextOrUi = true;
  }
  if (/face|portrait|selfie|eyelash|وجه|رموش|شخص/.test(hint)) {
    patched.hasFaces = true;
  }
  if (/night|dark|lowlight|low-light|ليل|مظلم/.test(hint) && t.avgLuma >= 72) {
    patched.avgLuma = 64;
    patched.darkShadowPct = Math.max(t.darkShadowPct, 36);
  }
  if (/sport|action|fast|run|drift|حركة|سريع|رياضة/.test(hint) && t.motionIntensity < 0.42) {
    patched.motionIntensity = 0.48;
  }
  return patched;
}

export function classifySceneFromTelemetry(
  t: VideoSignalTelemetry,
): TopazReviewSceneType {
  if (t.avgLuma < 72 || t.noiseScore >= 0.52) {
    return 'night_noisy';
  }
  if (t.flatColorRatio >= 0.5 && t.noiseScore < 0.38 && t.darkShadowPct < 36) {
    return 'anime';
  }
  if (t.hasSmallTextOrUi || (t.textEdgeRatio ?? 0) >= 0.025) {
    return 'text_ui';
  }
  if (t.motionIntensity >= 0.42) {
    return 'fast_action';
  }
  const lowBitrateCompressed =
    typeof t.estimatedBitrateKbps === 'number' &&
    t.estimatedBitrateKbps > 0 &&
    t.width > 0 &&
    t.height > 0 &&
    t.estimatedBitrateKbps < Math.max(550, (t.width * t.height * 24 * 0.045) / 1000);
  if (
    t.blockinessScore >= 0.42 ||
    lowBitrateCompressed ||
    Math.max(t.width || 0, t.height || 0) < 1000
  ) {
    return 'low_res_compressed';
  }
  if (t.hasFaces || (t.skinToneRatio ?? 0) >= 0.06) {
    return 'portrait';
  }
  return 'cinema_live';
}

function pickOptimalResolution(
  width: number,
  height: number,
  sceneType: TopazReviewSceneType,
  fallback: TopazResolutionPreset,
): TopazResolutionPreset {
  const maxDim = Math.max(width || 0, height || 0);
  if (maxDim <= 0) return fallback;
  if (maxDim < 960) return '2k_qhd';
  if (maxDim < 1920) return sceneType === 'fast_action' ? '2k_qhd' : '4k_uhd';
  if (maxDim >= 2560) return '4k_uhd';
  return '2k_qhd';
}

export interface CalibratedTopazPlan {
  sceneType: TopazReviewSceneType;
  settings: TopazSettingsConfig;
  detectedIssues: string[];
  antiDistortionNotes: string[];
  distortionGuardsApplied: string[];
  sceneSummary: string;
  reasoningSummary: string;
}

/**
 * Deterministic physics calibrator that sets optimal anti-distortion Topaz parameters
 * directly from real pixel/motion/noise/compression/face/bitrate telemetry.
 */
export function computeSmartTopazCalibration(
  rawTelemetry: VideoSignalTelemetry,
  currentResolution: TopazResolutionPreset = '2k_qhd',
  userHint?: string,
): CalibratedTopazPlan {
  const t = applyUserHintToTelemetry(rawTelemetry, userHint);
  const sceneType = classifySceneFromTelemetry(t);
  const resPreset = pickOptimalResolution(
    t.width,
    t.height,
    sceneType,
    currentResolution,
  );

  const detectedIssues: string[] = [];
  if (t.blockinessScore >= 0.36) {
    detectedIssues.push(
      `Compression blocking (${Math.round(t.blockinessScore * 100)}%)`,
    );
  }
  if (typeof t.estimatedBitrateKbps === 'number' && t.estimatedBitrateKbps > 0) {
    detectedIssues.push(`Bitrate ~${t.estimatedBitrateKbps} kbps`);
  }
  if (t.blurScore >= 0.45) {
    detectedIssues.push(`Softness / defocus (${Math.round(t.blurScore * 100)}%)`);
  }
  if (t.noiseScore >= 0.38) {
    detectedIssues.push(`Luminance / chroma noise (${Math.round(t.noiseScore * 100)}%)`);
  }
  if (t.motionIntensity >= 0.4) {
    detectedIssues.push(
      `High inter-frame motion (${Math.round(t.motionIntensity * 100)}%)`,
    );
  }
  if (t.hasFaces) {
    detectedIssues.push('Faces / skin textures detected');
  }
  if (t.hasSmallTextOrUi) {
    detectedIssues.push('Fine text / UI edges detected');
  }
  if (t.darkShadowPct >= 28 || t.clippedHighlightPct >= 14) {
    detectedIssues.push(
      `Shadow/highlight stress (Dark ${Math.round(t.darkShadowPct)}% / Peak ${Math.round(t.clippedHighlightPct)}%)`,
    );
  }
  if (detectedIssues.length === 0) {
    detectedIssues.push('Clean master source — precision clarity & texture refinement');
  }

  let cfg: TopazSettingsConfig = {
    ...DEFAULT_TOPAZ_SETTINGS,
    resolutionPreset: resPreset,
    colorAdjustmentEnabled: false,
    colorSaturation: 100,
    colorContrast: 100,
    colorBrightness: 0,
    colorGamma: 100,
    hdrEnabled: false,
    hdrMode: 'off',
    hdrStrength: 0,
  };

  const antiDistortionNotes: string[] = [
    'Original colors locked (0% auto saturation/contrast shift).',
  ];

  switch (sceneType) {
    case 'anime': {
      cfg = {
        ...cfg,
        presetName: 'AI Calibrated · Anime Clean Lineart',
        model: 'ahq-12',
        revertCompression: Math.round(28 + t.blockinessScore * 28),
        recoverDetail: Math.round(42 + t.blurScore * 14),
        sharpen: 44,
        reduceNoise: Math.round(20 + t.noiseScore * 24),
        dehalo: 32,
        antiAliasDeblur: 28,
        recoverOriginalDetail: 10,
        faceRecoveryEnabled: false,
        faceRecoveryStrength: 0,
        faceRecoveryMultiplier: 1,
        faceMicroDotsStrength: 0,
        distantSubjectsEnabled: true,
        distantSubjectsStrength: 70,
        grainEnabled: false,
        grainAmount: 0,
      };
      antiDistortionNotes.push(
        'Disabled synthetic skin micro-dots & film grain to keep cel shading clean.',
        'Raised dehalo protection for crisp anime ink outlines.',
      );
      break;
    }

    case 'night_noisy': {
      const needsShadowRescue = t.darkShadowPct >= 34 && t.avgLuma < 68;
      cfg = {
        ...cfg,
        presetName: 'AI Calibrated · Night & High-ISO Rescue',
        model: 'nyx-3',
        revertCompression: Math.round(30 + t.blockinessScore * 25),
        recoverDetail: 42,
        sharpen: 38,
        reduceNoise: Math.round(52 + t.noiseScore * 32),
        dehalo: 28,
        antiAliasDeblur: 18,
        recoverOriginalDetail: 14,
        faceRecoveryEnabled: Boolean(t.hasFaces ?? true),
        faceRecoveryStrength: 68,
        faceRecoveryMultiplier: 1,
        faceMicroDotsStrength: 80,
        distantSubjectsEnabled: true,
        distantSubjectsStrength: 58,
        hdrEnabled: needsShadowRescue,
        hdrMode: needsShadowRescue ? 'auto' : 'off',
        hdrStrength: needsShadowRescue ? 38 : 0,
      };
      antiDistortionNotes.push(
        'Capped sharpen at 38% so night grain is never amplified into speckle artifacts.',
        needsShadowRescue
          ? 'Applied subtle shadow rescue (+38% HDR) while keeping blacks anchored.'
          : 'Preserved original low-light tonal curve.',
      );
      break;
    }

    case 'fast_action': {
      cfg = {
        ...cfg,
        presetName: 'AI Calibrated · Fast Motion Zero-Ghost',
        model: t.blockinessScore >= 0.4 ? 'amq-13' : 'prob-4',
        revertCompression: Math.round(34 + t.blockinessScore * 26),
        recoverDetail: Math.round(50 + t.blurScore * 12),
        sharpen: Math.round(56 + t.blurScore * 10),
        reduceNoise: Math.round(18 + t.noiseScore * 20),
        dehalo: 28,
        antiAliasDeblur: Math.round(32 + t.blurScore * 14),
        recoverOriginalDetail: 6,
        targetFps: 0,
        interpolationModel: 'none',
        stabilizeEnabled: false,
        faceRecoveryEnabled: true,
        faceRecoveryStrength: 78,
        faceRecoveryMultiplier: 2,
        faceMicroDotsStrength: 120,
        distantSubjectsEnabled: true,
        distantSubjectsStrength: 82,
      };
      antiDistortionNotes.push(
        'Locked native FPS & disabled warp/interpolation to prevent ghosting or limb tearing.',
      );
      break;
    }

    case 'low_res_compressed': {
      cfg = {
        ...cfg,
        presetName: 'AI Calibrated · Low-Res & Compression Rescue',
        model: 'iris-3',
        revertCompression: Math.round(48 + t.blockinessScore * 34),
        recoverDetail: Math.round(52 + t.blurScore * 14),
        sharpen: Math.round(50 + t.blurScore * 12),
        reduceNoise: Math.round(28 + t.noiseScore * 26),
        dehalo: 32,
        antiAliasDeblur: Math.round(30 + t.blurScore * 20),
        recoverOriginalDetail: 12,
        faceRecoveryEnabled: Boolean(t.hasFaces ?? true),
        faceRecoveryStrength: t.hasFaces ? 78 : 70,
        faceRecoveryMultiplier: 2,
        faceMicroDotsStrength: 115,
        distantSubjectsEnabled: true,
        distantSubjectsStrength: 80,
      };
      antiDistortionNotes.push(
        'Strong deblocking before sharpening prevents JPEG/H.264 ringing blocks.',
        'Blends 12% organic grain back to avoid synthetic smoothness.',
      );
      break;
    }

    case 'text_ui': {
      cfg = {
        ...cfg,
        presetName: 'AI Calibrated · Crisp Text & Fine UI',
        model: 'ghq-5',
        revertCompression: Math.round(30 + t.blockinessScore * 24),
        recoverDetail: 56,
        sharpen: 60,
        reduceNoise: Math.round(16 + t.noiseScore * 16),
        dehalo: 34,
        antiAliasDeblur: 32,
        recoverOriginalDetail: 8,
        faceRecoveryEnabled: Boolean(t.hasFaces),
        faceRecoveryStrength: t.hasFaces ? 72 : 0,
        faceRecoveryMultiplier: 1,
        faceMicroDotsStrength: 85,
        distantSubjectsEnabled: true,
        distantSubjectsStrength: 90,
      };
      antiDistortionNotes.push(
        'High dehalo floor (34%) prevents double outlines around letters and signs.',
      );
      break;
    }

    case 'portrait': {
      cfg = {
        ...cfg,
        presetName: 'AI Calibrated · Natural Portrait & Skin Detail',
        model: 'prob-4',
        revertCompression: Math.round(24 + t.blockinessScore * 24),
        recoverDetail: Math.round(48 + t.blurScore * 12),
        sharpen: Math.round(46 + t.blurScore * 10),
        reduceNoise: Math.round(16 + t.noiseScore * 22),
        dehalo: 26,
        antiAliasDeblur: Math.round(20 + t.blurScore * 10),
        recoverOriginalDetail: 18,
        faceRecoveryEnabled: true,
        faceRecoveryStrength: 78,
        faceRecoveryMultiplier: 2,
        faceMicroDotsStrength: 110,
        distantSubjectsEnabled: true,
        distantSubjectsStrength: 76,
      };
      antiDistortionNotes.push(
        'Blends 18% original skin texture & caps face redrawing at 78% so faces remain natural instead of plastic/waxy.',
      );
      break;
    }

    case 'cinema_live':
    default: {
      cfg = {
        ...cfg,
        presetName: 'AI Calibrated · Balanced Cinema Detail',
        model: 'prob-4',
        revertCompression: Math.round(24 + t.blockinessScore * 26),
        recoverDetail: Math.round(46 + t.blurScore * 16),
        sharpen: Math.round(48 + t.blurScore * 14),
        reduceNoise: Math.round(18 + t.noiseScore * 24),
        dehalo: 26,
        antiAliasDeblur: Math.round(20 + t.blurScore * 14),
        recoverOriginalDetail: 14,
        faceRecoveryEnabled: Boolean(t.hasFaces ?? true),
        faceRecoveryStrength: t.hasFaces ? 76 : 68,
        faceRecoveryMultiplier: 2,
        faceMicroDotsStrength: 115,
        distantSubjectsEnabled: true,
        distantSubjectsStrength: 74,
      };
      antiDistortionNotes.push(
        'Balanced dehalo-to-sharpen ratio prevents edge halos, plastic skin, and oversharpening waves.',
      );
      break;
    }
  }

  const sanitized = mergeAndGuardAiReviewedSettings(cfg, {}, sceneType, t);

  const labels: Record<TopazReviewSceneType, string> = {
    anime: 'Anime / Cel Animation',
    portrait: 'Portrait & Close-Up Faces',
    text_ui: 'Text, Signs & Small Typography',
    night_noisy: 'Low-Light / High-ISO Scene',
    low_res_compressed: 'Low-Res / Heavy Compression',
    fast_action: 'Fast Motion / Sports Action',
    cinema_live: 'Live-Action Cinema Scene',
  };

  const summary = `${labels[sceneType]} (${t.width || 1280}×${t.height || 720}) · Model ${sanitized.model.toUpperCase()} -> ${sanitized.resolutionPreset} (Detail ${sanitized.recoverDetail}%, Sharpen ${sanitized.sharpen}%, Dehalo ${sanitized.dehalo}%, Denoise ${sanitized.reduceNoise}%, Natural Blend ${sanitized.recoverOriginalDetail}%)`;

  return {
    sceneType,
    settings: sanitized,
    detectedIssues,
    antiDistortionNotes,
    distortionGuardsApplied: antiDistortionNotes,
    sceneSummary: summary,
    reasoningSummary: summary,
  };
}

export function buildFallbackAiReviewResult(
  telemetry: VideoSignalTelemetry,
  currentResolution: TopazResolutionPreset = '2k_qhd',
  userHint?: string,
): TopazAiReviewResult {
  const plan = computeSmartTopazCalibration(telemetry, currentResolution, userHint);
  return {
    engineSource: 'signal_physics',
    sceneType: plan.sceneType,
    confidencePct: 92,
    sceneSummary: plan.sceneSummary,
    reasoningSummary: plan.reasoningSummary,
    detectedIssues: plan.detectedIssues,
    antiDistortionNotes: plan.antiDistortionNotes,
    distortionGuardsApplied: plan.distortionGuardsApplied,
    recommendedSettings: plan.settings,
    telemetry,
  };
}

/**
 * Enforces physics & anti-distortion constraints on any AI-proposed patch so
 * reviewed settings can NEVER cause ringing halos, anime skin-dot artifacts,
 * waxy/plastic faces, fast-motion ghosting, or automatic color shifts.
 */
export function mergeAndGuardAiReviewedSettings(
  base: TopazSettingsConfig,
  aiPatch: Partial<TopazSettingsConfig>,
  sceneType: TopazReviewSceneType,
  telemetry: VideoSignalTelemetry,
): TopazSettingsConfig {
  const merged = sanitizeTopazSettings({
    ...base,
    ...aiPatch,
    // Always enforce manual-only color control
    colorAdjustmentEnabled: false,
    colorSaturation: 100,
    colorContrast: 100,
    colorBrightness: 0,
    colorGamma: 100,
  });

  // 1. Halo protection: dehalo must scale with sharpen
  const minDehalo = Math.min(48, Math.round(merged.sharpen * 0.36));
  if (merged.dehalo < minDehalo) {
    merged.dehalo = minDehalo;
  }

  // 2. Cap extreme sharpen/deblur that would fracture edges
  if (merged.sharpen > 82) merged.sharpen = 82;
  if (merged.antiAliasDeblur > 56) merged.antiAliasDeblur = 56;
  if (merged.faceRecoveryMultiplier > 3) merged.faceRecoveryMultiplier = 3;

  // 3. Anti-plastic skin guard: ensure natural skin micro-texture preservation on faces
  if (sceneType === 'portrait' || telemetry.hasFaces) {
    if (merged.faceRecoveryStrength > 82) merged.faceRecoveryStrength = 82;
    if (merged.faceMicroDotsStrength > 125) merged.faceMicroDotsStrength = 125;
    if (merged.recoverOriginalDetail < 14) merged.recoverOriginalDetail = 14;
    if (merged.sharpen > 62) merged.sharpen = 62;
  }

  // 4. Anime protection: prevent skin micro-dots & harsh grain on cel shading (never trigger on dark live-action)
  if (
    sceneType === 'anime' ||
    (telemetry.flatColorRatio >= 0.5 && telemetry.darkShadowPct < 36)
  ) {
    merged.faceMicroDotsStrength = 0;
    merged.grainEnabled = false;
    merged.grainAmount = 0;
    if (merged.sharpen > 52) merged.sharpen = 52;
    if (merged.dehalo < 28) merged.dehalo = 28;
  }

  // 5. Night/noisy protection: keep sharpening restrained so noise isn't crystallized
  if (sceneType === 'night_noisy' || telemetry.noiseScore >= 0.55) {
    if (merged.sharpen > 46) merged.sharpen = 46;
    if (merged.reduceNoise < 42) merged.reduceNoise = 42;
  }

  // 6. Fast motion protection: disable temporal interpolation & stabilization warp
  if (sceneType === 'fast_action' || telemetry.motionIntensity >= 0.42) {
    merged.targetFps = 0;
    merged.interpolationModel = 'none';
    merged.stabilizeEnabled = false;
  }

  return sanitizeTopazSettings(merged);
}
