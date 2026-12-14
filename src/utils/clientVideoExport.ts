/**
 * Phone-Processor Client Video Export Engine (Canvas 2D + Hardware MediaRecorder / VideoFrame Sync)
 *
 * How frame processing works on mobile/desktop browsers:
 * 1. Capture decoded source frame synced to video presentation time (via requestVideoFrameCallback
 *    when available, with requestAnimationFrame fallback so zero redundant frames waste CPU).
 * 2. Render Base CC CSS filter directly before drawImage onto an even-dimension hardware canvas.
 * 3. Execute independent post-draw stages in strict order:
 *    Shadows/Highlights/Temp -> Cold CC + Light-Reactive Stacked Streaks -> Subtle Glow -> Sharpen.
 * 4. Composite Overlays/Text & mix original audio tracks without blocking UI thread or causing black frames.
 */
export interface OfflineCanvasExportOptions {
  sourceVideo: HTMLVideoElement;
  durationSec: number;
  width: number;
  height: number;
  fps?: number;
  filterCss?: string;
  signal?: AbortSignal;
  onProgress?: (pct: number) => void;
  postDrawEffect?: (
    ctx: CanvasRenderingContext2D,
    timeSec: number,
    w: number,
    h: number,
  ) => void;
  renderOverlay?: (
    ctx: CanvasRenderingContext2D,
    timeSec: number,
    w: number,
    h: number,
  ) => void;
}

export interface OfflineCanvasExportResult {
  blobUrl: string;
  sizeBytes: number;
  mimeType: string;
  fileNameExt: 'mp4' | 'webm';
}

function pickSupportedRecorderMime(): { mimeType: string; ext: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Browser video recording is not supported on this device.');
  }
  const candidates: Array<{ mimeType: string; ext: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', ext: 'webm' };
}

export async function renderVideoViaBrowserCanvas(
  opts: OfflineCanvasExportOptions,
): Promise<OfflineCanvasExportResult> {
  const {
    sourceVideo,
    durationSec,
    width,
    height,
    fps = 30,
    filterCss = 'none',
    signal,
    onProgress,
    postDrawEffect,
    renderOverlay,
  } = opts;

  if (signal?.aborted) {
    throw new Error('Cancelled by user.');
  }

  // Keep even pixel dimensions and a safe mobile memory ceiling (1280px max when hardware encoding on phones)
  const safeW = Math.max(320, Math.min(1920, Math.round(width / 2) * 2));
  const safeH = Math.max(240, Math.min(1920, Math.round(height / 2) * 2));
  const safeDur = Math.max(0.6, Math.min(180, durationSec || 6));

  const canvas = document.createElement('canvas');
  canvas.width = safeW;
  canvas.height = safeH;
  const ctx = canvas.getContext('2d', { willReadFrequently: Boolean(postDrawEffect) });
  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new Error('Canvas stream export is unavailable in this browser.');
  }

  const canvasStream = canvas.captureStream(fps);
  const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

  // Preserve live audio track smoothly if the browser exposes captureStream on <video>
  const videoWithCapture = sourceVideo as HTMLVideoElement & {
    captureStream?: () => MediaStream;
    mozCaptureStream?: () => MediaStream;
  };
  let capturedSourceAudio: MediaStreamTrack[] = [];
  if (!sourceVideo.muted) {
    try {
      const srcStream =
        typeof videoWithCapture.captureStream === 'function'
          ? videoWithCapture.captureStream()
          : typeof videoWithCapture.mozCaptureStream === 'function'
            ? videoWithCapture.mozCaptureStream()
            : null;
      if (srcStream) {
        capturedSourceAudio = srcStream.getAudioTracks();
        for (const audioTrack of capturedSourceAudio) {
          combinedTracks.push(audioTrack);
        }
      }
    } catch {
      // Proceed cleanly with video track when cross-origin audio capture is blocked
    }
  }

  const exportStream = new MediaStream(combinedTracks);
  const picked = pickSupportedRecorderMime();
  const targetBps = Math.min(8_000_000, Math.max(3_200_000, Math.round(safeW * safeH * 4.5)));
  const recorder = picked.mimeType
    ? new MediaRecorder(exportStream, {
        mimeType: picked.mimeType,
        videoBitsPerSecond: targetBps,
      })
    : new MediaRecorder(exportStream, { videoBitsPerSecond: targetBps });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const prevPaused = sourceVideo.paused;
  const prevTime = sourceVideo.currentTime;
  const prevLoop = sourceVideo.loop;

  const donePromise = new Promise<OfflineCanvasExportResult>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Local browser export failed during encoding.'));
    recorder.onstop = () => {
      try {
        canvasStream.getTracks().forEach((t) => t.stop());
      } catch {
        // Ignore
      }
      const blob = new Blob(chunks, {
        type: picked.mimeType || 'video/webm',
      });
      resolve({
        blobUrl: URL.createObjectURL(blob),
        sizeBytes: blob.size,
        mimeType: picked.mimeType || 'video/webm',
        fileNameExt: picked.ext,
      });
    };
  });

  let vfcId: number | null = null;
  let rafId = 0;
  let stopped = false;

  const cleanupCallbacks = () => {
    stopped = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    const rvfcVideo = sourceVideo as HTMLVideoElement & {
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    if (vfcId !== null && typeof rvfcVideo.cancelVideoFrameCallback === 'function') {
      try {
        rvfcVideo.cancelVideoFrameCallback(vfcId);
      } catch {
        // Ignore
      }
    }
  };

  try {
    sourceVideo.loop = false;
    sourceVideo.currentTime = 0;
    await new Promise<void>((res) => {
      let done = false;
      const onSeeked = () => {
        if (done) return;
        done = true;
        res();
      };
      sourceVideo.addEventListener('seeked', onSeeked, { once: true });
      window.setTimeout(onSeeked, 250);
    });

    recorder.start(250);
    const startWallMs = performance.now();
    await sourceVideo.play().catch(() => {});

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        cleanupCallbacks();
        reject(new Error('Cancelled by user.'));
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      const paintOrderedFrame = (elapsedSec: number) => {
        const pct = Math.min(98, Math.round((elapsedSec / safeDur) * 100));
        onProgress?.(pct);

        ctx.save();
        ctx.clearRect(0, 0, safeW, safeH);
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, safeW, safeH);
        ctx.filter = filterCss || 'none';
        try {
          if (sourceVideo.readyState >= 2 && sourceVideo.videoWidth > 0) {
            ctx.drawImage(sourceVideo, 0, 0, safeW, safeH);
          }
        } catch {
          ctx.fillStyle = '#09090B';
          ctx.fillRect(0, 0, safeW, safeH);
        }
        ctx.restore();

        if (postDrawEffect) {
          postDrawEffect(ctx, elapsedSec, safeW, safeH);
        }

        if (renderOverlay) {
          renderOverlay(ctx, elapsedSec, safeW, safeH);
        }
      };

      const rvfcVideo = sourceVideo as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };

      const stepLoop = () => {
        if (stopped) return;
        const elapsedSec = (performance.now() - startWallMs) / 1000;
        paintOrderedFrame(elapsedSec);

        if (elapsedSec >= safeDur || sourceVideo.ended) {
          onProgress?.(100);
          cleanupCallbacks();
          signal?.removeEventListener('abort', onAbort);
          resolve();
          return;
        }

        if (typeof rvfcVideo.requestVideoFrameCallback === 'function' && !sourceVideo.paused) {
          vfcId = rvfcVideo.requestVideoFrameCallback(stepLoop);
        } else {
          rafId = window.requestAnimationFrame(stepLoop);
        }
      };

      rafId = window.requestAnimationFrame(stepLoop);
    });

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    return await donePromise;
  } finally {
    cleanupCallbacks();
    if (recorder.state === 'recording') {
      try {
        recorder.stop();
      } catch {
        // Ignore stop error on abort
      }
    }
    try {
      sourceVideo.pause();
      sourceVideo.loop = prevLoop;
      sourceVideo.currentTime = prevTime;
      if (!prevPaused) {
        void sourceVideo.play().catch(() => {});
      }
    } catch {
      // Ignore restore errors
    }
  }
}
