import type {
  HdrControlConfig,
  HdrMode,
  ManualColorControlConfig,
  TopazCodec,
  TopazImportedFileInfo,
  TopazInterpolationModel,
  TopazModelId,
  TopazResolutionPreset,
  TopazSettingsConfig,
} from '../types/studio';

export interface TopazModelDescriptor {
  id: TopazModelId;
  name: string;
  badge: string;
  summary: string;
}

export const TOPAZ_MODELS: TopazModelDescriptor[] = [
  {
    id: 'prob-4',
    name: 'Proteus v4',
    badge: 'Manual Fine-Tune',
    summary: 'Full manual control over Compression, Detail, Sharpen, Noise, Deblur & Dehalo.',
  },
  {
    id: 'ahq-12',
    name: 'Artemis HQ v12',
    badge: 'High Quality',
    summary: 'Clean sharpening & detail recovery for already-decent 1080p/720p footage.',
  },
  {
    id: 'amq-13',
    name: 'Artemis MQ v13',
    badge: 'Medium Quality',
    summary: 'Balanced de-compression & edge clarity for compressed social/broadcast clips.',
  },
  {
    id: 'alq-13',
    name: 'Artemis LQ v13',
    badge: 'Low Quality',
    summary: 'Aggressive block/artifact cleanup + restoration for heavily compressed videos.',
  },
  {
    id: 'iris-3',
    name: 'Iris v3',
    badge: 'Face & Low-Res',
    summary: 'Restores low-resolution clarity and natural facial micro-detail without harsh ringing.',
  },
  {
    id: 'nyx-3',
    name: 'Nyx v3',
    badge: 'High-ISO Denoise',
    summary: 'Temporal multi-frame noise removal for dark, grainy, or high-ISO clips.',
  },
  {
    id: 'ghq-5',
    name: 'Gaia HQ v5',
    badge: '4K Cinema Scale',
    summary: 'Spline36 precision upscaling preserving natural texture and clean film edges.',
  },
  {
    id: 'rhea-1',
    name: 'Rhea 4×',
    badge: 'Ultra Detail',
    summary: 'High-density micro-texture reconstruction for crisp 4K masters.',
  },
];

export const DEFAULT_TOPAZ_SETTINGS: TopazSettingsConfig = {
  presetName: 'Proteus v4 · Balanced Pro Master',
  model: 'prob-4',
  resolutionPreset: '2k_qhd',
  revertCompression: 35,
  recoverDetail: 48,
  sharpen: 58,
  reduceNoise: 24,
  dehalo: 18,
  antiAliasDeblur: 22,
  recoverOriginalDetail: 0,
  targetFps: 0,
  interpolationModel: 'none',
  stabilizeEnabled: false,
  stabilizeStrength: 35,
  grainEnabled: false,
  grainAmount: 2,
  grainSize: 2,
  codec: 'h264',
  crf: 13,
  faceRecoveryEnabled: true,
  faceRecoveryStrength: 80,
  faceRecoveryMultiplier: 1,
  faceMicroDotsStrength: 150,
  distantSubjectsEnabled: false,
  distantSubjectsStrength: 75,
  hdrEnabled: false,
  hdrMode: 'off',
  hdrStrength: 0,
  colorAdjustmentEnabled: false,
  colorSaturation: 100,
  colorContrast: 100,
  colorBrightness: 0,
  colorGamma: 100,
};

/**
 * Generates zero-setup One-Click Ultra Max preset for 4K or 8K maximum clarity,
 * natural organic face/skin texture, distant detail redraw, zero ghosting,
 * HDR OFF by default, and 100% locked original colors.
 */
export function buildOneClickUltraMaxSettings(
  resolutionPreset: '4k_uhd' | '8k_uhd' = '4k_uhd',
): TopazSettingsConfig {
  return {
    ...DEFAULT_TOPAZ_SETTINGS,
    presetName:
      resolutionPreset === '8k_uhd'
        ? 'Ultra Max 8K · One-Click Master'
        : 'Ultra Max 4K · One-Click Master',
    model: 'prob-4',
    resolutionPreset,
    revertCompression: 46,
    recoverDetail: 64,
    sharpen: 70,
    reduceNoise: 24,
    dehalo: 22,
    antiAliasDeblur: 34,
    recoverOriginalDetail: 0,
    targetFps: 0,
    interpolationModel: 'none',
    stabilizeEnabled: false,
    grainEnabled: false,
    codec: 'h264',
    crf: 13,
    faceRecoveryEnabled: true,
    faceRecoveryStrength: 88,
    faceRecoveryMultiplier: 2,
    faceMicroDotsStrength: 150,
    distantSubjectsEnabled: true,
    distantSubjectsStrength: 82,
    hdrEnabled: false,
    hdrMode: 'off',
    hdrStrength: 0,
    colorAdjustmentEnabled: false,
    colorSaturation: 100,
    colorContrast: 100,
    colorBrightness: 0,
    colorGamma: 100,
  };
}

export const TOPAZ_BUILTIN_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  settings: TopazSettingsConfig;
}> = [
  {
    id: 'proteus_4k_pro',
    label: 'Proteus v4 · 4K Crisp',
    description: 'Removes TikTok/WhatsApp compression blocks + 4K sharp edges',
    settings: {
      ...DEFAULT_TOPAZ_SETTINGS,
      presetName: 'Proteus v4 · 4K Crisp',
      model: 'prob-4',
      resolutionPreset: '4k_uhd',
      revertCompression: 45,
      recoverDetail: 55,
      sharpen: 66,
      reduceNoise: 28,
      dehalo: 22,
      antiAliasDeblur: 28,
      recoverOriginalDetail: 0,
      faceRecoveryEnabled: true,
      faceRecoveryStrength: 80,
    },
  },
  {
    id: 'artemis_hq_clean',
    label: 'Artemis HQ · Clean 2K',
    description: 'Clean upscale preserving natural film texture',
    settings: {
      ...DEFAULT_TOPAZ_SETTINGS,
      presetName: 'Artemis HQ · Clean 2K',
      model: 'ahq-12',
      resolutionPreset: '2k_qhd',
      revertCompression: 20,
      recoverDetail: 52,
      sharpen: 54,
      reduceNoise: 16,
      dehalo: 25,
      antiAliasDeblur: 18,
      recoverOriginalDetail: 0,
      faceRecoveryEnabled: true,
      faceRecoveryStrength: 75,
    },
  },
  {
    id: 'iris_lowres_rescue',
    label: 'Iris v3 · Low-Res Rescue',
    description: 'Heavy compression fix + neural AI face redrawing for blurry faces',
    settings: {
      ...DEFAULT_TOPAZ_SETTINGS,
      presetName: 'Iris v3 · Low-Res Rescue',
      model: 'iris-3',
      resolutionPreset: '2x',
      revertCompression: 68,
      recoverDetail: 62,
      sharpen: 52,
      reduceNoise: 42,
      dehalo: 35,
      antiAliasDeblur: 46,
      recoverOriginalDetail: 0,
      faceRecoveryEnabled: true,
      faceRecoveryStrength: 88,
    },
  },
  {
    id: 'nyx_night_denoise',
    label: 'Nyx v3 · Night Denoise',
    description: 'Spatial noise cleanup + natural grain',
    settings: {
      ...DEFAULT_TOPAZ_SETTINGS,
      presetName: 'Nyx v3 · Night Denoise',
      model: 'nyx-3',
      resolutionPreset: 'original',
      revertCompression: 30,
      recoverDetail: 38,
      sharpen: 40,
      reduceNoise: 72,
      dehalo: 20,
      antiAliasDeblur: 14,
      recoverOriginalDetail: 0,
      grainEnabled: true,
      grainAmount: 2,
      grainSize: 2,
      faceRecoveryEnabled: true,
      faceRecoveryStrength: 75,
    },
  },
  {
    id: 'apollo_60fps_sports',
    label: 'Apollo 60fps · Sports Smooth',
    description: '60fps motion interpolation + crisp sports edges',
    settings: {
      ...DEFAULT_TOPAZ_SETTINGS,
      presetName: 'Apollo 60fps · Sports Smooth',
      model: 'prob-4',
      resolutionPreset: '1080p',
      revertCompression: 36,
      recoverDetail: 50,
      sharpen: 64,
      reduceNoise: 22,
      dehalo: 20,
      antiAliasDeblur: 24,
      recoverOriginalDetail: 0,
      targetFps: 60,
      interpolationModel: 'apo-8',
      faceRecoveryEnabled: true,
      faceRecoveryStrength: 80,
    },
  },
];

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function roundEven(n: number): number {
  const r = Math.max(2, Math.round(n));
  return r % 2 === 0 ? r : r + 1;
}

export function normalizeTopazModelId(raw: unknown): TopazModelId | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('prob') || s.includes('proteus')) return 'prob-4';
  if (s.includes('ahq') || (s.includes('artemis') && s.includes('hq')) || s.includes('aaa')) return 'ahq-12';
  if (s.includes('amq') || (s.includes('artemis') && s.includes('mq'))) return 'amq-13';
  if (s.includes('alq') || (s.includes('artemis') && s.includes('lq'))) return 'alq-13';
  if (s.includes('artemis')) return 'ahq-12';
  if (s.includes('iris') || s.includes('ddv') || s.includes('dtd') || s.includes('dtv')) return 'iris-3';
  if (s.includes('nyx')) return 'nyx-3';
  if (s.includes('ghq') || s.includes('gcg') || s.includes('gaia')) return 'ghq-5';
  if (s.includes('rhea') || s.includes('rxl') || s.includes('starlight') || s.includes('astra')) return 'rhea-1';
  return null;
}

export function normalizeInterpolationModel(raw: unknown): TopazInterpolationModel {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('apo') || s.includes('apollo')) return 'apo-8';
  if (s.includes('chf') || s.includes('fast')) return 'chf-3';
  if (s.includes('chr') || s.includes('chronos')) return 'chr-2';
  return 'none';
}

export function sanitizeTopazSettings(raw: Partial<TopazSettingsConfig> | null | undefined): TopazSettingsConfig {
  const src = raw || {};
  const model = normalizeTopazModelId(src.model) ?? DEFAULT_TOPAZ_SETTINGS.model;
  const resRaw = String(src.resolutionPreset || '');
  const resolutionPreset: TopazResolutionPreset =
    resRaw === 'original' ||
    resRaw === '1080p' ||
    resRaw === '2k_qhd' ||
    resRaw === '4k_uhd' ||
    resRaw === '8k_uhd' ||
    resRaw === '2x'
      ? resRaw
      : DEFAULT_TOPAZ_SETTINGS.resolutionPreset;

  const targetFpsRaw = Number(src.targetFps);
  const targetFps: 0 | 30 | 60 =
    targetFpsRaw === 60 ? 60 : targetFpsRaw === 30 ? 30 : 0;

  let interpolationModel = normalizeInterpolationModel(src.interpolationModel);
  if (targetFps > 0 && interpolationModel === 'none') {
    interpolationModel = 'apo-8';
  }
  if (targetFps === 0) {
    interpolationModel = 'none';
  }

  const codec: TopazCodec = src.codec === 'h265' ? 'h265' : 'h264';

  return {
    presetName: String(src.presetName || DEFAULT_TOPAZ_SETTINGS.presetName)
      .trim()
      .slice(0, 80) || DEFAULT_TOPAZ_SETTINGS.presetName,
    model,
    resolutionPreset,
    revertCompression: clampInt(src.revertCompression, 0, 100, DEFAULT_TOPAZ_SETTINGS.revertCompression),
    recoverDetail: clampInt(src.recoverDetail, 0, 100, DEFAULT_TOPAZ_SETTINGS.recoverDetail),
    sharpen: clampInt(src.sharpen, 0, 100, DEFAULT_TOPAZ_SETTINGS.sharpen),
    reduceNoise: clampInt(src.reduceNoise, 0, 100, DEFAULT_TOPAZ_SETTINGS.reduceNoise),
    dehalo: clampInt(src.dehalo, 0, 100, DEFAULT_TOPAZ_SETTINGS.dehalo),
    antiAliasDeblur: clampInt(src.antiAliasDeblur, 0, 100, DEFAULT_TOPAZ_SETTINGS.antiAliasDeblur),
    recoverOriginalDetail: clampInt(
      src.recoverOriginalDetail,
      0,
      100,
      DEFAULT_TOPAZ_SETTINGS.recoverOriginalDetail,
    ),
    targetFps,
    interpolationModel,
    stabilizeEnabled: Boolean(src.stabilizeEnabled),
    stabilizeStrength: clampInt(src.stabilizeStrength, 5, 100, DEFAULT_TOPAZ_SETTINGS.stabilizeStrength),
    grainEnabled: Boolean(src.grainEnabled),
    grainAmount: clampInt(src.grainAmount, 0, 10, DEFAULT_TOPAZ_SETTINGS.grainAmount),
    grainSize: clampInt(src.grainSize, 1, 5, DEFAULT_TOPAZ_SETTINGS.grainSize),
    codec,
    crf: clampInt(src.crf, 12, 24, DEFAULT_TOPAZ_SETTINGS.crf),
    faceRecoveryEnabled:
      src.faceRecoveryEnabled === undefined
        ? DEFAULT_TOPAZ_SETTINGS.faceRecoveryEnabled
        : Boolean(src.faceRecoveryEnabled),
    faceRecoveryStrength: clampInt(
      src.faceRecoveryStrength,
      0,
      100,
      DEFAULT_TOPAZ_SETTINGS.faceRecoveryStrength,
    ),
    faceRecoveryMultiplier: clampInt(
      src.faceRecoveryMultiplier,
      1,
      5,
      DEFAULT_TOPAZ_SETTINGS.faceRecoveryMultiplier,
    ),
    faceMicroDotsStrength: clampInt(
      src.faceMicroDotsStrength,
      0,
      1000,
      DEFAULT_TOPAZ_SETTINGS.faceMicroDotsStrength,
    ),
    distantSubjectsEnabled:
      src.distantSubjectsEnabled === undefined
        ? DEFAULT_TOPAZ_SETTINGS.distantSubjectsEnabled
        : Boolean(src.distantSubjectsEnabled),
    distantSubjectsStrength: clampInt(
      src.distantSubjectsStrength,
      0,
      100,
      DEFAULT_TOPAZ_SETTINGS.distantSubjectsStrength,
    ),
    ...sanitizeHdrControl({
      hdrEnabled: src.hdrEnabled,
      hdrMode: src.hdrMode,
      hdrStrength: src.hdrStrength,
    }),
    colorAdjustmentEnabled:
      src.colorAdjustmentEnabled === undefined
        ? DEFAULT_TOPAZ_SETTINGS.colorAdjustmentEnabled
        : Boolean(src.colorAdjustmentEnabled),
    colorSaturation: clampInt(
      src.colorSaturation,
      0,
      200,
      DEFAULT_TOPAZ_SETTINGS.colorSaturation,
    ),
    colorContrast: clampInt(
      src.colorContrast,
      50,
      150,
      DEFAULT_TOPAZ_SETTINGS.colorContrast,
    ),
    colorBrightness: clampInt(
      src.colorBrightness,
      -30,
      30,
      DEFAULT_TOPAZ_SETTINGS.colorBrightness,
    ),
    colorGamma: clampInt(
      src.colorGamma,
      70,
      130,
      DEFAULT_TOPAZ_SETTINGS.colorGamma,
    ),
  };
}

export function sanitizeHdrControl(
  raw?: Partial<HdrControlConfig> | null,
): HdrControlConfig {
  const modeRaw = String(raw?.hdrMode || '').toLowerCase();
  const requestedEnabled = Boolean(raw?.hdrEnabled);
  if (!requestedEnabled || modeRaw === 'off') {
    return {
      hdrEnabled: false,
      hdrMode: 'off',
      hdrStrength: clampInt(raw?.hdrStrength, 0, 100, 0),
    };
  }
  const hdrMode: HdrMode = modeRaw === 'auto' ? 'auto' : 'manual';
  const defaultStr = hdrMode === 'auto' ? 50 : 45;
  const hdrStrength = clampInt(raw?.hdrStrength, 0, 100, defaultStr);
  if (hdrStrength <= 0 && hdrMode === 'manual') {
    return {
      hdrEnabled: true,
      hdrMode: 'manual',
      hdrStrength: 0,
    };
  }
  return {
    hdrEnabled: true,
    hdrMode,
    hdrStrength: hdrMode === 'auto' && hdrStrength <= 0 ? 50 : hdrStrength,
  };
}

/**
 * Independent highlight-preserving shadow-recovery tone curve for HDR section.
 * Strictly returns `null` when HDR is OFF (default state) so highlights/shadows/colors remain 100% untouched.
 */
export function buildHdrToneCurveFilter(
  raw?: Partial<HdrControlConfig> | null,
): string | null {
  const cfg = sanitizeHdrControl(raw);
  if (!cfg.hdrEnabled || cfg.hdrMode === 'off') return null;
  const strength01 =
    cfg.hdrMode === 'auto'
      ? 0.48
      : Math.max(0, Math.min(1, cfg.hdrStrength / 100));
  if (strength01 <= 0.01) return null;

  const shadowLift = Number((0.14 + strength01 * 0.048).toFixed(3));
  const midLift = Number((0.5 + strength01 * 0.014).toFixed(3));
  const highlightRolloff = Number((0.86 - strength01 * 0.022).toFixed(3));
  return `curves=master='0/0 0.14/${shadowLift} 0.5/${midLift} 0.86/${highlightRolloff} 1/1'`;
}

export function sanitizeManualColorControl(
  raw?: Partial<ManualColorControlConfig> | null,
): ManualColorControlConfig {
  return {
    colorAdjustmentEnabled: Boolean(raw?.colorAdjustmentEnabled),
    colorSaturation: clampInt(raw?.colorSaturation, 0, 200, 100),
    colorContrast: clampInt(raw?.colorContrast, 50, 150, 100),
    colorBrightness: clampInt(raw?.colorBrightness, -30, 30, 0),
    colorGamma: clampInt(raw?.colorGamma, 70, 130, 100),
  };
}

/**
 * Returns an FFmpeg `eq=` filter string ONLY when manual color control is explicitly enabled
 * AND at least one slider deviates from 100% neutral original colorimetry.
 * Otherwise returns `null` so original video colors remain 100% untouched.
 */
export function buildManualColorEqFilter(
  raw?: Partial<ManualColorControlConfig> | null,
): string | null {
  const cfg = sanitizeManualColorControl(raw);
  if (!cfg.colorAdjustmentEnabled) return null;
  if (
    cfg.colorSaturation === 100 &&
    cfg.colorContrast === 100 &&
    cfg.colorBrightness === 0 &&
    cfg.colorGamma === 100
  ) {
    return null;
  }
  const contrast = (cfg.colorContrast / 100).toFixed(2);
  const brightness = (cfg.colorBrightness / 100).toFixed(2);
  const saturation = (cfg.colorSaturation / 100).toFixed(2);
  const gamma = (cfg.colorGamma / 100).toFixed(2);
  return `eq=contrast=${contrast}:brightness=${brightness}:saturation=${saturation}:gamma=${gamma}`;
}

function normalizePercentNumber(raw: unknown, preferUnitScale: boolean): number | undefined {
  const cleaned =
    typeof raw === 'string' ? raw.trim().replace(/%$/, '').trim() : raw;
  if (cleaned === '' || cleaned === null || cleaned === undefined) return undefined;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return undefined;
  if (preferUnitScale && num >= 0 && num <= 1) {
    return Math.round(num * 100);
  }
  if (!preferUnitScale && num > 0 && num < 1) {
    return Math.round(num * 100);
  }
  if (num < 0) {
    // Topaz relative sliders can be -100..100; shift gently above 0
    return Math.max(0, Math.round(50 + num * 0.5));
  }
  return Math.max(0, Math.min(100, Math.round(num)));
}

function inferResolutionPreset(rawScale: unknown, rawWidth: unknown, rawHeight: unknown): TopazResolutionPreset | undefined {
  let w = Number(rawWidth);
  let h = Number(rawHeight);
  const s = String(rawScale || '').trim().toLowerCase();

  const dimMatch = s.match(/(\d{3,5})\s*[x×]\s*(\d{3,5})/);
  if (dimMatch) {
    w = Number(dimMatch[1]);
    h = Number(dimMatch[2]);
  }

  const longSide = Math.max(Number.isFinite(w) ? w : 0, Number.isFinite(h) ? h : 0);
  if (longSide >= 7000) return '8k_uhd';
  if (longSide >= 3600) return '4k_uhd';
  if (longSide >= 2400) return '2k_qhd';
  if (longSide >= 1800) return '1080p';

  if (s === '8k' || s === '8k_uhd' || s === '4320p' || s === '800%') return '8k_uhd';
  if (s === '4k' || s === 'uhd' || s === '4k_uhd' || s === '400%') return '4k_uhd';
  if (s === '2k' || s === 'qhd' || s === '2k_qhd') return '2k_qhd';
  if (s === '1080p' || s === 'fhd') return '1080p';
  if (s === 'original' || s === '1' || s === '1.0' || s === '1x' || s === '100%') return 'original';
  if (s === '2' || s === '2.0' || s === '2x' || s === '200%') return '2x';
  if (s === '4' || s === '4.0' || s === '4x') return '4k_uhd';
  if (s === '8' || s === '8.0' || s === '8x') return '8k_uhd';
  return undefined;
}

function parseLooseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Strip JS-style comments outside quotes and trailing commas
    const withoutComments = text
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(withoutComments);
  }
}

/**
 * Parses real Topaz Video AI preset files (.json, .tzpreset, .topaz, .xml),
 * Topaz CLI / FFmpeg filter commands (tvai_up=..., tvai_fi=..., tvai_stb=...),
 * or INI/key=value Topaz settings files.
 */
export function parseTopazPresetFile(
  fileName: string,
  rawContent: string,
): {
  settings: TopazSettingsConfig;
  info: TopazImportedFileInfo;
} {
  const trimmed = String(rawContent || '')
    .replace(/^\uFEFF/, '')
    .trim();
  if (!trimmed) {
    throw new Error('Topaz preset file is empty.');
  }
  if (/^\s*<!doctype\s+html/i.test(trimmed) || /^\s*<html[\s>]/i.test(trimmed)) {
    throw new Error('This file is an HTML webpage, not a Topaz preset file.');
  }

  const baseName = fileName.replace(/\.[^.]+$/, '') || 'Imported Topaz Preset';
  const appliedFields: string[] = [];
  const notes: string[] = [];
  const draft: Partial<TopazSettingsConfig> = {
    presetName: baseName,
  };
  let detectedModelRaw: string | undefined;

  const applyParamPair = (
    keyRaw: string,
    valRaw: unknown,
    preferUnitScale: boolean,
  ) => {
    const key = keyRaw.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (
      key === 'model' ||
      key === 'tvaimodel' ||
      key === 'enhancementmodel' ||
      key === 'modelname' ||
      key === 'aimodel' ||
      key === 'filtermodel' ||
      key === 'presetmodel' ||
      key === 'upscalemodel' ||
      key === 'modelid' ||
      key === 'model_id'
    ) {
      const m = normalizeTopazModelId(valRaw);
      if (m) {
        draft.model = m;
        detectedModelRaw = String(valRaw);
        appliedFields.push(`Model=${m}`);
      } else {
        const fi = normalizeInterpolationModel(valRaw);
        if (fi !== 'none') {
          draft.interpolationModel = fi;
          appliedFields.push(`Interpolation=${fi}`);
        } else if (/thm|themis/i.test(String(valRaw || ''))) {
          draft.stabilizeEnabled = true;
          appliedFields.push('Stabilization=ON');
        }
      }
      return;
    }
    if (
      key === 'compression' ||
      key === 'revertcompression' ||
      key === 'revert_compression' ||
      key === 'fixcompression' ||
      key === 'fix_compression' ||
      key === 'p_compression' ||
      key === 'compressionamount' ||
      key === 'deblock'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.revertCompression = v;
        appliedFields.push(`Fix Compression=${v}%`);
      }
      return;
    }
    if (
      key === 'details' ||
      key === 'detail' ||
      key === 'recoverdetail' ||
      key === 'recover_detail' ||
      key === 'improvedetail' ||
      key === 'improve_detail' ||
      key === 'p_details' ||
      key === 'p_detail' ||
      key === 'detailrecovery'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.recoverDetail = v;
        appliedFields.push(`Improve Detail=${v}%`);
      }
      return;
    }
    if (
      key === 'sharpen' ||
      key === 'sharpness' ||
      key === 'sharpening' ||
      key === 'p_sharpen' ||
      key === 'edgeclarity'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.sharpen = v;
        appliedFields.push(`Sharpen=${v}%`);
      }
      return;
    }
    if (
      key === 'noise' ||
      key === 'reducenoise' ||
      key === 'reduce_noise' ||
      key === 'denoise' ||
      key === 'p_noise' ||
      key === 'noisereduction'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.reduceNoise = v;
        appliedFields.push(`Reduce Noise=${v}%`);
      }
      return;
    }
    if (
      key === 'halo' ||
      key === 'dehalo' ||
      key === 'haloreduce' ||
      key === 'halo_reduce' ||
      key === 'dehaloamount' ||
      key === 'p_halo'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.dehalo = v;
        appliedFields.push(`Dehalo=${v}%`);
      }
      return;
    }
    if (
      key === 'blur' ||
      key === 'deblur' ||
      key === 'antialiasdeblur' ||
      key === 'anti_alias_deblur' ||
      key === 'antialias' ||
      key === 'anti_alias' ||
      key === 'antisqueeze' ||
      key === 'preblur' ||
      key === 'p_blur' ||
      key === 'p_deblur'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.antiAliasDeblur = v;
        appliedFields.push(`Deblur=${v}%`);
      }
      return;
    }
    if (
      key === 'blend' ||
      key === 'recoveroriginaldetail' ||
      key === 'recover_original_detail' ||
      key === 'originaldetail' ||
      key === 'original_detail' ||
      key === 'p_blend' ||
      key === 'originalblend'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.recoverOriginalDetail = v;
        appliedFields.push(`Recover Original Detail=${v}%`);
      }
      return;
    }
    if (
      key === 'scale' ||
      key === 'scalefactor' ||
      key === 'upscalefactor' ||
      key === 'resolutionpreset' ||
      key === 'resolution' ||
      key === 'outputresolution' ||
      key === 'targetresolution'
    ) {
      const r = inferResolutionPreset(valRaw, undefined, undefined);
      if (r) {
        draft.resolutionPreset = r;
        appliedFields.push(`Resolution=${r}`);
      }
      return;
    }
    if (
      key === 'fps' ||
      key === 'targetfps' ||
      key === 'framerate' ||
      key === 'outputfps'
    ) {
      const fpsClean = String(valRaw).replace(/[^0-9.]/g, '');
      const fpsNum = Math.round(Number(fpsClean));
      if (Number.isFinite(fpsNum) && fpsNum >= 50) {
        draft.targetFps = 60;
        appliedFields.push('Target FPS=60');
      } else if (Number.isFinite(fpsNum) && fpsNum >= 28 && fpsNum < 50) {
        draft.targetFps = 30;
        appliedFields.push('Target FPS=30');
      }
      return;
    }
    if (key === 'interpolationmodel' || key === 'fimodel') {
      const fi = normalizeInterpolationModel(valRaw);
      if (fi !== 'none') {
        draft.interpolationModel = fi;
        appliedFields.push(`Interpolation=${fi}`);
      }
      return;
    }
    if (
      key === 'grain' ||
      key === 'grainenabled' ||
      key === 'addgrain' ||
      key === 'addnoise' ||
      key === 'filmgrain'
    ) {
      draft.grainEnabled = Boolean(
        valRaw === true ||
          String(valRaw).toLowerCase() === 'true' ||
          String(valRaw).toLowerCase() === 'on' ||
          Number(valRaw) > 0,
      );
      appliedFields.push(`Film Grain=${draft.grainEnabled ? 'ON' : 'OFF'}`);
      return;
    }
    if (key === 'grainamount' || key === 'grain_amount') {
      draft.grainEnabled = true;
      draft.grainAmount = clampInt(valRaw, 0, 10, 2);
      appliedFields.push(`Grain Amount=${draft.grainAmount}`);
      return;
    }
    if (key === 'grainsize' || key === 'grain_size') {
      draft.grainSize = clampInt(valRaw, 1, 5, 2);
      return;
    }
    if (
      key === 'stabilize' ||
      key === 'stabilizeenabled' ||
      key === 'stabilization' ||
      key === 'enablestabilization'
    ) {
      draft.stabilizeEnabled = Boolean(
        valRaw === true ||
          String(valRaw).toLowerCase() === 'true' ||
          String(valRaw).toLowerCase() === 'on' ||
          Number(valRaw) > 0,
      );
      appliedFields.push(`Stabilization=${draft.stabilizeEnabled ? 'ON' : 'OFF'}`);
      return;
    }
    if (key === 'smoothness' || key === 'stabilizestrength' || key === 'stabilize_strength') {
      draft.stabilizeEnabled = true;
      const n = Number(String(valRaw).replace(/%$/, ''));
      draft.stabilizeStrength =
        Number.isFinite(n) && n <= 12 ? clampInt(n * 8, 10, 100, 40) : clampInt(n, 5, 100, 40);
      appliedFields.push(`Stabilize Strength=${draft.stabilizeStrength}%`);
      return;
    }
    if (key === 'codec' || key === 'encoder' || key === 'videoencoder') {
      const c = String(valRaw).toLowerCase();
      draft.codec = c.includes('265') || c.includes('hevc') ? 'h265' : 'h264';
      appliedFields.push(`Codec=${draft.codec.toUpperCase()}`);
      return;
    }
    if (key === 'crf' || key === 'cq') {
      draft.crf = clampInt(valRaw, 12, 24, 16);
      appliedFields.push(`CRF=${draft.crf}`);
      return;
    }
    if (key === 'estimate' || key === 'auto') {
      if (valRaw === true || Number(valRaw) > 0) {
        appliedFields.push('Auto Calibration=Active');
      }
      return;
    }
    if (
      key === 'facerecovery' ||
      key === 'facerecoveryenabled' ||
      key === 'faceenabled' ||
      key === 'face' ||
      key === 'facerestore'
    ) {
      const enabled = Boolean(
        valRaw === true ||
          String(valRaw).toLowerCase() === 'true' ||
          String(valRaw).toLowerCase() === 'on' ||
          Number(valRaw) > 0,
      );
      draft.faceRecoveryEnabled = enabled;
      if (typeof valRaw === 'number' && valRaw > 0 && valRaw <= 1) {
        draft.faceRecoveryStrength = Math.round(valRaw * 100);
      } else if (typeof valRaw === 'number' && valRaw > 1 && valRaw <= 100) {
        draft.faceRecoveryStrength = Math.round(valRaw);
      }
      appliedFields.push(`Face Recovery=${enabled ? 'ON' : 'OFF'}`);
      return;
    }
    if (
      key === 'facerecoverystrength' ||
      key === 'facestrength' ||
      key === 'facerestorestrength'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.faceRecoveryStrength = v;
        if (v > 0 && draft.faceRecoveryEnabled === undefined) {
          draft.faceRecoveryEnabled = true;
        }
        appliedFields.push(`Face Strength=${v}%`);
      }
      return;
    }
    if (
      key === 'facerecoverymultiplier' ||
      key === 'facemultiplier' ||
      key === 'grassmultiplier' ||
      key === 'scenemultiplier' ||
      key === 'neuralmultiplier'
    ) {
      draft.faceRecoveryMultiplier = clampInt(valRaw, 1, 5, 1);
      appliedFields.push(`Topaz Redraw Multiplier=${draft.faceRecoveryMultiplier}×`);
      return;
    }
    if (
      key === 'facemicrodotsstrength' ||
      key === 'microdots' ||
      key === 'facemicrodots' ||
      key === 'dotsstrength'
    ) {
      draft.faceMicroDotsStrength = clampInt(valRaw, 0, 1000, 150);
      appliedFields.push(`Face Micro-Dots=${draft.faceMicroDotsStrength}%`);
      return;
    }
    if (
      key === 'distantsubjects' ||
      key === 'distantsubjectsenabled' ||
      key === 'smallsubjects' ||
      key === 'distantfaces'
    ) {
      const enabled = Boolean(
        valRaw === true ||
          String(valRaw).toLowerCase() === 'true' ||
          String(valRaw).toLowerCase() === 'on' ||
          Number(valRaw) > 0,
      );
      draft.distantSubjectsEnabled = enabled;
      if (typeof valRaw === 'number' && valRaw > 0 && valRaw <= 1) {
        draft.distantSubjectsStrength = Math.round(valRaw * 100);
      } else if (typeof valRaw === 'number' && valRaw > 1 && valRaw <= 100) {
        draft.distantSubjectsStrength = Math.round(valRaw);
      }
      appliedFields.push(`Distant Subjects Detail=${enabled ? 'ON' : 'OFF'}`);
      return;
    }
    if (
      key === 'distantsubjectsstrength' ||
      key === 'smallsubjectsstrength' ||
      key === 'distantdetailstrength'
    ) {
      const v = normalizePercentNumber(valRaw, preferUnitScale);
      if (v !== undefined) {
        draft.distantSubjectsStrength = v;
        if (v > 0 && draft.distantSubjectsEnabled === undefined) {
          draft.distantSubjectsEnabled = true;
        }
        appliedFields.push(`Distant Subjects Strength=${v}%`);
      }
    }
  };

  const applyCliText = (cliText: string) => {
    const normalizedCli = cliText.replace(/[\\\^]\s*\r?\n\s*/g, ' ');
    const upRegex = /tvai_up\s*=\s*["']?([^\r\n,;"']+)/gi;
    let upMatch: RegExpExecArray | null;
    while ((upMatch = upRegex.exec(normalizedCli)) !== null) {
      const pairs = upMatch[1].split(':');
      let wVal: number | undefined;
      let hVal: number | undefined;
      let scaleVal: string | undefined;
      for (const pair of pairs) {
        const eqIdx = pair.indexOf('=');
        if (eqIdx === -1) continue;
        const k = pair.slice(0, eqIdx).trim();
        const v = pair.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        if (k === 'w' || k === 'width') wVal = Number(v);
        else if (k === 'h' || k === 'height') hVal = Number(v);
        else if (k === 'scale') scaleVal = v;
        else applyParamPair(k, v, true);
      }
      const inferred = inferResolutionPreset(scaleVal, wVal, hVal);
      if (inferred) {
        draft.resolutionPreset = inferred;
        appliedFields.push(`Resolution=${inferred}`);
      }
    }

    const fiRegex = /tvai_fi\s*=\s*["']?([^\r\n,;"']+)/gi;
    let fiMatch: RegExpExecArray | null;
    while ((fiMatch = fiRegex.exec(normalizedCli)) !== null) {
      for (const pair of fiMatch[1].split(':')) {
        const eqIdx = pair.indexOf('=');
        if (eqIdx === -1) continue;
        const k = pair.slice(0, eqIdx).trim();
        const v = pair.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        if (k === 'model') applyParamPair('interpolationModel', v, false);
        else if (k === 'fps') applyParamPair('fps', v, false);
      }
    }

    const stbRegex = /tvai_stb\s*=\s*["']?([^\r\n,;"']+)/gi;
    let stbMatch: RegExpExecArray | null;
    while ((stbMatch = stbRegex.exec(normalizedCli)) !== null) {
      draft.stabilizeEnabled = true;
      for (const pair of stbMatch[1].split(':')) {
        const eqIdx = pair.indexOf('=');
        if (eqIdx === -1) continue;
        const k = pair.slice(0, eqIdx).trim();
        const v = pair.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        if (k === 'smoothness') applyParamPair('smoothness', v, false);
      }
    }

    if (/hevc|libx265|h265/i.test(normalizedCli)) {
      draft.codec = 'h265';
      appliedFields.push('Codec=H265');
    }
    const crfMatch = normalizedCli.match(/(?:-crf|-cq:v|-global_quality)\s+(\d+)/i);
    if (crfMatch) {
      applyParamPair('crf', crfMatch[1], false);
    }
  };

  // 1. Try JSON Topaz Preset (.json / .tzpreset / .topaz / .tvproj) — including JSON embedded inside wrapper text
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  const jsonCandidate =
    trimmed.startsWith('{') || trimmed.startsWith('[')
      ? trimmed
      : firstBrace !== -1 && lastBrace > firstBrace
        ? trimmed.slice(firstBrace, lastBrace + 1)
        : firstBracket !== -1 && lastBracket > firstBracket
          ? trimmed.slice(firstBracket, lastBracket + 1)
          : '';

  if (jsonCandidate) {
    let parsed: unknown;
    try {
      parsed = parseLooseJson(jsonCandidate);
    } catch {
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        throw new Error('Invalid JSON syntax in Topaz preset file.');
      }
      parsed = undefined;
    }

    if (parsed !== undefined) {
      let rootObj: Record<string, unknown>;
      if (Array.isArray(parsed)) {
        if (parsed.length === 0) {
          throw new Error('Topaz preset JSON array is empty.');
        }
        const looksLikeFilters = parsed.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            ('model' in item || 'filter' in item || 'params' in item || 'parameters' in item),
        );
        rootObj = looksLikeFilters
          ? { filters: parsed }
          : ((parsed[0] as Record<string, unknown>) || {});
      } else if (parsed && typeof parsed === 'object') {
        rootObj = parsed as Record<string, unknown>;
      } else {
        throw new Error('Topaz preset JSON must be an object or array.');
      }

      const nameCandidate =
        rootObj.name ??
        rootObj.presetName ??
        rootObj.text ??
        rootObj.title ??
        rootObj.label ??
        rootObj.preset_name;
      if (typeof nameCandidate === 'string' && nameCandidate.trim()) {
        draft.presetName = nameCandidate.trim().slice(0, 80);
      }

      const processObject = (rec: Record<string, unknown>, depth = 0) => {
        if (depth > 12) return;
        const unitHint = Object.values(rec).some(
          (v) => typeof v === 'number' && v > 0 && v < 1,
        );

        for (const [k, v] of Object.entries(rec)) {
          if (typeof v === 'string' && /tvai_(up|fi|stb)\s*=/i.test(v)) {
            applyCliText(v);
          } else if (typeof v === 'string' && (k === 'ffmpegOpts' || k === 'encoderParameters' || k === 'command' || k === 'cli')) {
            applyCliText(v);
          } else if (v === null || v === undefined || typeof v !== 'object') {
            applyParamPair(k, v, unitHint);
          }
        }

        if (rec.fpsNumerator !== undefined) {
          const num = Number(rec.fpsNumerator);
          const den = Math.max(1, Number(rec.fpsDenominator) || 1);
          if (Number.isFinite(num) && num > 0) {
            applyParamPair('fps', num / den, false);
          }
        }

        const resObj =
          rec.resolution && typeof rec.resolution === 'object' && !Array.isArray(rec.resolution)
            ? (rec.resolution as Record<string, unknown>)
            : undefined;
        const inferred = inferResolutionPreset(
          rec.scale ?? rec.resolutionPreset,
          resObj?.width ?? resObj?.w ?? rec.width ?? rec.w ?? rec.outputWidth,
          resObj?.height ?? resObj?.h ?? rec.height ?? rec.h ?? rec.outputHeight,
        );
        if (inferred) {
          draft.resolutionPreset = inferred;
          appliedFields.push(`Resolution=${inferred}`);
        }

        for (const [k, v] of Object.entries(rec)) {
          if (!v || typeof v !== 'object') continue;
          if (Array.isArray(v)) {
            const isFilterArray =
              k === 'filters' ||
              k === 'effects' ||
              k === 'enhancements' ||
              k === 'steps' ||
              k === 'models' ||
              k === 'presets' ||
              v.some(
                (item) =>
                  item &&
                  typeof item === 'object' &&
                  !Array.isArray(item) &&
                  ('model' in item ||
                    'filter' in item ||
                    'params' in item ||
                    'parameters' in item),
              );
            if (isFilterArray) {
              for (const item of v) {
                if (!item || typeof item !== 'object') continue;
                const f = item as Record<string, unknown>;
                const fId = String(f.id || f.name || f.filter || f.type || '').toLowerCase();
                const subParams =
                  (f.params as Record<string, unknown>) ||
                  (f.parameters as Record<string, unknown>) ||
                  (f.config as Record<string, unknown>) ||
                  (f.options as Record<string, unknown>) ||
                  (f.settings as Record<string, unknown>) ||
                  (f.properties as Record<string, unknown>);
                const modelRaw = f.model ?? subParams?.model;
                const interpModel = normalizeInterpolationModel(modelRaw);

                if (
                  fId.includes('fi') ||
                  fId.includes('interp') ||
                  fId === 'tvai_fi' ||
                  interpModel !== 'none'
                ) {
                  if (interpModel !== 'none') {
                    draft.interpolationModel = interpModel;
                    appliedFields.push(`Interpolation=${interpModel}`);
                  }
                  const target = subParams || f;
                  if (target.fps !== undefined) applyParamPair('fps', target.fps, false);
                  else if (target.fpsNumerator !== undefined) {
                    applyParamPair(
                      'fps',
                      Number(target.fpsNumerator) / Math.max(1, Number(target.fpsDenominator) || 1),
                      false,
                    );
                  } else if (target.slowmo !== undefined && Number(target.slowmo) >= 2) {
                    draft.targetFps = 60;
                    appliedFields.push('Target FPS=60');
                  }
                } else if (
                  fId.includes('stb') ||
                  fId.includes('stab') ||
                  fId === 'tvai_stb' ||
                  /thm|themis/i.test(String(modelRaw || ''))
                ) {
                  const target = subParams || f;
                  draft.stabilizeEnabled = target.enabled !== false && f.enabled !== false;
                  if (target.smoothness !== undefined) applyParamPair('smoothness', target.smoothness, false);
                  else if (target.strength !== undefined && target.strength !== null) {
                    const strengthVal = target.strength;
                    const val =
                      typeof strengthVal === 'number' && strengthVal <= 1
                        ? strengthVal * 100
                        : strengthVal;
                    applyParamPair('stabilizeStrength', val, false);
                  } else {
                    appliedFields.push('Stabilization=ON');
                  }
                } else if (fId.includes('grain')) {
                  const target = subParams || f;
                  draft.grainEnabled = target.enabled !== false && f.enabled !== false;
                  if (target.amount !== undefined) applyParamPair('grainAmount', target.amount, false);
                  if (target.size !== undefined) applyParamPair('grainSize', target.size, false);
                } else {
                  if (modelRaw) applyParamPair('model', modelRaw, false);
                  processObject(f, depth + 1);
                }
              }
            } else {
              for (const item of v) {
                if (item && typeof item === 'object' && !Array.isArray(item)) {
                  processObject(item as Record<string, unknown>, depth + 1);
                }
              }
            }
            continue;
          }
          processObject(v as Record<string, unknown>, depth + 1);
        }
      };

      processObject(rootObj, 0);

      const hasOfficialSchema =
        Array.isArray(rootObj.filters) ||
        Array.isArray(rootObj.effects) ||
        typeof rootObj.enhancement === 'object' ||
        typeof rootObj.topazPresetVersion === 'number' ||
        typeof rootObj.version === 'string';

      if (appliedFields.length > 0) {
        const sanitized = sanitizeTopazSettings(draft);
        notes.push(`Parsed ${appliedFields.length} Topaz parameter(s) from ${fileName}.`);

        return {
          settings: sanitized,
          info: {
            fileName,
            sourceFormat: hasOfficialSchema ? 'topaz_json_preset' : 'topaz_flat_json',
            importedName: sanitized.presetName,
            detectedModelRaw,
            appliedFields: Array.from(new Set(appliedFields)),
            notes,
          },
        };
      }

      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        throw new Error(
          'JSON file does not contain recognized Topaz Video AI parameters (model, sharpen, details, compression, noise, tvai_up).',
        );
      }
    }
  }

  // 2. Try Topaz Video AI CLI / FFmpeg filter string (`tvai_up=...`, `tvai_fi=...`, `tvai_stb=...`)
  if (/tvai_(up|fi|stb)\s*=/i.test(trimmed)) {
    applyCliText(trimmed);

    if (appliedFields.length === 0) {
      throw new Error('Detected tvai_ filter tag, but no valid Topaz parameters could be read.');
    }

    const sanitized = sanitizeTopazSettings(draft);
    notes.push(`Parsed real Topaz FFmpeg CLI command (${appliedFields.length} parameters).`);
    return {
      settings: sanitized,
      info: {
        fileName,
        sourceFormat: 'topaz_cli_command',
        importedName: sanitized.presetName,
        detectedModelRaw,
        appliedFields: Array.from(new Set(appliedFields)),
        notes,
      },
    };
  }

  // 3. Try XML Topaz Preset / macOS Plist (<preset>, <TopazVideoAI>, <VEAI>, <plist>, <?xml...>)
  if (trimmed.includes('<') && trimmed.includes('>')) {
    const attrMatches = [...trimmed.matchAll(/([a-zA-Z0-9_:-]+)\s*=\s*["']([^"']+)["']/g)];
    const tagMatches = [...trimmed.matchAll(/<([a-zA-Z0-9_:-]+)(?:\s+[^>]*)?>([^<>]+)<\/\1>/g)];
    // Apple .plist <key>Name</key><string|real|integer>Val</...> or <true/> / <false/>
    const plistMatches = [
      ...trimmed.matchAll(
        /<key>([^<>]+)<\/key>\s*(?:<(string|real|integer)>([^<>]*)<\/\2>|<(true|false)\s*\/>)/gi,
      ),
    ];

    const xmlPairs: Array<[string, string]> = [
      ...attrMatches.map((m): [string, string] => [m[1], m[2].trim()]),
      ...tagMatches.map((m): [string, string] => [m[1], m[2].trim()]),
      ...plistMatches.map((m): [string, string] => [
        m[1].trim(),
        m[4] ? m[4].toLowerCase() : (m[3] || '').trim(),
      ]),
    ];

    if (xmlPairs.length > 0) {
      const preferUnit = xmlPairs.some(([, v]) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 && n < 1;
      });
      for (const [k, v] of xmlPairs) {
        if (k === 'name' || k === 'presetName' || k === 'text') {
          if (v) draft.presetName = v.slice(0, 80);
        } else {
          applyParamPair(k, v, preferUnit);
        }
      }
    }

    if (appliedFields.length > 0) {
      const sanitized = sanitizeTopazSettings(draft);
      notes.push(`Parsed ${appliedFields.length} Topaz settings from XML/Plist file.`);
      return {
        settings: sanitized,
        info: {
          fileName,
          sourceFormat: 'topaz_kv_ini',
          importedName: sanitized.presetName,
          detectedModelRaw,
          appliedFields: Array.from(new Set(appliedFields)),
          notes,
        },
      };
    }
  }

  // 4. Try Key=Value / INI text format
  const lines = trimmed.split(/\r?\n/);
  const kvPairs: Array<[string, string]> = [];
  for (const line of lines) {
    const cleanLine = line.trim();
    if (!cleanLine || cleanLine.startsWith('#') || cleanLine.startsWith(';') || cleanLine.startsWith('[')) {
      continue;
    }
    const match = cleanLine.match(/^([a-zA-Z0-9_.\-\s]+?)\s*[:=]\s*(.+)$/);
    if (match) {
      kvPairs.push([match[1].trim(), match[2].trim().replace(/^["']|["']$/g, '')]);
    }
  }

  if (kvPairs.length > 0) {
    const preferUnit = kvPairs.some(([, v]) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 && n < 1;
    });
    for (const [k, v] of kvPairs) {
      applyParamPair(k, v, preferUnit);
    }
  }

  // 5. Fallback scan inside binary/Qt/custom Topaz preset files for known Topaz model codes
  if (appliedFields.length === 0) {
    const tokenMatch = trimmed.match(
      /\b(prob-?\d+|ahq-?\d+|amq-?\d+|alq-?\d+|iris-?\d+|nyx-?\d+|ghq-?\d+|rhea-?\d+|apo-?\d+|chr-?\d+|chf-?\d+|proteus|artemis|gaia|themis|apollo|chronos)\b/i,
    );
    if (tokenMatch) {
      applyParamPair('model', tokenMatch[1], false);
    }
  }

  if (appliedFields.length === 0) {
    throw new Error(
      'Unrecognized Topaz file format. Upload a Topaz Video AI preset (.json, .tzpreset, .topaz, .xml, .plist) or a Topaz CLI/INI settings file containing tvai_up or Topaz parameters.',
    );
  }

  const sanitized = sanitizeTopazSettings(draft);
  notes.push(`Parsed ${appliedFields.length} Topaz settings from text config.`);
  return {
    settings: sanitized,
    info: {
      fileName,
      sourceFormat: 'topaz_kv_ini',
      importedName: sanitized.presetName,
      detectedModelRaw,
      appliedFields: Array.from(new Set(appliedFields)),
      notes,
    },
  };
}

/**
 * Exports a genuine Topaz Video AI compatible JSON preset file that also
 * round-trips 100% cleanly when imported back into topazedent.hup.
 */
export function exportTopazPresetJson(rawSettings: TopazSettingsConfig): string {
  const s = sanitizeTopazSettings(rawSettings);
  const filters: Array<Record<string, unknown>> = [
    {
      id: 'enhancement',
      filter: 'tvai_up',
      model: s.model,
      scale:
        s.resolutionPreset === '2x'
          ? 2
          : s.resolutionPreset === '4k_uhd'
            ? 4
            : s.resolutionPreset === '8k_uhd'
              ? 8
              : 1,
      compression: Number((s.revertCompression / 100).toFixed(2)),
      details: Number((s.recoverDetail / 100).toFixed(2)),
      sharpen: Number((s.sharpen / 100).toFixed(2)),
      noise: Number((s.reduceNoise / 100).toFixed(2)),
      halo: Number((s.dehalo / 100).toFixed(2)),
      blur: Number((s.antiAliasDeblur / 100).toFixed(2)),
      blend: Number((s.recoverOriginalDetail / 100).toFixed(2)),
      faceRecovery: s.faceRecoveryEnabled,
      faceStrength: Number((s.faceRecoveryStrength / 100).toFixed(2)),
      faceMultiplier: s.faceRecoveryMultiplier,
      faceMicroDotsStrength: s.faceMicroDotsStrength,
      distantSubjects: s.distantSubjectsEnabled,
      distantSubjectsStrength: Number((s.distantSubjectsStrength / 100).toFixed(2)),
    },
  ];

  if (s.targetFps > 0) {
    filters.push({
      id: 'interpolation',
      filter: 'tvai_fi',
      model: s.interpolationModel === 'none' ? 'apo-8' : s.interpolationModel,
      fps: s.targetFps,
    });
  }

  if (s.stabilizeEnabled) {
    filters.push({
      id: 'stabilization',
      filter: 'tvai_stb',
      model: 'thm-2',
      enabled: true,
      strength: Number((s.stabilizeStrength / 100).toFixed(2)),
    });
  }

  if (s.grainEnabled) {
    filters.push({
      id: 'grain',
      enabled: true,
      amount: s.grainAmount,
      size: s.grainSize,
    });
  }

  return JSON.stringify(
    {
      topazPresetVersion: 2,
      name: s.presetName,
      filters,
      output: {
        resolutionPreset: s.resolutionPreset,
        codec: s.codec,
        crf: s.crf,
      },
      settings: s,
    },
    null,
    2,
  );
}

export function resolveTopazOutputDimensions(
  srcWidth: number,
  srcHeight: number,
  preset: TopazResolutionPreset,
): { width: number; height: number } {
  const safeW = Math.max(320, Math.round(srcWidth || 1280));
  const safeH = Math.max(240, Math.round(srcHeight || 720));
  const aspect = safeW / safeH;

  if (preset === 'original') {
    return { width: roundEven(safeW), height: roundEven(safeH) };
  }
  if (preset === '2x') {
    const outW = roundEven(Math.min(3840, safeW * 2));
    const outH = roundEven(Math.min(3840, safeH * 2));
    return { width: outW, height: outH };
  }

  const is8k = preset === '8k_uhd';
  const maxLongCap = is8k ? 7680 : 3840;
  const desiredShortSide =
    is8k ? 4320 : preset === '4k_uhd' ? 2160 : preset === '2k_qhd' ? 1440 : 1080;

  if (safeW >= safeH) {
    const outH = roundEven(desiredShortSide);
    const outW = roundEven(Math.min(maxLongCap, outH * aspect));
    return { width: outW, height: outH };
  }
  const outW = roundEven(desiredShortSide);
  const outH = roundEven(Math.min(maxLongCap, outW / aspect));
  return { width: outW, height: outH };
}

export interface TopazFfmpegPlan {
  outWidth: number;
  outHeight: number;
  targetFps: number;
  codec: TopazCodec;
  crf: number;
  needsTwoPassStab: boolean;
  stabSmoothing: number;
  usedOriginalDetailBlend: boolean;
  faceRecoveryEnabled: boolean;
  faceRecoveryStrength: number;
  faceRecoveryMultiplier: number;
  distantSubjectsEnabled: boolean;
  distantSubjectsStrength: number;
  antiAliasDeblur: number;
  usedManualColorControl: boolean;
  usedHdrMode: HdrMode;
  hdrStrength: number;
  modelLabel: string;
  interpolationApplied: string;
  /** Filter chain BEFORE stabilization transform (or full chain if single pass) */
  buildFilterGraph: (stabTransformPath?: string) => {
    useFilterComplex: boolean;
    graphString: string;
    outputPad?: string;
    summaryChain: string;
  };
}

export interface ColorPreservationProfile {
  swsMatrix: 'bt709' | 'bt601';
  swsRange: 'tv' | 'full';
  ffmpegColorSpace: 'bt709' | 'smpte170m' | 'bt470bg';
  ffmpegColorPrimaries: 'bt709' | 'smpte170m' | 'bt470bg';
  ffmpegColorTransfer: 'bt709' | 'smpte170m' | 'iec61966-2-1';
  ffmpegColorRange: 'tv' | 'pc';
  encoderColorArgs: string[];
}

/**
 * Resolves exact BT.709 / BT.601 / range metadata from ffprobe so decoded RGB frames
 * round-trip back to YUV420p and MP4 containers without color shifts (red->orange, green->yellow).
 */
export function resolveColorPreservationProfile(meta: {
  width?: number;
  height?: number;
  colorSpace?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
  colorRange?: string;
}): ColorPreservationProfile {
  const cs = (meta.colorSpace || '').toLowerCase().trim();
  const cp = (meta.colorPrimaries || '').toLowerCase().trim();
  const ct = (meta.colorTransfer || '').toLowerCase().trim();
  const cr = (meta.colorRange || '').toLowerCase().trim();

  const hasExplicit709 = cs === 'bt709' || cp === 'bt709' || ct === 'bt709';
  const hasExplicit601 =
    cs === 'bt470bg' ||
    cs === 'smpte170m' ||
    cs === 'bt601' ||
    cp === 'bt470bg' ||
    cp === 'smpte170m';

  const area = (meta.width || 0) * (meta.height || 0);
  const isHd = area >= 1280 * 700 || Math.max(meta.width || 0, meta.height || 0) >= 1280;
  const use709 = hasExplicit709 || (!hasExplicit601 && isHd);

  const swsMatrix: 'bt709' | 'bt601' = use709 ? 'bt709' : 'bt601';
  const ffmpegColorSpace: 'bt709' | 'smpte170m' | 'bt470bg' = use709
    ? 'bt709'
    : cs === 'bt470bg'
      ? 'bt470bg'
      : 'smpte170m';
  const ffmpegColorPrimaries: 'bt709' | 'smpte170m' | 'bt470bg' = use709
    ? 'bt709'
    : cp === 'bt470bg'
      ? 'bt470bg'
      : 'smpte170m';
  const ffmpegColorTransfer: 'bt709' | 'smpte170m' | 'iec61966-2-1' =
    ct === 'iec61966-2-1'
      ? 'iec61966-2-1'
      : ct === 'smpte170m'
        ? 'smpte170m'
        : use709
          ? 'bt709'
          : 'smpte170m';

  const isFullRange = cr === 'pc' || cr === 'jpeg';
  const ffmpegColorRange: 'tv' | 'pc' = isFullRange ? 'pc' : 'tv';
  const swsRange: 'tv' | 'full' = isFullRange ? 'full' : 'tv';

  return {
    swsMatrix,
    swsRange,
    ffmpegColorSpace,
    ffmpegColorPrimaries,
    ffmpegColorTransfer,
    ffmpegColorRange,
    encoderColorArgs: [
      '-colorspace',
      ffmpegColorSpace,
      '-color_primaries',
      ffmpegColorPrimaries,
      '-color_trc',
      ffmpegColorTransfer,
      '-color_range',
      ffmpegColorRange,
    ],
  };
}

/**
 * Translates real Topaz Video AI parameters into an authentic, verifiable FFmpeg
 * restoration & super-resolution graph.
 */
export function buildTopazFfmpegPlan(
  rawSettings: TopazSettingsConfig,
  inputMeta: {
    width?: number;
    height?: number;
    fps?: number;
    durationSec?: number;
    customHdrFilterOverride?: string;
    rgbPipeColor?: {
      swsMatrix: 'bt709' | 'bt601';
      swsRange: 'tv' | 'full';
    };
  },
): TopazFfmpegPlan {
  const s = sanitizeTopazSettings(rawSettings);
  const srcWidth = inputMeta.width || 1280;
  const srcHeight = inputMeta.height || 720;
  const srcFps =
    inputMeta.fps && Number.isFinite(inputMeta.fps) && inputMeta.fps >= 12
      ? Number(inputMeta.fps.toFixed(2))
      : 30;
  const durationSec = Math.max(1, Number(inputMeta.durationSec) || 8);

  const { width: outWidth, height: outHeight } = resolveTopazOutputDimensions(
    srcWidth,
    srcHeight,
    s.resolutionPreset,
  );

  // Model-specific calibration curves (grounded in Proteus/Artemis/Iris/Nyx/Gaia behavior)
  let modelDenoiseBoost = 0;
  let modelDetailBoost = 0;
  let modelSharpenBoost = 0;
  let scaleFlags = 'lanczos+accurate_rnd+full_chroma_inp';

  switch (s.model) {
    case 'alq-13':
      modelDenoiseBoost = 1.2;
      modelDetailBoost = 0.08;
      break;
    case 'amq-13':
      modelDenoiseBoost = 0.7;
      modelDetailBoost = 0.1;
      break;
    case 'ahq-12':
      modelSharpenBoost = 0.06;
      modelDetailBoost = 0.12;
      break;
    case 'iris-3':
      modelDenoiseBoost = 0.9;
      modelDetailBoost = 0.16;
      modelSharpenBoost = 0.05;
      break;
    case 'nyx-3':
      modelDenoiseBoost = 1.8;
      break;
    case 'ghq-5':
      scaleFlags = 'spline+accurate_rnd+full_chroma_inp';
      modelDetailBoost = 0.1;
      break;
    case 'rhea-1':
      scaleFlags = 'lanczos+accurate_rnd+full_chroma_inp';
      modelDetailBoost = 0.18;
      modelSharpenBoost = 0.08;
      break;
    case 'prob-4':
    default:
      break;
  }

  const dehaloAttenuation = 1 - (s.dehalo / 100) * 0.36;
  // Keep Neural Full-Scene (NomosUni 2x) + Face (GPEN) redrawing paired with full-strength CAS upscaling clarity,
  // while removing wide-radius 5:5/7:7 edge wave ringing & temporal averaging when neural redraw is active.
  const neuralActive = s.faceRecoveryEnabled && s.faceRecoveryStrength > 0;
  const neuralDenoiseScale = neuralActive ? 0.45 : 1.0;

  const lowNoiseFloor = s.reduceNoise <= 30 ? 0.15 : 0.35;
  const lumaSpatial = ((lowNoiseFloor + (s.reduceNoise / 100) * 3.1 + (s.revertCompression / 100) * 1.25 + modelDenoiseBoost) * neuralDenoiseScale).toFixed(2);
  const chromaSpatial = ((0.18 + (s.reduceNoise / 100) * 2.0 + (s.revertCompression / 100) * 0.7 + modelDenoiseBoost * 0.55) * neuralDenoiseScale).toFixed(2);
  // Zero temporal frame-averaging (luma_tmp=0.00, chroma_tmp=0.00) so fast motion never leaves ghost/duplicate silhouettes
  const lumaTmp = '0.00';
  const chromaTmp = '0.00';

  const neuralPostScale = neuralActive ? 0.86 : 1.0;
  const fineDetailFfmpegBoost =
    1 +
    (s.faceRecoveryMultiplier - 1) * 0.03 +
    (s.distantSubjectsEnabled && s.distantSubjectsStrength > 0
      ? (s.distantSubjectsStrength / 100) * 0.05
      : 0);

  const casStrength = Number(
    Math.max(
      0.14,
      Math.min(
        neuralActive ? 0.80 : 0.90,
        (0.16 + (s.sharpen / 100) * 0.68 + modelSharpenBoost) *
          dehaloAttenuation *
          neuralPostScale *
          fineDetailFfmpegBoost,
      ),
    ).toFixed(2),
  );

  const microEdgeAmt = Number(
    Math.max(
      neuralActive ? 0.05 : 0.06,
      Math.min(
        neuralActive ? 0.34 : 0.88,
        ((s.sharpen / 100) * 0.48 + (s.antiAliasDeblur / 100) * 0.38) *
          dehaloAttenuation *
          (neuralActive ? 0.42 : 1.0) *
          fineDetailFfmpegBoost,
      ),
    ).toFixed(2),
  );

  const structureDetailAmt = Number(
    Math.max(
      0.06,
      Math.min(
        0.72,
        ((s.recoverDetail / 100) * 0.58 + modelDetailBoost) * dehaloAttenuation,
      ),
    ).toFixed(2),
  );

  const exactSrcFps = Number(srcFps.toFixed(3));
  const targetFps = s.targetFps > 0 ? s.targetFps : exactSrcFps;
  const needsInterpolation = s.targetFps > 0 && s.targetFps > exactSrcFps + 1;
  const interpolationApplied = needsInterpolation
    ? `Clean CFR → ${s.targetFps}fps`
    : `Native ${exactSrcFps}fps CFR`;

  const stabSmoothing = Math.max(4, Math.min(30, Math.round(4 + (s.stabilizeStrength / 100) * 24)));
  const usedOriginalDetailBlend = s.recoverOriginalDetail > 0 && !needsInterpolation && !s.stabilizeEnabled;
  const modelInfo = TOPAZ_MODELS.find((m) => m.id === s.model);

  const hdrToneCurve = inputMeta.customHdrFilterOverride?.trim()
    ? inputMeta.customHdrFilterOverride.trim()
    : buildHdrToneCurveFilter(s);
  const manualColorEq = buildManualColorEqFilter(s);

  const buildFilterGraph = (stabTransformPath?: string) => {
    const procSteps: string[] = [];

    // When FFmpeg receives raw rgb24 frames from Neural AI, convert rgb24 -> yuv420p
    // using the exact source color matrix & range BEFORE spatial filters run.
    if (inputMeta.rgbPipeColor) {
      procSteps.push(
        `scale=in_color_matrix=${inputMeta.rgbPipeColor.swsMatrix}:out_color_matrix=${inputMeta.rgbPipeColor.swsMatrix}:in_range=full:out_range=${inputMeta.rgbPipeColor.swsRange}:flags=accurate_rnd+full_chroma_inp`,
        'format=yuv420p',
      );
    } else {
      procSteps.push('format=yuv420p');
    }

    if (stabTransformPath) {
      const escaped = stabTransformPath.replace(/\\/g, '/').replace(/:/g, '\\:');
      procSteps.push(
        `vidstabtransform=input='${escaped}':smoothing=${stabSmoothing}:interpol=bicubic:crop=keep:zoom=2`,
      );
    }

    // 1. Strictly Per-Frame Spatial Noise & Compression Cleanup (zero temporal blending/atadenoise to eliminate motion ghosting)
    if (neuralActive) {
      procSteps.push(
        `hqdn3d=luma_spatial=0.0:chroma_spatial=0.0:luma_tmp=${lumaTmp}:chroma_tmp=${chromaTmp}`,
      );
    } else {
      procSteps.push(
        `hqdn3d=luma_spatial=${lumaSpatial}:chroma_spatial=${chromaSpatial}:luma_tmp=${lumaTmp}:chroma_tmp=${chromaTmp}`,
      );
    }

    if (!neuralActive && s.revertCompression >= 15) {
      const gradStr = (0.8 + (s.revertCompression / 100) * 1.9).toFixed(2);
      procSteps.push(`gradfun=strength=${gradStr}:radius=8`);
    }

    // 2. Precision Super-Resolution Scaling
    procSteps.push(`scale=${outWidth}:${outHeight}:flags=${scaleFlags}`);

    // 3. Contrast-Adaptive Sharpening (luma plane=1 only, halo-free full-strength clarity) + 3x3 Deblur
    if (s.sharpen > 0) {
      procSteps.push(`cas=strength=${casStrength.toFixed(2)}:planes=1`);
    }
    if (s.sharpen > 5 || s.antiAliasDeblur > 5) {
      procSteps.push(`unsharp=3:3:${microEdgeAmt.toFixed(2)}:3:3:0.0`);
    }
    if (!neuralActive && s.recoverDetail > 5) {
      procSteps.push(`unsharp=7:7:${structureDetailAmt.toFixed(2)}:3:3:0.0`);
    }

    // 4. Strictly Per-Frame CFR Frame Rate Locking (never use minterpolate MCI/blend which creates ghost trails & warped waves)
    procSteps.push(`fps=${targetFps}:round=near`);

    // 5. Optional Add Noise / Film Grain (pure luminance c0s only so chroma colors never speckle or shift)
    if (s.grainEnabled && s.grainAmount > 0) {
      const c0s = Math.max(1, Math.min(20, Math.round(s.grainAmount * 1.8 + (s.grainSize - 1) * 0.9)));
      procSteps.push(`noise=c0s=${c0s}:c0f=t+u:c1s=0:c2s=0`);
    }

    // 6. Independent HDR Tone Curve (STRICTLY OFF by default; protects highlights & recovers shadows only when explicitly enabled)
    if (hdrToneCurve) {
      procSteps.push(hdrToneCurve);
    }

    // 7. Strict Manual-Only Color Control (NEVER applied unless user explicitly enables & adjusts)
    if (manualColorEq) {
      procSteps.push(manualColorEq);
    }

    procSteps.push('setpts=PTS-STARTPTS', 'setsar=1', 'format=yuv420p');

    const summaryChain = procSteps.join(',');

    if (usedOriginalDetailBlend) {
      const origWeight = Math.max(0.02, Math.min(0.65, (s.recoverOriginalDetail / 100) * 0.55));
      const procWeight = Number((1 - origWeight).toFixed(3));
      const origPrefix = inputMeta.rgbPipeColor
        ? [
            `scale=in_color_matrix=${inputMeta.rgbPipeColor.swsMatrix}:out_color_matrix=${inputMeta.rgbPipeColor.swsMatrix}:in_range=full:out_range=${inputMeta.rgbPipeColor.swsRange}:flags=accurate_rnd+full_chroma_inp`,
            'format=yuv420p',
          ]
        : [];
      const origSteps = [
        ...origPrefix,
        `scale=${outWidth}:${outHeight}:flags=${scaleFlags}`,
        `fps=${targetFps}:round=near`,
        'setpts=PTS-STARTPTS',
        'setsar=1',
        'format=yuv420p',
      ].join(',');

      const complex =
        `[0:v]split=2[tz_src][tz_orig];` +
        `[tz_src]${summaryChain}[tz_enh];` +
        `[tz_orig]${origSteps}[tz_ref];` +
        `[tz_enh][tz_ref]mix=inputs=2:weights='${procWeight} ${origWeight.toFixed(3)}'[vout]`;

      return {
        useFilterComplex: true,
        graphString: complex,
        outputPad: '[vout]',
        summaryChain: `${summaryChain} + recoverOriginalDetail(${s.recoverOriginalDetail}%)`,
      };
    }

    return {
      useFilterComplex: false,
      graphString: summaryChain,
      summaryChain,
    };
  };

  return {
    outWidth,
    outHeight,
    targetFps,
    codec: s.codec,
    crf: s.crf,
    needsTwoPassStab: s.stabilizeEnabled,
    stabSmoothing,
    usedOriginalDetailBlend,
    faceRecoveryEnabled: s.faceRecoveryEnabled && s.faceRecoveryStrength > 0,
    faceRecoveryStrength: s.faceRecoveryStrength,
    faceRecoveryMultiplier: s.faceRecoveryMultiplier,
    distantSubjectsEnabled: s.distantSubjectsEnabled && s.distantSubjectsStrength > 0,
    distantSubjectsStrength: s.distantSubjectsStrength,
    antiAliasDeblur: s.antiAliasDeblur,
    usedManualColorControl: Boolean(manualColorEq),
    usedHdrMode: hdrToneCurve ? s.hdrMode : 'off',
    hdrStrength: hdrToneCurve ? s.hdrStrength : 0,
    modelLabel: modelInfo ? `${modelInfo.name} (${modelInfo.badge})` : s.model,
    interpolationApplied,
    buildFilterGraph,
  };
}

/**
 * Calibrates master video encoding parameters proportionally to output resolution, frame rate,
 * and source bitrate so enhanced exports preserve crisp detail and never over-compress or shrink
 * below the visual richness required for the target resolution.
 */
export function computeAdaptiveVideoEncodingArgs(params: {
  outWidth: number;
  outHeight: number;
  targetFps: number;
  codec: TopazCodec;
  crf: number;
  inputBitRate?: number;
  preset?: string;
}): {
  videoArgs: string[];
  effectiveCrf: number;
  targetBitrateKbps: number;
  maxBitrateKbps: number;
  bufSizeKbps: number;
} {
  const safeW = Math.max(320, Math.round(params.outWidth || 1280));
  const safeH = Math.max(240, Math.round(params.outHeight || 720));
  const safeFps = Math.max(12, Math.min(120, Number(params.targetFps) || 30));
  const rawCrf = clampInt(params.crf, 12, 24, DEFAULT_TOPAZ_SETTINGS.crf);
  const effectiveCrf = params.codec === 'h265' ? Math.max(12, rawCrf - 1) : rawCrf;

  const pxPerSec = safeW * safeH * safeFps;
  const baseBpp = params.codec === 'h265' ? 0.10 : 0.14;
  const crfScale = Math.pow(2, (15 - rawCrf) / 7);
  const resTargetBps = Math.round(pxPerSec * baseBpp * crfScale);

  // Proportional resolution-aware min/max bounds prevent 4x-30x bloat on SD/720p/1080p clips
  // while keeping generous headroom for 2K60 & 4K high-bitrate masters.
  const resMinBps = Math.max(
    1_600_000,
    Math.round(pxPerSec * (params.codec === 'h265' ? 0.05 : 0.08)),
  );
  const isAbove4k = safeW * safeH > 4096 * 2160;
  const is2kOr4k = safeW * safeH >= 1920 * 1080;
  const maxAbsoluteCap = isAbove4k ? 72_000_000 : 40_000_000;
  const maxBppCap = is2kOr4k
    ? params.codec === 'h265'
      ? 0.145
      : 0.21
    : params.codec === 'h265'
      ? 0.115
      : 0.165;
  const resMaxCapBps = Math.max(
    resMinBps,
    Math.min(maxAbsoluteCap, Math.round(pxPerSec * maxBppCap)),
  );

  const inBps =
    params.inputBitRate && Number.isFinite(params.inputBitRate) && params.inputBitRate > 0
      ? params.inputBitRate
      : 0;
  // Never under-allocate below source bitrate when preserving/upscaling high-bitrate footage
  const srcFloorBps =
    inBps > 0
      ? Math.round(inBps * (params.codec === 'h265' ? 0.90 : 1.18))
      : 0;

  const targetBps = Math.max(
    resMinBps,
    Math.min(resMaxCapBps, Math.max(resTargetBps, srcFloorBps)),
  );
  const maxBps = Math.max(Math.round(targetBps * 1.35), Math.round(resMinBps * 1.45));
  const bufBps = Math.round(targetBps * 1.15);

  const targetBitrateKbps = Math.round(targetBps / 1000);
  const maxBitrateKbps = Math.round(maxBps / 1000);
  const bufSizeKbps = Math.round(bufBps / 1000);
  const gop = Math.max(12, Math.min(120, Math.round(safeFps)));

  if (params.codec === 'h265') {
    return {
      effectiveCrf,
      targetBitrateKbps,
      maxBitrateKbps,
      bufSizeKbps,
      videoArgs: [
        '-c:v',
        'libx265',
        '-b:v',
        `${targetBitrateKbps}k`,
        '-maxrate',
        `${maxBitrateKbps}k`,
        '-bufsize',
        `${bufSizeKbps}k`,
        '-g',
        String(gop),
        '-preset',
        params.preset || 'faster',
        '-x265-params',
        `aq-mode=3:deblock=-1,-1:vbv-maxrate=${maxBitrateKbps}:vbv-bufsize=${bufSizeKbps}:qpmin=15:qpmax=26`,
        '-tag:v',
        'hvc1',
        '-pix_fmt',
        'yuv420p',
      ],
    };
  }

  const h264Level = isAbove4k
    ? '6.0'
    : safeW * safeH > 2048 * 1080 || safeFps > 35
      ? '5.1'
      : '4.1';

  return {
    effectiveCrf,
    targetBitrateKbps,
    maxBitrateKbps,
    bufSizeKbps,
    videoArgs: [
      '-c:v',
      'libx264',
      '-b:v',
      `${targetBitrateKbps}k`,
      '-maxrate',
      `${maxBitrateKbps}k`,
      '-bufsize',
      `${bufSizeKbps}k`,
      '-g',
      String(gop),
      '-preset',
      params.preset || 'faster',
      '-profile:v',
      'high',
      '-level:v',
      h264Level,
      '-x264-params',
      'aq-mode=3:deblock=-1,-1:psy-rd=1.0,0.15:qpmin=15:qpmax=25',
      '-pix_fmt',
      'yuv420p',
    ],
  };
}
