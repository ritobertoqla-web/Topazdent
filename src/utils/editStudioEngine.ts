import type {
  EditAeTemplatePreset,
  EditAspectPreset,
  EditAudioConfig,
  EditBlendMode,
  EditClipSegment,
  EditColorCorrectionConfig,
  EditEasingType,
  EditFxConfig,
  EditKeyframe,
  EditPipOverlay,
  EditSpeedRampPreset,
  EditStickerOverlay,
  EditStudioBackupBundle,
  EditStudioProject,
  EditStyleLook,
  EditTextOverlay,
  EditTopazDetailConfig,
  EditTransitionType,
  SavedTransitionPreset,
} from '../types/studio';

export const DEFAULT_EDIT_AUDIO: EditAudioConfig = {
  masterVolumePct: 100,
  masterMuted: false,
  fadeInSec: 0,
  fadeOutSec: 0,
};

export const DEFAULT_EDIT_TOPAZ_DETAIL: EditTopazDetailConfig = {
  enabled: false,
  detailPct: 0,
  sharpenPct: 0,
  faceClarityPct: 0,
};

export const DEFAULT_EDIT_PROJECT: EditStudioProject = {
  id: 'proj-default',
  projectName: 'CapCut × AE Timeline',
  targetCfrFps: 30,
  aspectPreset: 'original',
  draftPreview: false,
  audio: { ...DEFAULT_EDIT_AUDIO },
  topazDetail: { ...DEFAULT_EDIT_TOPAZ_DETAIL },
  clips: [
    {
      id: 'clip-1',
      label: 'Clip 1',
      sourceKind: 'primary',
      trimStartSec: 0,
      trimEndSec: 6,
      speed: 1,
      speedRamp: 'none',
      reversed: false,
      transitionIn: 'none',
      transitionDurationSec: 0.4,
      muted: false,
    },
  ],
  keyframes: [
    {
      id: 'kf-0',
      timeSec: 0,
      scalePct: 100,
      panXPct: 0,
      panYPct: 0,
      rotationDeg: 0,
      opacityPct: 100,
      easing: 'ease_in_out',
      ccBrightnessOffset: 0,
      ccContrastOffset: 0,
      ccSaturationOffset: 0,
    },
  ],
  fx: {
    shakeStrength: 0,
    zoomPulseStrength: 0,
    flashStrength: 0,
    motionBlurAmount: 0,
    glowIntensity: 0,
    vignetteAmount: 0,
    styleLook: 'none',
  },
  cc: {
    ccEnabled: false,
    brightness: 0,
    exposure: 0,
    contrast: 100,
    saturation: 100,
    highlights: 0,
    shadows: 0,
    temperature: 0,
    sharpen: 0,
    subtleGlow: 0,
    coldCc: 0,
    lightStreaks: 0,
  },
  overlays: [],
  pipOverlays: [],
  stickers: [],
  appliedTemplateId: undefined,
  importedAeReport: null,
  aiInspectionReport: null,
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeEditStudioProject(
  raw?: Partial<EditStudioProject> | null,
): EditStudioProject {
  const src = raw || {};
  const targetCfrFps: 24 | 30 | 60 =
    src.targetCfrFps === 24 || src.targetCfrFps === 60 ? src.targetCfrFps : 30;
  const aspectPreset: EditAspectPreset =
    src.aspectPreset === '9:16' ||
    src.aspectPreset === '16:9' ||
    src.aspectPreset === '1:1' ||
    src.aspectPreset === 'original'
      ? src.aspectPreset
      : 'original';

  const rawClips = Array.isArray(src.clips) && src.clips.length > 0 ? src.clips : DEFAULT_EDIT_PROJECT.clips;
  const clips: EditClipSegment[] = rawClips.slice(0, 24).map((c, idx) => {
    const start = clampNum(c?.trimStartSec, 0, 600, 0);
    const endRaw = clampNum(c?.trimEndSec, start + 0.25, 600, start + 4);
    const end = Math.max(start + 0.25, endRaw);
    const speedRamp: EditSpeedRampPreset =
      c?.speedRamp === 'hero_slow' ||
      c?.speedRamp === 'pulse_ramp' ||
      c?.speedRamp === 'bullet_ramp'
        ? c.speedRamp
        : 'none';
    const transitionIn: EditTransitionType =
      c?.transitionIn === 'crossfade' ||
      c?.transitionIn === 'flash' ||
      c?.transitionIn === 'zoom_blur' ||
      c?.transitionIn === 'wipe_left'
        ? c.transitionIn
        : 'none';

    return {
      id: typeof c?.id === 'string' && c.id.trim() ? c.id.trim() : `clip-${idx + 1}`,
      label: typeof c?.label === 'string' && c.label.trim() ? c.label.trim().slice(0, 48) : `Clip ${idx + 1}`,
      sourceKind: c?.sourceKind === 'sample' ? 'sample' : 'primary',
      trimStartSec: Number(start.toFixed(2)),
      trimEndSec: Number(end.toFixed(2)),
      speed: Number(clampNum(c?.speed, 0.25, 4, 1).toFixed(2)),
      speedRamp,
      reversed: Boolean(c?.reversed),
      transitionIn,
      transitionDurationSec: Number(clampNum(c?.transitionDurationSec, 0.2, 1.5, 0.4).toFixed(2)),
      muted: Boolean(c?.muted),
    };
  });

  const rawKfs =
    Array.isArray(src.keyframes) && src.keyframes.length > 0
      ? src.keyframes
      : DEFAULT_EDIT_PROJECT.keyframes;
  const keyframes: EditKeyframe[] = rawKfs
    .slice(0, 64)
    .map((k, idx) => {
      const easing: EditEasingType =
        k?.easing === 'linear' ||
        k?.easing === 'ease_in' ||
        k?.easing === 'ease_out' ||
        k?.easing === 'ease_in_out'
          ? k.easing
          : 'ease_in_out';
      return {
        id: typeof k?.id === 'string' && k.id.trim() ? k.id.trim() : `kf-${idx}`,
        timeSec: Number(clampNum(k?.timeSec, 0, 600, 0).toFixed(3)),
        scalePct: Math.round(clampNum(k?.scalePct, 50, 300, 100)),
        panXPct: Math.round(clampNum(k?.panXPct, -45, 45, 0)),
        panYPct: Math.round(clampNum(k?.panYPct, -45, 45, 0)),
        rotationDeg: Math.round(clampNum(k?.rotationDeg, -180, 180, 0)),
        opacityPct: Math.round(clampNum(k?.opacityPct, 0, 100, 100)),
        easing,
        ccBrightnessOffset: Math.round(clampNum(k?.ccBrightnessOffset, -50, 50, 0)),
        ccContrastOffset: Math.round(clampNum(k?.ccContrastOffset, -40, 40, 0)),
        ccSaturationOffset: Math.round(clampNum(k?.ccSaturationOffset, -50, 50, 0)),
      };
    })
    .sort((a, b) => a.timeSec - b.timeSec);

  const fxRaw = (src.fx || {}) as Partial<EditFxConfig>;
  const styleLook: EditStyleLook =
    fxRaw.styleLook === 'cinema' || fxRaw.styleLook === 'anime' ? fxRaw.styleLook : 'none';
  const fx: EditFxConfig = {
    shakeStrength: Math.round(clampNum(fxRaw.shakeStrength, 0, 100, 0)),
    zoomPulseStrength: Math.round(clampNum(fxRaw.zoomPulseStrength, 0, 100, 0)),
    flashStrength: Math.round(clampNum(fxRaw.flashStrength, 0, 100, 0)),
    motionBlurAmount: Math.round(clampNum(fxRaw.motionBlurAmount, 0, 100, 0)),
    glowIntensity: Math.round(clampNum(fxRaw.glowIntensity, 0, 100, 0)),
    vignetteAmount: Math.round(clampNum(fxRaw.vignetteAmount, 0, 100, 0)),
    styleLook,
  };

  const audioRaw = (src.audio || {}) as Partial<EditAudioConfig>;
  const audio: EditAudioConfig = {
    masterVolumePct: Math.round(clampNum(audioRaw.masterVolumePct, 0, 200, 100)),
    masterMuted: Boolean(audioRaw.masterMuted),
    fadeInSec: Number(clampNum(audioRaw.fadeInSec, 0, 3, 0).toFixed(2)),
    fadeOutSec: Number(clampNum(audioRaw.fadeOutSec, 0, 3, 0).toFixed(2)),
  };

  const topazRaw = (src.topazDetail || {}) as Partial<EditTopazDetailConfig>;
  const topazDetail: EditTopazDetailConfig = {
    enabled: Boolean(topazRaw.enabled),
    detailPct: Math.round(clampNum(topazRaw.detailPct, 0, 100, 0)),
    sharpenPct: Math.round(clampNum(topazRaw.sharpenPct, 0, 100, 0)),
    faceClarityPct: Math.round(clampNum(topazRaw.faceClarityPct, 0, 100, 0)),
  };

  const ccRaw = (src.cc || {}) as Partial<EditColorCorrectionConfig>;
  const cc: EditColorCorrectionConfig = {
    ccEnabled: Boolean(ccRaw.ccEnabled),
    brightness: Math.round(clampNum(ccRaw.brightness, -100, 100, 0)),
    exposure: Math.round(clampNum(ccRaw.exposure, -100, 100, 0)),
    contrast: Math.round(clampNum(ccRaw.contrast, 50, 150, 100)),
    saturation: Math.round(clampNum(ccRaw.saturation, 0, 200, 100)),
    highlights: Math.round(clampNum(ccRaw.highlights, -100, 100, 0)),
    shadows: Math.round(clampNum(ccRaw.shadows, -100, 100, 0)),
    temperature: Math.round(clampNum(ccRaw.temperature, -50, 50, 0)),
    sharpen: Math.round(clampNum(ccRaw.sharpen, 0, 100, 0)),
    subtleGlow: Math.round(clampNum(ccRaw.subtleGlow, 0, 100, 0)),
    coldCc: Math.round(clampNum(ccRaw.coldCc, 0, 100, 0)),
    lightStreaks: Math.round(clampNum(ccRaw.lightStreaks, 0, 100, 0)),
  };

  const overlays: EditTextOverlay[] = (Array.isArray(src.overlays) ? src.overlays : [])
    .slice(0, 16)
    .map((ov, idx) => {
      const startSec = Number(clampNum(ov?.startSec, 0, 600, 0).toFixed(2));
      const endSec = Number(Math.max(startSec + 0.3, clampNum(ov?.endSec, startSec + 0.3, 600, 4)).toFixed(2));
      const rawColor = typeof ov?.colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(ov.colorHex.trim())
        ? ov.colorHex.trim().toUpperCase()
        : '#FFFFFF';
      return {
        id: typeof ov?.id === 'string' && ov.id.trim() ? ov.id.trim() : `txt-${idx + 1}`,
        text: String(ov?.text ?? '').trim().slice(0, 64) || 'Title',
        startSec,
        endSec,
        xPct: Math.round(clampNum(ov?.xPct, 10, 90, 50)),
        yPct: Math.round(clampNum(ov?.yPct, 10, 90, 78)),
        fontSizePx: Math.round(clampNum(ov?.fontSizePx, 18, 96, 42)),
        colorHex: rawColor,
        mogrtControlId: typeof ov?.mogrtControlId === 'string' ? ov.mogrtControlId : undefined,
      };
    });

  const pipOverlays: EditPipOverlay[] = (Array.isArray(src.pipOverlays) ? src.pipOverlays : [])
    .slice(0, 6)
    .map((pip, idx): EditPipOverlay => {
      const startSec = Number(clampNum(pip?.startSec, 0, 600, 0).toFixed(2));
      const endSec = Number(
        Math.max(startSec + 0.3, clampNum(pip?.endSec, startSec + 0.3, 600, 5)).toFixed(2),
      );
      const blendMode: EditBlendMode =
        pip?.blendMode === 'screen' ||
        pip?.blendMode === 'multiply' ||
        pip?.blendMode === 'overlay' ||
        pip?.blendMode === 'lighten'
          ? pip.blendMode
          : 'normal';
      const mediaKind: EditPipOverlay['mediaKind'] = pip?.mediaKind === 'video' ? 'video' : 'image';
      return {
        id: typeof pip?.id === 'string' && pip.id.trim() ? pip.id.trim() : `pip-${idx + 1}`,
        label:
          typeof pip?.label === 'string' && pip.label.trim()
            ? pip.label.trim().slice(0, 48)
            : `Overlay ${idx + 1}`,
        mediaKind,
        mediaSrc: typeof pip?.mediaSrc === 'string' ? pip.mediaSrc : '',
        mediaSessionId:
          typeof pip?.mediaSessionId === 'string' && pip.mediaSessionId.trim()
            ? pip.mediaSessionId.trim()
            : undefined,
        startSec,
        endSec,
        xPct: Math.round(clampNum(pip?.xPct, 10, 90, 72)),
        yPct: Math.round(clampNum(pip?.yPct, 10, 90, 26)),
        scalePct: Math.round(clampNum(pip?.scalePct, 15, 120, 36)),
        opacityPct: Math.round(clampNum(pip?.opacityPct, 5, 100, 92)),
        blendMode,
        muted: pip?.muted !== false,
        volumePct: Math.round(clampNum(pip?.volumePct, 0, 150, 80)),
      };
    })
    .filter((pip) => Boolean(pip.mediaSrc || pip.mediaSessionId));

  const stickers: EditStickerOverlay[] = (Array.isArray(src.stickers) ? src.stickers : [])
    .slice(0, 16)
    .map((st, idx) => {
      const startSec = Number(clampNum(st?.startSec, 0, 600, 0).toFixed(2));
      const endSec = Number(
        Math.max(startSec + 0.3, clampNum(st?.endSec, startSec + 0.3, 600, 4)).toFixed(2),
      );
      return {
        id: typeof st?.id === 'string' && st.id.trim() ? st.id.trim() : `stk-${idx + 1}`,
        emojiOrBadge: String(st?.emojiOrBadge ?? '').trim().slice(0, 16) || '🔥',
        label: typeof st?.label === 'string' ? st.label.trim().slice(0, 32) : undefined,
        startSec,
        endSec,
        xPct: Math.round(clampNum(st?.xPct, 10, 90, 50)),
        yPct: Math.round(clampNum(st?.yPct, 10, 90, 24)),
        sizePx: Math.round(clampNum(st?.sizePx, 24, 140, 56)),
        rotationDeg: Math.round(clampNum(st?.rotationDeg, -180, 180, 0)),
        opacityPct: Math.round(clampNum(st?.opacityPct, 10, 100, 100)),
      };
    });

  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim().slice(0, 64) : 'proj-default',
    updatedAt: Number.isFinite(Number(src.updatedAt)) ? Number(src.updatedAt) : undefined,
    projectName:
      typeof src.projectName === 'string' && src.projectName.trim()
        ? src.projectName.trim().slice(0, 80)
        : DEFAULT_EDIT_PROJECT.projectName,
    targetCfrFps,
    aspectPreset,
    draftPreview: Boolean(src.draftPreview),
    audio,
    topazDetail,
    clips,
    keyframes,
    fx,
    cc,
    overlays,
    pipOverlays,
    stickers,
    appliedTemplateId:
      typeof src.appliedTemplateId === 'string' && src.appliedTemplateId.trim()
        ? src.appliedTemplateId.trim()
        : undefined,
    importedAeReport: src.importedAeReport ?? null,
    aiInspectionReport: src.aiInspectionReport ?? null,
  };
}

export function applyEasing(t: number, easing: EditEasingType): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (easing === 'ease_in') return clamped * clamped;
  if (easing === 'ease_out') return 1 - (1 - clamped) * (1 - clamped);
  if (easing === 'ease_in_out') {
    return clamped < 0.5
      ? 2 * clamped * clamped
      : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
  }
  return clamped;
}

export function evaluateTransformAtTime(
  keyframes: EditKeyframe[],
  timeSec: number,
): {
  scalePct: number;
  panXPct: number;
  panYPct: number;
  rotationDeg: number;
  opacityPct: number;
  ccBrightnessOffset: number;
  ccContrastOffset: number;
  ccSaturationOffset: number;
} {
  if (!keyframes || keyframes.length === 0) {
    return {
      scalePct: 100,
      panXPct: 0,
      panYPct: 0,
      rotationDeg: 0,
      opacityPct: 100,
      ccBrightnessOffset: 0,
      ccContrastOffset: 0,
      ccSaturationOffset: 0,
    };
  }
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (timeSec <= sorted[0].timeSec) {
    return {
      scalePct: sorted[0].scalePct,
      panXPct: sorted[0].panXPct,
      panYPct: sorted[0].panYPct,
      rotationDeg: sorted[0].rotationDeg,
      opacityPct: sorted[0].opacityPct,
      ccBrightnessOffset: sorted[0].ccBrightnessOffset ?? 0,
      ccContrastOffset: sorted[0].ccContrastOffset ?? 0,
      ccSaturationOffset: sorted[0].ccSaturationOffset ?? 0,
    };
  }
  const last = sorted[sorted.length - 1];
  if (timeSec >= last.timeSec) {
    return {
      scalePct: last.scalePct,
      panXPct: last.panXPct,
      panYPct: last.panYPct,
      rotationDeg: last.rotationDeg,
      opacityPct: last.opacityPct,
      ccBrightnessOffset: last.ccBrightnessOffset ?? 0,
      ccContrastOffset: last.ccContrastOffset ?? 0,
      ccSaturationOffset: last.ccSaturationOffset ?? 0,
    };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (timeSec >= a.timeSec && timeSec <= b.timeSec) {
      const span = Math.max(0.0001, b.timeSec - a.timeSec);
      const rawT = (timeSec - a.timeSec) / span;
      const easedT = applyEasing(rawT, b.easing || a.easing);
      const lerp = (v1: number, v2: number) => Number((v1 + (v2 - v1) * easedT).toFixed(2));
      return {
        scalePct: lerp(a.scalePct, b.scalePct),
        panXPct: lerp(a.panXPct, b.panXPct),
        panYPct: lerp(a.panYPct, b.panYPct),
        rotationDeg: lerp(a.rotationDeg, b.rotationDeg),
        opacityPct: lerp(a.opacityPct, b.opacityPct),
        ccBrightnessOffset: lerp(a.ccBrightnessOffset ?? 0, b.ccBrightnessOffset ?? 0),
        ccContrastOffset: lerp(a.ccContrastOffset ?? 0, b.ccContrastOffset ?? 0),
        ccSaturationOffset: lerp(a.ccSaturationOffset ?? 0, b.ccSaturationOffset ?? 0),
      };
    }
  }

  return {
    scalePct: last.scalePct,
    panXPct: last.panXPct,
    panYPct: last.panYPct,
    rotationDeg: last.rotationDeg,
    opacityPct: last.opacityPct,
    ccBrightnessOffset: last.ccBrightnessOffset ?? 0,
    ccContrastOffset: last.ccContrastOffset ?? 0,
    ccSaturationOffset: last.ccSaturationOffset ?? 0,
  };
}

export function effectiveRampMultiplier(ramp: EditSpeedRampPreset): number {
  if (ramp === 'hero_slow') return 0.72;
  if (ramp === 'pulse_ramp') return 1.15;
  if (ramp === 'bullet_ramp') return 0.65;
  return 1;
}

export function computeClipOutputDurationSec(clip: EditClipSegment): number {
  const sourceSpan = Math.max(0.25, clip.trimEndSec - clip.trimStartSec);
  const speed = Math.max(0.25, clip.speed) * effectiveRampMultiplier(clip.speedRamp);
  return Number(Math.max(0.2, sourceSpan / speed).toFixed(3));
}

export function computeProjectTotalDurationSec(project: EditStudioProject): number {
  if (!project.clips || project.clips.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < project.clips.length; i++) {
    const c = project.clips[i];
    const dur = computeClipOutputDurationSec(c);
    total += dur;
    if (i > 0 && c.transitionIn !== 'none') {
      const overlap = Math.min(c.transitionDurationSec, dur * 0.45);
      total -= overlap;
    }
  }
  return Number(Math.max(0.25, total).toFixed(2));
}

export function splitClipAtPlayhead(
  project: EditStudioProject,
  playheadProjectSec: number,
): EditStudioProject {
  let cursor = 0;
  const nextClips: EditClipSegment[] = [];
  let didSplit = false;

  for (const clip of project.clips) {
    const outDur = computeClipOutputDurationSec(clip);
    const clipEnd = cursor + outDur;

    if (!didSplit && playheadProjectSec > cursor + 0.15 && playheadProjectSec < clipEnd - 0.15) {
      const ratio = (playheadProjectSec - cursor) / outDur;
      const splitSourceSec = Number(
        (clip.trimStartSec + (clip.trimEndSec - clip.trimStartSec) * ratio).toFixed(2),
      );

      if (splitSourceSec > clip.trimStartSec + 0.15 && splitSourceSec < clip.trimEndSec - 0.15) {
        didSplit = true;
        const partA: EditClipSegment = {
          ...clip,
          trimEndSec: splitSourceSec,
        };
        const partB: EditClipSegment = {
          ...clip,
          id: `${clip.id}-b-${Date.now().toString(36).slice(-3)}`,
          label: `${clip.label} B`,
          trimStartSec: splitSourceSec,
          transitionIn: 'none',
        };
        nextClips.push(partA, partB);
        cursor = clipEnd;
        continue;
      }
    }

    nextClips.push(clip);
    cursor = clipEnd;
  }

  return { ...project, clips: nextClips };
}

export function toggleClipReverse(project: EditStudioProject, clipId: string): EditStudioProject {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, reversed: !c.reversed } : c)),
  };
}

export function setClipSpeed(
  project: EditStudioProject,
  clipId: string,
  speed: number,
): EditStudioProject {
  const safe = Number(clampNum(speed, 0.25, 4, 1).toFixed(2));
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, speed: safe } : c)),
  };
}

export function setClipSpeedRamp(
  project: EditStudioProject,
  clipId: string,
  speedRamp: EditSpeedRampPreset,
): EditStudioProject {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, speedRamp } : c)),
  };
}

export function setClipTransition(
  project: EditStudioProject,
  clipId: string,
  transitionIn: EditTransitionType,
  transitionDurationSec?: number,
): EditStudioProject {
  return {
    ...project,
    clips: project.clips.map((c) =>
      c.id === clipId
        ? {
            ...c,
            transitionIn,
            transitionDurationSec:
              transitionDurationSec !== undefined
                ? Number(clampNum(transitionDurationSec, 0.2, 1.5, c.transitionDurationSec).toFixed(2))
                : c.transitionDurationSec,
          }
        : c,
    ),
  };
}

export function duplicateClipSegment(
  project: EditStudioProject,
  clipId: string,
): EditStudioProject {
  const idx = project.clips.findIndex((c) => c.id === clipId);
  if (idx === -1 || project.clips.length >= 24) return project;
  const orig = project.clips[idx];
  const copy: EditClipSegment = {
    ...orig,
    id: `${orig.id}-dup-${Date.now().toString(36).slice(-3)}`,
    label: `${orig.label} +`,
  };
  const next = [...project.clips];
  next.splice(idx + 1, 0, copy);
  return { ...project, clips: next };
}

export function deleteClipSegment(project: EditStudioProject, clipId: string): EditStudioProject {
  if (project.clips.length <= 1) return project;
  const filtered = project.clips.filter((c) => c.id !== clipId);
  if (filtered.length > 0 && filtered[0].transitionIn !== 'none') {
    filtered[0] = { ...filtered[0], transitionIn: 'none' };
  }
  return { ...project, clips: filtered };
}

export function mergeAdjacentClipSegment(
  project: EditStudioProject,
  clipId: string,
): { project: EditStudioProject; mergedClipId: string } {
  if (project.clips.length <= 1) {
    return { project, mergedClipId: clipId };
  }
  const idx = project.clips.findIndex((c) => c.id === clipId);
  if (idx === -1) {
    return { project, mergedClipId: project.clips[0]?.id || clipId };
  }
  const leftIdx = idx < project.clips.length - 1 ? idx : idx - 1;
  const rightIdx = leftIdx + 1;
  const a = project.clips[leftIdx];
  const b = project.clips[rightIdx];

  const cleanBase = a.label.replace(/\s+(?:B|\+)$/g, '').trim() || 'Clip';
  const merged: EditClipSegment = {
    ...a,
    label: `${cleanBase} Merged`.slice(0, 44),
    trimStartSec: Number(Math.min(a.trimStartSec, b.trimStartSec).toFixed(2)),
    trimEndSec: Number(Math.max(a.trimEndSec, b.trimEndSec, Math.min(a.trimStartSec, b.trimStartSec) + 0.3).toFixed(2)),
  };

  const next = [...project.clips];
  next.splice(leftIdx, 2, merged);
  if (next.length > 0 && leftIdx === 0 && next[0].transitionIn !== a.transitionIn) {
    next[0] = { ...next[0], transitionIn: a.transitionIn };
  }
  return {
    project: { ...project, clips: next },
    mergedClipId: merged.id,
  };
}

export function reorderClipSegment(
  project: EditStudioProject,
  clipId: string,
  direction: 'left' | 'right',
): EditStudioProject {
  const idx = project.clips.findIndex((c) => c.id === clipId);
  if (idx === -1) return project;
  const swapIdx = direction === 'left' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= project.clips.length) return project;
  const next = [...project.clips];
  [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
  next[0] = { ...next[0], transitionIn: 'none' };
  return { ...project, clips: next };
}

export function upsertKeyframeAtTime(
  project: EditStudioProject,
  kf: Omit<EditKeyframe, 'id'> & { id?: string },
): EditStudioProject {
  const snappedTime = Number(
    (Math.round(Math.max(0, kf.timeSec) * project.targetCfrFps) / project.targetCfrFps).toFixed(3),
  );
  const existingIdx = project.keyframes.findIndex(
    (k) => Math.abs(k.timeSec - snappedTime) < 0.08 || (kf.id && k.id === kf.id),
  );
  const prevKf = existingIdx >= 0 ? project.keyframes[existingIdx] : undefined;
  const nextKf: EditKeyframe = {
    id:
      existingIdx >= 0
        ? project.keyframes[existingIdx].id
        : kf.id || `kf-${Date.now().toString(36).slice(-4)}`,
    timeSec: snappedTime,
    scalePct: Math.round(clampNum(kf.scalePct, 50, 300, 100)),
    panXPct: Math.round(clampNum(kf.panXPct, -45, 45, 0)),
    panYPct: Math.round(clampNum(kf.panYPct, -45, 45, 0)),
    rotationDeg: Math.round(clampNum(kf.rotationDeg, -180, 180, 0)),
    opacityPct: Math.round(clampNum(kf.opacityPct, 0, 100, 100)),
    easing: kf.easing,
    ccBrightnessOffset: Math.round(clampNum(kf.ccBrightnessOffset ?? prevKf?.ccBrightnessOffset, -50, 50, 0)),
    ccContrastOffset: Math.round(clampNum(kf.ccContrastOffset ?? prevKf?.ccContrastOffset, -40, 40, 0)),
    ccSaturationOffset: Math.round(clampNum(kf.ccSaturationOffset ?? prevKf?.ccSaturationOffset, -50, 50, 0)),
  };
  const next = [...project.keyframes];
  if (existingIdx >= 0) next[existingIdx] = nextKf;
  else next.push(nextKf);
  next.sort((a, b) => a.timeSec - b.timeSec);
  return { ...project, keyframes: next };
}

export function deleteKeyframeById(project: EditStudioProject, keyframeId: string): EditStudioProject {
  if (project.keyframes.length <= 1) return project;
  return {
    ...project,
    keyframes: project.keyframes.filter((k) => k.id !== keyframeId),
  };
}

export function applyMogrtControlToProject(
  project: EditStudioProject,
  controlId: string,
  newValue: string | number | boolean,
): EditStudioProject {
  if (!project.importedAeReport) return project;
  const nextControls = project.importedAeReport.mogrtControls.map((ctrl) =>
    ctrl.id === controlId ? { ...ctrl, value: newValue } : ctrl,
  );
  const targetCtrl = nextControls.find((c) => c.id === controlId);
  let nextOverlays = [...project.overlays];
  const nextCc = { ...project.cc };
  const nextFx = { ...project.fx };

  if (targetCtrl) {
    if (targetCtrl.type === 'text' && typeof newValue === 'string') {
      nextOverlays = nextOverlays.map((ov) =>
        ov.mogrtControlId === controlId ? { ...ov, text: newValue.slice(0, 64) } : ov,
      );
    } else if (targetCtrl.type === 'color' && typeof newValue === 'string') {
      nextOverlays = nextOverlays.map((ov) =>
        ov.mogrtControlId ? { ...ov, colorHex: newValue } : ov,
      );
    } else if (targetCtrl.type === 'slider' && typeof newValue === 'number') {
      const lower = targetCtrl.label.toLowerCase();
      if (lower.includes('glow')) nextFx.glowIntensity = Math.round(clampNum(newValue, 0, 100, 0));
      if (lower.includes('blur')) nextFx.motionBlurAmount = Math.round(clampNum(newValue, 0, 100, 0));
      if (lower.includes('expos')) {
        nextCc.ccEnabled = true;
        nextCc.exposure = Math.round(clampNum(newValue, -100, 100, 0));
      }
      if (lower.includes('saturat')) {
        nextCc.ccEnabled = true;
        nextCc.saturation = Math.round(clampNum(newValue, 0, 200, 100));
      }
    }
  }

  return {
    ...project,
    overlays: nextOverlays,
    cc: nextCc,
    fx: nextFx,
    importedAeReport: {
      ...project.importedAeReport,
      mogrtControls: nextControls,
    },
  };
}

export interface EditStudioFilterPlan {
  cfrFps: 24 | 30 | 60;
  targetWidth: number;
  targetHeight: number;
  totalDurationSec: number;
  hasKeyframeMotion: boolean;
  xfadeNames: string[];
  hasColorGrade: boolean;
  hasFx: boolean;
  videoFilterSummary: string;
}

export function resolveExportDimensions(
  aspect: EditAspectPreset,
  srcWidth = 1080,
  srcHeight = 1920,
): { width: number; height: number } {
  const even = (n: number) => Math.max(256, Math.round(n / 2) * 2);
  if (aspect === '9:16') return { width: 720, height: 1280 };
  if (aspect === '16:9') return { width: 1280, height: 720 };
  if (aspect === '1:1') return { width: 720, height: 720 };
  const safeW = even(Math.min(1920, srcWidth || 1080));
  const safeH = even(Math.min(1920, srcHeight || 1920));
  return { width: safeW, height: safeH };
}

export function buildEditStudioFilterPlan(
  project: EditStudioProject,
  sourceMeta: { width?: number; height?: number },
): EditStudioFilterPlan {
  const sanitized = sanitizeEditStudioProject(project);
  const { width, height } = resolveExportDimensions(
    sanitized.aspectPreset,
    sourceMeta.width,
    sourceMeta.height,
  );
  const totalDurationSec = computeProjectTotalDurationSec(sanitized);
  const hasKeyframeCc = sanitized.keyframes.some(
    (k) =>
      (k.ccBrightnessOffset ?? 0) !== 0 ||
      (k.ccContrastOffset ?? 0) !== 0 ||
      (k.ccSaturationOffset ?? 0) !== 0,
  );
  const hasKeyframeMotion =
    sanitized.keyframes.length > 1 ||
    hasKeyframeCc ||
    sanitized.keyframes.some(
      (k) =>
        k.scalePct !== 100 ||
        k.panXPct !== 0 ||
        k.panYPct !== 0 ||
        k.rotationDeg !== 0 ||
        k.opacityPct !== 100,
    );

  const mapXfade = (t: EditTransitionType) => {
    if (t === 'crossfade') return 'fade';
    if (t === 'flash') return 'fadewhite';
    if (t === 'zoom_blur') return 'smoothleft';
    if (t === 'wipe_left') return 'wipeleft';
    return 'none';
  };

  const xfadeNames = sanitized.clips
    .filter((c, idx) => idx > 0 || c.transitionIn !== 'none')
    .map((c) => mapXfade(c.transitionIn));
  const hasTransition = sanitized.clips.some((c) => c.transitionIn !== 'none');
  const styleLook = sanitized.fx.styleLook || 'none';
  const hasFx =
    sanitized.fx.shakeStrength > 0 ||
    sanitized.fx.zoomPulseStrength > 0 ||
    sanitized.fx.flashStrength > 0 ||
    sanitized.fx.motionBlurAmount > 0 ||
    sanitized.fx.glowIntensity > 0 ||
    sanitized.fx.vignetteAmount > 0 ||
    styleLook !== 'none';
  const hasTopazDetail =
    Boolean(sanitized.topazDetail?.enabled) &&
    ((sanitized.topazDetail?.detailPct ?? 0) > 0 ||
      (sanitized.topazDetail?.sharpenPct ?? 0) > 0 ||
      (sanitized.topazDetail?.faceClarityPct ?? 0) > 0);
  const hasColorGrade =
    hasKeyframeCc ||
    (sanitized.cc.ccEnabled &&
      (sanitized.cc.brightness !== 0 ||
        sanitized.cc.exposure !== 0 ||
        sanitized.cc.contrast !== 100 ||
        sanitized.cc.saturation !== 100 ||
        sanitized.cc.highlights !== 0 ||
        sanitized.cc.shadows !== 0 ||
        sanitized.cc.temperature !== 0 ||
        sanitized.cc.sharpen > 0 ||
        sanitized.cc.subtleGlow > 0 ||
        (sanitized.cc.coldCc ?? 0) > 0 ||
        (sanitized.cc.lightStreaks ?? 0) > 0));

  const parts = [
    `${width}×${height} @ ${sanitized.targetCfrFps}fps CFR`,
    `${sanitized.clips.length} clip${sanitized.clips.length > 1 ? 's' : ''}`,
  ];
  if (hasTopazDetail) parts.push('Topaz Detail');
  if (sanitized.clips.some((c) => c.reversed)) parts.push('Reverse');
  if (hasKeyframeMotion) parts.push(`${sanitized.keyframes.length} Keyframes`);
  if (hasTransition) parts.push('Transitions');
  if (styleLook !== 'none') parts.push(`Look: ${styleLook}`);
  if (hasFx) parts.push('AE FX');
  if (hasColorGrade) parts.push('Color CC');
  if (sanitized.cc.ccEnabled && (sanitized.cc.coldCc ?? 0) > 0) parts.push('Cold CC');
  if (sanitized.cc.ccEnabled && (sanitized.cc.lightStreaks ?? 0) > 0) parts.push('Light Streaks');
  if (sanitized.audio?.masterMuted) parts.push('Audio Muted');
  else if ((sanitized.audio?.fadeInSec ?? 0) > 0 || (sanitized.audio?.fadeOutSec ?? 0) > 0) {
    parts.push('Audio Fade');
  }
  if (sanitized.pipOverlays.length > 0) parts.push(`${sanitized.pipOverlays.length} PIP`);
  if (sanitized.overlays.length > 0) parts.push(`${sanitized.overlays.length} Text`);
  if (sanitized.stickers.length > 0) parts.push(`${sanitized.stickers.length} Sticker`);

  return {
    cfrFps: sanitized.targetCfrFps,
    targetWidth: width,
    targetHeight: height,
    totalDurationSec,
    hasKeyframeMotion,
    xfadeNames,
    hasColorGrade,
    hasFx,
    videoFilterSummary: parts.join(' · '),
  };
}

export const AE_STYLE_TEMPLATES: readonly EditAeTemplatePreset[] = [
  {
    id: 'ae_hero_zoom',
    nameAr: 'دخول زوم سينمائي (AE Zoom Punch)',
    nameEn: 'AE Zoom Punch',
    category: 'intro',
    descriptionAr: 'تكبير تدريجي سلس مع Fade دخول وتوهج خفيف.',
    descriptionEn: 'Smooth keyframe zoom push with fade-in and subtle bloom.',
    badge: 'ZOOM',
  },
  {
    id: 'ae_shake_glow',
    nameAr: 'اهتزاز + توهج After Effects',
    nameEn: 'AE Shake & Glow',
    category: 'fx',
    descriptionAr: 'اهتزاز كاميرا ديناميكي مع توهج وضبابية حركة.',
    descriptionEn: 'Dynamic camera shake with AE glow and motion blur.',
    badge: 'SHAKE',
  },
  {
    id: 'ae_velocity_flash',
    nameAr: 'فلاش سرعة احترافي (Velocity)',
    nameEn: 'AE Velocity Flash',
    category: 'motion',
    descriptionAr: 'انتقال فلاش سريع مع نبض تقريب ومنحنى سرعة سينمائي.',
    descriptionEn: 'Flash transition with zoom pulse and hero slow speed ramp.',
    badge: 'FLASH',
  },
  {
    id: 'ae_cinema_moody',
    nameAr: 'ألوان سينمائية دافئة (Cinema CC)',
    nameEn: 'AE Cinema CC',
    category: 'cc',
    descriptionAr: 'تباين دافئ وحاد مع تظليل حواف احترافي.',
    descriptionEn: 'Warm contrast, crisp sharpen, and subtle vignette.',
    badge: 'CC',
  },
  {
    id: 'ae_slide_entrance',
    nameAr: 'انزلاق دخول حاد (Slide Wipe)',
    nameEn: 'AE Slide Entrance',
    category: 'intro',
    descriptionAr: 'حركة انزلاق أفقية مع دوران خفيف ووضوح حاد.',
    descriptionEn: 'Crisp slide wipe entrance with keyframe motion.',
    badge: 'SLIDE',
  },
];

export function applyAeTemplateToProject(
  project: EditStudioProject,
  templateId: string,
): EditStudioProject {
  const totalDur = Math.max(2, computeProjectTotalDurationSec(project));
  const mid = Number((totalDur * 0.4).toFixed(2));
  const tail = Number((totalDur * 0.85).toFixed(2));

  if (templateId === 'ae_hero_zoom') {
    return sanitizeEditStudioProject({
      ...project,
      appliedTemplateId: templateId,
      clips: project.clips.map((c, idx) =>
        idx === 0 ? { ...c, transitionIn: 'zoom_blur', transitionDurationSec: 0.5 } : c,
      ),
      keyframes: [
        { id: 'tpl-z0', timeSec: 0, scalePct: 100, panXPct: 0, panYPct: 0, rotationDeg: 0, opacityPct: 100, easing: 'ease_in_out' },
        { id: 'tpl-z1', timeSec: mid, scalePct: 132, panXPct: 0, panYPct: -4, rotationDeg: 0, opacityPct: 100, easing: 'ease_out' },
        { id: 'tpl-z2', timeSec: tail, scalePct: 110, panXPct: 0, panYPct: 0, rotationDeg: 0, opacityPct: 100, easing: 'ease_in_out' },
      ],
      fx: { ...project.fx, glowIntensity: 28, motionBlurAmount: 24 },
    });
  }

  if (templateId === 'ae_shake_glow') {
    return sanitizeEditStudioProject({
      ...project,
      appliedTemplateId: templateId,
      fx: {
        ...project.fx,
        shakeStrength: 34,
        glowIntensity: 48,
        motionBlurAmount: 36,
        zoomPulseStrength: 22,
      },
    });
  }

  if (templateId === 'ae_velocity_flash') {
    return sanitizeEditStudioProject({
      ...project,
      appliedTemplateId: templateId,
      clips: project.clips.map((c, idx) =>
        idx === 0
          ? { ...c, transitionIn: 'flash', transitionDurationSec: 0.45, speedRamp: 'pulse_ramp' }
          : { ...c, transitionIn: 'flash', transitionDurationSec: 0.35 },
      ),
      fx: {
        ...project.fx,
        flashStrength: 32,
        zoomPulseStrength: 30,
        motionBlurAmount: 28,
      },
    });
  }

  if (templateId === 'ae_cinema_moody') {
    return sanitizeEditStudioProject({
      ...project,
      appliedTemplateId: templateId,
      cc: {
        ...DEFAULT_EDIT_PROJECT.cc,
        ccEnabled: true,
        brightness: 0,
        exposure: 4,
        contrast: 122,
        saturation: 114,
        highlights: -10,
        shadows: 8,
        temperature: 10,
        sharpen: 24,
        subtleGlow: 12,
      },
      fx: { ...project.fx, vignetteAmount: 35, glowIntensity: 18 },
    });
  }

  if (templateId === 'ae_slide_entrance') {
    return sanitizeEditStudioProject({
      ...project,
      appliedTemplateId: templateId,
      clips: project.clips.map((c, idx) =>
        idx === 0 ? { ...c, transitionIn: 'wipe_left', transitionDurationSec: 0.45 } : c,
      ),
      keyframes: [
        { id: 'tpl-s0', timeSec: 0, scalePct: 108, panXPct: -6, panYPct: 0, rotationDeg: -2, opacityPct: 100, easing: 'ease_out' },
        { id: 'tpl-s1', timeSec: mid, scalePct: 100, panXPct: 0, panYPct: 0, rotationDeg: 0, opacityPct: 100, easing: 'ease_in_out' },
      ],
      fx: { ...project.fx, motionBlurAmount: 22 },
    });
  }

  return project;
}

export function addPipOverlay(
  project: EditStudioProject,
  pip: Omit<EditPipOverlay, 'id'> & { id?: string },
): EditStudioProject {
  if (project.pipOverlays.length >= 6) return project;
  const item: EditPipOverlay = {
    ...pip,
    id: pip.id || `pip-${Date.now().toString(36).slice(-4)}`,
  };
  return sanitizeEditStudioProject({
    ...project,
    pipOverlays: [...project.pipOverlays, item],
  });
}

export function updatePipOverlay(
  project: EditStudioProject,
  pipId: string,
  patch: Partial<EditPipOverlay>,
): EditStudioProject {
  return sanitizeEditStudioProject({
    ...project,
    pipOverlays: project.pipOverlays.map((p) => (p.id === pipId ? { ...p, ...patch } : p)),
  });
}

export function removePipOverlay(project: EditStudioProject, pipId: string): EditStudioProject {
  return sanitizeEditStudioProject({
    ...project,
    pipOverlays: project.pipOverlays.filter((p) => p.id !== pipId),
  });
}

export function addStickerOverlay(
  project: EditStudioProject,
  sticker: Omit<EditStickerOverlay, 'id'> & { id?: string },
): EditStudioProject {
  if (project.stickers.length >= 16) return project;
  const item: EditStickerOverlay = {
    ...sticker,
    id: sticker.id || `stk-${Date.now().toString(36).slice(-4)}`,
  };
  return sanitizeEditStudioProject({
    ...project,
    stickers: [...project.stickers, item],
  });
}

export function updateStickerOverlay(
  project: EditStudioProject,
  stickerId: string,
  patch: Partial<EditStickerOverlay>,
): EditStudioProject {
  return sanitizeEditStudioProject({
    ...project,
    stickers: project.stickers.map((s) => (s.id === stickerId ? { ...s, ...patch } : s)),
  });
}

export function removeStickerOverlay(project: EditStudioProject, stickerId: string): EditStudioProject {
  return sanitizeEditStudioProject({
    ...project,
    stickers: project.stickers.filter((s) => s.id !== stickerId),
  });
}

export function applySavedTransitionToClip(
  project: EditStudioProject,
  clipId: string,
  preset: Pick<SavedTransitionPreset, 'transitionType' | 'durationSec' | 'flashBoost' | 'zoomBoost'>,
): EditStudioProject {
  const next = setClipTransition(project, clipId, preset.transitionType, preset.durationSec);
  const nextFx = { ...next.fx };
  if (typeof preset.flashBoost === 'number' && preset.flashBoost > 0) {
    nextFx.flashStrength = Math.max(nextFx.flashStrength, Math.round(preset.flashBoost));
  }
  if (typeof preset.zoomBoost === 'number' && preset.zoomBoost > 0) {
    nextFx.zoomPulseStrength = Math.max(nextFx.zoomPulseStrength, Math.round(preset.zoomBoost));
  }
  return sanitizeEditStudioProject({ ...next, fx: nextFx });
}

export interface EditCcPreset {
  id: string;
  labelAr: string;
  labelEn: string;
  cc: EditColorCorrectionConfig;
}

export const CC_PRESETS: readonly EditCcPreset[] = [
  {
    id: 'cc_cinema',
    labelAr: 'سينمائي',
    labelEn: 'Cinema',
    cc: {
      ccEnabled: true,
      brightness: 2,
      exposure: 4,
      contrast: 118,
      saturation: 110,
      highlights: -14,
      shadows: 12,
      temperature: 8,
      sharpen: 18,
      subtleGlow: 14,
    },
  },
  {
    id: 'cc_vivid',
    labelAr: 'حيوي حاد',
    labelEn: 'Vivid Crisp',
    cc: {
      ccEnabled: true,
      brightness: 4,
      exposure: 6,
      contrast: 114,
      saturation: 128,
      highlights: -8,
      shadows: 10,
      temperature: 4,
      sharpen: 26,
      subtleGlow: 8,
    },
  },
  {
    id: 'cc_moody',
    labelAr: 'تباين هادئ',
    labelEn: 'Soft Moody',
    cc: {
      ccEnabled: true,
      brightness: -4,
      exposure: -2,
      contrast: 112,
      saturation: 92,
      highlights: -18,
      shadows: 16,
      temperature: -6,
      sharpen: 14,
      subtleGlow: 18,
      coldCc: 0,
      lightStreaks: 0,
    },
  },
  {
    id: 'cc_cold',
    labelAr: 'كولد CC',
    labelEn: 'Cold CC',
    cc: {
      ccEnabled: true,
      brightness: 0,
      exposure: 2,
      contrast: 112,
      saturation: 104,
      highlights: -6,
      shadows: 6,
      temperature: -8,
      sharpen: 20,
      subtleGlow: 16,
      coldCc: 68,
      lightStreaks: 72,
    },
  },
];

export function hasAnyCcModification(cc: EditColorCorrectionConfig): boolean {
  return (
    cc.brightness !== 0 ||
    cc.exposure !== 0 ||
    cc.contrast !== 100 ||
    cc.saturation !== 100 ||
    cc.highlights !== 0 ||
    cc.shadows !== 0 ||
    cc.temperature !== 0 ||
    cc.sharpen !== 0 ||
    cc.subtleGlow !== 0 ||
    (cc.coldCc ?? 0) !== 0 ||
    (cc.lightStreaks ?? 0) !== 0
  );
}

/**
 * Strictly updates ONLY the independent Color Correction (CC) layer without touching
 * clips, splits, transitions, speed, reverse, keyframes, FX, or PIP/Text overlays.
 */
export function applyCcPresetOnly(
  project: EditStudioProject,
  ccPatch: Partial<EditColorCorrectionConfig>,
): EditStudioProject {
  const merged = {
    ...project.cc,
    ...ccPatch,
  };
  const autoEnabled =
    ccPatch.ccEnabled !== undefined
      ? ccPatch.ccEnabled
      : hasAnyCcModification(merged)
        ? true
        : project.cc.ccEnabled;
  return sanitizeEditStudioProject({
    ...project,
    cc: {
      ...merged,
      ccEnabled: autoEnabled,
    },
  });
}

export function computeAudioFadeMultiplier(
  timeSec: number,
  totalDurationSec: number,
  fadeInSec: number,
  fadeOutSec: number,
): number {
  const safeDur = Math.max(0.25, totalDurationSec);
  const t = Math.max(0, Math.min(safeDur, timeSec));
  let mult = 1;
  if (fadeInSec > 0.05 && t < fadeInSec) {
    mult = Math.min(mult, t / fadeInSec);
  }
  if (fadeOutSec > 0.05 && t > safeDur - fadeOutSec) {
    mult = Math.min(mult, Math.max(0, safeDur - t) / fadeOutSec);
  }
  return Number(Math.max(0, Math.min(1, mult)).toFixed(3));
}

export interface CanvasFrameRenderState {
  currentTimeSec: number;
  frameIndex: number;
  activeClipId: string;
  activeClipIndex: number;
  clipLocalTimeSec: number;
  sourceVideoTimeSec: number;
  clipReversed: boolean;
  clipEffectiveSpeed: number;
  activeTransition: EditTransitionType;
  transitionProgress: number;
  transitionFadeAlpha: number;
  transitionScaleBoost: number;
  transitionSlideOffsetXNorm: number;
  transitionFlashAlpha: number;
  keyframeScale: number;
  keyframePanXNorm: number;
  keyframePanYNorm: number;
  keyframeRotationRad: number;
  keyframeOpacity: number;
  shakeXNorm: number;
  shakeYNorm: number;
  zoomPulseScale: number;
  flashWhiteAlpha: number;
  motionBlurAlpha: number;
  glowAlpha: number;
  vignetteAlpha: number;
  totalScale: number;
  totalTranslateXNorm: number;
  totalTranslateYNorm: number;
  totalAlpha: number;
  styleLook: EditStyleLook;
  topazDetail: {
    enabled: boolean;
    detailPct: number;
    sharpenPct: number;
    faceClarityPct: number;
    isActive: boolean;
  };
  audio: {
    effectiveVolume01: number;
    muted: boolean;
  };
  cc: {
    ccEnabled: boolean;
    brightness: number;
    contrast: number;
    saturate: number;
    highlights: number;
    shadows: number;
    temperature: number;
    sharpen: number;
    subtleGlow: number;
    coldCc: number;
    lightStreaks: number;
    canvasFilterString: string;
    isIdentity: boolean;
  };
  activePipIds: string[];
  activeStickerIds: string[];
  hasAnyModification: boolean;
}

/**
 * Single deterministic Canvas per-frame calculation engine driven strictly by live project state.
 * Neutral/unmodified state produces zero filters, zero offsets, and 100% original appearance.
 */
export function computeCanvasFrameState(
  project: EditStudioProject,
  currentTimeSec: number,
  frameIndex: number,
): CanvasFrameRenderState {
  const safeTime = Math.max(0, Number.isFinite(currentTimeSec) ? currentTimeSec : 0);
  const safeFrame = Math.max(0, Math.round(Number.isFinite(frameIndex) ? frameIndex : 0));
  const clips = project.clips.length > 0 ? project.clips : DEFAULT_EDIT_PROJECT.clips;
  const totalDurationSec = computeProjectTotalDurationSec(project);

  // Locate active clip segment and map timeline time -> source video time (respecting Reverse & Speed/Ramp)
  let cursor = 0;
  let activeClipIndex = 0;
  let activeClip = clips[0];
  let clipLocalTimeSec = safeTime;
  let activeClipOutDur = computeClipOutputDurationSec(clips[0]);

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const outDur = computeClipOutputDurationSec(clip);
    const overlap = i > 0 && clip.transitionIn !== 'none'
      ? Math.min(clip.transitionDurationSec, outDur * 0.45)
      : 0;
    const clipStart = Math.max(0, cursor - overlap);
    const clipEnd = clipStart + outDur;
    if (safeTime <= clipEnd || i === clips.length - 1) {
      activeClipIndex = i;
      activeClip = clip;
      activeClipOutDur = outDur;
      clipLocalTimeSec = Math.max(0, Math.min(outDur, safeTime - clipStart));
      break;
    }
    cursor = clipEnd;
  }

  const clipEffectiveSpeed = Number(
    (Math.max(0.25, activeClip.speed) * effectiveRampMultiplier(activeClip.speedRamp)).toFixed(3),
  );
  const ratio = Math.max(0, Math.min(1, clipLocalTimeSec / Math.max(0.01, activeClipOutDur)));
  const span = Math.max(0.25, activeClip.trimEndSec - activeClip.trimStartSec);
  const sourceVideoTimeSec = Number(
    (activeClip.reversed
      ? activeClip.trimEndSec - ratio * span
      : activeClip.trimStartSec + ratio * span
    ).toFixed(3),
  );

  // Evaluate Keyframes (Scale, Pan X/Y, Rotation, Opacity + CC Offsets)
  const kf = evaluateTransformAtTime(project.keyframes, safeTime);
  const keyframeScale = kf.scalePct / 100;
  const keyframePanXNorm = kf.panXPct / 100;
  const keyframePanYNorm = kf.panYPct / 100;
  const keyframeRotationRad = (kf.rotationDeg * Math.PI) / 180;
  const keyframeOpacity = Math.max(0, Math.min(1, kf.opacityPct / 100));

  // Evaluate Transitions (Fade, Zoom, Slide, Flash) when active on clip
  const activeTransition = activeClip.transitionIn;
  let transitionProgress = 1;
  let transitionFadeAlpha = 1;
  let transitionScaleBoost = 1;
  let transitionSlideOffsetXNorm = 0;
  let transitionFlashAlpha = 0;

  if (activeTransition !== 'none') {
    const tDur = Math.max(0.15, Math.min(activeClip.transitionDurationSec, activeClipOutDur));
    if (clipLocalTimeSec < tDur) {
      transitionProgress = Math.max(0, Math.min(1, clipLocalTimeSec / tDur));
      if (activeTransition === 'crossfade') {
        transitionFadeAlpha = Number(transitionProgress.toFixed(3));
      } else if (activeTransition === 'flash') {
        transitionFlashAlpha = Number((Math.sin(transitionProgress * Math.PI) * 0.92).toFixed(3));
      } else if (activeTransition === 'zoom_blur') {
        transitionScaleBoost = Number((1 + (1 - transitionProgress) * 0.45).toFixed(3));
        transitionFadeAlpha = Number((0.45 + 0.55 * transitionProgress).toFixed(3));
      } else if (activeTransition === 'wipe_left') {
        transitionSlideOffsetXNorm = Number((1 - transitionProgress).toFixed(3));
      }
    }
  }

  // Evaluate FX deterministically per frameIndex & currentTimeSec
  const shakeXNorm =
    project.fx.shakeStrength > 0
      ? Number((Math.sin(safeFrame * 1.7 + safeTime * 24) * (project.fx.shakeStrength / 100) * 0.045).toFixed(4))
      : 0;
  const shakeYNorm =
    project.fx.shakeStrength > 0
      ? Number((Math.cos(safeFrame * 2.3 + safeTime * 31) * (project.fx.shakeStrength / 100) * 0.035).toFixed(4))
      : 0;
  const zoomPulseScale =
    project.fx.zoomPulseStrength > 0
      ? Number(
          (
            1 +
            Math.pow(0.5 + 0.5 * Math.sin(safeTime * 4.5), 3) *
              (project.fx.zoomPulseStrength / 100) *
              0.16
          ).toFixed(4),
        )
      : 1;
  const flashWhiteAlpha =
    project.fx.flashStrength > 0
      ? Number(
          (
            Math.pow(Math.max(0, Math.sin(safeTime * Math.PI)), 6) *
            (project.fx.flashStrength / 100) *
            0.65
          ).toFixed(3),
        )
      : 0;
  const motionBlurAlpha =
    project.fx.motionBlurAmount > 0
      ? Number(Math.min(0.76, (project.fx.motionBlurAmount / 100) * 0.72).toFixed(3))
      : 0;
  const fxGlowAlpha =
    project.fx.glowIntensity > 0
      ? Number(((project.fx.glowIntensity / 100) * 0.58).toFixed(3))
      : 0;
  const vignetteAlpha =
    project.fx.vignetteAmount > 0
      ? Number(((project.fx.vignetteAmount / 100) * 0.85).toFixed(3))
      : 0;

  // Evaluate Topaz Detail & Face Clarity (runs strictly when enabled; balanced organic limits)
  const rawTopaz = project.topazDetail || DEFAULT_EDIT_TOPAZ_DETAIL;
  const topazDetail = {
    enabled: Boolean(rawTopaz.enabled),
    detailPct: Math.max(0, Math.min(100, Math.round(rawTopaz.detailPct || 0))),
    sharpenPct: Math.max(0, Math.min(100, Math.round(rawTopaz.sharpenPct || 0))),
    faceClarityPct: Math.max(0, Math.min(100, Math.round(rawTopaz.faceClarityPct || 0))),
    isActive:
      Boolean(rawTopaz.enabled) &&
      ((rawTopaz.detailPct || 0) > 0 ||
        (rawTopaz.sharpenPct || 0) > 0 ||
        (rawTopaz.faceClarityPct || 0) > 0),
  };

  // Style Look (Cinema / Anime Crisp) subtle grading without plastic exaggeration
  const styleLook: EditStyleLook = project.fx.styleLook || 'none';
  const lookBri = styleLook === 'anime' ? 0.02 : 0;
  const lookCon = styleLook === 'cinema' ? 0.07 : styleLook === 'anime' ? 0.09 : 0;
  const lookSat = styleLook === 'cinema' ? 0.04 : styleLook === 'anime' ? 0.14 : 0;
  const lookTemp = styleLook === 'cinema' ? 3 : 0;

  // Evaluate Color CC + Keyframeable CC Offsets
  const ccEnabled = Boolean(project.cc.ccEnabled);
  const hasKfCc =
    Math.abs(kf.ccBrightnessOffset) > 0.05 ||
    Math.abs(kf.ccContrastOffset) > 0.05 ||
    Math.abs(kf.ccSaturationOffset) > 0.05;

  const exposureDelta = ccEnabled ? project.cc.exposure : 0;
  const brightnessDelta = (ccEnabled ? project.cc.brightness : 0) + kf.ccBrightnessOffset;
  const brightness =
    ccEnabled || hasKfCc || styleLook !== 'none'
      ? Number(
          Math.max(0.35, Math.min(2.2, 1 + exposureDelta / 120 + brightnessDelta / 150 + lookBri)).toFixed(3),
        )
      : 1;
  const rawContrastPct = (ccEnabled ? project.cc.contrast : 100) + kf.ccContrastOffset;
  const contrast =
    ccEnabled || hasKfCc || styleLook !== 'none'
      ? Number(Math.max(0.5, Math.min(1.8, rawContrastPct / 100 + lookCon)).toFixed(3))
      : 1;
  const rawSatPct = (ccEnabled ? project.cc.saturation : 100) + kf.ccSaturationOffset;
  const saturate =
    ccEnabled || hasKfCc || styleLook !== 'none'
      ? Number(Math.max(0, Math.min(2.2, rawSatPct / 100 + lookSat)).toFixed(3))
      : 1;
  const highlights = ccEnabled ? project.cc.highlights : 0;
  const shadows = ccEnabled ? project.cc.shadows : 0;
  const temperature = (ccEnabled ? project.cc.temperature : 0) + lookTemp;
  const sharpen = ccEnabled ? project.cc.sharpen : 0;
  const subtleGlow = ccEnabled ? project.cc.subtleGlow : 0;
  const coldCc = ccEnabled ? (project.cc.coldCc ?? 0) : 0;
  const lightStreaks = ccEnabled ? (project.cc.lightStreaks ?? 0) : 0;

  const subtleGlowAlpha = subtleGlow > 0 ? Number(((subtleGlow / 100) * 0.28).toFixed(3)) : 0;
  const glowAlpha = Number(Math.min(0.75, fxGlowAlpha + subtleGlowAlpha).toFixed(3));

  const filterParts: string[] = [];
  if (brightness !== 1) filterParts.push(`brightness(${brightness})`);
  if (contrast !== 1) filterParts.push(`contrast(${contrast})`);
  if (saturate !== 1) filterParts.push(`saturate(${saturate})`);
  const ccIsIdentity =
    (!ccEnabled && !hasKfCc && styleLook === 'none') ||
    (brightness === 1 &&
      contrast === 1 &&
      saturate === 1 &&
      highlights === 0 &&
      shadows === 0 &&
      temperature === 0 &&
      sharpen === 0 &&
      subtleGlow === 0 &&
      coldCc === 0 &&
      lightStreaks === 0);

  // Audio playback envelope
  const audioCfg = project.audio || DEFAULT_EDIT_AUDIO;
  const audioMuted = Boolean(audioCfg.masterMuted || activeClip.muted || audioCfg.masterVolumePct <= 0);
  const fadeMult = computeAudioFadeMultiplier(
    safeTime,
    totalDurationSec,
    audioCfg.fadeInSec || 0,
    audioCfg.fadeOutSec || 0,
  );
  // HTMLVideoElement.volume clamps cleanly to 0..1 while server export supports full 0..200%
  const effectiveVolume01 = audioMuted
    ? 0
    : Number(Math.max(0, Math.min(1, (audioCfg.masterVolumePct / 100) * fadeMult)).toFixed(3));

  const totalScale = Number((keyframeScale * zoomPulseScale * transitionScaleBoost).toFixed(4));
  const totalTranslateXNorm = Number((keyframePanXNorm + shakeXNorm + transitionSlideOffsetXNorm).toFixed(4));
  const totalTranslateYNorm = Number((keyframePanYNorm + shakeYNorm).toFixed(4));
  const totalAlpha = Number((keyframeOpacity * transitionFadeAlpha).toFixed(4));

  const activePipIds = (project.pipOverlays || [])
    .filter((p) => safeTime >= p.startSec && safeTime <= p.endSec)
    .map((p) => p.id);
  const activeStickerIds = (project.stickers || [])
    .filter((s) => safeTime >= s.startSec && safeTime <= s.endSec)
    .map((s) => s.id);

  const hasAnyModification =
    activeClip.reversed ||
    Math.abs(clipEffectiveSpeed - 1) > 0.01 ||
    activeTransition !== 'none' ||
    styleLook !== 'none' ||
    topazDetail.isActive ||
    Math.abs(totalScale - 1) > 0.001 ||
    Math.abs(totalTranslateXNorm) > 0.001 ||
    Math.abs(totalTranslateYNorm) > 0.001 ||
    Math.abs(keyframeRotationRad) > 0.001 ||
    Math.abs(totalAlpha - 1) > 0.001 ||
    shakeXNorm !== 0 ||
    shakeYNorm !== 0 ||
    zoomPulseScale !== 1 ||
    flashWhiteAlpha > 0 ||
    motionBlurAlpha > 0 ||
    glowAlpha > 0 ||
    vignetteAlpha > 0 ||
    !ccIsIdentity ||
    project.overlays.length > 0 ||
    (project.pipOverlays?.length ?? 0) > 0 ||
    (project.stickers?.length ?? 0) > 0;

  return {
    currentTimeSec: safeTime,
    frameIndex: safeFrame,
    activeClipId: activeClip.id,
    activeClipIndex,
    clipLocalTimeSec: Number(clipLocalTimeSec.toFixed(3)),
    sourceVideoTimeSec,
    clipReversed: activeClip.reversed,
    clipEffectiveSpeed,
    activeTransition,
    transitionProgress,
    transitionFadeAlpha,
    transitionScaleBoost,
    transitionSlideOffsetXNorm,
    transitionFlashAlpha,
    keyframeScale,
    keyframePanXNorm,
    keyframePanYNorm,
    keyframeRotationRad,
    keyframeOpacity,
    shakeXNorm,
    shakeYNorm,
    zoomPulseScale,
    flashWhiteAlpha,
    motionBlurAlpha,
    glowAlpha,
    vignetteAlpha,
    totalScale,
    totalTranslateXNorm,
    totalTranslateYNorm,
    totalAlpha,
    styleLook,
    topazDetail,
    audio: {
      effectiveVolume01,
      muted: audioMuted,
    },
    cc: {
      ccEnabled,
      brightness,
      contrast,
      saturate,
      highlights,
      shadows,
      temperature,
      sharpen,
      subtleGlow,
      coldCc,
      lightStreaks,
      canvasFilterString: ccIsIdentity || filterParts.length === 0 ? 'none' : filterParts.join(' '),
      isIdentity: ccIsIdentity,
    },
    activePipIds,
    activeStickerIds,
    hasAnyModification,
  };
}

export interface DetectedLightStreakRow {
  yNorm: number;
  side: 'left' | 'right';
  lengthNorm: number;
  alpha: number;
  tint: string;
}

export function analyzeLightStreakRows(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  lightStreaksPct: number,
): DetectedLightStreakRow[] {
  if (lightStreaksPct <= 0 || w < 4 || h < 4 || rgba.length < w * h * 4) return [];
  const strength = Math.max(0, Math.min(1, lightStreaksPct / 100));
  const bandStep = Math.max(2, Math.round(h / 20));
  const streaks: DetectedLightStreakRow[] = [];

  for (let by = 1; by < h - 1; by += bandStep) {
    const yEnd = Math.min(h - 1, by + bandStep);
    let leftCount = 0;
    let rightCount = 0;
    let leftPeak = 0;
    let rightPeak = 0;
    let totalSamples = 0;

    for (let y = by; y < yEnd; y++) {
      const rowOff = y * w * 4;
      for (let x = 0; x < w; x++) {
        const idx = rowOff + x * 4;
        const r = rgba[idx];
        const g = rgba[idx + 1];
        const b = rgba[idx + 2];
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = maxC - minC;
        totalSamples++;

        const isWhiteSpot = luma >= 198 && chroma <= 52;
        const isBrightLight = luma >= 220;
        if (!isWhiteSpot && !isBrightLight) continue;

        const score = isWhiteSpot
          ? Math.min(1, (luma - 190) / 65)
          : Math.min(1, (luma - 214) / 41);

        if (x < w * 0.55) {
          leftCount++;
          if (score > leftPeak) leftPeak = score;
        }
        if (x >= w * 0.45) {
          rightCount++;
          if (score > rightPeak) rightPeak = score;
        }
      }
    }

    const halfSamples = Math.max(4, totalSamples * 0.5);
    const leftCoverage = leftCount / halfSamples;
    const rightCoverage = rightCount / halfSamples;
    const minTrigger = 0.035;
    const yNorm = Number(((by + (yEnd - by) * 0.5) / h).toFixed(4));

    if (leftPeak > 0.15 && leftCoverage >= minTrigger) {
      const intensity = Math.min(1, leftPeak * 0.65 + Math.min(1, leftCoverage * 3.2) * 0.35);
      streaks.push({
        yNorm,
        side: 'left',
        lengthNorm: Number((0.28 + intensity * 0.54 * strength).toFixed(3)),
        alpha: Number(Math.min(0.82, intensity * strength * 0.78).toFixed(3)),
        tint: leftPeak > 0.72 ? 'rgba(225,246,255,1)' : 'rgba(135,222,255,1)',
      });
    }
    if (rightPeak > 0.15 && rightCoverage >= minTrigger) {
      const intensity = Math.min(1, rightPeak * 0.65 + Math.min(1, rightCoverage * 3.2) * 0.35);
      streaks.push({
        yNorm,
        side: 'right',
        lengthNorm: Number((0.28 + intensity * 0.54 * strength).toFixed(3)),
        alpha: Number(Math.min(0.82, intensity * strength * 0.78).toFixed(3)),
        tint: rightPeak > 0.72 ? 'rgba(225,246,255,1)' : 'rgba(135,222,255,1)',
      });
    }
  }
  return streaks;
}

let cachedProbeCanvas: HTMLCanvasElement | null = null;
let cachedGlowCanvas: HTMLCanvasElement | null = null;

export function applyColdCcAndLightStreaksToCtx(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  coldCc: number,
  lightStreaks: number,
): void {
  if (w < 8 || h < 8) return;

  // 1) Pure balanced Cold CC grading (deep cool shadows + icy cyan highlights + skin protection, zero washout)
  if (coldCc > 0) {
    try {
      const img = ctx.getImageData(0, 0, w, h);
      const px = img.data;
      const strength = Math.max(0, Math.min(1, coldCc / 100));
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i];
        const g = px[i + 1];
        const b = px[i + 2];
        const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

        // Protect warm skin tones from turning blue/gray
        const skinMask =
          r > 75 && g > 40 && b > 20 && r > g && r > b && r - b > 16
            ? Math.min(1, (r - Math.max(g, b)) / 42)
            : 0;
        const k = strength * (1 - skinMask * 0.74);

        const shadowW = Math.max(0, 1 - luma * 1.9);
        const hiW = Math.max(0, (luma - 0.52) * 2.1);

        // Rich deep blacks (zero washout) + clean cool cyan/blue separation
        const contrastNudge = (luma - 0.5) * 14 * k;
        const dr = -22 * k * shadowW - 10 * k * hiW - 7 * k + contrastNudge;
        const dg = 4 * k * shadowW + 5 * k * hiW + 2 * k + contrastNudge;
        const db = 25 * k * shadowW + 18 * k * hiW + 12 * k + contrastNudge;

        px[i] = Math.max(0, Math.min(255, r + dr));
        px[i + 1] = Math.max(0, Math.min(255, g + dg));
        px[i + 2] = Math.max(0, Math.min(255, b + db));
      }
      ctx.putImageData(img, 0, 0);
    } catch {
      // Ignore canvas readback restriction
    }
  }

  // 2) Light-reactive sequential stacked horizontal light beams incoming from left & right
  if (lightStreaks > 0 && typeof document !== 'undefined') {
    try {
      const pw = 72;
      const ph = 72;
      if (!cachedProbeCanvas) cachedProbeCanvas = document.createElement('canvas');
      if (cachedProbeCanvas.width !== pw) cachedProbeCanvas.width = pw;
      if (cachedProbeCanvas.height !== ph) cachedProbeCanvas.height = ph;
      const pCtx = cachedProbeCanvas.getContext('2d', { willReadFrequently: true });
      if (!pCtx) return;
      pCtx.clearRect(0, 0, pw, ph);
      pCtx.drawImage(ctx.canvas, 0, 0, pw, ph);
      const sample = pCtx.getImageData(0, 0, pw, ph).data;
      const rows = analyzeLightStreakRows(sample, pw, ph, lightStreaks);
      if (rows.length === 0) return;

      const beamHeight = Math.max(2, Math.round(h * 0.012));
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (const row of rows) {
        const cy = Math.round(row.yNorm * h);
        const beamW = Math.max(24, Math.round(row.lengthNorm * w));
        const yTop = cy - Math.floor(beamHeight / 2);

        const grad =
          row.side === 'left'
            ? ctx.createLinearGradient(0, cy, beamW, cy)
            : ctx.createLinearGradient(w, cy, w - beamW, cy);
        grad.addColorStop(0, row.tint);
        grad.addColorStop(0.35, 'rgba(120,218,255,0.58)');
        grad.addColorStop(1, 'rgba(80,190,255,0)');

        ctx.globalAlpha = row.alpha;
        ctx.fillStyle = grad;
        ctx.fillRect(row.side === 'left' ? 0 : w - beamW, yTop, beamW, beamHeight);

        // Crisp bright inner core line
        ctx.globalAlpha = Math.min(0.95, row.alpha * 0.85);
        ctx.fillRect(
          row.side === 'left' ? 0 : w - Math.round(beamW * 0.7),
          cy,
          Math.round(beamW * 0.7),
          Math.max(1, Math.round(beamHeight * 0.35)),
        );
      }
      ctx.restore();
    } catch {
      // Ignore probe readback errors
    }
  }
}

export function applyEditPostCcStagesToCtx(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frameState: CanvasFrameRenderState,
  opts?: {
    glowCanvas?: HTMLCanvasElement | null;
    skipHeavyPixel?: boolean;
  },
): void {
  // Stage 3: Shadows, Highlights & Temperature
  if (frameState.cc.shadows !== 0) {
    const shAmt = Math.min(1, Math.abs(frameState.cc.shadows) / 100);
    ctx.save();
    ctx.globalCompositeOperation = frameState.cc.shadows > 0 ? 'screen' : 'multiply';
    ctx.globalAlpha = shAmt * (frameState.cc.shadows > 0 ? 0.18 : 0.24);
    ctx.fillStyle = frameState.cc.shadows > 0 ? '#d8dce8' : '#22252e';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  if (frameState.cc.highlights !== 0) {
    const hiAmt = Math.min(1, Math.abs(frameState.cc.highlights) / 100);
    ctx.save();
    ctx.globalCompositeOperation = frameState.cc.highlights > 0 ? 'soft-light' : 'multiply';
    ctx.globalAlpha = hiAmt * (frameState.cc.highlights > 0 ? 0.24 : 0.22);
    ctx.fillStyle = frameState.cc.highlights > 0 ? '#ffffff' : '#d4d8e0';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  if (frameState.cc.temperature !== 0) {
    const tempAbs = Math.min(1, Math.abs(frameState.cc.temperature) / 50);
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = tempAbs * 0.42;
    ctx.fillStyle = frameState.cc.temperature > 0 ? '#ff9632' : '#3a95ff';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Stage 3.5: Cold CC + Light-Reactive Sequential Stacked Streaks (before Glow & Sharpen)
  if ((frameState.cc.coldCc > 0 || frameState.cc.lightStreaks > 0) && !opts?.skipHeavyPixel) {
    applyColdCcAndLightStreaksToCtx(ctx, w, h, frameState.cc.coldCc, frameState.cc.lightStreaks);
  } else if (frameState.cc.coldCc > 0 && opts?.skipHeavyPixel) {
    // Ultra-light tint fallback during rapid Draft Preview playback
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = (frameState.cc.coldCc / 100) * 0.34;
    ctx.fillStyle = '#39a7ff';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Stage 4: Half-resolution AE / CC Glow bloom pass ('screen') BEFORE Sharpen
  if (frameState.glowAlpha > 0 && typeof document !== 'undefined') {
    const glowCanvas = opts?.glowCanvas || cachedGlowCanvas || (cachedGlowCanvas = document.createElement('canvas'));
    const gw = Math.max(64, Math.round(w / 2));
    const gh = Math.max(64, Math.round(h / 2));
    if (glowCanvas.width !== gw) glowCanvas.width = gw;
    if (glowCanvas.height !== gh) glowCanvas.height = gh;
    const gCtx = glowCanvas.getContext('2d');
    if (gCtx) {
      gCtx.clearRect(0, 0, gw, gh);
      gCtx.filter = 'blur(5px) brightness(1.16)';
      gCtx.drawImage(ctx.canvas, 0, 0, gw, gh);
      gCtx.filter = 'none';
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = frameState.glowAlpha;
      ctx.drawImage(glowCanvas, 0, 0, w, h);
      ctx.restore();
    }
  }

  // Stage 5: Final Sharpen ON TOP AFTER Glow
  if (frameState.cc.sharpen > 0 && !opts?.skipHeavyPixel) {
    try {
      const amount = (frameState.cc.sharpen / 100) * 0.85;
      const img = ctx.getImageData(0, 0, w, h);
      const src = img.data;
      const out = new Uint8ClampedArray(src.length);
      const rowStride = w * 4;
      out.set(src);
      for (let y = 1; y < h - 1; y++) {
        const rowOffset = y * rowStride;
        for (let x = 1; x < w - 1; x++) {
          const i = rowOffset + x * 4;
          for (let c = 0; c < 3; c++) {
            const center = src[i + c];
            const avgNeighbor =
              (src[i - 4 + c] + src[i + 4 + c] + src[i - rowStride + c] + src[i + rowStride + c]) *
              0.25;
            out[i + c] = Math.max(0, Math.min(255, center + (center - avgNeighbor) * amount * 2.2));
          }
        }
      }
      img.data.set(out);
      ctx.putImageData(img, 0, 0);
    } catch {
      // Ignore security/readback failures
    }
  }
}

export function exportEditBackupJson(
  project: EditStudioProject,
  savedTransitions: SavedTransitionPreset[],
  ownerKey?: string,
): string {
  const cleanProject = sanitizeEditStudioProject(project);
  const persistentPips = cleanProject.pipOverlays.filter((pip) => !pip.mediaSrc.startsWith('blob:'));
  const bundle: EditStudioBackupBundle = {
    version: 1,
    exportedAt: Date.now(),
    ownerKey,
    project: {
      ...cleanProject,
      pipOverlays: persistentPips,
      importedAeReport: null,
      aiInspectionReport: null,
    },
    savedTransitions: Array.isArray(savedTransitions) ? savedTransitions : [],
  };
  return JSON.stringify(bundle, null, 2);
}

export function parseEditBackupJson(
  rawText: string,
  targetOwnerKey: string,
): { project: EditStudioProject; savedTransitions: SavedTransitionPreset[] } | null {
  try {
    const parsed = JSON.parse(rawText) as Partial<EditStudioBackupBundle> & Partial<EditStudioProject>;
    if (!parsed || typeof parsed !== 'object') return null;

    if (parsed.project && typeof parsed.project === 'object') {
      const cleanProject = sanitizeEditStudioProject(parsed.project);
      const rawTrans = Array.isArray(parsed.savedTransitions) ? parsed.savedTransitions : [];
      const cleanTrans: SavedTransitionPreset[] = rawTrans
        .filter((tr) => tr && typeof tr === 'object' && tr.name && tr.transitionType)
        .map((tr, i) => ({
          id: typeof tr.id === 'string' && tr.id ? tr.id : `tr-imp-${i}-${Date.now().toString(36)}`,
          ownerKey: targetOwnerKey,
          name: String(tr.name).slice(0, 60),
          transitionType: tr.transitionType,
          durationSec: Math.max(0.2, Math.min(1.5, Number(tr.durationSec) || 0.4)),
          flashBoost: typeof tr.flashBoost === 'number' ? tr.flashBoost : undefined,
          zoomBoost: typeof tr.zoomBoost === 'number' ? tr.zoomBoost : undefined,
          sourceFileName: typeof tr.sourceFileName === 'string' ? tr.sourceFileName : undefined,
          createdAt: Number(tr.createdAt) || Date.now(),
        }));
      return { project: cleanProject, savedTransitions: cleanTrans };
    }

    if (Array.isArray(parsed.clips) || parsed.cc || parsed.fx) {
      return {
        project: sanitizeEditStudioProject(parsed),
        savedTransitions: [],
      };
    }
    return null;
  } catch {
    return null;
  }
}
