import type { VideoSignalTelemetry } from '../types/studio';

export interface ExtractedVideoReviewPayload {
  keyframesBase64: string[];
  framesBase64: string[];
  telemetry: VideoSignalTelemetry;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function measureFrameMetrics(
  imgData: ImageData,
  width: number,
  height: number,
  prevLuma: Float32Array | null,
): {
  lumaBuf: Float32Array;
  avgLuma: number;
  darkShadowPct: number;
  clippedHighlightPct: number;
  dynamicRange: number;
  blurScore: number;
  noiseScore: number;
  blockinessScore: number;
  flatColorRatio: number;
  skinToneRatio: number;
  textEdgeRatio: number;
  motionDiff: number;
} {
  const { data } = imgData;
  const total = width * height;
  const lumaBuf = new Float32Array(total);
  const hist = new Uint32Array(256);

  let sumY = 0;
  let darkCount = 0;
  let clipCount = 0;
  let flatCount = 0;
  let motionSum = 0;
  let skinPixels = 0;

  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    lumaBuf[i] = y;
    const yi = Math.max(0, Math.min(255, Math.round(y)));
    hist[yi]++;
    sumY += y;
    if (y < 28) darkCount++;
    if (y > 240) clipCount++;
    if (prevLuma && i < prevLuma.length) {
      motionSum += Math.abs(y - prevLuma[i]);
    }

    // YCbCr skin-tone cluster detector (Kovac + Chai/Ngan hybrid thresholds)
    if (y > 46 && y < 238 && r > g && r - b > 18) {
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      if (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) {
        skinPixels++;
      }
    }
  }

  // Percentiles 2%..98% for dynamic range
  let acc = 0;
  let p2 = 0;
  let p98 = 255;
  const loThresh = Math.round(total * 0.02);
  const hiThresh = Math.round(total * 0.98);
  let foundLo = false;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (!foundLo && acc >= loThresh) {
      p2 = v;
      foundLo = true;
    }
    if (acc >= hiThresh) {
      p98 = v;
      break;
    }
  }

  let gradSum = 0;
  let activeGradSum = 0;
  let activeGradSamples = 0;
  let lapSum = 0;
  let flatLapSamples = 0;
  let edgePixels = 0;
  let sharpTextPixels = 0;
  let innerSamples = 0;
  let nonDarkSamples = 0;
  let blockBoundaryJump = 0;
  let blockInnerJump = 0;
  let blockSamples = 0;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const yc = lumaBuf[i];
      const yl = lumaBuf[i - 1];
      const yr = lumaBuf[i + 1];
      const yt = lumaBuf[i - width];
      const yb = lumaBuf[i + width];

      const gx = Math.abs(yr - yl);
      const gy = Math.abs(yb - yt);
      const grad = gx + gy;
      gradSum += grad;
      if (grad >= 10) {
        activeGradSum += grad;
        activeGradSamples++;
      }
      if (yc >= 32) {
        nonDarkSamples++;
        if (grad < 3.4) flatCount++;
      }
      if (grad > 28) edgePixels++;
      // Sharp crisp bitlevel transitions characteristic of subtitles, signage, or UI chrome
      if (grad > 68 && (Math.abs(yc - yl) > 36 || Math.abs(yc - yt) > 36)) {
        sharpTextPixels++;
      }

      // Laplacian high-frequency variance estimate for noise vs sharpness
      const lap = Math.abs(4 * yc - yl - yr - yt - yb);
      if (grad < 16) {
        lapSum += lap;
        flatLapSamples++;
      }
      innerSamples++;

      if (x % 8 === 0 && x + 1 < width) {
        blockBoundaryJump += Math.abs(yc - yl);
        blockInnerJump += Math.abs(yr - yc);
        blockSamples++;
      }
    }
  }

  const meanGrad = innerSamples > 0 ? gradSum / innerSamples : 10;
  const activeMeanGrad = activeGradSamples > 30 ? activeGradSum / activeGradSamples : meanGrad;
  const flatLap = flatLapSamples > 20 ? lapSum / flatLapSamples : 1.5;
  const edgeRatio = innerSamples > 0 ? edgePixels / innerSamples : 0.05;
  const blockRatio =
    blockSamples > 0 && blockInnerJump > 0
      ? blockBoundaryJump / blockInnerJump
      : 1;

  // Blur: combines global edge sparsity + active-edge slope softness so plain skies don't bias blur artificially high
  const blurScore = clamp01(
    1 - (activeMeanGrad / 44) * 0.48 - (meanGrad / 24) * 0.25 - (edgeRatio / 0.14) * 0.27,
  );
  // Noise: high Laplacian fluctuation in non-edge regions
  const noiseScore = clamp01((flatLap - 1.35) / 7.2);
  // Compression blockiness: 8x8 DCT grid boundary discontinuity > interior gradient
  const blockinessScore = clamp01((blockRatio - 1.025) / 0.4);
  // Only non-dark pixels contribute to flat cel fill ratio so night shadows never trigger anime
  const flatColorRatio =
    nonDarkSamples > 200 && innerSamples > 0
      ? clamp01(flatCount / innerSamples)
      : 0.1;
  const skinToneRatio = total > 0 ? clamp01(skinPixels / total) : 0;
  const textEdgeRatio = innerSamples > 0 ? clamp01(sharpTextPixels / innerSamples) : 0;
  const motionDiff =
    prevLuma && total > 0 ? clamp01(motionSum / total / 28) : 0;

  return {
    lumaBuf,
    avgLuma: total > 0 ? sumY / total : 110,
    darkShadowPct: total > 0 ? (darkCount / total) * 100 : 0,
    clippedHighlightPct: total > 0 ? (clipCount / total) * 100 : 0,
    dynamicRange: Math.max(0, p98 - p2),
    blurScore,
    noiseScore,
    blockinessScore,
    flatColorRatio,
    skinToneRatio,
    textEdgeRatio,
    motionDiff,
  };
}

/**
 * Extracts up to 3 keyframes + computes quantitative video signal telemetry
 * safely inside the browser without allocating full-resolution frame buffers.
 */
export async function extractVideoFramesAndTelemetry(
  source: File | string,
  hintDims?: {
    width?: number;
    height?: number;
    durationSec?: number;
    sizeBytes?: number;
  },
): Promise<ExtractedVideoReviewPayload> {
  const isFile = typeof source !== 'string';
  const objectUrl = isFile ? URL.createObjectURL(source) : '';
  const srcUrl = isFile ? objectUrl : source;

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Timed out loading video frames for AI inspection.'));
        }
      }, 6500);

      video.onloadeddata = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve();
        }
      };
      video.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error('Could not decode video stream in browser.'));
        }
      };
      video.src = srcUrl;
      video.load();
    });

    const natW = video.videoWidth || hintDims?.width || 1280;
    const natH = video.videoHeight || hintDims?.height || 720;
    const dur =
      Number.isFinite(video.duration) && video.duration > 0.2
        ? video.duration
        : hintDims?.durationSec || 6;

    const maxSampleDim = 320;
    const scale = Math.min(1, maxSampleDim / Math.max(natW, natH));
    const sampleW = Math.max(64, Math.round(natW * scale));
    const sampleH = Math.max(64, Math.round(natH * scale));

    const maxJpegDim = 512;
    const jpegScale = Math.min(1, maxJpegDim / Math.max(natW, natH));
    const jpegW = Math.max(128, Math.round(natW * jpegScale));
    const jpegH = Math.max(128, Math.round(natH * jpegScale));

    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sampleW;
    sampleCanvas.height = sampleH;
    const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

    const jpegCanvas = document.createElement('canvas');
    jpegCanvas.width = jpegW;
    jpegCanvas.height = jpegH;
    const jpegCtx = jpegCanvas.getContext('2d');

    const midTs = 0.5 * dur;
    const motionPairTs = Math.min(dur - 0.05, midTs + Math.min(0.14, Math.max(0.05, dur * 0.025)));
    const probePlan: Array<{ ts: number; captureJpeg: boolean; measureMotion: boolean }> =
      dur >= 2
        ? [
            { ts: 0.12 * dur, captureJpeg: true, measureMotion: false },
            { ts: midTs, captureJpeg: true, measureMotion: false },
            { ts: motionPairTs, captureJpeg: false, measureMotion: true },
            { ts: 0.85 * dur, captureJpeg: true, measureMotion: false },
          ]
        : [
            { ts: 0.1 * dur, captureJpeg: true, measureMotion: false },
            { ts: Math.min(dur - 0.05, 0.1 * dur + 0.08), captureJpeg: false, measureMotion: true },
            { ts: 0.6 * dur, captureJpeg: true, measureMotion: false },
          ];

    const keyframesBase64: string[] = [];
    const metricsList: ReturnType<typeof measureFrameMetrics>[] = [];
    const motionSamples: number[] = [];
    let midLumaForMotion: Float32Array | null = null;

    for (const step of probePlan) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          window.clearTimeout(seekTimer);
          video.onseeked = null;
          resolve();
        };
        const seekTimer = window.setTimeout(finish, 1400);
        video.onseeked = finish;
        try {
          video.currentTime = Math.max(0, Math.min(dur - 0.05, step.ts));
        } catch {
          finish();
        }
      });

      if (step.captureJpeg && jpegCtx) {
        try {
          jpegCtx.drawImage(video, 0, 0, jpegW, jpegH);
          const dataUrl = jpegCanvas.toDataURL('image/jpeg', 0.78);
          const b64 = dataUrl.split(',')[1];
          if (b64) keyframesBase64.push(b64);
        } catch {
          // Ignore tainted canvas / unreadable frame
        }
      }
      if (sampleCtx) {
        try {
          sampleCtx.drawImage(video, 0, 0, sampleW, sampleH);
          const imgData = sampleCtx.getImageData(0, 0, sampleW, sampleH);
          const m = measureFrameMetrics(
            imgData,
            sampleW,
            sampleH,
            step.measureMotion ? midLumaForMotion : null,
          );
          if (step.measureMotion) {
            motionSamples.push(m.motionDiff);
          } else {
            if (Math.abs(step.ts - midTs) < 0.2 || midLumaForMotion === null) {
              midLumaForMotion = m.lumaBuf;
            }
            metricsList.push(m);
          }
        } catch {
          // Ignore unreadable pixel sample
        }
      }
    }

    const count = Math.max(1, metricsList.length);
    const avg = (pick: (m: (typeof metricsList)[number]) => number) =>
      metricsList.reduce((sum, item) => sum + pick(item), 0) / count;

    const avgMotion =
      motionSamples.length > 0
        ? motionSamples.reduce((a, b) => a + b, 0) / motionSamples.length
        : 0.18;

    const flatColorRatio = Number(avg((m) => m.flatColorRatio).toFixed(2));
    const skinToneRatio = Number(avg((m) => m.skinToneRatio).toFixed(3));
    const textEdgeRatio = Number(avg((m) => m.textEdgeRatio).toFixed(3));
    const rawBlockiness = avg((m) => m.blockinessScore);

    const fileSizeBytes = hintDims?.sizeBytes;
    const estimatedBitrateKbps =
      fileSizeBytes && dur > 0.2 ? Math.round((fileSizeBytes * 8) / (dur * 1000)) : undefined;
    // Estimate compression stress when source bitrate per pixel is low (WhatsApp/Reels/social downloads)
    let bitrateCompressionBoost = 0;
    if (estimatedBitrateKbps && natW > 0 && natH > 0) {
      const targetRefKbps = Math.max(400, (natW * natH * 30 * 0.08) / 1000);
      if (estimatedBitrateKbps < targetRefKbps * 0.65) {
        bitrateCompressionBoost = clamp01(1 - estimatedBitrateKbps / (targetRefKbps * 0.7)) * 0.22;
      }
    }
    const blockinessScore = Number(clamp01(rawBlockiness + bitrateCompressionBoost).toFixed(2));

    return {
      keyframesBase64,
      framesBase64: keyframesBase64,
      telemetry: {
        width: natW,
        height: natH,
        durationSec: Math.round(dur),
        avgLuma: Number(avg((m) => m.avgLuma).toFixed(1)),
        darkShadowPct: Number(avg((m) => m.darkShadowPct).toFixed(1)),
        clippedHighlightPct: Number(avg((m) => m.clippedHighlightPct).toFixed(1)),
        dynamicRange: Number(avg((m) => m.dynamicRange).toFixed(0)),
        blurScore: Number(avg((m) => m.blurScore).toFixed(2)),
        noiseScore: Number(avg((m) => m.noiseScore).toFixed(2)),
        blockinessScore,
        motionIntensity: Number(avgMotion.toFixed(2)),
        flatColorRatio,
        skinToneRatio,
        textEdgeRatio,
        estimatedBitrateKbps,
        hasFaces: skinToneRatio >= 0.045 && flatColorRatio < 0.62,
        hasSmallTextOrUi: textEdgeRatio >= 0.022 && flatColorRatio < 0.7,
        fileSizeBytes,
      },
    };
  } finally {
    try {
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
    } catch {
      // Ignore cleanup errors
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
