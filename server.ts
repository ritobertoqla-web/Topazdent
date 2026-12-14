import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  AiJobType,
  AiStudioJobPublic,
  AiUpscaleTarget,
  BookingStatus,
  ChatMessage,
  ChatThread,
  EnhancementJob,
  HdrMode,
  IntakeMode,
  PublicChatMessage,
  PublicTrackingResponse,
  ReelItem,
  ReelPresetSnapshot,
  SavedTransitionPreset,
  UserFeedbackItem,
  UserProfilePublic,
  VideoBooking,
} from './src/types/studio';
import { resolveEditOwnerKey } from './src/utils/editStudioStorage';
import {
  MIN_WAIT_MS,
  buildShareableAppUrl,
  calculateUsageScore,
  clampSharpenPercent,
  detectQualityLabel,
  evaluateIntakeWindow,
  evaluateTrackingVisibility,
  filterItemsForOwner,
  generatePersonCode,
  isAllowedAudioFile,
  isAllowedImageFile,
  isAllowedVideoFile,
  isSafeAvatarDataUrl,
  rankUsersForLeaderboard,
  resolveSenderProfileForItem,
  sanitizePersonCode,
  validateChatText,
  validateChunkOffset,
  verifyUploadCompleteness,
} from './src/utils/studioRules';
import {
  estimateInitialProcessingSeconds,
  inspectEditFileWithAi,
  probeMediaFile,
  reviewVideoForTopazSettings,
  runAiUpscalePipeline,
  runEditStudioPipeline,
  runTopazRealPipeline,
  runUltra10xMasterPipeline,
} from './server/aiMediaEngine';
import {
  buildUltra10xMasterSettings,
  resolveUltra10xTargetPreset,
} from './src/utils/ultra10xEngine';
import {
  DEFAULT_EDIT_PROJECT,
  buildEditStudioFilterPlan,
  sanitizeEditStudioProject,
} from './src/utils/editStudioEngine';
import { buildSignedAndroidApkForOrigin } from './server/androidApkBuilder';
import {
  DEFAULT_TOPAZ_SETTINGS,
  sanitizeHdrControl,
  sanitizeManualColorControl,
  sanitizeTopazSettings,
} from './src/utils/topazEngine';
import {
  clampDistantSubjectsStrength,
  clampFaceRecoveryMultiplier,
} from './src/utils/aiStudioRules';
import {
  createInitialPresenceState,
  getPresenceSnapshot as getGlobalPresenceSnapshot,
  recordPresenceHeartbeat,
  removeActiveVisitor,
  sanitizeVisitorId,
  type PresenceStoreState,
} from './src/utils/presenceTracker';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, '.studio-data');
const ORIGINAL_DIR = path.resolve(DATA_DIR, 'uploads', 'original');
const ENHANCED_DIR = path.resolve(DATA_DIR, 'uploads', 'enhanced');
const AI_INPUT_DIR = path.resolve(DATA_DIR, 'ai-studio', 'inputs');
const AI_OUTPUT_DIR = path.resolve(DATA_DIR, 'ai-studio', 'outputs');
const REELS_DIR = path.resolve(DATA_DIR, 'reels');
const AVATARS_DIR = path.resolve(DATA_DIR, 'avatars');
const JOBS_FILE = path.resolve(DATA_DIR, 'jobs.json');
const AI_JOBS_FILE = path.resolve(DATA_DIR, 'ai-jobs.json');
const REELS_FILE = path.resolve(DATA_DIR, 'reels.json');
const FEEDBACK_FILE = path.resolve(DATA_DIR, 'feedback.json');
const CHATS_FILE = path.resolve(DATA_DIR, 'chats.json');
const PUBLIC_CHAT_FILE = path.resolve(DATA_DIR, 'public-chat.json');
const BOOKINGS_FILE = path.resolve(DATA_DIR, 'bookings.json');
const USERS_FILE = path.resolve(DATA_DIR, 'users.json');
const SETTINGS_FILE = path.resolve(DATA_DIR, 'settings.json');
const SESSIONS_FILE = path.resolve(DATA_DIR, 'upload-sessions.json');
const PRESENCE_FILE = path.resolve(DATA_DIR, 'presence.json');
const EDIT_TRANSITIONS_FILE = path.resolve(DATA_DIR, 'edit-studio-transitions.json');
const EDIT_DRAFTS_FILE = path.resolve(DATA_DIR, 'edit-studio-drafts.json');

const SESSION_SECRET_FILE = path.resolve(DATA_DIR, '.session-secret');

function loadOrCreateSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) return envSecret;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const existing = fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SESSION_SECRET_FILE, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const TOKEN_SECRET = loadOrCreateSessionSecret();
const FALLBACK_SALT = 'naqa-studio-vault-v1';
const FALLBACK_SCRYPT_HEX =
  '632e711e0c969be5d1de1b9902c9e1672ac2fe9dc65fc91d87048ff211f146a5';

interface StudioSettings {
  intakeMode: IntakeMode;
  studioUtcOffsetMinutes: number;
}

interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  country: string;
  passwordSalt: string;
  passwordHash: string;
  avatarFileName: string | null;
  avatarDataUrl?: string | null;
  isVip: boolean;
  videosSubmitted: number;
  bookingsCount: number;
  messagesCount: number;
  createdAt: number;
}

interface UploadSession {
  id: string;
  kind: 'original' | 'enhanced' | 'ai_video' | 'ai_audio' | 'ai_image';
  jobId: string;
  userId?: string;
  visitorId?: string;
  storedName: string;
  targetPath: string;
  fileName: string;
  mimeType: string;
  expectedSize: number;
  receivedBytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  personCode?: string;
  senderUsername?: string;
  senderName?: string;
  country?: string;
  clientNotes?: string;
  sharpenEnabled?: boolean;
  sharpenPercent?: number;
  adminNotes?: string;
  createdAt: number;
}

const activeSessions = new Map<string, UploadSession>();
const failedLoginAttempts = new Map<string, { count: number; resetAt: number }>();
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function loadUploadSessions(): void {
  const stored = readJsonArray<UploadSession>(SESSIONS_FILE);
  const cutoff = Date.now() - SESSION_MAX_AGE_MS;
  activeSessions.clear();
  for (const s of stored) {
    if (s && s.id && s.createdAt >= cutoff) {
      activeSessions.set(s.id, s);
    }
  }
}

function saveUploadSessions(): void {
  writeJsonAtomic(SESSIONS_FILE, Array.from(activeSessions.values()));
}

function ensureDirectories(): void {
  fs.mkdirSync(ORIGINAL_DIR, { recursive: true });
  fs.mkdirSync(ENHANCED_DIR, { recursive: true });
  fs.mkdirSync(AI_INPUT_DIR, { recursive: true });
  fs.mkdirSync(AI_OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(REELS_DIR, { recursive: true });
  fs.mkdirSync(AVATARS_DIR, { recursive: true });
}

interface StoredAiUpscaleOptions {
  target: AiUpscaleTarget;
  sharpenPercent?: number;
  addNoisePercent: number;
  reduceNoisePercent: number;
  faceRecoveryEnabled: boolean;
  faceRecoveryStrength: number;
  faceRecoveryMultiplier: number;
  faceMicroDotsStrength: number;
  distantSubjectsEnabled: boolean;
  distantSubjectsStrength: number;
  hdrEnabled?: boolean;
  hdrMode?: HdrMode;
  hdrStrength?: number;
  oneClickUltraMax?: boolean;
  colorAdjustmentEnabled?: boolean;
  colorSaturation?: number;
  colorContrast?: number;
  colorBrightness?: number;
  colorGamma?: number;
}

interface StoredAiJob extends AiStudioJobPublic {
  userId?: string;
  ownerVisitorId?: string;
  pipStoredNames?: Record<string, string>;
  inputVideoStoredName: string;
  inputVideoFromPublic?: boolean;
  inputAudioStoredName?: string;
  outputVideoStoredName?: string;
  previewVideoStoredName?: string;
  inputPreviewStoredName?: string;
  upscaleOptions?: StoredAiUpscaleOptions;
  importedPresetName?: string;
}

interface StoredReelItem extends ReelItem {
  storedFileName: string;
  likedViewerKeys: string[];
  publisherViewerKey?: string;
}

function loadReels(): StoredReelItem[] {
  return readJsonArray<StoredReelItem>(REELS_FILE);
}

function saveReels(reels: StoredReelItem[]): void {
  writeJsonAtomic(REELS_FILE, reels);
}

function toPublicReel(item: StoredReelItem, viewerKey?: string): ReelItem {
  const likedSet = Array.isArray(item.likedViewerKeys) ? item.likedViewerKeys : [];
  return {
    id: item.id,
    sourceJobId: item.sourceJobId,
    title: item.title,
    authorName: item.authorName,
    createdAt: item.createdAt,
    width: item.width,
    height: item.height,
    fps: item.fps,
    durationSec: item.durationSec,
    sizeBytes: item.sizeBytes,
    qualityLabel: item.qualityLabel,
    likesCount: Math.max(0, likedSet.length, Number(item.likesCount) || 0),
    likedByViewer: Boolean(viewerKey && likedSet.includes(viewerKey)),
    settingsSnapshot: item.settingsSnapshot,
  };
}

function loadFeedback(): UserFeedbackItem[] {
  return readJsonArray<UserFeedbackItem>(FEEDBACK_FILE);
}

function saveFeedback(items: UserFeedbackItem[]): void {
  writeJsonAtomic(FEEDBACK_FILE, items);
}

const cloudJobQueue: string[] = [];
let activeCloudJobId: string | null = null;
const editStudioJobQueue: string[] = [];
let activeEditJobId: string | null = null;
const activeJobControllers = new Map<string, AbortController>();

function getCloudQueuePosition(jobId: string): number | undefined {
  if (activeCloudJobId === jobId || activeEditJobId === jobId) return 0;
  const idx = cloudJobQueue.indexOf(jobId);
  if (idx >= 0) return idx + 1;
  const eIdx = editStudioJobQueue.indexOf(jobId);
  return eIdx >= 0 ? eIdx + 1 : undefined;
}

function loadAiJobs(): StoredAiJob[] {
  return readJsonArray<StoredAiJob>(AI_JOBS_FILE);
}

function saveAiJobs(jobs: StoredAiJob[]): void {
  writeJsonAtomic(AI_JOBS_FILE, jobs);
}

function toPublicAiJob(job: StoredAiJob, includeToken?: string): AiStudioJobPublic {
  const queuePos =
    job.status === 'queued' || job.status === 'analyzing_ai' || job.status === 'rendering_ffmpeg'
      ? getCloudQueuePosition(job.id)
      : undefined;
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    progressPct: job.progressPct,
    stageLabel: job.stageLabel,
    estimatedRemainingSec: job.estimatedRemainingSec,
    startedAtMs: job.startedAtMs,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt ?? job.completedAt ?? job.createdAt,
    completedAt: job.completedAt,
    error: job.error,
    upscaleTarget: job.upscaleTarget,
    addNoisePercent: job.addNoisePercent,
    reduceNoisePercent: job.reduceNoisePercent,
    faceRecoveryMultiplier: job.faceRecoveryMultiplier,
    faceMicroDotsStrength: job.faceMicroDotsStrength,
    distantSubjectsEnabled: job.distantSubjectsEnabled,
    distantSubjectsStrength: job.distantSubjectsStrength,
    hdrEnabled: job.upscaleOptions?.hdrEnabled ?? job.topazSettings?.hdrEnabled,
    hdrMode: job.upscaleOptions?.hdrMode ?? job.topazSettings?.hdrMode,
    hdrStrength: job.upscaleOptions?.hdrStrength ?? job.topazSettings?.hdrStrength,
    oneClickUltraMax: job.upscaleOptions?.oneClickUltraMax ?? job.oneClickUltraMax,
    ultra10xMaster: job.type === 'ultra_10x' || job.ultra10xMaster,
    hdrBlendSummary: job.hdrBlendSummary,
    colorAdjustmentEnabled: job.upscaleOptions?.colorAdjustmentEnabled ?? job.topazSettings?.colorAdjustmentEnabled,
    colorSaturation: job.upscaleOptions?.colorSaturation ?? job.topazSettings?.colorSaturation,
    colorContrast: job.upscaleOptions?.colorContrast ?? job.topazSettings?.colorContrast,
    colorBrightness: job.upscaleOptions?.colorBrightness ?? job.topazSettings?.colorBrightness,
    colorGamma: job.upscaleOptions?.colorGamma ?? job.topazSettings?.colorGamma,
    queuePosition: queuePos,
    inputVideo: job.inputVideo,
    inputAudio: job.inputAudio,
    outputVideo: job.outputVideo,
    upscaleAnalysis: job.upscaleAnalysis,
    topazSettings: job.topazSettings,
    topazReport: job.topazReport,
    editProject: job.editProject,
    editSummary: job.editSummary,
    jobToken: includeToken,
  };
}

function signAiJobToken(jobId: string): string {
  return signToken({ role: 'ai_job', jobId }, 14 * 24 * 60 * 60 * 1000);
}

function extractAuthorizedAiJob(req: Request, job: StoredAiJob): boolean {
  const bearerUser = extractUserIdFromReq(req);
  if (bearerUser && job.userId && bearerUser === job.userId) {
    return true;
  }
  // Signed-in users must never read another user's or mismatched job
  if (bearerUser && job.userId && job.userId !== bearerUser) {
    return false;
  }
  const headerToken = typeof req.headers['x-ai-job-token'] === 'string'
    ? req.headers['x-ai-job-token']
    : '';
  const queryToken =
    typeof req.query.jobToken === 'string'
      ? req.query.jobToken
      : typeof req.query.token === 'string'
        ? req.query.token
        : '';
  const candidate = headerToken || queryToken;
  if (candidate) {
    const parsed = verifySignedToken(candidate);
    if (parsed && parsed.role === 'ai_job' && parsed.jobId === job.id) {
      return true;
    }
  }
  if (!bearerUser && !job.userId && job.ownerVisitorId) {
    const rawVisitor =
      (typeof req.headers['x-visitor-id'] === 'string' && req.headers['x-visitor-id']) ||
      (typeof req.query.visitorId === 'string' && req.query.visitorId) ||
      '';
    const reqVisitor = rawVisitor ? sanitizeVisitorId(rawVisitor) : '';
    if (reqVisitor && reqVisitor === job.ownerVisitorId) {
      return true;
    }
  }
  return false;
}

function extractEditOwnerFromReq(req: Request): {
  userId?: string;
  visitorId?: string;
  ownerKey: string;
} {
  const userId = extractUserIdFromReq(req);
  const rawVisitor =
    (typeof req.headers['x-visitor-id'] === 'string' && req.headers['x-visitor-id']) ||
    (typeof req.query.visitorId === 'string' && req.query.visitorId) ||
    (req.body && typeof req.body.visitorId === 'string' ? req.body.visitorId : '');
  const visitorId = rawVisitor ? sanitizeVisitorId(rawVisitor) : undefined;
  return {
    userId,
    visitorId,
    ownerKey: resolveEditOwnerKey(userId, visitorId),
  };
}

function confinePath(baseDir: string, fileName: string): string {
  const safeName = path.basename(fileName);
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safeName);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolvedTarget;
}

function sendRangeDownload(
  req: Request,
  res: Response,
  filePath: string,
  rawFileName: string,
  mimeType = 'video/mp4',
): void {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const safeName =
    String(rawFileName || 'video-output.mp4')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .trim() || 'video-output.mp4';
  const asciiName = safeName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '') || 'video-output.mp4';
  const encodedName = encodeURIComponent(safeName).replace(/['()]/g, escape).replace(/\*/g, '%2A');

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mimeType || 'video/mp4');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
  );
  res.setHeader('Cache-Control', 'private, max-age=300, no-transform');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', String(totalSize));
    res.status(200).end();
    return;
  }

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
  if (rangeHeader && totalSize > 0) {
    const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
    if (!match || (match[1] === '' && match[2] === '')) {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).end();
      return;
    }

    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : totalSize - 1;

    if (match[1] === '' && match[2] !== '') {
      const suffixLen = Number(match[2]);
      start = Math.max(0, totalSize - suffixLen);
      end = totalSize - 1;
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).end();
      return;
    }

    end = Math.min(totalSize - 1, end);
    const chunkLen = end - start + 1;

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkLen));

    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    stream.pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(totalSize));
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.destroy();
  });
  stream.pipe(res);
}

function readJsonArray<T>(filePath: string): T[] {
  ensureDirectories();
  if (!fs.existsSync(filePath)) {
    writeJsonAtomic(filePath, []);
    return [];
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDirectories();
  const tmpFile = `${filePath}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function loadSettings(): StudioSettings {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      const mode: IntakeMode =
        raw.intakeMode === 'open' ||
        raw.intakeMode === 'closed' ||
        raw.intakeMode === 'auto'
          ? raw.intakeMode
          : 'open';
      const offset = Number.isFinite(raw.studioUtcOffsetMinutes)
        ? Number(raw.studioUtcOffsetMinutes)
        : -new Date().getTimezoneOffset();
      return { intakeMode: mode, studioUtcOffsetMinutes: offset };
    }
  } catch {
    // Fallback
  }
  const initial: StudioSettings = {
    intakeMode: 'open',
    studioUtcOffsetMinutes: -new Date().getTimezoneOffset(),
  };
  writeJsonAtomic(SETTINGS_FILE, initial);
  return initial;
}

function getStudioNowDate(offsetMinutes: number): Date {
  const now = new Date();
  const localOffset = -now.getTimezoneOffset();
  const diffMs = (offsetMinutes - localOffset) * 60 * 1000;
  return new Date(now.getTime() + diffMs);
}

function loadJobs(): EnhancementJob[] {
  return readJsonArray<EnhancementJob>(JOBS_FILE);
}

function saveJobs(jobs: EnhancementJob[]): void {
  writeJsonAtomic(JOBS_FILE, jobs);
}

function loadChats(): ChatThread[] {
  return readJsonArray<ChatThread>(CHATS_FILE);
}

function saveChats(chats: ChatThread[]): void {
  writeJsonAtomic(CHATS_FILE, chats);
}

function loadPublicChat(): PublicChatMessage[] {
  return readJsonArray<PublicChatMessage>(PUBLIC_CHAT_FILE);
}

function savePublicChat(messages: PublicChatMessage[]): void {
  writeJsonAtomic(PUBLIC_CHAT_FILE, messages.slice(-250));
}

function loadBookings(): VideoBooking[] {
  return readJsonArray<VideoBooking>(BOOKINGS_FILE);
}

function saveBookings(bookings: VideoBooking[]): void {
  writeJsonAtomic(BOOKINGS_FILE, bookings);
}

function loadUsers(): StoredUser[] {
  return readJsonArray<StoredUser>(USERS_FILE);
}

function saveUsers(users: StoredUser[]): void {
  writeJsonAtomic(USERS_FILE, users);
}

function toPublicUser(user: StoredUser): UserProfilePublic {
  let avatarUrl: string | null = null;
  if (user.avatarFileName) {
    const safeFile = path.basename(user.avatarFileName);
    const diskPath = path.join(AVATARS_DIR, safeFile);
    if (fs.existsSync(diskPath)) {
      avatarUrl = `/api/avatars/${encodeURIComponent(safeFile)}`;
    } else if (isSafeAvatarDataUrl(user.avatarDataUrl)) {
      try {
        const match = user.avatarDataUrl.match(/^data:image\/[^;]+;base64,(.+)$/i);
        if (match) {
          fs.mkdirSync(AVATARS_DIR, { recursive: true });
          fs.writeFileSync(diskPath, Buffer.from(match[1], 'base64'));
          avatarUrl = `/api/avatars/${encodeURIComponent(safeFile)}`;
        }
      } catch {
        avatarUrl = user.avatarDataUrl;
      }
    }
  }
  if (!avatarUrl && isSafeAvatarDataUrl(user.avatarDataUrl)) {
    avatarUrl = user.avatarDataUrl;
  }

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    country: user.country,
    avatarUrl,
    isVip: Boolean(user.isVip),
    videosSubmitted: user.videosSubmitted || 0,
    bookingsCount: user.bookingsCount || 0,
    messagesCount: user.messagesCount || 0,
    usageScore: calculateUsageScore({
      videosSubmitted: user.videosSubmitted || 0,
      bookingsCount: user.bookingsCount || 0,
      messagesCount: user.messagesCount || 0,
    }),
    createdAt: user.createdAt,
  };
}

function incrementUserMetric(
  userId: string | undefined,
  field: 'videosSubmitted' | 'bookingsCount' | 'messagesCount',
): void {
  if (!userId) return;
  const users = loadUsers();
  const user = users.find((u) => u.id === userId);
  if (!user) return;
  user[field] = (user[field] || 0) + 1;
  saveUsers(users);
}

function verifyAdminPasscode(input: string): boolean {
  const trimmed = String(input || '').trim();
  const derived = crypto.scryptSync(trimmed, FALLBACK_SALT, 32);
  const expected = Buffer.from(FALLBACK_SCRYPT_HEX, 'hex');
  if (crypto.timingSafeEqual(derived, expected)) {
    return true;
  }
  const configured = process.env.ADMIN_PASSCODE?.trim();
  if (configured && configured !== 'MY_ADMIN_PASSCODE') {
    const a = Buffer.from(trimmed, 'utf8');
    const b = Buffer.from(configured, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}

function signToken(
  payloadObj: Record<string, unknown>,
  ttlMs = 7 * 24 * 60 * 60 * 1000,
): string {
  const payload = Buffer.from(
    JSON.stringify({
      ...payloadObj,
      exp: Date.now() + ttlMs,
      nonce: crypto.randomBytes(12).toString('hex'),
    }),
    'utf8',
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySignedToken(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(payloadB64)
    .digest('base64url');
  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    );
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function verifyAdminToken(token: string): boolean {
  const parsed = verifySignedToken(token);
  return Boolean(parsed && parsed.role === 'specialist');
}

function verifyAdminDownloadToken(token: string, jobId: string): boolean {
  const parsed = verifySignedToken(token);
  return Boolean(
    parsed &&
      parsed.role === 'admin_download' &&
      parsed.jobId === jobId,
  );
}

function verifyMemberMediaToken(token: string, jobId: string): string | null {
  const parsed = verifySignedToken(token);
  if (
    parsed &&
    parsed.role === 'member_media' &&
    parsed.jobId === jobId &&
    typeof parsed.userId === 'string'
  ) {
    return parsed.userId;
  }
  return null;
}

function extractUserIdFromReq(req: Request): string | undefined {
  const auth = req.headers.authorization || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return undefined;
  const parsed = verifySignedToken(match[1]);
  if (!parsed || parsed.role !== 'member' || typeof parsed.userId !== 'string') {
    return undefined;
  }
  return parsed.userId;
}

function extractAuthorizedMemberForJob(req: Request, jobId: string): string | null {
  const bearerUserId = extractUserIdFromReq(req);
  if (bearerUserId) return bearerUserId;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  if (queryToken) {
    return verifyMemberMediaToken(queryToken, jobId);
  }
  return null;
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const auth = req.headers.authorization || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match || !verifyAdminToken(match[1])) {
    res.status(401).json({ error: 'Unauthorized. Please enter the admin passcode.' });
    return;
  }
  next();
}

function requireUser(req: Request, res: Response, next: NextFunction): void {
  const userId = extractUserIdFromReq(req);
  if (!userId) {
    res.status(401).json({ error: 'Please sign in to your account first.' });
    return;
  }
  (req as Request & { userId?: string }).userId = userId;
  next();
}

function buildPublicTrackingPayload(
  job: EnhancementJob,
  nowMs: number,
  mediaToken?: string,
): PublicTrackingResponse {
  const evaluation = evaluateTrackingVisibility(
    {
      submittedAt: job.submittedAt,
      status: job.status,
      hasEnhancedFile: Boolean(job.enhancedFile),
    },
    nowMs,
    { immediateWhenCompleted: true },
  );

  const payload: PublicTrackingResponse = {
    id: job.id,
    personCode: job.personCode,
    senderName: job.senderName,
    senderUsername: job.senderUsername,
    country: job.country,
    clientNotes: job.clientNotes,
    sharpenEnabled: Boolean(job.sharpenEnabled),
    sharpenPercent: Number(job.sharpenPercent || 0),
    status: job.status,
    submittedAt: job.submittedAt,
    unlockAt: evaluation.unlockAtMs,
    serverNow: nowMs,
    stage: evaluation.stage,
    canRevealResult: evaluation.canRevealResult,
    remainingWaitMs: evaluation.remainingWaitMs,
    mediaToken,
    originalFile: {
      fileName: job.originalFile.fileName,
      sizeBytes: job.originalFile.sizeBytes,
      width: job.originalFile.width,
      height: job.originalFile.height,
      durationSec: job.originalFile.durationSec,
      qualityLabel: job.originalFile.qualityLabel,
    },
  };

  if (evaluation.canRevealResult && job.enhancedFile) {
    payload.enhancedFile = {
      fileName: job.enhancedFile.fileName,
      sizeBytes: job.enhancedFile.sizeBytes,
      width: job.enhancedFile.width,
      height: job.enhancedFile.height,
      durationSec: job.enhancedFile.durationSec,
      qualityLabel: job.enhancedFile.qualityLabel,
      completedAt: job.completedAt,
      adminNotes: job.adminNotes,
    };
  }

  return payload;
}

function resolveJobInputPath(job: StoredAiJob): string {
  return job.inputVideoFromPublic
    ? confinePath(path.resolve(ROOT_DIR, 'public', 'assets', 'aistudio'), job.inputVideoStoredName)
    : confinePath(AI_INPUT_DIR, job.inputVideoStoredName);
}

function unlinkAiArtifactQuietly(dir: string, fileName?: string): void {
  if (!fileName) return;
  try {
    const full = confinePath(dir, fileName);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // Ignore file cleanup errors
  }
}

function pruneAiJobsList(jobs: StoredAiJob[], maxRetained = 50): StoredAiJob[] {
  const active: StoredAiJob[] = [];
  const finished: StoredAiJob[] = [];
  for (const job of jobs) {
    if (
      job.status === 'queued' ||
      job.status === 'analyzing_ai' ||
      job.status === 'rendering_ffmpeg'
    ) {
      active.push(job);
    } else {
      finished.push(job);
    }
  }
  const keepFinishedCount = Math.max(0, maxRetained - active.length);
  const dropped = finished.slice(keepFinishedCount);
  for (const oldJob of dropped) {
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, oldJob.outputVideoStoredName);
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, oldJob.previewVideoStoredName);
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, oldJob.inputPreviewStoredName);
    if (!oldJob.inputVideoFromPublic) {
      unlinkAiArtifactQuietly(AI_INPUT_DIR, oldJob.inputVideoStoredName);
    }
  }
  return [...active, ...finished.slice(0, keepFinishedCount)].sort(
    (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
  );
}

async function executeCloudJob(jobId: string): Promise<void> {
  const initialList = loadAiJobs();
  const job = initialList.find((j) => j.id === jobId);
  if (!job) return;

  let inputVideoPath = '';
  try {
    inputVideoPath = resolveJobInputPath(job);
  } catch {
    inputVideoPath = '';
  }

  if (!inputVideoPath || !fs.existsSync(inputVideoPath)) {
    job.status = 'failed';
    job.progressPct = 0;
    job.estimatedRemainingSec = undefined;
    job.stageLabel = 'Cloud task failed — original video file is missing.';
    job.error = 'Original video file is unavailable on server disk. Please re-upload.';
    saveAiJobs(initialList);
    return;
  }

  const inputMeta = await probeMediaFile(
    inputVideoPath,
    job.inputVideo.fileName,
    job.inputVideo.mimeType,
  );
  const outputStoredName =
    job.type === 'ultra_10x'
      ? `${jobId}-ultra10x.mp4`
      : job.type === 'topaz_studio'
        ? `${jobId}-topaz.mp4`
        : job.type === 'edit_studio'
          ? `${jobId}-edit.mp4`
          : `${jobId}-upscaled.mp4`;
  const previewStoredName = `${jobId}-preview.mp4`;
  const inputPreviewStoredName = `${jobId}-inpreview.mp4`;
  const outputVideoPath = confinePath(AI_OUTPUT_DIR, outputStoredName);
  const previewVideoPath = confinePath(AI_OUTPUT_DIR, previewStoredName);
  const inputPreviewPath = confinePath(AI_OUTPUT_DIR, inputPreviewStoredName);

  let lastSavedAt = 0;
  let lastSavedStatus = '';
  let lastHadEta = typeof job.estimatedRemainingSec === 'number';
  const baselineEtaSec = estimateInitialProcessingSeconds({
    durationSec: inputMeta.durationSec,
    fps: inputMeta.fps,
    width: inputMeta.width,
    height: inputMeta.height,
    neuralEnabled:
      job.type === 'ultra_10x'
        ? true
        : job.type === 'topaz_studio'
          ? Boolean(job.topazSettings?.faceRecoveryEnabled || job.topazSettings?.distantSubjectsEnabled)
          : job.type === 'edit_studio'
            ? false
            : Boolean(job.upscaleOptions?.faceRecoveryEnabled ?? true) || Boolean(job.distantSubjectsEnabled),
    distantSubjectsEnabled: job.type === 'ultra_10x' ? true : Boolean(job.distantSubjectsEnabled),
  });
  const controller = new AbortController();
  activeJobControllers.set(jobId, controller);

  const updateProgress = (
    status: 'analyzing_ai' | 'rendering_ffmpeg',
    pct: number,
    label: string,
    etaSec?: number,
  ) => {
    if (controller.signal.aborted) return;
    const now = Date.now();
    const introducesEta = !lastHadEta && typeof etaSec === 'number';
    if (now - lastSavedAt < 500 && status === lastSavedStatus && pct < 98 && !introducesEta) {
      return;
    }
    lastSavedAt = now;
    lastSavedStatus = status;
    const list = loadAiJobs();
    const item = list.find((j) => j.id === jobId);
    if (item && item.status !== 'failed') {
      item.status = status;
      item.progressPct = pct;
      item.stageLabel = label;
      item.updatedAt = now;
      if (typeof etaSec === 'number') {
        item.estimatedRemainingSec = etaSec;
        lastHadEta = true;
      } else if (typeof item.estimatedRemainingSec !== 'number') {
        item.estimatedRemainingSec = baselineEtaSec;
        lastHadEta = true;
      }
      saveAiJobs(list);
    }
  };

  try {
    if (job.type === 'upscale') {
      const opts = job.upscaleOptions || {
        target: job.upscaleTarget || '2k_qhd',
        addNoisePercent: job.addNoisePercent ?? 0,
        reduceNoisePercent: job.reduceNoisePercent ?? 28,
        faceRecoveryEnabled: true,
        faceRecoveryStrength: 80,
        faceRecoveryMultiplier: job.faceRecoveryMultiplier ?? 1,
        faceMicroDotsStrength: job.faceMicroDotsStrength ?? 150,
        distantSubjectsEnabled: Boolean(job.distantSubjectsEnabled),
        distantSubjectsStrength: job.distantSubjectsStrength ?? 75,
      };
      updateProgress('analyzing_ai', 10, 'Preparing cloud video for AI quality analysis...', baselineEtaSec);
      const result = await runAiUpscalePipeline({
        inputVideoPath,
        outputVideoPath,
        previewVideoPath,
        inputPreviewPath,
        inputMeta,
        target: opts.target,
        sharpenPercent: opts.sharpenPercent,
        addNoisePercent: opts.addNoisePercent,
        reduceNoisePercent: opts.reduceNoisePercent,
        faceRecoveryEnabled: opts.faceRecoveryEnabled,
        faceRecoveryStrength: opts.faceRecoveryStrength,
        faceRecoveryMultiplier: opts.faceRecoveryMultiplier ?? job.faceRecoveryMultiplier ?? 1,
        faceMicroDotsStrength: opts.faceMicroDotsStrength,
        distantSubjectsEnabled: opts.distantSubjectsEnabled,
        distantSubjectsStrength: opts.distantSubjectsStrength,
        hdr: opts.hdrEnabled
          ? {
              hdrEnabled: opts.hdrEnabled,
              hdrMode: opts.hdrMode,
              hdrStrength: opts.hdrStrength,
            }
          : undefined,
        manualColor: opts.colorAdjustmentEnabled
          ? {
              colorAdjustmentEnabled: opts.colorAdjustmentEnabled,
              colorSaturation: opts.colorSaturation,
              colorContrast: opts.colorContrast,
              colorBrightness: opts.colorBrightness,
              colorGamma: opts.colorGamma,
            }
          : undefined,
        signal: controller.signal,
        onStage: updateProgress,
      });

      if (!controller.signal.aborted) {
        const list = loadAiJobs();
        const item = list.find((j) => j.id === jobId);
        if (item) {
          item.status = 'completed';
          item.progressPct = 100;
          item.estimatedRemainingSec = 0;
          item.stageLabel = 'AI quality restoration complete.';
          item.completedAt = Date.now();
          item.error = undefined;
          item.upscaleAnalysis = result.analysis;
          item.outputVideo = result.outputMeta;
          item.outputVideoStoredName = outputStoredName;
          item.previewVideoStoredName = result.previewGenerated ? previewStoredName : undefined;
          item.inputPreviewStoredName = result.inputPreviewGenerated
            ? inputPreviewStoredName
            : undefined;
          saveAiJobs(list);
        }
      }
    } else if (job.type === 'ultra_10x') {
      updateProgress('analyzing_ai', 10, 'Initializing Ultra 10× Master & Smart Adaptive HDR...', baselineEtaSec);
      const result = await runUltra10xMasterPipeline({
        inputVideoPath,
        outputVideoPath,
        previewVideoPath,
        inputPreviewPath,
        inputMeta,
        signal: controller.signal,
        onStage: updateProgress,
      });

      if (!controller.signal.aborted) {
        const list = loadAiJobs();
        const item = list.find((j) => j.id === jobId);
        if (item) {
          item.status = 'completed';
          item.progressPct = 100;
          item.estimatedRemainingSec = 0;
          item.stageLabel = 'Ultra 10× Master + Smart HDR complete.';
          item.completedAt = Date.now();
          item.error = undefined;
          item.topazSettings = result.settings;
          item.topazReport = result.report;
          item.hdrBlendSummary = result.hdrBlendSummary;
          item.outputVideo = result.outputMeta;
          item.outputVideoStoredName = outputStoredName;
          item.previewVideoStoredName = result.previewGenerated ? previewStoredName : undefined;
          item.inputPreviewStoredName = result.inputPreviewGenerated
            ? inputPreviewStoredName
            : undefined;
          saveAiJobs(list);
        }
      }
    } else if (job.type === 'edit_studio') {
      const editProject = sanitizeEditStudioProject(job.editProject || DEFAULT_EDIT_PROJECT);
      const pipMediaPaths: Record<string, string> = {};
      if (job.pipStoredNames) {
        for (const [pipId, stored] of Object.entries(job.pipStoredNames)) {
          try {
            const p = confinePath(AI_INPUT_DIR, stored);
            if (fs.existsSync(p)) pipMediaPaths[pipId] = p;
          } catch {
            // Skip invalid PIP path
          }
        }
      }
      updateProgress(
        'rendering_ffmpeg',
        12,
        `Exporting Edit Studio timeline (${editProject.targetCfrFps}fps CFR)...`,
        baselineEtaSec,
      );
      const result = await runEditStudioPipeline({
        inputVideoPath,
        outputVideoPath,
        previewVideoPath,
        inputPreviewPath,
        inputMeta,
        project: editProject,
        pipMediaPaths,
        signal: controller.signal,
        onStage: updateProgress,
      });

      if (!controller.signal.aborted) {
        const list = loadAiJobs();
        const item = list.find((j) => j.id === jobId);
        if (item) {
          item.status = 'completed';
          item.progressPct = 100;
          item.estimatedRemainingSec = 0;
          item.stageLabel = `CFR ${editProject.targetCfrFps}fps Edit MP4 export complete.`;
          item.completedAt = Date.now();
          item.error = undefined;
          item.editProject = editProject;
          item.editSummary = result.summary;
          item.outputVideo = result.outputMeta;
          item.outputVideoStoredName = outputStoredName;
          item.previewVideoStoredName = result.previewGenerated ? previewStoredName : undefined;
          item.inputPreviewStoredName = result.inputPreviewGenerated
            ? inputPreviewStoredName
            : undefined;
          saveAiJobs(list);
        }
      }
    } else {
      const settings = sanitizeTopazSettings(job.topazSettings || DEFAULT_TOPAZ_SETTINGS);
      updateProgress('rendering_ffmpeg', 10, `Rendering Topaz Engine (${settings.model})...`, baselineEtaSec);
      const result = await runTopazRealPipeline({
        inputVideoPath,
        outputVideoPath,
        previewVideoPath,
        inputPreviewPath,
        inputMeta,
        settings,
        importedPresetName: job.importedPresetName || settings.presetName,
        signal: controller.signal,
        onStage: updateProgress,
      });

      if (!controller.signal.aborted) {
        const list = loadAiJobs();
        const item = list.find((j) => j.id === jobId);
        if (item) {
          item.status = 'completed';
          item.progressPct = 100;
          item.estimatedRemainingSec = 0;
          item.stageLabel = `Topaz ${result.report.modelLabel} render complete.`;
          item.completedAt = Date.now();
          item.error = undefined;
          item.topazReport = result.report;
          item.outputVideo = result.outputMeta;
          item.outputVideoStoredName = outputStoredName;
          item.previewVideoStoredName = result.previewGenerated ? previewStoredName : undefined;
          item.inputPreviewStoredName = result.inputPreviewGenerated
            ? inputPreviewStoredName
            : undefined;
          saveAiJobs(list);
        }
      }
    }
  } catch (err) {
    const isCancelled =
      controller.signal.aborted ||
      (err instanceof Error && err.message === 'Cancelled by user.');
    if (isCancelled) {
      unlinkAiArtifactQuietly(AI_OUTPUT_DIR, outputStoredName);
      unlinkAiArtifactQuietly(AI_OUTPUT_DIR, previewStoredName);
      unlinkAiArtifactQuietly(AI_OUTPUT_DIR, inputPreviewStoredName);
    }
    const msg = isCancelled
      ? 'Cancelled by user.'
      : err instanceof Error
        ? err.message
        : job.type === 'ultra_10x'
          ? 'Ultra 10× Master processing failed.'
          : job.type === 'topaz_studio'
            ? 'Topaz cloud processing failed.'
            : job.type === 'edit_studio'
              ? 'Edit Studio MP4 export failed.'
              : 'AI cloud processing failed.';
    const list = loadAiJobs();
    const item = list.find((j) => j.id === jobId);
    if (item) {
      item.status = 'failed';
      item.progressPct = 0;
      item.estimatedRemainingSec = undefined;
      item.stageLabel = isCancelled
        ? 'Cancelled by user.'
        : job.type === 'ultra_10x'
          ? 'Ultra 10× Master processing failed.'
          : job.type === 'topaz_studio'
            ? 'Topaz processing failed.'
            : job.type === 'edit_studio'
              ? 'Edit Studio export failed.'
              : 'AI processing failed.';
      item.error = msg;
      saveAiJobs(list);
    }
  } finally {
    activeJobControllers.delete(jobId);
  }
}

async function pumpEditStudioQueue(): Promise<void> {
  if (activeEditJobId || editStudioJobQueue.length === 0) return;
  const nextId = editStudioJobQueue.shift()!;
  activeEditJobId = nextId;
  try {
    await executeCloudJob(nextId);
  } finally {
    activeEditJobId = null;
    if (editStudioJobQueue.length > 0) {
      void pumpEditStudioQueue();
    }
  }
}

async function pumpCloudQueue(): Promise<void> {
  if (activeCloudJobId || cloudJobQueue.length === 0) return;
  const nextId = cloudJobQueue.shift()!;
  activeCloudJobId = nextId;
  try {
    await executeCloudJob(nextId);
  } finally {
    activeCloudJobId = null;
    if (cloudJobQueue.length > 0) {
      void pumpCloudQueue();
    }
  }
}

function enqueueCloudJob(jobId: string, jobType?: AiJobType): void {
  const resolvedType = jobType ?? loadAiJobs().find((j) => j.id === jobId)?.type;
  if (resolvedType === 'edit_studio') {
    if (activeEditJobId === jobId || editStudioJobQueue.includes(jobId)) {
      return;
    }
    editStudioJobQueue.push(jobId);
    void pumpEditStudioQueue();
    return;
  }
  if (activeCloudJobId === jobId || cloudJobQueue.includes(jobId)) {
    return;
  }
  cloudJobQueue.push(jobId);
  void pumpCloudQueue();
}

function recoverInterruptedCloudJobsOnBoot(): void {
  const jobs = loadAiJobs();
  const toResume: string[] = [];
  let changed = false;

  // Resume oldest interrupted jobs first
  for (let i = jobs.length - 1; i >= 0; i--) {
    const job = jobs[i];
    if (
      job.status === 'queued' ||
      job.status === 'analyzing_ai' ||
      job.status === 'rendering_ffmpeg'
    ) {
      changed = true;
      let inputOk = false;
      try {
        inputOk = fs.existsSync(resolveJobInputPath(job));
      } catch {
        inputOk = false;
      }
      if (inputOk) {
        job.status = 'queued';
        job.progressPct = 5;
        job.estimatedRemainingSec = undefined;
        job.stageLabel = 'Resuming cloud job automatically after server restart...';
        job.error = undefined;
        toResume.push(job.id);
      } else {
        job.status = 'failed';
        job.progressPct = 0;
        job.estimatedRemainingSec = undefined;
        job.stageLabel = 'Cloud job failed — source missing.';
        job.error = 'Original video file is no longer available after restart. Please upload again.';
      }
    }
  }

  if (changed) {
    saveAiJobs(jobs);
  }
  for (const jobId of toResume) {
    enqueueCloudJob(jobId);
  }
}

async function startServer() {
  ensureDirectories();
  loadJobs();
  loadChats();
  loadPublicChat();
  loadBookings();
  loadUsers();
  loadSettings();
  loadUploadSessions();

  let presenceState: PresenceStoreState = (() => {
    try {
      ensureDirectories();
      if (fs.existsSync(PRESENCE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(PRESENCE_FILE, 'utf8'));
        return createInitialPresenceState(parsed);
      }
    } catch {
      // Fallback to fresh presence store
    }
    const fresh = createInitialPresenceState();
    writeJsonAtomic(PRESENCE_FILE, fresh);
    return fresh;
  })();

  function savePresenceState(): void {
    try {
      writeJsonAtomic(PRESENCE_FILE, {
        activeVisitors: {},
        knownVisitorIds: presenceState.knownVisitorIds,
        totalVisitorsCount: presenceState.totalVisitorsCount,
      });
    } catch {
      // Ignore transient disk errors on presence flush
    }
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));
  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true, status: 'ready' });
  });
  app.get('/health', (_req, res) => {
    res.status(200).json({ ok: true, status: 'ready' });
  });
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ ok: true, status: 'ready' });
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Global real-time public presence & cumulative users counter (zero login required)
  app.post('/api/presence/heartbeat', (req, res) => {
    const rawId =
      req.body?.visitorId ||
      req.headers['x-visitor-id'] ||
      `${req.ip || 'anon'}-${String(req.headers['user-agent'] || '').slice(0, 24)}`;
    const visitorId =
      sanitizeVisitorId(String(rawId)) ||
      `vis-${crypto.createHash('sha1').update(String(rawId)).digest('hex').slice(0, 16)}`;
    const regCount = loadUsers().length;
    const snap = recordPresenceHeartbeat(presenceState, {
      visitorId,
      nowMs: Date.now(),
      registeredUsersCount: regCount,
    });
    if (snap.isNewVisitor) {
      savePresenceState();
    }
    res.json({
      onlineCount: snap.onlineCount,
      totalUsersCount: snap.totalUsersCount,
      serverTimeMs: Date.now(),
    });
  });

  app.post(
    '/api/presence/leave',
    express.text({ type: '*/*', limit: '4kb' }),
    (req, res) => {
      let rawId = '';
      if (typeof req.body === 'string' && req.body.trim()) {
        try {
          const parsed = JSON.parse(req.body) as { visitorId?: string };
          rawId = String(parsed?.visitorId || '');
        } catch {
          rawId = '';
        }
      } else if (req.body && typeof req.body === 'object') {
        rawId = String((req.body as { visitorId?: string }).visitorId || '');
      }
      const cleanId = sanitizeVisitorId(rawId);
      if (cleanId) {
        removeActiveVisitor(presenceState, {
          visitorId: cleanId,
          nowMs: Date.now(),
          registeredUsersCount: loadUsers().length,
        });
      }
      res.status(204).end();
    },
  );

  app.get('/api/presence', (_req, res) => {
    const snap = getGlobalPresenceSnapshot(
      presenceState,
      Date.now(),
      loadUsers().length,
    );
    res.json({
      onlineCount: Math.max(1, snap.onlineCount),
      totalUsersCount: Math.max(1, snap.totalUsersCount),
      serverTimeMs: Date.now(),
    });
  });

  // Studio status
  app.get('/api/studio/status', (_req, res) => {
    const settings = loadSettings();
    const studioNow = getStudioNowDate(settings.studioUtcOffsetMinutes);
    const intake = evaluateIntakeWindow(studioNow, settings.intakeMode);
    res.json({
      serverTimeMs: Date.now(),
      studioTimeIso: studioNow.toISOString(),
      studioClockFormatted: studioNow.toTimeString().slice(0, 8),
      studioUtcOffsetMinutes: settings.studioUtcOffsetMinutes,
      intake,
    });
  });

  function resolveShareableOrigin(req: Request): string {
    const rawProto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
    const rawHost = String(req.get('host') || 'localhost:3000').split(',')[0].trim();
    const isPrivateDevHost =
      rawHost.startsWith('localhost') ||
      rawHost.startsWith('127.0.0.1') ||
      rawHost.toLowerCase().startsWith('ais-dev-');

    const appEnv = process.env.APP_URL?.trim();
    const sharedEnv = process.env.SHARED_APP_URL?.trim();
    const candidateOrigin = !isPrivateDevHost
      ? `${rawProto}://${rawHost}`
      : sharedEnv && /^https?:\/\//i.test(sharedEnv)
        ? sharedEnv
        : appEnv && /^https?:\/\//i.test(appEnv)
          ? appEnv
          : `${rawProto}://${rawHost}`;
    const shareable = buildShareableAppUrl(candidateOrigin, '/') || candidateOrigin;
    try {
      const parsed = new URL(shareable);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        /^[a-zA-Z0-9.:-]+$/.test(parsed.host)
      ) {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      return '';
    }
    return '';
  }

  function sendSignedAndroidApk(req: Request, res: Response) {
    const apkTemplatePath = path.resolve(ROOT_DIR, 'public', 'downloads', 'topazedent-hup.apk');
    if (!fs.existsSync(apkTemplatePath)) {
      res.status(404).json({ error: 'Android APK package is not available yet.' });
      return;
    }

    const safeOrigin = resolveShareableOrigin(req);
    if (!safeOrigin) {
      res.status(400).json({ error: 'Invalid application origin.' });
      return;
    }

    try {
      const signedApkBuffer = buildSignedAndroidApkForOrigin({
        templateApkPath: apkTemplatePath,
        targetOrigin: safeOrigin,
      });
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="topazedent-hup.apk"');
      res.setHeader('Content-Length', String(signedApkBuffer.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(signedApkBuffer);
    } catch (err) {
      console.error('Failed to build origin-patched Android APK:', err);
      const stat = fs.statSync(apkTemplatePath);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="topazedent-hup.apk"');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(apkTemplatePath).pipe(res);
    }
  }

  // Resolved Public Share URL (automatically converts private ais-dev- URLs to public ais-pre- URLs)
  app.get('/api/public-url', (req, res) => {
    const safeOrigin = resolveShareableOrigin(req);
    const publicUrl = safeOrigin ? `${safeOrigin}/` : '';
    res.json({
      publicUrl,
      isPreviewHost: publicUrl.includes('ais-pre-'),
    });
  });

  // Direct APK route ensures even static link downloads carry this live server origin
  app.get('/downloads/topazedent-hup.apk', (req, res) => {
    sendSignedAndroidApk(req, res);
  });

  app.use(
    '/downloads',
    express.static(path.resolve(ROOT_DIR, 'public', 'downloads'), {
      setHeaders: (res, filePath) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (filePath.endsWith('.zip') || filePath.endsWith('.html')) {
          const base = path.basename(filePath);
          res.setHeader('Content-Disposition', `attachment; filename="${base}"`);
        }
      },
    }),
  );

  // Standalone Desktop & Android App Downloads
  app.get('/api/app-launcher/:platform', (req, res) => {
    const platform = String(req.params.platform || '').toLowerCase();
    const safeOrigin = resolveShareableOrigin(req);

    if (!safeOrigin) {
      res.status(400).json({ error: 'Invalid application origin.' });
      return;
    }

    if (platform === 'android') {
      sendSignedAndroidApk(req, res);
      return;
    }

    if (platform === 'windows') {
      const bat = [
        '@echo off',
        'title topazedent.hup Desktop App',
        `set APP_URL=${safeOrigin}`,
        'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (',
        '  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" --window-size=1360,860',
        '  exit /b',
        ')',
        'if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (',
        '  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%APP_URL%" --window-size=1360,860',
        '  exit /b',
        ')',
        'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (',
        '  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%APP_URL%" --window-size=1360,860',
        '  exit /b',
        ')',
        'start "" "%APP_URL%"',
      ].join('\r\n');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="topazedent-hup-windows-app.bat"');
      res.send(bat);
      return;
    }

    if (platform === 'mac') {
      const cmd = [
        '#!/usr/bin/env bash',
        `APP_URL="${safeOrigin}"`,
        'if [ -d "/Applications/Google Chrome.app" ]; then',
        '  open -na "Google Chrome" --args --app="$APP_URL"',
        'elif [ -d "/Applications/Microsoft Edge.app" ]; then',
        '  open -na "Microsoft Edge" --args --app="$APP_URL"',
        'else',
        '  open "$APP_URL"',
        'fi',
      ].join('\n');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="topazedent-hup-mac-app.command"');
      res.send(cmd);
      return;
    }

    if (platform === 'linux') {
      const desktop = [
        '[Desktop Entry]',
        'Version=1.0',
        'Type=Application',
        'Name=topazedent.hup',
        'Comment=Manual 8K Video Enhancement Studio',
        `Exec=google-chrome --app=${safeOrigin}`,
        'Terminal=false',
        'Categories=AudioVideo;Video;',
      ].join('\n');
      res.setHeader('Content-Type', 'application/x-desktop; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="topazedent-hup.desktop"');
      res.send(desktop);
      return;
    }

    res.status(404).json({ error: 'Unsupported platform.' });
  });

  // Public Community: VIP members + Usage Leaderboard (real users only)
  app.get('/api/community', (_req, res) => {
    const publicUsers = loadUsers().map(toPublicUser);
    const vips = publicUsers.filter((u) => u.isVip);
    const leaderboard = rankUsersForLeaderboard(publicUsers).slice(0, 25);
    res.json({ vips, leaderboard });
  });

  // Safe avatar file serving
  app.get('/api/avatars/:fileName', (req, res) => {
    try {
      const target = confinePath(AVATARS_DIR, req.params.fileName);
      if (!fs.existsSync(target)) {
        res.status(404).end();
        return;
      }
      res.sendFile(target);
    } catch {
      res.status(400).end();
    }
  });

  // User Auth: Register
  app.post('/api/auth/register', (req, res) => {
    const body = req.body ?? {};
    const username = String(body.username || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
    const displayName = String(body.displayName || '').trim().slice(0, 60);
    const country = String(body.country || 'Worldwide').trim().slice(0, 60);
    const password = String(body.password || '');

    if (username.length < 3 || username.length > 24) {
      res.status(400).json({
        error: 'Username must be 3 to 24 characters (letters, numbers, ., _, -).',
      });
      return;
    }
    if (!displayName) {
      res.status(400).json({ error: 'Please enter your display name.' });
      return;
    }
    if (password.length < 4) {
      res.status(400).json({
        error: 'Password must be at least 4 characters.',
      });
      return;
    }

    const users = loadUsers();
    if (users.some((u) => u.username === username)) {
      res.status(409).json({ error: 'This username is already taken.' });
      return;
    }

    const userId = `usr-${crypto.randomUUID()}`;
    let avatarFileName: string | null = null;
    let safeAvatarDataUrl: string | null = null;
    if (isSafeAvatarDataUrl(body.avatarDataUrl)) {
      safeAvatarDataUrl = body.avatarDataUrl;
      const match = body.avatarDataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
      if (match) {
        const ext = match[1].toLowerCase().includes('png')
          ? '.png'
          : match[1].toLowerCase().includes('webp')
            ? '.webp'
            : match[1].toLowerCase().includes('gif')
              ? '.gif'
              : '.jpg';
        avatarFileName = `${userId}-${Date.now()}${ext}`;
        try {
          fs.mkdirSync(AVATARS_DIR, { recursive: true });
          fs.writeFileSync(
            confinePath(AVATARS_DIR, avatarFileName),
            Buffer.from(match[2], 'base64'),
          );
        } catch {
          avatarFileName = null;
        }
      }
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 32).toString('hex');
    const newUser: StoredUser = {
      id: userId,
      username,
      displayName,
      country: country || 'Worldwide',
      passwordSalt: salt,
      passwordHash: hash,
      avatarFileName,
      avatarDataUrl: safeAvatarDataUrl,
      isVip: false,
      videosSubmitted: 0,
      bookingsCount: 0,
      messagesCount: 0,
      createdAt: Date.now(),
    };

    users.push(newUser);
    saveUsers(users);

    const token = signToken({ role: 'member', userId: newUser.id });
    res.json({ user: toPublicUser(newUser), token });
  });

  // User Auth: Login
  app.post('/api/auth/login', (req, res) => {
    const body = req.body ?? {};
    const username = String(body.username || '')
      .trim()
      .toLowerCase();
    const password = String(body.password || '');
    const users = loadUsers();
    const user = users.find((u) => u.username === username);
    if (!user || !password) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const derived = crypto.scryptSync(password, user.passwordSalt, 32);
    const expected = Buffer.from(user.passwordHash, 'hex');
    if (derived.length !== expected.length || !crypto.timingSafeEqual(derived, expected)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const token = signToken({ role: 'member', userId: user.id });
    res.json({ user: toPublicUser(user), token });
  });

  // User Auth: Me
  app.get('/api/auth/me', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId;
    const users = loadUsers();
    const user = users.find((u) => u.id === userId);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ user: toPublicUser(user) });
  });

  // User Auth: Upload / Update Profile Avatar
  app.post(
    '/api/auth/avatar',
    requireUser,
    express.raw({ type: 'image/*', limit: '3mb' }),
    (req, res) => {
      const userId = (req as Request & { userId?: string }).userId!;
      const rawName = String(req.headers['x-file-name'] || 'avatar.png');
      const mimeType = String(req.headers['content-type'] || 'image/png');
      const buf = req.body as Buffer;

      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        res.status(400).json({ error: 'Empty image file.' });
        return;
      }
      if (!isAllowedImageFile(rawName, mimeType)) {
        res.status(400).json({
          error: 'Only JPG, PNG, WebP, or GIF profile photos are allowed.',
        });
        return;
      }

      const users = loadUsers();
      const user = users.find((u) => u.id === userId);
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const ext =
        path.extname(rawName).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.png';
      const avatarFileName = `${user.id}-${Date.now()}${ext}`;
      const targetPath = confinePath(AVATARS_DIR, avatarFileName);

      if (user.avatarFileName) {
        try {
          const oldPath = confinePath(AVATARS_DIR, user.avatarFileName);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        } catch {
          // Ignore old cleanup failure
        }
      }

      fs.writeFileSync(targetPath, buf);
      user.avatarFileName = avatarFileName;
      if (buf.length <= 550_000) {
        const cleanMime = mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
        user.avatarDataUrl = `data:${cleanMime};base64,${buf.toString('base64')}`;
      }
      saveUsers(users);

      res.json({ user: toPublicUser(user) });
    },
  );

  // Client upload: init (accepts real video submissions 24/7 unless explicitly paused by admin)
  app.post('/api/uploads/init', requireUser, (req, res) => {
    const settings = loadSettings();
    const studioNow = getStudioNowDate(settings.studioUtcOffsetMinutes);
    const intake = evaluateIntakeWindow(studioNow, settings.intakeMode);

    if (settings.intakeMode === 'closed') {
      res.status(403).json({
        error:
          'Submissions are temporarily paused by the studio owner. You can reserve a slot 24/7 in the Reservations section.',
        intake,
      });
      return;
    }

    const userId = (req as Request & { userId?: string }).userId!;
    const user = loadUsers().find((u) => u.id === userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found. Please sign in again.' });
      return;
    }

    const body = req.body ?? {};
    const fileName = String(body.fileName || '').trim();
    const mimeType = String(body.mimeType || 'video/mp4').trim();
    const expectedSize = Number(body.fileSize);
    const senderName = user.displayName;
    const senderUsername = user.username;
    const country = user.country || 'Worldwide';
    const clientNotes = String(body.clientNotes || '').trim().slice(0, 500);
    const sharpenEnabled = Boolean(body.sharpenEnabled);
    const sharpenPercent = clampSharpenPercent(sharpenEnabled, body.sharpenPercent);
    const width = Number.isFinite(Number(body.width))
      ? Number(body.width)
      : undefined;
    const height = Number.isFinite(Number(body.height))
      ? Number(body.height)
      : undefined;
    const durationSec = Number.isFinite(Number(body.durationSec))
      ? Number(body.durationSec)
      : undefined;

    if (!fileName || !isAllowedVideoFile(fileName, mimeType)) {
      res.status(400).json({
        error: 'Please select a valid video file (supports all formats up to 8K RAW).',
      });
      return;
    }

    if (!Number.isFinite(expectedSize) || expectedSize <= 0) {
      res.status(400).json({ error: 'Invalid file size.' });
      return;
    }

    const jobs = loadJobs();
    let personCode = generatePersonCode();
    while (jobs.some((j) => j.personCode.toUpperCase() === personCode)) {
      personCode = generatePersonCode();
    }

    const ext = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
    const jobId = `job-${crypto.randomUUID()}`;
    const sessionId = `up-${crypto.randomUUID()}`;
    const storedName = `${jobId}-original${ext}`;
    const targetPath = confinePath(ORIGINAL_DIR, storedName);

    fs.writeFileSync(targetPath, Buffer.alloc(0));

    activeSessions.set(sessionId, {
      id: sessionId,
      kind: 'original',
      jobId,
      userId: user.id,
      storedName,
      targetPath,
      fileName: path.basename(fileName),
      mimeType,
      expectedSize,
      receivedBytes: 0,
      width,
      height,
      durationSec,
      personCode,
      senderUsername,
      senderName,
      country,
      clientNotes,
      sharpenEnabled,
      sharpenPercent,
      createdAt: Date.now(),
    });
    saveUploadSessions();

    res.json({ sessionId, jobId, personCode });
  });

  // Chunk binary receiver (idempotent random-offset writing for lossless 8K retries)
  app.put(
    '/api/uploads/:sessionId/chunk',
    express.raw({ type: 'application/octet-stream', limit: '16mb' }),
    (req, res) => {
      const session = activeSessions.get(req.params.sessionId);
      if (!session) {
        res.status(404).json({ error: 'Upload session not found or expired.' });
        return;
      }

      if (session.kind === 'enhanced') {
        const auth = req.headers.authorization || '';
        const match = auth.match(/^Bearer\s+(.+)$/i);
        if (!match || !verifyAdminToken(match[1])) {
          res.status(401).json({ error: 'Unauthorized.' });
          return;
        }
      } else if (session.userId) {
        const reqUserId = extractUserIdFromReq(req);
        if (reqUserId !== session.userId) {
          res.status(401).json({ error: 'Unauthorized upload session.' });
          return;
        }
      }

      const chunk = req.body as Buffer;
      if (!Buffer.isBuffer(chunk) || chunk.length === 0) {
        res.status(400).json({ error: 'Empty chunk payload.' });
        return;
      }

      const rawOffsetHeader = req.headers['x-chunk-offset'];
      const offset =
        typeof rawOffsetHeader === 'string' && rawOffsetHeader.trim() !== ''
          ? Number(rawOffsetHeader)
          : session.receivedBytes;

      const offsetCheck = validateChunkOffset(
        offset,
        chunk.length,
        session.expectedSize,
      );
      if (!offsetCheck.ok) {
        res.status(400).json({ error: offsetCheck.error || 'Invalid video chunk.' });
        return;
      }

      if (!fs.existsSync(session.targetPath)) {
        fs.writeFileSync(session.targetPath, Buffer.alloc(0));
      }

      const fd = fs.openSync(session.targetPath, 'r+');
      try {
        let writtenTotal = 0;
        while (writtenTotal < chunk.length) {
          const written = fs.writeSync(
            fd,
            chunk,
            writtenTotal,
            chunk.length - writtenTotal,
            offset + writtenTotal,
          );
          if (written <= 0) {
            throw new Error('Failed to write video bytes to storage.');
          }
          writtenTotal += written;
        }
      } finally {
        fs.closeSync(fd);
      }

      session.receivedBytes = Math.max(
        session.receivedBytes,
        offset + chunk.length,
      );
      saveUploadSessions();
      res.json({
        receivedBytes: session.receivedBytes,
        writtenBytes: chunk.length,
        chunkOffset: offset,
      });
    },
  );

  // Client upload: complete
  app.post('/api/uploads/:sessionId/complete', requireUser, (req, res) => {
    const reqUserId = (req as Request & { userId?: string }).userId!;
    const session = activeSessions.get(req.params.sessionId);
    if (!session || session.kind !== 'original' || session.userId !== reqUserId) {
      res.status(404).json({ error: 'Invalid upload session.' });
      return;
    }

    if (!fs.existsSync(session.targetPath)) {
      res.status(400).json({ error: 'Uploaded video file is missing on server.' });
      return;
    }

    const stat = fs.statSync(session.targetPath);
    const completeCheck = verifyUploadCompleteness(
      session.expectedSize,
      stat.size,
    );
    if (!completeCheck.ok) {
      res.status(400).json({ error: completeCheck.error });
      return;
    }

    const submittedAt = Date.now();
    const newJob: EnhancementJob = {
      id: session.jobId,
      personCode: session.personCode!,
      userId: session.userId,
      senderUsername: session.senderUsername,
      senderName: session.senderName || 'Member',
      country: session.country || 'Worldwide',
      clientNotes: session.clientNotes || '',
      sharpenEnabled: Boolean(session.sharpenEnabled),
      sharpenPercent: Number(session.sharpenPercent || 0),
      status: 'pending',
      submittedAt,
      unlockAt: submittedAt + MIN_WAIT_MS,
      originalFile: {
        fileName: session.fileName,
        storedName: session.storedName,
        mimeType: session.mimeType,
        sizeBytes: stat.size,
        width: session.width,
        height: session.height,
        durationSec: session.durationSec,
        qualityLabel: detectQualityLabel(session.width, session.height),
        uploadedAt: submittedAt,
      },
    };

    const jobs = loadJobs();
    jobs.unshift(newJob);
    saveJobs(jobs);
    incrementUserMetric(session.userId, 'videosSubmitted');
    activeSessions.delete(session.id);
    saveUploadSessions();

    res.json({
      jobId: newJob.id,
      personCode: newJob.personCode,
      submittedAt: newJob.submittedAt,
      unlockAt: newJob.unlockAt,
      qualityLabel: newJob.originalFile.qualityLabel,
      sizeBytes: newJob.originalFile.sizeBytes,
      sharpenEnabled: newJob.sharpenEnabled,
      sharpenPercent: newJob.sharpenPercent,
    });
  });

  // Account-only: list signed-in user's submitted videos and delivered masters
  app.get('/api/my/jobs', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId!;
    const nowMs = Date.now();
    const myJobs = filterItemsForOwner(loadJobs(), userId)
      .sort((a, b) => b.submittedAt - a.submittedAt)
      .map((job) => {
        const mediaToken = signToken(
          { role: 'member_media', userId, jobId: job.id },
          2 * 60 * 60 * 1000,
        );
        return buildPublicTrackingPayload(job, nowMs, mediaToken);
      });
    res.json({ jobs: myJobs, serverNow: nowMs });
  });

  // Account-only: download full-quality lossless enhanced master delivered to owner's account
  app.get('/api/my/jobs/:id/download', (req, res) => {
    const jobId = String(req.params.id || '').trim();
    const authUserId = extractAuthorizedMemberForJob(req, jobId);
    if (!authUserId) {
      res.status(401).json({ error: 'Please sign in to download your video.' });
      return;
    }

    const job = loadJobs().find((j) => j.id === jobId && j.userId === authUserId);
    if (!job) {
      res.status(404).json({ error: 'Video order not found in your account.' });
      return;
    }

    const evaluation = evaluateTrackingVisibility(
      {
        submittedAt: job.submittedAt,
        status: job.status,
        hasEnhancedFile: Boolean(job.enhancedFile),
      },
      Date.now(),
      { immediateWhenCompleted: true },
    );

    if (!evaluation.canRevealResult || !job.enhancedFile) {
      res.status(403).json({
        error:
          'Your video is still being enhanced by the studio. It will unlock automatically as soon as it finishes.',
        remainingWaitMs: evaluation.remainingWaitMs,
      });
      return;
    }

    const filePath = confinePath(ENHANCED_DIR, job.enhancedFile.storedName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Enhanced video file was not found on the server.' });
      return;
    }

    sendRangeDownload(
      req,
      res,
      filePath,
      job.enhancedFile.fileName,
      job.enhancedFile.mimeType || 'video/mp4',
    );
  });

  // Account-only: Range-capable stream for owner's 8K Before/After comparison
  app.get('/api/my/jobs/:id/stream/:kind', (req, res) => {
    const jobId = String(req.params.id || '').trim();
    const kind = String(req.params.kind || '').toLowerCase();
    const authUserId = extractAuthorizedMemberForJob(req, jobId);
    if (!authUserId) {
      res.status(401).json({ error: 'Please sign in to preview your video.' });
      return;
    }
    if (kind !== 'original' && kind !== 'enhanced') {
      res.status(400).json({ error: 'Invalid stream request.' });
      return;
    }

    const job = loadJobs().find((j) => j.id === jobId && j.userId === authUserId);
    if (!job) {
      res.status(404).json({ error: 'Video order not found in your account.' });
      return;
    }

    const evaluation = evaluateTrackingVisibility(
      {
        submittedAt: job.submittedAt,
        status: job.status,
        hasEnhancedFile: Boolean(job.enhancedFile),
      },
      Date.now(),
      { immediateWhenCompleted: true },
    );

    if (!evaluation.canRevealResult || !job.enhancedFile) {
      res.status(403).json({
        error:
          'Result preview will be available as soon as the enhanced video is uploaded.',
        remainingWaitMs: evaluation.remainingWaitMs,
      });
      return;
    }

    const targetMeta = kind === 'original' ? job.originalFile : job.enhancedFile;
    const baseDir = kind === 'original' ? ORIGINAL_DIR : ENHANCED_DIR;
    const filePath = confinePath(baseDir, targetMeta.storedName);

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Video stream file not found.' });
      return;
    }

    const mime =
      targetMeta.mimeType && targetMeta.mimeType.startsWith('video/')
        ? targetMeta.mimeType
        : 'video/mp4';

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(filePath, {
      headers: {
        'Content-Type': mime,
      },
    });
  });

  // Account-only 24/7 Video Reservations / Bookings
  app.get('/api/my/bookings', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId!;
    const myBookings = filterItemsForOwner(loadBookings(), userId).sort(
      (a, b) => b.createdAt - a.createdAt,
    );
    res.json({ bookings: myBookings });
  });

  app.post('/api/bookings', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId!;
    const user = loadUsers().find((u) => u.id === userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found. Please sign in again.' });
      return;
    }

    const body = req.body ?? {};
    const videoTitle = String(body.videoTitle || '').trim().slice(0, 120);
    const resolutionNote = String(body.resolutionNote || '8K / 4K').trim().slice(0, 40);
    const sharpenPercent = clampSharpenPercent(true, body.sharpenPercent ?? 65);
    const notes = String(body.notes || '').trim().slice(0, 500);

    if (!videoTitle) {
      res.status(400).json({ error: 'Please describe the video you want to reserve.' });
      return;
    }

    const bookings = loadBookings();
    let bookingCode = `BK-${Math.floor(1000 + Math.random() * 9000)}`;
    while (bookings.some((b) => b.bookingCode === bookingCode)) {
      bookingCode = `BK-${Math.floor(1000 + Math.random() * 9000)}`;
    }

    const now = Date.now();
    const booking: VideoBooking = {
      id: `bk-${crypto.randomUUID()}`,
      bookingCode,
      userId: user.id,
      name: user.displayName,
      country: user.country || 'Worldwide',
      contactInfo: `@${user.username}`,
      videoTitle,
      resolutionNote,
      sharpenPercent,
      notes,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
    };

    bookings.unshift(booking);
    saveBookings(bookings);
    incrementUserMetric(user.id, 'bookingsCount');

    res.json({ booking });
  });

  app.get('/api/bookings/track/:code', (req, res) => {
    const clean = sanitizePersonCode(req.params.code || '');
    if (!clean) {
      res.status(400).json({ error: 'Invalid booking code.' });
      return;
    }
    const bookings = loadBookings();
    const booking = bookings.find((b) => b.bookingCode.toUpperCase() === clean);
    if (!booking) {
      res.status(404).json({ error: 'No reservation found for this code.' });
      return;
    }
    res.json({ booking });
  });

  // Public tracking lookup
  app.get('/api/jobs/track/:code', (req, res) => {
    const cleanedCode = sanitizePersonCode(req.params.code || '');
    if (!cleanedCode) {
      res.status(400).json({ error: 'Please enter a valid tracking code.' });
      return;
    }
    const jobs = loadJobs();
    const job = jobs.find(
      (item) => item.personCode.toUpperCase() === cleanedCode,
    );
    if (!job) {
      res.status(404).json({ error: 'No request found for that tracking code.' });
      return;
    }

    res.json(buildPublicTrackingPayload(job, Date.now()));
  });

  // Public full-quality enhanced download
  app.get('/api/jobs/track/:code/download', (req, res) => {
    const cleanedCode = sanitizePersonCode(req.params.code || '');
    if (!cleanedCode) {
      res.status(400).json({ error: 'Invalid code.' });
      return;
    }
    const jobs = loadJobs();
    const job = jobs.find(
      (item) => item.personCode.toUpperCase() === cleanedCode,
    );
    if (!job) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    const evaluation = evaluateTrackingVisibility(
      {
        submittedAt: job.submittedAt,
        status: job.status,
        hasEnhancedFile: Boolean(job.enhancedFile),
      },
      Date.now(),
      { immediateWhenCompleted: true },
    );

    if (!evaluation.canRevealResult || !job.enhancedFile) {
      res.status(403).json({
        error:
          'Result is still processing. It unlocks immediately once enhancement completes.',
        remainingWaitMs: evaluation.remainingWaitMs,
      });
      return;
    }

    const filePath = confinePath(ENHANCED_DIR, job.enhancedFile.storedName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Enhanced video file was not found on the server.' });
      return;
    }

    sendRangeDownload(
      req,
      res,
      filePath,
      job.enhancedFile.fileName,
      job.enhancedFile.mimeType || 'video/mp4',
    );
  });

  // Public unlocked Range-capable Before/After comparison streams
  app.get('/api/jobs/track/:code/stream/:kind', (req, res) => {
    const cleanedCode = sanitizePersonCode(req.params.code || '');
    const kind = String(req.params.kind || '').toLowerCase();
    if (!cleanedCode || (kind !== 'original' && kind !== 'enhanced')) {
      res.status(400).json({ error: 'Invalid stream request.' });
      return;
    }

    const jobs = loadJobs();
    const job = jobs.find(
      (item) => item.personCode.toUpperCase() === cleanedCode,
    );
    if (!job) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    const evaluation = evaluateTrackingVisibility(
      {
        submittedAt: job.submittedAt,
        status: job.status,
        hasEnhancedFile: Boolean(job.enhancedFile),
      },
      Date.now(),
      { immediateWhenCompleted: true },
    );

    if (!evaluation.canRevealResult || !job.enhancedFile) {
      res.status(403).json({
        error:
          'Result preview is waiting for the enhanced video to finish uploading.',
        remainingWaitMs: evaluation.remainingWaitMs,
      });
      return;
    }

    const targetMeta = kind === 'original' ? job.originalFile : job.enhancedFile;
    const baseDir = kind === 'original' ? ORIGINAL_DIR : ENHANCED_DIR;
    const filePath = confinePath(baseDir, targetMeta.storedName);

    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Video stream file not found.' });
      return;
    }

    const mime =
      targetMeta.mimeType && targetMeta.mimeType.startsWith('video/')
        ? targetMeta.mimeType
        : 'video/mp4';

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(filePath, {
      headers: {
        'Content-Type': mime,
      },
    });
  });

  // Account-linked live chat with owner (24/7)
  app.get('/api/my/chat', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId!;
    const chats = loadChats();
    const thread = chats.find((c) => c.userId === userId) || null;
    res.json({ thread });
  });

  app.get('/api/chat/:threadId', (req, res) => {
    const threadId = String(req.params.threadId || '').trim();
    if (!threadId) {
      res.status(400).json({ error: 'Invalid chat thread ID.' });
      return;
    }
    const chats = loadChats();
    const thread = chats.find((c) => c.id === threadId);
    if (!thread) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.json({ thread });
  });

  app.post('/api/chat/send', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId!;
    const user = loadUsers().find((u) => u.id === userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found. Please sign in again.' });
      return;
    }

    const body = req.body ?? {};
    const text = validateChatText(body.text);
    if (!text) {
      res.status(400).json({ error: 'Please write a message first.' });
      return;
    }

    const chats = loadChats();
    const now = Date.now();
    let thread = chats.find((c) => c.userId === user.id);

    if (!thread) {
      thread = {
        id: `chat-${crypto.randomUUID()}`,
        userId: user.id,
        clientName: user.displayName,
        country: user.country || 'Worldwide',
        createdAt: now,
        updatedAt: now,
        unreadByOwner: 0,
        messages: [],
      };
      chats.unshift(thread);
    } else {
      thread.clientName = user.displayName;
      thread.country = user.country || thread.country || 'Worldwide';
    }

    const msg: ChatMessage = {
      id: `msg-${crypto.randomUUID()}`,
      sender: 'client',
      text,
      createdAt: now,
    };

    thread.messages.push(msg);
    thread.updatedAt = now;
    thread.unreadByOwner += 1;
    saveChats(chats);
    incrementUserMetric(user.id, 'messagesCount');

    res.json({ thread });
  });

  // Admin authentication
  app.post('/api/admin/login', (req, res) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const rate = failedLoginAttempts.get(ip);
    if (rate && rate.resetAt > now && rate.count >= 8) {
      res.status(429).json({
        error: 'Too many incorrect attempts. Please wait one minute.',
      });
      return;
    }

    const passcode = String(req.body?.passcode || '').trim();
    if (!passcode || !verifyAdminPasscode(passcode)) {
      const nextCount = rate && rate.resetAt > now ? rate.count + 1 : 1;
      failedLoginAttempts.set(ip, {
        count: nextCount,
        resetAt: now + 60 * 1000,
      });
      res.status(401).json({ error: 'Incorrect admin passcode.' });
      return;
    }

    failedLoginAttempts.delete(ip);
    const token = signToken({ role: 'specialist' });
    res.json({ token });
  });

  // Admin: list real jobs, chats, bookings, and registered users with sender identity
  app.get('/api/admin/jobs', requireAdmin, (_req, res) => {
    const publicUsers = loadUsers().map(toPublicUser);
    const usersById = new Map(publicUsers.map((u) => [u.id, u]));

    const jobs = loadJobs().map((job) => ({
      ...job,
      senderProfile: resolveSenderProfileForItem(job.userId, usersById),
    }));
    const chats = loadChats()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((thread) => ({
        ...thread,
        senderProfile: resolveSenderProfileForItem(thread.userId, usersById),
      }));
    const bookings = loadBookings()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((booking) => ({
        ...booking,
        senderProfile: resolveSenderProfileForItem(booking.userId, usersById),
      }));
    const users = rankUsersForLeaderboard(publicUsers);
    const settings = loadSettings();
    const studioNow = getStudioNowDate(settings.studioUtcOffsetMinutes);
    const intake = evaluateIntakeWindow(studioNow, settings.intakeMode);
    res.json({
      jobs,
      chats,
      bookings,
      users,
      settings,
      intake,
      serverNow: Date.now(),
    });
  });

  // Admin: toggle VIP badge for a user
  app.patch('/api/admin/users/:userId/vip', requireAdmin, (req, res) => {
    const users = loadUsers();
    const user = users.find((u) => u.id === req.params.userId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    user.isVip = Boolean(req.body?.isVip);
    saveUsers(users);
    res.json({ user: toPublicUser(user) });
  });

  app.delete('/api/admin/users/:userId', requireAdmin, (req, res) => {
    const users = loadUsers();
    const idx = users.findIndex((u) => u.id === req.params.userId);
    if (idx === -1) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const [removed] = users.splice(idx, 1);
    saveUsers(users);
    if (removed.avatarFileName) {
      try {
        const p = confinePath(AVATARS_DIR, removed.avatarFileName);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore
      }
    }
    res.json({ deleted: true });
  });

  // Admin: confirm/reply/delete 24/7 bookings
  app.patch('/api/admin/bookings/:id', requireAdmin, (req, res) => {
    const bookings = loadBookings();
    const booking = bookings.find((b) => b.id === req.params.id);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const nextStatus = req.body?.status;
    if (
      nextStatus === 'queued' ||
      nextStatus === 'confirmed' ||
      nextStatus === 'completed'
    ) {
      booking.status = nextStatus as BookingStatus;
    }
    if (typeof req.body?.adminReply === 'string') {
      booking.adminReply = req.body.adminReply.trim().slice(0, 500);
    }
    booking.updatedAt = Date.now();
    saveBookings(bookings);
    res.json({ booking });
  });

  app.delete('/api/admin/bookings/:id', requireAdmin, (req, res) => {
    const bookings = loadBookings();
    const idx = bookings.findIndex((b) => b.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    bookings.splice(idx, 1);
    saveBookings(bookings);
    res.json({ deleted: true });
  });

  // Admin: update intake window mode
  app.patch('/api/admin/settings', requireAdmin, (req, res) => {
    const current = loadSettings();
    const mode = req.body?.intakeMode;
    const offset = req.body?.studioUtcOffsetMinutes;

    const updated: StudioSettings = {
      intakeMode:
        mode === 'auto' || mode === 'open' || mode === 'closed'
          ? mode
          : current.intakeMode,
      studioUtcOffsetMinutes: Number.isFinite(Number(offset))
        ? Number(offset)
        : current.studioUtcOffsetMinutes,
    };

    writeJsonAtomic(SETTINGS_FILE, updated);
    const studioNow = getStudioNowDate(updated.studioUtcOffsetMinutes);
    res.json({
      settings: updated,
      intake: evaluateIntakeWindow(studioNow, updated.intakeMode),
    });
  });

  // Admin: issue short-lived single-file download token so multi-GB 8K videos stream natively
  app.post('/api/admin/jobs/:id/download-token', requireAdmin, (req, res) => {
    const jobs = loadJobs();
    const job = jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }
    const dlToken = signToken(
      { role: 'admin_download', jobId: job.id },
      5 * 60 * 1000,
    );
    res.json({ dlToken });
  });

  // Admin: download original raw video at full lossless quality
  app.get('/api/admin/jobs/:id/original', (req, res) => {
    const auth = req.headers.authorization || '';
    const bearerMatch = auth.match(/^Bearer\s+(.+)$/i);
    const dlToken =
      typeof req.query.dlToken === 'string' ? req.query.dlToken : '';

    const authorized =
      (bearerMatch && verifyAdminToken(bearerMatch[1])) ||
      (dlToken && verifyAdminDownloadToken(dlToken, req.params.id));

    if (!authorized) {
      res
        .status(401)
        .json({ error: 'Unauthorized. Please enter the admin passcode.' });
      return;
    }

    const jobs = loadJobs();
    const job = jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }
    const filePath = confinePath(ORIGINAL_DIR, job.originalFile.storedName);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Original file not found on disk.' });
      return;
    }

    sendRangeDownload(
      req,
      res,
      filePath,
      job.originalFile.fileName,
      job.originalFile.mimeType || 'application/octet-stream',
    );
  });

  // Admin: upload enhanced full-quality video (init)
  app.post('/api/admin/jobs/:id/enhanced/init', requireAdmin, (req, res) => {
    const jobs = loadJobs();
    const job = jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    const body = req.body ?? {};
    const fileName = String(body.fileName || '').trim();
    const mimeType = String(body.mimeType || 'video/mp4').trim();
    const expectedSize = Number(body.fileSize);
    const width = Number.isFinite(Number(body.width))
      ? Number(body.width)
      : undefined;
    const height = Number.isFinite(Number(body.height))
      ? Number(body.height)
      : undefined;
    const durationSec = Number.isFinite(Number(body.durationSec))
      ? Number(body.durationSec)
      : undefined;
    const adminNotes = String(body.adminNotes || '').trim().slice(0, 500);

    if (!fileName || !isAllowedVideoFile(fileName, mimeType)) {
      res.status(400).json({ error: 'Please choose a valid enhanced video file.' });
      return;
    }

    if (!Number.isFinite(expectedSize) || expectedSize <= 0) {
      res.status(400).json({ error: 'Invalid enhanced video file size.' });
      return;
    }

    const ext = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
    const sessionId = `enh-${crypto.randomUUID()}`;
    const storedName = `${job.id}-enhanced-${Date.now()}${ext}`;
    const targetPath = confinePath(ENHANCED_DIR, storedName);
    fs.writeFileSync(targetPath, Buffer.alloc(0));

    activeSessions.set(sessionId, {
      id: sessionId,
      kind: 'enhanced',
      jobId: job.id,
      storedName,
      targetPath,
      fileName: path.basename(fileName),
      mimeType,
      expectedSize,
      receivedBytes: 0,
      width,
      height,
      durationSec,
      adminNotes,
      createdAt: Date.now(),
    });
    saveUploadSessions();

    res.json({ sessionId });
  });

  // Admin: complete enhanced video upload
  app.post('/api/admin/jobs/:id/enhanced/complete', requireAdmin, (req, res) => {
    const sessionId = String(req.body?.sessionId || '');
    const session = activeSessions.get(sessionId);
    if (!session || session.kind !== 'enhanced' || session.jobId !== req.params.id) {
      res.status(404).json({ error: 'Invalid enhanced upload session.' });
      return;
    }

    const jobs = loadJobs();
    const job = jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }

    if (!fs.existsSync(session.targetPath)) {
      res.status(400).json({ error: 'Enhanced video file is missing on server.' });
      return;
    }

    const stat = fs.statSync(session.targetPath);
    const completeCheck = verifyUploadCompleteness(
      session.expectedSize,
      stat.size,
    );
    if (!completeCheck.ok) {
      res.status(400).json({ error: completeCheck.error });
      return;
    }

    const now = Date.now();

    if (job.enhancedFile) {
      try {
        const oldPath = confinePath(ENHANCED_DIR, job.enhancedFile.storedName);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {
        // Ignore cleanup failure
      }
    }

    job.status = 'completed';
    job.completedAt = now;
    job.adminNotes = session.adminNotes || job.adminNotes || '';
    job.enhancedFile = {
      fileName: session.fileName,
      storedName: session.storedName,
      mimeType: session.mimeType,
      sizeBytes: stat.size,
      width: session.width,
      height: session.height,
      durationSec: session.durationSec,
      qualityLabel: detectQualityLabel(session.width, session.height),
      uploadedAt: now,
    };

    saveJobs(jobs);
    activeSessions.delete(session.id);
    saveUploadSessions();
    res.json({ job });
  });

  // Admin: Auto-master a user's real submitted video with the FFmpeg studio sharpen/upscale engine & deliver immediately
  app.post('/api/admin/jobs/:id/auto-enhance', requireAdmin, async (req, res) => {
    const jobs = loadJobs();
    const job = jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }
    const origPath = confinePath(ORIGINAL_DIR, job.originalFile.storedName);
    if (!fs.existsSync(origPath)) {
      res.status(404).json({ error: 'Original video file is missing on server.' });
      return;
    }

    const rawTarget = String(req.body?.target || 'native_master');
    const target: AiUpscaleTarget =
      rawTarget === 'native_master' ||
      rawTarget === '2k_qhd' ||
      rawTarget === '4k_uhd' ||
      rawTarget === '8k_uhd' ||
      rawTarget === '60fps_smooth'
        ? rawTarget
        : 'native_master';
    const adminNotes = String(req.body?.adminNotes || '').trim().slice(0, 500);

    try {
      job.status = 'processing';
      saveJobs(jobs);

      const inputMeta = await probeMediaFile(
        origPath,
        job.originalFile.fileName,
        job.originalFile.mimeType || 'video/mp4',
      );

      const outStoredName = `${job.id}-enhanced-${Date.now()}.mp4`;
      const outPath = confinePath(ENHANCED_DIR, outStoredName);
      const previewTmpPath = confinePath(AI_OUTPUT_DIR, `${job.id}-adm-preview.mp4`);

      const result = await runAiUpscalePipeline({
        inputVideoPath: origPath,
        outputVideoPath: outPath,
        previewVideoPath: previewTmpPath,
        inputMeta,
        target,
        sharpenPercent: job.sharpenEnabled ? job.sharpenPercent : 55,
        onStage: () => {},
      });

      try {
        if (fs.existsSync(previewTmpPath)) fs.unlinkSync(previewTmpPath);
      } catch {
        // Ignore temp preview cleanup
      }

      const freshJobs = loadJobs();
      const targetJob = freshJobs.find((j) => j.id === job.id);
      if (!targetJob) {
        res.status(404).json({ error: 'Job removed during processing.' });
        return;
      }

      if (targetJob.enhancedFile) {
        try {
          const prevPath = confinePath(ENHANCED_DIR, targetJob.enhancedFile.storedName);
          if (fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
        } catch {
          // Ignore old cleanup
        }
      }

      const now = Date.now();
      targetJob.status = 'completed';
      targetJob.completedAt = now;
      targetJob.adminNotes =
        adminNotes || targetJob.adminNotes || `Studio FFmpeg Master (${targetJob.sharpenEnabled ? `${targetJob.sharpenPercent}% sharpen` : 'Clean Pass'})`;
      targetJob.enhancedFile = {
        fileName: `enhanced_${path.parse(targetJob.originalFile.fileName).name}.mp4`,
        storedName: outStoredName,
        mimeType: 'video/mp4',
        sizeBytes: result.outputMeta.sizeBytes,
        width: result.outputMeta.width,
        height: result.outputMeta.height,
        durationSec: result.outputMeta.durationSec,
        qualityLabel: result.outputMeta.qualityLabel,
        uploadedAt: now,
      };
      saveJobs(freshJobs);
      res.json({ job: targetJob });
    } catch (err) {
      const freshJobs = loadJobs();
      const revert = freshJobs.find((j) => j.id === job.id);
      if (revert && !revert.enhancedFile) {
        revert.status = 'pending';
        saveJobs(freshJobs);
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Auto-enhance failed.',
      });
    }
  });

  // Admin: delete job
  app.delete('/api/admin/jobs/:id', requireAdmin, (req, res) => {
    const jobs = loadJobs();
    const idx = jobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Request not found.' });
      return;
    }
    const [removed] = jobs.splice(idx, 1);
    saveJobs(jobs);

    try {
      const origPath = confinePath(ORIGINAL_DIR, removed.originalFile.storedName);
      if (fs.existsSync(origPath)) fs.unlinkSync(origPath);
      if (removed.enhancedFile) {
        const enhPath = confinePath(ENHANCED_DIR, removed.enhancedFile.storedName);
        if (fs.existsSync(enhPath)) fs.unlinkSync(enhPath);
      }
    } catch {
      // Ignore cleanup errors
    }

    res.json({ deleted: true });
  });

  // Admin: reply to chat thread
  app.post('/api/admin/chats/:threadId/reply', requireAdmin, (req, res) => {
    const text = validateChatText(req.body?.text);
    if (!text) {
      res.status(400).json({ error: 'Please write a reply message.' });
      return;
    }

    const chats = loadChats();
    const thread = chats.find((c) => c.id === req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: 'Chat thread not found.' });
      return;
    }

    const now = Date.now();
    thread.messages.push({
      id: `msg-${crypto.randomUUID()}`,
      sender: 'owner',
      text,
      createdAt: now,
    });
    thread.updatedAt = now;
    thread.unreadByOwner = 0;
    saveChats(chats);

    res.json({ thread });
  });

  app.post('/api/admin/chats/:threadId/read', requireAdmin, (req, res) => {
    const chats = loadChats();
    const thread = chats.find((c) => c.id === req.params.threadId);
    if (!thread) {
      res.status(404).json({ error: 'Chat thread not found.' });
      return;
    }
    thread.unreadByOwner = 0;
    saveChats(chats);
    res.json({ thread });
  });

  app.delete('/api/admin/chats/:threadId', requireAdmin, (req, res) => {
    const chats = loadChats();
    const idx = chats.findIndex((c) => c.id === req.params.threadId);
    if (idx === -1) {
      res.status(404).json({ error: 'Chat thread not found.' });
      return;
    }
    chats.splice(idx, 1);
    saveChats(chats);
    res.json({ deleted: true });
  });

  // =========================================================================
  // AI Auto Quality Upscaler & AI Football Edit Studio Routes (24/7)
  // =========================================================================

  app.post('/api/ai/upload/init', (req, res) => {
    const body = req.body ?? {};
    const mediaKind =
      body.mediaKind === 'audio' ? 'audio' : body.mediaKind === 'image' ? 'image' : 'video';
    const fileName = String(body.fileName || '').trim();
    const mimeType = String(
      body.mimeType ||
        (mediaKind === 'audio'
          ? 'audio/mpeg'
          : mediaKind === 'image'
            ? 'image/png'
            : 'video/mp4'),
    ).trim();
    const expectedSize = Number(body.fileSize);

    if (mediaKind === 'video') {
      if (!fileName || !isAllowedVideoFile(fileName, mimeType)) {
        res.status(400).json({
          error: 'Please select a valid video file (MP4, MOV, MKV, WebM, etc.).',
        });
        return;
      }
    } else if (mediaKind === 'image') {
      if (!fileName || !isAllowedImageFile(fileName, mimeType)) {
        res.status(400).json({
          error: 'Please select a valid image file (PNG, JPG, WebP).',
        });
        return;
      }
    } else if (!fileName || !isAllowedAudioFile(fileName, mimeType)) {
      res.status(400).json({
        error: 'Please select a valid audio song file (MP3, WAV, M4A, AAC, OGG, FLAC).',
      });
      return;
    }

    if (!Number.isFinite(expectedSize) || expectedSize <= 0 || expectedSize > 2_000_000_000) {
      res.status(400).json({ error: 'Invalid media file size.' });
      return;
    }

    const { userId, visitorId } = extractEditOwnerFromReq(req);
    const defaultExt = mediaKind === 'audio' ? '.mp3' : mediaKind === 'image' ? '.png' : '.mp4';
    const ext = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '') || defaultExt;
    const sessionId = `aiup-${crypto.randomUUID()}`;
    const storedName = `${sessionId}${ext}`;
    const targetPath = confinePath(AI_INPUT_DIR, storedName);
    fs.writeFileSync(targetPath, Buffer.alloc(0));

    activeSessions.set(sessionId, {
      id: sessionId,
      kind: mediaKind === 'audio' ? 'ai_audio' : mediaKind === 'image' ? 'ai_image' : 'ai_video',
      jobId: sessionId,
      userId,
      visitorId,
      storedName,
      targetPath,
      fileName: path.basename(fileName),
      mimeType,
      expectedSize,
      receivedBytes: 0,
      createdAt: Date.now(),
    });
    saveUploadSessions();

    res.json({
      sessionId,
      uploadToken: signToken({ role: 'ai_upload', sessionId }, 6 * 60 * 60 * 1000),
    });
  });

  app.put(
    '/api/ai/upload/:sessionId/chunk',
    express.raw({ type: 'application/octet-stream', limit: '16mb' }),
    (req, res) => {
      const session = activeSessions.get(req.params.sessionId);
      if (
        !session ||
        (session.kind !== 'ai_video' && session.kind !== 'ai_audio' && session.kind !== 'ai_image')
      ) {
        res.status(404).json({ error: 'AI upload session not found or expired.' });
        return;
      }
      const reqUserId = extractUserIdFromReq(req);
      if (session.userId && reqUserId && session.userId !== reqUserId) {
        res.status(403).json({ error: 'Unauthorized upload session access.' });
        return;
      }

      const chunk = req.body as Buffer;
      if (!Buffer.isBuffer(chunk) || chunk.length === 0) {
        res.status(400).json({ error: 'Empty chunk payload.' });
        return;
      }

      const rawOffsetHeader = req.headers['x-chunk-offset'];
      const offset =
        typeof rawOffsetHeader === 'string' && rawOffsetHeader.trim() !== ''
          ? Number(rawOffsetHeader)
          : session.receivedBytes;

      const offsetCheck = validateChunkOffset(
        offset,
        chunk.length,
        session.expectedSize,
      );
      if (!offsetCheck.ok) {
        res.status(400).json({ error: offsetCheck.error || 'Invalid chunk.' });
        return;
      }

      if (!fs.existsSync(session.targetPath)) {
        fs.writeFileSync(session.targetPath, Buffer.alloc(0));
      }

      const fd = fs.openSync(session.targetPath, 'r+');
      try {
        let writtenTotal = 0;
        while (writtenTotal < chunk.length) {
          const written = fs.writeSync(
            fd,
            chunk,
            writtenTotal,
            chunk.length - writtenTotal,
            offset + writtenTotal,
          );
          if (written <= 0) {
            throw new Error('Failed to write AI media chunk.');
          }
          writtenTotal += written;
        }
      } finally {
        fs.closeSync(fd);
      }

      session.receivedBytes = Math.max(
        session.receivedBytes,
        offset + chunk.length,
      );
      saveUploadSessions();
      res.json({
        receivedBytes: session.receivedBytes,
        writtenBytes: chunk.length,
        chunkOffset: offset,
      });
    },
  );

  app.post('/api/ai/upscale/start', async (req, res) => {
    try {
      const body = req.body ?? {};
      const { userId, visitorId } = extractEditOwnerFromReq(req);
      const rawTarget = String(body.target || '2k_qhd');
      const target: AiUpscaleTarget =
        rawTarget === 'native_master' ||
        rawTarget === '2k_qhd' ||
        rawTarget === '4k_uhd' ||
        rawTarget === '8k_uhd' ||
        rawTarget === '60fps_smooth'
          ? rawTarget
          : '2k_qhd';
      const userSharpenPercent = Number.isFinite(Number(body.sharpenPercent))
        ? Math.max(0, Math.min(100, Math.round(Number(body.sharpenPercent))))
        : undefined;
      const addNoisePercent = Number.isFinite(Number(body.addNoisePercent))
        ? Math.max(0, Math.min(100, Math.round(Number(body.addNoisePercent))))
        : 0;
      const reduceNoisePercent = Number.isFinite(Number(body.reduceNoisePercent))
        ? Math.max(0, Math.min(100, Math.round(Number(body.reduceNoisePercent))))
        : 28;
      const faceRecoveryEnabled =
        typeof body.faceRecoveryEnabled === 'boolean' ? body.faceRecoveryEnabled : true;
      const faceRecoveryStrength = Number.isFinite(Number(body.faceRecoveryStrength))
        ? Math.max(10, Math.min(100, Math.round(Number(body.faceRecoveryStrength))))
        : 80;
      const faceRecoveryMultiplier = clampFaceRecoveryMultiplier(
        body.faceRecoveryMultiplier,
        1,
      );
      const faceMicroDotsStrength = Number.isFinite(Number(body.faceMicroDotsStrength))
        ? Math.max(0, Math.min(1000, Math.round(Number(body.faceMicroDotsStrength))))
        : 150;
      const distantSubjectsEnabled = body.distantSubjectsEnabled === true;
      const distantSubjectsStrength = clampDistantSubjectsStrength(
        body.distantSubjectsStrength,
        75,
      );
      const hdrCfg = sanitizeHdrControl({
        hdrEnabled: body.hdrEnabled,
        hdrMode: body.hdrMode,
        hdrStrength: body.hdrStrength,
      });
      const manualColor = sanitizeManualColorControl({
        colorAdjustmentEnabled: body.colorAdjustmentEnabled,
        colorSaturation: body.colorSaturation,
        colorContrast: body.colorContrast,
        colorBrightness: body.colorBrightness,
        colorGamma: body.colorGamma,
      });
      const oneClickUltraMax = body.oneClickUltraMax === true;

      let inputVideoPath = '';
      let storedName = '';
      let fileName = '';
      let mimeType = 'video/mp4';
      let fromPublic = false;

      if (body.useSampleClip === true) {
        const sampleRel = 'YouCut_20261128_202950133_84585821.mp4';
        const samplePath = confinePath(
          path.resolve(ROOT_DIR, 'public', 'assets', 'aistudio'),
          sampleRel,
        );
        if (!fs.existsSync(samplePath)) {
          res.status(404).json({ error: 'Sample video clip is unavailable.' });
          return;
        }
        inputVideoPath = samplePath;
        storedName = sampleRel;
        fileName = 'Studio_Sample_Footage.mp4';
        fromPublic = true;
      } else {
        const sessionId = String(body.videoSessionId || '').trim();
        const session = activeSessions.get(sessionId);
        if (!session || session.kind !== 'ai_video') {
          res.status(400).json({ error: 'Video upload session not found.' });
          return;
        }
        if (!fs.existsSync(session.targetPath)) {
          res.status(400).json({ error: 'Uploaded video file is missing.' });
          return;
        }
        const stat = fs.statSync(session.targetPath);
        const completeCheck = verifyUploadCompleteness(session.expectedSize, stat.size);
        if (!completeCheck.ok) {
          res.status(400).json({ error: completeCheck.error });
          return;
        }
        inputVideoPath = session.targetPath;
        storedName = session.storedName;
        fileName = session.fileName;
        mimeType = session.mimeType;
        activeSessions.delete(sessionId);
        saveUploadSessions();
      }

      const inputMeta = await probeMediaFile(inputVideoPath, fileName, mimeType);
      const jobId = `aij-${crypto.randomUUID()}`;
      const startedAtMs = Date.now();
      const willWaitInQueue = Boolean(activeCloudJobId || cloudJobQueue.length > 0);
      const initialEtaSec = estimateInitialProcessingSeconds({
        durationSec: inputMeta.durationSec,
        fps: inputMeta.fps,
        width: inputMeta.width,
        height: inputMeta.height,
        neuralEnabled: faceRecoveryEnabled || distantSubjectsEnabled,
        distantSubjectsEnabled,
      });
      const storedJob: StoredAiJob = {
        id: jobId,
        type: 'upscale',
        userId,
        ownerVisitorId: userId ? undefined : visitorId,
        status: willWaitInQueue ? 'queued' : 'analyzing_ai',
        progressPct: willWaitInQueue ? 4 : 8,
        stageLabel: willWaitInQueue
          ? 'Queued in Cloud Background Worker — safe to leave and return later...'
          : 'Preparing video for cloud AI inspection...',
        estimatedRemainingSec: initialEtaSec,
        startedAtMs,
        createdAt: startedAtMs,
        updatedAt: startedAtMs,
        upscaleTarget: target,
        addNoisePercent,
        reduceNoisePercent,
        faceRecoveryMultiplier,
        faceMicroDotsStrength,
        distantSubjectsEnabled,
        distantSubjectsStrength,
        hdrEnabled: hdrCfg.hdrEnabled,
        hdrMode: hdrCfg.hdrMode,
        hdrStrength: hdrCfg.hdrStrength,
        oneClickUltraMax,
        upscaleOptions: {
          target,
          sharpenPercent: userSharpenPercent,
          addNoisePercent,
          reduceNoisePercent,
          faceRecoveryEnabled,
          faceRecoveryStrength,
          faceRecoveryMultiplier,
          faceMicroDotsStrength,
          distantSubjectsEnabled,
          distantSubjectsStrength,
          hdrEnabled: hdrCfg.hdrEnabled,
          hdrMode: hdrCfg.hdrMode,
          hdrStrength: hdrCfg.hdrStrength,
          oneClickUltraMax,
          colorAdjustmentEnabled: manualColor.colorAdjustmentEnabled,
          colorSaturation: manualColor.colorSaturation,
          colorContrast: manualColor.colorContrast,
          colorBrightness: manualColor.colorBrightness,
          colorGamma: manualColor.colorGamma,
        },
        inputVideo: {
          fileName: inputMeta.fileName,
          mimeType: inputMeta.mimeType,
          sizeBytes: inputMeta.sizeBytes,
          width: inputMeta.width,
          height: inputMeta.height,
          fps: inputMeta.fps,
          durationSec: inputMeta.durationSec,
          bitRate: inputMeta.bitRate,
          qualityLabel: inputMeta.qualityLabel,
        },
        inputVideoStoredName: storedName,
        inputVideoFromPublic: fromPublic,
      };

      const aiJobs = pruneAiJobsList([storedJob, ...loadAiJobs()]);
      saveAiJobs(aiJobs);
      enqueueCloudJob(jobId);

      const jobToken = signAiJobToken(jobId);
      res.json({ job: toPublicAiJob(storedJob, jobToken) });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not start AI upscale.',
      });
    }
  });

  app.post('/api/ai/topaz/start', async (req, res) => {
    try {
      const body = req.body ?? {};
      const { userId, visitorId } = extractEditOwnerFromReq(req);
      const settings = sanitizeTopazSettings(body.settings);
      const importedPresetName =
        typeof body.importedPresetName === 'string' && body.importedPresetName.trim()
          ? body.importedPresetName.trim().slice(0, 80)
          : settings.presetName;

      let inputVideoPath = '';
      let storedVideoName = '';
      let videoFileName = '';
      let videoMime = 'video/mp4';
      let videoFromPublic = false;

      if (body.useSampleClip === true) {
        const publicAssetsDir = path.resolve(ROOT_DIR, 'public', 'assets', 'aistudio');
        const primarySample = 'VID_20261128_150320_a4a0b44e.mp4';
        const fallbackSample = 'YouCut_20261128_202950133_84585821.mp4';
        const primaryPath = confinePath(publicAssetsDir, primarySample);
        const fallbackPath = confinePath(publicAssetsDir, fallbackSample);
        const chosenSample = fs.existsSync(primaryPath)
          ? { rel: primarySample, full: primaryPath }
          : { rel: fallbackSample, full: fallbackPath };

        if (!fs.existsSync(chosenSample.full)) {
          res.status(404).json({ error: 'Sample video clip is unavailable.' });
          return;
        }
        inputVideoPath = chosenSample.full;
        storedVideoName = chosenSample.rel;
        videoFileName = 'Topaz_Sample_Clip.mp4';
        videoFromPublic = true;
      } else if (typeof body.sourceJobId === 'string' && body.sourceJobId.trim()) {
        const srcJob = loadAiJobs().find((j) => j.id === String(body.sourceJobId).trim());
        const srcTok = typeof body.sourceJobToken === 'string' ? body.sourceJobToken.trim() : '';
        const parsedTok = srcTok ? verifySignedToken(srcTok) : null;
        const authorized =
          srcJob &&
          ((userId && srcJob.userId && userId === srcJob.userId) ||
            (parsedTok && parsedTok.role === 'ai_job' && parsedTok.jobId === srcJob.id));
        if (!srcJob || !authorized || !srcJob.outputVideoStoredName) {
          res.status(404).json({ error: 'Source rendered clip was not found or unauthorized.' });
          return;
        }
        const srcOutPath = confinePath(AI_OUTPUT_DIR, srcJob.outputVideoStoredName);
        if (!fs.existsSync(srcOutPath)) {
          res.status(404).json({ error: 'Source rendered MP4 file is missing on disk.' });
          return;
        }
        storedVideoName = `handoff-${crypto.randomUUID()}.mp4`;
        inputVideoPath = confinePath(AI_INPUT_DIR, storedVideoName);
        fs.copyFileSync(srcOutPath, inputVideoPath);
        videoFileName = srcJob.outputVideo?.fileName || srcJob.inputVideo.fileName || 'Edited_Clip.mp4';
        videoMime = 'video/mp4';
      } else {
        const videoSessionId = String(body.videoSessionId || '').trim();
        const vSession = activeSessions.get(videoSessionId);
        if (!vSession || vSession.kind !== 'ai_video') {
          res.status(400).json({ error: 'Please upload a video file first.' });
          return;
        }
        if (!fs.existsSync(vSession.targetPath)) {
          res.status(400).json({ error: 'Uploaded video file is missing.' });
          return;
        }
        const vStat = fs.statSync(vSession.targetPath);
        const vComplete = verifyUploadCompleteness(vSession.expectedSize, vStat.size);
        if (!vComplete.ok) {
          res.status(400).json({ error: vComplete.error });
          return;
        }
        inputVideoPath = vSession.targetPath;
        storedVideoName = vSession.storedName;
        videoFileName = vSession.fileName;
        videoMime = vSession.mimeType;
        activeSessions.delete(videoSessionId);
        saveUploadSessions();
      }

      const inputMeta = await probeMediaFile(inputVideoPath, videoFileName, videoMime);
      const jobId = `tz-${crypto.randomUUID()}`;
      const startedAtMs = Date.now();
      const willWaitInQueue = Boolean(activeCloudJobId || cloudJobQueue.length > 0);
      const initialEtaSec = estimateInitialProcessingSeconds({
        durationSec: inputMeta.durationSec,
        fps: inputMeta.fps,
        width: inputMeta.width,
        height: inputMeta.height,
        neuralEnabled: settings.faceRecoveryEnabled || settings.distantSubjectsEnabled,
        distantSubjectsEnabled: settings.distantSubjectsEnabled,
      });
      const storedJob: StoredAiJob = {
        id: jobId,
        type: 'topaz_studio',
        userId,
        ownerVisitorId: userId ? undefined : visitorId,
        status: willWaitInQueue ? 'queued' : 'rendering_ffmpeg',
        progressPct: willWaitInQueue ? 4 : 8,
        stageLabel: willWaitInQueue
          ? 'Queued in Cloud Background Worker — safe to leave and return later...'
          : `Initializing Topaz Engine (${settings.model}) in cloud...`,
        estimatedRemainingSec: initialEtaSec,
        startedAtMs,
        createdAt: startedAtMs,
        updatedAt: startedAtMs,
        faceRecoveryMultiplier: settings.faceRecoveryMultiplier,
        distantSubjectsEnabled: settings.distantSubjectsEnabled,
        distantSubjectsStrength: settings.distantSubjectsStrength,
        hdrEnabled: settings.hdrEnabled,
        hdrMode: settings.hdrMode,
        hdrStrength: settings.hdrStrength,
        oneClickUltraMax: body.oneClickUltraMax === true,
        topazSettings: settings,
        importedPresetName,
        inputVideo: {
          fileName: inputMeta.fileName,
          mimeType: inputMeta.mimeType,
          sizeBytes: inputMeta.sizeBytes,
          width: inputMeta.width,
          height: inputMeta.height,
          fps: inputMeta.fps,
          durationSec: inputMeta.durationSec,
          bitRate: inputMeta.bitRate,
          qualityLabel: inputMeta.qualityLabel,
        },
        inputVideoStoredName: storedVideoName,
        inputVideoFromPublic: videoFromPublic,
      };

      const aiJobs = pruneAiJobsList([storedJob, ...loadAiJobs()]);
      saveAiJobs(aiJobs);
      enqueueCloudJob(jobId);

      const jobToken = signAiJobToken(jobId);
      res.json({ job: toPublicAiJob(storedJob, jobToken) });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not start Topaz Video AI processing.',
      });
    }
  });

  app.post('/api/ai/topaz/review', async (req, res) => {
    try {
      const body = req.body ?? {};
      const rawFrames = Array.isArray(body.keyframesBase64)
        ? body.keyframesBase64
        : Array.isArray(body.framesBase64)
          ? body.framesBase64
          : [];
      const keyframesBase64 = rawFrames
        .filter((x: unknown): x is string => typeof x === 'string')
        .slice(0, 3);
      const rawTel = (body.telemetry ?? {}) as Record<string, unknown>;
      const telemetry = {
        width: Math.max(64, Math.round(Number(rawTel.width) || 1280)),
        height: Math.max(64, Math.round(Number(rawTel.height) || 720)),
        durationSec: Math.max(1, Math.round(Number(rawTel.durationSec) || 8)),
        avgLuma: Math.max(0, Math.min(255, Number(rawTel.avgLuma ?? 110))),
        darkShadowPct: Math.max(0, Math.min(100, Number(rawTel.darkShadowPct ?? 14))),
        clippedHighlightPct: Math.max(0, Math.min(100, Number(rawTel.clippedHighlightPct ?? 4))),
        dynamicRange: Math.max(10, Math.min(255, Number(rawTel.dynamicRange ?? 145))),
        blurScore: Math.max(0, Math.min(1, Number(rawTel.blurScore ?? 0.4))),
        noiseScore: Math.max(0, Math.min(1, Number(rawTel.noiseScore ?? 0.2))),
        blockinessScore: Math.max(0, Math.min(1, Number(rawTel.blockinessScore ?? 0.25))),
        motionIntensity: Math.max(0, Math.min(1, Number(rawTel.motionIntensity ?? 0.2))),
        flatColorRatio: Math.max(0, Math.min(1, Number(rawTel.flatColorRatio ?? 0.14))),
        hasSmallTextOrUi: typeof rawTel.hasSmallTextOrUi === 'boolean' ? rawTel.hasSmallTextOrUi : undefined,
        hasFaces: typeof rawTel.hasFaces === 'boolean' ? rawTel.hasFaces : undefined,
        fileSizeBytes: typeof rawTel.fileSizeBytes === 'number' ? rawTel.fileSizeBytes : undefined,
      };
      const currentResolution = typeof body.currentResolution === 'string'
        ? (body.currentResolution as any)
        : '2k_qhd';
      const userHint = typeof body.userHint === 'string' ? body.userHint.slice(0, 180) : undefined;

      const review = await reviewVideoForTopazSettings({
        keyframesBase64,
        telemetry,
        currentResolution,
        userHint,
      });
      res.json({ review });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Smart AI video review failed.',
      });
    }
  });

  app.post('/api/ai/ultra-10x/start', async (req, res) => {
    try {
      const body = req.body ?? {};
      const { userId, visitorId } = extractEditOwnerFromReq(req);

      let inputVideoPath = '';
      let storedVideoName = '';
      let videoFileName = '';
      let videoMime = 'video/mp4';
      let videoFromPublic = false;

      if (body.useSampleClip === true) {
        const publicAssetsDir = path.resolve(ROOT_DIR, 'public', 'assets', 'aistudio');
        const primarySample = 'VID_20261128_150320_a4a0b44e.mp4';
        const fallbackSample = 'YouCut_20261128_202950133_84585821.mp4';
        const primaryPath = confinePath(publicAssetsDir, primarySample);
        const fallbackPath = confinePath(publicAssetsDir, fallbackSample);
        const chosenSample = fs.existsSync(primaryPath)
          ? { rel: primarySample, full: primaryPath }
          : { rel: fallbackSample, full: fallbackPath };

        if (!fs.existsSync(chosenSample.full)) {
          res.status(404).json({ error: 'Sample video clip is unavailable.' });
          return;
        }
        inputVideoPath = chosenSample.full;
        storedVideoName = chosenSample.rel;
        videoFileName = 'Ultra_10x_Sample_Clip.mp4';
        videoFromPublic = true;
      } else if (typeof body.sourceJobId === 'string' && body.sourceJobId.trim()) {
        const srcJob = loadAiJobs().find((j) => j.id === String(body.sourceJobId).trim());
        const srcTok = typeof body.sourceJobToken === 'string' ? body.sourceJobToken.trim() : '';
        const parsedTok = srcTok ? verifySignedToken(srcTok) : null;
        const authorized =
          srcJob &&
          ((userId && srcJob.userId && userId === srcJob.userId) ||
            (parsedTok && parsedTok.role === 'ai_job' && parsedTok.jobId === srcJob.id));
        if (!srcJob || !authorized || !srcJob.outputVideoStoredName) {
          res.status(404).json({ error: 'Source rendered clip was not found or unauthorized.' });
          return;
        }
        const srcOutPath = confinePath(AI_OUTPUT_DIR, srcJob.outputVideoStoredName);
        if (!fs.existsSync(srcOutPath)) {
          res.status(404).json({ error: 'Source rendered MP4 file is missing on disk.' });
          return;
        }
        storedVideoName = `handoff-${crypto.randomUUID()}.mp4`;
        inputVideoPath = confinePath(AI_INPUT_DIR, storedVideoName);
        fs.copyFileSync(srcOutPath, inputVideoPath);
        videoFileName = srcJob.outputVideo?.fileName || srcJob.inputVideo.fileName || 'Edited_Clip.mp4';
        videoMime = 'video/mp4';
      } else {
        const videoSessionId = String(body.videoSessionId || '').trim();
        const vSession = activeSessions.get(videoSessionId);
        if (!vSession || vSession.kind !== 'ai_video') {
          res.status(400).json({ error: 'Please upload a video file first.' });
          return;
        }
        if (!fs.existsSync(vSession.targetPath)) {
          res.status(400).json({ error: 'Uploaded video file is missing.' });
          return;
        }
        const vStat = fs.statSync(vSession.targetPath);
        const vComplete = verifyUploadCompleteness(vSession.expectedSize, vStat.size);
        if (!vComplete.ok) {
          res.status(400).json({ error: vComplete.error });
          return;
        }
        inputVideoPath = vSession.targetPath;
        storedVideoName = vSession.storedName;
        videoFileName = vSession.fileName;
        videoMime = vSession.mimeType;
        activeSessions.delete(videoSessionId);
        saveUploadSessions();
      }

      const inputMeta = await probeMediaFile(inputVideoPath, videoFileName, videoMime);
      const targetPreset = resolveUltra10xTargetPreset(inputMeta.width, inputMeta.height);
      const masterSettings = buildUltra10xMasterSettings({
        width: inputMeta.width,
        height: inputMeta.height,
      });

      const jobId = `u10x-${crypto.randomUUID()}`;
      const startedAtMs = Date.now();
      const willWaitInQueue = Boolean(activeCloudJobId || cloudJobQueue.length > 0);
      const initialEtaSec = estimateInitialProcessingSeconds({
        durationSec: inputMeta.durationSec,
        fps: inputMeta.fps,
        width: inputMeta.width,
        height: inputMeta.height,
        neuralEnabled: true,
        distantSubjectsEnabled: true,
      });

      const storedJob: StoredAiJob = {
        id: jobId,
        type: 'ultra_10x',
        userId,
        ownerVisitorId: userId ? undefined : visitorId,
        status: willWaitInQueue ? 'queued' : 'analyzing_ai',
        progressPct: willWaitInQueue ? 4 : 8,
        stageLabel: willWaitInQueue
          ? 'Queued in Cloud Background Worker (Ultra 10× Master + Smart HDR)...'
          : 'Starting Ultra 10× Master + Smart Adaptive HDR in cloud...',
        estimatedRemainingSec: initialEtaSec,
        startedAtMs,
        createdAt: startedAtMs,
        updatedAt: startedAtMs,
        faceRecoveryMultiplier: 5,
        distantSubjectsEnabled: true,
        distantSubjectsStrength: 95,
        hdrEnabled: true,
        hdrMode: 'auto',
        hdrStrength: 78,
        oneClickUltraMax: true,
        ultra10xMaster: true,
        upscaleTarget: targetPreset === '8k_uhd' ? '8k_uhd' : '4k_uhd',
        topazSettings: masterSettings,
        importedPresetName: masterSettings.presetName,
        inputVideo: {
          fileName: inputMeta.fileName,
          mimeType: inputMeta.mimeType,
          sizeBytes: inputMeta.sizeBytes,
          width: inputMeta.width,
          height: inputMeta.height,
          fps: inputMeta.fps,
          durationSec: inputMeta.durationSec,
          bitRate: inputMeta.bitRate,
          qualityLabel: inputMeta.qualityLabel,
        },
        inputVideoStoredName: storedVideoName,
        inputVideoFromPublic: videoFromPublic,
      };

      const aiJobs = pruneAiJobsList([storedJob, ...loadAiJobs()]);
      saveAiJobs(aiJobs);
      enqueueCloudJob(jobId);

      const jobToken = signAiJobToken(jobId);
      res.json({ job: toPublicAiJob(storedJob, jobToken) });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not start Ultra 10× Master processing.',
      });
    }
  });

  app.post('/api/ai/edit-studio/start', async (req, res) => {
    try {
      const body = req.body ?? {};
      const { userId, visitorId } = extractEditOwnerFromReq(req);
      const editProject = sanitizeEditStudioProject(body.project || DEFAULT_EDIT_PROJECT);

      let inputVideoPath = '';
      let storedVideoName = '';
      let videoFileName = '';
      let videoMime = 'video/mp4';
      let videoFromPublic = false;

      if (body.useSampleClip === true) {
        const publicAssetsDir = path.resolve(ROOT_DIR, 'public', 'assets', 'aistudio');
        const primarySample = 'VID_20261128_150320_a4a0b44e.mp4';
        const fallbackSample = 'YouCut_20261128_202950133_84585821.mp4';
        const primaryPath = confinePath(publicAssetsDir, primarySample);
        const fallbackPath = confinePath(publicAssetsDir, fallbackSample);
        const chosenSample = fs.existsSync(primaryPath)
          ? { rel: primarySample, full: primaryPath }
          : { rel: fallbackSample, full: fallbackPath };

        if (!fs.existsSync(chosenSample.full)) {
          res.status(404).json({ error: 'Sample video clip is unavailable.' });
          return;
        }
        inputVideoPath = chosenSample.full;
        storedVideoName = chosenSample.rel;
        videoFileName = 'EditStudio_Sample_Clip.mp4';
        videoFromPublic = true;
      } else {
        const videoSessionId = String(body.videoSessionId || '').trim();
        const vSession = activeSessions.get(videoSessionId);
        if (!vSession || vSession.kind !== 'ai_video') {
          res.status(400).json({ error: 'Please upload a video file first.' });
          return;
        }
        if (vSession.userId && userId && vSession.userId !== userId) {
          res.status(403).json({ error: 'Uploaded video belongs to another account.' });
          return;
        }
        if (!fs.existsSync(vSession.targetPath)) {
          res.status(400).json({ error: 'Uploaded video file is missing.' });
          return;
        }
        const vStat = fs.statSync(vSession.targetPath);
        const vComplete = verifyUploadCompleteness(vSession.expectedSize, vStat.size);
        if (!vComplete.ok) {
          res.status(400).json({ error: vComplete.error });
          return;
        }
        inputVideoPath = vSession.targetPath;
        storedVideoName = vSession.storedName;
        videoFileName = vSession.fileName;
        videoMime = vSession.mimeType;
        activeSessions.delete(videoSessionId);
        saveUploadSessions();
      }

      // Resolve uploaded PIP overlay sessions cleanly under strict ownership
      const pipStoredNames: Record<string, string> = {};
      for (const pip of editProject.pipOverlays || []) {
        if (!pip.mediaSessionId) continue;
        const pSession = activeSessions.get(pip.mediaSessionId);
        if (!pSession || (pSession.kind !== 'ai_image' && pSession.kind !== 'ai_video')) {
          continue;
        }
        if (pSession.userId && userId && pSession.userId !== userId) continue;
        if (fs.existsSync(pSession.targetPath)) {
          pipStoredNames[pip.id] = pSession.storedName;
        }
        activeSessions.delete(pip.mediaSessionId);
      }
      if (Object.keys(pipStoredNames).length > 0) {
        saveUploadSessions();
      }

      const inputMeta = await probeMediaFile(inputVideoPath, videoFileName, videoMime);
      const plan = buildEditStudioFilterPlan(editProject, {
        width: inputMeta.width,
        height: inputMeta.height,
      });

      const jobId = `ed-${crypto.randomUUID()}`;
      const startedAtMs = Date.now();
      const willWaitInQueue = Boolean(activeEditJobId || editStudioJobQueue.length > 0);
      const initialEtaSec = Math.max(4, Math.round(plan.totalDurationSec * 1.5));

      const storedJob: StoredAiJob = {
        id: jobId,
        type: 'edit_studio',
        userId,
        ownerVisitorId: userId ? undefined : visitorId,
        pipStoredNames: Object.keys(pipStoredNames).length > 0 ? pipStoredNames : undefined,
        status: willWaitInQueue ? 'queued' : 'rendering_ffmpeg',
        progressPct: willWaitInQueue ? 4 : 10,
        stageLabel: willWaitInQueue
          ? 'Queued in Cloud Background Worker (Edit Studio CFR Export)...'
          : `Exporting timeline (${editProject.targetCfrFps}fps CFR MP4)...`,
        estimatedRemainingSec: initialEtaSec,
        startedAtMs,
        createdAt: startedAtMs,
        updatedAt: startedAtMs,
        editProject,
        editSummary: plan.videoFilterSummary,
        inputVideo: {
          fileName: inputMeta.fileName,
          mimeType: inputMeta.mimeType,
          sizeBytes: inputMeta.sizeBytes,
          width: inputMeta.width,
          height: inputMeta.height,
          fps: inputMeta.fps,
          durationSec: inputMeta.durationSec,
          bitRate: inputMeta.bitRate,
          qualityLabel: inputMeta.qualityLabel,
        },
        inputVideoStoredName: storedVideoName,
        inputVideoFromPublic: videoFromPublic,
      };

      const aiJobs = pruneAiJobsList([storedJob, ...loadAiJobs()]);
      saveAiJobs(aiJobs);
      enqueueCloudJob(jobId, 'edit_studio');

      const jobToken = signAiJobToken(jobId);
      res.json({ job: toPublicAiJob(storedJob, jobToken) });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not start Edit Studio export.',
      });
    }
  });

  app.post('/api/ai/edit-studio/inspect-file', async (req, res) => {
    try {
      const body = req.body ?? {};
      const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
      const rawText = typeof body.rawText === 'string' ? body.rawText : '';
      const byteLength =
        typeof body.byteLength === 'number' && Number.isFinite(body.byteLength)
          ? Math.max(0, Math.round(body.byteLength))
          : undefined;

      if (!fileName) {
        res.status(400).json({ error: 'fileName is required for AI file inspection.' });
        return;
      }
      if (rawText.length > 512_000) {
        res.status(400).json({ error: 'Text file exceeds the 512 KB inspection limit.' });
        return;
      }

      const report = await inspectEditFileWithAi({
        fileName,
        rawText,
        byteLength,
      });
      res.json({ report });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'AI file inspection failed.',
      });
    }
  });

  // Strictly isolated Saved Transitions Library & Drafts per user / device
  app.get('/api/edit-studio/transitions', (req, res) => {
    const { ownerKey } = extractEditOwnerFromReq(req);
    const list = readJsonArray<SavedTransitionPreset>(EDIT_TRANSITIONS_FILE)
      .filter((t) => t && t.ownerKey === ownerKey)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 40);
    res.json({ ownerKey, transitions: list });
  });

  app.post('/api/edit-studio/transitions', (req, res) => {
    const { ownerKey } = extractEditOwnerFromReq(req);
    const body = req.body ?? {};
    const name = String(body.name || '').trim().slice(0, 60);
    const rawType = String(body.transitionType || '').trim();
    const validType =
      rawType === 'crossfade' ||
      rawType === 'flash' ||
      rawType === 'zoom_blur' ||
      rawType === 'wipe_left'
        ? rawType
        : null;
    if (!name || !validType) {
      res.status(400).json({ error: 'Valid transition name and transitionType are required.' });
      return;
    }
    const durNum = Number(body.durationSec);
    const durationSec = Number(
      Math.max(0.2, Math.min(1.5, Number.isFinite(durNum) ? durNum : 0.4)).toFixed(2),
    );
    const entry: SavedTransitionPreset = {
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 64) : `tr-${crypto.randomUUID().slice(0, 12)}`,
      ownerKey,
      name,
      transitionType: validType,
      durationSec,
      flashBoost: Number.isFinite(Number(body.flashBoost)) ? Math.max(0, Math.min(100, Math.round(Number(body.flashBoost)))) : undefined,
      zoomBoost: Number.isFinite(Number(body.zoomBoost)) ? Math.max(0, Math.min(100, Math.round(Number(body.zoomBoost)))) : undefined,
      sourceFileName: typeof body.sourceFileName === 'string' ? body.sourceFileName.trim().slice(0, 80) : undefined,
      createdAt: Date.now(),
    };
    const all = readJsonArray<SavedTransitionPreset>(EDIT_TRANSITIONS_FILE);
    const others = all.filter((t) => t.ownerKey !== ownerKey);
    const mine = [entry, ...all.filter((t) => t.ownerKey === ownerKey && t.id !== entry.id)].slice(0, 40);
    writeJsonAtomic(EDIT_TRANSITIONS_FILE, [...others, ...mine]);
    res.json({ transition: entry, transitions: mine });
  });

  app.delete('/api/edit-studio/transitions/:id', (req, res) => {
    const { ownerKey } = extractEditOwnerFromReq(req);
    const targetId = req.params.id;
    const all = readJsonArray<SavedTransitionPreset>(EDIT_TRANSITIONS_FILE);
    const next = all.filter((t) => !(t.ownerKey === ownerKey && t.id === targetId));
    writeJsonAtomic(EDIT_TRANSITIONS_FILE, next);
    res.json({ deleted: true, id: targetId });
  });

  app.get('/api/edit-studio/draft', (req, res) => {
    const { ownerKey } = extractEditOwnerFromReq(req);
    const drafts = readJsonArray<{ ownerKey: string; updatedAt: number; project: Record<string, unknown> }>(
      EDIT_DRAFTS_FILE,
    );
    const mine = drafts.find((d) => d && d.ownerKey === ownerKey);
    res.json({
      ownerKey,
      project: mine ? sanitizeEditStudioProject(mine.project) : null,
    });
  });

  app.put('/api/edit-studio/draft', (req, res) => {
    const { ownerKey } = extractEditOwnerFromReq(req);
    const clean = sanitizeEditStudioProject(req.body?.project || DEFAULT_EDIT_PROJECT);
    const drafts = readJsonArray<{ ownerKey: string; updatedAt: number; project: Record<string, unknown> }>(
      EDIT_DRAFTS_FILE,
    );
    const filtered = drafts.filter((d) => d && d.ownerKey !== ownerKey).slice(0, 200);
    filtered.unshift({
      ownerKey,
      updatedAt: Date.now(),
      project: { ...clean, importedAeReport: null, aiInspectionReport: null },
    });
    writeJsonAtomic(EDIT_DRAFTS_FILE, filtered);
    res.json({ saved: true, ownerKey });
  });

  app.get('/api/ai/jobs', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId!;
    const myJobs = loadAiJobs()
      .filter((j) => j.userId === userId)
      .slice(0, 30)
      .map((j) => toPublicAiJob(j, signAiJobToken(j.id)));
    res.json({ jobs: myJobs });
  });

  const lookupCloudJobsHandler = (req: Request, res: Response) => {
    const { userId, visitorId } = extractEditOwnerFromReq(req);
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 30) : [];
    const tokenMap = new Map<string, string>();
    for (const raw of items) {
      if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        const id = String(obj.id || '').trim();
        const tok = String(obj.jobToken || '').trim();
        if (id && tok) tokenMap.set(id, tok);
      }
    }

    const matched: AiStudioJobPublic[] = [];
    for (const job of loadAiJobs()) {
      let authorized = false;
      if (userId) {
        authorized = Boolean(job.userId && job.userId === userId);
      } else if (!job.userId) {
        const savedTok = tokenMap.get(job.id);
        const parsedTok = savedTok ? verifySignedToken(savedTok) : null;
        const ownsByToken = Boolean(
          parsedTok && parsedTok.role === 'ai_job' && parsedTok.jobId === job.id,
        );
        const visitorOk = !job.ownerVisitorId || !visitorId || job.ownerVisitorId === visitorId;
        const ownsByVisitor = Boolean(visitorId && job.ownerVisitorId && job.ownerVisitorId === visitorId);
        authorized = (ownsByToken && visitorOk) || ownsByVisitor;
      }
      if (authorized) {
        matched.push(toPublicAiJob(job, signAiJobToken(job.id)));
      }
      if (matched.length >= 30) break;
    }

    matched.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    res.json({ jobs: matched });
  };

  app.post('/api/ai/jobs/batch', lookupCloudJobsHandler);

  app.get('/api/cloud-jobs', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId!;
    const myJobs = loadAiJobs()
      .filter((j) => j.userId === userId)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 30)
      .map((j) => toPublicAiJob(j, signAiJobToken(j.id)));
    res.json({ jobs: myJobs });
  });

  app.post('/api/cloud-jobs/lookup', lookupCloudJobsHandler);

  app.post('/api/cloud-jobs/:id/retry', (req, res) => {
    const jobs = loadAiJobs();
    const job = jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Cloud job not found.' });
      return;
    }
    if (!extractAuthorizedAiJob(req, job)) {
      res.status(401).json({ error: 'Unauthorized access to cloud job.' });
      return;
    }
    if (
      activeCloudJobId === job.id ||
      activeEditJobId === job.id ||
      job.status === 'queued' ||
      job.status === 'analyzing_ai' ||
      job.status === 'rendering_ffmpeg'
    ) {
      res.status(409).json({ error: 'Cloud job is already active or queued.' });
      return;
    }

    let inputPath = '';
    try {
      inputPath = resolveJobInputPath(job);
    } catch {
      inputPath = '';
    }
    if (!inputPath || !fs.existsSync(inputPath)) {
      res.status(404).json({
        error: 'Original source video is no longer available on disk. Please upload the clip again.',
      });
      return;
    }

    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.outputVideoStoredName);
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.previewVideoStoredName);
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.inputPreviewStoredName);

    job.status = 'queued';
    job.progressPct = 4;
    job.stageLabel = 'Queued in Cloud Background Worker for retry...';
    job.estimatedRemainingSec = estimateInitialProcessingSeconds({
      durationSec: job.inputVideo.durationSec,
      fps: job.inputVideo.fps,
      width: job.inputVideo.width,
      height: job.inputVideo.height,
      neuralEnabled:
        job.type === 'ultra_10x'
          ? true
          : job.type === 'topaz_studio'
            ? Boolean(job.topazSettings?.faceRecoveryEnabled || job.topazSettings?.distantSubjectsEnabled)
            : job.type === 'edit_studio'
              ? false
              : Boolean(job.upscaleOptions?.faceRecoveryEnabled ?? true) || Boolean(job.distantSubjectsEnabled),
      distantSubjectsEnabled: job.type === 'ultra_10x' ? true : Boolean(job.distantSubjectsEnabled),
    });
    job.startedAtMs = Date.now();
    job.updatedAt = Date.now();
    job.completedAt = undefined;
    job.error = undefined;
    job.outputVideo = undefined;
    job.outputVideoStoredName = undefined;
    job.previewVideoStoredName = undefined;
    job.inputPreviewStoredName = undefined;
    saveAiJobs(jobs);

    enqueueCloudJob(job.id, job.type);
    res.json({ job: toPublicAiJob(job, signAiJobToken(job.id)) });
  });

  app.delete('/api/cloud-jobs/:id', (req, res) => {
    const jobs = loadAiJobs();
    const idx = jobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Cloud job not found.' });
      return;
    }
    const job = jobs[idx];
    if (!extractAuthorizedAiJob(req, job)) {
      res.status(401).json({ error: 'Unauthorized access to cloud job.' });
      return;
    }
    if (activeCloudJobId === job.id || activeEditJobId === job.id) {
      res.status(409).json({
        error: 'This cloud job is currently rendering. Wait for completion before removing it.',
      });
      return;
    }

    const qIdx = cloudJobQueue.indexOf(job.id);
    if (qIdx !== -1) {
      cloudJobQueue.splice(qIdx, 1);
    }
    const eqIdx = editStudioJobQueue.indexOf(job.id);
    if (eqIdx !== -1) {
      editStudioJobQueue.splice(eqIdx, 1);
    }

    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.outputVideoStoredName);
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.previewVideoStoredName);
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.inputPreviewStoredName);
    if (!job.inputVideoFromPublic) {
      unlinkAiArtifactQuietly(AI_INPUT_DIR, job.inputVideoStoredName);
    }

    jobs.splice(idx, 1);
    saveAiJobs(jobs);
    res.json({ deleted: true, id: job.id });
  });

  const cancelCloudJobHandler = (req: Request, res: Response) => {
    const jobs = loadAiJobs();
    const job = jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Cloud job not found.' });
      return;
    }
    if (!extractAuthorizedAiJob(req, job)) {
      res.status(401).json({ error: 'Unauthorized access to cloud job.' });
      return;
    }
    if (job.status === 'completed' || job.status === 'failed') {
      res.json({ job: toPublicAiJob(job, signAiJobToken(job.id)) });
      return;
    }

    const qIdx = cloudJobQueue.indexOf(job.id);
    if (qIdx !== -1) {
      cloudJobQueue.splice(qIdx, 1);
    }
    const eqIdx = editStudioJobQueue.indexOf(job.id);
    if (eqIdx !== -1) {
      editStudioJobQueue.splice(eqIdx, 1);
    }

    const controller = activeJobControllers.get(job.id);
    if (controller) {
      controller.abort();
    }

    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.outputVideoStoredName);
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.previewVideoStoredName);
    unlinkAiArtifactQuietly(AI_OUTPUT_DIR, job.inputPreviewStoredName);

    job.status = 'failed';
    job.progressPct = 0;
    job.estimatedRemainingSec = undefined;
    job.stageLabel = 'Cancelled by user.';
    job.error = 'Cancelled by user.';
    job.updatedAt = Date.now();
    saveAiJobs(jobs);

    res.json({ job: toPublicAiJob(job, signAiJobToken(job.id)) });
  };

  app.post('/api/ai/jobs/:id/cancel', cancelCloudJobHandler);
  app.post('/api/cloud-jobs/:id/cancel', cancelCloudJobHandler);

  // =========================================================================
  // Public Global Community Chat Room (All App Users + Real WebSocket Sync)
  // =========================================================================

  function createPublicChatMessageRecord(
    user: StoredUser,
    text: string,
    replyToId?: string,
  ): PublicChatMessage {
    const pub = toPublicUser(user);
    const existing = loadPublicChat();
    let replyTo: PublicChatMessage['replyTo'];
    if (replyToId) {
      const target = existing.find((m) => m.id === replyToId);
      if (target) {
        replyTo = {
          id: target.id,
          displayName: target.displayName,
          text: target.text.slice(0, 120),
        };
      }
    }
    const msg: PublicChatMessage = {
      id: `pub-${crypto.randomUUID()}`,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      country: user.country || 'Worldwide',
      avatarUrl: pub.avatarUrl,
      isVip: Boolean(user.isVip),
      text,
      replyTo,
      createdAt: Date.now(),
    };
    existing.push(msg);
    savePublicChat(existing);
    incrementUserMetric(user.id, 'messagesCount');
    return msg;
  }

  let broadcastPublicChatMessage: (msg: PublicChatMessage) => void = () => {};
  let broadcastPublicChatDeleted: (id: string) => void = () => {};

  app.get('/api/public-chat/messages', (_req, res) => {
    const messages = loadPublicChat().slice(-150);
    res.json({ messages });
  });

  app.post('/api/public-chat/messages', requireUser, (req, res) => {
    const userId = (req as Request & { userId?: string }).userId!;
    const user = loadUsers().find((u) => u.id === userId);
    if (!user) {
      res.status(401).json({ error: 'Account not found. Please sign in again.' });
      return;
    }
    const text = validateChatText(req.body?.text);
    if (!text) {
      res.status(400).json({ error: 'Please write a message first.' });
      return;
    }
    const replyToId =
      typeof req.body?.replyToId === 'string' ? req.body.replyToId.trim() : undefined;
    const message = createPublicChatMessageRecord(user, text, replyToId);
    broadcastPublicChatMessage(message);
    res.json({ message });
  });

  app.delete('/api/public-chat/messages/:id', (req, res) => {
    const userId = extractUserIdFromReq(req);
    const auth = req.headers.authorization || '';
    const bearer = auth.match(/^Bearer\s+(.+)$/i);
    const isAdmin = Boolean(bearer && verifyAdminToken(bearer[1]));

    const list = loadPublicChat();
    const idx = list.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (!isAdmin && (!userId || list[idx].userId !== userId)) {
      res.status(403).json({ error: 'You can only delete your own messages.' });
      return;
    }
    const [removed] = list.splice(idx, 1);
    savePublicChat(list);
    broadcastPublicChatDeleted(removed.id);
    res.json({ deleted: true, id: removed.id });
  });

  app.get('/api/ai/jobs/:id', (req, res) => {
    const job = loadAiJobs().find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'AI job not found.' });
      return;
    }
    if (!extractAuthorizedAiJob(req, job)) {
      res.status(401).json({ error: 'Unauthorized access to AI job.' });
      return;
    }
    res.json({ job: toPublicAiJob(job, signAiJobToken(job.id)) });
  });

  app.get('/api/ai/jobs/:id/stream/:kind', (req, res) => {
    const job = loadAiJobs().find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'AI job not found.' });
      return;
    }
    if (!extractAuthorizedAiJob(req, job)) {
      res.status(401).json({ error: 'Unauthorized stream access.' });
      return;
    }

    const kind = String(req.params.kind || '').toLowerCase();
    let targetPath = '';
    let mime = 'video/mp4';

    if (kind === 'input') {
      const preferInPreview = req.query.preview === '1' && job.inputPreviewStoredName;
      const inPreviewPath = preferInPreview
        ? confinePath(AI_OUTPUT_DIR, job.inputPreviewStoredName!)
        : '';
      if (preferInPreview && inPreviewPath && fs.existsSync(inPreviewPath)) {
        targetPath = inPreviewPath;
        mime = 'video/mp4';
      } else {
        targetPath = job.inputVideoFromPublic
          ? confinePath(path.resolve(ROOT_DIR, 'public', 'assets', 'aistudio'), job.inputVideoStoredName)
          : confinePath(AI_INPUT_DIR, job.inputVideoStoredName);
        mime = job.inputVideo.mimeType || 'video/mp4';
      }
    } else if (kind === 'output') {
      if (!job.outputVideoStoredName || job.status !== 'completed') {
        res.status(409).json({ error: 'Output video is not finished yet.' });
        return;
      }
      const preferPreview = req.query.preview === '1' && job.previewVideoStoredName;
      const candidatePath = preferPreview
        ? confinePath(AI_OUTPUT_DIR, job.previewVideoStoredName!)
        : confinePath(AI_OUTPUT_DIR, job.outputVideoStoredName);
      targetPath =
        preferPreview && !fs.existsSync(candidatePath)
          ? confinePath(AI_OUTPUT_DIR, job.outputVideoStoredName)
          : candidatePath;
      mime = 'video/mp4';
    } else {
      res.status(400).json({ error: 'Invalid stream kind.' });
      return;
    }

    if (!fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Video file not found on disk.' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(targetPath, {
      acceptRanges: true,
      cacheControl: false,
      headers: {
        'Content-Type': mime.startsWith('video/') ? mime : 'video/mp4',
      },
    });
  });

  app.get('/api/ai/jobs/:id/download', (req, res) => {
    const job = loadAiJobs().find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'AI job not found.' });
      return;
    }
    if (!extractAuthorizedAiJob(req, job)) {
      res.status(401).json({ error: 'Unauthorized download access.' });
      return;
    }
    if (!job.outputVideoStoredName || job.status !== 'completed') {
      res.status(409).json({ error: 'Output video is not finished yet.' });
      return;
    }

    const targetPath = confinePath(AI_OUTPUT_DIR, job.outputVideoStoredName);
    if (!fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Enhanced file missing on disk.' });
      return;
    }

    sendRangeDownload(
      req,
      res,
      targetPath,
      job.outputVideo?.fileName || 'topazedent-ai-output.mp4',
      job.outputVideo?.mimeType || 'video/mp4',
    );
  });

  // =========================================================================
  // Quality Showcase Reels (Starts 100% Empty — User-Published Only) & Likes
  // =========================================================================

  app.get('/api/reels', (req, res) => {
    const viewerKey = String(req.query.viewerId || req.headers['x-viewer-id'] || '').trim().slice(0, 80);
    const list = loadReels()
      .filter((r) => {
        try {
          return fs.existsSync(confinePath(REELS_DIR, r.storedFileName));
        } catch {
          return false;
        }
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    res.json({ reels: list.map((r) => toPublicReel(r, viewerKey)) });
  });

  app.post('/api/reels/publish', (req, res) => {
    const body = req.body ?? {};
    const jobId = String(body.jobId || '').trim();
    if (!jobId) {
      res.status(400).json({ error: 'Missing enhanced job ID.' });
      return;
    }
    const job = loadAiJobs().find((j) => j.id === jobId);
    if (!job) {
      res.status(404).json({ error: 'Enhanced video job not found.' });
      return;
    }
    if (!extractAuthorizedAiJob(req, job)) {
      res.status(401).json({ error: 'Unauthorized to publish this video.' });
      return;
    }
    if (job.status !== 'completed' || !job.outputVideoStoredName) {
      res.status(409).json({ error: 'Wait until video enhancement completes before publishing.' });
      return;
    }

    const srcOutputPath = confinePath(AI_OUTPUT_DIR, job.outputVideoStoredName);
    if (!fs.existsSync(srcOutputPath)) {
      res.status(404).json({ error: 'Enhanced video output file is missing on disk.' });
      return;
    }

    const viewerKey = String(body.viewerId || req.headers['x-viewer-id'] || '').trim().slice(0, 80);
    const existingList = loadReels();
    const existing = existingList.find((r) => r.sourceJobId === job.id);
    if (existing) {
      res.json({ reel: toPublicReel(existing, viewerKey), alreadyPublished: true });
      return;
    }

    const reelId = `reel-${crypto.randomUUID()}`;
    const storedFileName = `${reelId}.mp4`;
    const dstReelPath = confinePath(REELS_DIR, storedFileName);
    fs.copyFileSync(srcOutputPath, dstReelPath);

    const outMeta = job.outputVideo || job.inputVideo;
    const rawTitle = String(body.title || '').trim();
    const cleanBaseName = job.inputVideo.fileName.replace(/\.[^.]+$/, '');
    const title = (rawTitle || cleanBaseName || 'Enhanced Video').slice(0, 90);
    const authorName = String(body.authorName || '').trim().slice(0, 50) || 'Creator';

    const dimsText =
      outMeta.width && outMeta.height ? `${outMeta.width}×${outMeta.height}` : outMeta.qualityLabel;
    const fpsText = outMeta.fps ? `${outMeta.fps}fps` : '';
    const isTopazOrUltra = job.type === 'topaz_studio' || job.type === 'ultra_10x';
    const hdrLabel =
      job.type === 'ultra_10x'
        ? 'Smart Adaptive HDR'
        : isTopazOrUltra
          ? job.topazSettings?.hdrEnabled && job.topazSettings.hdrMode !== 'off'
            ? `HDR: ${job.topazSettings.hdrMode}`
            : 'HDR: OFF'
          : job.hdrEnabled && job.hdrMode !== 'off'
            ? `HDR: ${job.hdrMode}`
            : 'HDR: OFF';
    const colorLabel = isTopazOrUltra
      ? job.topazSettings?.colorAdjustmentEnabled
        ? 'Color: Manual'
        : 'Color: Original 100%'
      : job.colorAdjustmentEnabled
        ? 'Color: Manual'
        : 'Color: Original 100%';

    const modelLabel =
      job.type === 'ultra_10x'
        ? 'Ultra 10× Master'
        : job.type === 'topaz_studio'
          ? job.topazReport?.modelLabel || job.topazSettings?.model || 'Topaz Engine'
          : job.type === 'edit_studio'
            ? `AE × CapCut Edit (${job.editProject?.targetCfrFps || 30}fps CFR)`
            : `AI Upscale (${job.upscaleTarget || '2k_qhd'})`;

    const qualitySummary =
      job.type === 'edit_studio'
        ? [outMeta.qualityLabel, dimsText, fpsText, job.editSummary || modelLabel]
            .filter(Boolean)
            .join(' · ')
        : [outMeta.qualityLabel, dimsText, fpsText, modelLabel, hdrLabel, colorLabel]
            .filter(Boolean)
            .join(' · ');

    const settingsSnapshot: ReelPresetSnapshot = {
      sourceType: job.type,
      qualitySummary,
      modelLabel,
      resolutionLabel: outMeta.qualityLabel,
      topazSettings: job.topazSettings,
      editProject: job.editProject,
      upscaleTarget: job.upscaleTarget,
      sharpenPercent: job.upscaleOptions?.sharpenPercent,
      reduceNoisePercent: job.upscaleOptions?.reduceNoisePercent ?? job.reduceNoisePercent,
      addNoisePercent: job.upscaleOptions?.addNoisePercent ?? job.addNoisePercent,
      faceRecoveryMultiplier: job.faceRecoveryMultiplier ?? job.topazSettings?.faceRecoveryMultiplier,
      faceMicroDotsStrength: job.faceMicroDotsStrength ?? job.topazSettings?.faceMicroDotsStrength,
      distantSubjectsEnabled: job.distantSubjectsEnabled ?? job.topazSettings?.distantSubjectsEnabled,
      distantSubjectsStrength: job.distantSubjectsStrength ?? job.topazSettings?.distantSubjectsStrength,
      hdrEnabled: job.hdrEnabled ?? job.topazSettings?.hdrEnabled ?? false,
      hdrMode: job.hdrMode ?? job.topazSettings?.hdrMode ?? 'off',
      hdrStrength: job.hdrStrength ?? job.topazSettings?.hdrStrength ?? 0,
      colorAdjustmentEnabled:
        job.colorAdjustmentEnabled ?? job.topazSettings?.colorAdjustmentEnabled ?? false,
      colorSaturation: job.colorSaturation ?? job.topazSettings?.colorSaturation ?? 100,
      colorContrast: job.colorContrast ?? job.topazSettings?.colorContrast ?? 100,
      colorBrightness: job.colorBrightness ?? job.topazSettings?.colorBrightness ?? 0,
      colorGamma: job.colorGamma ?? job.topazSettings?.colorGamma ?? 100,
    };

    const newReel: StoredReelItem = {
      id: reelId,
      sourceJobId: job.id,
      title,
      authorName,
      createdAt: Date.now(),
      width: outMeta.width,
      height: outMeta.height,
      fps: outMeta.fps,
      durationSec: outMeta.durationSec,
      sizeBytes: fs.statSync(dstReelPath).size,
      qualityLabel: outMeta.qualityLabel,
      likesCount: 0,
      likedViewerKeys: [],
      publisherViewerKey: viewerKey || undefined,
      storedFileName,
      settingsSnapshot,
    };

    const nextList = [newReel, ...existingList].slice(0, 60);
    saveReels(nextList);
    res.json({ reel: toPublicReel(newReel, viewerKey) });
  });

  app.get('/api/reels/:id/stream', (req, res) => {
    const reel = loadReels().find((r) => r.id === req.params.id);
    if (!reel) {
      res.status(404).json({ error: 'Reel not found.' });
      return;
    }
    const targetPath = confinePath(REELS_DIR, reel.storedFileName);
    if (!fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Reel video file missing on disk.' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.sendFile(targetPath, {
      acceptRanges: true,
      cacheControl: false,
      headers: {
        'Content-Type': 'video/mp4',
      },
    });
  });

  app.post('/api/reels/:id/like', (req, res) => {
    const rawViewer = String(
      req.body?.viewerId || req.headers['x-viewer-id'] || req.ip || 'anon',
    )
      .trim()
      .slice(0, 80);
    const viewerKey = rawViewer || 'anon';
    const reels = loadReels();
    const reel = reels.find((r) => r.id === req.params.id);
    if (!reel) {
      res.status(404).json({ error: 'Reel not found.' });
      return;
    }
    if (!Array.isArray(reel.likedViewerKeys)) {
      reel.likedViewerKeys = [];
    }
    const idx = reel.likedViewerKeys.indexOf(viewerKey);
    if (idx === -1) {
      reel.likedViewerKeys.push(viewerKey);
    } else {
      reel.likedViewerKeys.splice(idx, 1);
    }
    reel.likesCount = reel.likedViewerKeys.length;
    saveReels(reels);
    res.json({ reel: toPublicReel(reel, viewerKey) });
  });

  app.delete('/api/reels/:id', (req, res) => {
    const auth = req.headers.authorization || '';
    const bearer = auth.match(/^Bearer\s+(.+)$/i);
    const isAdmin = Boolean(bearer && verifyAdminToken(bearer[1]));
    const viewerKey = String(req.headers['x-viewer-id'] || req.query.viewerId || '').trim();

    const reels = loadReels();
    const idx = reels.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Reel not found.' });
      return;
    }
    const item = reels[idx];
    const isPublisher = Boolean(viewerKey && item.publisherViewerKey && item.publisherViewerKey === viewerKey);
    if (!isAdmin && !isPublisher) {
      res.status(403).json({ error: 'Only publisher or admin can remove this reel.' });
      return;
    }
    reels.splice(idx, 1);
    saveReels(reels);
    unlinkAiArtifactQuietly(REELS_DIR, item.storedFileName);
    res.json({ deleted: true, id: item.id });
  });

  // =========================================================================
  // User Rating & Feedback -> Admin Vault Only
  // =========================================================================

  app.post('/api/feedback', (req, res) => {
    const body = req.body ?? {};
    const ratingNum = Number(body.rating);
    const rating = Number.isFinite(ratingNum)
      ? Math.max(1, Math.min(5, Math.round(ratingNum)))
      : 5;
    const comment = String(body.comment || '').trim().slice(0, 1000);
    if (comment.length < 2) {
      res.status(400).json({ error: 'Please write a short feedback comment.' });
      return;
    }
    const authorName = String(body.authorName || '').trim().slice(0, 60) || 'Visitor';
    const category = String(body.category || 'General').trim().slice(0, 40) || 'General';

    const list = loadFeedback();
    const entry: UserFeedbackItem = {
      id: `fb-${crypto.randomUUID()}`,
      rating,
      category,
      authorName,
      comment,
      createdAt: Date.now(),
    };
    saveFeedback([entry, ...list].slice(0, 200));
    res.json({ ok: true, id: entry.id });
  });

  app.get('/api/admin/feedback', requireAdmin, (_req, res) => {
    const items = loadFeedback().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    res.json({ feedback: items });
  });

  app.delete('/api/admin/feedback/:id', requireAdmin, (req, res) => {
    const items = loadFeedback();
    const idx = items.findIndex((f) => f.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Feedback entry not found.' });
      return;
    }
    items.splice(idx, 1);
    saveFeedback(items);
    res.json({ deleted: true });
  });

  const httpServer = http.createServer(app);
  httpServer.requestTimeout = 0;
  httpServer.headersTimeout = 120_000;
  httpServer.keepAliveTimeout = 65_000;

  // Real-time WebSocket server for Global Public Community Chat (/ws/community-chat)
  const wss = new WebSocketServer({ noServer: true });
  const wsClients = new Map<WebSocket, { userId?: string }>();

  const getPresenceSnapshot = () => {
    const users = loadUsers();
    const usersById = new Map(users.map((u) => [u.id, toPublicUser(u)]));
    const uniqueOnline = new Map<string, UserProfilePublic>();
    for (const meta of wsClients.values()) {
      if (meta.userId) {
        const pub = usersById.get(meta.userId);
        if (pub) uniqueOnline.set(pub.id, pub);
      }
    }
    return {
      onlineCount: Math.max(1, wsClients.size),
      onlineUsers: Array.from(uniqueOnline.values()),
    };
  };

  const broadcastWsJson = (payload: unknown) => {
    const encoded = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(encoded);
      }
    }
  };

  broadcastPublicChatMessage = (message: PublicChatMessage) => {
    broadcastWsJson({ type: 'chat:message', message });
  };

  broadcastPublicChatDeleted = (id: string) => {
    broadcastWsJson({ type: 'chat:deleted', id });
  };

  const broadcastPresence = () => {
    const presence = getPresenceSnapshot();
    broadcastWsJson({ type: 'chat:presence', ...presence });
  };

  wss.on('connection', (ws, req) => {
    let authenticatedUserId: string | undefined;
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      const tokenParam = reqUrl.searchParams.get('token') || '';
      if (tokenParam) {
        const verified = verifySignedToken(tokenParam);
        if (verified && verified.role === 'member' && typeof verified.userId === 'string') {
          authenticatedUserId = verified.userId;
        }
      }
    } catch {
      // Guest viewer connection (read-only until authenticated)
    }

    wsClients.set(ws, { userId: authenticatedUserId });

    const presence = getPresenceSnapshot();
    ws.send(
      JSON.stringify({
        type: 'chat:init',
        messages: loadPublicChat().slice(-150),
        ...presence,
      }),
    );
    broadcastPresence();

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(String(raw || '{}')) as Record<string, unknown>;
        const msgType = String(data.type || '');
        if (msgType === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
          return;
        }

        if (msgType === 'chat:auth') {
          const tok = typeof data.token === 'string' ? data.token : '';
          const verified = tok ? verifySignedToken(tok) : null;
          const nextUid =
            verified && verified.role === 'member' && typeof verified.userId === 'string'
              ? verified.userId
              : undefined;
          wsClients.set(ws, { userId: nextUid });
          broadcastPresence();
          return;
        }

        if (msgType === 'chat:send') {
          const meta = wsClients.get(ws);
          const uid = meta?.userId;
          if (!uid) {
            ws.send(
              JSON.stringify({
                type: 'chat:error',
                error: 'Please sign in to your account to send messages.',
              }),
            );
            return;
          }
          const user = loadUsers().find((u) => u.id === uid);
          if (!user) {
            ws.send(JSON.stringify({ type: 'chat:error', error: 'Account not found.' }));
            return;
          }
          const text = validateChatText(data.text);
          if (!text) {
            ws.send(JSON.stringify({ type: 'chat:error', error: 'Empty message.' }));
            return;
          }
          const replyToId =
            typeof data.replyToId === 'string' ? data.replyToId.trim() : undefined;
          const message = createPublicChatMessageRecord(user, text, replyToId);
          broadcastPublicChatMessage(message);
        }
      } catch {
        // Ignore malformed WS JSON frames safely
      }
    });

    ws.on('close', () => {
      wsClients.delete(ws);
      broadcastPresence();
    });
  });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      if (reqUrl.pathname === '/ws/community-chat') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  const distDir = path.resolve(ROOT_DIR, 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const useProductionDist =
    process.env.NODE_ENV === 'production' && fs.existsSync(distIndexPath);

  if (useProductionDist) {
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader(
              'Cache-Control',
              'no-store, no-cache, must-revalidate, proxy-revalidate',
            );
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      const reqPath = (req.path || '').toLowerCase();
      if (
        reqPath.startsWith('/assets/') ||
        reqPath.startsWith('/api/') ||
        reqPath.startsWith('/downloads/') ||
        /\.(?:js|mjs|css|map|png|jpe?g|webp|svg|ico|woff2?|ttf|onnx|mp4|mov|mkv|webm|apk|webmanifest|json)$/i.test(
          reqPath,
        )
      ) {
        res.status(404).type('text/plain').send('Asset not found');
        return;
      }
      res.setHeader(
        'Cache-Control',
        'no-store, no-cache, must-revalidate, proxy-revalidate',
      );
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(distIndexPath);
    });

    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`topazedent.hup server listening on http://0.0.0.0:${PORT} (production)`);
      setImmediate(() => {
        try {
          recoverInterruptedCloudJobsOnBoot();
        } catch (err) {
          console.error('Deferred cloud job recovery error:', err);
        }
      });
    });
  } else {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const viteInitPromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: { server: httpServer },
          hmr: hmrDisabled ? false : true,
          ws: hmrDisabled ? false : { server: httpServer },
        },
        appType: 'spa',
      }),
    );

    if (hmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const vite = await viteInitPromise;
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) {
            next();
            return;
          }
          const safeClient = transformed.code
            .replace(
              /transport\.connect\(createHMRHandler\([^)]*\)\);?/g,
              '/* HMR WebSocket disabled */',
            )
            .replace(
              /else throw new SendBeforeConnectError\("send was called before connect"\);/g,
              'else return;',
            );
          res.type('application/javascript').send(safeClient);
        } catch {
          next();
        }
      });
    }

    app.use((req, res, next) => {
      if (req.method === 'GET' && (req.path === '/' || req.path.endsWith('.html'))) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
      next();
    });

    app.use(
      '/assets',
      express.static(path.resolve(ROOT_DIR, 'public', 'assets'), {
        maxAge: '1d',
        immutable: false,
      }),
    );

    app.use(async (req, res, next) => {
      try {
        const vite = await viteInitPromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });

    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`topazedent.hup server listening on http://0.0.0.0:${PORT}`);
      setImmediate(() => {
        try {
          recoverInterruptedCloudJobsOnBoot();
        } catch (err) {
          console.error('Deferred cloud job recovery error:', err);
        }
      });
    });
  }
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
