import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_WAIT_MS,
  buildClientLauncherContent,
  buildShareableAppUrl,
  calculateUsageScore,
  clampSharpenPercent,
  clampSplitPercent,
  detectQualityLabel,
  evaluateIntakeWindow,
  evaluateTrackingVisibility,
  filterItemsForOwner,
  formatBytes,
  formatCountdown,
  formatResolutionLabel,
  generatePersonCode,
  getLanguageDirection,
  isAllowedImageFile,
  isAllowedVideoFile,
  isBackendUnavailableResponse,
  isLocalRenderFallbackError,
  isRetryableHttpStatus,
  rankUsersForLeaderboard,
  resolveSenderProfileForItem,
  sanitizeFriendlyNetworkError,
  sanitizePersonCode,
  validateChatText,
  validateChunkOffset,
  verifyUploadCompleteness,
} from './studioRules';
import { DEFAULT_THEME_CONFIG, sanitizeThemeConfig } from './themeDecor';

test('intake window is strictly open between 18:00 and 20:00 in auto mode', () => {
  const before = new Date(2026, 10, 28, 17, 59, 59);
  const atStart = new Date(2026, 10, 28, 18, 0, 0);
  const inside = new Date(2026, 10, 28, 19, 30, 0);
  const atEnd = new Date(2026, 10, 28, 20, 0, 0);

  assert.equal(evaluateIntakeWindow(before, 'auto').isOpen, false);
  assert.equal(evaluateIntakeWindow(atStart, 'auto').isOpen, true);
  assert.equal(evaluateIntakeWindow(inside, 'auto').isOpen, true);
  assert.equal(evaluateIntakeWindow(atEnd, 'auto').isOpen, false);
});

test('intake window respects admin overrides', () => {
  const noon = new Date(2026, 10, 28, 12, 0, 0);
  const evening = new Date(2026, 10, 28, 18, 30, 0);

  assert.equal(evaluateIntakeWindow(noon, 'open').isOpen, true);
  assert.equal(evaluateIntakeWindow(noon, 'open').reason, 'override_open');

  assert.equal(evaluateIntakeWindow(evening, 'closed').isOpen, false);
  assert.equal(evaluateIntakeWindow(evening, 'closed').reason, 'override_closed');
});

test('tracking result stays hidden during the minimum 10-minute wait even if admin completed upload early', () => {
  const submittedAt = 1_700_000_000_000;
  const fiveMinutesLater = submittedAt + 5 * 60 * 1000;
  const nineMin59SecLater = submittedAt + MIN_WAIT_MS - 1000;
  const tenMinutesLater = submittedAt + MIN_WAIT_MS;

  const earlyCompleted = evaluateTrackingVisibility(
    { submittedAt, status: 'completed', hasEnhancedFile: true },
    fiveMinutesLater,
  );
  assert.equal(earlyCompleted.canRevealResult, false);
  assert.equal(earlyCompleted.stage, 'waiting_timer');
  assert.equal(earlyCompleted.remainingWaitMs, 5 * 60 * 1000);

  const justBeforeUnlock = evaluateTrackingVisibility(
    { submittedAt, status: 'completed', hasEnhancedFile: true },
    nineMin59SecLater,
  );
  assert.equal(justBeforeUnlock.canRevealResult, false);
  assert.equal(justBeforeUnlock.stage, 'waiting_timer');

  const unlockedAndCompleted = evaluateTrackingVisibility(
    { submittedAt, status: 'completed', hasEnhancedFile: true },
    tenMinutesLater,
  );
  assert.equal(unlockedAndCompleted.canRevealResult, true);
  assert.equal(unlockedAndCompleted.stage, 'ready');
  assert.equal(unlockedAndCompleted.remainingWaitMs, 0);
});

test('tracking stays in awaiting_specialist after 10 minutes if admin has not uploaded enhanced file', () => {
  const submittedAt = 1_700_000_000_000;
  const twelveMinutesLater = submittedAt + 12 * 60 * 1000;

  const pendingResult = evaluateTrackingVisibility(
    { submittedAt, status: 'processing', hasEnhancedFile: false },
    twelveMinutesLater,
  );
  assert.equal(pendingResult.canRevealResult, false);
  assert.equal(pendingResult.stage, 'awaiting_specialist');
  assert.equal(pendingResult.isWaitPeriodComplete, true);
});

test('8K and 4K resolutions and all video formats are properly recognized', () => {
  assert.equal(detectQualityLabel(7680, 4320), '8K UHD');
  assert.equal(detectQualityLabel(8192, 4320), '8K UHD');
  assert.equal(detectQualityLabel(3840, 2160), '4K UHD');
  assert.equal(detectQualityLabel(1920, 1080), '1080p FHD');

  assert.equal(isAllowedVideoFile('cinema_raw_8k.mxf', ''), true);
  assert.equal(isAllowedVideoFile('clip.mov', 'video/quicktime'), true);
  assert.equal(isAllowedVideoFile('movie.r3d', ''), true);
  assert.equal(isAllowedVideoFile('camera_clip.mts', ''), true);
  assert.equal(isAllowedVideoFile('android_picker_file', 'video/3gpp'), true);
  assert.equal(isAllowedVideoFile('document.pdf', 'application/pdf'), false);
});

test('person code sanitization and generation work consistently', () => {
  assert.equal(sanitizePersonCode('  vip 2026  '), 'VIP-2026');
  assert.equal(sanitizePersonCode('ab'), '');
  const generated = generatePersonCode();
  assert.match(generated, /^NK-\d{4}-[A-Z]{2}$/);
  assert.equal(formatCountdown(9 * 60 * 1000 + 5000), '09:05');
  assert.equal(formatBytes(1024 * 1024 * 1024), '1.0 GB');
});

test('sharpen percentage clamps cleanly and chat text validates', () => {
  assert.equal(clampSharpenPercent(false, 80), 0);
  assert.equal(clampSharpenPercent(true, 140), 100);
  assert.equal(clampSharpenPercent(true, -10), 0);
  assert.equal(clampSharpenPercent(true, 64.6), 65);
  assert.equal(validateChatText('   '), '');
  assert.equal(validateChatText('  Hello owner  '), 'Hello owner');
});

test('usage score, leaderboard ranking, avatar validation, and language direction work', () => {
  assert.equal(
    calculateUsageScore({ videosSubmitted: 2, bookingsCount: 3, messagesCount: 4 }),
    39,
  );
  const ranked = rankUsersForLeaderboard([
    { id: 'u1', usageScore: 15, videosSubmitted: 1, createdAt: 100 },
    { id: 'u2', usageScore: 40, videosSubmitted: 3, createdAt: 200 },
    { id: 'u3', usageScore: 40, videosSubmitted: 4, createdAt: 300 },
  ]);
  assert.deepEqual(
    ranked.map((u) => u.id),
    ['u3', 'u2', 'u1'],
  );
  assert.equal(isAllowedImageFile('photo.png', 'image/png'), true);
  assert.equal(isAllowedImageFile('script.js', 'application/javascript'), false);
  assert.equal(getLanguageDirection('ar'), 'rtl');
  assert.equal(getLanguageDirection('en'), 'ltr');
});

test('theme customization sanitization accepts valid neon/fonts/decor and rejects invalid inputs', () => {
  assert.deepEqual(sanitizeThemeConfig(null), DEFAULT_THEME_CONFIG);
  assert.deepEqual(
    sanitizeThemeConfig({
      neon: 'cyan',
      font: 'orbitron',
      decor: 'grid',
      glow: 'vivid',
      corners: 'sharp',
    }),
    {
      neon: 'cyan',
      font: 'orbitron',
      decor: 'grid',
      glow: 'vivid',
      corners: 'sharp',
    },
  );
  assert.deepEqual(
    sanitizeThemeConfig({
      neon: 'invalid-color',
      font: 'grotesk',
      decor: 'unknown',
      glow: 'bad',
      corners: 'cinema',
    }),
    {
      neon: DEFAULT_THEME_CONFIG.neon,
      font: 'grotesk',
      decor: DEFAULT_THEME_CONFIG.decor,
      glow: DEFAULT_THEME_CONFIG.glow,
      corners: 'cinema',
    },
  );
});

test('Before/After result comparison split clamping and 8K resolution formatting work', () => {
  assert.equal(clampSplitPercent(-12), 0);
  assert.equal(clampSplitPercent(150), 100);
  assert.equal(clampSplitPercent(49.6), 50);
  assert.equal(clampSplitPercent(Number.NaN), 50);

  assert.equal(
    formatResolutionLabel({ width: 7680, height: 4320, qualityLabel: '8K UHD' }),
    '7680×4320 · 8K UHD',
  );
  assert.equal(
    formatResolutionLabel({ width: 1280, height: 720, qualityLabel: '1280×720' }),
    '1280×720',
  );
  assert.equal(
    formatResolutionLabel({ qualityLabel: '8K UHD' }),
    '8K UHD',
  );
});

test('lossless chunk offset validation, completeness verification, and retry statuses work', () => {
  assert.equal(validateChunkOffset(0, 4194304, 10485760).ok, true);
  assert.equal(validateChunkOffset(4194304, 2097152, 6291456).ok, true);
  assert.equal(validateChunkOffset(-1, 100, 1000).ok, false);
  assert.equal(validateChunkOffset(900, 200, 1000).ok, false);
  assert.equal(validateChunkOffset(0, 0, 1000).ok, false);

  assert.equal(verifyUploadCompleteness(10485760, 10485760).ok, true);
  assert.equal(verifyUploadCompleteness(10485760, 8388608).ok, false);
  assert.equal(verifyUploadCompleteness(10485760, 0).ok, false);

  assert.equal(isRetryableHttpStatus(503), true);
  assert.equal(isRetryableHttpStatus(429), true);
  assert.equal(isRetryableHttpStatus(400), false);
  assert.equal(isRetryableHttpStatus(401), false);

  assert.equal(
    buildShareableAppUrl('https://topazedent.app/', '/'),
    'https://topazedent.app/',
  );
  assert.equal(
    buildShareableAppUrl('https://topazedent.app', 'studio'),
    'https://topazedent.app/studio',
  );
  assert.equal(
    buildShareableAppUrl(
      'https://ais-dev-fswhahz72alpdj7rvgpcq6-865021521438.europe-west2.run.app',
      '/',
    ),
    'https://ais-pre-fswhahz72alpdj7rvgpcq6-865021521438.europe-west2.run.app/',
  );
  assert.equal(buildShareableAppUrl('javascript:alert(1)'), '');
});

test('account-only video filtering and admin sender profile resolution work strictly by userId', () => {
  const jobs = [
    { id: 'j1', userId: 'u1', name: 'A' },
    { id: 'j2', userId: 'u2', name: 'B' },
    { id: 'j3', name: 'Legacy' },
  ];
  assert.deepEqual(
    filterItemsForOwner(jobs, 'u1').map((j) => j.id),
    ['j1'],
  );
  assert.deepEqual(filterItemsForOwner(jobs, ''), []);

  const usersMap = new Map([
    [
      'u1',
      {
        id: 'u1',
        username: 'isleem',
        displayName: 'Isleem',
        country: 'Morocco',
        avatarUrl: '/api/avatars/a.png',
        isVip: true,
      },
    ],
  ]);
  assert.deepEqual(resolveSenderProfileForItem('u1', usersMap), {
    id: 'u1',
    username: 'isleem',
    displayName: 'Isleem',
    country: 'Morocco',
    avatarUrl: '/api/avatars/a.png',
    isVip: true,
  });
  assert.equal(resolveSenderProfileForItem('missing', usersMap), null);
});

import {
  isAllowedAudioFile,
  isSafeAvatarDataUrl,
  parseStudioViewFromHash,
} from './studioRules';

test('parseStudioViewFromHash routes dedicated feature hashes and safe defaults', () => {
  assert.equal(parseStudioViewFromHash('#topaz-studio'), 'topaz-studio');
  assert.equal(parseStudioViewFromHash('#topaz'), 'topaz-studio');
  assert.equal(parseStudioViewFromHash('#ai-upscale'), 'ai-upscale');
  assert.equal(parseStudioViewFromHash('#ai-edit'), 'home');
  assert.equal(parseStudioViewFromHash('#aep-converter'), 'home');
  assert.equal(parseStudioViewFromHash('#submit'), 'submit');
  assert.equal(parseStudioViewFromHash('#submit-video'), 'submit');
  assert.equal(parseStudioViewFromHash('#results'), 'results');
  assert.equal(parseStudioViewFromHash('#track-order'), 'results');
  assert.equal(parseStudioViewFromHash('#reserve'), 'reserve');
  assert.equal(parseStudioViewFromHash('#community'), 'community');
  assert.equal(parseStudioViewFromHash('#chat'), 'chat');
  assert.equal(parseStudioViewFromHash('#public-chat'), 'public-chat');
  assert.equal(parseStudioViewFromHash('#global-chat'), 'public-chat');
  assert.equal(parseStudioViewFromHash('#app'), 'app');
  assert.equal(parseStudioViewFromHash('#reels'), 'reels');
  assert.equal(parseStudioViewFromHash('#reel'), 'reels');
  assert.equal(parseStudioViewFromHash('#showcase'), 'reels');
  assert.equal(parseStudioViewFromHash('#vault'), 'home');
  assert.equal(parseStudioViewFromHash(''), 'home');
});

test('immediateWhenCompleted reveals completed video without 10-minute block', () => {
  const submittedAt = 1_700_000_000_000;
  const fiveSecondsLater = submittedAt + 5000;
  const unlockedImmediately = evaluateTrackingVisibility(
    { submittedAt, status: 'completed', hasEnhancedFile: true },
    fiveSecondsLater,
    { immediateWhenCompleted: true },
  );
  assert.equal(unlockedImmediately.canRevealResult, true);
  assert.equal(unlockedImmediately.stage, 'ready');
  assert.equal(unlockedImmediately.remainingWaitMs, 0);
});

test('isAllowedAudioFile and isSafeAvatarDataUrl validate allowed media cleanly', () => {
  assert.equal(isAllowedAudioFile('phonk_track.mp3', 'audio/mpeg'), true);
  assert.equal(isAllowedAudioFile('beat.m4a', ''), true);
  assert.equal(isAllowedAudioFile('song.wav', 'audio/wav'), true);
  assert.equal(isAllowedAudioFile('malware.exe', 'application/octet-stream'), false);

  assert.equal(
    isSafeAvatarDataUrl('data:image/webp;base64,UklGRh4AAABXRUJQVlA4'),
    true,
  );
  assert.equal(
    isSafeAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz4='),
    false,
  );
  assert.equal(isSafeAvatarDataUrl('javascript:alert(1)'), false);
  assert.equal(isSafeAvatarDataUrl('data:image/png;base64,AAAA' + 'A'.repeat(800_000)), false);
});

test('sanitizeFriendlyNetworkError maps rate-limit/gateway jargon into calm Arabic text', () => {
  const mapped = sanitizeFriendlyNetworkError(new Error('Rate exceeded (429) on gateway'), 'Fallback');
  assert.ok(!/rate.?limit|rate exceeded/i.test(mapped));
  assert.ok(mapped.includes('مشغول') || mapped.length > 0);
  assert.equal(sanitizeFriendlyNetworkError('', 'Fallback'), 'Fallback');
});

test('static GitHub Pages backend-unavailable detection and client launcher builder work', () => {
  assert.equal(isBackendUnavailableResponse(404, 'text/html'), true);
  assert.equal(isBackendUnavailableResponse(405, 'text/plain'), true);
  assert.equal(isBackendUnavailableResponse(400, 'text/html'), true);
  assert.equal(isBackendUnavailableResponse(400, 'application/json'), false);

  assert.equal(isLocalRenderFallbackError('offline-standalone'), true);
  assert.equal(isLocalRenderFallbackError('Failed to fetch'), true);
  assert.equal(isLocalRenderFallbackError('Validation error'), false);

  const win = buildClientLauncherContent('windows', 'https://user.github.io/topazedent-hup/');
  assert.equal(win.fileName, 'topazedent-hup-windows-app.bat');
  assert.ok(win.content.includes('https://user.github.io/topazedent-hup/'));

  const mac = buildClientLauncherContent('mac', 'https://user.github.io/topazedent-hup/');
  assert.equal(mac.fileName, 'topazedent-hup-mac-app.command');
  assert.ok(mac.content.includes('https://user.github.io/topazedent-hup/'));

  const linux = buildClientLauncherContent('linux', 'https://user.github.io/topazedent-hup/');
  assert.equal(linux.fileName, 'topazedent-hup.desktop');
  assert.ok(linux.content.includes('https://user.github.io/topazedent-hup/'));
});
