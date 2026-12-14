import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FFHQ_256_TEMPLATE,
  GPEN_PATCH_SIZE,
  applyLumaMatchedFeatherBlend,
  applyNomosDetailSynthesisToFrame,
  blendNomosSceneWithLumaMatch,
  buildFeatheredEllipticalMask,
  computeIoU,
  computeNms,
  computeNomosWorkDimensions,
  decodeRetinaFaceOutputs,
  enhanceUniformSceneMicroTuftsInPlace,
  estimateSimilarityMatrix5pt,
  invertAffine2x3,
  resizeRgbAreaBicubic,
  resizeRgbBicubic,
  resizeRgbBilinear,
  shouldRefreshMovingFaces,
  stabilizeTrackedFacesForMotion,
  enhanceDistantSubjectsInPlace,
  cropRgbRegion,
  offsetDetectedFaces,
  buildDistantSearchTiles,
  deblurMotionContoursInPlace,
} from './neuralFaceRestorer';

test('estimateSimilarityMatrix5pt and invertAffine2x3 round-trip 5 facial landmarks cleanly', () => {
  // Simulate rotated, scaled, translated face in a 1080x1080 frame
  const angle = 0.22;
  const scale = 1.45;
  const tx = 310;
  const ty = 180;
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;

  const detectedLandmarks = FFHQ_256_TEMPLATE.map(([x, y]) => [
    cos * x - sin * y + tx,
    sin * x + cos * y + ty,
  ]) as Array<[number, number]>;

  const M = estimateSimilarityMatrix5pt(detectedLandmarks, FFHQ_256_TEMPLATE);
  const invM = invertAffine2x3(M);

  for (let i = 0; i < 5; i++) {
    const [sx, sy] = detectedLandmarks[i];
    const ux = M[0] * sx + M[1] * sy + M[2];
    const uy = M[3] * sx + M[4] * sy + M[5];
    assert.ok(Math.abs(ux - FFHQ_256_TEMPLATE[i][0]) < 0.05);
    assert.ok(Math.abs(uy - FFHQ_256_TEMPLATE[i][1]) < 0.05);

    const rx = invM[0] * ux + invM[1] * uy + invM[2];
    const ry = invM[3] * ux + invM[4] * uy + invM[5];
    assert.ok(Math.abs(rx - sx) < 0.05);
    assert.ok(Math.abs(ry - sy) < 0.05);
  }
});

test('decodeRetinaFaceOutputs and computeNms filter duplicates and decode stride boxes', () => {
  const detSize = 480;
  const detScale = 0.5; // frame is 960px wide
  const outputs: Record<string, { data: Float32Array }> = {
    '0': { data: new Float32Array(3600 * 2) },
    '1': { data: new Float32Array(900 * 2) },
    '2': { data: new Float32Array(225 * 2) },
    '3': { data: new Float32Array(3600 * 2 * 4) },
    '4': { data: new Float32Array(900 * 2 * 4) },
    '5': { data: new Float32Array(225 * 2 * 4) },
    '6': { data: new Float32Array(3600 * 2 * 10) },
    '7': { data: new Float32Array(900 * 2 * 10) },
    '8': { data: new Float32Array(225 * 2 * 10) },
  };

  // Place two overlapping faces on stride 16 (grid 30x30) at cell (10, 10)
  const stride = 16;
  const cellIdx = 10 * 30 + 10;
  for (const anchorOffset of [0, 1]) {
    const i = cellIdx * 2 + anchorOffset;
    outputs['1'].data[i] = anchorOffset === 0 ? 0.88 : 0.72;
    outputs['4'].data[i * 4 + 0] = 2.0;
    outputs['4'].data[i * 4 + 1] = 2.5;
    outputs['4'].data[i * 4 + 2] = 2.0;
    outputs['4'].data[i * 4 + 3] = 2.5;
    outputs['7'].data[i * 10 + 0] = -0.8;
    outputs['7'].data[i * 10 + 1] = -0.8;
    outputs['7'].data[i * 10 + 2] = 0.8;
    outputs['7'].data[i * 10 + 3] = -0.8;
    outputs['7'].data[i * 10 + 4] = 0.0;
    outputs['7'].data[i * 10 + 5] = 0.0;
    outputs['7'].data[i * 10 + 6] = -0.6;
    outputs['7'].data[i * 10 + 7] = 1.0;
    outputs['7'].data[i * 10 + 8] = 0.6;
    outputs['7'].data[i * 10 + 9] = 1.0;
  }

  const decoded = decodeRetinaFaceOutputs(outputs, detSize, detScale, 0.45);
  assert.equal(decoded.length, 1);
  assert.ok(Math.abs(decoded[0].score - 0.88) < 1e-4);
  const cx = (10 * stride) / detScale;
  const cy = (10 * stride) / detScale;
  assert.ok(decoded[0].box[0] < cx && decoded[0].box[2] > cx);
  assert.ok(decoded[0].box[1] < cy && decoded[0].box[3] > cy);

  assert.equal(computeIoU([0, 0, 100, 100], [0, 0, 100, 100]), 1);
  assert.equal(computeNms([], 0.4, 4).length, 0);
});

test('applyLumaMatchedFeatherBlend preserves frame brightness and creates zero dark borders', () => {
  const mask = buildFeatheredEllipticalMask(GPEN_PATCH_SIZE);
  assert.equal(mask[0], 0, 'Corner border of feather mask must be 0');
  assert.equal(mask[(GPEN_PATCH_SIZE / 2) * GPEN_PATCH_SIZE + GPEN_PATCH_SIZE / 2], 1, 'Center of mask must be 1');

  const W = 400;
  const H = 400;
  const dstRgb = new Uint8Array(W * H * 3);
  dstRgb.fill(110); // Dark-midtone neutral scene brightness

  // Simulate a darker patch (value 90) being pasted back into a brighter 110 region
  const patchRgb = new Uint8Array(GPEN_PATCH_SIZE * GPEN_PATCH_SIZE * 3);
  patchRgb.fill(90);

  // Identity translation mapping frame center [72..328] -> [0..256]
  const forwardM: [number, number, number, number, number, number] = [1, 0, -72, 0, 1, -72];
  applyLumaMatchedFeatherBlend({
    dstRgb,
    frameW: W,
    frameH: H,
    restoredPatchRgb: patchRgb,
    forwardAffine: forwardM,
    strength01: 0.85,
  });

  // Outer pixel untouched
  assert.equal(dstRgb[0], 110);
  // Center pixel should remain close to 110 (luma-matched), NOT drop down to 90!
  const centerIdx = (200 * W + 200) * 3;
  assert.ok(
    dstRgb[centerIdx] >= 104,
    `Luma-matched blend prevented darkening: got ${dstRgb[centerIdx]} vs scene 110`,
  );
});

test('computeNomosWorkDimensions & blendNomosSceneWithLumaMatch enhance grass/edges without darkening or over-waving', () => {
  const shortClipDims = computeNomosWorkDimensions(480, 272, 45, 1920);
  assert.equal(shortClipDims.workW, 480);
  assert.equal(shortClipDims.workH, 272);
  assert.equal(shortClipDims.pipeW, 960);
  assert.equal(shortClipDims.pipeH, 544);

  const hdLongDims = computeNomosWorkDimensions(1280, 720, 240, 2560);
  assert.ok(hdLongDims.workW % 4 === 0 && hdLongDims.workH % 4 === 0);
  assert.ok(hdLongDims.workW * hdLongDims.workH <= 250_000);

  // Create blurry texture vs sharper Nomos output with darker offset (-8/255)
  const W = 64;
  const H = 64;
  const baseRgb = new Uint8Array(W * H * 3);
  const nomosRgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const baseVal = 120 + (i % 2 === 0 ? 5 : -5);
    const nomosVal = 112 + (i % 2 === 0 ? 18 : -18); // higher detail + darker mean
    baseRgb[i * 3] = baseVal;
    baseRgb[i * 3 + 1] = baseVal;
    baseRgb[i * 3 + 2] = baseVal;
    nomosRgb[i * 3] = nomosVal;
    nomosRgb[i * 3 + 1] = nomosVal;
    nomosRgb[i * 3 + 2] = nomosVal;
  }

  const blended = blendNomosSceneWithLumaMatch({
    baseRgb,
    nomosRgb,
    strength01: 0.8,
  });

  // Mean luminance must stay locked (~120), zero darkening
  let meanBlended = 0;
  for (let i = 0; i < W * H; i++) {
    meanBlended += blended[i * 3];
  }
  meanBlended /= W * H;
  assert.ok(Math.abs(meanBlended - 120) <= 1.5, `Expected ~120 mean brightness, got ${meanBlended}`);
  // Micro-contrast increased cleanly (even vs odd difference > base 10)
  assert.ok(blended[0] - blended[3] > 10);

  // Test downscaled detail synthesis path
  const baseSmall = resizeRgbBilinear(baseRgb, W, H, 32, 32);
  const synth = applyNomosDetailSynthesisToFrame({
    baseRgb,
    baseW: W,
    baseH: H,
    workRgb: baseSmall,
    workW: 32,
    workH: 32,
    nomos2xRgb: nomosRgb,
    strength01: 0.8,
  });
  assert.equal(synth.length, W * H * 3);

  // Dark stadium scene test: asymmetric negative residual must NOT darken below base brightness
  const darkBase = new Uint8Array(W * H * 3);
  const darkNomos = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const b = i % 5 === 0 ? 180 : 12;
    const n = i % 5 === 0 ? 110 : 6; // dark spikes + darker highlights
    darkBase[i * 3] = b;
    darkBase[i * 3 + 1] = b;
    darkBase[i * 3 + 2] = b;
    darkNomos[i * 3] = n;
    darkNomos[i * 3 + 1] = n;
    darkNomos[i * 3 + 2] = n;
  }
  const darkOut = blendNomosSceneWithLumaMatch({
    baseRgb: darkBase,
    nomosRgb: darkNomos,
    strength01: 0.85,
  });
  let sumBase = 0;
  let sumDarkOut = 0;
  for (let i = 0; i < W * H; i++) {
    sumBase += darkBase[i * 3];
    sumDarkOut += darkOut[i * 3];
  }
  const meanDarkBase = sumBase / (W * H);
  const meanDarkOut = sumDarkOut / (W * H);
  assert.ok(
    Math.abs(meanDarkOut - meanDarkBase) <= 0.6,
    `Dark scene luma must stay locked (${meanDarkBase.toFixed(2)}), got ${meanDarkOut.toFixed(2)}`,
  );

  // Chroma-lock color shift prevention test: green pitch grass vs pink-cast Nomos output
  const pitchBase = new Uint8Array(W * H * 3);
  const castNomos = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const tex = i % 2 === 0 ? 6 : -6;
    pitchBase[i * 3] = 38 + tex;
    pitchBase[i * 3 + 1] = 128 + tex;
    pitchBase[i * 3 + 2] = 44 + tex;

    // Simulate severe warm/magenta tint + darker green from neural net + sharper texture
    const sharpTex = i % 2 === 0 ? 18 : -18;
    castNomos[i * 3] = Math.min(255, Math.max(0, 62 + sharpTex));
    castNomos[i * 3 + 1] = Math.min(255, Math.max(0, 114 + sharpTex));
    castNomos[i * 3 + 2] = Math.min(255, Math.max(0, 28 + sharpTex));
  }
  const pitchOut = blendNomosSceneWithLumaMatch({
    baseRgb: pitchBase,
    nomosRgb: castNomos,
    strength01: 0.9,
  });
  let sumR = 0, sumG = 0, sumB = 0;
  for (let i = 0; i < W * H; i++) {
    sumR += pitchOut[i * 3];
    sumG += pitchOut[i * 3 + 1];
    sumB += pitchOut[i * 3 + 2];
  }
  const nPx = W * H;
  assert.ok(Math.abs(sumR / nPx - 38) <= 1.5, `Green pitch Red stayed locked (~38), got ${sumR / nPx}`);
  assert.ok(Math.abs(sumG / nPx - 128) <= 1.5, `Green pitch Green stayed locked (~128), got ${sumG / nPx}`);
  assert.ok(Math.abs(sumB / nPx - 44) <= 1.5, `Green pitch Blue stayed locked (~44), got ${sumB / nPx}`);
  // Grass blade micro-contrast improved cleanly in green channel
  assert.ok(pitchOut[1] - pitchOut[4] > 12, 'Grass blade luminance sharpness preserved cleanly');

  // Face skin-tone lock test: warm skin base vs strong pink-shifted GPEN patch
  const fw = 400;
  const fh = 400;
  const skinScene = new Uint8Array(fw * fh * 3);
  const pinkPatch = new Uint8Array(GPEN_PATCH_SIZE * GPEN_PATCH_SIZE * 3);
  for (let i = 0; i < fw * fh; i++) {
    skinScene[i * 3] = 176;
    skinScene[i * 3 + 1] = 132;
    skinScene[i * 3 + 2] = 98;
  }
  for (let i = 0; i < GPEN_PATCH_SIZE * GPEN_PATCH_SIZE; i++) {
    pinkPatch[i * 3] = 205;
    pinkPatch[i * 3 + 1] = 115;
    pinkPatch[i * 3 + 2] = 135;
  }
  const faceAffine: [number, number, number, number, number, number] = [1, 0, -72, 0, 1, -72];
  applyLumaMatchedFeatherBlend({
    dstRgb: skinScene,
    frameW: fw,
    frameH: fh,
    restoredPatchRgb: pinkPatch,
    forwardAffine: faceAffine,
    strength01: 0.9,
  });
  const cIdx = (200 * fw + 200) * 3;
  assert.ok(Math.abs(skinScene[cIdx] - 176) <= 4, `Face skin R stayed natural, got ${skinScene[cIdx]}`);
  assert.ok(Math.abs(skinScene[cIdx + 1] - 132) <= 4, `Face skin G stayed natural, got ${skinScene[cIdx + 1]}`);
  assert.ok(Math.abs(skinScene[cIdx + 2] - 98) <= 4, `Face skin B stayed natural, got ${skinScene[cIdx + 2]}`);
});

test('enhanceUniformSceneMicroTuftsInPlace and resizeRgbBicubic sharpen grass/edges uniformly without color shift', () => {
  const W = 48;
  const H = 48;
  const src = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 3;
      const tuft = Math.sin(x * 0.9) * Math.cos(y * 0.9) * 14;
      src[idx] = Math.round(42 + tuft * 0.4);
      src[idx + 1] = Math.round(124 + tuft);
      src[idx + 2] = Math.round(38 + tuft * 0.3);
    }
  }

  const origCopy = new Uint8Array(src);
  enhanceUniformSceneMicroTuftsInPlace(src, W, H, 0.85);

  let origY = 0;
  let newY = 0;
  let origContrast = 0;
  let newContrast = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 3;
      const right = (y * W + x + 1) * 3;
      origY += 0.299 * origCopy[i] + 0.587 * origCopy[i + 1] + 0.114 * origCopy[i + 2];
      newY += 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
      origContrast += Math.abs(origCopy[i + 1] - origCopy[right + 1]);
      newContrast += Math.abs(src[i + 1] - src[right + 1]);
    }
  }

  assert.ok(Math.abs(newY - origY) / ((W - 2) * (H - 2)) <= 1.0);
  assert.ok(newContrast > origContrast * 1.12);

  const up = resizeRgbBicubic(src, W, H, W * 2, H * 2);
  assert.equal(up.length, W * 2 * H * 2 * 3);
});

test('HD 720x480 enhanceUniformSceneMicroTuftsInPlace separates rounded grass tufts without luma/color shift', () => {
  const W = 720;
  const H = 480;
  const src = new Uint8Array(W * H * 3);

  // Synthetic slightly-soft football turf pattern (~3-5px rounded grass patches)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 3;
      const dx = (x % 6) - 2.5;
      const dy = (y % 6) - 2.5;
      const r2 = dx * dx + dy * dy;
      const roundedTuft = Math.exp(-r2 / 3.2) * 18 - 6;
      src[idx] = Math.max(0, Math.min(255, Math.round(44 + roundedTuft * 0.45)));
      src[idx + 1] = Math.max(0, Math.min(255, Math.round(132 + roundedTuft)));
      src[idx + 2] = Math.max(0, Math.min(255, Math.round(39 + roundedTuft * 0.35)));
    }
  }

  const origCopy = new Uint8Array(src);
  enhanceUniformSceneMicroTuftsInPlace(src, W, H, 0.9);

  let sumOrigY = 0;
  let sumNewY = 0;
  let sumOrigG = 0;
  let sumNewG = 0;
  let origSep = 0;
  let newSep = 0;
  let samples = 0;

  for (let y = 6; y < H - 6; y++) {
    for (let x = 6; x < W - 6; x++) {
      const i = (y * W + x) * 3;
      const nbr = ((y + 2) * W + (x + 2)) * 3;
      sumOrigY += 0.299 * origCopy[i] + 0.587 * origCopy[i + 1] + 0.114 * origCopy[i + 2];
      sumNewY += 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
      sumOrigG += origCopy[i + 1];
      sumNewG += src[i + 1];
      origSep += Math.abs(origCopy[i + 1] - origCopy[nbr + 1]);
      newSep += Math.abs(src[i + 1] - src[nbr + 1]);
      samples++;
    }
  }

  const meanDeltaY = Math.abs(sumNewY - sumOrigY) / samples;
  const meanDeltaG = Math.abs(sumNewG - sumOrigG) / samples;
  assert.ok(meanDeltaY <= 1.0, `HD luma must remain locked (delta=${meanDeltaY.toFixed(3)})`);
  assert.ok(meanDeltaG <= 1.2, `HD green turf chroma must remain locked (delta=${meanDeltaG.toFixed(3)})`);
  assert.ok(
    newSep > origSep * 1.18,
    `Rounded turf tuft separation should increase cleanly at HD (${newSep.toFixed(1)} vs ${origSep.toFixed(1)})`,
  );
});

test('applyLumaMatchedFeatherBlend transfers crisp GPEN face detail cleanly without injecting artificial micro-waves', () => {
  const W = 400;
  const H = 400;
  const scene = new Uint8Array(W * H * 3);
  const restoredPatch = new Uint8Array(GPEN_PATCH_SIZE * GPEN_PATCH_SIZE * 3);

  // Soft blurry original face region with alternating 2px fuzz
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 3;
      const fuzz = (x + y) % 2 === 0 ? 4 : -4;
      scene[idx] = 175 + fuzz;
      scene[idx + 1] = 132 + fuzz;
      scene[idx + 2] = 98 + fuzz;
    }
  }

  // Smooth uniform skin inside GPEN output (no artificial sine ripple injected)
  for (let i = 0; i < GPEN_PATCH_SIZE * GPEN_PATCH_SIZE; i++) {
    restoredPatch[i * 3] = 175;
    restoredPatch[i * 3 + 1] = 132;
    restoredPatch[i * 3 + 2] = 98;
  }

  const forwardM: [number, number, number, number, number, number] = [1, 0, -72, 0, 1, -72];
  applyLumaMatchedFeatherBlend({
    dstRgb: scene,
    frameW: W,
    frameH: H,
    restoredPatchRgb: restoredPatch,
    forwardAffine: forwardM,
    strength01: 0.9,
    microDotsStrengthPct: 0,
  });

  // High-frequency fuzz should be cleanly resolved by GPEN without synthetic srcWave/patchWave oscillation amplification
  let centerRipple = 0;
  let count = 0;
  for (let y = 185; y <= 215; y++) {
    for (let x = 185; x <= 215; x++) {
      const i = (y * W + x) * 3;
      const r = (y * W + x + 1) * 3;
      centerRipple += Math.abs(scene[i] - scene[r]);
      count++;
    }
  }
  const meanRipple = centerRipple / count;
  assert.ok(
    meanRipple <= 2.5,
    `Expected wave-free smooth GPEN redraw when dots=0 (mean step <= 2.5 vs input 8.0), got ${meanRipple.toFixed(2)}`,
  );
});

test('applyLumaMatchedFeatherBlend applies crisp 1px face+hair micro-dots strictly inside mask and scales cleanly with multiplier', () => {
  const W = 400;
  const H = 400;
  const runDots = (dotsPct: number): Uint8Array => {
    const dst = new Uint8Array(W * H * 3);
    const patch = new Uint8Array(GPEN_PATCH_SIZE * GPEN_PATCH_SIZE * 3);
    for (let i = 0; i < W * H; i++) {
      dst[i * 3] = 160;
      dst[i * 3 + 1] = 122;
      dst[i * 3 + 2] = 94;
    }
    for (let i = 0; i < GPEN_PATCH_SIZE * GPEN_PATCH_SIZE; i++) {
      patch[i * 3] = 160;
      patch[i * 3 + 1] = 122;
      patch[i * 3 + 2] = 94;
    }
    const affine: [number, number, number, number, number, number] = [1, 0, -72, 0, 1, -72];
    applyLumaMatchedFeatherBlend({
      dstRgb: dst,
      frameW: W,
      frameH: H,
      restoredPatchRgb: patch,
      forwardAffine: affine,
      strength01: 0.9,
      microDotsStrengthPct: dotsPct,
    });
    return dst;
  };

  const dots0 = runDots(0);
  const dots150 = runDots(150);
  const dots600 = runDots(600);

  const measureCenterSpread = (buf: Uint8Array) => {
    let diff = 0;
    let rgSum = 0;
    let count = 0;
    for (let y = 140; y <= 240; y++) {
      for (let x = 150; x <= 250; x++) {
        const i = (y * W + x) * 3;
        const r = (y * W + x + 1) * 3;
        diff += Math.abs(buf[i] - buf[r]);
        rgSum += buf[i] - buf[i + 1];
        count++;
      }
    }
    return { meanDiff: diff / count, meanRgDiff: rgSum / count };
  };

  const s0 = measureCenterSpread(dots0);
  const s150 = measureCenterSpread(dots150);
  const s600 = measureCenterSpread(dots600);

  assert.ok(s150.meanDiff > s0.meanDiff + 0.3, `Expected 150% micro-dots to add crisp face+hair grain (${s150.meanDiff} vs ${s0.meanDiff})`);
  assert.ok(s600.meanDiff > s150.meanDiff * 2.5, `Expected 600% micro-dots to multiply cleanly (${s600.meanDiff} vs ${s150.meanDiff})`);
  assert.ok(Math.abs(s600.meanRgDiff - (160 - 122)) <= 1.2, `Micro-dots must keep zero chroma shift (got R-G=${s600.meanRgDiff})`);
  // Outside mask (top-left background) must stay 100% untouched even at 600%
  assert.equal(dots600[0], 160);
  assert.equal(dots600[1], 122);
  assert.equal(dots600[2], 94);

  // Flat dark studio backdrop near oval margin must NOT receive micro-dots even at 600%
  const darkScene = new Uint8Array(W * H * 3);
  const darkPatch = new Uint8Array(GPEN_PATCH_SIZE * GPEN_PATCH_SIZE * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      const inSkin = x > 210;
      darkScene[i] = inSkin ? 165 : 28;
      darkScene[i + 1] = inSkin ? 124 : 20;
      darkScene[i + 2] = inSkin ? 94 : 18;
    }
  }
  for (let y = 0; y < GPEN_PATCH_SIZE; y++) {
    for (let x = 0; x < GPEN_PATCH_SIZE; x++) {
      const i = (y * GPEN_PATCH_SIZE + x) * 3;
      const inSkin = x + 72 > 210;
      darkPatch[i] = inSkin ? 165 : 28;
      darkPatch[i + 1] = inSkin ? 124 : 20;
      darkPatch[i + 2] = inSkin ? 94 : 18;
    }
  }
  applyLumaMatchedFeatherBlend({
    dstRgb: darkScene,
    frameW: W,
    frameH: H,
    restoredPatchRgb: darkPatch,
    forwardAffine: [1, 0, -72, 0, 1, -72],
    strength01: 0.9,
    microDotsStrengthPct: 600,
  });
  let bgNoise = 0;
  for (let y = 170; y <= 210; y++) {
    for (let x = 115; x <= 145; x++) {
      const i = (y * W + x) * 3;
      bgNoise += Math.abs(darkScene[i] - 28);
    }
  }
  assert.ok(bgNoise === 0, `Flat dark backdrop left of face silhouette must have 0 dots (got ${bgNoise})`);
});

test('enhanceUniformSceneMicroTuftsInPlace sharpens grass tufts & jerseys identically per frame with zero sine-wave drift', () => {
  const W = 96;
  const H = 64;
  const makeFrame = () => {
    const buf = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 3;
        if (x < 48) {
          const tuft = Math.round(Math.sin(x * 0.8) * Math.cos(y * 0.8) * 6);
          buf[idx] = 36 + tuft;
          buf[idx + 1] = 128 + tuft;
          buf[idx + 2] = 40 + tuft;
        } else {
          const stripe = (x + y) % 4 < 2 ? 210 : 180;
          buf[idx] = stripe;
          buf[idx + 1] = 60;
          buf[idx + 2] = 60;
        }
      }
    }
    return buf;
  };

  const frame0 = makeFrame();
  const frame1 = makeFrame();
  enhanceUniformSceneMicroTuftsInPlace(frame0, W, H, 0.9, undefined, 0);
  enhanceUniformSceneMicroTuftsInPlace(frame1, W, H, 0.9, undefined, 1);

  let turfDelta = 0;
  let jerseyDelta = 0;
  for (let y = 6; y < H - 6; y++) {
    for (let x = 6; x < 42; x++) {
      const i = (y * W + x) * 3;
      turfDelta += Math.abs(frame0[i + 1] - frame1[i + 1]);
    }
    for (let x = 54; x < W - 6; x++) {
      const i = (y * W + x) * 3;
      jerseyDelta += Math.abs(frame0[i] - frame1[i]);
    }
  }

  assert.equal(turfDelta, 0, `Identical turf frames must render deterministically with 0 artificial wind waves (delta=${turfDelta})`);
  assert.equal(jerseyDelta, 0, `Non-grass jersey must stay rock-steady across frames (delta=${jerseyDelta})`);
});

test('shouldRefreshMovingFaces detects moving face regions cleanly while staying quiet on static frames', () => {
  const W = 120;
  const H = 120;
  const prev = new Uint8Array(W * H * 3);
  const currStatic = new Uint8Array(W * H * 3);
  const currMoved = new Uint8Array(W * H * 3);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      prev[i] = 100;
      prev[i + 1] = 80;
      prev[i + 2] = 60;
      currStatic[i] = 100;
      currStatic[i + 1] = 80;
      currStatic[i + 2] = 60;
      // Shift face content inside bbox [40..100, 40..100] in pipe (2x) space -> [20..50, 20..50] in dec space
      const inMovedFace = x >= 22 && x <= 48 && y >= 22 && y <= 48;
      currMoved[i] = inMovedFace ? 165 : 100;
      currMoved[i + 1] = inMovedFace ? 130 : 80;
      currMoved[i + 2] = inMovedFace ? 105 : 60;
    }
  }

  const faces = [
    {
      score: 0.95,
      box: [40, 40, 100, 100] as [number, number, number, number],
      landmarks: [
        [58, 56],
        [82, 56],
        [70, 70],
        [60, 84],
        [80, 84],
      ] as [
        [number, number],
        [number, number],
        [number, number],
        [number, number],
        [number, number],
      ],
    },
  ];

  assert.equal(shouldRefreshMovingFaces(prev, currStatic, W, H, faces, 0.5, 0.5), false);
  assert.equal(shouldRefreshMovingFaces(prev, currMoved, W, H, faces, 0.5, 0.5), true);
  assert.equal(shouldRefreshMovingFaces(prev, currMoved, W, H, [], 0.5, 0.5), false);
});

test('enhanceDistantSubjectsInPlace sharpens distant figures/edges without color drift, halos, or frame variation', () => {
  const W = 80;
  const H = 60;
  const makeDistantScene = () => {
    const buf = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        // Soft distant tiny player silhouette (10px tall, 5px wide) on muted stadium backdrop
        const inFigure = x >= 38 && x <= 42 && y >= 22 && y <= 32;
        const inJerseyStripe = x === 40 && y >= 25 && y <= 30;
        buf[i] = inJerseyStripe ? 210 : inFigure ? 150 : 75;
        buf[i + 1] = inJerseyStripe ? 120 : inFigure ? 110 : 88;
        buf[i + 2] = inJerseyStripe ? 90 : inFigure ? 95 : 102;
      }
    }
    return buf;
  };

  const raw = makeDistantScene();
  const enhanced0 = makeDistantScene();
  const enhanced1 = makeDistantScene();
  enhanceDistantSubjectsInPlace(enhanced0, W, H, 0.85);
  enhanceDistantSubjectsInPlace(enhanced1, W, H, 0.85);

  // Measure fine silhouette edge contrast around distant figure
  const edgeContrast = (buf: Uint8Array) => {
    let sum = 0;
    for (let y = 21; y <= 33; y++) {
      for (let x = 36; x <= 44; x++) {
        const i = (y * W + x) * 3;
        const n = (y * W + x + 1) * 3;
        const y1 = 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
        const y2 = 0.299 * buf[n] + 0.587 * buf[n + 1] + 0.114 * buf[n + 2];
        sum += Math.abs(y1 - y2);
      }
    }
    return sum;
  };

  assert.ok(
    edgeContrast(enhanced0) > edgeContrast(raw),
    `Expected distant figure edge contrast to increase (${edgeContrast(enhanced0)} vs ${edgeContrast(raw)})`,
  );
  assert.deepEqual(enhanced0, enhanced1, 'Distant subject pass must be 100% deterministic per frame');

  // Verify hue/color ratio inside distant figure does not oversaturate
  const idx = (27 * W + 40) * 3;
  const origSpread = raw[idx] - raw[idx + 2];
  const enhSpread = enhanced0[idx] - enhanced0[idx + 2];
  assert.ok(Math.abs(enhSpread - origSpread) <= 2, `Expected 0 color saturation shift (${enhSpread} vs ${origSpread})`);
});

test('buildDistantSearchTiles, cropRgbRegion, offsetDetectedFaces, and computeNms merge zoomed distant face hits cleanly', () => {
  const tiles = buildDistantSearchTiles(1280, 720);
  assert.ok(tiles.length >= 2);
  assert.equal(tiles[0].rx, 0);
  assert.ok(tiles[1].rx > 0 && tiles[1].rx + tiles[1].rw <= 1280);

  const src = new Uint8Array(20 * 10 * 3);
  src[(4 * 20 + 7) * 3] = 199;
  const cropped = cropRgbRegion(src, 20, 10, 5, 2, 6, 4);
  assert.equal(cropped[(2 * 6 + 2) * 3], 199);

  const fTile = offsetDetectedFaces(
    [
      {
        score: 0.88,
        box: [10, 20, 30, 40],
        landmarks: [
          [14, 26],
          [26, 26],
          [20, 31],
          [16, 36],
          [24, 36],
        ],
      },
    ],
    400,
    0,
  );
  const fFull = {
    score: 0.72,
    box: [410, 20, 430, 40] as [number, number, number, number],
    landmarks: fTile[0].landmarks,
  };
  const merged = computeNms([fFull, ...fTile], 0.36, 8);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].score, 0.88);
  assert.deepEqual(merged[0].box, [410, 20, 430, 40]);
});

test('enhanceUniformSceneMicroTuftsInPlace and blendNomosSceneWithLumaMatch scale progressively 1x -> 3x -> 5x without chroma or temporal drift', () => {
  const W = 64;
  const H = 64;
  const makePattern = () => {
    const buf = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        const tuft = Math.round(Math.sin(x * 0.85) * Math.cos(y * 0.85) * 9);
        buf[i] = 44 + tuft;
        buf[i + 1] = 130 + tuft;
        buf[i + 2] = 40 + tuft;
      }
    }
    return buf;
  };

  const measureContrastAndSpread = (buf: Uint8Array) => {
    let contrast = 0;
    let sumGminusR = 0;
    let n = 0;
    for (let y = 4; y < H - 4; y++) {
      for (let x = 4; x < W - 4; x++) {
        const i = (y * W + x) * 3;
        const r = (y * W + x + 1) * 3;
        contrast += Math.abs(buf[i + 1] - buf[r + 1]);
        sumGminusR += buf[i + 1] - buf[i];
        n++;
      }
    }
    return { meanContrast: contrast / n, meanGminusR: sumGminusR / n };
  };

  const f1 = makePattern();
  const f3 = makePattern();
  const f5a = makePattern();
  const f5b = makePattern();
  enhanceUniformSceneMicroTuftsInPlace(f1, W, H, 0.85, undefined, 0, 1);
  enhanceUniformSceneMicroTuftsInPlace(f3, W, H, 0.85, undefined, 0, 3);
  enhanceUniformSceneMicroTuftsInPlace(f5a, W, H, 0.85, undefined, 0, 5);
  enhanceUniformSceneMicroTuftsInPlace(f5b, W, H, 0.85, undefined, 42, 5);

  const m1 = measureContrastAndSpread(f1);
  const m3 = measureContrastAndSpread(f3);
  const m5 = measureContrastAndSpread(f5a);
  assert.ok(m3.meanContrast > m1.meanContrast * 1.15, `3x contrast (${m3.meanContrast.toFixed(2)}) must exceed 1x (${m1.meanContrast.toFixed(2)})`);
  assert.ok(m5.meanContrast > m3.meanContrast * 1.05, `5x contrast (${m5.meanContrast.toFixed(2)}) must exceed 3x (${m3.meanContrast.toFixed(2)})`);
  assert.ok(Math.abs(m5.meanGminusR - (130 - 44)) <= 1.2, `5x must keep zero chroma shift (got G-R=${m5.meanGminusR.toFixed(2)})`);
  assert.deepEqual(f5a, f5b, '5x enhancement must remain deterministic with zero inter-frame wave drift');

  const normalDims = computeNomosWorkDimensions(1280, 720, 60, 2560, false);
  const highResDims = computeNomosWorkDimensions(1280, 720, 60, 2560, true);
  assert.ok(
    highResDims.workW * highResDims.workH > normalDims.workW * normalDims.workH,
    `High-detail mode (${highResDims.workW}x${highResDims.workH}) must exceed standard mode (${normalDims.workW}x${normalDims.workH})`,
  );
  const shortHighRes = computeNomosWorkDimensions(1280, 720, 24, 2560, true);
  assert.ok(shortHighRes.workW * shortHighRes.workH > 250_000, 'Short clip high-detail mode unlocks >250k Nomos working pixels');
});

test('applyLumaMatchedFeatherBlend sharpens eyelashes/eye oval strictly inside eye region without chroma shift', () => {
  const W = 400;
  const H = 400;
  const buildEyeScene = () => {
    const dst = new Uint8Array(W * H * 3);
    const patch = new Uint8Array(GPEN_PATCH_SIZE * GPEN_PATCH_SIZE * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const px = x - 72;
        const py = y - 72;
        // Soft eyelash horizontal line near left eye canonical center (96.5, 113) -> frame (168, 185)
        const lashDist = Math.abs(py - 109);
        const inLashX = px >= 84 && px <= 108;
        const lashFade = inLashX ? Math.exp(-(lashDist * lashDist) / 2.2) : 0;
        const r = Math.round(176 - lashFade * 48);
        const g = Math.round(134 - lashFade * 42);
        const b = Math.round(102 - lashFade * 36);
        const i = (y * W + x) * 3;
        dst[i] = r;
        dst[i + 1] = g;
        dst[i + 2] = b;
        if (px >= 0 && px < GPEN_PATCH_SIZE && py >= 0 && py < GPEN_PATCH_SIZE) {
          const pi = (py * GPEN_PATCH_SIZE + px) * 3;
          patch[pi] = r;
          patch[pi + 1] = g;
          patch[pi + 2] = b;
        }
      }
    }
    return { dst, patch };
  };

  const base = buildEyeScene();
  const s1 = buildEyeScene();
  const s5 = buildEyeScene();
  const affine: [number, number, number, number, number, number] = [1, 0, -72, 0, 1, -72];
  applyLumaMatchedFeatherBlend({
    dstRgb: s1.dst,
    frameW: W,
    frameH: H,
    restoredPatchRgb: s1.patch,
    forwardAffine: affine,
    strength01: 0.9,
    microDotsStrengthPct: 0,
    multiplier: 1,
  });
  applyLumaMatchedFeatherBlend({
    dstRgb: s5.dst,
    frameW: W,
    frameH: H,
    restoredPatchRgb: s5.patch,
    forwardAffine: affine,
    strength01: 0.9,
    microDotsStrengthPct: 0,
    multiplier: 5,
  });

  const measureEyeVerticalContrast = (buf: Uint8Array) => {
    let diff = 0;
    for (let y = 176; y <= 188; y++) {
      for (let x = 158; x <= 178; x++) {
        const i = (y * W + x) * 3;
        const d = ((y + 1) * W + x) * 3;
        diff += Math.abs(buf[i] - buf[d]);
      }
    }
    return diff;
  };

  const cBase = measureEyeVerticalContrast(base.dst);
  const c1 = measureEyeVerticalContrast(s1.dst);
  const c5 = measureEyeVerticalContrast(s5.dst);
  assert.ok(c1 > cBase, `Eye/lash vertical contrast should increase at 1x (${c1} vs ${cBase})`);
  assert.ok(c5 > c1 * 1.15, `Eye/lash crispness should scale up at 5x (${c5} vs ${c1})`);
  // Outer corner pixel untouched
  assert.equal(s5.dst[0], base.dst[0]);
});

test('enhanceDistantSubjectsInPlace sharpens fine 1-2px text strokes over grass background without oversaturation', () => {
  const W = 96;
  const H = 64;
  const makeTextOverGrass = () => {
    const buf = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        // Thin vertical & horizontal text glyph strokes ("T" / "H") over green background
        const inVertical = (x === 40 || x === 48) && y >= 24 && y <= 38;
        const inCross = y === 30 && x >= 40 && x <= 48;
        const softHalo = (Math.abs(x - 40) === 1 || Math.abs(x - 48) === 1) && y >= 24 && y <= 38;
        if (inVertical || inCross) {
          buf[i] = 205;
          buf[i + 1] = 212;
          buf[i + 2] = 205;
        } else if (softHalo) {
          buf[i] = 115;
          buf[i + 1] = 156;
          buf[i + 2] = 112;
        } else {
          buf[i] = 36;
          buf[i + 1] = 122;
          buf[i + 2] = 42;
        }
      }
    }
    return buf;
  };

  const raw = makeTextOverGrass();
  const enh = makeTextOverGrass();
  enhanceDistantSubjectsInPlace(enh, W, H, 0.85, undefined, 5);

  const measureTextEdge = (buf: Uint8Array) => {
    let s = 0;
    for (let y = 24; y <= 38; y++) {
      for (let x = 38; x <= 50; x++) {
        const i = (y * W + x) * 3;
        const r = (y * W + x + 1) * 3;
        s += Math.abs(buf[i + 1] - buf[r + 1]);
      }
    }
    return s;
  };
  assert.ok(measureTextEdge(enh) > measureTextEdge(raw), 'Fine text strokes over green background must sharpen cleanly');
  // Pure uniform green grass pixel away from text remains untouched and hue-accurate
  assert.equal(enh[0], raw[0]);
  assert.equal(enh[1], raw[1]);
  assert.equal(enh[2], raw[2]);
});

test('resizeRgbAreaBicubic downscales high-frequency patterns smoothly without Moire aliasing', () => {
  const srcW = 64;
  const srcH = 64;
  const src = new Uint8Array(srcW * srcH * 3);
  // Alternating 1px high-frequency grid (worst case for nearest/bilinear downsampling Moire)
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      const i = (y * srcW + x) * 3;
      const v = (x + y) % 2 === 0 ? 220 : 40;
      src[i] = v;
      src[i + 1] = v;
      src[i + 2] = v;
    }
  }
  const down = resizeRgbAreaBicubic(src, srcW, srcH, 32, 32);
  assert.equal(down.length, 32 * 32 * 3);
  let mean = 0;
  let maxDeviation = 0;
  for (let i = 0; i < 32 * 32; i++) {
    const val = down[i * 3];
    mean += val;
    maxDeviation = Math.max(maxDeviation, Math.abs(val - 130));
  }
  mean /= 32 * 32;
  assert.ok(Math.abs(mean - 130) < 3, `Expected area mean ~130, got ${mean.toFixed(2)}`);
  assert.ok(maxDeviation < 25, `Area downscaler must suppress 1px checkerboard Moire (maxDev=${maxDeviation})`);
});

test('stabilizeTrackedFacesForMotion prevents 1-frame distant-face popping, damps sub-pixel jitter, and resets on scene cut', () => {
  const baseFace = {
    score: 0.78,
    box: [100, 100, 140, 140] as [number, number, number, number],
    landmarks: [
      [112, 114],
      [128, 114],
      [120, 122],
      [114, 130],
      [126, 130],
    ] as [
      [number, number],
      [number, number],
      [number, number],
      [number, number],
      [number, number],
    ],
  };

  // 1. Sub-pixel jitter (< 1.35px) damps smoothly instead of snapping
  const jitterFace = {
    ...baseFace,
    landmarks: baseFace.landmarks.map(([x, y]) => [x + 0.6, y + 0.4]) as typeof baseFace.landmarks,
  };
  const rJitter = stabilizeTrackedFacesForMotion([baseFace], [jitterFace], new Map([[0, 0]]), false);
  assert.equal(rJitter.faces.length, 1);
  assert.ok(
    rJitter.faces[0].landmarks[0][0] > 112.1 && rJitter.faces[0].landmarks[0][0] < 112.55,
    `Sub-pixel jitter should damp smoothly (got x=${rJitter.faces[0].landmarks[0][0]})`,
  );

  // 2. Real fast motion (>= 1.35px) snaps 100% instantaneously (zero trailing lag)
  const fastFace = {
    ...baseFace,
    box: [105, 100, 145, 140] as [number, number, number, number],
    landmarks: baseFace.landmarks.map(([x, y]) => [x + 5, y]) as typeof baseFace.landmarks,
  };
  const rFast = stabilizeTrackedFacesForMotion([baseFace], [fastFace], new Map([[0, 0]]), false);
  assert.equal(rFast.faces[0].landmarks[0][0], 117);

  // 3. Transient 1-frame miss carries confident distant face; second consecutive miss drops it
  const rMiss1 = stabilizeTrackedFacesForMotion([baseFace], [], new Map([[0, 0]]), false);
  assert.equal(rMiss1.faces.length, 1);
  assert.equal(rMiss1.nextMissingCounts.get(0), 1);

  const rMiss2 = stabilizeTrackedFacesForMotion(rMiss1.faces, [], rMiss1.nextMissingCounts, false);
  assert.equal(rMiss2.faces.length, 0);

  // 4. Scene cut resets tracking immediately
  const rCut = stabilizeTrackedFacesForMotion([baseFace], [], new Map([[0, 0]]), true);
  assert.equal(rCut.faces.length, 0);
});

test('enhanceUniformSceneMicroTuftsInPlace protects flat anime cel fills (even bright green) and damps 1px Nyquist shimmer', () => {
  const W = 48;
  const H = 48;
  // Flat green anime cel-shaded fill on left, 1px isolated checkerboard noise on right
  const buf = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      if (x < 24) {
        buf[i] = 42;
        buf[i + 1] = 178;
        buf[i + 2] = 64;
      } else {
        const checker = (x + y) % 2 === 0 ? 118 : 142;
        buf[i] = checker;
        buf[i + 1] = checker;
        buf[i + 2] = checker;
      }
    }
  }
  const orig = new Uint8Array(buf);
  enhanceUniformSceneMicroTuftsInPlace(buf, W, H, 0.9, undefined, 0, 5);

  // Flat green anime cel fill interior must remain 100% clean (0 synthetic dots)
  let flatDiff = 0;
  for (let y = 8; y < H - 8; y++) {
    for (let x = 4; x < 18; x++) {
      const i = (y * W + x) * 3;
      flatDiff += Math.abs(buf[i] - orig[i]) + Math.abs(buf[i + 1] - orig[i + 1]);
    }
  }
  assert.equal(flatDiff, 0, `Flat green anime cel fill must have 0 synthetic grain (got diff=${flatDiff})`);

  // 1px checkerboard shimmer must NOT explode at 5x
  let origStep = 0;
  let newStep = 0;
  let cnt = 0;
  for (let y = 10; y < H - 10; y++) {
    for (let x = 28; x < W - 8; x++) {
      const i = (y * W + x) * 3;
      const r = (y * W + x + 1) * 3;
      origStep += Math.abs(orig[i] - orig[r]);
      newStep += Math.abs(buf[i] - buf[r]);
      cnt++;
    }
  }
  assert.ok(
    newStep <= origStep * 1.18,
    `1px Nyquist checkerboard shimmer must stay damped even at 5x (${(newStep / cnt).toFixed(2)} vs ${(origStep / cnt).toFixed(2)})`,
  );
});

test('enhanceDistantSubjectsInPlace crisps diagonal/curved typography strokes with zero halo overshoot outside [min, max]', () => {
  const W = 64;
  const H = 64;
  const buf = new Uint8Array(W * H * 3);
  // Anti-aliased diagonal dark stroke "/" from (16, 48) to (48, 16) on bright paper (230)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.abs(x + y - 64) / Math.SQRT2;
      const alpha = Math.max(0, Math.min(1, 1.35 - d * 0.72));
      const v = Math.round(230 - alpha * 195);
      const i = (y * W + x) * 3;
      buf[i] = v;
      buf[i + 1] = v;
      buf[i + 2] = v;
    }
  }
  const orig = new Uint8Array(buf);
  enhanceDistantSubjectsInPlace(buf, W, H, 0.9, undefined, 5);

  let minOrig = 255;
  let maxOrig = 0;
  let minEnh = 255;
  let maxEnh = 0;
  let origGrad = 0;
  let enhGrad = 0;
  let origL2 = 0;
  let enhL2 = 0;
  for (let y = 18; y <= 46; y++) {
    for (let x = 18; x <= 46; x++) {
      const i = (y * W + x) * 3;
      const n = (y * W + x + 1) * 3;
      minOrig = Math.min(minOrig, orig[i]);
      maxOrig = Math.max(maxOrig, orig[i]);
      minEnh = Math.min(minEnh, buf[i]);
      maxEnh = Math.max(maxEnh, buf[i]);
      const dOrig = orig[i] - orig[n];
      const dEnh = buf[i] - buf[n];
      origGrad += Math.abs(dOrig);
      enhGrad += Math.abs(dEnh);
      origL2 += dOrig * dOrig;
      enhL2 += dEnh * dEnh;
    }
  }
  assert.ok(enhGrad >= origGrad, `Diagonal stroke L1 contrast preserved (${enhGrad} >= ${origGrad})`);
  assert.ok(enhL2 > origL2 * 1.05, `Diagonal stroke L2 transition steepness must increase (${enhL2} vs ${origL2})`);
  assert.ok(maxEnh <= maxOrig, `Zero bright halo overshoot on diagonal typography (${maxEnh} <= ${maxOrig})`);
  assert.ok(minEnh >= minOrig, `Zero dark halo overshoot on diagonal typography (${minEnh} >= ${minOrig})`);
});

test('deblurMotionContoursInPlace sharpens motion-blurred colored edges with zero overshoot halos or chroma shift', () => {
  const W = 64;
  const H = 64;
  const buf = new Uint8Array(W * H * 3);
  // Warm bright moving contour blurred horizontally over 4px against cool dark slate backdrop
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = Math.max(0, Math.min(1, (x - 28) / 4));
      const r = Math.round(45 + t * 170);
      const g = Math.round(75 + t * 100);
      const b = Math.round(105 + t * 10);
      const i = (y * W + x) * 3;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
    }
  }
  const orig = new Uint8Array(buf);
  deblurMotionContoursInPlace(buf, W, H, 0.85, undefined, 3);

  let origSlopeSq = 0;
  let newSlopeSq = 0;
  let minYOrig = 255;
  let maxYOrig = 0;
  let minYNew = 255;
  let maxYNew = 0;
  let maxChromaDrift = 0;
  const lumaAt = (arr: Uint8Array, idx: number) =>
    0.299 * arr[idx] + 0.587 * arr[idx + 1] + 0.114 * arr[idx + 2];

  for (let y = 10; y < H - 10; y++) {
    for (let x = 22; x < 38; x++) {
      const i = (y * W + x) * 3;
      const n = (y * W + x + 1) * 3;
      const yO = lumaAt(orig, i);
      const yO2 = lumaAt(orig, n);
      const yN = lumaAt(buf, i);
      const yN2 = lumaAt(buf, n);
      origSlopeSq += (yO - yO2) * (yO - yO2);
      newSlopeSq += (yN - yN2) * (yN - yN2);
      minYOrig = Math.min(minYOrig, yO);
      maxYOrig = Math.max(maxYOrig, yO);
      minYNew = Math.min(minYNew, yN);
      maxYNew = Math.max(maxYNew, yN);
      // Verify neutral uniform chroma preservation on flat left/right sides
      if (x <= 24 || x >= 36) {
        const rgOrig = orig[i] - orig[i + 1];
        const rgNew = buf[i] - buf[i + 1];
        maxChromaDrift = Math.max(maxChromaDrift, Math.abs(rgOrig - rgNew));
      }
    }
  }

  assert.ok(newSlopeSq > origSlopeSq * 1.05, `Motion edge steepness must increase (${newSlopeSq.toFixed(1)} > ${origSlopeSq.toFixed(1)})`);
  assert.ok(maxYNew <= maxYOrig + 1.5, `Zero bright halo overshoot (${maxYNew.toFixed(1)} <= ${maxYOrig.toFixed(1)})`);
  assert.ok(minYNew >= minYOrig - 1.5, `Zero dark halo overshoot (${minYNew.toFixed(1)} >= ${minYOrig.toFixed(1)})`);
  assert.ok(maxChromaDrift <= 2, `Flat-zone R-G chroma stability preserved (max drift=${maxChromaDrift})`);
});

test('applyLumaMatchedFeatherBlend applies smooth wave modulation when faceWavePhase is threaded while staying deterministic when omitted', () => {
  const W = 96;
  const H = 96;
  const makeBase = () => {
    const arr = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        arr[i] = 188;
        arr[i + 1] = 142;
        arr[i + 2] = 114;
      }
    }
    return arr;
  };
  const patch = new Uint8Array(256 * 256 * 3);
  for (let i = 0; i < patch.length; i += 3) {
    patch[i] = 192;
    patch[i + 1] = 146;
    patch[i + 2] = 118;
  }
  const affine: [number, number, number, number, number, number] = [256 / W, 0, 0, 0, 256 / H, 0];

  const staticA = makeBase();
  const staticB = makeBase();
  applyLumaMatchedFeatherBlend({
    dstRgb: staticA,
    frameW: W,
    frameH: H,
    restoredPatchRgb: patch,
    forwardAffine: affine,
    strength01: 0.9,
    microDotsStrengthPct: 160,
  });
  applyLumaMatchedFeatherBlend({
    dstRgb: staticB,
    frameW: W,
    frameH: H,
    restoredPatchRgb: patch,
    forwardAffine: affine,
    strength01: 0.9,
    microDotsStrengthPct: 160,
  });
  assert.deepEqual(staticA, staticB);

  const wave0 = makeBase();
  const wave1 = makeBase();
  applyLumaMatchedFeatherBlend({
    dstRgb: wave0,
    frameW: W,
    frameH: H,
    restoredPatchRgb: patch,
    forwardAffine: affine,
    strength01: 0.9,
    microDotsStrengthPct: 160,
    faceWavePhase: 0.0,
  });
  applyLumaMatchedFeatherBlend({
    dstRgb: wave1,
    frameW: W,
    frameH: H,
    restoredPatchRgb: patch,
    forwardAffine: affine,
    strength01: 0.9,
    microDotsStrengthPct: 160,
    faceWavePhase: 1.5,
  });

  let waveDiff = 0;
  for (let i = 0; i < wave0.length; i++) {
    waveDiff += Math.abs(wave0[i] - wave1[i]);
  }
  assert.ok(waveDiff > 20, `faceWavePhase produces gentle continuous micro-dot wave across frames (diff=${waveDiff})`);
});

test('enhanceUniformSceneMicroTuftsInPlace reconstructs separated rounded grass lobes on blurred turf and sways gently with turfWavePhase', () => {
  const W = 72;
  const H = 72;
  const makeBlurredGrass = () => {
    const arr = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        const gentleShade = Math.round(Math.sin(x * 0.18) * 3 + Math.cos(y * 0.14) * 2);
        arr[i] = 48 + gentleShade;
        arr[i + 1] = 128 + gentleShade;
        arr[i + 2] = 52 + gentleShade;
      }
    }
    return arr;
  };

  const g0 = makeBlurredGrass();
  const g1 = makeBlurredGrass();
  enhanceUniformSceneMicroTuftsInPlace(g0, W, H, 0.85, undefined, 0, 2, 0.0);
  enhanceUniformSceneMicroTuftsInPlace(g1, W, H, 0.85, undefined, 1, 2, 1.4);

  // Measure local spatial variance to confirm separated lobes were synthesized
  let lobeVariance = 0;
  let waveShift = 0;
  for (let y = 12; y < H - 12; y++) {
    for (let x = 12; x < W - 12; x++) {
      const i = (y * W + x) * 3;
      const n = (y * W + x + 1) * 3;
      lobeVariance += Math.abs(g0[i + 1] - g0[n + 1]);
      waveShift += Math.abs(g0[i + 1] - g1[i + 1]);
    }
  }
  assert.ok(lobeVariance > 500, `Blurred grass receives separated rounded lobe definition (var=${lobeVariance})`);
  assert.ok(waveShift > 40, `turfWavePhase sways blurred turf smoothly across live video frames (shift=${waveShift})`);
});





