import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AE_STYLE_TEMPLATES,
  CC_PRESETS,
  DEFAULT_EDIT_PROJECT,
  addPipOverlay,
  addStickerOverlay,
  applyAeTemplateToProject,
  applyCcPresetOnly,
  applyMogrtControlToProject,
  applySavedTransitionToClip,
  buildEditStudioFilterPlan,
  computeCanvasFrameState,
  computeProjectTotalDurationSec,
  deleteClipSegment,
  duplicateClipSegment,
  evaluateTransformAtTime,
  removePipOverlay,
  removeStickerOverlay,
  reorderClipSegment,
  setClipSpeed,
  setClipSpeedRamp,
  setClipTransition,
  splitClipAtPlayhead,
  toggleClipReverse,
  updatePipOverlay,
  updateStickerOverlay,
  upsertKeyframeAtTime,
} from './editStudioEngine';

test('evaluateTransformAtTime interpolates keyframes cleanly with easing curves', () => {
  let project = upsertKeyframeAtTime(DEFAULT_EDIT_PROJECT, {
    timeSec: 0,
    scalePct: 100,
    panXPct: 0,
    panYPct: 0,
    rotationDeg: 0,
    opacityPct: 100,
    easing: 'linear',
  });
  project = upsertKeyframeAtTime(project, {
    timeSec: 2,
    scalePct: 200,
    panXPct: 20,
    panYPct: -10,
    rotationDeg: 20,
    opacityPct: 80,
    easing: 'ease_in_out',
  });

  const mid = evaluateTransformAtTime(project.keyframes, 1);
  assert.equal(mid.scalePct, 150);
  assert.equal(mid.panXPct, 10);
  assert.equal(mid.rotationDeg, 10);
  assert.equal(mid.opacityPct, 90);

  const quarter = evaluateTransformAtTime(project.keyframes, 0.5);
  assert.equal(quarter.scalePct, 112.5);
});

test('timeline split, reverse, speed, duplicate, reorder, and delete preserve invariant clip integrity', () => {
  let project = splitClipAtPlayhead(DEFAULT_EDIT_PROJECT, 2.5);
  assert.equal(project.clips.length, 2);
  assert.equal(project.clips[0].trimEndSec, 2.5);
  assert.equal(project.clips[1].trimStartSec, 2.5);

  project = toggleClipReverse(project, project.clips[1].id);
  assert.equal(project.clips[1].reversed, true);

  project = setClipSpeed(project, project.clips[0].id, 2);
  assert.equal(project.clips[0].speed, 2);
  const durAfterSpeed = computeProjectTotalDurationSec(project);
  assert.equal(durAfterSpeed, 4.75);

  project = setClipSpeedRamp(project, project.clips[1].id, 'hero_slow');
  assert.equal(project.clips[1].speedRamp, 'hero_slow');

  project = duplicateClipSegment(project, project.clips[0].id);
  assert.equal(project.clips.length, 3);

  project = reorderClipSegment(project, project.clips[0].id, 'right');
  assert.equal(project.clips[0].transitionIn, 'none');

  project = deleteClipSegment(project, project.clips[2].id);
  assert.equal(project.clips.length, 2);
});

test('applyMogrtControlToProject updates overlays & FX from editable MOGRT parameters', () => {
  const project = {
    ...DEFAULT_EDIT_PROJECT,
    overlays: [
      {
        id: 'ov-1',
        text: 'OLD TITLE',
        startSec: 0,
        endSec: 4,
        xPct: 50,
        yPct: 75,
        fontSizePx: 42,
        colorHex: '#FFFFFF',
        mogrtControlId: 'c1',
      },
    ],
    importedAeReport: {
      fileName: 'demo.mogrt',
      detectedFormat: 'mogrt' as const,
      parseStatus: 'parsed_mogrt' as const,
      readMethod: 'FileReader.readAsArrayBuffer' as const,
      fileByteLength: 128,
      rawSnippet: 'ByteLength: 128 bytes',
      compName: 'Demo',
      compWidth: 1080,
      compHeight: 1920,
      sourceFps: 30,
      targetCfrFps: 30 as const,
      durationSec: 6,
      layersFoundCount: 1,
      keyframesFoundCount: 1,
      effectsFoundCount: 1,
      extractedLayers: [],
      extractedEntries: [],
      translatedProperties: [],
      mogrtControls: [
        { id: 'c1', label: 'Headline', type: 'text' as const, value: 'OLD TITLE' },
        { id: 'c2', label: 'Glow Boost', type: 'slider' as const, value: 20, min: 0, max: 100 },
      ],
      binaryDetectedTags: [],
    },
  };

  let updated = applyMogrtControlToProject(project, 'c1', 'NEW TITLE');
  updated = applyMogrtControlToProject(updated, 'c2', 75);
  assert.equal(updated.overlays[0].text, 'NEW TITLE');
  assert.equal(updated.fx.glowIntensity, 75);
});

test('buildEditStudioFilterPlan enforces CFR lock and calculates aspect preset dimensions', () => {
  const plan = buildEditStudioFilterPlan(
    {
      ...DEFAULT_EDIT_PROJECT,
      aspectPreset: '9:16',
      targetCfrFps: 60,
      cc: { ...DEFAULT_EDIT_PROJECT.cc, ccEnabled: true, contrast: 112 },
    },
    { width: 1920, height: 1080 },
  );
  assert.equal(plan.cfrFps, 60);
  assert.equal(plan.targetWidth, 720);
  assert.equal(plan.targetHeight, 1280);
  assert.equal(plan.hasColorGrade, true);
});

test('computeCanvasFrameState guarantees 100% original neutral render when untouched and reacts to Transitions, Reverse, FX, and CC', () => {
  const neutral = computeCanvasFrameState(DEFAULT_EDIT_PROJECT, 1.5, 45);
  assert.equal(neutral.hasAnyModification, false);
  assert.equal(neutral.totalScale, 1);
  assert.equal(neutral.totalAlpha, 1);
  assert.equal(neutral.shakeXNorm, 0);
  assert.equal(neutral.flashWhiteAlpha, 0);
  assert.equal(neutral.glowAlpha, 0);
  assert.equal(neutral.vignetteAlpha, 0);
  assert.equal(neutral.cc.isIdentity, true);
  assert.equal(neutral.cc.canvasFilterString, 'none');

  let edited = setClipTransition(DEFAULT_EDIT_PROJECT, 'clip-1', 'wipe_left', 0.8);
  edited = toggleClipReverse(edited, 'clip-1');
  edited = {
    ...edited,
    fx: { ...edited.fx, shakeStrength: 50, flashStrength: 60, glowIntensity: 40, motionBlurAmount: 50 },
    cc: { ...edited.cc, ccEnabled: true, exposure: 15, contrast: 120, sharpen: 30 },
  };

  const fState = computeCanvasFrameState(edited, 0.2, 6);
  assert.equal(fState.hasAnyModification, true);
  assert.equal(fState.clipReversed, true);
  assert.ok(fState.sourceVideoTimeSec > 5); // Reverse moves from 6s down
  assert.ok(fState.transitionSlideOffsetXNorm > 0.5); // Slide active in transition window
  assert.ok(fState.glowAlpha > 0);
  assert.ok(fState.motionBlurAlpha > 0);
  assert.equal(fState.cc.isIdentity, false);
  assert.notEqual(fState.cc.canvasFilterString, 'none');
});

test('PIP overlays, stickers, 1-tap AE templates, and saved transitions update project & active frame track windows cleanly', () => {
  assert.ok(AE_STYLE_TEMPLATES.length >= 5);

  let proj = applyAeTemplateToProject(DEFAULT_EDIT_PROJECT, 'ae_hero_zoom');
  assert.equal(proj.appliedTemplateId, 'ae_hero_zoom');
  assert.equal(proj.clips[0].transitionIn, 'zoom_blur');
  assert.ok(proj.keyframes.some((k) => k.scalePct === 132));
  assert.equal(proj.fx.glowIntensity, 28);

  proj = addPipOverlay(proj, {
    id: 'pip-demo',
    label: 'Badge',
    mediaKind: 'image',
    mediaSrc: 'data:image/png;base64,AAAA',
    startSec: 1.0,
    endSec: 4.0,
    xPct: 75,
    yPct: 25,
    scalePct: 40,
    opacityPct: 90,
    blendMode: 'screen',
    muted: true,
  });
  assert.equal(proj.pipOverlays.length, 1);

  proj = updatePipOverlay(proj, 'pip-demo', { opacityPct: 70, blendMode: 'overlay' });
  assert.equal(proj.pipOverlays[0].opacityPct, 70);
  assert.equal(proj.pipOverlays[0].blendMode, 'overlay');

  proj = addStickerOverlay(proj, {
    id: 'stk-demo',
    emojiOrBadge: '🔥',
    label: 'Fire',
    startSec: 0.5,
    endSec: 3.0,
    xPct: 50,
    yPct: 20,
    sizePx: 64,
    rotationDeg: 10,
    opacityPct: 100,
  });
  proj = updateStickerOverlay(proj, 'stk-demo', { sizePx: 80 });
  assert.equal(proj.stickers[0].sizePx, 80);

  const frameIn = computeCanvasFrameState(proj, 2.0, 60);
  assert.deepEqual(frameIn.activePipIds, ['pip-demo']);
  assert.deepEqual(frameIn.activeStickerIds, ['stk-demo']);

  const frameOut = computeCanvasFrameState(proj, 4.5, 135);
  assert.deepEqual(frameOut.activePipIds, []);
  assert.deepEqual(frameOut.activeStickerIds, []);

  proj = applySavedTransitionToClip(proj, proj.clips[0].id, {
    transitionType: 'flash',
    durationSec: 0.65,
    flashBoost: 45,
    zoomBoost: 30,
  });
  assert.equal(proj.clips[0].transitionIn, 'flash');
  assert.equal(proj.clips[0].transitionDurationSec, 0.65);
  assert.equal(proj.fx.flashStrength, 45);
  assert.equal(proj.fx.zoomPulseStrength, 30);

  proj = removePipOverlay(proj, 'pip-demo');
  proj = removeStickerOverlay(proj, 'stk-demo');
  assert.equal(proj.pipOverlays.length, 0);
  assert.equal(proj.stickers.length, 0);
});

test('Color Correction (CC) starts neutral and applies independently without resetting clips, splits, transitions, or PIP overlays', () => {
  assert.equal(DEFAULT_EDIT_PROJECT.cc.ccEnabled, false);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.brightness, 0);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.exposure, 0);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.contrast, 100);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.saturation, 100);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.highlights, 0);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.shadows, 0);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.temperature, 0);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.sharpen, 0);
  assert.equal(DEFAULT_EDIT_PROJECT.cc.subtleGlow, 0);
  assert.ok(CC_PRESETS.length >= 3);

  let edited = splitClipAtPlayhead(DEFAULT_EDIT_PROJECT, 2.5);
  edited = toggleClipReverse(edited, edited.clips[1].id);
  edited = setClipTransition(edited, edited.clips[1].id, 'flash', 0.5);
  edited = addPipOverlay(edited, {
    id: 'pip-cc-test',
    label: 'Overlay',
    mediaKind: 'image',
    mediaSrc: 'data:image/png;base64,AAAA',
    startSec: 0,
    endSec: 4,
    xPct: 50,
    yPct: 50,
    scalePct: 40,
    opacityPct: 90,
    blendMode: 'screen',
    muted: true,
  });

  edited = applyCcPresetOnly(edited, {
    brightness: 12,
    highlights: -20,
    shadows: 18,
    subtleGlow: 40,
  });

  assert.equal(edited.clips.length, 2);
  assert.equal(edited.clips[1].reversed, true);
  assert.equal(edited.clips[1].transitionIn, 'flash');
  assert.equal(edited.pipOverlays.length, 1);
  assert.equal(edited.cc.ccEnabled, true);
  assert.equal(edited.cc.brightness, 12);
  assert.equal(edited.cc.highlights, -20);
  assert.equal(edited.cc.shadows, 18);
  assert.equal(edited.cc.subtleGlow, 40);

  const frame = computeCanvasFrameState(edited, 0.5, 15);
  assert.equal(frame.cc.isIdentity, false);
  assert.equal(frame.cc.highlights, -20);
  assert.equal(frame.cc.shadows, 18);
  assert.equal(frame.cc.subtleGlow, 40);
  assert.ok(frame.glowAlpha > 0);
  assert.equal(edited.fx.glowIntensity, 0);
});

test('mergeAdjacentClipSegment merges split clips, keyframe CC + Topaz Detail + Audio Fade compute cleanly, and JSON backup round-trips', async () => {
  const {
    mergeAdjacentClipSegment,
    exportEditBackupJson,
    parseEditBackupJson,
    computeAudioFadeMultiplier,
  } = await import('./editStudioEngine');

  // Split & Merge
  const split = splitClipAtPlayhead(DEFAULT_EDIT_PROJECT, 2.5);
  assert.equal(split.clips.length, 2);
  const { project: merged } = mergeAdjacentClipSegment(split, split.clips[0].id);
  assert.equal(merged.clips.length, 1);
  assert.equal(merged.clips[0].trimStartSec, 0);
  assert.equal(merged.clips[0].trimEndSec, 6);

  // Audio Fade Multiplier
  assert.equal(computeAudioFadeMultiplier(0, 6, 1, 1), 0);
  assert.equal(computeAudioFadeMultiplier(0.5, 6, 1, 1), 0.5);
  assert.equal(computeAudioFadeMultiplier(3, 6, 1, 1), 1);
  assert.equal(computeAudioFadeMultiplier(5.5, 6, 1, 1), 0.5);

  // Topaz Detail + Keyframe CC + Cinema Look
  let pro = upsertKeyframeAtTime(merged, {
    timeSec: 0,
    scalePct: 100,
    panXPct: 0,
    panYPct: 0,
    rotationDeg: 0,
    opacityPct: 100,
    easing: 'linear',
    ccBrightnessOffset: 0,
    ccContrastOffset: 0,
    ccSaturationOffset: 0,
  });
  pro = upsertKeyframeAtTime(pro, {
    timeSec: 4,
    scalePct: 120,
    panXPct: 0,
    panYPct: 0,
    rotationDeg: 0,
    opacityPct: 100,
    easing: 'linear',
    ccBrightnessOffset: 20,
    ccContrastOffset: 20,
    ccSaturationOffset: 30,
  });
  pro = {
    ...pro,
    topazDetail: { enabled: true, detailPct: 45, sharpenPct: 35, faceClarityPct: 50 },
    fx: { ...pro.fx, styleLook: 'cinema' },
    audio: { masterVolumePct: 120, masterMuted: false, fadeInSec: 1, fadeOutSec: 1 },
  };
  const mid = computeCanvasFrameState(pro, 2, 60);
  assert.equal(mid.topazDetail.isActive, true);
  assert.equal(mid.styleLook, 'cinema');
  assert.ok(mid.cc.brightness > 1);
  assert.ok(mid.cc.contrast > 1.1);
  assert.equal(mid.cc.isIdentity, false);
  assert.equal(mid.audio.muted, false);
  assert.equal(mid.audio.effectiveVolume01, 1);

  const json = exportEditBackupJson(pro, [
    {
      id: 'tr-x',
      ownerKey: 'user:test',
      name: 'Hero Flash',
      transitionType: 'flash',
      durationSec: 0.45,
      createdAt: 1000,
    },
  ]);
  const restored = parseEditBackupJson(json, 'user:new-owner');
  assert.ok(restored);
  assert.equal(restored!.project.topazDetail?.detailPct, 45);
  assert.equal(restored!.project.fx.styleLook, 'cinema');
  assert.equal(restored!.savedTransitions[0].ownerKey, 'user:new-owner');
});

test('Cold CC activates independently and analyzeLightStreakRows emits stacked horizontal beams only on bright/white rows', async () => {
  const { analyzeLightStreakRows } = await import('./editStudioEngine');

  // Apply Cold CC preset -> auto-enables CC cleanly
  const coldPreset = CC_PRESETS.find((p) => p.id === 'cc_cold');
  assert.ok(coldPreset);
  const edited = applyCcPresetOnly(DEFAULT_EDIT_PROJECT, coldPreset.cc);
  assert.equal(edited.cc.ccEnabled, true);
  assert.ok((edited.cc.coldCc ?? 0) >= 60);
  assert.ok((edited.cc.lightStreaks ?? 0) >= 65);

  const fCold = computeCanvasFrameState(edited, 1.0, 30);
  assert.ok(fCold.cc.coldCc >= 60);
  assert.ok(fCold.cc.lightStreaks >= 65);
  assert.equal(fCold.cc.isIdentity, false);

  const plan = buildEditStudioFilterPlan(edited, { width: 1280, height: 720 });
  assert.equal(plan.hasColorGrade, true);
  assert.ok(plan.videoFilterSummary.includes('Cold CC'));
  assert.ok(plan.videoFilterSummary.includes('Light Streaks'));

  // Dark frame -> 0 streaks detected (fades away cleanly when scene has no bright/white areas)
  const W = 96;
  const H = 96;
  const darkRgba = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < darkRgba.length; i += 4) {
    darkRgba[i] = 24;
    darkRgba[i + 1] = 28;
    darkRgba[i + 2] = 36;
    darkRgba[i + 3] = 255;
  }
  assert.deepEqual(analyzeLightStreakRows(darkRgba, W, H, 72), []);

  // Bright frame with two distinct horizontal white bands -> stacked left + right streaks emitted
  const brightRgba = new Uint8ClampedArray(darkRgba);
  for (let y = 0; y < H; y++) {
    const isBand1 = y >= 18 && y <= 24;
    const isBand2 = y >= 62 && y <= 68;
    if (!isBand1 && !isBand2) continue;
    for (let x = 20; x < 76; x++) {
      const idx = (y * W + x) * 4;
      brightRgba[idx] = 252;
      brightRgba[idx + 1] = 252;
      brightRgba[idx + 2] = 255;
    }
  }
  const rows = analyzeLightStreakRows(brightRgba, W, H, 72);
  assert.ok(rows.length >= 2);
  const leftRows = rows.filter((r) => r.side === 'left');
  const rightRows = rows.filter((r) => r.side === 'right');
  assert.ok(leftRows.length >= 2);
  assert.ok(rightRows.length >= 2);
  assert.ok(leftRows[0].yNorm < leftRows[leftRows.length - 1].yNorm);
  assert.ok(leftRows.every((r) => r.alpha > 0 && r.lengthNorm > 0.2));
});


