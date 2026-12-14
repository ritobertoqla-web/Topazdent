import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildUltra10xMasterSettings,
  computeSmartHdrBlendPlan,
  resolveUltra10xTargetPreset,
} from './ultra10xEngine';

test('resolveUltra10xTargetPreset scales standard HD/FHD to 4K and 2K/4K sources to 8K', () => {
  assert.equal(resolveUltra10xTargetPreset(1280, 720), '4k_uhd');
  assert.equal(resolveUltra10xTargetPreset(1080, 1920), '4k_uhd');
  assert.equal(resolveUltra10xTargetPreset(2560, 1440), '8k_uhd');
  assert.equal(resolveUltra10xTargetPreset(3840, 2160), '8k_uhd');
});

test('computeSmartHdrBlendPlan adapts curve weights for dark shadows vs clipped highlights', () => {
  const darkScene = computeSmartHdrBlendPlan({
    avgLuma: 54,
    darkShadowPct: 58,
    clippedHighlightPct: 2,
    dynamicRange: 95,
  });
  const brightScene = computeSmartHdrBlendPlan({
    avgLuma: 178,
    darkShadowPct: 6,
    clippedHighlightPct: 38,
    dynamicRange: 190,
  });

  assert.ok(darkScene.shadowLift > brightScene.shadowLift);
  assert.ok(brightScene.highlightProtect > darkScene.highlightProtect);
  assert.ok(darkScene.ffmpegFilter.includes("curves=master='0/0"));
  assert.ok(darkScene.ffmpegFilter.includes('unsharp=13:13:'));
  assert.ok(darkScene.summary.includes('Smart HDR Blend'));
});

test('buildUltra10xMasterSettings configures max 5x redraw, Smart HDR, and zero color distortion', () => {
  const settings = buildUltra10xMasterSettings({
    width: 1080,
    height: 1920,
    telemetry: { blurScore: 0.7, noiseScore: 0.35, blockinessScore: 0.6 },
  });

  assert.equal(settings.resolutionPreset, '4k_uhd');
  assert.equal(settings.faceRecoveryEnabled, true);
  assert.equal(settings.faceRecoveryMultiplier, 5);
  assert.equal(settings.distantSubjectsEnabled, true);
  assert.ok(settings.distantSubjectsStrength >= 90);
  assert.equal(settings.hdrEnabled, true);
  assert.equal(settings.hdrMode, 'auto');
  assert.equal(settings.colorAdjustmentEnabled, false);
  assert.equal(settings.colorSaturation, 100);
});
