import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFallbackAiReviewResult,
  classifySceneFromTelemetry,
  computeSmartTopazCalibration,
  mergeAndGuardAiReviewedSettings,
} from './smartTopazReviewer';
import type { VideoSignalTelemetry } from '../types/studio';

const BASE_TELEMETRY: VideoSignalTelemetry = {
  width: 1280,
  height: 720,
  durationSec: 12,
  avgLuma: 118,
  darkShadowPct: 12,
  clippedHighlightPct: 4,
  dynamicRange: 155,
  blurScore: 0.42,
  noiseScore: 0.22,
  blockinessScore: 0.3,
  motionIntensity: 0.2,
  flatColorRatio: 0.14,
};

test('classifies anime footage cleanly and prevents synthetic skin dots or film grain', () => {
  const animeTelemetry: VideoSignalTelemetry = {
    ...BASE_TELEMETRY,
    flatColorRatio: 0.56,
    noiseScore: 0.15,
  };
  assert.equal(classifySceneFromTelemetry(animeTelemetry), 'anime');

  const plan = computeSmartTopazCalibration(animeTelemetry);
  assert.equal(plan.sceneType, 'anime');
  assert.equal(plan.settings.faceMicroDotsStrength, 0);
  assert.equal(plan.settings.grainEnabled, false);
  assert.equal(plan.settings.colorAdjustmentEnabled, false);
  assert.ok(plan.settings.dehalo >= 28);
  assert.ok(plan.reasoningSummary.length > 10);
  assert.ok(plan.distortionGuardsApplied.length >= 2);
});

test('restrains sharpening on night/high-ISO footage and unlocks selective HDR shadow rescue when dark', () => {
  const nightTelemetry: VideoSignalTelemetry = {
    ...BASE_TELEMETRY,
    avgLuma: 52,
    darkShadowPct: 44,
    noiseScore: 0.68,
  };
  const plan = computeSmartTopazCalibration(nightTelemetry);
  assert.equal(plan.sceneType, 'night_noisy');
  assert.equal(plan.settings.model, 'nyx-3');
  assert.ok(plan.settings.reduceNoise >= 60);
  assert.ok(plan.settings.sharpen <= 46);
  assert.equal(plan.settings.hdrEnabled, true);
  assert.equal(plan.settings.colorAdjustmentEnabled, false);
});

test('locks native pacing and disables interpolation/warp on fast sports motion', () => {
  const actionTelemetry: VideoSignalTelemetry = {
    ...BASE_TELEMETRY,
    motionIntensity: 0.58,
    blurScore: 0.48,
  };
  const plan = computeSmartTopazCalibration(actionTelemetry);
  assert.equal(plan.sceneType, 'fast_action');
  assert.equal(plan.settings.targetFps, 0);
  assert.equal(plan.settings.interpolationModel, 'none');
  assert.equal(plan.settings.stabilizeEnabled, false);
});

test('mergeAndGuardAiReviewedSettings clamps aggressive AI patches against distortion', () => {
  const basePlan = computeSmartTopazCalibration(BASE_TELEMETRY);
  const guarded = mergeAndGuardAiReviewedSettings(
    basePlan.settings,
    {
      sharpen: 99,
      dehalo: 0,
      antiAliasDeblur: 95,
      faceRecoveryMultiplier: 5,
      colorAdjustmentEnabled: true,
      colorSaturation: 145,
      targetFps: 60,
      interpolationModel: 'apo-8',
    },
    'fast_action',
    { ...BASE_TELEMETRY, motionIntensity: 0.55 },
  );

  assert.equal(guarded.colorAdjustmentEnabled, false);
  assert.equal(guarded.colorSaturation, 100);
  assert.ok(guarded.sharpen <= 82);
  assert.ok(guarded.dehalo >= Math.round(guarded.sharpen * 0.36));
  assert.ok(guarded.antiAliasDeblur <= 56);
  assert.ok(guarded.faceRecoveryMultiplier <= 3);
  assert.equal(guarded.targetFps, 0);
  assert.equal(guarded.interpolationModel, 'none');
});

test('buildFallbackAiReviewResult always returns complete UI-safe TopazAiReviewResult', () => {
  const review = buildFallbackAiReviewResult(BASE_TELEMETRY, '2k_qhd', 'anime_scene_clip.mp4');
  assert.equal(review.sceneType, 'anime');
  assert.ok(review.reasoningSummary.length > 10);
  assert.ok(Array.isArray(review.distortionGuardsApplied) && review.distortionGuardsApplied.length > 0);
  assert.ok(Array.isArray(review.detectedIssues) && review.detectedIssues.length > 0);
  assert.equal(review.recommendedSettings.colorAdjustmentEnabled, false);
});

test('dark stadium or night live-action footage is classified as night_noisy with face recovery enabled, never anime', () => {
  const darkStadium: VideoSignalTelemetry = {
    ...BASE_TELEMETRY,
    avgLuma: 48,
    darkShadowPct: 58,
    flatColorRatio: 0.46,
    noiseScore: 0.25,
  };
  const plan = computeSmartTopazCalibration(darkStadium);
  assert.equal(plan.sceneType, 'night_noisy');
  assert.equal(plan.settings.faceRecoveryEnabled, true);
  assert.equal(plan.settings.distantSubjectsEnabled, true);
  assert.equal(plan.settings.colorAdjustmentEnabled, false);
});

test('portrait and skin-detected footage enforces anti-plastic face guardrails', () => {
  const portraitTelemetry: VideoSignalTelemetry = {
    ...BASE_TELEMETRY,
    width: 1920,
    height: 1080,
    hasFaces: true,
    skinToneRatio: 0.14,
    blockinessScore: 0.2,
    motionIntensity: 0.15,
  };
  const plan = computeSmartTopazCalibration(portraitTelemetry);
  assert.equal(plan.sceneType, 'portrait');
  assert.equal(plan.settings.model, 'prob-4');
  assert.ok(plan.settings.recoverOriginalDetail >= 14);
  assert.ok(plan.settings.faceRecoveryStrength <= 82);
  assert.ok(plan.settings.faceMicroDotsStrength <= 125);
});

test('low-bitrate HD clips classify as low_res_compressed even with low resolution preset fallback', () => {
  const compressedHd: VideoSignalTelemetry = {
    ...BASE_TELEMETRY,
    width: 1280,
    height: 720,
    estimatedBitrateKbps: 380,
    blockinessScore: 0.35,
  };
  const plan = computeSmartTopazCalibration(compressedHd);
  assert.equal(plan.sceneType, 'low_res_compressed');
  assert.equal(plan.settings.model, 'iris-3');
  assert.ok(plan.settings.revertCompression >= 55);
});
