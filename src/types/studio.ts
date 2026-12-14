export type JobStatus = 'pending' | 'processing' | 'completed';

export type IntakeMode = 'auto' | 'open' | 'closed';

export type TrackingStage = 'waiting_timer' | 'awaiting_specialist' | 'ready';

export type SupportedLanguage = 'en' | 'ar' | 'es' | 'fr' | 'de' | 'tr';

export type AppSectionId =
  | 'home'
  | 'before-after'
  | 'submit-video'
  | 'reserve-video'
  | 'track-order'
  | 'community'
  | 'owner-chat'
  | 'download-app';

export type NeonColorId = 'amber' | 'cyan' | 'violet' | 'emerald' | 'rose' | 'blue';
export type FontStyleId = 'outfit' | 'grotesk' | 'syne' | 'orbitron' | 'cairo';
export type DecorPatternId = 'clean' | 'grid' | 'aurora' | 'scanlines';
export type GlowLevel = 'matte' | 'subtle' | 'vivid';
export type CornerStyleId = 'rounded' | 'sharp' | 'cinema';

export interface StudioThemeConfig {
  neon: NeonColorId;
  font: FontStyleId;
  decor: DecorPatternId;
  glow: GlowLevel;
  corners: CornerStyleId;
}

export interface VideoFileMeta {
  fileName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  qualityLabel: string;
  uploadedAt: number;
}

export interface SenderProfileSummary {
  id: string;
  username: string;
  displayName: string;
  country: string;
  avatarUrl: string | null;
  isVip: boolean;
}

export interface EnhancementJob {
  id: string;
  personCode: string;
  userId?: string;
  senderUsername?: string;
  senderName: string;
  country: string;
  clientNotes: string;
  sharpenEnabled: boolean;
  sharpenPercent: number;
  status: JobStatus;
  submittedAt: number;
  unlockAt: number;
  completedAt?: number;
  adminNotes?: string;
  originalFile: VideoFileMeta;
  enhancedFile?: VideoFileMeta;
  senderProfile?: SenderProfileSummary | null;
}

export interface PublicTrackingResponse {
  id: string;
  personCode: string;
  senderName: string;
  senderUsername?: string;
  country: string;
  clientNotes: string;
  sharpenEnabled: boolean;
  sharpenPercent: number;
  status: JobStatus;
  submittedAt: number;
  unlockAt: number;
  serverNow: number;
  stage: TrackingStage;
  canRevealResult: boolean;
  remainingWaitMs: number;
  mediaToken?: string;
  originalFile: {
    fileName: string;
    sizeBytes: number;
    width?: number;
    height?: number;
    durationSec?: number;
    qualityLabel: string;
  };
  enhancedFile?: {
    fileName: string;
    sizeBytes: number;
    width?: number;
    height?: number;
    durationSec?: number;
    qualityLabel: string;
    completedAt?: number;
    adminNotes?: string;
  };
}

export interface IntakeWindowStatus {
  isOpen: boolean;
  mode: IntakeMode;
  reason: 'scheduled_open' | 'scheduled_closed' | 'override_open' | 'override_closed';
  msUntilTransition: number;
  formattedTransition: string;
  windowLabel: string;
}

export interface ChatMessage {
  id: string;
  sender: 'client' | 'owner';
  text: string;
  createdAt: number;
}

export interface ChatThread {
  id: string;
  userId?: string;
  clientName: string;
  personCode?: string;
  country: string;
  createdAt: number;
  updatedAt: number;
  unreadByOwner: number;
  messages: ChatMessage[];
  senderProfile?: SenderProfileSummary | null;
}

export type BookingStatus = 'queued' | 'confirmed' | 'completed';

export interface VideoBooking {
  id: string;
  bookingCode: string;
  userId?: string;
  name: string;
  country: string;
  contactInfo: string;
  videoTitle: string;
  resolutionNote: string;
  sharpenPercent: number;
  notes: string;
  status: BookingStatus;
  adminReply?: string;
  createdAt: number;
  updatedAt: number;
  senderProfile?: SenderProfileSummary | null;
}

export interface UserProfilePublic {
  id: string;
  username: string;
  displayName: string;
  country: string;
  avatarUrl: string | null;
  isVip: boolean;
  videosSubmitted: number;
  bookingsCount: number;
  messagesCount: number;
  usageScore: number;
  createdAt: number;
}

export type StudioView =
  | 'home'
  | 'edit-studio'
  | 'ultra-10x'
  | 'topaz-studio'
  | 'ai-upscale'
  | 'reels'
  | 'cloud-queue'
  | 'submit'
  | 'results'
  | 'reserve'
  | 'community'
  | 'chat'
  | 'public-chat'
  | 'app';

export type AiUpscaleTarget =
  | 'native_master'
  | '2k_qhd'
  | '4k_uhd'
  | '8k_uhd'
  | '60fps_smooth';

export interface AiUpscaleAnalysis {
  sceneSummary: string;
  detectedIssues: string[];
  recommendedDenoise: number;
  recommendedSharpen: number;
  recommendedTarget: AiUpscaleTarget;
  preserveNaturalColorsNote: string;
  aiTechnicalPlan: string;
}

export type TopazModelId =
  | 'prob-4'
  | 'ahq-12'
  | 'amq-13'
  | 'alq-13'
  | 'iris-3'
  | 'nyx-3'
  | 'ghq-5'
  | 'rhea-1';

export type TopazInterpolationModel = 'none' | 'apo-8' | 'chr-2' | 'chf-3';

export type TopazResolutionPreset =
  | 'original'
  | '1080p'
  | '2k_qhd'
  | '4k_uhd'
  | '8k_uhd'
  | '2x';

export type TopazCodec = 'h264' | 'h265';

export type HdrMode = 'off' | 'auto' | 'manual';

export interface HdrControlConfig {
  hdrEnabled: boolean; // Independent HDR section (STRICTLY OFF by default)
  hdrMode: HdrMode; // 'off' | 'auto' | 'manual' (STRICTLY 'off' by default)
  hdrStrength: number; // 0..100 (0 default -> untouched when OFF)
}

export interface ManualColorControlConfig {
  colorAdjustmentEnabled: boolean; // Strict Manual-Only Color Control (OFF by default -> 0% auto color change)
  colorSaturation: number; // 0..200 (100 = 1.00 untouched original)
  colorContrast: number; // 50..150 (100 = 1.00 untouched original)
  colorBrightness: number; // -30..30 (0 = 0.00 untouched original)
  colorGamma: number; // 70..130 (100 = 1.00 untouched original)
}

export interface TopazSettingsConfig extends ManualColorControlConfig, HdrControlConfig {
  presetName: string;
  model: TopazModelId;
  resolutionPreset: TopazResolutionPreset;
  revertCompression: number; // 0..100 (Fix Compression / Deblock)
  recoverDetail: number; // 0..100 (Improve Detail / Structure)
  sharpen: number; // 0..100 (Contrast Adaptive Sharpen)
  reduceNoise: number; // 0..100 (Temporal + Spatial Denoise)
  dehalo: number; // 0..100 (Ringing & Halo Suppression)
  antiAliasDeblur: number; // 0..100 (Focus / Edge Deconvolution)
  recoverOriginalDetail: number; // 0..100 (Blend original texture back)
  targetFps: 0 | 30 | 60; // 0 = keep original fps
  interpolationModel: TopazInterpolationModel;
  stabilizeEnabled: boolean;
  stabilizeStrength: number; // 0..100
  grainEnabled: boolean;
  grainAmount: number; // 0..10 (pure luma noise c0s, 0 color shift)
  grainSize: number; // 1..5
  codec: TopazCodec;
  crf: number; // 12..24
  faceRecoveryEnabled: boolean; // Neural RetinaFace + GPEN face detail redrawing
  faceRecoveryStrength: number; // 0..100
  faceRecoveryMultiplier: number; // 1..5 stepped strength multiplier for grass, details & faces
  faceMicroDotsStrength: number; // 0..1000 (1x..10x tiny face+hair micro-dots)
  distantSubjectsEnabled: boolean; // Small/distant faces, text, eyelashes & figure micro-detail
  distantSubjectsStrength: number; // 0..100
}

export interface TopazImportedFileInfo {
  fileName: string;
  sourceFormat:
    | 'topaz_json_preset'
    | 'topaz_cli_command'
    | 'topaz_kv_ini'
    | 'topaz_flat_json';
  importedName: string;
  detectedModelRaw?: string;
  appliedFields: string[];
  notes: string[];
}

export interface TopazRenderReport {
  modelLabel: string;
  appliedFilterChain: string;
  usedTwoPassStabilization: boolean;
  usedOriginalDetailBlend: boolean;
  usedNeuralFaceRecovery: boolean;
  usedNeuralSceneRecovery?: boolean;
  faceRecoveryMultiplier?: number;
  usedDistantSubjectsDetail?: boolean;
  distantSubjectsStrength?: number;
  usedManualColorControl?: boolean;
  usedHdrMode?: HdrMode;
  hdrStrength?: number;
  sceneModelLabel?: string;
  facesRestoredCount: number;
  interpolationApplied: string;
  importedPresetName?: string;
}

export interface VideoSignalTelemetry {
  width: number;
  height: number;
  durationSec: number;
  avgLuma: number; // 0..255
  darkShadowPct: number; // 0..100
  clippedHighlightPct: number; // 0..100
  dynamicRange: number; // 0..255
  blurScore: number; // 0..1 (higher = softer/blurrier)
  noiseScore: number; // 0..1 (higher = grainier/noisier)
  blockinessScore: number; // 0..1 (higher = stronger compression blocks)
  motionIntensity: number; // 0..1 (higher = faster inter-frame movement)
  flatColorRatio: number; // 0..1 (higher = flat cel/anime fills)
  hasSmallTextOrUi?: boolean;
  hasFaces?: boolean;
  skinToneRatio?: number;
  textEdgeRatio?: number;
  estimatedBitrateKbps?: number;
  fileSizeBytes?: number;
}

export interface SmartHdrBlendPlan {
  shadowLift: number; // 0..1
  highlightProtect: number; // 0..1
  midtoneBlend: number; // 0..1
  ffmpegFilter: string;
  summary: string;
}

export type TopazReviewSceneType =
  | 'anime'
  | 'portrait'
  | 'text_ui'
  | 'night_noisy'
  | 'low_res_compressed'
  | 'fast_action'
  | 'cinema_live';

export interface TopazAiReviewResult {
  engineSource: 'vision_ai' | 'signal_physics';
  sceneType: TopazReviewSceneType;
  confidencePct: number;
  sceneSummary: string;
  reasoningSummary: string;
  detectedIssues: string[];
  antiDistortionNotes: string[];
  distortionGuardsApplied: string[];
  recommendedSettings: TopazSettingsConfig;
  telemetry: VideoSignalTelemetry;
}

export type EditEasingType = 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out';

export type EditTransitionType = 'none' | 'crossfade' | 'flash' | 'zoom_blur' | 'wipe_left';

export type EditSpeedRampPreset = 'none' | 'hero_slow' | 'pulse_ramp' | 'bullet_ramp';

export type EditAspectPreset = 'original' | '9:16' | '16:9' | '1:1';

export type EditBlendMode = 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighten';

export type EditStyleLook = 'none' | 'cinema' | 'anime';

export interface EditAudioConfig {
  masterVolumePct: number; // 0..200 (100 normal)
  masterMuted: boolean;
  fadeInSec: number; // 0..3
  fadeOutSec: number; // 0..3
}

export interface EditTopazDetailConfig {
  enabled: boolean;
  detailPct: number; // 0..100 (balanced structural detail)
  sharpenPct: number; // 0..100 (balanced edge crispness)
  faceClarityPct: number; // 0..100 (subtle organic clarity, never waxy)
}

export interface EditPipOverlay {
  id: string;
  label: string;
  mediaKind: 'image' | 'video';
  mediaSrc: string;
  mediaSessionId?: string;
  startSec: number;
  endSec: number;
  xPct: number; // 10..90
  yPct: number; // 10..90
  scalePct: number; // 15..120 (% of canvas width)
  opacityPct: number; // 5..100
  blendMode: EditBlendMode;
  muted: boolean;
  volumePct?: number; // 0..150 (default 80 when unmuted)
}

export interface EditStickerOverlay {
  id: string;
  emojiOrBadge: string;
  label?: string;
  startSec: number;
  endSec: number;
  xPct: number; // 10..90
  yPct: number; // 10..90
  sizePx: number; // 24..140
  rotationDeg: number; // -180..180
  opacityPct: number; // 10..100
}

export interface SavedTransitionPreset {
  id: string;
  ownerKey: string;
  name: string;
  transitionType: EditTransitionType;
  durationSec: number;
  flashBoost?: number; // 0..100
  zoomBoost?: number; // 0..100
  sourceFileName?: string;
  createdAt: number;
}

export interface EditAeTemplatePreset {
  id: string;
  nameAr: string;
  nameEn: string;
  category: 'motion' | 'fx' | 'cc' | 'intro';
  descriptionAr: string;
  descriptionEn: string;
  badge: string;
}

export interface EditKeyframe {
  id: string;
  timeSec: number;
  scalePct: number; // 50..300 (100 = 1.0x)
  panXPct: number; // -45..45
  panYPct: number; // -45..45
  rotationDeg: number; // -180..180
  opacityPct: number; // 0..100
  easing: EditEasingType;
  ccBrightnessOffset?: number; // -50..50 keyframeable delta
  ccContrastOffset?: number; // -40..40 keyframeable delta
  ccSaturationOffset?: number; // -50..50 keyframeable delta
}

export interface EditClipSegment {
  id: string;
  label: string;
  sourceKind: 'primary' | 'sample';
  trimStartSec: number;
  trimEndSec: number;
  speed: number; // 0.25..4
  speedRamp: EditSpeedRampPreset;
  reversed: boolean;
  transitionIn: EditTransitionType;
  transitionDurationSec: number; // 0.2..1.5
  muted: boolean;
}

export interface EditFxConfig {
  shakeStrength: number; // 0..100
  zoomPulseStrength: number; // 0..100
  flashStrength: number; // 0..100
  motionBlurAmount: number; // 0..100
  glowIntensity: number; // 0..100
  vignetteAmount: number; // 0..100
  styleLook?: EditStyleLook;
}

export interface EditColorCorrectionConfig {
  ccEnabled: boolean;
  brightness: number; // -100..100 (0 neutral)
  exposure: number; // -100..100 (0 neutral)
  contrast: number; // 50..150 (100 neutral)
  saturation: number; // 0..200 (100 neutral)
  highlights: number; // -100..100 (0 neutral)
  shadows: number; // -100..100 (0 neutral)
  temperature: number; // -50..50 (0 neutral)
  sharpen: number; // 0..100 (0 neutral)
  subtleGlow: number; // 0..100 (0 neutral)
  coldCc?: number; // 0..100 (0 neutral; cool cyan/blue without skin cast or fade)
  lightStreaks?: number; // 0..100 (0 neutral; light-reactive sequential horizontal streaks)
}

export interface EditTextOverlay {
  id: string;
  text: string;
  startSec: number;
  endSec: number;
  xPct: number; // 10..90
  yPct: number; // 10..90
  fontSizePx: number; // 18..96
  colorHex: string;
  mogrtControlId?: string;
}

export interface MogrtEditableControl {
  id: string;
  label: string;
  type: 'text' | 'slider' | 'color' | 'checkbox' | 'dropdown';
  value: string | number | boolean;
  min?: number;
  max?: number;
  options?: string[];
}

export interface AeLayerSummary {
  name: string;
  layerType: 'video' | 'adjustment' | 'text' | 'null_camera' | 'shape';
  inSec: number;
  outSec: number;
  reversed: boolean;
  speedFactor: number;
  keyframesCount: number;
  effects: string[];
}

export interface AeExtractedEntry {
  tagOrKey: string;
  lineNumber?: number;
  literalValue: string;
  mappedTarget: string;
}

export interface AeDeepAnalysisReport {
  fileName: string;
  detectedFormat: 'aepx' | 'xml' | 'mogrt' | 'aep_binary' | 'ffx_binary' | 'json' | 'txt';
  parseStatus: 'parsed_full' | 'parsed_mogrt' | 'binary_locked' | 'empty_or_unsupported';
  readMethod: 'FileReader.readAsText' | 'FileReader.readAsArrayBuffer';
  fileByteLength: number;
  rawSnippet: string;
  fullExtractedText?: string;
  first16BytesHex?: string;
  compName: string;
  compWidth: number;
  compHeight: number;
  sourceFps: number;
  targetCfrFps: 24 | 30 | 60;
  durationSec: number;
  layersFoundCount: number;
  keyframesFoundCount: number;
  effectsFoundCount: number;
  extractedLayers: AeLayerSummary[];
  extractedEntries: AeExtractedEntry[];
  translatedProperties: string[];
  mogrtControls: MogrtEditableControl[];
  binaryDetectedTags: string[];
  guidanceNote?: string;
}

export interface AiFileInspectionFoundItem {
  field:
    | 'brightness'
    | 'exposure'
    | 'contrast'
    | 'saturation'
    | 'highlights'
    | 'shadows'
    | 'temperature'
    | 'sharpen'
    | 'subtleGlow'
    | 'speed'
    | 'reversed'
    | 'transitionIn'
    | 'transitionDurationSec'
    | 'glowIntensity'
    | 'motionBlurAmount'
    | 'shakeStrength'
    | 'vignetteAmount';
  labelAr: string;
  labelEn: string;
  extractedValue: string;
  numericOrBoolValue: number | boolean | string;
  evidenceQuote: string;
  appliedToCanvas: boolean;
}

export interface AiFileInspectionMissingItem {
  field: string;
  labelAr: string;
  labelEn: string;
  defaultKept: string;
}

export interface AiFileInspectionReport {
  status: 'completed' | 'blocked_binary' | 'empty_or_unreadable' | 'error';
  fileName: string;
  sourceByteLength: number;
  modelUsed?: string;
  message: string;
  foundInText: AiFileInspectionFoundItem[];
  appliedToCanvas: string[];
  notFoundInText: AiFileInspectionMissingItem[];
  analyzedAt: number;
}

export interface EditStudioProject {
  id?: string;
  updatedAt?: number;
  projectName: string;
  targetCfrFps: 24 | 30 | 60;
  aspectPreset: EditAspectPreset;
  draftPreview?: boolean;
  audio?: EditAudioConfig;
  topazDetail?: EditTopazDetailConfig;
  clips: EditClipSegment[];
  keyframes: EditKeyframe[];
  fx: EditFxConfig;
  cc: EditColorCorrectionConfig;
  overlays: EditTextOverlay[];
  pipOverlays: EditPipOverlay[];
  stickers: EditStickerOverlay[];
  appliedTemplateId?: string;
  importedAeReport?: AeDeepAnalysisReport | null;
  aiInspectionReport?: AiFileInspectionReport | null;
}

export interface EditProjectLibraryItem {
  id: string;
  ownerKey: string;
  updatedAt: number;
  project: EditStudioProject;
}

export interface EditStudioBackupBundle {
  version: 1;
  exportedAt: number;
  ownerKey?: string;
  project: EditStudioProject;
  savedTransitions: SavedTransitionPreset[];
}

export type AiJobType = 'upscale' | 'topaz_studio' | 'ultra_10x' | 'edit_studio';

export type AiJobStatus =
  | 'queued'
  | 'analyzing_ai'
  | 'rendering_ffmpeg'
  | 'completed'
  | 'failed';

export interface AiMediaMeta {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  fps?: number;
  durationSec?: number;
  bitRate?: number;
  colorSpace?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
  colorRange?: string;
  qualityLabel: string;
}

export interface AiStudioJobPublic {
  id: string;
  type: AiJobType;
  status: AiJobStatus;
  progressPct: number;
  stageLabel: string;
  estimatedRemainingSec?: number;
  startedAtMs?: number;
  createdAt: number;
  updatedAt?: number;
  completedAt?: number;
  error?: string;
  upscaleTarget?: AiUpscaleTarget;
  addNoisePercent?: number;
  reduceNoisePercent?: number;
  faceRecoveryMultiplier?: number;
  faceMicroDotsStrength?: number;
  distantSubjectsEnabled?: boolean;
  distantSubjectsStrength?: number;
  hdrEnabled?: boolean;
  hdrMode?: HdrMode;
  hdrStrength?: number;
  oneClickUltraMax?: boolean;
  ultra10xMaster?: boolean;
  hdrBlendSummary?: string;
  colorAdjustmentEnabled?: boolean;
  colorSaturation?: number;
  colorContrast?: number;
  colorBrightness?: number;
  colorGamma?: number;
  queuePosition?: number;
  inputVideo: AiMediaMeta;
  inputAudio?: AiMediaMeta;
  outputVideo?: AiMediaMeta;
  upscaleAnalysis?: AiUpscaleAnalysis;
  topazSettings?: TopazSettingsConfig;
  topazReport?: TopazRenderReport;
  editProject?: EditStudioProject;
  editSummary?: string;
  jobToken?: string;
}

export interface ReelPresetSnapshot {
  sourceType: AiJobType;
  qualitySummary: string;
  modelLabel?: string;
  resolutionLabel?: string;
  topazSettings?: TopazSettingsConfig;
  editProject?: EditStudioProject;
  upscaleTarget?: AiUpscaleTarget;
  sharpenPercent?: number;
  reduceNoisePercent?: number;
  addNoisePercent?: number;
  faceRecoveryMultiplier?: number;
  faceMicroDotsStrength?: number;
  distantSubjectsEnabled?: boolean;
  distantSubjectsStrength?: number;
  hdrEnabled?: boolean;
  hdrMode?: HdrMode;
  hdrStrength?: number;
  colorAdjustmentEnabled?: boolean;
  colorSaturation?: number;
  colorContrast?: number;
  colorBrightness?: number;
  colorGamma?: number;
}

export interface ReelItem {
  id: string;
  sourceJobId: string;
  title: string;
  authorName: string;
  createdAt: number;
  width?: number;
  height?: number;
  fps?: number;
  durationSec?: number;
  sizeBytes: number;
  qualityLabel: string;
  likesCount: number;
  likedByViewer?: boolean;
  settingsSnapshot: ReelPresetSnapshot;
}

export interface UserFeedbackItem {
  id: string;
  rating: number;
  category: string;
  authorName: string;
  comment: string;
  createdAt: number;
}

export interface PublicChatMessage {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  country: string;
  avatarUrl: string | null;
  isVip: boolean;
  text: string;
  replyTo?: {
    id: string;
    displayName: string;
    text: string;
  };
  createdAt: number;
}
