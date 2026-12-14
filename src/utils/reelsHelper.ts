import type { AiStudioJobPublic, ReelItem, ReelPresetSnapshot, TopazSettingsConfig } from '../types/studio';
import { DEFAULT_TOPAZ_SETTINGS, sanitizeTopazSettings } from './topazEngine';

const VIEWER_ID_KEY = 'topazedent_viewer_id_v1';

export function getOrCreateAnonymousViewerId(): string {
  try {
    const existing = window.localStorage.getItem(VIEWER_ID_KEY);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const created = `v-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
    window.localStorage.setItem(VIEWER_ID_KEY, created);
    return created;
  } catch {
    return `v-${Date.now().toString(36)}`;
  }
}

export function buildJobQualitySnapshotText(job: AiStudioJobPublic): string {
  const out = job.outputVideo;
  const dims = out?.width && out?.height ? `${out.width}×${out.height}` : out?.qualityLabel || 'Enhanced MP4';
  const fps = out?.fps ? `${out.fps}fps CFR` : 'CFR';
  const isTopazLike = job.type === 'topaz_studio' || job.type === 'ultra_10x';
  const hdrLine =
    job.type === 'ultra_10x' && job.hdrBlendSummary
      ? job.hdrBlendSummary
      : isTopazLike
        ? job.topazSettings?.hdrEnabled && job.topazSettings.hdrMode !== 'off'
          ? `${job.topazSettings.hdrMode.toUpperCase()} (${job.topazSettings.hdrStrength}%)`
          : 'OFF (Original Range)'
        : job.hdrEnabled && job.hdrMode && job.hdrMode !== 'off'
          ? `${job.hdrMode.toUpperCase()} (${job.hdrStrength ?? 0}%)`
          : 'OFF (Original Range)';

  const colorLine = isTopazLike
    ? job.topazSettings?.colorAdjustmentEnabled
      ? `Manual (Sat ${job.topazSettings.colorSaturation}% / Con ${job.topazSettings.colorContrast}% / Bri ${job.topazSettings.colorBrightness} / Gam ${job.topazSettings.colorGamma}%)`
      : 'Original Locked (100%)'
    : job.colorAdjustmentEnabled
      ? `Manual (Sat ${job.colorSaturation ?? 100}% / Con ${job.colorContrast ?? 100}%)`
      : 'Original Locked (100%)';

  if (job.type === 'edit_studio') {
    return [
      'topazedent.hup — After Effects × CapCut Edit Studio',
      `Output: ${out?.qualityLabel || 'CFR MP4'} (${dims} · ${fps})`,
      `Timeline: ${job.editSummary || `${job.editProject?.clips.length || 1} clips`}`,
      JSON.stringify({ type: 'edit_studio', project: job.editProject }),
    ].join('\n');
  }

  if (isTopazLike && job.topazSettings) {
    const s = job.topazSettings;
    return [
      job.type === 'ultra_10x'
        ? `topazedent.hup — Ultra 10× Master & Smart HDR`
        : `topazedent.hup — Quality & Studio Settings`,
      `Quality: ${out?.qualityLabel || s.resolutionPreset} (${dims} · ${fps})`,
      `Engine: ${job.type === 'ultra_10x' ? 'Ultra 10× Auto-Master' : `Topaz ${s.model}`} · Preset: ${s.presetName}`,
      `Params: Compression=${s.revertCompression}% | Detail=${s.recoverDetail}% | Sharpen=${s.sharpen}% | Denoise=${s.reduceNoise}% | Deblur=${s.antiAliasDeblur}% | Dehalo=${s.dehalo}%`,
      `Scene & Face Multiplier: ${s.faceRecoveryMultiplier}x | Fine Details/Text/Eyelashes: ${s.distantSubjectsEnabled ? `${s.distantSubjectsStrength}%` : 'Off'}`,
      `HDR: ${hdrLine} | Color: ${colorLine}`,
      JSON.stringify({ type: job.type, settings: s }),
    ].join('\n');
  }

  return [
    `topazedent.hup — Quality & AI Settings`,
    `Quality: ${out?.qualityLabel || job.upscaleTarget || '2K'} (${dims} · ${fps})`,
    `Mode: ${job.upscaleTarget || '2k_qhd'} | Multiplier: ${job.faceRecoveryMultiplier ?? 1}x`,
    `HDR: ${hdrLine} | Color: ${colorLine}`,
    JSON.stringify({
      type: 'upscale',
      target: job.upscaleTarget || '2k_qhd',
      faceRecoveryMultiplier: job.faceRecoveryMultiplier ?? 1,
      distantSubjectsEnabled: Boolean(job.distantSubjectsEnabled),
      distantSubjectsStrength: job.distantSubjectsStrength ?? 75,
      hdrEnabled: Boolean(job.hdrEnabled),
      hdrMode: job.hdrMode || 'off',
      hdrStrength: job.hdrStrength ?? 0,
      colorAdjustmentEnabled: Boolean(job.colorAdjustmentEnabled),
    }),
  ].join('\n');
}

export function buildReelSettingsText(reel: ReelItem): string {
  const snap = reel.settingsSnapshot;
  const dims = reel.width && reel.height ? `${reel.width}×${reel.height}` : reel.qualityLabel;
  const fps = reel.fps ? `${reel.fps}fps CFR` : 'CFR';
  return [
    `topazedent.hup — "${reel.title}" by ${reel.authorName}`,
    `Quality: ${reel.qualityLabel} (${dims} · ${fps})`,
    `Summary: ${snap.qualitySummary}`,
    JSON.stringify(snap),
  ].join('\n');
}

export function snapshotToTopazSettings(snap: ReelPresetSnapshot): TopazSettingsConfig {
  if (snap.topazSettings) {
    return sanitizeTopazSettings(snap.topazSettings);
  }
  const resPreset =
    snap.upscaleTarget === '8k_uhd'
      ? '8k_uhd'
      : snap.upscaleTarget === '4k_uhd'
        ? '4k_uhd'
        : snap.upscaleTarget === '2k_qhd'
          ? '2k_qhd'
          : 'original';

  return sanitizeTopazSettings({
    ...DEFAULT_TOPAZ_SETTINGS,
    presetName: `Reel Preset · ${snap.resolutionLabel || resPreset}`,
    resolutionPreset: resPreset,
    sharpen: snap.sharpenPercent ?? DEFAULT_TOPAZ_SETTINGS.sharpen,
    reduceNoise: snap.reduceNoisePercent ?? DEFAULT_TOPAZ_SETTINGS.reduceNoise,
    grainEnabled: (snap.addNoisePercent ?? 0) > 0,
    grainAmount: snap.addNoisePercent ? Math.max(1, Math.min(10, Math.round(snap.addNoisePercent / 10))) : 2,
    faceRecoveryMultiplier: snap.faceRecoveryMultiplier ?? 1,
    faceMicroDotsStrength: snap.faceMicroDotsStrength ?? 150,
    distantSubjectsEnabled: Boolean(snap.distantSubjectsEnabled),
    distantSubjectsStrength: snap.distantSubjectsStrength ?? 75,
    hdrEnabled: Boolean(snap.hdrEnabled && snap.hdrMode && snap.hdrMode !== 'off'),
    hdrMode: snap.hdrEnabled && snap.hdrMode ? snap.hdrMode : 'off',
    hdrStrength: snap.hdrEnabled ? snap.hdrStrength ?? 0 : 0,
    colorAdjustmentEnabled: Boolean(snap.colorAdjustmentEnabled),
    colorSaturation: snap.colorAdjustmentEnabled ? snap.colorSaturation ?? 100 : 100,
    colorContrast: snap.colorAdjustmentEnabled ? snap.colorContrast ?? 100 : 100,
    colorBrightness: snap.colorAdjustmentEnabled ? snap.colorBrightness ?? 0 : 0,
    colorGamma: snap.colorAdjustmentEnabled ? snap.colorGamma ?? 100 : 100,
  });
}
