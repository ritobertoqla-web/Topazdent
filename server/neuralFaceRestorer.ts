import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type * as ortTypes from 'onnxruntime-node';
import { resolveFfmpegPath } from './mediaBinaries';

type OrtModule = typeof import('onnxruntime-node');
let ortModulePromise: Promise<OrtModule> | null = null;
function getOrt(): Promise<OrtModule> {
  if (!ortModulePromise) {
    ortModulePromise = import('onnxruntime-node');
  }
  return ortModulePromise;
}

const execFileAsync = promisify(execFile);

const MODELS_DIR = path.resolve(process.cwd(), '.studio-data', 'models');
const RETINAFACE_PATH = path.resolve(MODELS_DIR, 'retinaface_10g.onnx');
const GPEN_PATH = path.resolve(MODELS_DIR, 'gpen_bfr_256.onnx');
const NOMOS_2X_PATH = path.resolve(MODELS_DIR, 'nomosuni_2x_otf.onnx');

const RETINAFACE_URL =
  'https://huggingface.co/facefusion/models-3.0.0/resolve/main/retinaface_10g.onnx';
const GPEN_URL =
  'https://huggingface.co/facefusion/models-3.0.0/resolve/main/gpen_bfr_256.onnx';
const NOMOS_2X_URL =
  'https://huggingface.co/huggingworld/onnx-image-models/resolve/main/2xNomosUni_compact_otf_medium.onnx';

export const GPEN_PATCH_SIZE = 256;
export const RETINAFACE_DET_SIZE = 480; // Multiple of 32; 98ms & highest accuracy

// Standard FFHQ 256x256 5-point template (left eye, right eye, nose, left mouth, right mouth)
export const FFHQ_256_TEMPLATE: ReadonlyArray<readonly [number, number]> = [
  [0.37691676 * GPEN_PATCH_SIZE, 0.46185483 * GPEN_PATCH_SIZE],
  [0.62272620 * GPEN_PATCH_SIZE, 0.46185483 * GPEN_PATCH_SIZE],
  [0.50123859 * GPEN_PATCH_SIZE, 0.61331904 * GPEN_PATCH_SIZE],
  [0.39308822 * GPEN_PATCH_SIZE, 0.72411998 * GPEN_PATCH_SIZE],
  [0.60876621 * GPEN_PATCH_SIZE, 0.72411998 * GPEN_PATCH_SIZE],
];

export type Point2D = [number, number];
export type Affine2x3 = [number, number, number, number, number, number];

export interface DetectedFace {
  score: number;
  box: [number, number, number, number]; // x1, y1, x2, y2 in frame coordinates
  landmarks: [Point2D, Point2D, Point2D, Point2D, Point2D];
}

let modelEnsurePromise: Promise<void> | null = null;
let detSessionPromise: Promise<ortTypes.InferenceSession> | null = null;
let gpenSessionPromise: Promise<ortTypes.InferenceSession> | null = null;
let nomosSessionPromise: Promise<ortTypes.InferenceSession> | null = null;

async function downloadFileAtomic(url: string, destPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 120_000);
      const res = await fetch(url, { redirect: 'follow', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok || !res.body) {
        throw new Error(`Failed to download neural model (${res.status}) from ${url}`);
      }
      const tmpPath = `${destPath}.tmp`;
      const arrayBuf = await res.arrayBuffer();
      fs.writeFileSync(tmpPath, Buffer.from(arrayBuf));
      fs.renameSync(tmpPath, destPath);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
  throw lastErr;
}

export async function ensureFaceModels(onStatus?: (label: string) => void): Promise<void> {
  if (!modelEnsurePromise) {
    modelEnsurePromise = (async () => {
      const hasDet =
        fs.existsSync(RETINAFACE_PATH) && fs.statSync(RETINAFACE_PATH).size > 1_000_000;
      const hasGpen =
        fs.existsSync(GPEN_PATH) && fs.statSync(GPEN_PATH).size > 1_000_000;
      const hasNomos =
        fs.existsSync(NOMOS_2X_PATH) && fs.statSync(NOMOS_2X_PATH).size > 500_000;

      if (!hasDet) {
        onStatus?.('Downloading free RetinaFace detector model (one-time 16 MB setup)...');
        await downloadFileAtomic(RETINAFACE_URL, RETINAFACE_PATH);
      }
      if (!hasGpen) {
        onStatus?.('Downloading free GPEN-BFR face redraw model (one-time 72 MB setup)...');
        await downloadFileAtomic(GPEN_URL, GPEN_PATH);
      }
      if (!hasNomos) {
        onStatus?.('Downloading free NomosUni 2× full-scene model (one-time setup)...');
        await downloadFileAtomic(NOMOS_2X_URL, NOMOS_2X_PATH);
      }
    })().catch((err) => {
      modelEnsurePromise = null;
      throw err;
    });
  }
  await modelEnsurePromise;
}

async function getSessions(onStatus?: (label: string) => void): Promise<{
  detSession: ortTypes.InferenceSession;
  gpenSession: ortTypes.InferenceSession;
  nomosSession: ortTypes.InferenceSession;
}> {
  const [ort] = await Promise.all([getOrt(), ensureFaceModels(onStatus)]);
  if (!detSessionPromise) {
    detSessionPromise = ort.InferenceSession.create(RETINAFACE_PATH, {
      intraOpNumThreads: 2,
      logSeverityLevel: 3,
    }).catch((err) => {
      detSessionPromise = null;
      throw err;
    });
  }
  if (!gpenSessionPromise) {
    gpenSessionPromise = ort.InferenceSession.create(GPEN_PATH, {
      intraOpNumThreads: 2,
      logSeverityLevel: 3,
    }).catch((err) => {
      gpenSessionPromise = null;
      throw err;
    });
  }
  if (!nomosSessionPromise) {
    nomosSessionPromise = ort.InferenceSession.create(NOMOS_2X_PATH, {
      intraOpNumThreads: 2,
      logSeverityLevel: 3,
    }).catch((err) => {
      nomosSessionPromise = null;
      throw err;
    });
  }
  const [detSession, gpenSession, nomosSession] = await Promise.all([
    detSessionPromise,
    gpenSessionPromise,
    nomosSessionPromise,
  ]);
  return { detSession, gpenSession, nomosSession };
}

/**
 * Computes closed-form 2D Umeyama similarity matrix M ([a, -b, tx, b, a, ty])
 * mapping 5 detected landmarks -> canonical 256x256 FFHQ template.
 */
export function estimateSimilarityMatrix5pt(
  srcPts: ReadonlyArray<readonly [number, number]>,
  dstPts: ReadonlyArray<readonly [number, number]> = FFHQ_256_TEMPLATE,
): Affine2x3 {
  const n = Math.min(srcPts.length, dstPts.length);
  let sxm = 0;
  let sym = 0;
  let dxm = 0;
  let dym = 0;
  for (let i = 0; i < n; i++) {
    sxm += srcPts[i][0];
    sym += srcPts[i][1];
    dxm += dstPts[i][0];
    dym += dstPts[i][1];
  }
  sxm /= n;
  sym /= n;
  dxm /= n;
  dym /= n;

  let srcVar = 0;
  let aSum = 0;
  let bSum = 0;
  for (let i = 0; i < n; i++) {
    const sx = srcPts[i][0] - sxm;
    const sy = srcPts[i][1] - sym;
    const dx = dstPts[i][0] - dxm;
    const dy = dstPts[i][1] - dym;
    srcVar += sx * sx + sy * sy;
    aSum += sx * dx + sy * dy;
    bSum += sx * dy - sy * dx;
  }

  const denom = srcVar > 1e-6 ? srcVar : 1e-6;
  const a = aSum / denom;
  const b = bSum / denom;
  const tx = dxm - (a * sxm - b * sym);
  const ty = dym - (b * sxm + a * sym);
  return [a, -b, tx, b, a, ty];
}

export function invertAffine2x3(m: Affine2x3): Affine2x3 {
  const [a, b, c, d, e, f] = m;
  const rawDet = a * e - b * d;
  const det = Math.abs(rawDet) > 1e-9 ? rawDet : 1e-9;
  return [
    e / det,
    -b / det,
    (b * f - c * e) / det,
    -d / det,
    a / det,
    (c * d - a * f) / det,
  ];
}

export function computeIoU(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): number {
  const xx1 = Math.max(a[0], b[0]);
  const yy1 = Math.max(a[1], b[1]);
  const xx2 = Math.min(a[2], b[2]);
  const yy2 = Math.min(a[3], b[3]);
  const w = Math.max(0, xx2 - xx1);
  const h = Math.max(0, yy2 - yy1);
  const inter = w * h;
  if (inter <= 0) return 0;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const denom = areaA + areaB - inter;
  return denom > 0 ? inter / denom : 0;
}

export function computeNms(
  candidates: DetectedFace[],
  iouThreshold = 0.4,
  maxFaces = 4,
): DetectedFace[] {
  const sorted = [...candidates].sort((x, y) => y.score - x.score);
  const kept: DetectedFace[] = [];
  for (const cand of sorted) {
    let suppressed = false;
    for (const prev of kept) {
      if (computeIoU(cand.box, prev.box) > iouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) {
      kept.push(cand);
      if (kept.length >= maxFaces) break;
    }
  }
  return kept;
}

export function decodeRetinaFaceOutputs(
  outputs: Record<string, { data: Float32Array }>,
  detSize: number,
  detScale: number,
  scoreThreshold = 0.46,
  minBoxPx = 18,
  maxFaces = 4,
): DetectedFace[] {
  const strides = [8, 16, 32];
  const rawFaces: DetectedFace[] = [];

  for (let sIdx = 0; sIdx < strides.length; sIdx++) {
    const stride = strides[sIdx];
    const scores = outputs[String(sIdx)]?.data;
    const bboxes = outputs[String(sIdx + 3)]?.data;
    const kpss = outputs[String(sIdx + 6)]?.data;
    if (!scores || !bboxes || !kpss) continue;

    const gridCols = Math.ceil(detSize / stride);
    for (let i = 0; i < scores.length; i++) {
      const score = scores[i];
      if (score < scoreThreshold) continue;

      const cellIdx = Math.floor(i / 2);
      const y = Math.floor(cellIdx / gridCols);
      const x = cellIdx % gridCols;
      const cx = x * stride;
      const cy = y * stride;

      const x1 = (cx - bboxes[i * 4] * stride) / detScale;
      const y1 = (cy - bboxes[i * 4 + 1] * stride) / detScale;
      const x2 = (cx + bboxes[i * 4 + 2] * stride) / detScale;
      const y2 = (cy + bboxes[i * 4 + 3] * stride) / detScale;

      const bw = x2 - x1;
      const bh = y2 - y1;
      if (bw < minBoxPx || bh < minBoxPx) continue;
      const aspectRatio = bw / Math.max(1, bh);
      if (aspectRatio < 0.45 || aspectRatio > 2.2) continue;

      const lm: [Point2D, Point2D, Point2D, Point2D, Point2D] = [
        [(cx + kpss[i * 10] * stride) / detScale, (cy + kpss[i * 10 + 1] * stride) / detScale],
        [(cx + kpss[i * 10 + 2] * stride) / detScale, (cy + kpss[i * 10 + 3] * stride) / detScale],
        [(cx + kpss[i * 10 + 4] * stride) / detScale, (cy + kpss[i * 10 + 5] * stride) / detScale],
        [(cx + kpss[i * 10 + 6] * stride) / detScale, (cy + kpss[i * 10 + 7] * stride) / detScale],
        [(cx + kpss[i * 10 + 8] * stride) / detScale, (cy + kpss[i * 10 + 9] * stride) / detScale],
      ];

      rawFaces.push({
        score,
        box: [x1, y1, x2, y2],
        landmarks: lm,
      });
    }
  }

  return computeNms(rawFaces, 0.4, maxFaces);
}

/**
 * Resizes RGB24 frame with aspect-preserving letterbox into BGR Float32 NCHW tensor
 * normalized as (val - 127.5) / 128.0 for RetinaFace 10G.
 */
function buildRetinaFaceInputTensor(
  rgb: Uint8Array,
  frameW: number,
  frameH: number,
  detSize: number,
): { tensor: Float32Array; detScale: number } {
  const detScale = detSize / Math.max(frameW, frameH);
  const nw = Math.min(detSize, Math.max(1, Math.round(frameW * detScale)));
  const nh = Math.min(detSize, Math.max(1, Math.round(frameH * detScale)));
  const plane = detSize * detSize;
  const tensor = new Float32Array(3 * plane);
  const padVal = -127.5 / 128.0;
  tensor.fill(padVal);

  const invScale = 1 / detScale;
  for (let dy = 0; dy < nh; dy++) {
    const sy = Math.min(frameH - 1, Math.floor(dy * invScale));
    const dstRow = dy * detSize;
    const srcRow = sy * frameW;
    for (let dx = 0; dx < nw; dx++) {
      const sx = Math.min(frameW - 1, Math.floor(dx * invScale));
      const srcIdx = (srcRow + sx) * 3;
      const pIdx = dstRow + dx;
      tensor[pIdx] = (rgb[srcIdx + 2] - 127.5) / 128.0; // B
      tensor[plane + pIdx] = (rgb[srcIdx + 1] - 127.5) / 128.0; // G
      tensor[2 * plane + pIdx] = (rgb[srcIdx] - 127.5) / 128.0; // R
    }
  }
  return { tensor, detScale };
}

function reflectIndex(idx: number, maxLen: number): number {
  if (maxLen <= 1) return 0;
  let v = idx;
  if (v < 0) v = -v;
  const period = 2 * (maxLen - 1);
  v = v % period;
  if (v >= maxLen) v = period - v;
  return v;
}

function warpCropRgb256(
  srcRgb: Uint8Array,
  srcW: number,
  srcH: number,
  invM: Affine2x3,
): Uint8Array {
  const out = new Uint8Array(GPEN_PATCH_SIZE * GPEN_PATCH_SIZE * 3);
  const [a, b, c, d, e, f] = invM;
  for (let y = 0; y < GPEN_PATCH_SIZE; y++) {
    for (let x = 0; x < GPEN_PATCH_SIZE; x++) {
      const sx = a * x + b * y + c;
      const sy = d * x + e * y + f;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const cx0 = reflectIndex(x0, srcW);
      const cy0 = reflectIndex(y0, srcH);
      const cx1 = reflectIndex(x0 + 1, srcW);
      const cy1 = reflectIndex(y0 + 1, srcH);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (cy0 * srcW + cx0) * 3;
      const i10 = (cy0 * srcW + cx1) * 3;
      const i01 = (cy1 * srcW + cx0) * 3;
      const i11 = (cy1 * srcW + cx1) * 3;
      const dstIdx = (y * GPEN_PATCH_SIZE + x) * 3;

      out[dstIdx] = Math.round(
        srcRgb[i00] * w00 + srcRgb[i10] * w10 + srcRgb[i01] * w01 + srcRgb[i11] * w11,
      );
      out[dstIdx + 1] = Math.round(
        srcRgb[i00 + 1] * w00 +
          srcRgb[i10 + 1] * w10 +
          srcRgb[i01 + 1] * w01 +
          srcRgb[i11 + 1] * w11,
      );
      out[dstIdx + 2] = Math.round(
        srcRgb[i00 + 2] * w00 +
          srcRgb[i10 + 2] * w10 +
          srcRgb[i01 + 2] * w01 +
          srcRgb[i11 + 2] * w11,
      );
    }
  }
  return out;
}

export function buildFeatheredEllipticalMask(size = GPEN_PATCH_SIZE): Float32Array {
  const mask = new Float32Array(size * size);
  const half = (size - 1) / 2;
  // Slightly raise vertical center so the mask covers scalp hair + forehead as well as eyes/nose/mouth/cheeks
  const cy = 0.455 * (size - 1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = Math.abs(x - half) / half;
      const dy = y - cy;
      const ryScale = dy < 0 ? 0.94 : 0.80;
      const ny = Math.abs(dy) / half;
      const radialDist = Math.hypot(nx / 0.78, ny / ryScale);
      const boxDist = Math.max(nx, ny);
      const d = Math.max(radialDist, boxDist * 1.03);

      let alpha = 0;
      if (d <= 0.38) {
        alpha = 1;
      } else if (d < 0.88) {
        const t = (d - 0.38) / (0.88 - 0.38);
        alpha = 0.5 * (1 + Math.cos(Math.PI * t));
      }
      mask[y * size + x] = alpha;
    }
  }
  return mask;
}

const DEFAULT_FEATHER_MASK = buildFeatheredEllipticalMask(GPEN_PATCH_SIZE);

function hash2d01(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/**
 * Bilinear continuous 2D value noise [0, 1].
 * Eliminates integer-snap shimmer when micro-details track sub-pixel face motion.
 */
function smoothValueNoise2D(x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const n00 = hash2d01(x0, y0);
  const n10 = hash2d01(x0 + 1, y0);
  const n01 = hash2d01(x0, y0 + 1);
  const n11 = hash2d01(x0 + 1, y0 + 1);
  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

/**
 * Projects a restored 256x256 RGB patch back onto dstRgb via forwardAffine2x3,
 * automatically preserving scene luminance so faces NEVER darken or wash out,
 * and applying crisp ~1px user-multipliable micro-dots strictly to Face & Hair.
 */
export function applyLumaMatchedFeatherBlend(params: {
  dstRgb: Uint8Array;
  frameW: number;
  frameH: number;
  restoredPatchRgb: Uint8Array;
  forwardAffine: Affine2x3;
  strength01: number;
  multiplier?: number;
  microDotsStrengthPct?: number;
  patchSize?: number;
  faceWavePhase?: number;
}): void {
  const {
    dstRgb,
    frameW,
    frameH,
    restoredPatchRgb,
    forwardAffine,
    strength01,
  } = params;
  const patchSize = params.patchSize ?? GPEN_PATCH_SIZE;
  const mask =
    patchSize === GPEN_PATCH_SIZE
      ? DEFAULT_FEATHER_MASK
      : buildFeatheredEllipticalMask(patchSize);

  const clampedStrength = Math.max(0, Math.min(1, strength01));
  if (clampedStrength <= 0.001) return;

  const mult = Math.max(1, Math.min(5, Number(params.multiplier ?? 1) || 1));
  const gpenMult = 1 + (mult - 1) * 0.24;
  const multSoft = 1 + (mult - 1) * 0.22;

  const dotsFactor = Math.max(
    0,
    Math.min(10, Number(params.microDotsStrengthPct ?? 150) / 100),
  );
  const [fa, , , fd] = forwardAffine;
  const affineScale = Math.hypot(fa, fd);
  const faceDiameterApprox = GPEN_PATCH_SIZE / Math.max(0.2, affineScale);
  const smallFaceDamp = faceDiameterApprox < 56 ? Math.max(0.84, faceDiameterApprox / 56) : 1.0;
  const coordScale = Math.max(1.0, Math.min(3.5, 1.0 / Math.max(0.28, affineScale)));

  const inv = invertAffine2x3(forwardAffine);
  const [ia, ib, ic, id, ie, if_] = inv;
  const corners = [
    [0, 0],
    [patchSize - 1, 0],
    [0, patchSize - 1],
    [patchSize - 1, patchSize - 1],
  ];
  let minX = frameW;
  let minY = frameH;
  let maxX = 0;
  let maxY = 0;
  for (const [cx, cy] of corners) {
    const px = ia * cx + ib * cy + ic;
    const py = id * cx + ie * cy + if_;
    minX = Math.min(minX, Math.floor(px));
    minY = Math.min(minY, Math.floor(py));
    maxX = Math.max(maxX, Math.ceil(px));
    maxY = Math.max(maxY, Math.ceil(py));
  }
  minX = Math.max(0, minX);
  minY = Math.max(0, minY);
  maxX = Math.min(frameW - 1, maxX);
  maxY = Math.min(frameH - 1, maxY);

  const [a, b, c, d, e, f] = forwardAffine;

  // Pass 1: Measure weighted luma delta inside face mask so face brightness matches scene seamlessly
  let origYSum = 0;
  let restYSum = 0;
  let weightSum = 0;

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const u = a * x + b * y + c;
      const v = d * x + e * y + f;
      if (u < 0 || v < 0 || u >= patchSize - 1 || v >= patchSize - 1) continue;
      const ui = Math.floor(u);
      const vi = Math.floor(v);
      const mVal = mask[vi * patchSize + ui];
      if (mVal < 0.25) continue;

      const dIdx = (y * frameW + x) * 3;
      const pIdx = (vi * patchSize + ui) * 3;
      const oY = 0.299 * dstRgb[dIdx] + 0.587 * dstRgb[dIdx + 1] + 0.114 * dstRgb[dIdx + 2];
      const rY =
        0.299 * restoredPatchRgb[pIdx] +
        0.587 * restoredPatchRgb[pIdx + 1] +
        0.114 * restoredPatchRgb[pIdx + 2];
      origYSum += oY * mVal;
      restYSum += rY * mVal;
      weightSum += mVal;
    }
  }

  const lumaBias =
    weightSum > 10 ? Math.max(-28, Math.min(28, ((origYSum - restYSum) / weightSum) * 0.94)) : 0;

  // Pass 2: Transfer crisp GPEN Y-detail, eyelashes/eyes crispness, and ~1px pinpoint face+hair micro-dots (0% chroma shift)
  const faceBlendCap = Math.min(0.98, 0.9 + (mult - 1) * 0.02);
  const eyeScaleUv = patchSize / GPEN_PATCH_SIZE;
  const leftEyeCx = 96.5 * eyeScaleUv;
  const rightEyeCx = 159.4 * eyeScaleUv;
  const eyeCy = 113.0 * eyeScaleUv;
  const eyeRx = 27.0 * eyeScaleUv;
  const eyeRy = 22.0 * eyeScaleUv;

  for (let y = minY; y <= maxY; y++) {
    const borderY = Math.min(1, y / 8, (frameH - 1 - y) / 8);
    if (borderY <= 0.02) continue;

    const ym1 = y > 0 ? y - 1 : 0;
    const yp1 = y + 1 < frameH ? y + 1 : frameH - 1;

    for (let x = minX; x <= maxX; x++) {
      const borderX = Math.min(1, x / 8, (frameW - 1 - x) / 8);
      if (borderX <= 0.02) continue;

      const u = a * x + b * y + c;
      const v = d * x + e * y + f;
      if (u < 0 || v < 0 || u >= patchSize - 1 || v >= patchSize - 1) continue;

      const u0 = Math.floor(u);
      const v0 = Math.floor(v);
      const u1 = u0 + 1;
      const v1 = v0 + 1;
      const fu = u - u0;
      const fv = v - v0;

      const w00 = (1 - fu) * (1 - fv);
      const w10 = fu * (1 - fv);
      const w01 = (1 - fu) * fv;
      const w11 = fu * fv;

      const m00 = mask[v0 * patchSize + u0];
      const m10 = mask[v0 * patchSize + u1];
      const m01 = mask[v1 * patchSize + u0];
      const m11 = mask[v1 * patchSize + u1];
      const maskVal = m00 * w00 + m10 * w10 + m01 * w01 + m11 * w11;
      const edgeFade = Math.min(borderX, borderY);
      const alpha = maskVal * clampedStrength * faceBlendCap * edgeFade;
      if (alpha <= 0.004) continue;

      const p00 = (v0 * patchSize + u0) * 3;
      const p10 = (v0 * patchSize + u1) * 3;
      const p01 = (v1 * patchSize + u0) * 3;
      const p11 = (v1 * patchSize + u1) * 3;

      const rPatch =
        restoredPatchRgb[p00] * w00 +
        restoredPatchRgb[p10] * w10 +
        restoredPatchRgb[p01] * w01 +
        restoredPatchRgb[p11] * w11;
      const gPatch =
        restoredPatchRgb[p00 + 1] * w00 +
        restoredPatchRgb[p10 + 1] * w10 +
        restoredPatchRgb[p01 + 1] * w01 +
        restoredPatchRgb[p11 + 1] * w11;
      const bPatch =
        restoredPatchRgb[p00 + 2] * w00 +
        restoredPatchRgb[p10 + 2] * w10 +
        restoredPatchRgb[p01 + 2] * w01 +
        restoredPatchRgb[p11 + 2] * w11;

      const dIdx = (y * frameW + x) * 3;
      const oR = dstRgb[dIdx];
      const oG = dstRgb[dIdx + 1];
      const oB = dstRgb[dIdx + 2];
      const origY = 0.299 * oR + 0.587 * oG + 0.114 * oB;
      const restY = 0.299 * rPatch + 0.587 * gPatch + 0.114 * bPatch + lumaBias;

      const dEyeL = Math.hypot((u - leftEyeCx) / eyeRx, (v - eyeCy) / eyeRy);
      const dEyeR = Math.hypot((u - rightEyeCx) / eyeRx, (v - eyeCy) / eyeRy);
      const dEye = Math.min(dEyeL, dEyeR);
      const eyeWeight = dEye < 1 ? Math.min(1, (1 - dEye) / 0.34) : 0;

      // Ultra-tiny ~1px crisp pinpoint micro-dots + dedicated pure-luma eyelashes/eyes stroke crispness
      let pinMicroDots = 0;
      let eyeLashDetail = 0;
      if ((dotsFactor > 0.001 && maskVal >= 0.34) || eyeWeight > 0.01) {
        const xm1 = x > 0 ? x - 1 : 0;
        const xp1 = x + 1 < frameW ? x + 1 : frameW - 1;
        const lIdx = (y * frameW + xm1) * 3;
        const rIdx = (y * frameW + xp1) * 3;
        const tIdx = (ym1 * frameW + x) * 3;
        const bIdx = (yp1 * frameW + x) * 3;
        const avgSrcY =
          0.25 *
          (0.299 * (dstRgb[lIdx] + dstRgb[rIdx] + dstRgb[tIdx] + dstRgb[bIdx]) +
            0.587 * (dstRgb[lIdx + 1] + dstRgb[rIdx + 1] + dstRgb[tIdx + 1] + dstRgb[bIdx + 1]) +
            0.114 * (dstRgb[lIdx + 2] + dstRgb[rIdx + 2] + dstRgb[tIdx + 2] + dstRgb[bIdx + 2]));

        const um2 = Math.max(0, u0 - 2);
        const up2 = Math.min(patchSize - 1, u0 + 2);
        const vm2 = Math.max(0, v0 - 2);
        const vp2 = Math.min(patchSize - 1, v0 + 2);
        const pl = (v0 * patchSize + um2) * 3;
        const pr = (v0 * patchSize + up2) * 3;
        const pt = (vm2 * patchSize + u0) * 3;
        const pb = (vp2 * patchSize + u0) * 3;
        const avgPatchY =
          0.25 *
            (0.299 * (restoredPatchRgb[pl] + restoredPatchRgb[pr] + restoredPatchRgb[pt] + restoredPatchRgb[pb]) +
              0.587 *
                (restoredPatchRgb[pl + 1] +
                  restoredPatchRgb[pr + 1] +
                  restoredPatchRgb[pt + 1] +
                  restoredPatchRgb[pb + 1]) +
              0.114 *
                (restoredPatchRgb[pl + 2] +
                  restoredPatchRgb[pr + 2] +
                  restoredPatchRgb[pt + 2] +
                  restoredPatchRgb[pb + 2])) +
          lumaBias;

        if (eyeWeight > 0.01) {
          const patchEyeStroke = restY - avgPatchY;
          const srcEyeStroke = origY - avgSrcY;
          if (Math.abs(patchEyeStroke) >= 0.45) {
            const eyeGain = (0.9 + clampedStrength * 0.8) * (1 + (mult - 1) * 0.14);
            const rawEyeDelta =
              eyeWeight * eyeGain * (patchEyeStroke * 0.9 + srcEyeStroke * 0.14);
            eyeLashDetail = softClampResidual(rawEyeDelta, 14);
          }
        }

        if (dotsFactor > 0.001 && maskVal >= 0.34) {
          const innerMask = Math.min(1, (maskVal - 0.34) / 0.28);
          const texActivity = Math.abs(origY - avgSrcY) + Math.abs(restY - avgPatchY);
          const isWarmSkin = oR > oB + 10 && origY >= 58;
          const isHairOrDetail = texActivity >= 3.2 || Math.abs(restY - origY) >= 9;
          let regionGate = 1;
          if (!isWarmSkin && !isHairOrDetail) {
            regionGate = Math.max(0, Math.min(1, (texActivity - 1.8) / 1.4));
          }
          // Damp micro-grain over iris/eyeball sclera & bright specular highlights so skin pores stay organic (zero waxy/crunchy look)
          const eyeDotFade = 1 - eyeWeight * 0.68;
          const highlightDotFade = origY > 205 ? Math.max(0.12, 1 - (origY - 205) / 48) : 1.0;
          const dotMask = innerMask * regionGate * eyeDotFade * highlightDotFade;
          if (dotMask > 0.01) {
            // Smooth continuous bilinear sub-pixel noise with optional gentle fluid harmonic wave during video motion
            const hasWave = params.faceWavePhase !== undefined;
            const wPhase = params.faceWavePhase ?? 0;
            const waveDx = hasWave ? Math.sin(wPhase + v * 0.085) * 0.55 : 0;
            const waveDy = hasWave ? Math.cos(wPhase * 0.85 + u * 0.085) * 0.45 : 0;
            const waveAmp = hasWave ? 0.9 + 0.16 * Math.sin(wPhase + (u + v) * 0.04) : 1.0;
            const nx = u * coordScale * 1.32 + waveDx;
            const ny = v * coordScale * 1.32 + waveDy;
            const nC = smoothValueNoise2D(nx, ny);
            const nAvg =
              0.25 *
              (smoothValueNoise2D(nx - 0.85, ny) +
                smoothValueNoise2D(nx + 0.85, ny) +
                smoothValueNoise2D(nx, ny - 0.85) +
                smoothValueNoise2D(nx, ny + 0.85));
            // Preserve authentic natural skin micro-pore & shadow grain from source so faces never turn waxy or plastic
            const srcFine = origY - avgSrcY;
            const authenticPore =
              Math.abs(srcFine) >= 0.55 && Math.abs(srcFine) <= 6.0
                ? srcFine * (isWarmSkin && eyeWeight < 0.25 ? 0.26 : 0.18)
                : 0;
            const edgeAtten = 1 / (1 + Math.abs(origY - avgSrcY) * 0.045);
            const rawDots =
              ((nC - nAvg) * 7.6 + authenticPore) *
              (dotsFactor * clampedStrength * dotMask * edgeAtten * waveAmp);
            pinMicroDots = hasWave ? softClampResidual(rawDots, 11.5) : rawDots;
          }
        }
      }

      // Preserve identity cleanly on both large close-up and small distant faces without synthetic artifacts
      const rawDeltaY = restY - origY;
      const absDeltaY = Math.abs(rawDeltaY);
      const wallCutoff = faceDiameterApprox < 56 ? 32 : 42;
      const wallGuard =
        absDeltaY <= wallCutoff
          ? 1
          : Math.max(0.16, 1 - (absDeltaY - wallCutoff) / 88);
      const safeAlpha = alpha * wallGuard * smallFaceDamp;
      const desiredDeltaY =
        safeAlpha * gpenMult * softClampResidual(rawDeltaY, 44 * multSoft) +
        eyeLashDetail +
        pinMicroDots;

      // Hue-preserving luminance application: 100% original skin, iris & hair chrominance preserved (zero color shift)
      const [outR, outG, outB] = addLumaHueSafe(oR, oG, oB, desiredDeltaY);
      dstRgb[dIdx] = outR;
      dstRgb[dIdx + 1] = outG;
      dstRgb[dIdx + 2] = outB;
    }
  }
}

async function runGpenOnAlignedCrop(
  gpenSession: ortTypes.InferenceSession,
  cropRgb: Uint8Array,
): Promise<Uint8Array> {
  const ort = await getOrt();
  const plane = GPEN_PATCH_SIZE * GPEN_PATCH_SIZE;
  const gpenInput = new Float32Array(3 * plane);

  // Empirically verified on FaceFusion gpen_bfr_256.onnx: RGB channel order normalized [-1, 1]
  for (let i = 0; i < plane; i++) {
    gpenInput[i] = cropRgb[i * 3] / 127.5 - 1.0;
    gpenInput[plane + i] = cropRgb[i * 3 + 1] / 127.5 - 1.0;
    gpenInput[2 * plane + i] = cropRgb[i * 3 + 2] / 127.5 - 1.0;
  }

  const outMap = await gpenSession.run({
    [gpenSession.inputNames[0]]: new ort.Tensor('float32', gpenInput, [
      1,
      3,
      GPEN_PATCH_SIZE,
      GPEN_PATCH_SIZE,
    ]),
  });

  const outTensor = outMap[gpenSession.outputNames[0]].data as Float32Array;
  const outRgb = new Uint8Array(plane * 3);
  for (let i = 0; i < plane; i++) {
    const r = Math.max(-1, Math.min(1, outTensor[i]));
    const g = Math.max(-1, Math.min(1, outTensor[plane + i]));
    const b = Math.max(-1, Math.min(1, outTensor[2 * plane + i]));
    outRgb[i * 3] = Math.round((r + 1.0) * 127.5);
    outRgb[i * 3 + 1] = Math.round((g + 1.0) * 127.5);
    outRgb[i * 3 + 2] = Math.round((b + 1.0) * 127.5);
  }
  return outRgb;
}

export function cropRgbRegion(
  rgb: Uint8Array,
  frameW: number,
  frameH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): Uint8Array {
  const x0 = Math.max(0, Math.min(frameW - 1, Math.floor(rx)));
  const y0 = Math.max(0, Math.min(frameH - 1, Math.floor(ry)));
  const safeW = Math.max(1, Math.min(frameW - x0, Math.round(rw)));
  const safeH = Math.max(1, Math.min(frameH - y0, Math.round(rh)));
  const out = new Uint8Array(safeW * safeH * 3);
  const rowBytes = safeW * 3;
  for (let y = 0; y < safeH; y++) {
    const srcStart = ((y0 + y) * frameW + x0) * 3;
    out.set(rgb.subarray(srcStart, srcStart + rowBytes), y * rowBytes);
  }
  return out;
}

export function offsetDetectedFaces(
  faces: DetectedFace[],
  dx: number,
  dy: number,
): DetectedFace[] {
  return faces.map((f) => ({
    score: f.score,
    box: [f.box[0] + dx, f.box[1] + dy, f.box[2] + dx, f.box[3] + dy],
    landmarks: [
      [f.landmarks[0][0] + dx, f.landmarks[0][1] + dy],
      [f.landmarks[1][0] + dx, f.landmarks[1][1] + dy],
      [f.landmarks[2][0] + dx, f.landmarks[2][1] + dy],
      [f.landmarks[3][0] + dx, f.landmarks[3][1] + dy],
      [f.landmarks[4][0] + dx, f.landmarks[4][1] + dy],
    ],
  }));
}

export function buildDistantSearchTiles(
  width: number,
  height: number,
): Array<{ rx: number; ry: number; rw: number; rh: number }> {
  const safeW = Math.max(64, Math.round(width));
  const safeH = Math.max(64, Math.round(height));
  const tileH = Math.max(32, Math.round(safeH * 0.7));
  const tileW = Math.max(32, Math.round(safeW * 0.58));
  const rightX = Math.max(0, safeW - tileW);
  const tiles = [
    { rx: 0, ry: 0, rw: tileW, rh: tileH },
    { rx: rightX, ry: 0, rw: safeW - rightX, rh: tileH },
  ];
  // Add mid-height overlap tile for wide shots with lower-band distant figures
  if (safeH >= 360) {
    const midY = Math.round(safeH * 0.25);
    const midH = Math.min(safeH - midY, tileH);
    const midX = Math.round(safeW * 0.2);
    const midW = Math.min(safeW - midX, tileW);
    tiles.push({ rx: midX, ry: midY, rw: midW, rh: midH });
  }
  return tiles;
}

export async function detectFacesInRgbFrame(
  rgb: Uint8Array,
  width: number,
  height: number,
  options?: { scoreThreshold?: number; minBoxPx?: number; maxFaces?: number },
): Promise<DetectedFace[]> {
  const [ort, { detSession }] = await Promise.all([getOrt(), getSessions()]);
  const { tensor, detScale } = buildRetinaFaceInputTensor(
    rgb,
    width,
    height,
    RETINAFACE_DET_SIZE,
  );
  const detOut = await detSession.run({
    [detSession.inputNames[0]]: new ort.Tensor('float32', tensor, [
      1,
      3,
      RETINAFACE_DET_SIZE,
      RETINAFACE_DET_SIZE,
    ]),
  });
  return decodeRetinaFaceOutputs(
    detOut as unknown as Record<string, { data: Float32Array }>,
    RETINAFACE_DET_SIZE,
    detScale,
    options?.scoreThreshold ?? 0.5,
    options?.minBoxPx ?? 18,
    options?.maxFaces ?? 4,
  );
}

/**
 * Multi-scale RetinaFace scan for small / distant faces: keeps static 480x480 ONNX input
 * while zooming into overlapping scene regions so 10-20px distant faces get ~2x effective detection resolution.
 */
export async function detectDistantFacesInRgbFrame(
  rgb: Uint8Array,
  width: number,
  height: number,
  maxFaces = 8,
): Promise<DetectedFace[]> {
  const fullFaces = await detectFacesInRgbFrame(rgb, width, height, {
    scoreThreshold: 0.48,
    minBoxPx: 14,
    maxFaces,
  });
  const candidates: DetectedFace[] = [...fullFaces];
  const tiles = buildDistantSearchTiles(width, height);
  for (const tile of tiles) {
    const cropped = cropRgbRegion(rgb, width, height, tile.rx, tile.ry, tile.rw, tile.rh);
    const localFaces = await detectFacesInRgbFrame(cropped, tile.rw, tile.rh, {
      scoreThreshold: 0.42,
      minBoxPx: 8,
      maxFaces: 6,
    });
    candidates.push(...offsetDetectedFaces(localFaces, tile.rx, tile.ry));
  }
  return computeNms(candidates, 0.36, maxFaces);
}

export async function restoreFacesInRgbFrame(params: {
  rgb: Uint8Array;
  width: number;
  height: number;
  strength01: number;
  multiplier?: number;
  microDotsStrengthPct?: number;
  distantSubjects?: boolean;
  maxFaces?: number;
  cachedFaces?: DetectedFace[];
  cachedPatches?: Uint8Array[];
  runDetector: boolean;
  runGpen: boolean;
  landmarkRedrawThresholdPx?: number;
  prevKeyframeFaces?: DetectedFace[];
  missingCounts?: Map<number, number>;
  isSceneCut?: boolean;
  faceWavePhase?: number;
}): Promise<{
  faces: DetectedFace[];
  patches: Uint8Array[];
  restoredCount: number;
  didRunGpen: boolean;
  nextMissingCounts: Map<number, number>;
}> {
  const { gpenSession } = await getSessions();
  let faces = params.cachedFaces || [];
  let nextMissingCounts = params.missingCounts ?? new Map<number, number>();
  const maxFaces = params.maxFaces ?? (params.distantSubjects ? 8 : 4);

  if (params.runDetector || faces.length === 0) {
    const decoded = params.distantSubjects
      ? await detectDistantFacesInRgbFrame(params.rgb, params.width, params.height, maxFaces)
      : await detectFacesInRgbFrame(params.rgb, params.width, params.height, { maxFaces });
    if (params.missingCounts !== undefined) {
      const stabilized = stabilizeTrackedFacesForMotion(
        params.isSceneCut ? [] : (params.cachedFaces || []),
        decoded,
        nextMissingCounts,
        Boolean(params.isSceneCut),
      );
      faces = stabilized.faces;
      nextMissingCounts = stabilized.nextMissingCounts;
    } else if (decoded.length > 0) {
      faces = decoded;
    } else if (!params.runDetector) {
      faces = params.cachedFaces || [];
    } else {
      faces = [];
    }
  }

  if (faces.length === 0) {
    return {
      faces: [],
      patches: [],
      restoredCount: 0,
      didRunGpen: false,
      nextMissingCounts: new Map<number, number>(),
    };
  }

  const shiftedTooFar =
    params.landmarkRedrawThresholdPx !== undefined &&
    params.prevKeyframeFaces &&
    (faces.length !== params.prevKeyframeFaces.length ||
      landmarkShiftPx(faces, params.prevKeyframeFaces) > params.landmarkRedrawThresholdPx);

  const needGpen =
    params.runGpen ||
    Boolean(shiftedTooFar) ||
    !params.cachedPatches ||
    params.cachedPatches.length !== faces.length;

  const patches: Uint8Array[] = [];
  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    const forwardM = estimateSimilarityMatrix5pt(face.landmarks, FFHQ_256_TEMPLATE);
    let patchRgb: Uint8Array;
    if (needGpen) {
      const invM = invertAffine2x3(forwardM);
      const crop = warpCropRgb256(params.rgb, params.width, params.height, invM);
      patchRgb = await runGpenOnAlignedCrop(gpenSession, crop);
    } else {
      patchRgb = params.cachedPatches![i];
    }
    patches.push(patchRgb);

    applyLumaMatchedFeatherBlend({
      dstRgb: params.rgb,
      frameW: params.width,
      frameH: params.height,
      restoredPatchRgb: patchRgb,
      forwardAffine: forwardM,
      strength01: params.strength01,
      multiplier: params.multiplier,
      microDotsStrengthPct: params.microDotsStrengthPct,
      faceWavePhase: params.faceWavePhase,
    });
  }

  return {
    faces,
    patches,
    restoredCount: faces.length,
    didRunGpen: needGpen,
    nextMissingCounts,
  };
}

/**
 * Zero-ghosting face coordinate stabilizer for small/distant faces:
 * - Score hysteresis prevents 1-frame blinking/popping when a distant face dips briefly.
 * - Sub-pixel landmark deadband (<1.35px) damps RetinaFace detector grid quantization jitter
 *   while snapping 100% instantly on real movement (>=1.35px). Pixels ALWAYS come 100% from current frame.
 */
export function stabilizeTrackedFacesForMotion(
  prevTracked: DetectedFace[],
  rawDetected: DetectedFace[],
  missingCounts: Map<number, number>,
  isSceneCut = false,
): { faces: DetectedFace[]; nextMissingCounts: Map<number, number> } {
  if (isSceneCut || prevTracked.length === 0) {
    const fresh = new Map<number, number>();
    return { faces: rawDetected, nextMissingCounts: fresh };
  }

  const matchedPrev = new Set<number>();
  const outFaces: DetectedFace[] = [];
  const nextMissing = new Map<number, number>();

  for (const cand of rawDetected) {
    let bestIdx = -1;
    let bestIoU = 0.38;
    for (let i = 0; i < prevTracked.length; i++) {
      if (matchedPrev.has(i)) continue;
      const iou = computeIoU(cand.box, prevTracked[i].box);
      if (iou > bestIoU) {
        bestIoU = iou;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      matchedPrev.add(bestIdx);
      const prev = prevTracked[bestIdx];
      let maxLmShift = 0;
      for (let k = 0; k < 5; k++) {
        const d = Math.hypot(
          cand.landmarks[k][0] - prev.landmarks[k][0],
          cand.landmarks[k][1] - prev.landmarks[k][1],
        );
        if (d > maxLmShift) maxLmShift = d;
      }

      if (bestIoU >= 0.5 && maxLmShift < 1.35) {
        const wCurr = 0.58;
        const wPrev = 0.42;
        outFaces.push({
          score: cand.score,
          box: [
            cand.box[0] * wCurr + prev.box[0] * wPrev,
            cand.box[1] * wCurr + prev.box[1] * wPrev,
            cand.box[2] * wCurr + prev.box[2] * wPrev,
            cand.box[3] * wCurr + prev.box[3] * wPrev,
          ],
          landmarks: [
            [
              cand.landmarks[0][0] * wCurr + prev.landmarks[0][0] * wPrev,
              cand.landmarks[0][1] * wCurr + prev.landmarks[0][1] * wPrev,
            ],
            [
              cand.landmarks[1][0] * wCurr + prev.landmarks[1][0] * wPrev,
              cand.landmarks[1][1] * wCurr + prev.landmarks[1][1] * wPrev,
            ],
            [
              cand.landmarks[2][0] * wCurr + prev.landmarks[2][0] * wPrev,
              cand.landmarks[2][1] * wCurr + prev.landmarks[2][1] * wPrev,
            ],
            [
              cand.landmarks[3][0] * wCurr + prev.landmarks[3][0] * wPrev,
              cand.landmarks[3][1] * wCurr + prev.landmarks[3][1] * wPrev,
            ],
            [
              cand.landmarks[4][0] * wCurr + prev.landmarks[4][0] * wPrev,
              cand.landmarks[4][1] * wCurr + prev.landmarks[4][1] * wPrev,
            ],
          ],
        });
      } else {
        outFaces.push(cand);
      }
      nextMissing.set(outFaces.length - 1, 0);
    } else {
      outFaces.push(cand);
      nextMissing.set(outFaces.length - 1, 0);
    }
  }

  // Carry confident tracked distant/small faces across at most 1 missed frame to prevent 30Hz popping flicker
  for (let i = 0; i < prevTracked.length; i++) {
    if (matchedPrev.has(i)) continue;
    const prevMiss = missingCounts.get(i) ?? 0;
    const prev = prevTracked[i];
    if (prevMiss === 0 && prev.score >= 0.44 && outFaces.length < 8) {
      outFaces.push({ ...prev, score: Math.max(0.36, prev.score * 0.92) });
      nextMissing.set(outFaces.length - 1, 1);
    }
  }

  return { faces: outFaces, nextMissingCounts: nextMissing };
}

function landmarkShiftPx(a: DetectedFace[], b: DetectedFace[]): number {
  if (a.length === 0 || a.length !== b.length) return 999;
  let maxDist = 0;
  for (let i = 0; i < a.length; i++) {
    for (let k = 0; k < 5; k++) {
      const d = Math.hypot(
        a[i].landmarks[k][0] - b[i].landmarks[k][0],
        a[i].landmarks[k][1] - b[i].landmarks[k][1],
      );
      if (d > maxDist) maxDist = d;
    }
  }
  return maxDist;
}

function roundEvenDim(n: number): number {
  const r = Math.max(2, Math.round(n));
  return r % 2 === 0 ? r : r + 1;
}

/**
 * Computes optimal working resolution for per-frame NomosUni 2x full-scene SR
 * keeping CPU runtime smooth and outputting clean 2x frames when upscaling.
 */
export function computeNomosWorkDimensions(
  srcW: number,
  srcH: number,
  estFrames: number,
  targetOutW?: number,
  highDetailMode = false,
): {
  workW: number;
  workH: number;
  out2xW: number;
  out2xH: number;
  pipeW: number;
  pipeH: number;
} {
  const safeSrcW = Math.max(64, Math.round(srcW));
  const safeSrcH = Math.max(64, Math.round(srcH));
  const safeFrames = Math.max(1, Math.round(estFrames));

  // Keep minimum working detail high so NomosUni genuinely redraws grass blades, text, eyelashes & distant subjects across all genres
  const budgetTotalMs = highDetailMode ? 88_000 : 68_000;
  const msBudgetPerFrame = Math.max(highDetailMode ? 360 : 280, Math.min(2800, budgetTotalMs / safeFrames));
  const minWorkPixels = highDetailMode
    ? (safeFrames > 420 ? 115_000 : 165_000)
    : (safeFrames > 420 ? 84_000 : 112_000);
  const maxCapPixels = highDetailMode ? 680_000 : 540_000;
  const maxWorkPixels = Math.max(
    minWorkPixels,
    Math.min(maxCapPixels, Math.round((msBudgetPerFrame / 5.2) * 1000)),
  );

  const srcPixels = safeSrcW * safeSrcH;
  const scale = srcPixels <= maxWorkPixels ? 1.0 : Math.sqrt(maxWorkPixels / srcPixels);

  const workW = Math.min(safeSrcW, Math.max(64, Math.floor((safeSrcW * scale) / 4) * 4));
  const workH = Math.min(safeSrcH, Math.max(64, Math.floor((safeSrcH * scale) / 4) * 4));
  const out2xW = workW * 2;
  const out2xH = workH * 2;

  const desiredOutW = Math.max(safeSrcW, targetOutW || safeSrcW);
  const useNative2xPipe = out2xW > safeSrcW && desiredOutW > safeSrcW && out2xW <= (highDetailMode ? 1600 : 1440);

  // Keep per-frame Node RGB pipe resolution fast & OOM-free on 4K/long uploads (FFmpeg Lanczos scales to final 2K/4K right downstream)
  const maxPipeLongSide = highDetailMode
    ? (safeFrames <= 240 ? 1440 : safeFrames <= 720 ? 1200 : safeFrames <= 1500 ? 960 : 800)
    : (safeFrames <= 180 ? 1280 : safeFrames <= 600 ? 1080 : safeFrames <= 1400 ? 864 : 720);
  const rawPipeW = useNative2xPipe ? out2xW : roundEvenDim(safeSrcW);
  const rawPipeH = useNative2xPipe ? out2xH : roundEvenDim(safeSrcH);
  const pipeLong = Math.max(rawPipeW, rawPipeH);
  const pipeScale = pipeLong > maxPipeLongSide ? maxPipeLongSide / pipeLong : 1;

  return {
    workW,
    workH,
    out2xW,
    out2xH,
    pipeW: roundEvenDim(rawPipeW * pipeScale),
    pipeH: roundEvenDim(rawPipeH * pipeScale),
  };
}

export function resizeRgbBilinear(
  srcRgb: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  if (srcW === dstW && srcH === dstH) {
    return srcRgb;
  }
  const out = new Uint8Array(dstW * dstH * 3);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.max(0, Math.min(srcH - 1, (y + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;
    const invFy = 1 - fy;

    for (let x = 0; x < dstW; x++) {
      const sx = Math.max(0, Math.min(srcW - 1, (x + 0.5) * xRatio - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;
      const invFx = 1 - fx;

      const w00 = invFx * invFy;
      const w10 = fx * invFy;
      const w01 = invFx * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 3;
      const i10 = (y0 * srcW + x1) * 3;
      const i01 = (y1 * srcW + x0) * 3;
      const i11 = (y1 * srcW + x1) * 3;
      const dIdx = (y * dstW + x) * 3;

      out[dIdx] = Math.round(
        srcRgb[i00] * w00 + srcRgb[i10] * w10 + srcRgb[i01] * w01 + srcRgb[i11] * w11,
      );
      out[dIdx + 1] = Math.round(
        srcRgb[i00 + 1] * w00 +
          srcRgb[i10 + 1] * w10 +
          srcRgb[i01 + 1] * w01 +
          srcRgb[i11 + 1] * w11,
      );
      out[dIdx + 2] = Math.round(
        srcRgb[i00 + 2] * w00 +
          srcRgb[i10 + 2] * w10 +
          srcRgb[i01 + 2] * w01 +
          srcRgb[i11 + 2] * w11,
      );
    }
  }
  return out;
}

function cubicWeightCatmull(t: number): [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (-t + 2 * t2 - t3),
    0.5 * (2 - 5 * t2 + 3 * t3),
    0.5 * (t + 4 * t2 - 3 * t3),
    0.5 * (-t2 + t3),
  ];
}

export function resizeRgbBicubic(
  srcRgb: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return srcRgb;
  if (srcW < 4 || srcH < 4) return resizeRgbBilinear(srcRgb, srcW, srcH, dstW, dstH);

  const out = new Uint8Array(dstW * dstH * 3);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.max(0, Math.min(srcH - 1, (y + 0.5) * yRatio - 0.5));
    const yInt = Math.floor(sy);
    const fy = sy - yInt;
    const wy = cubicWeightCatmull(fy);
    const ys = [
      Math.max(0, Math.min(srcH - 1, yInt - 1)),
      Math.max(0, Math.min(srcH - 1, yInt)),
      Math.max(0, Math.min(srcH - 1, yInt + 1)),
      Math.max(0, Math.min(srcH - 1, yInt + 2)),
    ];

    for (let x = 0; x < dstW; x++) {
      const sx = Math.max(0, Math.min(srcW - 1, (x + 0.5) * xRatio - 0.5));
      const xInt = Math.floor(sx);
      const fx = sx - xInt;
      const wx = cubicWeightCatmull(fx);
      const xs = [
        Math.max(0, Math.min(srcW - 1, xInt - 1)),
        Math.max(0, Math.min(srcW - 1, xInt)),
        Math.max(0, Math.min(srcW - 1, xInt + 1)),
        Math.max(0, Math.min(srcW - 1, xInt + 2)),
      ];

      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      for (let ky = 0; ky < 4; ky++) {
        const rowOff = ys[ky] * srcW;
        const wky = wy[ky];
        for (let kx = 0; kx < 4; kx++) {
          const w = wky * wx[kx];
          const sIdx = (rowOff + xs[kx]) * 3;
          rAcc += srcRgb[sIdx] * w;
          gAcc += srcRgb[sIdx + 1] * w;
          bAcc += srcRgb[sIdx + 2] * w;
        }
      }

      const dIdx = (y * dstW + x) * 3;
      out[dIdx] = rAcc < 0 ? 0 : rAcc > 255 ? 255 : Math.round(rAcc);
      out[dIdx + 1] = gAcc < 0 ? 0 : gAcc > 255 ? 255 : Math.round(gAcc);
      out[dIdx + 2] = bAcc < 0 ? 0 : bAcc > 255 ? 255 : Math.round(bAcc);
    }
  }
  return out;
}

/**
 * Anti-aliased tent/area downscaler (and bicubic upscaler when dst >= src).
 * Eliminates Moire shimmer & diagonal text staircase aliasing when pre-scaling frames for NomosUni 2x.
 */
export function resizeRgbAreaBicubic(
  srcRgb: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return srcRgb;
  if (dstW >= srcW && dstH >= srcH) {
    return resizeRgbBicubic(srcRgb, srcW, srcH, dstW, dstH);
  }

  const out = new Uint8Array(dstW * dstH * 3);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  const halfX = Math.max(0.75, scaleX * 0.65);
  const halfY = Math.max(0.75, scaleY * 0.65);

  for (let y = 0; y < dstH; y++) {
    const cy = (y + 0.5) * scaleY - 0.5;
    const yStart = Math.max(0, Math.floor(cy - halfY));
    const yEnd = Math.min(srcH - 1, Math.ceil(cy + halfY));

    for (let x = 0; x < dstW; x++) {
      const cx = (x + 0.5) * scaleX - 0.5;
      const xStart = Math.max(0, Math.floor(cx - halfX));
      const xEnd = Math.min(srcW - 1, Math.ceil(cx + halfX));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let wSum = 0;

      for (let sy = yStart; sy <= yEnd; sy++) {
        const wy = Math.max(0.05, 1 - Math.abs(sy - cy) / (halfY + 0.05));
        const rowOff = sy * srcW;
        for (let sx = xStart; sx <= xEnd; sx++) {
          const wx = Math.max(0.05, 1 - Math.abs(sx - cx) / (halfX + 0.05));
          const w = wx * wy;
          const sIdx = (rowOff + sx) * 3;
          rSum += srcRgb[sIdx] * w;
          gSum += srcRgb[sIdx + 1] * w;
          bSum += srcRgb[sIdx + 2] * w;
          wSum += w;
        }
      }

      const dIdx = (y * dstW + x) * 3;
      const inv = wSum > 0 ? 1 / wSum : 1;
      out[dIdx] = Math.max(0, Math.min(255, Math.round(rSum * inv)));
      out[dIdx + 1] = Math.max(0, Math.min(255, Math.round(gSum * inv)));
      out[dIdx + 2] = Math.max(0, Math.min(255, Math.round(bSum * inv)));
    }
  }
  return out;
}

function measureMeanRgbSampled(rgb: Uint8Array): { r: number; g: number; b: number; y: number } {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  // Exact full sum for small buffers; prime stride (7 or 11) for HD/4K frames
  const byteStep = rgb.length <= 65_536 ? 3 : 21;
  for (let i = 0; i + 2 < rgb.length; i += byteStep) {
    sumR += rgb[i];
    sumG += rgb[i + 1];
    sumB += rgb[i + 2];
    count++;
  }
  if (count === 0) return { r: 0, g: 0, b: 0, y: 0 };
  const r = sumR / count;
  const g = sumG / count;
  const b = sumB / count;
  return { r, g, b, y: 0.299 * r + 0.587 * g + 0.114 * b };
}

function measureMeanLumaSampled(rgb: Uint8Array): number {
  return measureMeanRgbSampled(rgb).y;
}

function softClampResidual(delta: number, knee = 52): number {
  const abs = Math.abs(delta);
  if (abs <= knee) return delta;
  const softened = knee + (abs - knee) * 0.5;
  return delta < 0 ? -softened : softened;
}

/**
 * Adds a pure luminance shift to (r0, g0, b0) while guaranteeing 100% invariant hue & color balance.
 * Prevents single-channel saturation/clipping shifts near shadows (0) or highlights (255).
 */
export function addLumaHueSafe(
  r0: number,
  g0: number,
  b0: number,
  deltaY: number,
): [number, number, number] {
  const minCh = Math.min(r0, g0, b0);
  const maxCh = Math.max(r0, g0, b0);
  const safeDelta =
    deltaY >= 0 ? Math.min(deltaY, 255 - maxCh) : Math.max(deltaY, -minCh);
  const r = Math.round(r0 + safeDelta);
  const g = Math.round(g0 + safeDelta);
  const b = Math.round(b0 + safeDelta);
  return [
    r < 0 ? 0 : r > 255 ? 255 : r,
    g < 0 ? 0 : g > 255 ? 255 : g,
    b < 0 ? 0 : b > 255 ? 255 : b,
  ];
}

function applyExactLumaLockInPlace(rgb: Uint8Array, targetMeanY: number): void {
  const outMeanY = measureMeanLumaSampled(rgb);
  if (outMeanY <= 1) return;
  const diff = Math.max(-16, Math.min(16, targetMeanY - outMeanY));
  if (Math.abs(diff) < 0.30) return;

  // Strictly proportional RGB scaling with ZERO additive gray lift preserves pure deep blacks (0)
  // and keeps HSV saturation & color richness 100% identical to source.
  const scale = Math.max(0.88, Math.min(1.14, (outMeanY + diff) / outMeanY));

  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const r = Math.round(rgb[i] * scale);
    const g = Math.round(rgb[i + 1] * scale);
    const b = Math.round(rgb[i + 2] * scale);
    rgb[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    rgb[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    rgb[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
}

/**
 * Blends full-scene NomosUni 2x neural reconstruction with the smooth base frame:
 * - Strictly pure luminance transfer (chromaEdgeWeight = 0) so color, saturation & hue NEVER shift.
 * - Transfers crisp neural edge & micro sharpness uniformly across faces, grass, distant players & text.
 */
export function blendNomosSceneWithLumaMatch(params: {
  baseRgb: Uint8Array;
  nomosRgb: Uint8Array;
  strength01: number;
  multiplier?: number;
  width?: number;
  height?: number;
}): Uint8Array {
  const { baseRgb, nomosRgb, strength01 } = params;
  const len = Math.min(baseRgb.length, nomosRgb.length);
  const out = new Uint8Array(len);
  const clampedStrength = Math.max(0, Math.min(1, strength01));
  if (clampedStrength <= 0.001) {
    out.set(baseRgb.subarray(0, len));
    return out;
  }

  const mult = Math.max(1, Math.min(5, Number(params.multiplier ?? 1) || 1));
  const multNomos = 1 + (mult - 1) * 0.11;
  const multSoft = 1 + (mult - 1) * 0.12;

  const baseMean = measureMeanRgbSampled(baseRgb);
  const nomosMean = measureMeanRgbSampled(nomosRgb);
  const biasY = Math.max(-24, Math.min(24, baseMean.y - nomosMean.y));
  const alpha = Math.max(0.62, Math.min(0.94, 0.62 + clampedStrength * 0.32));

  const w = params.width && params.height && params.width * params.height * 3 <= len ? params.width : 0;
  const h = w > 0 ? params.height! : 0;

  for (let i = 0; i + 2 < len; i += 3) {
    const r0 = baseRgb[i];
    const g0 = baseRgb[i + 1];
    const b0 = baseRgb[i + 2];
    const y0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;

    const y1 =
      0.299 * nomosRgb[i] +
      0.587 * nomosRgb[i + 1] +
      0.114 * nomosRgb[i + 2] +
      biasY;

    let stepY = alpha * multNomos * softClampResidual(y1 - y0, 58 * multSoft);
    if (w > 2 && h > 2) {
      const pIdx = i / 3;
      const x = pIdx % w;
      const y = (pIdx - x) / w;
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const iL = i - 3;
        const iR = i + 3;
        const iT = i - w * 3;
        const iB = i + w * 3;
        const yL = 0.299 * baseRgb[iL] + 0.587 * baseRgb[iL + 1] + 0.114 * baseRgb[iL + 2];
        const yR = 0.299 * baseRgb[iR] + 0.587 * baseRgb[iR + 1] + 0.114 * baseRgb[iR + 2];
        const yT = 0.299 * baseRgb[iT] + 0.587 * baseRgb[iT + 1] + 0.114 * baseRgb[iT + 2];
        const yB = 0.299 * baseRgb[iB] + 0.587 * baseRgb[iB + 1] + 0.114 * baseRgb[iB + 2];
        const minN = Math.min(y0, yL, yR, yT, yB);
        const maxN = Math.max(y0, yL, yR, yT, yB);
        const jump = maxN - minN;
        if (jump >= 24) {
          const allow = jump >= 44 ? 1.5 : 1.5 + ((44 - jump) / 20) * 6.5;
          const lo = minN - allow - y0;
          const hi = maxN + allow - y0;
          if (stepY < lo) stepY = lo;
          else if (stepY > hi) stepY = hi;
        }
      }
    }
    const [outR, outG, outB] = addLumaHueSafe(r0, g0, b0, stepY);

    out[i] = outR;
    out[i + 1] = outG;
    out[i + 2] = outB;
  }

  applyExactLumaLockInPlace(out, baseMean.y);
  return out;
}

export interface MicroTuftScratchBuffers {
  yBuf: Float32Array;
  tmp3: Float32Array;
  ySmall: Float32Array;
  tmp5: Float32Array;
  yWide: Float32Array;
}

export function createMicroTuftScratch(totalPixels: number): MicroTuftScratchBuffers {
  return {
    yBuf: new Float32Array(totalPixels),
    tmp3: new Float32Array(totalPixels),
    ySmall: new Float32Array(totalPixels),
    tmp5: new Float32Array(totalPixels),
    yWide: new Float32Array(totalPixels),
  };
}

/**
 * Genre-universal pure-luminance micro-detail & organic texture clarity pass (Y-only, 100% hue-locked):
 * - Separates authentic surface micro-textures (foliage/grass, hair, fabric, stone, film grain)
 *   by structural 3x3 texture variance instead of channel color bias.
 * - Protects flat anime cel-shaded fills (any hue) from synthetic noise injection.
 * - Attenuates isolated 1px Nyquist checkerboard aliasing so motion pans stay shimmer-free.
 * - Applies strict local [min3, max3] overshoot limiting near sharp outlines and typography.
 */
export function enhanceUniformSceneMicroTuftsInPlace(
  rgb: Uint8Array,
  width: number,
  height: number,
  strength01: number,
  scratch?: MicroTuftScratchBuffers,
  _frameIndex = 0,
  multiplier = 1,
  turfWavePhase?: number,
): void {
  const s = Math.max(0, Math.min(1, strength01));
  if (s <= 0.05 || width < 8 || height < 8) return;

  const mult = Math.max(1, Math.min(5, Number(multiplier) || 1));
  const multTexGain = 1 + (mult - 1) * 0.30; // Organic texture separation scales cleanly 1x..5x
  const multEdgeGain = 1 + (mult - 1) * 0.16;
  const multFine = 1 + (mult - 1) * 0.14;
  const multClamp = 1 + (mult - 1) * 0.13;

  const total = width * height;
  const origMeanY = measureMeanLumaSampled(rgb);
  const bufs =
    scratch && scratch.yBuf.length >= total ? scratch : createMicroTuftScratch(total);
  const { yBuf, tmp3, ySmall, tmp5, yWide } = bufs;

  for (let i = 0; i < total; i++) {
    const idx = i * 3;
    yBuf[i] = 0.299 * rgb[idx] + 0.587 * rgb[idx + 1] + 0.114 * rgb[idx + 2];
  }

  // Resolution-adaptive rounded circular scale: 1px at <=420p, 2px at 720p-1080p, 3px at 1440p+
  const step = Math.max(1, Math.min(4, Math.round(Math.min(width, height) / 420)));
  const step2 = step * 2;
  const step3 = step * 3;

  // Horizontal pass: 3-tap small inner disc & 7-tap outer ring Gaussian
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const xm3 = x >= step3 ? x - step3 : 0;
      const xm2 = x >= step2 ? x - step2 : 0;
      const xm1 = x >= step ? x - step : 0;
      const xp1 = x + step < width ? x + step : width - 1;
      const xp2 = x + step2 < width ? x + step2 : width - 1;
      const xp3 = x + step3 < width ? x + step3 : width - 1;

      const v0 = yBuf[row + x];
      const vm1 = yBuf[row + xm1];
      const vp1 = yBuf[row + xp1];
      tmp3[row + x] = (vm1 + 2 * v0 + vp1) * 0.25;
      tmp5[row + x] =
        (yBuf[row + xm3] +
          6 * yBuf[row + xm2] +
          15 * vm1 +
          20 * v0 +
          15 * vp1 +
          6 * yBuf[row + xp2] +
          yBuf[row + xp3]) *
        0.015625;
    }
  }

  const baseRichTexGain = (1.35 + s * 1.95) * multTexGain;
  const contourBandGain = (1.15 + s * 1.65) * multEdgeGain;
  const fineGain = (0.85 + s * 1.05) * multFine;
  const texAllowMax = Math.min(22, 13.5 * multClamp);
  const contourAllowMax = Math.min(4.8, 2.8 * multClamp);
  const texEdgeStart = 30 * (1 + (mult - 1) * 0.04);
  const texEdgeEnd = texEdgeStart + 18;
  const contourEdgeStart = 20;
  const contourEdgeEnd = 34;

  for (let y = 0; y < height; y++) {
    const ym3 = (y >= step3 ? y - step3 : 0) * width;
    const ym2 = (y >= step2 ? y - step2 : 0) * width;
    const ym1 = (y >= step ? y - step : 0) * width;
    const y0 = y * width;
    const yp1 = (y + step < height ? y + step : height - 1) * width;
    const yp2 = (y + step2 < height ? y + step2 : height - 1) * width;
    const yp3 = (y + step3 < height ? y + step3 : height - 1) * width;
    const ym1One = (y > 0 ? y - 1 : 0) * width;
    const yp1One = (y + 1 < height ? y + 1 : height - 1) * width;

    for (let x = 0; x < width; x++) {
      const i = y0 + x;
      const ys = (tmp3[ym1 + x] + 2 * tmp3[i] + tmp3[yp1 + x]) * 0.25;
      const yw =
        (tmp5[ym3 + x] +
          6 * tmp5[ym2 + x] +
          15 * tmp5[ym1 + x] +
          20 * tmp5[i] +
          15 * tmp5[yp1 + x] +
          6 * tmp5[yp2 + x] +
          tmp5[yp3 + x]) *
        0.015625;
      ySmall[i] = ys;
      yWide[i] = yw;

      const bandTuft = ys - yw;
      const fineEdge = yBuf[i] - ys;
      const absBand = bandTuft < 0 ? -bandTuft : bandTuft;
      const absFine = fineEdge < 0 ? -fineEdge : fineEdge;
      const activity = absBand + absFine;
      const yC = yBuf[i];

      const xm1One = x > 0 ? x - 1 : 0;
      const xp1One = x + 1 < width ? x + 1 : width - 1;
      const yL1 = yBuf[y0 + xm1One];
      const yR1 = yBuf[y0 + xp1One];
      const yT1 = yBuf[ym1One + x];
      const yB1 = yBuf[yp1One + x];
      let min3 = yC;
      let max3 = yC;
      if (yL1 < min3) min3 = yL1;
      else if (yL1 > max3) max3 = yL1;
      if (yR1 < min3) min3 = yR1;
      else if (yR1 > max3) max3 = yR1;
      if (yT1 < min3) min3 = yT1;
      else if (yT1 > max3) max3 = yT1;
      if (yB1 < min3) min3 = yB1;
      else if (yB1 > max3) max3 = yB1;
      const localRange3 = max3 - min3;

      const idxPix = i * 3;
      const r0 = rgb[idxPix];
      const g0 = rgb[idxPix + 1];
      const b0 = rgb[idxPix + 2];
      const isGreenTurf = g0 > r0 + 8 && g0 > b0 + 6 && yC >= 22 && yC <= 215;

      // Protect smooth anime cel-shaded flat fills & faint H.264 compression ripples from synthetic grain,
      // while recovering individually separated rounded tufts when real grass detail is softly blurred/missing
      const isSoftMissingGrass =
        isGreenTurf &&
        activity < 1.55 &&
        localRange3 >= 0.35 &&
        localRange3 < 4.2 &&
        Math.abs(yL1 - yR1) + Math.abs(yT1 - yB1) >= 0.35;

      if (activity < 1.55 && localRange3 < 4.2 && !isSoftMissingGrass) continue;
      if (yC < 18 && absFine < 5.5) continue;

      const xm3 = x >= step3 ? x - step3 : 0;
      const xp3 = x + step3 < width ? x + step3 : width - 1;
      const minW = Math.min(min3, yBuf[y0 + xm3], yBuf[y0 + xp3], yBuf[ym3 + x], yBuf[yp3 + x]);
      const maxW = Math.max(max3, yBuf[y0 + xm3], yBuf[y0 + xp3], yBuf[ym3 + x], yBuf[yp3 + x]);
      const edgeJump = maxW - minW;
      if (isSoftMissingGrass && edgeJump >= 26) continue;

      // Nyquist checkerboard aliasing detector: suppress 1px camera/pan shimmer rather than amplifying it
      const crossAvg = 0.25 * (yL1 + yR1 + yT1 + yB1);
      const nyquistChecker = Math.abs(yC - crossAvg);
      const nyquistDamp =
        nyquistChecker > 2.2 * (absBand + 0.9) && absFine > 1.2 * absBand + 2.0 ? 0.06 : 1.0;

      // Organic distributed surface texture (foliage, grass, hair, fabric, stone, skin grain)
      // vs sharp stark contours/typography (high edgeJump relative to mid-band energy)
      const isOrganicTexture =
        absBand >= 0.85 &&
        localRange3 >= 4.0 &&
        edgeJump < 32 &&
        nyquistDamp > 0.5;

      let rawDeltaY: number;
      if (isSoftMissingGrass) {
        const waveShift = turfWavePhase !== undefined ? Math.sin(turfWavePhase + y * 0.05) * 0.38 : 0;
        const gx = x * 0.42 + waveShift;
        const gy = y * 0.46;
        const lobeC = smoothValueNoise2D(gx, gy);
        const lobeAvg =
          0.25 *
          (smoothValueNoise2D(gx - 0.85, gy) +
            smoothValueNoise2D(gx + 0.85, gy) +
            smoothValueNoise2D(gx, gy - 0.85) +
            smoothValueNoise2D(gx, gy + 0.85));
        const bladeWave = turfWavePhase !== undefined ? 0.9 + 0.16 * Math.sin(turfWavePhase + x * 0.04) : 1.0;
        rawDeltaY = (lobeC - lobeAvg) * (4.8 + s * 4.2) * multTexGain * bladeWave + bandTuft * 1.45;
      } else {
        const smoothGate = isOrganicTexture
          ? (activity < 2.2 ? Math.max(0.2, (activity - 0.85) / 1.35) : 1.0)
          : (activity < 2.85 ? Math.max(0.15, (activity - 1.35) / 1.50) : 1.0);
        const shadowFade =
          !isOrganicTexture && absFine < 5.5 && yC < 38 ? Math.max(0, (yC - 18) / 20) : 1.0;
        // Prevent bright specular clipping/white dot sparks on dark hair & bright rim highlights
        const highlightGuard = yC > 218 || (min3 < 28 && max3 > 175) ? 0.45 : 1.0;
        const stepGuard = absBand > 14 ? Math.max(0.28, 1 - (absBand - 14) / 28) : 1.0;
        const softTextureBoost =
          isOrganicTexture && absBand > 0.85 && absBand < 15
            ? (2.65 * s * multTexGain) / (1 + absBand * 0.22)
            : 0;
        const effBandGain =
          (isOrganicTexture ? baseRichTexGain : contourBandGain) * stepGuard + softTextureBoost;

        // Material clarity: distinguish lush separated turf (with optional gentle motion sway)
        // vs matte cotton weave vs flowing silk sheen on cloth/garments
        const isSilkSheen = isOrganicTexture && !isGreenTurf && (localRange3 >= 14.5 || (yC >= 128 && absBand >= 3.0));
        const isCottonWeave = isOrganicTexture && !isGreenTurf && !isSilkSheen;
        const turfWaveMod =
          isGreenTurf && turfWavePhase !== undefined
            ? 0.92 + 0.14 * Math.sin(turfWavePhase + y * 0.06 + x * 0.03)
            : 1.0;
        const clothBandWeight = isSilkSheen ? 1.14 : isCottonWeave ? 1.04 : 1.0;
        const clothFineWeight = isSilkSheen ? 0.68 : isCottonWeave ? 1.12 : 1.0;

        rawDeltaY =
          nyquistDamp *
          smoothGate *
          shadowFade *
          highlightGuard *
          (effBandGain * bandTuft * turfWaveMod * clothBandWeight +
            fineGain * stepGuard * fineEdge * clothFineWeight);
      }

      const overshootAllow =
        (yC > 220 || (min3 < 30 && max3 > 175) ? 0 : nyquistDamp) *
        (isOrganicTexture
          ? edgeJump <= texEdgeStart
            ? texAllowMax
            : edgeJump >= texEdgeEnd
              ? 0
              : texAllowMax * (1 - (edgeJump - texEdgeStart) / 18)
          : edgeJump <= contourEdgeStart
            ? contourAllowMax
            : edgeJump >= contourEdgeEnd
              ? 0
              : contourAllowMax * (1 - (edgeJump - contourEdgeStart) / 14));
      const minBound = min3 - overshootAllow - yC;
      const maxBound = max3 + overshootAllow - yC;
      if (rawDeltaY < minBound) rawDeltaY = minBound;
      else if (rawDeltaY > maxBound) rawDeltaY = maxBound;

      const deltaY = softClampResidual(rawDeltaY, Math.min(52, 40 * multClamp));
      if (deltaY > -0.15 && deltaY < 0.15) continue;

      const idx = i * 3;
      const minCh = r0 < g0 ? (r0 < b0 ? r0 : b0) : (g0 < b0 ? g0 : b0);
      const maxCh = r0 > g0 ? (r0 > b0 ? r0 : b0) : (g0 > b0 ? g0 : b0);
      const safeDelta = deltaY >= 0 ? Math.min(deltaY, 255 - maxCh) : Math.max(deltaY, -minCh);

      const r = (r0 + safeDelta + 0.5) | 0;
      const g = (g0 + safeDelta + 0.5) | 0;
      const b = (b0 + safeDelta + 0.5) | 0;
      rgb[idx] = r < 0 ? 0 : r > 255 ? 255 : r;
      rgb[idx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      rgb[idx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  }

  applyExactLumaLockInPlace(rgb, origMeanY);
}

/**
 * 4-Axis Directional Contour, Typography & Distant-Detail Reconstructor
 * (strictly per-frame Y-only, 100% hue-locked, zero ghosting, zero color halos):
 * - Computes 4-axis tangent/normal edge orientation (0°, 90°, 45°, 135°) & anisotropy.
 * - On typography, curved glyph strokes, and anime lineart (high anisotropy): smoothly heals
 *   diagonal/curved staircase jaggies along the stroke tangent while crisping cross-stroke edges
 *   strictly within local [min3, max3] bounds (0 overshoot halo on text edges).
 * - On isotropic distant figures/subjects/eyelashes: applies Nyquist-shimmer-guarded dual-band clarity.
 */
export function enhanceDistantSubjectsInPlace(
  rgb: Uint8Array,
  width: number,
  height: number,
  strength01: number,
  scratch?: MicroTuftScratchBuffers,
  multiplier = 1,
): void {
  const s = Math.max(0, Math.min(1, strength01));
  if (s <= 0.02 || width < 8 || height < 8) return;

  const mult = Math.max(1, Math.min(5, Number(multiplier) || 1));
  const multGain = 1 + (mult - 1) * 0.14;
  const multClamp = 1 + (mult - 1) * 0.12;

  const total = width * height;
  const bufs =
    scratch && typeof scratch === 'object' && scratch.yBuf && scratch.yBuf.length >= total
      ? scratch
      : createMicroTuftScratch(total);
  const { yBuf } = bufs;

  for (let i = 0; i < total; i++) {
    const idx = i * 3;
    yBuf[i] = 0.299 * rgb[idx] + 0.587 * rgb[idx + 1] + 0.114 * rgb[idx + 2];
  }

  const microGain = (0.64 + s * 0.90) * multGain;
  const strokeGain = (0.38 + s * 0.56) * multGain;
  const allowBase = Math.min(2.4, 1.45 * s * multClamp);

  for (let y = 1; y < height - 1; y++) {
    const rowM2 = (y >= 2 ? y - 2 : 0) * width;
    const rowM1 = (y - 1) * width;
    const row0 = y * width;
    const rowP1 = (y + 1) * width;
    const rowP2 = (y + 2 < height ? y + 2 : height - 1) * width;

    for (let x = 1; x < width - 1; x++) {
      const i = row0 + x;
      const yC = yBuf[i];
      const yL = yBuf[row0 + x - 1];
      const yR = yBuf[row0 + x + 1];
      const yT = yBuf[rowM1 + x];
      const yB = yBuf[rowP1 + x];
      const yTL = yBuf[rowM1 + x - 1];
      const yTR = yBuf[rowM1 + x + 1];
      const yBL = yBuf[rowP1 + x - 1];
      const yBR = yBuf[rowP1 + x + 1];

      const yLocal3 =
        (4 * yC + 2 * (yL + yR + yT + yB) + (yTL + yTR + yBL + yBR)) * 0.0625;
      const xm2 = x >= 2 ? x - 2 : 0;
      const xp2 = x + 2 < width ? x + 2 : width - 1;
      const yLocal5 =
        (yLocal3 + 0.25 * (yBuf[row0 + xm2] + yBuf[row0 + xp2] + yBuf[rowM2 + x] + yBuf[rowP2 + x])) * 0.5;

      const fineDetail = yC - yLocal3;
      const strokeDetail = yLocal3 - yLocal5;
      const absFine = fineDetail < 0 ? -fineDetail : fineDetail;
      const absStroke = strokeDetail < 0 ? -strokeDetail : strokeDetail;

      // 4-axis tangent & perpendicular normal pairs
      const n0 = Math.abs(yT - yB); // Horizontal stroke -> vertical normal
      const t0 = Math.abs(yL - yR);
      const n90 = t0; // Vertical stroke -> horizontal normal
      const t90 = n0;
      const n45 = Math.abs(yBR - yTL); // Diagonal '/' stroke -> '\' normal
      const t45 = Math.abs(yBL - yTR);
      const n135 = t45; // Diagonal '\' stroke -> '/' normal
      const t135 = n45;

      let bestNorm = n0;
      let bestTan = t0;
      let yNorm1 = yT;
      let yNorm2 = yB;
      let yTan1 = yL;
      let yTan2 = yR;

      if (n90 > bestNorm) {
        bestNorm = n90;
        bestTan = t90;
        yNorm1 = yL;
        yNorm2 = yR;
        yTan1 = yT;
        yTan2 = yB;
      }
      if (n45 > bestNorm) {
        bestNorm = n45;
        bestTan = t45;
        yNorm1 = yTL;
        yNorm2 = yBR;
        yTan1 = yBL;
        yTan2 = yTR;
      }
      if (n135 > bestNorm) {
        bestNorm = n135;
        bestTan = t135;
        yNorm1 = yTR;
        yNorm2 = yBL;
        yTan1 = yTL;
        yTan2 = yBR;
      }

      let min3 = yC;
      let max3 = yC;
      const neighbors = [yL, yR, yT, yB, yTL, yTR, yBL, yBR];
      for (let k = 0; k < 8; k++) {
        const nv = neighbors[k];
        if (nv < min3) min3 = nv;
        else if (nv > max3) max3 = nv;
      }
      const edgeJump = max3 - min3;

      const activity = absFine + absStroke * 0.7;
      if (absFine < 1.0 && absStroke < 1.35 && edgeJump < 8) continue;
      if (yC < 18 && absFine < 4.5 && edgeJump < 14) continue;

      // Nyquist shimmer guard: suppress 1px isolated flicker while preserving true edges & typography
      const crossAvg = 0.25 * (yL + yR + yT + yB);
      const nyquistChecker = Math.abs(yC - crossAvg);
      const aniso = (bestNorm - bestTan) / (bestNorm + bestTan + 2.5);
      const isDirectionalStroke = aniso >= 0.34 && edgeJump >= 10;
      const nyquistDamp =
        !isDirectionalStroke && nyquistChecker > 2.35 * (absStroke + 0.85) ? 0.08 : 1.0;

      let rawDeltaY: number;
      let overshootAllow: number;

      if (isDirectionalStroke) {
        // Typography / curved strokes / anime outlines: heal jaggies along tangent, sharpen across normal
        const yTanAvg = 0.5 * (yTan1 + yTan2);
        const yNormAvg = 0.5 * (yNorm1 + yNorm2);
        const tangentSmooth = 0.26 * aniso * (yTanAvg - yC);
        const normalCrisp = (0.72 + 0.68 * s) * multGain * (yC - yNormAvg) + strokeGain * 1.15 * strokeDetail;
        rawDeltaY = tangentSmooth + normalCrisp;
        // Strictly bound strong text/lineart inside [min3, max3] (0 halo ringing)
        overshootAllow = edgeJump >= 14 ? 0 : allowBase * 0.45 * (1 - edgeJump / 14);
      } else {
        const shadowFade = absFine < 4.5 && yC < 38 ? Math.max(0, (yC - 18) / 20) : 1.0;
        const gate = activity < 2.6 ? Math.max(0.15, (activity - 1.0) / 1.60) : 1.0;
        rawDeltaY = nyquistDamp * gate * shadowFade * (microGain * fineDetail + strokeGain * strokeDetail);
        overshootAllow =
          edgeJump <= 14
            ? allowBase
            : edgeJump >= 34
              ? 0
              : allowBase * (1 - (edgeJump - 14) / 20);
      }

      const minBound = min3 - overshootAllow - yC;
      const maxBound = max3 + overshootAllow - yC;
      if (rawDeltaY < minBound) rawDeltaY = minBound;
      else if (rawDeltaY > maxBound) rawDeltaY = maxBound;

      const deltaY = softClampResidual(rawDeltaY, Math.min(26, 20 * multClamp));
      if (deltaY > -0.15 && deltaY < 0.15) continue;

      const idx = i * 3;
      const [rOut, gOut, bOut] = addLumaHueSafe(rgb[idx], rgb[idx + 1], rgb[idx + 2], deltaY);
      rgb[idx] = rOut;
      rgb[idx + 1] = gOut;
      rgb[idx + 2] = bOut;
    }
  }
}

/**
 * Per-frame directional motion deblur & anisotropic contour tightening (strictly Y-only, 0% temporal ghosting, 0% color shift):
 * - Tightens blurred/smeared moving edges perpendicularly across their dominant normal without multi-frame trail blending.
 * - Smooths staircase jaggies gently along the contour tangent for crisp anime linework, typography, sports edges, and film detail.
 * - Strictly clamped inside local neighborhood bounds so bright/dark overshoot halos never form.
 */
export function deblurMotionContoursInPlace(
  rgb: Uint8Array,
  width: number,
  height: number,
  deblur01: number,
  scratch?: MicroTuftScratchBuffers,
  multiplier = 1,
): void {
  const d = Math.max(0, Math.min(1, deblur01));
  if (d <= 0.03 || width < 8 || height < 8) return;

  const mult = Math.max(1, Math.min(5, Number(multiplier) || 1));
  const total = width * height;
  const bufs =
    scratch && typeof scratch === 'object' && scratch.yBuf && scratch.yBuf.length >= total
      ? scratch
      : createMicroTuftScratch(total);
  const { yBuf } = bufs;

  for (let i = 0; i < total; i++) {
    const idx = i * 3;
    yBuf[i] = 0.299 * rgb[idx] + 0.587 * rgb[idx + 1] + 0.114 * rgb[idx + 2];
  }

  const normalTightenGain = (0.28 + d * 0.62) * (1 + (mult - 1) * 0.08);
  const shockAmp = (1.6 + d * 3.4) * (1 + (mult - 1) * 0.07);

  for (let y = 1; y < height - 1; y++) {
    const rowM1 = (y - 1) * width;
    const row0 = y * width;
    const rowP1 = (y + 1) * width;

    for (let x = 1; x < width - 1; x++) {
      const i = row0 + x;
      const yC = yBuf[i];
      const yL = yBuf[row0 + x - 1];
      const yR = yBuf[row0 + x + 1];
      const yT = yBuf[rowM1 + x];
      const yB = yBuf[rowP1 + x];
      const yTL = yBuf[rowM1 + x - 1];
      const yTR = yBuf[rowM1 + x + 1];
      const yBL = yBuf[rowP1 + x - 1];
      const yBR = yBuf[rowP1 + x + 1];

      const n0 = Math.abs(yT - yB);
      const t0 = Math.abs(yL - yR);
      const n90 = t0;
      const t90 = n0;
      const n45 = Math.abs(yBR - yTL);
      const t45 = Math.abs(yBL - yTR);
      const n135 = t45;
      const t135 = n45;

      let bestNorm = n0;
      let bestTan = t0;
      let dx = 0;
      let dy = 1;
      let yNorm1 = yT;
      let yNorm2 = yB;
      let yTan1 = yL;
      let yTan2 = yR;

      if (n90 > bestNorm) {
        bestNorm = n90;
        bestTan = t90;
        dx = 1;
        dy = 0;
        yNorm1 = yL;
        yNorm2 = yR;
        yTan1 = yT;
        yTan2 = yB;
      }
      if (n45 > bestNorm) {
        bestNorm = n45;
        bestTan = t45;
        dx = 1;
        dy = 1;
        yNorm1 = yTL;
        yNorm2 = yBR;
        yTan1 = yBL;
        yTan2 = yTR;
      }
      if (n135 > bestNorm) {
        bestNorm = n135;
        bestTan = t135;
        dx = -1;
        dy = 1;
        yNorm1 = yTR;
        yNorm2 = yBL;
        yTan1 = yTL;
        yTan2 = yBR;
      }

      const aniso = (bestNorm - bestTan) / (bestNorm + bestTan + 3.0);
      if (bestNorm < 5.5 || aniso < 0.20) continue;

      let min3 = yC;
      let max3 = yC;
      const nbs = [yL, yR, yT, yB, yTL, yTR, yBL, yBR];
      for (let k = 0; k < 8; k++) {
        const nv = nbs[k];
        if (nv < min3) min3 = nv;
        else if (nv > max3) max3 = nv;
      }
      const edgeJump = max3 - min3;
      if (edgeJump < 7) continue;

      const yNormAvg = 0.5 * (yNorm1 + yNorm2);
      const yTanAvg = 0.5 * (yTan1 + yTan2);
      const normDiff = yC - yNormAvg;

      // For monotonic motion-blurred edge ramps (where 2nd derivative is zero inside the ramp),
      // compare against outer-2 normal neighbors so dark-side ramp pixels tighten darker & light-side tighten brighter.
      let rampSignal = 0;
      if ((yNorm1 - yC) * (yNorm2 - yC) <= 0.25) {
        const xm2 = x - dx * 2;
        const ym2 = y - dy * 2;
        const xp2 = x + dx * 2;
        const yp2 = y + dy * 2;
        const yOuter1 =
          yBuf[Math.max(0, Math.min(height - 1, ym2)) * width + Math.max(0, Math.min(width - 1, xm2))];
        const yOuter2 =
          yBuf[Math.max(0, Math.min(height - 1, yp2)) * width + Math.max(0, Math.min(width - 1, xp2))];
        rampSignal = (yC - 0.5 * (yOuter1 + yOuter2)) * 0.72;
      }

      const combinedDiff = normDiff + rampSignal;
      const shockStep =
        Math.abs(combinedDiff) >= 1.0
          ? (combinedDiff > 0 ? 1 : -1) * Math.min(shockAmp, Math.abs(combinedDiff) * 0.55) * aniso
          : 0;
      const tanHeal = 0.16 * aniso * (yTanAvg - yC);
      let rawDeltaY = aniso * (normalTightenGain * combinedDiff + shockStep) + tanHeal;

      const margin = edgeJump >= 22 ? 0.25 : 0.9 * (1 - (edgeJump - 7) / 15);
      const minBound = min3 - Math.max(0.25, margin) - yC;
      const maxBound = max3 + Math.max(0.25, margin) - yC;
      if (rawDeltaY < minBound) rawDeltaY = minBound;
      else if (rawDeltaY > maxBound) rawDeltaY = maxBound;

      const deltaY = softClampResidual(rawDeltaY, 18);
      if (deltaY > -0.15 && deltaY < 0.15) continue;

      const idx = i * 3;
      const [rOut, gOut, bOut] = addLumaHueSafe(rgb[idx], rgb[idx + 1], rgb[idx + 2], deltaY);
      rgb[idx] = rOut;
      rgb[idx + 1] = gOut;
      rgb[idx + 2] = bOut;
    }
  }
}

/**
 * Transfers NomosUni 2x neural detail reconstruction onto a target-resolution frame
 * strictly via pure luminance delta (0.00 hue/saturation shift),
 * then applies uniform isotropic rounded micro-tuft enhancement + directional motion deblur + optional text/eyelashes/distant-subjects micro-clarity.
 */
export function applyNomosDetailSynthesisToFrame(params: {
  baseRgb: Uint8Array;
  baseW: number;
  baseH: number;
  workRgb: Uint8Array;
  workW: number;
  workH: number;
  nomos2xRgb: Uint8Array;
  strength01: number;
  multiplier?: number;
  deblurStrength01?: number;
  distantSubjectsEnabled?: boolean;
  distantSubjectsStrength01?: number;
  scratch?: MicroTuftScratchBuffers;
  frameIndex?: number;
  turfWavePhase?: number;
}): Uint8Array {
  const out2xW = params.workW * 2;
  const out2xH = params.workH * 2;
  const frameIdx = params.frameIndex ?? 0;
  const mult = Math.max(1, Math.min(5, Number(params.multiplier ?? 1) || 1));
  const effDeblur = Math.max(
    params.deblurStrength01 ?? 0.22,
    params.distantSubjectsEnabled ? 0.35 : 0,
  );

  if (out2xW === params.baseW && out2xH === params.baseH) {
    const res = blendNomosSceneWithLumaMatch({
      baseRgb: params.baseRgb,
      nomosRgb: params.nomos2xRgb,
      strength01: params.strength01,
      multiplier: mult,
      width: params.baseW,
      height: params.baseH,
    });
    enhanceUniformSceneMicroTuftsInPlace(
      res,
      params.baseW,
      params.baseH,
      params.strength01,
      params.scratch,
      frameIdx,
      mult,
      params.turfWavePhase,
    );
    if (effDeblur > 0.04) {
      deblurMotionContoursInPlace(
        res,
        params.baseW,
        params.baseH,
        effDeblur,
        params.scratch,
        mult,
      );
    }
    if (params.distantSubjectsEnabled && (params.distantSubjectsStrength01 ?? 0) > 0) {
      enhanceDistantSubjectsInPlace(
        res,
        params.baseW,
        params.baseH,
        params.distantSubjectsStrength01!,
        params.scratch,
        mult,
      );
    }
    return res;
  }

  const workUp2x = resizeRgbBicubic(
    params.workRgb,
    params.workW,
    params.workH,
    out2xW,
    out2xH,
  );
  const blended2x = blendNomosSceneWithLumaMatch({
    baseRgb: workUp2x,
    nomosRgb: params.nomos2xRgb,
    strength01: params.strength01,
    multiplier: mult,
  });

  const baseMeanY = measureMeanLumaSampled(params.baseRgb);
  const clampedStrength = Math.max(0, Math.min(1, params.strength01));
  const alpha = Math.max(0.66, Math.min(0.94, 0.66 + clampedStrength * 0.28));
  const multDetail = 1 + (mult - 1) * 0.11;
  const multSoft = 1 + (mult - 1) * 0.12;
  const detailGain = (1.38 + clampedStrength * 1.05) * multDetail;
  const out = new Uint8Array(params.baseW * params.baseH * 3);
  const xRatio = out2xW / params.baseW;
  const yRatio = out2xH / params.baseH;

  for (let y = 0; y < params.baseH; y++) {
    const sy = Math.max(0, Math.min(out2xH - 1, (y + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(out2xH - 1, y0 + 1);
    const fy = sy - y0;
    const invFy = 1 - fy;

    for (let x = 0; x < params.baseW; x++) {
      const sx = Math.max(0, Math.min(out2xW - 1, (x + 0.5) * xRatio - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(out2xW - 1, x0 + 1);
      const fx = sx - x0;
      const invFx = 1 - fx;

      const w00 = invFx * invFy;
      const w10 = fx * invFy;
      const w01 = invFx * fy;
      const w11 = fx * fy;

      const i00 = (y0 * out2xW + x0) * 3;
      const i10 = (y0 * out2xW + x1) * 3;
      const i01 = (y1 * out2xW + x0) * 3;
      const i11 = (y1 * out2xW + x1) * 3;
      const dIdx = (y * params.baseW + x) * 3;

      const dR =
        (blended2x[i00] - workUp2x[i00]) * w00 +
        (blended2x[i10] - workUp2x[i10]) * w10 +
        (blended2x[i01] - workUp2x[i01]) * w01 +
        (blended2x[i11] - workUp2x[i11]) * w11;
      const dG =
        (blended2x[i00 + 1] - workUp2x[i00 + 1]) * w00 +
        (blended2x[i10 + 1] - workUp2x[i10 + 1]) * w10 +
        (blended2x[i01 + 1] - workUp2x[i01 + 1]) * w01 +
        (blended2x[i11 + 1] - workUp2x[i11 + 1]) * w11;
      const dB =
        (blended2x[i00 + 2] - workUp2x[i00 + 2]) * w00 +
        (blended2x[i10 + 2] - workUp2x[i10 + 2]) * w10 +
        (blended2x[i01 + 2] - workUp2x[i01 + 2]) * w01 +
        (blended2x[i11 + 2] - workUp2x[i11 + 2]) * w11;

      // Project strictly pure luminance residual with boosted neural detail gain (0.00 color drift)
      let dY = softClampResidual(alpha * detailGain * (0.299 * dR + 0.587 * dG + 0.114 * dB), 58 * multSoft);
      const r0 = params.baseRgb[dIdx];
      const g0 = params.baseRgb[dIdx + 1];
      const b0 = params.baseRgb[dIdx + 2];
      if (x > 0 && x < params.baseW - 1 && y > 0 && y < params.baseH - 1) {
        const yB0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
        const iL = dIdx - 3;
        const iR = dIdx + 3;
        const iT = dIdx - params.baseW * 3;
        const iB = dIdx + params.baseW * 3;
        const yL = 0.299 * params.baseRgb[iL] + 0.587 * params.baseRgb[iL + 1] + 0.114 * params.baseRgb[iL + 2];
        const yR = 0.299 * params.baseRgb[iR] + 0.587 * params.baseRgb[iR + 1] + 0.114 * params.baseRgb[iR + 2];
        const yT = 0.299 * params.baseRgb[iT] + 0.587 * params.baseRgb[iT + 1] + 0.114 * params.baseRgb[iT + 2];
        const yB = 0.299 * params.baseRgb[iB] + 0.587 * params.baseRgb[iB + 1] + 0.114 * params.baseRgb[iB + 2];
        const minN = Math.min(yB0, yL, yR, yT, yB);
        const maxN = Math.max(yB0, yL, yR, yT, yB);
        const jump = maxN - minN;
        if (jump >= 24) {
          const allow = jump >= 44 ? 1.5 : 1.5 + ((44 - jump) / 20) * 6.5;
          const lo = minN - allow - yB0;
          const hi = maxN + allow - yB0;
          if (dY < lo) dY = lo;
          else if (dY > hi) dY = hi;
        }
      }
      const [rOut, gOut, bOut] = addLumaHueSafe(r0, g0, b0, dY);
      out[dIdx] = rOut;
      out[dIdx + 1] = gOut;
      out[dIdx + 2] = bOut;
    }
  }

  enhanceUniformSceneMicroTuftsInPlace(
    out,
    params.baseW,
    params.baseH,
    params.strength01,
    params.scratch,
    frameIdx,
    mult,
    params.turfWavePhase,
  );
  if (effDeblur > 0.04) {
    deblurMotionContoursInPlace(
      out,
      params.baseW,
      params.baseH,
      effDeblur,
      params.scratch,
      mult,
    );
  }
  if (params.distantSubjectsEnabled && (params.distantSubjectsStrength01 ?? 0) > 0) {
    enhanceDistantSubjectsInPlace(
      out,
      params.baseW,
      params.baseH,
      params.distantSubjectsStrength01!,
      params.scratch,
      mult,
    );
  }
  applyExactLumaLockInPlace(out, baseMeanY);
  return out;
}

async function runNomos2xOnRgb(
  nomosSession: ortTypes.InferenceSession,
  rgb: Uint8Array,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const ort = await getOrt();
  const plane = width * height;
  const tensorData = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    tensorData[i] = rgb[i * 3] / 255.0;
    tensorData[plane + i] = rgb[i * 3 + 1] / 255.0;
    tensorData[2 * plane + i] = rgb[i * 3 + 2] / 255.0;
  }

  const outMap = await nomosSession.run({
    [nomosSession.inputNames[0]]: new ort.Tensor('float32', tensorData, [
      1,
      3,
      height,
      width,
    ]),
  });

  const outW = width * 2;
  const outH = height * 2;
  const outPlane = outW * outH;
  const outTensor = outMap[nomosSession.outputNames[0]].data as Float32Array;
  const outRgb = new Uint8Array(outPlane * 3);

  for (let i = 0; i < outPlane; i++) {
    const r = Math.max(0, Math.min(1, outTensor[i]));
    const g = Math.max(0, Math.min(1, outTensor[outPlane + i]));
    const b = Math.max(0, Math.min(1, outTensor[2 * outPlane + i]));
    outRgb[i * 3] = Math.round(r * 255);
    outRgb[i * 3 + 1] = Math.round(g * 255);
    outRgb[i * 3 + 2] = Math.round(b * 255);
  }
  return outRgb;
}

/**
 * Convenience helper for single-image full-scene + face restoration verification.
 */
export async function restoreFacesInImageFile(params: {
  inputImagePath: string;
  outputImagePath: string;
  width: number;
  height: number;
  strength01: number;
  microDotsStrengthPct?: number;
  restoreFullScene?: boolean;
}): Promise<{ restoredFaces: number; outputWidth: number; outputHeight: number }> {
  const { nomosSession } = await getSessions();
  const ffmpegBin = resolveFfmpegPath();
  const { stdout } = await execFileAsync(
    ffmpegBin,
    [
      '-i',
      params.inputImagePath,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-v',
      'error',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 },
  );

  let rgb: Uint8Array = new Uint8Array(stdout);
  let outW = params.width;
  let outH = params.height;

  if (params.restoreFullScene) {
    const dims = computeNomosWorkDimensions(params.width, params.height, 1, params.width * 2);
    const workRgb = resizeRgbAreaBicubic(
      rgb,
      params.width,
      params.height,
      dims.workW,
      dims.workH,
    );
    const nomos2xRgb = await runNomos2xOnRgb(nomosSession, workRgb, dims.workW, dims.workH);
    const baseRgb = resizeRgbAreaBicubic(rgb, params.width, params.height, dims.pipeW, dims.pipeH);
    rgb = applyNomosDetailSynthesisToFrame({
      baseRgb,
      baseW: dims.pipeW,
      baseH: dims.pipeH,
      workRgb,
      workW: dims.workW,
      workH: dims.workH,
      nomos2xRgb,
      strength01: params.strength01,
    });
    outW = dims.pipeW;
    outH = dims.pipeH;
  }

  const res = await restoreFacesInRgbFrame({
    rgb,
    width: outW,
    height: outH,
    strength01: params.strength01,
    microDotsStrengthPct: params.microDotsStrengthPct,
    runDetector: true,
    runGpen: true,
  });

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(
      ffmpegBin,
      [
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        `${outW}x${outH}`,
        '-i',
        'pipe:0',
        params.outputImagePath,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let stderr = '';
    proc.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg image write failed: ${stderr}`));
    });
    proc.stdin.end(Buffer.from(rgb));
  });

  return { restoredFaces: res.restoredCount, outputWidth: outW, outputHeight: outH };
}

/**
 * Detects inter-frame motion strictly inside cached face bounding boxes so moving heads/faces
 * trigger immediate RetinaFace re-tracking + GPEN redrawing instead of leaving stale ghost boxes.
 */
export function shouldRefreshMovingFaces(
  prevRgb: Uint8Array,
  currRgb: Uint8Array,
  frameW: number,
  frameH: number,
  faces: DetectedFace[],
  scaleToFrameX = 1,
  scaleToFrameY = 1,
  motionThreshold = 2.6,
): boolean {
  if (!faces || faces.length === 0) return false;
  if (prevRgb.length < frameW * frameH * 3 || currRgb.length < frameW * frameH * 3) {
    return true;
  }

  const grid = 8;
  for (let f = 0; f < faces.length; f++) {
    const [bx1, by1, bx2, by2] = faces[f].box;
    const x1 = Math.max(0, Math.min(frameW - 1, Math.floor(bx1 * scaleToFrameX)));
    const y1 = Math.max(0, Math.min(frameH - 1, Math.floor(by1 * scaleToFrameY)));
    const x2 = Math.max(x1 + 1, Math.min(frameW, Math.ceil(bx2 * scaleToFrameX)));
    const y2 = Math.max(y1 + 1, Math.min(frameH, Math.ceil(by2 * scaleToFrameY)));

    const bw = x2 - x1;
    const bh = y2 - y1;
    let diffSum = 0;
    let samples = 0;

    for (let gy = 0; gy < grid; gy++) {
      const sy = Math.min(frameH - 1, y1 + Math.floor(((gy + 0.5) / grid) * bh));
      const rowOff = sy * frameW;
      for (let gx = 0; gx < grid; gx++) {
        const sx = Math.min(frameW - 1, x1 + Math.floor(((gx + 0.5) / grid) * bw));
        const idx = (rowOff + sx) * 3;
        diffSum +=
          (Math.abs(prevRgb[idx] - currRgb[idx]) +
            Math.abs(prevRgb[idx + 1] - currRgb[idx + 1]) +
            Math.abs(prevRgb[idx + 2] - currRgb[idx + 2])) /
          3;
        samples++;
      }
    }

    if (samples > 0 && diffSum / samples >= motionThreshold) {
      return true;
    }
  }

  return false;
}

function computeSampledFrameMeanDiff(prevRgb: Uint8Array, currRgb: Uint8Array): number {
  const len = Math.min(prevRgb.length, currRgb.length);
  if (len < 3) return 0;
  let sum = 0;
  let samples = 0;
  // Prime stride avoids periodic pattern resonance
  for (let i = 0; i + 2 < len; i += 291) {
    sum +=
      (Math.abs(prevRgb[i] - currRgb[i]) +
        Math.abs(prevRgb[i + 1] - currRgb[i + 1]) +
        Math.abs(prevRgb[i + 2] - currRgb[i + 2])) /
      3;
    samples++;
  }
  return samples > 0 ? sum / samples : 0;
}

/**
 * Streams video frames via FFmpeg (rgb24), redraws the ENTIRE scene every frame via
 * NomosUni 2x (reconstructing separated grass blades, distant players, banners/text,
 * and smooth hair without wavy halos), then restores faces via RetinaFace + GPEN-BFR-256,
 * and pipes cleanly into the final Topaz FFmpeg filter/encoder pipeline with audio preserved.
 */
export async function restoreVideoFacesWithTopazEncoder(params: {
  inputVideoPath: string;
  width: number;
  height: number;
  targetOutWidth?: number;
  srcFps: number;
  durationSec: number;
  strength01: number;
  multiplier?: number;
  deblurStrength01?: number;
  microDotsStrengthPct?: number;
  distantSubjectsEnabled?: boolean;
  distantSubjectsStrength01?: number;
  hasAudio: boolean;
  colorMatrix?: 'bt709' | 'bt601';
  colorRange?: 'tv' | 'full';
  preFilterChainBeforeAudio?: string[];
  encoderTailArgs: string[];
  outputVideoPath: string;
  startPct: number;
  endPct: number;
  signal?: AbortSignal;
  onProgress: (pct: number, label: string, etaSec?: number) => void;
}): Promise<{
  facesRestoredCount: number;
  sceneEnhancedFrames: number;
  framesProcessed: number;
}> {
  if (params.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const w = params.width;
  const h = params.height;
  const mult = Math.max(1, Math.min(5, Number(params.multiplier ?? 1) || 1));
  const cfrFps = Number(Math.max(12, Math.min(120, params.srcFps || 30)).toFixed(3));
  const estFrames = Math.max(1, Math.round((params.durationSec || 5) * cfrFps));
  const highDetailMode = Boolean(params.distantSubjectsEnabled || mult >= 3);
  const dims = computeNomosWorkDimensions(w, h, estFrames, params.targetOutWidth, highDetailMode);
  const swsMatrix =
    params.colorMatrix ||
    (w * h >= 1280 * 700 || Math.max(w, h) >= 1280 ? 'bt709' : 'bt601');
  const swsRange = params.colorRange || 'tv';

  // Strictly per-frame face detection + GPEN redraw (stride=1) so moving faces NEVER reuse stale cached patches or trail ghosts
  const gpenKeyStride = 1;
  const detStride = 1;
  const initialEtaSec = Math.max(4, Math.round(estFrames * (params.distantSubjectsEnabled ? 0.18 : 0.14)));

  const { nomosSession } = await getSessions((label) => {
    params.onProgress(params.startPct, label, initialEtaSec);
  });
  if (params.signal?.aborted) {
    throw new Error('Cancelled by user.');
  }
  const ffmpegBin = resolveFfmpegPath();

  params.onProgress(
    params.startPct,
    `Neural Scene (NomosUni 2×) + Face AI initializing (${estFrames} frames)...`,
    initialEtaSec,
  );

  // When pipeW <= srcW, let FFmpeg C++ scale directly before pipe:1 so 4K inputs don't push 25MB/frame raw buffers through Node
  const decW = dims.pipeW <= w ? dims.pipeW : w;
  const decH = dims.pipeH <= h ? dims.pipeH : h;
  const scaleFilter =
    decW !== w || decH !== h
      ? `scale=${decW}:${decH}:in_color_matrix=${swsMatrix}:in_range=${swsRange}:out_range=full:flags=lanczos+accurate_rnd+full_chroma_inp`
      : `scale=in_color_matrix=${swsMatrix}:in_range=${swsRange}:out_range=full:flags=accurate_rnd+full_chroma_inp`;
  // Enforce exact CFR pacing right at decoder output so VFR phone/social clips keep 100% original speed & duration
  const decFilter = `fps=fps=${cfrFps}:round=near,${scaleFilter}`;

  const decoderArgs = [
    '-v',
    'error',
    '-i',
    params.inputVideoPath,
    '-fps_mode',
    'passthrough',
    '-vf',
    decFilter,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    'pipe:1',
  ];

  // Input 0 = full-scene + face restored RGB24 pipe (dims.pipeW x dims.pipeH) at exact matching CFR;
  // Input 1 = original file (audio + sync)
  const encoderInputArgs = [
    '-y',
    '-sws_flags',
    '+accurate_rnd+full_chroma_inp',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-s',
    `${dims.pipeW}x${dims.pipeH}`,
    '-r',
    String(cfrFps),
    '-i',
    'pipe:0',
  ];
  if (params.hasAudio) {
    encoderInputArgs.push('-i', params.inputVideoPath);
  }
  const fullEncoderArgs = [
    ...encoderInputArgs,
    ...(params.preFilterChainBeforeAudio || []),
    '-fps_mode:v:0',
    'cfr',
    ...params.encoderTailArgs,
    params.outputVideoPath,
  ];

  const dec = spawn(ffmpegBin, decoderArgs, {
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const enc = spawn(ffmpegBin, fullEncoderArgs, {
    shell: false,
    stdio: ['pipe', 'ignore', 'pipe'],
  });

  const handleAbort = () => {
    try {
      dec.kill('SIGKILL');
    } catch {
      // ignore
    }
    try {
      enc.kill('SIGKILL');
    } catch {
      // ignore
    }
  };
  if (params.signal) {
    params.signal.addEventListener('abort', handleAbort, { once: true });
  }

  let decStderr = '';
  let encStderr = '';
  let pipeWriteError: Error | null = null;
  dec.stderr.on('data', (c: Buffer) => {
    decStderr = (decStderr + c.toString('utf8')).slice(-3000);
  });
  enc.stderr.on('data', (c: Buffer) => {
    encStderr = (encStderr + c.toString('utf8')).slice(-3000);
  });
  enc.stdin.on('error', (err) => {
    pipeWriteError = err;
  });

  const decExitPromise = once(dec, 'close') as Promise<[number | null]>;
  const encExitPromise = once(enc, 'close') as Promise<[number | null]>;

  const frameByteLength = decW * decH * 3;
  const microTuftScratch = createMicroTuftScratch(dims.pipeW * dims.pipeH);
  let leftover: Buffer = Buffer.alloc(0);
  let prevSrcRgb: Uint8Array | null = null;
  let frameIndex = 0;
  let totalFacesRestored = 0;
  let cachedFaces: DetectedFace[] = [];
  let cachedPatches: Uint8Array[] = [];
  let prevKeyframeFaces: DetectedFace[] = [];
  let faceMissingCounts = new Map<number, number>();
  const pipeStartMs = Date.now();
  let lastProgressMs = pipeStartMs;
  let lastProgressFrame = 0;
  let emaFpsRate = 0;

  try {
    for await (const rawChunk of dec.stdout) {
      if (params.signal?.aborted) {
        throw new Error('Cancelled by user.');
      }
      if (pipeWriteError) {
        throw pipeWriteError;
      }
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      leftover = leftover.length > 0 ? Buffer.concat([leftover, chunk]) : Buffer.from(chunk);

      while (leftover.length >= frameByteLength) {
        if (params.signal?.aborted) {
          throw new Error('Cancelled by user.');
        }
        if (pipeWriteError) {
          throw pipeWriteError;
        }
        const frameBuf = Buffer.from(leftover.subarray(0, frameByteLength));
        leftover = Buffer.from(leftover.subarray(frameByteLength));

        const srcRgb = new Uint8Array(frameBuf.buffer, frameBuf.byteOffset, frameBuf.byteLength);
        const srcMeanY = measureMeanLumaSampled(srcRgb);

        // 1. Per-frame Full-Scene Neural Reconstruction (Area-antialiased downsample + NomosUni 2x + Detail Synthesis)
        const workRgb =
          dims.workW < decW || dims.workH < decH
            ? resizeRgbAreaBicubic(srcRgb, decW, decH, dims.workW, dims.workH)
            : srcRgb;
        const nomos2xRgb = await runNomos2xOnRgb(nomosSession, workRgb, dims.workW, dims.workH);
        const baseForPipe =
          dims.pipeW === decW && dims.pipeH === decH
            ? srcRgb
            : resizeRgbAreaBicubic(srcRgb, decW, decH, dims.pipeW, dims.pipeH);
        const distantActive = Boolean(
          params.distantSubjectsEnabled && (params.distantSubjectsStrength01 ?? 0.75) > 0,
        );
        const distantStr01 = distantActive ? (params.distantSubjectsStrength01 ?? 0.75) : 0;

        const pipeRgb = applyNomosDetailSynthesisToFrame({
          baseRgb: baseForPipe,
          baseW: dims.pipeW,
          baseH: dims.pipeH,
          workRgb,
          workW: dims.workW,
          workH: dims.workH,
          nomos2xRgb,
          strength01: params.strength01,
          multiplier: mult,
          deblurStrength01: params.deblurStrength01,
          distantSubjectsEnabled: distantActive,
          distantSubjectsStrength01: distantStr01,
          scratch: microTuftScratch,
          frameIndex,
          turfWavePhase: frameIndex * 0.36,
        });

        // 2. Motion-aware Neural Face Detection (consistent every frame + hysteresis/deadband) + GPEN-BFR-256 + Eyelashes + Micro-Dots
        const isSceneCut =
          prevSrcRgb !== null && computeSampledFrameMeanDiff(prevSrcRgb, srcRgb) >= 34;
        const facesMoved =
          isSceneCut ||
          (prevSrcRgb !== null &&
            cachedFaces.length > 0 &&
            shouldRefreshMovingFaces(
              prevSrcRgb,
              srcRgb,
              decW,
              decH,
              cachedFaces,
              decW / dims.pipeW,
              decH / dims.pipeH,
            ));
        const shouldDetect = frameIndex === 0 || frameIndex % detStride === 0 || facesMoved;
        const shouldGpen =
          frameIndex === 0 || frameIndex % gpenKeyStride === 0 || facesMoved;
        const runDistantThisFrame = distantActive;

        const res = await restoreFacesInRgbFrame({
          rgb: pipeRgb,
          width: dims.pipeW,
          height: dims.pipeH,
          strength01: params.strength01,
          multiplier: mult,
          microDotsStrengthPct: params.microDotsStrengthPct,
          distantSubjects: runDistantThisFrame,
          maxFaces: distantActive ? 10 : 4,
          cachedFaces,
          cachedPatches,
          runDetector: shouldDetect,
          runGpen: shouldGpen,
          landmarkRedrawThresholdPx: 1.5,
          prevKeyframeFaces,
          missingCounts: faceMissingCounts,
          isSceneCut,
          faceWavePhase: frameIndex * 0.44,
        });
        cachedFaces = res.faces;
        cachedPatches = res.patches;
        faceMissingCounts = res.nextMissingCounts;
        if (res.didRunGpen) {
          prevKeyframeFaces = res.faces;
        }
        totalFacesRestored += res.restoredCount;

        if (!prevSrcRgb || prevSrcRgb.length !== srcRgb.length) {
          prevSrcRgb = new Uint8Array(srcRgb.length);
        }
        prevSrcRgb.set(srcRgb);

        // Strict 1:1 original luminance lock (zero automatic brightness/contrast/color boost)
        applyExactLumaLockInPlace(pipeRgb, srcMeanY);

        if (!enc.stdin.write(Buffer.from(pipeRgb.buffer, pipeRgb.byteOffset, pipeRgb.byteLength))) {
          await once(enc.stdin, 'drain');
        }

        frameIndex++;
        if (frameIndex % 2 === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        if (frameIndex === 1 || frameIndex % 3 === 0 || frameIndex === estFrames) {
          const nowMs = Date.now();
          const totalExpected = Math.max(estFrames, frameIndex);
          const frac = Math.min(1, frameIndex / totalExpected);
          const pct = Math.round(params.startPct + frac * (params.endPct - params.startPct));
          const deltaSec = Math.max(0.05, (nowMs - lastProgressMs) / 1000);
          const deltaFrames = Math.max(1, frameIndex - lastProgressFrame);
          const instantRate = deltaFrames / deltaSec;
          const cumulativeRate = frameIndex / Math.max(0.25, (nowMs - pipeStartMs) / 1000);
          emaFpsRate =
            emaFpsRate > 0 ? emaFpsRate * 0.65 + instantRate * 0.35 : cumulativeRate;
          const blendedRate = emaFpsRate * 0.55 + cumulativeRate * 0.45;
          lastProgressMs = nowMs;
          lastProgressFrame = frameIndex;

          const remainingSec =
            frameIndex >= 2 && blendedRate > 0
              ? Math.max(1, Math.round(Math.max(0, totalExpected - frameIndex) / blendedRate))
              : initialEtaSec;
          params.onProgress(
            pct,
            `Neural Scene (NomosUni 2×) + Face AI redrawing frame ${frameIndex}/${totalExpected}...`,
            remainingSec,
          );
        }
      }
    }

    if (pipeWriteError) {
      throw pipeWriteError;
    }
    enc.stdin.end();
    const [[decCode], [encCode]] = await Promise.all([decExitPromise, encExitPromise]);
    if (decCode !== 0) {
      throw new Error(`FFmpeg frame decoder failed (${decCode}): ${decStderr}`);
    }
    if (encCode !== 0) {
      throw new Error(`FFmpeg encoder failed (${encCode}): ${encStderr}`);
    }
  } catch (err) {
    try {
      dec.kill('SIGKILL');
    } catch {
      // ignore
    }
    try {
      enc.kill('SIGKILL');
    } catch {
      // ignore
    }
    throw err;
  }

  return {
    facesRestoredCount: totalFacesRestored,
    sceneEnhancedFrames: frameIndex,
    framesProcessed: frameIndex,
  };
}
