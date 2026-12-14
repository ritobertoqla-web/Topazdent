import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrameRateRatio, resolveAccurateSourceFps } from './aiMediaEngine';

test('parseFrameRateRatio parses FFmpeg fraction and integer strings safely', () => {
  assert.equal(parseFrameRateRatio('60/1'), 60);
  assert.ok(Math.abs((parseFrameRateRatio('11000000/346043') || 0) - 31.787957) < 0.001);
  assert.equal(parseFrameRateRatio('0/0'), undefined);
  assert.equal(parseFrameRateRatio(undefined), undefined);
});

test('resolveAccurateSourceFps prefers true avg_frame_rate on VFR clips instead of inflated 120fps r_frame_rate', () => {
  // Real VFR mobile YouCut sample: r_frame_rate=120/1, avg_frame_rate=11000000/346043, 22 frames over 0.697s
  const vfrFps = resolveAccurateSourceFps({
    avgFrameRate: '11000000/346043',
    rFrameRate: '120/1',
    nbFrames: 22,
    durationSec: 0.697,
  });
  assert.equal(vfrFps, 31.788);

  // Fallback to nbFrames / durationSec when avg_frame_rate is 0/0
  const countFps = resolveAccurateSourceFps({
    avgFrameRate: '0/0',
    rFrameRate: '120/1',
    nbFrames: 674,
    durationSec: 22.467,
  });
  assert.equal(countFps, 30);

  // Clean CBR clip
  const cbrFps = resolveAccurateSourceFps({
    avgFrameRate: '60/1',
    rFrameRate: '60/1',
    nbFrames: 572,
    durationSec: 9.534,
  });
  assert.equal(cbrFps, 60);
});
