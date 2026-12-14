import {
  detectQualityLabel,
  isRateLimitResponse,
  isRetryableHttpStatus,
  parseRetryAfterMs,
} from './studioRules';

export interface VideoProbeResult {
  width?: number;
  height?: number;
  durationSec?: number;
  qualityLabel: string;
}

const DEFAULT_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks balance speed and fewer HTTP calls on mobile
const MAX_CHUNK_ATTEMPTS = 7;
const CHUNK_TIMEOUT_MS = 120_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error('Upload cancelled by user.'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new Error('Upload cancelled by user.'));
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const MAX_CLIENT_PROBE_BYTES = 40 * 1024 * 1024;

export async function probeVideoMetadata(file: File): Promise<VideoProbeResult> {
  if (file.size > MAX_CLIENT_PROBE_BYTES) {
    return { qualityLabel: 'Large Video (Ready)' };
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    let settled = false;

    const cleanup = () => {
      try {
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore cleanup errors
      }
      URL.revokeObjectURL(url);
    };

    const finish = (result: VideoProbeResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      cleanup();
      resolve(result);
    };

    const timeout = window.setTimeout(() => {
      finish({ qualityLabel: 'Raw / Full Quality' });
    }, 2500);

    video.onloadedmetadata = () => {
      const width = video.videoWidth || undefined;
      const height = video.videoHeight || undefined;
      const durationSec = Number.isFinite(video.duration)
        ? Math.round(video.duration)
        : undefined;
      finish({
        width,
        height,
        durationSec,
        qualityLabel: detectQualityLabel(width, height),
      });
    };

    video.onerror = () => {
      finish({ qualityLabel: 'Raw Video (8K/RAW)' });
    };

    video.src = url;
  });
}

async function uploadSingleChunkWithRetry(options: {
  sessionId: string;
  blob: Blob;
  offset: number;
  authToken?: string;
  extraHeaders?: Record<string, string>;
  chunkEndpointBase?: string;
  signal?: AbortSignal;
  onChunkProgress?: (loadedBytesInChunk: number) => void;
}): Promise<void> {
  const {
    sessionId,
    blob,
    offset,
    authToken,
    extraHeaders,
    chunkEndpointBase = '/api/uploads',
    signal,
    onChunkProgress,
  } = options;
  const endpoint = `${chunkEndpointBase}/${encodeURIComponent(sessionId)}/chunk`;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_CHUNK_ATTEMPTS; attempt += 1) {
    if (signal?.aborted) {
      throw new Error('Upload cancelled by user.');
    }
    let nextRetryDelayMs = Math.min(8000, 900 * Math.pow(2, attempt - 1));
    try {
      const payloadBytes =
        typeof blob.arrayBuffer === 'function'
          ? new Uint8Array(await blob.arrayBuffer())
          : blob;

      if (typeof XMLHttpRequest !== 'undefined') {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          const onAbortSignal = () => xhr.abort();
          signal?.addEventListener('abort', onAbortSignal, { once: true });

          const cleanupAbort = () => {
            signal?.removeEventListener('abort', onAbortSignal);
          };

          xhr.open('PUT', endpoint, true);
          xhr.timeout = CHUNK_TIMEOUT_MS;
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.setRequestHeader('X-Chunk-Offset', String(offset));
          xhr.setRequestHeader('X-Chunk-Size', String(blob.size));
          if (authToken) {
            xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
          }
          if (extraHeaders) {
            for (const [k, v] of Object.entries(extraHeaders)) {
              if (v) xhr.setRequestHeader(k, v);
            }
          }

          if (xhr.upload && onChunkProgress) {
            xhr.upload.onprogress = (ev) => {
              if (ev.lengthComputable && ev.loaded > 0) {
                onChunkProgress(Math.min(blob.size, ev.loaded));
              }
            };
          }

          xhr.onload = () => {
            cleanupAbort();
            let ack: { error?: string; writtenBytes?: number } = {};
            try {
              ack = JSON.parse(xhr.responseText || '{}');
            } catch {
              ack = {};
            }
            if (xhr.status < 200 || xhr.status >= 300) {
              const rateLimited = isRateLimitResponse(
                xhr.status,
                ack.error || xhr.responseText || '',
              );
              const msg = rateLimited
                ? 'Connection busy while uploading video chunk — retrying smoothly...'
                : ack.error || `Chunk transfer error (${xhr.status}).`;
              const err = new Error(msg) as Error & {
                status?: number;
                retryAfterMs?: number;
                rateLimited?: boolean;
              };
              err.status = rateLimited ? 429 : xhr.status;
              err.rateLimited = rateLimited;
              if (rateLimited) {
                err.retryAfterMs = parseRetryAfterMs(
                  xhr.getResponseHeader('Retry-After'),
                  Math.min(10_000, 2200 * attempt),
                );
              }
              reject(err);
              return;
            }
            if (
              typeof ack.writtenBytes === 'number' &&
              ack.writtenBytes !== blob.size
            ) {
              reject(new Error('Server chunk byte count mismatch.'));
              return;
            }
            resolve();
          };

          xhr.onerror = () => {
            cleanupAbort();
            reject(new TypeError('Network interruption during video upload.'));
          };
          xhr.ontimeout = () => {
            cleanupAbort();
            reject(new Error('Connection timed out while sending a video chunk.'));
          };
          xhr.onabort = () => {
            cleanupAbort();
            reject(new Error('Upload cancelled by user.'));
          };

          xhr.send(payloadBytes);
        });
        return;
      }

      const controller = new AbortController();
      const onParentAbort = () => controller.abort();
      signal?.addEventListener('abort', onParentAbort, { once: true });
      const timer = window.setTimeout(() => controller.abort(), CHUNK_TIMEOUT_MS);
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/octet-stream',
          'X-Chunk-Offset': String(offset),
          'X-Chunk-Size': String(blob.size),
          ...(extraHeaders || {}),
        };
        if (authToken) {
          headers.Authorization = `Bearer ${authToken}`;
        }

        const res = await fetch(endpoint, {
          method: 'PUT',
          headers,
          body: payloadBytes,
          cache: 'no-store',
          signal: controller.signal,
        });

        if (!res.ok) {
          const rawText = await res.text().catch(() => '');
          let errMsg = '';
          try {
            const parsed = JSON.parse(rawText || '{}') as { error?: string };
            if (parsed?.error) errMsg = parsed.error;
          } catch {
            // Non-JSON error body
          }
          const rateLimited = isRateLimitResponse(res.status, errMsg || rawText);
          const message = rateLimited
            ? 'Connection busy while uploading video chunk — retrying smoothly...'
            : errMsg || `Chunk transfer error (${res.status}).`;
          const err = new Error(message) as Error & {
            status?: number;
            retryAfterMs?: number;
            rateLimited?: boolean;
          };
          err.status = rateLimited ? 429 : res.status;
          err.rateLimited = rateLimited;
          if (rateLimited) {
            err.retryAfterMs = parseRetryAfterMs(
              res.headers.get('Retry-After'),
              Math.min(10_000, 2200 * attempt),
            );
          }
          throw err;
        }
        const ack = await res.json().catch(() => ({}));
        if (
          typeof ack.writtenBytes === 'number' &&
          ack.writtenBytes !== blob.size
        ) {
          throw new Error('Server chunk byte count mismatch.');
        }
        return;
      } finally {
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);
      }
    } catch (err) {
      if (signal?.aborted) {
        throw new Error('Upload cancelled by user.');
      }
      const typedErr = err as Error & {
        status?: number;
        retryAfterMs?: number;
        rateLimited?: boolean;
      };
      const status = typeof typedErr?.status === 'number' ? typedErr.status : 0;
      const isCancelled =
        err instanceof Error && /upload cancelled by user/i.test(err.message);
      if (isCancelled) throw err;

      if (typeof typedErr?.retryAfterMs === 'number' && typedErr.retryAfterMs > 0) {
        nextRetryDelayMs = typedErr.retryAfterMs;
      }

      const errorObj =
        err instanceof Error
          ? err.name === 'AbortError'
            ? new Error('Connection timed out while sending a video chunk.')
            : err
          : new Error('Network interruption during video upload.');

      const retryable =
        Boolean(typedErr?.rateLimited) ||
        (status > 0 && isRetryableHttpStatus(status)) ||
        (err instanceof Error &&
          (err.name === 'AbortError' ||
            err.name === 'TypeError' ||
            /timed out|network|mismatch|chunk transfer error|retrying/i.test(err.message)));

      if (!retryable || attempt === MAX_CHUNK_ATTEMPTS) {
        throw errorObj;
      }
      lastError = errorObj;
    }

    await sleep(nextRetryDelayMs, signal);
  }

  throw lastError || new Error('Failed to upload video chunk after retries.');
}

export async function uploadFileInChunks(options: {
  sessionId: string;
  file: File;
  authToken?: string;
  extraHeaders?: Record<string, string>;
  chunkEndpointBase?: string;
  signal?: AbortSignal;
  onProgress: (percent: number, uploadedBytes: number) => void;
}): Promise<void> {
  const { sessionId, file, authToken, extraHeaders, chunkEndpointBase, signal, onProgress } = options;
  const totalBytes = file.size;
  if (totalBytes <= 0) {
    throw new Error('Selected video file is empty (0 bytes).');
  }

  onProgress(0, 0);

  let offset = 0;
  while (offset < totalBytes) {
    if (signal?.aborted) {
      throw new Error('Upload cancelled by user.');
    }
    const end = Math.min(offset + DEFAULT_CHUNK_SIZE, totalBytes);
    const blob = file.slice(offset, end);

    await uploadSingleChunkWithRetry({
      sessionId,
      blob,
      offset,
      authToken,
      extraHeaders,
      chunkEndpointBase,
      signal,
      onChunkProgress: (chunkLoaded) => {
        const liveBytes = Math.min(totalBytes, offset + chunkLoaded);
        const livePct = Math.min(99, Math.round((liveBytes / totalBytes) * 100));
        onProgress(livePct, liveBytes);
      },
    });

    offset = end;
    const percent = Math.min(100, Math.round((offset / totalBytes) * 100));
    onProgress(percent, offset);
  }
}
