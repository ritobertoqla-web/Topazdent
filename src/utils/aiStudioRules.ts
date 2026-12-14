import type {
  AiUpscaleTarget,
  HdrControlConfig,
  ManualColorControlConfig,
} from '../types/studio';
import { buildHdrToneCurveFilter, buildManualColorEqFilter } from './topazEngine';

function roundEven(n: number): number {
  const r = Math.max(2, Math.round(n));
  return r % 2 === 0 ? r : r + 1;
}

export function resolveTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  target: AiUpscaleTarget,
): { width: number; height: number } {
  const safeW = Math.max(320, Math.round(srcWidth || 1280));
  const safeH = Math.max(240, Math.round(srcHeight || 720));
  const isPortrait = safeH > safeW;
  const aspect = safeW / safeH;

  let desiredLongSide: number;
  if (target === '8k_uhd') {
    desiredLongSide = 7680;
  } else if (target === '4k_uhd') {
    desiredLongSide = 3840;
  } else if (target === '2k_qhd') {
    desiredLongSide = 2560;
  } else if (target === '60fps_smooth') {
    desiredLongSide = Math.max(1920, Math.max(safeW, safeH));
  } else {
    desiredLongSide = Math.max(1920, Math.max(safeW, safeH));
  }

  const maxCap = target === '8k_uhd' ? 7680 : 3840;
  desiredLongSide = Math.min(maxCap, desiredLongSide);

  if (isPortrait) {
    const outH = roundEven(desiredLongSide);
    const outW = roundEven(outH * aspect);
    return { width: outW, height: outH };
  }
  const outW = roundEven(desiredLongSide);
  const outH = roundEven(outW / aspect);
  return { width: outW, height: outH };
}

export function clampAiNoisePercent(value: unknown, fallback = 15): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function clampAiReduceNoisePercent(value: unknown, fallback = 28): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function clampFaceMicroDotsStrength(value: unknown, fallback = 150): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1000, Math.round(num)));
}

export function clampDistantSubjectsStrength(value: unknown, fallback = 75): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function clampFaceRecoveryMultiplier(value: unknown, fallback = 1): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(5, Math.round(num)));
}

export function buildUpscaleFilterGraph(params: {
  srcWidth: number;
  srcHeight: number;
  target: AiUpscaleTarget;
  denoiseStrength: number;
  sharpenStrength: number;
  addNoisePercent?: number;
  reduceNoisePercent?: number;
  faceRecoveryMultiplier?: number;
  distantSubjectsEnabled?: boolean;
  distantSubjectsStrength?: number;
  hdr?: Partial<HdrControlConfig>;
  manualColor?: Partial<ManualColorControlConfig>;
  rgbPipeColor?: { swsMatrix: string; swsRange: string };
}): {
  filterChain: string;
  outWidth: number;
  outHeight: number;
} {
  const { width: outWidth, height: outHeight } = resolveTargetDimensions(
    params.srcWidth,
    params.srcHeight,
    params.target,
  );

  const hasUserReduceNoise =
    typeof params.reduceNoisePercent === 'number' && Number.isFinite(params.reduceNoisePercent);
  const denoise = hasUserReduceNoise
    ? Math.max(0.4, Math.min(7.5, 0.4 + (clampAiReduceNoisePercent(params.reduceNoisePercent) / 100) * 7.1))
    : Math.max(0.5, Math.min(8, Number(params.denoiseStrength) || 2.8));
  const lumaSpatial = (denoise * 0.24).toFixed(2);
  const chromaSpatial = '0.00';
  // Strictly per-frame spatial cleanup (luma_tmp=0.00) so fast-moving objects NEVER leave ghost trails
  const lumaTmp = '0.00';
  const chromaTmp = '0.00';

  const mult = clampFaceRecoveryMultiplier(params.faceRecoveryMultiplier, 1);
  const distantBoost = params.distantSubjectsEnabled
    ? (clampDistantSubjectsStrength(params.distantSubjectsStrength, 75) / 100) * 0.07
    : 0;
  const multBoost = (mult - 1) * 0.025;
  const casStrength = Math.max(
    0.18,
    Math.min(0.84, (Number(params.sharpenStrength) || 0.52) + distantBoost + multBoost),
  );
  const microUnsharp = Math.max(0.14, Math.min(0.52, casStrength * 0.56)).toFixed(2);
  const macroUnsharp = Math.max(0.12, Math.min(0.36, casStrength * 0.38)).toFixed(2);
  const noisePct = clampAiNoisePercent(params.addNoisePercent, 0);

  const filters: string[] = [];
  if (params.rgbPipeColor) {
    // Convert raw full-range rgb24 -> exact source yuv420p matrix/range ONCE BEFORE spatial filters
    // so CAS (planes=1) & unsharp operate strictly on luminance (Y) with zero RGB/chroma color shift and zero temporal ghosting.
    const pipeCas = Math.min(0.76, casStrength * 0.78 + distantBoost * 0.75 + multBoost * 0.65).toFixed(2);
    const pipeMicro = Math.min(0.38, casStrength * 0.36 + distantBoost * 0.38 + multBoost * 0.32).toFixed(2);
    filters.push(
      `scale=in_color_matrix=${params.rgbPipeColor.swsMatrix}:out_color_matrix=${params.rgbPipeColor.swsMatrix}:in_range=full:out_range=${params.rgbPipeColor.swsRange}:flags=accurate_rnd+full_chroma_inp`,
      'format=yuv420p',
      `hqdn3d=luma_spatial=0.0:chroma_spatial=0.0:luma_tmp=${lumaTmp}:chroma_tmp=${chromaTmp}`,
      `scale=${outWidth}:${outHeight}:flags=lanczos+accurate_rnd+full_chroma_inp`,
      `cas=strength=${pipeCas}:planes=1`,
      `unsharp=3:3:${pipeMicro}:3:3:0.0`,
    );
  } else {
    filters.push(
      'format=yuv420p',
      `hqdn3d=luma_spatial=${lumaSpatial}:chroma_spatial=${chromaSpatial}:luma_tmp=${lumaTmp}:chroma_tmp=${chromaTmp}`,
      `scale=${outWidth}:${outHeight}:flags=lanczos+accurate_rnd+full_chroma_inp`,
      `cas=strength=${casStrength.toFixed(2)}:planes=1`,
      `unsharp=3:3:${microUnsharp}:3:3:0.0`,
      `unsharp=7:7:${macroUnsharp}:3:3:0.0`,
      'gradfun=strength=1.05:radius=8',
    );
  }

  if (noisePct > 0) {
    const c0s = Math.max(1, Math.min(18, Math.round((noisePct / 100) * 18)));
    filters.push(`noise=c0s=${c0s}:c0f=t+u:c1s=0:c2s=0`);
  }

  if (params.target === '60fps_smooth') {
    // Clean CFR frame-rate conversion without tblend frame averaging (prevents ghost trails)
    filters.push('fps=60:round=near');
  }

  const hdrCurve = buildHdrToneCurveFilter(params.hdr);
  if (hdrCurve) {
    filters.push(hdrCurve);
  }

  const manualColorEq = buildManualColorEqFilter(params.manualColor);
  if (manualColorEq) {
    filters.push(manualColorEq);
  }

  filters.push('setpts=PTS-STARTPTS', 'setsar=1', 'format=yuv420p');

  return {
    filterChain: filters.join(','),
    outWidth,
    outHeight,
  };
}

export function clampAiSharpenPercent(value: unknown, fallback = 55): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

/**
 * Generates dual-band sharpening kernels (3x3 micro-edge + 5x5 structure clarity, both summing to 1.0000)
 * plus symmetric dark-outline & bright-highlight S-curve transfer values for real-time preview.
 */
export function computeRealtimeSharpenKernel(sharpenPercent: number): {
  kernelMatrix: string;
  structureKernelMatrix: string;
  darkBrightTableValues: string;
  edgeWeight: number;
  centerWeight: number;
  ffmpegCasStrength: number;
} {
  const pct = clampAiSharpenPercent(sharpenPercent, 55);
  const ratio = pct / 100;
  const edgeWeight = Number((ratio * 0.52).toFixed(4));
  const centerWeight = Number((1 + 4 * edgeWeight).toFixed(4));
  const neg = edgeWeight === 0 ? '0' : (-edgeWeight).toFixed(4);
  const kernelMatrix = `0 ${neg} 0 ${neg} ${centerWeight.toFixed(4)} ${neg} 0 ${neg} 0`;

  const w5 = Number((ratio * 0.024).toFixed(4));
  const c5 = Number((1 + 8 * w5).toFixed(4));
  const nw5 = w5 === 0 ? '0' : (-w5).toFixed(4);
  const structureKernelMatrix = [
    `0 0 ${nw5} 0 0`,
    `0 ${nw5} 0 ${nw5} 0`,
    `${nw5} 0 ${c5.toFixed(4)} 0 ${nw5}`,
    `0 ${nw5} 0 ${nw5} 0`,
    `0 0 ${nw5} 0 0`,
  ].join(' ');

  const brightBoost = ratio * 0.015;
  const p1 = '0.167';
  const p2 = '0.333';
  const p4 = Math.min(0.72, 0.667 + brightBoost * 0.45).toFixed(3);
  const p5 = Math.min(0.92, 0.833 + brightBoost).toFixed(3);
  const darkBrightTableValues = `0 ${p1} ${p2} 0.5 ${p4} ${p5} 1`;

  const ffmpegCasStrength = Number((0.15 + ratio * 0.7).toFixed(2));
  return {
    kernelMatrix,
    structureKernelMatrix,
    darkBrightTableValues,
    edgeWeight,
    centerWeight,
    ffmpegCasStrength,
  };
}
