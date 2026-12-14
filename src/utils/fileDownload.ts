import {
  isRateLimitResponse,
  isRetryableHttpStatus,
  parseRetryAfterMs,
} from './studioRules';
export { isRateLimitResponse, parseRetryAfterMs };

export interface DownloadProgressInfo {
  loadedBytes: number;
  totalBytes: number;
  etaSec?: number;
  speedBps?: number;
}

export interface ByteRangeSlice {
  start: number;
  end: number;
}

const DEFAULT_RANGE_CHUNK_BYTES = 6 * 1024 * 1024; // 6 MB chunks minimize request count while staying well below 32 MiB proxy caps
const SINGLE_STREAM_MAX_BYTES = 20 * 1024 * 1024; // Stream files <= 20 MB in 1 HTTP request cleanly
const MAX_IN_MEMORY_BLOB_BYTES = 320 * 1024 * 1024; // Safety cap before falling back to direct stream URL

export function parseContentLengthHeader(raw: string | null): number {
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function parseContentRangeTotal(raw: string | null): number {
  if (!raw) return 0;
  const match = raw.match(/bytes\s+\d+-\d+\/(\d+)/i);
  if (!match) return 0;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : 0;
}

export function buildByteRanges(
  totalBytes: number,
  chunkSizeBytes = DEFAULT_RANGE_CHUNK_BYTES,
): ByteRangeSlice[] {
  const total = Math.floor(Number(totalBytes) || 0);
  const step = Math.max(64 * 1024, Math.floor(Number(chunkSizeBytes) || DEFAULT_RANGE_CHUNK_BYTES));
  if (total <= 0) return [];

  const slices: ByteRangeSlice[] = [];
  for (let start = 0; start < total; start += step) {
    const end = Math.min(total - 1, start + step - 1);
    slices.push({ start, end });
  }
  return slices;
}

export function formatRemainingDuration(rawSec: number | undefined | null): string {
  if (typeof rawSec !== 'number' || !Number.isFinite(rawSec) || rawSec < 0) {
    return '--:--';
  }
  const total = Math.ceil(rawSec);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function computeEtaSeconds(
  completedBytes: number,
  totalBytes: number,
  elapsedMs: number,
): number | undefined {
  if (completedBytes <= 0 || totalBytes <= 0 || elapsedMs < 250) return undefined;
  const remaining = Math.max(0, totalBytes - completedBytes);
  if (remaining === 0) return 0;
  const bps = completedBytes / (elapsedMs / 1000);
  if (!Number.isFinite(bps) || bps <= 0) return undefined;
  return Math.max(1, Math.round(remaining / bps));
}

export function sanitizeDownloadFileName(raw: string | undefined, fallback = 'video-output.mp4'): string {
  const cleaned = String(raw || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .trim();
  return cleaned || fallback;
}

export function isSelfAuthorizedDownloadUrl(url: string): boolean {
  return /[?&](jobToken|token)=[^&]+/i.test(url) || /^\/api\/jobs\/track\/[^/]+\/download/i.test(url);
}

export function getDirectDownloadHref(url: string): string {
  if (!url) return '';
  if (/[?&]dl=1(?:&|$)/.test(url)) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}dl=1`;
}

function triggerDirectAttachmentDownload(url: string, fileName: string): void {
  const attachmentUrl = getDirectDownloadHref(url);
  const link = document.createElement('a');
  link.href = attachmentUrl;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function triggerLocalBlobSave(blob: Blob, fileName: string): string {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 180_000);
  return blobUrl;
}

async function fetchRangeChunkWithRetry(params: {
  url: string;
  start: number;
  end: number;
  headers: Record<string, string>;
  maxAttempts?: number;
}): Promise<{ bytes: Uint8Array<ArrayBuffer>; totalBytes: number; contentType: string }> {
  const attempts = params.maxAttempts ?? 6;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 90_000);
    let waitMs = Math.min(8000, 1000 * attempt);
    try {
      const res = await fetch(params.url, {
        method: 'GET',
        headers: {
          ...params.headers,
          Range: `bytes=${params.start}-${params.end}`,
        },
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      });

      if (!res.ok && res.status !== 206) {
        const errText = await res.clone().text().catch(() => '');
        let msg = `Download failed (${res.status})`;
        try {
          const errJson = JSON.parse(errText || '{}') as { error?: string };
          if (errJson?.error) msg = String(errJson.error);
        } catch {
          // Ignore non-JSON error
        }
        const rateLimited = isRateLimitResponse(res.status, msg || errText);
        if (rateLimited) {
          waitMs = parseRetryAfterMs(
            res.headers.get('Retry-After'),
            Math.min(12_000, 2200 * attempt),
          );
          msg = 'Download channel busy — retrying smoothly...';
        }
        const err = new Error(msg) as Error & { status?: number; retryable?: boolean };
        err.status = rateLimited ? 429 : res.status;
        err.retryable = rateLimited || isRetryableHttpStatus(res.status);
        throw err;
      }

      const contentType = res.headers.get('content-type') || 'video/mp4';
      const rangeTotal = parseContentRangeTotal(res.headers.get('content-range'));
      const lengthTotal = parseContentLengthHeader(res.headers.get('content-length'));
      const arrBuf = await res.arrayBuffer();
      const bytes = new Uint8Array(arrBuf);
      const totalBytes = rangeTotal || (res.status === 200 ? bytes.byteLength : lengthTotal);
      return { bytes, totalBytes, contentType };
    } catch (err) {
      const retryable =
        (err && typeof err === 'object' && 'retryable' in err && Boolean((err as { retryable?: boolean }).retryable)) ||
        (err instanceof Error && (err.name === 'AbortError' || err.name === 'TypeError'));
      lastError =
        err instanceof Error
          ? err.name === 'AbortError'
            ? new Error('Download chunk timed out — retrying...')
            : err
          : new Error('Network error during download');
      if (attempt < attempts && retryable) {
        await new Promise((r) => window.setTimeout(r, waitMs));
        continue;
      }
      if (!retryable) throw lastError;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  throw lastError || new Error('Could not complete video download.');
}

async function fetchFullStreamWithRetry(params: {
  url: string;
  headers: Record<string, string>;
  maxAttempts?: number;
}): Promise<Response> {
  const attempts = params.maxAttempts ?? 4;
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let waitMs = Math.min(8000, 1200 * attempt);
    try {
      const res = await fetch(params.url, {
        method: 'GET',
        headers: params.headers,
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.ok) return res;

      const rawText = await res.clone().text().catch(() => '');
      let msg = `Download failed (${res.status})`;
      try {
        const parsed = JSON.parse(rawText || '{}') as { error?: string };
        if (parsed?.error) msg = String(parsed.error);
      } catch {
        // Ignore
      }
      const rateLimited = isRateLimitResponse(res.status, msg || rawText);
      if (rateLimited) {
        waitMs = parseRetryAfterMs(res.headers.get('Retry-After'), Math.min(10_000, 2200 * attempt));
        msg = 'الخادم مشغول حالياً — جاري إعادة محاولة التحميل تلقائياً...';
      }
      const err = new Error(msg);
      if (attempt < attempts && (rateLimited || isRetryableHttpStatus(res.status))) {
        lastError = err;
        await new Promise((r) => window.setTimeout(r, waitMs));
        continue;
      }
      throw err;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Network error during download');
      if (attempt < attempts && err instanceof TypeError) {
        await new Promise((r) => window.setTimeout(r, waitMs));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError || new Error('Download failed.');
}

export async function downloadFileViaBlob(params: {
  url: string;
  fileName: string;
  authToken?: string;
  expectedTotalBytes?: number;
  onProgress?: (pct: number, info?: DownloadProgressInfo) => void;
  onReadyUrl?: (href: string) => void;
}): Promise<void> {
  const safeName = sanitizeDownloadFileName(params.fileName);

  // Inside native Android APK WebView, hand URL directly to Android DownloadManager bridge
  const win =
    typeof window !== 'undefined'
      ? (window as unknown as {
          AndroidStudioBridge?: {
            downloadUrl?: (url: string, fileName: string, authToken: string) => void;
          };
        })
      : null;

  if (
    win?.AndroidStudioBridge?.downloadUrl &&
    (params.url.startsWith('/') || /^https?:\/\//i.test(params.url))
  ) {
    const absoluteUrl = params.url.startsWith('/')
      ? `${window.location.origin}${params.url}`
      : params.url;
    params.onProgress?.(100, { loadedBytes: 1, totalBytes: 1, etaSec: 0 });
    win.AndroidStudioBridge.downloadUrl(absoluteUrl, safeName, params.authToken || '');
    return;
  }

  const headers: Record<string, string> = {};
  if (params.authToken) {
    headers.Authorization = `Bearer ${params.authToken}`;
  }

  // Only probe HEAD when expectedTotalBytes is unknown or large (>20MB) so small/medium mobile videos download in 1 request
  let knownTotal = Math.max(0, Number(params.expectedTotalBytes) || 0);
  let supportsRanges = knownTotal > SINGLE_STREAM_MAX_BYTES;
  let contentType = 'video/mp4';

  if (knownTotal === 0 || knownTotal > SINGLE_STREAM_MAX_BYTES) {
    try {
      const headRes = await fetch(params.url, {
        method: 'HEAD',
        headers,
        credentials: 'include',
        cache: 'no-store',
      });
      if (headRes.ok) {
        const headLen = parseContentLengthHeader(headRes.headers.get('content-length'));
        if (headLen > 0) knownTotal = headLen;
        supportsRanges = /bytes/i.test(headRes.headers.get('accept-ranges') || '');
        contentType = headRes.headers.get('content-type') || 'video/mp4';
      }
    } catch {
      // Proceed cleanly to streamed GET below
    }
  }

  // Very large masters (> 320 MB) use direct HTTP attachment so mobile browser RAM isn't exhausted
  if (knownTotal > MAX_IN_MEMORY_BLOB_BYTES) {
    const directHref = getDirectDownloadHref(params.url);
    params.onReadyUrl?.(directHref);
    triggerDirectAttachmentDownload(params.url, safeName);
    params.onProgress?.(100, { loadedBytes: knownTotal, totalBytes: knownTotal, etaSec: 0 });
    return;
  }

  const startedAt = Date.now();
  if (knownTotal > 0) {
    params.onProgress?.(0, {
      loadedBytes: 0,
      totalBytes: knownTotal,
      etaSec: undefined,
    });
  }

  // Use multi-Range chunks only for files > 20 MB so short/mobile clips finish in 1 streamed request
  if (supportsRanges && knownTotal > SINGLE_STREAM_MAX_BYTES) {
    const chunkStepBytes = DEFAULT_RANGE_CHUNK_BYTES;
    const slices = buildByteRanges(knownTotal, chunkStepBytes);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let loadedBytes = 0;

    for (const slice of slices) {
      const chunkRes = await fetchRangeChunkWithRetry({
        url: params.url,
        start: slice.start,
        end: slice.end,
        headers,
      });
      parts.push(chunkRes.bytes);
      loadedBytes += chunkRes.bytes.byteLength;
      contentType = chunkRes.contentType || contentType;

      const elapsedMs = Date.now() - startedAt;
      const pct = Math.max(1, Math.min(99, Math.round((loadedBytes / knownTotal) * 100)));
      const etaSec = computeEtaSeconds(loadedBytes, knownTotal, elapsedMs);
      const speedBps = elapsedMs > 0 ? loadedBytes / (elapsedMs / 1000) : undefined;
      params.onProgress?.(pct, {
        loadedBytes,
        totalBytes: knownTotal,
        etaSec,
        speedBps,
      });
    }

    params.onProgress?.(100, { loadedBytes: knownTotal, totalBytes: knownTotal, etaSec: 0 });
    const blobUrl = triggerLocalBlobSave(new Blob(parts, { type: contentType }), safeName);
    params.onReadyUrl?.(blobUrl);
    return;
  }

  // Single streamed GET fetch with 429 Retry-After tolerance
  const response = await fetchFullStreamWithRetry({
    url: params.url,
    headers,
  });

  const totalBytes =
    parseContentLengthHeader(response.headers.get('content-length')) || knownTotal;
  contentType = response.headers.get('content-type') || 'video/mp4';

  let blob: Blob;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const copy = new Uint8Array(value.byteLength);
        copy.set(value);
        chunks.push(copy);
        received += value.byteLength;
        const effectiveTotal = totalBytes || received;
        const pct =
          totalBytes > 0
            ? Math.max(1, Math.min(99, Math.round((received / totalBytes) * 100)))
            : 50;
        const elapsedMs = Date.now() - startedAt;
        params.onProgress?.(pct, {
          loadedBytes: received,
          totalBytes: effectiveTotal,
          etaSec: computeEtaSeconds(received, effectiveTotal, elapsedMs),
          speedBps: elapsedMs > 0 ? received / (elapsedMs / 1000) : undefined,
        });
      }
    }
    blob = new Blob(chunks, { type: contentType });
    params.onProgress?.(100, {
      loadedBytes: blob.size,
      totalBytes: blob.size,
      etaSec: 0,
    });
  } else {
    blob = await response.blob();
    params.onProgress?.(100, {
      loadedBytes: blob.size,
      totalBytes: blob.size,
      etaSec: 0,
    });
  }

  const blobUrl = triggerLocalBlobSave(blob, safeName);
  params.onReadyUrl?.(blobUrl);
}
