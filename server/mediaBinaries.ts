import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import ffmpegStatic from 'ffmpeg-static';

const require = createRequire(import.meta.url);
const ffprobeStatic = require('ffprobe-static') as { path?: string } | string;

let cachedFfmpegPath: string | null = null;
let cachedFfprobePath: string | null = null;

function ensureExecutable(binPath: string): boolean {
  try {
    if (!binPath || !fs.existsSync(binPath)) return false;
    try {
      fs.accessSync(binPath, fs.constants.X_OK);
    } catch {
      fs.chmodSync(binPath, 0o755);
    }
    return true;
  } catch {
    return false;
  }
}

function canExecuteBinary(binPath: string): boolean {
  try {
    execFileSync(binPath, ['-version'], { stdio: 'ignore', timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

let cachedEditFfmpegInfo: {
  binPath: string;
  supportsDrawtext: boolean;
  supportsFpsMode: boolean;
} | null = null;

function checkFfmpegFpsModeSupport(binPath: string): boolean {
  try {
    const versionOut = execFileSync(binPath, ['-version'], {
      encoding: 'utf8',
      timeout: 4000,
    });
    const m = versionOut.match(/ffmpeg version\s+(?:n)?(\d+)\./i);
    if (m && Number(m[1]) >= 5) return true;
    const helpOut = execFileSync(binPath, ['-hide_banner', '-h'], {
      encoding: 'utf8',
      timeout: 4000,
    });
    return /\bfps_mode\b/.test(helpOut);
  } catch {
    return false;
  }
}

function binarySupportsDrawtextAndX264(binPath: string): boolean {
  try {
    const filters = execFileSync(binPath, ['-hide_banner', '-filters'], {
      encoding: 'utf8',
      timeout: 4000,
    });
    if (!/\bdrawtext\b/.test(filters)) return false;
    const encoders = execFileSync(binPath, ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
      timeout: 4000,
    });
    return /\blibx264\b/.test(encoders);
  } catch {
    return false;
  }
}

/**
 * Resolves the best FFmpeg binary for Edit Studio timelines,
 * preferring an installation that supports libfreetype `drawtext` + `libx264`.
 */
export function resolveEditFfmpegInfo(): {
  binPath: string;
  supportsDrawtext: boolean;
  supportsFpsMode: boolean;
} {
  if (cachedEditFfmpegInfo) return cachedEditFfmpegInfo;

  const staticPath = typeof ffmpegStatic === 'string' ? ffmpegStatic : '';
  for (const candidate of ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg', staticPath]) {
    if (candidate && canExecuteBinary(candidate) && binarySupportsDrawtextAndX264(candidate)) {
      cachedEditFfmpegInfo = {
        binPath: candidate,
        supportsDrawtext: true,
        supportsFpsMode: checkFfmpegFpsModeSupport(candidate),
      };
      return cachedEditFfmpegInfo;
    }
  }

  const fallbackBin = resolveFfmpegPath();
  cachedEditFfmpegInfo = {
    binPath: fallbackBin,
    supportsDrawtext: false,
    supportsFpsMode: checkFfmpegFpsModeSupport(fallbackBin),
  };
  return cachedEditFfmpegInfo;
}

/**
 * Resolves a guaranteed working FFmpeg executable path:
 * prefers bundled ffmpeg-static (works even on minimal Cloud Run images without system ffmpeg),
 * falling back to system PATH 'ffmpeg' if needed.
 */
export function resolveFfmpegPath(): string {
  if (cachedFfmpegPath) return cachedFfmpegPath;

  const staticPath = typeof ffmpegStatic === 'string' ? ffmpegStatic : '';
  if (staticPath && ensureExecutable(staticPath) && canExecuteBinary(staticPath)) {
    cachedFfmpegPath = staticPath;
    return cachedFfmpegPath;
  }

  for (const candidate of ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg']) {
    if (canExecuteBinary(candidate)) {
      cachedFfmpegPath = candidate;
      return cachedFfmpegPath;
    }
  }

  // Return static path or 'ffmpeg' as final fallback (caller will surface actionable error)
  cachedFfmpegPath = staticPath || 'ffmpeg';
  return cachedFfmpegPath;
}

/**
 * Resolves a guaranteed working FFprobe executable path:
 * prefers bundled ffprobe-static (works on Cloud Run shared deployments where system ffprobe is absent),
 * falling back to system PATH 'ffprobe' if needed.
 */
export function resolveFfprobePath(): string {
  if (cachedFfprobePath) return cachedFfprobePath;

  const staticObj = ffprobeStatic as unknown as { path?: string } | string | undefined;
  const staticPath =
    typeof staticObj === 'string'
      ? staticObj
      : typeof staticObj?.path === 'string'
        ? staticObj.path
        : '';

  if (staticPath && ensureExecutable(staticPath) && canExecuteBinary(staticPath)) {
    cachedFfprobePath = staticPath;
    return cachedFfprobePath;
  }

  for (const candidate of ['/usr/bin/ffprobe', '/usr/local/bin/ffprobe', 'ffprobe']) {
    if (canExecuteBinary(candidate)) {
      cachedFfprobePath = candidate;
      return cachedFfprobePath;
    }
  }

  cachedFfprobePath = staticPath || 'ffprobe';
  return cachedFfprobePath;
}
