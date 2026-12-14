import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildByteRanges,
  computeEtaSeconds,
  formatRemainingDuration,
  getDirectDownloadHref,
  parseContentLengthHeader,
  parseContentRangeTotal,
  sanitizeDownloadFileName,
} from './fileDownload';

test('parseContentRangeTotal and parseContentLengthHeader parse Range/Length headers safely', () => {
  assert.equal(parseContentRangeTotal('bytes 0-4194303/125829120'), 125829120);
  assert.equal(parseContentRangeTotal('bytes 4194304-8388607/125829120'), 125829120);
  assert.equal(parseContentRangeTotal('bytes */125829120'), 0);
  assert.equal(parseContentRangeTotal(null), 0);

  assert.equal(parseContentLengthHeader('52428800'), 52428800);
  assert.equal(parseContentLengthHeader('-5'), 0);
  assert.equal(parseContentLengthHeader(null), 0);
});

test('buildByteRanges creates contiguous inclusive slices covering exact total byte count', () => {
  const chunkSize = 4 * 1024 * 1024;
  const totalBytes = 10 * 1024 * 1024 + 12345; // 10 MB + remainder
  const slices = buildByteRanges(totalBytes, chunkSize);

  assert.equal(slices.length, 3);
  assert.deepEqual(slices[0], { start: 0, end: chunkSize - 1 });
  assert.deepEqual(slices[1], { start: chunkSize, end: chunkSize * 2 - 1 });
  assert.deepEqual(slices[2], { start: chunkSize * 2, end: totalBytes - 1 });

  let covered = 0;
  for (let i = 0; i < slices.length; i++) {
    if (i > 0) {
      assert.equal(slices[i].start, slices[i - 1].end + 1);
    }
    covered += slices[i].end - slices[i].start + 1;
  }
  assert.equal(covered, totalBytes);
  assert.equal(buildByteRanges(0).length, 0);
});

test('formatRemainingDuration and computeEtaSeconds format countdowns cleanly', () => {
  assert.equal(formatRemainingDuration(undefined), '--:--');
  assert.equal(formatRemainingDuration(0), '00:00');
  assert.equal(formatRemainingDuration(9), '00:09');
  assert.equal(formatRemainingDuration(75), '01:15');
  assert.equal(formatRemainingDuration(3665), '1:01:05');

  // 20 MB of 100 MB transferred in 4s -> 5 MB/s -> 80 MB left = 16s
  assert.equal(computeEtaSeconds(20_000_000, 100_000_000, 4000), 16);
  // All transferred -> 0s
  assert.equal(computeEtaSeconds(100_000_000, 100_000_000, 4000), 0);
  // Too early (<250ms) -> undefined
  assert.equal(computeEtaSeconds(1024, 100_000_000, 100), undefined);
});

test('sanitizeDownloadFileName & getDirectDownloadHref preserve safe names and query strings', () => {
  assert.equal(sanitizeDownloadFileName('my:video*clip?.mp4'), 'my_video_clip_.mp4');
  assert.equal(sanitizeDownloadFileName('   ', 'fallback.mp4'), 'fallback.mp4');
  assert.equal(
    getDirectDownloadHref('/api/ai/jobs/123/download?jobToken=abc'),
    '/api/ai/jobs/123/download?jobToken=abc&dl=1',
  );
  assert.equal(
    getDirectDownloadHref('/api/jobs/track/NK-1/download'),
    '/api/jobs/track/NK-1/download?dl=1',
  );
});

test('isRateLimitResponse, parseRetryAfterMs, and isSelfAuthorizedDownloadUrl handle 429 backoff and auth safely', async () => {
  const { isRateLimitResponse, parseRetryAfterMs, isSelfAuthorizedDownloadUrl } = await import('./fileDownload');

  assert.equal(isRateLimitResponse(429, ''), true);
  assert.equal(isRateLimitResponse(503, ''), true);
  assert.equal(isRateLimitResponse(200, 'Rate exceeded by gateway'), true);
  assert.equal(isRateLimitResponse(200, 'ok'), false);

  assert.equal(parseRetryAfterMs('6', 2500), 6000);
  assert.equal(parseRetryAfterMs(null, 2500), 2500);

  assert.equal(isSelfAuthorizedDownloadUrl('/api/ai/jobs/j1/download?jobToken=tok'), true);
  assert.equal(isSelfAuthorizedDownloadUrl('/api/jobs/track/NK-2/download'), true);
  assert.equal(isSelfAuthorizedDownloadUrl('/api/admin/jobs/j1/download'), false);
});

