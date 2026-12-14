import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Columns2,
  Copy,
  Diamond,
  Download,
  FileCode2,
  Film,
  Flame,
  FolderOpen,
  Gauge,
  LayoutTemplate,
  Layers,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Redo2,
  Scissors,
  Sliders,
  Smile,
  Sparkles,
  Trash2,
  Type as TypeIcon,
  Undo2,
  Upload,
  UploadCloud,
  Volume2,
  VolumeX,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type {
  AiFileInspectionReport,
  AiStudioJobPublic,
  EditAspectPreset,
  EditBlendMode,
  EditEasingType,
  EditProjectLibraryItem,
  EditSpeedRampPreset,
  EditStudioProject,
  EditStyleLook,
  EditTransitionType,
  SavedTransitionPreset,
  UserProfilePublic,
} from '../types/studio';
import type { TranslationBundle } from '../utils/i18n';
import {
  NO_SUPPORTED_VALUES_MESSAGE_AR,
  buildSampleAepxPresetContent,
  parseAfterEffectsProjectFile,
  parseAfterEffectsTextContent,
  readAeFileViaFileReader,
} from '../utils/afterEffectsParser';
import {
  AI_INSPECT_FIELD_SPECS,
  BINARY_AE_STOP_AI_MESSAGE_AR,
  EMPTY_UNREADABLE_FILE_MESSAGE_AR,
  applyAiInspectionToProject,
  assessFileTextReadability,
  buildVerifiedAiInspectionReport,
} from '../utils/aiFileInspector';
import { renderVideoViaBrowserCanvas } from '../utils/clientVideoExport';
import {
  AE_STYLE_TEMPLATES,
  CC_PRESETS,
  type CanvasFrameRenderState,
  DEFAULT_EDIT_AUDIO,
  DEFAULT_EDIT_PROJECT,
  DEFAULT_EDIT_TOPAZ_DETAIL,
  addPipOverlay,
  addStickerOverlay,
  applyAeTemplateToProject,
  applyCcPresetOnly,
  applyEditPostCcStagesToCtx,
  applyMogrtControlToProject,
  applySavedTransitionToClip,
  buildEditStudioFilterPlan,
  computeCanvasFrameState,
  computeProjectTotalDurationSec,
  deleteClipSegment,
  deleteKeyframeById,
  duplicateClipSegment,
  exportEditBackupJson,
  mergeAdjacentClipSegment,
  parseEditBackupJson,
  removePipOverlay,
  removeStickerOverlay,
  reorderClipSegment,
  sanitizeEditStudioProject,
  setClipSpeed,
  setClipSpeedRamp,
  setClipTransition,
  splitClipAtPlayhead,
  toggleClipReverse,
  updatePipOverlay,
  updateStickerOverlay,
  upsertKeyframeAtTime,
} from '../utils/editStudioEngine';
import {
  deleteIsolatedTransition,
  deleteProjectFromIsolatedLibrary,
  duplicateProjectInIsolatedLibrary,
  loadIsolatedEditDraft,
  loadIsolatedEditProjectLibrary,
  loadIsolatedSavedTransitions,
  replaceIsolatedSavedTransitions,
  resolveEditOwnerKey,
  saveIsolatedEditDraft,
  saveIsolatedTransition,
  saveProjectToIsolatedLibrary,
} from '../utils/editStudioStorage';
import {
  formatBytes,
  isAllowedVideoFile,
  isBackendUnavailableResponse,
  isLocalRenderFallbackError,
  isRateLimitResponse,
  parseRetryAfterMs,
  sanitizeFriendlyNetworkError,
} from '../utils/studioRules';
import {
  probeVideoMetadata,
  uploadFileInChunks,
  type VideoProbeResult,
} from '../utils/videoUpload';
import {
  downloadFileViaBlob,
  formatRemainingDuration,
  getDirectDownloadHref,
  sanitizeDownloadFileName,
} from '../utils/fileDownload';
import { isActiveCloudJobStatus, rememberAiJobInStorage } from '../utils/cloudJobsStorage';
import { getOrCreateAnonymousViewerId } from '../utils/reelsHelper';
import { copyTextReliable } from '../utils/shareApp';
import { parseJsonSafely } from '../utils/safeJson';
import { AiUpscalePreviewSlider } from './AiUpscalePreviewSlider';
import { EditStudioTimeline } from './EditStudioTimeline';

const SAMPLE_EDIT_CLIP_URL = './assets/aistudio/VID_20261128_150320_a4a0b44e.mp4';

const QUICK_STICKER_CHOICES: Array<{ emoji: string; label: string }> = [
  { emoji: '🔥', label: 'Fire' },
  { emoji: '⚡', label: 'Bolt' },
  { emoji: '🎬', label: 'Action' },
  { emoji: '⭐', label: 'Star' },
  { emoji: '👑', label: 'VIP' },
  { emoji: '💎', label: 'Pro' },
  { emoji: '❤️', label: 'Heart' },
  { emoji: '🚀', label: 'Boost' },
  { emoji: '✨', label: 'Spark' },
  { emoji: '🎯', label: 'Focus' },
];

type EditToolTab =
  | 'import'
  | 'templates'
  | 'pip'
  | 'motion'
  | 'speed'
  | 'audio'
  | 'fx'
  | 'cc'
  | 'topaz'
  | 'text'
  | 'export';

export interface EditStudioHandoffPayload {
  jobId: string;
  jobToken: string;
  fileName: string;
  previewUrl: string;
}

interface EditStudioSectionProps {
  t: TranslationBundle;
  userToken: string;
  currentUser: UserProfilePublic | null;
  visitorId?: string;
  onOpenCloudQueue?: () => void;
  onOpenReels?: () => void;
  onHandoffToTopaz?: (payload: EditStudioHandoffPayload) => void;
  onHandoffToUltra10x?: (payload: EditStudioHandoffPayload) => void;
}

function buildDemoPipOverlayDataUrl(): string {
  try {
    const c = document.createElement('canvas');
    c.width = 240;
    c.height = 110;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, 0, 240, 110);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 5;
      ctx.strokeRect(4, 4, 232, 102);
      ctx.fillStyle = '#f59e0b';
      ctx.font = 'bold 26px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('PRO OVERLAY', 120, 44);
      ctx.fillStyle = '#e4e4e7';
      ctx.font = '600 16px sans-serif';
      ctx.fillText('CAPCUT × AE', 120, 78);
      return c.toDataURL('image/png');
    }
  } catch {
    // Fallback transparent 1x1 PNG
  }
  return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
}

export function EditStudioSection({
  t,
  userToken,
  currentUser,
  visitorId,
  onOpenCloudQueue,
  onOpenReels,
  onHandoffToTopaz,
  onHandoffToUltra10x,
}: EditStudioSectionProps) {
  const isAr = t.navHome === 'الرئيسية';
  const ownerKey = useMemo(
    () => resolveEditOwnerKey(currentUser?.id, visitorId),
    [currentUser?.id, visitorId],
  );
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const aeInputRef = useRef<HTMLInputElement | null>(null);
  const ccInputRef = useRef<HTMLInputElement | null>(null);
  const pipInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const trailCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const glowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const topazStageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipFileMapRef = useRef<Map<string, File>>(new Map());
  const pipMediaCacheRef = useRef<Map<string, HTMLImageElement | HTMLVideoElement>>(new Map());
  const hydratedOwnerRef = useRef<string>('');
  const draftSaveTimerRef = useRef<number | null>(null);
  const playbackFrameCounterRef = useRef<number>(0);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState('');
  const [useSampleClip, setUseSampleClip] = useState(true);
  const [probe, setProbe] = useState<VideoProbeResult | null>(null);
  const [videoNaturalSize, setVideoNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [videoRenderTick, setVideoRenderTick] = useState(0);

  const [project, setProject] = useState<EditStudioProject>(() => ({
    ...DEFAULT_EDIT_PROJECT,
  }));
  const [undoStack, setUndoStack] = useState<EditStudioProject[]>([]);
  const [redoStack, setRedoStack] = useState<EditStudioProject[]>([]);

  const [projectsLibrary, setProjectsLibrary] = useState<EditProjectLibraryItem[]>(() =>
    loadIsolatedEditProjectLibrary(ownerKey),
  );
  const [showProjectsDrawer, setShowProjectsDrawer] = useState(false);
  const [backupMsg, setBackupMsg] = useState('');

  const [compareSplitEnabled, setCompareSplitEnabled] = useState(false);
  const [compareSplitPct, setCompareSplitPct] = useState(50);

  const [selectedClipId, setSelectedClipId] = useState<string>(
    DEFAULT_EDIT_PROJECT.clips[0].id,
  );
  const [selectedPipId, setSelectedPipId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<EditToolTab>('cc');
  const [playheadSec, setPlayheadSec] = useState(0);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [pipMediaTick, setPipMediaTick] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isParsingAe, setIsParsingAe] = useState(false);
  const [aeError, setAeError] = useState('');
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [ccImportMsg, setCcImportMsg] = useState('');
  const [isInspectingAi, setIsInspectingAi] = useState(false);
  const [aiInspectError, setAiInspectError] = useState('');
  const [lastReadableTextFile, setLastReadableTextFile] = useState<{
    fileName: string;
    rawText: string;
    byteLength: number;
    preserveStructural: boolean;
  } | null>(null);

  const [savedTransitions, setSavedTransitions] = useState<SavedTransitionPreset[]>(() =>
    loadIsolatedSavedTransitions(ownerKey),
  );
  const [transitionNameInput, setTransitionNameInput] = useState('');
  const [transitionSaveMsg, setTransitionSaveMsg] = useState('');

  // Draft keyframe controls synced with playhead (Transform + Keyframe CC offsets)
  const [kfScale, setKfScale] = useState(100);
  const [kfPanX, setKfPanX] = useState(0);
  const [kfPanY, setKfPanY] = useState(0);
  const [kfRot, setKfRot] = useState(0);
  const [kfOpacity, setKfOpacity] = useState(100);
  const [kfCcBri, setKfCcBri] = useState(0);
  const [kfCcCon, setKfCcCon] = useState(0);
  const [kfCcSat, setKfCcSat] = useState(0);
  const [kfEasing, setKfEasing] = useState<EditEasingType>('ease_in_out');

  // Export / Cloud Job state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [activeJob, setActiveJob] = useState<AiStudioJobPublic | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadPct, setDownloadPct] = useState(0);
  const [readyDownloadUrl, setReadyDownloadUrl] = useState('');
  const [localExportBlobUrl, setLocalExportBlobUrl] = useState('');
  const [localExportExt, setLocalExportExt] = useState<'mp4' | 'webm'>('mp4');
  const [isPublishingReel, setIsPublishingReel] = useState(false);
  const [publishedReelId, setPublishedReelId] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const getOwnerHeaders = useCallback(
    (includeJsonContentType = false): Record<string, string> => ({
      ...(includeJsonContentType ? { 'Content-Type': 'application/json' } : {}),
      ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
      ...(userToken ? { Authorization: `Bearer ${userToken}` } : {}),
    }),
    [visitorId, userToken],
  );

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  // Strict per-owner hydration & isolation: immediately clear previous owner's draft/transitions/uploads
  useEffect(() => {
    let active = true;
    hydratedOwnerRef.current = '';
    setUndoStack([]);
    setRedoStack([]);
    setAiInspectError('');
    setAeError('');
    setLastReadableTextFile(null);
    setActiveJob(null);
    setSelectedPipId(null);
    setPublishedReelId(null);
    setErrorMsg('');
    setTransitionSaveMsg('');
    setBackupMsg('');
    setShowProjectsDrawer(false);
    pipFileMapRef.current.clear();
    pipMediaCacheRef.current.clear();

    const localTransitions = loadIsolatedSavedTransitions(ownerKey);
    const localDraft = loadIsolatedEditDraft(ownerKey);
    const localLib = loadIsolatedEditProjectLibrary(ownerKey);
    setSavedTransitions(localTransitions);
    setProjectsLibrary(localLib);
    if (localDraft) {
      setProject(localDraft);
      setSelectedClipId(localDraft.clips[0]?.id || 'clip-1');
    } else {
      setProject({ ...DEFAULT_EDIT_PROJECT });
      setSelectedClipId(DEFAULT_EDIT_PROJECT.clips[0].id);
    }
    setPlayheadSec(0);
    hydratedOwnerRef.current = ownerKey;

    const headers = getOwnerHeaders(false);
    void Promise.all([
      fetch('/api/edit-studio/transitions', { headers, cache: 'no-store' })
        .then((r) => (r.ok ? parseJsonSafely<{ ownerKey?: string; transitions?: SavedTransitionPreset[] }>(r) : null))
        .catch(() => null),
      fetch('/api/edit-studio/draft', { headers, cache: 'no-store' })
        .then((r) => (r.ok ? parseJsonSafely<{ ownerKey?: string; project?: EditStudioProject | null }>(r) : null))
        .catch(() => null),
    ]).then(([trData, drData]) => {
      if (!active) return;
      if (trData && trData.ownerKey === ownerKey && Array.isArray(trData.transitions)) {
        const mergedMap = new Map<string, SavedTransitionPreset>();
        for (const item of trData.transitions) mergedMap.set(item.id, item);
        for (const item of localTransitions) {
          if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
        }
        const merged = Array.from(mergedMap.values());
        setSavedTransitions(replaceIsolatedSavedTransitions(ownerKey, merged));
      }
      if (!localDraft && drData && drData.ownerKey === ownerKey && drData.project) {
        const cleanDraft = sanitizeEditStudioProject(drData.project);
        setProject(cleanDraft);
        setSelectedClipId(cleanDraft.clips[0]?.id || 'clip-1');
      }
    });

    return () => {
      active = false;
    };
  }, [ownerKey, getOwnerHeaders]);

  // Auto-save isolated project draft per ownerKey (never cross-contaminates)
  useEffect(() => {
    if (hydratedOwnerRef.current !== ownerKey) return;
    if (draftSaveTimerRef.current) {
      window.clearTimeout(draftSaveTimerRef.current);
    }
    const targetOwner = ownerKey;
    draftSaveTimerRef.current = window.setTimeout(() => {
      if (hydratedOwnerRef.current !== targetOwner) return;
      saveIsolatedEditDraft(targetOwner, project);
      void fetch('/api/edit-studio/draft', {
        method: 'PUT',
        headers: getOwnerHeaders(true),
        body: JSON.stringify({ project }),
      }).catch(() => {});
    }, 550);

    return () => {
      if (draftSaveTimerRef.current) {
        window.clearTimeout(draftSaveTimerRef.current);
      }
    };
  }, [project, ownerKey, getOwnerHeaders]);

  const totalDurationSec = useMemo(
    () => computeProjectTotalDurationSec(project),
    [project],
  );

  const selectedClip = useMemo(
    () =>
      project.clips.find((c) => c.id === selectedClipId) ||
      project.clips[0],
    [project.clips, selectedClipId],
  );

  const filterPlan = useMemo(
    () =>
      buildEditStudioFilterPlan(project, {
        width: probe?.width || videoNaturalSize?.w || 1080,
        height: probe?.height || videoNaturalSize?.h || 1920,
      }),
    [project, probe, videoNaturalSize],
  );

  const frameIndex = Math.round(playheadSec * project.targetCfrFps);

  const frameState = useMemo<CanvasFrameRenderState>(
    () => computeCanvasFrameState(project, playheadSec, frameIndex),
    [project, playheadSec, frameIndex],
  );

  const canvasDims = useMemo(() => {
    const maxEdge = project.draftPreview ? 288 : 480;
    if (project.aspectPreset === '9:16') {
      const h = maxEdge;
      const w = Math.max(144, Math.round(((h * 9) / 16) / 2) * 2);
      return { w, h };
    }
    if (project.aspectPreset === '16:9') {
      const w = maxEdge;
      const h = Math.max(144, Math.round(((w * 9) / 16) / 2) * 2);
      return { w, h };
    }
    if (project.aspectPreset === '1:1') {
      const side = project.draftPreview ? 260 : 400;
      return { w: side, h: side };
    }
    const srcW = videoNaturalSize?.w || probe?.width || 270;
    const srcH = videoNaturalSize?.h || probe?.height || 480;
    const scale = maxEdge / Math.max(srcW, srcH, 1);
    const w = Math.max(160, Math.round((srcW * scale) / 2) * 2);
    const h = Math.max(160, Math.round((srcH * scale) / 2) * 2);
    return { w, h };
  }, [project.aspectPreset, project.draftPreview, videoNaturalSize, probe]);

  // Sync draft keyframe sliders ONLY when paused on Motion tab (zero idle work during playback)
  useEffect(() => {
    if (isPlaying || activeTool !== 'motion') return;
    setKfScale(Math.round(frameState.keyframeScale * 100));
    setKfPanX(Math.round(frameState.keyframePanXNorm * 100));
    setKfPanY(Math.round(frameState.keyframePanYNorm * 100));
    setKfRot(Math.round((frameState.keyframeRotationRad * 180) / Math.PI));
    setKfOpacity(Math.round(frameState.keyframeOpacity * 100));
    const sorted = [...project.keyframes].sort((a, b) => a.timeSec - b.timeSec);
    let nearest = sorted[0];
    for (const k of sorted) {
      if (Math.abs(k.timeSec - playheadSec) <= Math.abs((nearest?.timeSec ?? 999) - playheadSec)) {
        nearest = k;
      }
    }
    if (nearest && Math.abs(nearest.timeSec - playheadSec) < 0.25) {
      setKfCcBri(nearest.ccBrightnessOffset ?? 0);
      setKfCcCon(nearest.ccContrastOffset ?? 0);
      setKfCcSat(nearest.ccSaturationOffset ?? 0);
    }
  }, [
    isPlaying,
    activeTool,
    playheadSec,
    project.keyframes,
    frameState.keyframeScale,
    frameState.keyframePanXNorm,
    frameState.keyframePanYNorm,
    frameState.keyframeRotationRad,
    frameState.keyframeOpacity,
  ]);

  // Stop background decoding & playback immediately when paused; drive smooth playback audio when active
  useEffect(() => {
    const vid = videoElRef.current;
    if (!isPlaying) {
      if (vid && !vid.paused) vid.pause();
      for (const media of pipMediaCacheRef.current.values()) {
        if (media instanceof HTMLVideoElement && !media.paused) {
          media.pause();
        }
      }
      return;
    }
    if (vid) {
      vid.muted = Boolean(frameState.clipReversed || frameState.audio.muted);
      vid.volume = frameState.audio.effectiveVolume01;
      try {
        vid.playbackRate = Math.max(0.25, Math.min(4, frameState.clipEffectiveSpeed));
      } catch {
        // Ignore rate clamp error
      }
      if (frameState.clipReversed) {
        if (!vid.paused) vid.pause();
      } else if (vid.paused && vid.readyState >= 2) {
        void vid.play().catch(() => {});
      }
    }
  }, [
    isPlaying,
    frameState.clipReversed,
    frameState.audio.muted,
    frameState.audio.effectiveVolume01,
    frameState.clipEffectiveSpeed,
  ]);

  const commitProjectChange = (updater: (prev: EditStudioProject) => EditStudioProject) => {
    setProject((prev) => {
      const next = sanitizeEditStudioProject(updater(prev));
      setUndoStack((u) => [...u.slice(-19), prev]);
      setRedoStack([]);
      return next;
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, project]);
    setUndoStack((u) => u.slice(0, -1));
    setProject(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, project]);
    setRedoStack((r) => r.slice(0, -1));
    setProject(next);
  };

  // Playback loop advancing playhead deterministically (completely inactive when paused)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      playbackFrameCounterRef.current += 1;
      setPlayheadSec((prev) => {
        const next = prev + dt;
        if (next >= totalDurationSec) {
          return 0;
        }
        return Number(next.toFixed(3));
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, totalDurationSec]);

  // Keep underlying <video> source frame synced strictly with frameState.sourceVideoTimeSec
  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || !Number.isFinite(vid.duration) || vid.duration <= 0) return;
    const clampedTime = Math.max(0, Math.min(vid.duration - 0.05, frameState.sourceVideoTimeSec));
    const threshold = isPlaying && !frameState.clipReversed ? 0.28 : 0.03;
    if (Math.abs(vid.currentTime - clampedTime) > threshold) {
      try {
        vid.currentTime = clampedTime;
      } catch {
        // Ignore seek error while metadata loads
      }
    }
  }, [frameState.sourceVideoTimeSec, isPlaying, frameState.clipReversed]);

  // Paint every frame onto <canvas> via deterministic computeCanvasFrameState values
  // Strict Order: 1. Topaz Detail/Face Clarity -> 2. CC filter before drawImage -> 3. Shadows/Highlights/Temp -> 4. Glow (screen) -> 5. Sharpen ON TOP -> 6. Motion Blur/PIP/Flash/Vignette/Text
  useEffect(() => {
    const canvas = canvasElRef.current;
    if (!canvas) return;
    const needReadback =
      frameState.topazDetail.isActive ||
      frameState.cc.sharpen > 0 ||
      frameState.cc.coldCc > 0;
    const ctx = canvas.getContext('2d', { willReadFrequently: needReadback });
    if (!ctx) return;

    const w = canvasDims.w;
    const h = canvasDims.h;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    const vid = videoElRef.current;
    const hasVideoFrame =
      Boolean(vid) && vid!.readyState >= 2 && vid!.videoWidth > 0 && vid!.videoHeight > 0;

    if (hasVideoFrame && vid) {
      const vw = vid.videoWidth;
      const vh = vid.videoHeight;
      const srcAspect = vw / vh;
      const dstAspect = w / h;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      if (srcAspect > dstAspect) {
        sw = Math.round(vh * dstAspect);
        sx = Math.round((vw - sw) / 2);
      } else {
        sh = Math.round(vw / dstAspect);
        sy = Math.round((vh - sh) / 2);
      }

      const skipHeavyPixelInDraftPlayback =
        Boolean(project.draftPreview) && isPlaying && playbackFrameCounterRef.current % 2 === 1;

      // Motion blur trail blend from previous painted canvas frame
      if (frameState.motionBlurAlpha > 0 && trailCanvasRef.current) {
        const trail = trailCanvasRef.current;
        if (trail.width === w && trail.height === h) {
          ctx.save();
          ctx.globalAlpha = frameState.motionBlurAlpha * 0.8;
          ctx.drawImage(trail, 0, 0, w, h);
          ctx.restore();
        }
      }

      // Stage 1: Topaz Detail & Face Clarity FIRST (only when enabled, balanced organic cap to avoid waxy skin)
      let drawSource: HTMLVideoElement | HTMLCanvasElement = vid;
      let srcRect = { sx, sy, sw, sh };

      if (frameState.topazDetail.isActive && !skipHeavyPixelInDraftPlayback) {
        if (!topazStageCanvasRef.current) {
          topazStageCanvasRef.current = document.createElement('canvas');
        }
        const tCanvas = topazStageCanvasRef.current;
        if (tCanvas.width !== w) tCanvas.width = w;
        if (tCanvas.height !== h) tCanvas.height = h;
        const tCtx = tCanvas.getContext('2d', { willReadFrequently: true });
        if (tCtx) {
          tCtx.filter = 'none';
          tCtx.drawImage(vid, sx, sy, sw, sh, 0, 0, w, h);
          try {
            const img = tCtx.getImageData(0, 0, w, h);
            const px = img.data;
            const out = new Uint8ClampedArray(px.length);
            out.set(px);
            const rowStride = w * 4;
            // Balanced organic strength capped to avoid artifacts or plastic faces
            const rawBoost =
              (frameState.topazDetail.detailPct * 0.42 +
                frameState.topazDetail.sharpenPct * 0.38 +
                frameState.topazDetail.faceClarityPct * 0.2) /
              100;
            const clarityGain = Math.min(0.68, rawBoost * 0.72);
            const skinSoftFloor = (frameState.topazDetail.faceClarityPct / 100) * 0.14;
            for (let y = 1; y < h - 1; y++) {
              const rowOffset = y * rowStride;
              for (let x = 1; x < w - 1; x++) {
                const i = rowOffset + x * 4;
                const r = px[i];
                const g = px[i + 1];
                const b = px[i + 2];
                // Subtle skin-tone awareness keeps skin natural instead of oversharpened
                const isSkinLike = r > 90 && g > 45 && b > 25 && r > g && r > b && Math.abs(r - g) > 12;
                const localGain = isSkinLike ? Math.max(0.08, clarityGain * 0.45 - skinSoftFloor) : clarityGain;
                for (let c = 0; c < 3; c++) {
                  const center = px[i + c];
                  const avg =
                    (px[i - 4 + c] + px[i + 4 + c] + px[i - rowStride + c] + px[i + rowStride + c]) *
                    0.25;
                  out[i + c] = Math.max(0, Math.min(255, center + (center - avg) * localGain));
                }
              }
            }
            img.data.set(out);
            tCtx.putImageData(img, 0, 0);
            drawSource = tCanvas;
            srcRect = { sx: 0, sy: 0, sw: w, sh: h };
          } catch {
            // Fallback gracefully
          }
        }
      }

      // Stage 2: Base frame transform + Color CC Filter BEFORE drawImage (literally 'none' when neutral)
      ctx.save();
      ctx.translate(
        w / 2 + frameState.totalTranslateXNorm * w,
        h / 2 + frameState.totalTranslateYNorm * h,
      );
      if (frameState.keyframeRotationRad !== 0) {
        ctx.rotate(frameState.keyframeRotationRad);
      }
      if (frameState.totalScale !== 1) {
        ctx.scale(frameState.totalScale, frameState.totalScale);
      }
      const mbFactor = frameState.motionBlurAlpha > 0 ? 1 - frameState.motionBlurAlpha * 0.35 : 1;
      ctx.globalAlpha = Math.max(0, Math.min(1, frameState.totalAlpha * mbFactor));
      ctx.filter = frameState.cc.canvasFilterString;
      ctx.drawImage(
        drawSource,
        srcRect.sx,
        srcRect.sy,
        srcRect.sw,
        srcRect.sh,
        -w / 2,
        -h / 2,
        w,
        h,
      );
      ctx.restore();

      // Stage 3-5: Shadows/Highlights/Temp -> Cold CC + Light-Reactive Streaks -> Glow ('screen') -> Sharpen ON TOP
      if (!glowCanvasRef.current) {
        glowCanvasRef.current = document.createElement('canvas');
      }
      applyEditPostCcStagesToCtx(ctx, w, h, frameState, {
        glowCanvas: glowCanvasRef.current,
        skipHeavyPixel: skipHeavyPixelInDraftPlayback,
      });

      // Stage 6: Persist snapshot for Motion Blur trail
      if (frameState.motionBlurAlpha > 0) {
        if (!trailCanvasRef.current) {
          trailCanvasRef.current = document.createElement('canvas');
        }
        const trail = trailCanvasRef.current;
        if (trail.width !== w) trail.width = w;
        if (trail.height !== h) trail.height = h;
        const tCtx = trail.getContext('2d');
        if (tCtx) {
          tCtx.clearRect(0, 0, w, h);
          tCtx.drawImage(canvas, 0, 0, w, h);
        }
      }

      // PIP / Overlay Compositing pass
      for (const pip of project.pipOverlays) {
        if (playheadSec < pip.startSec || playheadSec > pip.endSec || !pip.mediaSrc) continue;
        let mediaEl = pipMediaCacheRef.current.get(pip.mediaSrc);
        if (!mediaEl) {
          if (pip.mediaKind === 'image') {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => setPipMediaTick((v) => v + 1);
            img.src = pip.mediaSrc;
            mediaEl = img;
          } else {
            const vEl = document.createElement('video');
            vEl.muted = Boolean(!isPlaying || pip.muted);
            vEl.volume = Math.max(0, Math.min(1, (pip.volumePct ?? 80) / 100));
            vEl.playsInline = true;
            vEl.preload = 'auto';
            vEl.crossOrigin = 'anonymous';
            vEl.onloadeddata = () => setPipMediaTick((v) => v + 1);
            vEl.onseeked = () => setPipMediaTick((v) => v + 1);
            vEl.src = pip.mediaSrc;
            mediaEl = vEl;
          }
          pipMediaCacheRef.current.set(pip.mediaSrc, mediaEl);
        }

        let natW = 0;
        let natH = 0;
        if (mediaEl instanceof HTMLImageElement) {
          if (mediaEl.complete && mediaEl.naturalWidth > 0 && mediaEl.naturalHeight > 0) {
            natW = mediaEl.naturalWidth;
            natH = mediaEl.naturalHeight;
          }
        } else if (mediaEl instanceof HTMLVideoElement) {
          mediaEl.muted = Boolean(!isPlaying || pip.muted);
          mediaEl.volume = Math.max(0, Math.min(1, (pip.volumePct ?? 80) / 100));
          if (mediaEl.readyState >= 2 && mediaEl.videoWidth > 0 && mediaEl.videoHeight > 0) {
            natW = mediaEl.videoWidth;
            natH = mediaEl.videoHeight;
            const localT = Math.max(0, playheadSec - pip.startSec);
            const dur = Number.isFinite(mediaEl.duration) && mediaEl.duration > 0 ? mediaEl.duration : 6;
            const targetT = localT % dur;
            if (isPlaying && !pip.muted && mediaEl.paused) {
              void mediaEl.play().catch(() => {});
            } else if (!isPlaying && !mediaEl.paused) {
              mediaEl.pause();
            }
            if (Math.abs(mediaEl.currentTime - targetT) > (isPlaying ? 0.35 : 0.08)) {
              try {
                mediaEl.currentTime = targetT;
              } catch {
                // Ignore seek error while decoding
              }
            }
          }
        }

        if (natW > 0 && natH > 0) {
          const targetW = Math.max(24, (pip.scalePct / 100) * w);
          const targetH = targetW * (natH / natW);
          const cx = (pip.xPct / 100) * w;
          const cy = (pip.yPct / 100) * h;
          ctx.save();
          ctx.globalAlpha = Math.max(0.05, Math.min(1, pip.opacityPct / 100));
          ctx.globalCompositeOperation = pip.blendMode === 'normal' ? 'source-over' : pip.blendMode;
          ctx.drawImage(mediaEl, cx - targetW / 2, cy - targetH / 2, targetW, targetH);
          ctx.restore();
        }
      }

      // Flash, Vignette, Text, Stickers
      const totalFlashAlpha = Math.min(
        0.95,
        frameState.flashWhiteAlpha + frameState.transitionFlashAlpha,
      );
      if (totalFlashAlpha > 0) {
        ctx.save();
        ctx.fillStyle = `rgba(255,255,255,${totalFlashAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      if (frameState.vignetteAlpha > 0) {
        ctx.save();
        const grad = ctx.createRadialGradient(
          w / 2,
          h / 2,
          Math.min(w, h) * 0.25,
          w / 2,
          h / 2,
          Math.max(w, h) * 0.72,
        );
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(1, `rgba(0,0,0,${frameState.vignetteAlpha.toFixed(3)})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      for (const ov of project.overlays) {
        if (playheadSec < ov.startSec || playheadSec > ov.endSec) continue;
        ctx.save();
        const px = (ov.xPct / 100) * w;
        const py = (ov.yPct / 100) * h;
        const fontPx = Math.max(14, Math.round(ov.fontSizePx * (w / 720)));
        ctx.font = `700 ${fontPx}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0,0,0,0.9)';
        ctx.shadowBlur = 8;
        ctx.fillStyle = ov.colorHex;
        ctx.fillText(ov.text, px, py);
        ctx.restore();
      }
      for (const stk of project.stickers) {
        if (playheadSec < stk.startSec || playheadSec > stk.endSec) continue;
        ctx.save();
        const px = (stk.xPct / 100) * w;
        const py = (stk.yPct / 100) * h;
        const fontPx = Math.max(18, Math.round(stk.sizePx * (w / 720)));
        ctx.translate(px, py);
        if (stk.rotationDeg !== 0) {
          ctx.rotate((stk.rotationDeg * Math.PI) / 180);
        }
        ctx.globalAlpha = Math.max(0.1, Math.min(1, stk.opacityPct / 100));
        ctx.font = `${fontPx}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(stk.emojiOrBadge, 0, 0);
        ctx.restore();
      }

      // Live Before / After Comparison Split Overlay (Left = 100% Unmodified Original, Right = Edited)
      if (compareSplitEnabled) {
        const splitX = Math.max(8, Math.min(w - 8, Math.round((compareSplitPct / 100) * w)));
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, h);
        ctx.clip();
        ctx.filter = 'none';
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, splitX, h);
        ctx.drawImage(vid, sx, sy, sw, sh, 0, 0, w, h);
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(splitX, 0);
        ctx.lineTo(splitX, h);
        ctx.stroke();
        ctx.restore();
      }
    } else {
      ctx.fillStyle = '#18181b';
      ctx.font = '600 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(isAr ? 'اختر مقطع فيديو للمعاينة' : 'Load a video clip to preview', w / 2, h / 2);
    }

    ctx.restore();
  }, [
    frameState,
    canvasDims,
    project.draftPreview,
    project.overlays,
    project.pipOverlays,
    project.stickers,
    playheadSec,
    isPlaying,
    compareSplitEnabled,
    compareSplitPct,
    videoRenderTick,
    pipMediaTick,
    isAr,
  ]);

  useEffect(() => {
    setReadyDownloadUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
  }, [activeJob?.id, activeJob?.status]);

  // Adaptive polling for active export job (429 backoff + offline/stall detection)
  useEffect(() => {
    if (!activeJob || !isActiveCloudJobStatus(activeJob.status)) return;
    const jobId = activeJob.id;
    const jobToken = activeJob.jobToken;
    let stopped = false;
    let timerId: number | null = null;
    let consecutiveErrors = 0;
    let lastSig = `${activeJob.progressPct}|${activeJob.stageLabel}`;
    let lastChangedAt = Date.now();

    const scheduleNext = (delayMs: number) => {
      if (stopped) return;
      timerId = window.setTimeout(() => void poll(), delayMs);
    };

    const poll = async () => {
      if (stopped) return;
      if (document.visibilityState !== 'visible') {
        scheduleNext(3500);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setErrorMsg(
          isAr
            ? 'الاتصال متوقف مؤقتاً — بانتظار عودة الإنترنت لمتابعة التصدير...'
            : 'Connection offline — waiting to reconnect and resume export...',
        );
        scheduleNext(5000);
        return;
      }

      let nextDelayMs = 2000;
      try {
        const tokenParam = jobToken
          ? `?jobToken=${encodeURIComponent(jobToken)}`
          : '';
        const res = await fetch(`/api/ai/jobs/${encodeURIComponent(jobId)}${tokenParam}`, {
          headers: getOwnerHeaders(false),
          cache: 'no-store',
        });
        if (isRateLimitResponse(res)) {
          nextDelayMs = parseRetryAfterMs(res) ?? 6000;
          scheduleNext(nextDelayMs);
          return;
        }
        if (!res.ok) {
          consecutiveErrors++;
          if (consecutiveErrors >= 3) {
            setErrorMsg(
              isAr
                ? 'تقطع الاتصال بالسحابة — جارٍ إعادة المحاولة تلقائياً...'
                : 'Cloud connection interrupted — retrying automatically...',
            );
          }
          scheduleNext(Math.min(10_000, 2800 * consecutiveErrors));
          return;
        }
        consecutiveErrors = 0;
        const data = await parseJsonSafely<{ job?: AiStudioJobPublic }>(res);
        if (data.job) {
          const sig = `${data.job.progressPct}|${data.job.stageLabel}`;
          if (sig !== lastSig) {
            lastSig = sig;
            lastChangedAt = Date.now();
            setErrorMsg('');
          } else if (
            isActiveCloudJobStatus(data.job.status) &&
            Date.now() - lastChangedAt > 60_000
          ) {
            setErrorMsg(
              isAr
                ? 'توقف التقدم على السحابة مؤقتاً — يمكنك الانتظار أو الإلغاء والمحاولة مجدداً.'
                : 'Cloud export progress paused unexpectedly — you can wait or cancel.',
            );
          }
          setActiveJob((prev) => ({
            ...data.job!,
            jobToken: data.job!.jobToken || prev?.jobToken,
          }));
          if (data.job.status === 'failed' && data.job.error) {
            setErrorMsg(sanitizeFriendlyNetworkError(data.job.error));
          }
        }
      } catch {
        consecutiveErrors++;
        if (consecutiveErrors >= 3) {
          setErrorMsg(
            isAr
              ? 'تعذر الاتصال بالشبكة أثناء متابعة التصدير.'
              : 'Network connection lost while tracking export progress.',
          );
        }
        nextDelayMs = Math.min(10_000, 2800 * consecutiveErrors);
      }
      scheduleNext(nextDelayMs);
    };

    scheduleNext(1600);
    return () => {
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activeJob?.id, activeJob?.status, activeJob?.jobToken, getOwnerHeaders, isAr]);

  async function handleSelectVideoFile(file: File | null) {
    if (!file) return;
    if (!isAllowedVideoFile(file.name, file.type)) {
      setErrorMsg(
        isAr
          ? 'صيغة الفيديو غير مدعومة. اختر MP4 أو MOV أو MKV أو WebM.'
          : 'Unsupported video format. Please choose MP4, MOV, MKV, or WebM.',
      );
      return;
    }
    setErrorMsg('');
    setActiveJob(null);
    setUseSampleClip(false);
    setSelectedFile(file);
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    const url = URL.createObjectURL(file);
    setLocalPreviewUrl(url);
    try {
      const meta = await probeVideoMetadata(file);
      setProbe(meta);
      const dur = meta.durationSec && meta.durationSec > 0.5 ? Number(meta.durationSec.toFixed(2)) : 6;
      commitProjectChange((prev) => ({
        ...prev,
        clips: [
          {
            ...prev.clips[0],
            trimStartSec: 0,
            trimEndSec: Math.min(30, dur),
          },
        ],
      }));
    } catch {
      setProbe(null);
    }
  }

  async function runAiInspectionRequest(params: {
    fileName: string;
    rawText: string;
    byteLength: number;
    baseProjectAfterParse: EditStudioProject;
    preserveStructural: boolean;
  }) {
    const readability = assessFileTextReadability(params.fileName, params.rawText);
    if (!readability.readable) {
      setLastReadableTextFile(null);
      setAiInspectError('');
      const blockedReport: AiFileInspectionReport = {
        status: readability.reason === 'binary' ? 'blocked_binary' : 'empty_or_unreadable',
        fileName: params.fileName,
        sourceByteLength: params.byteLength,
        message: readability.message || EMPTY_UNREADABLE_FILE_MESSAGE_AR,
        foundInText: [],
        appliedToCanvas: [],
        notFoundInText: AI_INSPECT_FIELD_SPECS.map((s) => ({
          field: s.field,
          labelAr: s.labelAr,
          labelEn: s.labelEn,
          defaultKept: s.defaultKept,
        })),
        analyzedAt: Date.now(),
      };
      commitProjectChange((prev) => ({
        ...(readability.reason === 'binary' ? prev : params.baseProjectAfterParse),
        aiInspectionReport: blockedReport,
      }));
      return;
    }

    setLastReadableTextFile({
      fileName: params.fileName,
      rawText: params.rawText,
      byteLength: params.byteLength,
      preserveStructural: params.preserveStructural,
    });
    setIsInspectingAi(true);
    setAiInspectError('');

    try {
      if (window.location.protocol === 'file:') {
        throw new Error('offline-standalone');
      }
      const res = await fetch('/api/ai/edit-studio/inspect-file', {
        method: 'POST',
        headers: getOwnerHeaders(true),
        body: JSON.stringify({
          fileName: params.fileName,
          rawText: params.rawText,
          byteLength: params.byteLength,
        }),
      });
      const data = await parseJsonSafely<{ report?: AiFileInspectionReport; error?: string }>(res);
      if (!res.ok || !data.report) {
        throw new Error(
          data.error ||
            (isAr ? 'تعذر إتمام فحص الذكاء الاصطناعي للملف.' : 'AI file inspection failed.'),
        );
      }

      const report = data.report;
      commitProjectChange((prev) => {
        const targetBase =
          report.status === 'blocked_binary'
            ? prev
            : params.baseProjectAfterParse;
        return applyAiInspectionToProject(targetBase, report, {
          preserveKeyframesAndOverlays: params.preserveStructural,
        });
      });
    } catch {
      const localParsed = parseAfterEffectsTextContent(
        params.fileName,
        params.rawText,
        params.byteLength,
        params.baseProjectAfterParse,
      );
      const mapTargetToField = (target: string): string => {
        const lower = target.toLowerCase();
        if (lower.includes('cc exposure')) return 'exposure';
        if (lower.includes('cc brightness')) return 'brightness';
        if (lower.includes('cc contrast')) return 'contrast';
        if (lower.includes('cc saturation')) return 'saturation';
        if (lower.includes('cc highlights')) return 'highlights';
        if (lower.includes('cc shadows')) return 'shadows';
        if (lower.includes('cc temperature')) return 'temperature';
        if (lower.includes('cc sharpen')) return 'sharpen';
        if (lower.includes('cc subtle glow')) return 'subtleGlow';
        if (lower.includes('speed')) return 'speed';
        if (lower.includes('reverse')) return 'reversed';
        if (lower.includes('transition duration')) return 'transitionDurationSec';
        if (lower.includes('transition')) return 'transitionIn';
        if (lower.includes('ae glow')) return 'glowIntensity';
        if (lower.includes('motion blur')) return 'motionBlurAmount';
        if (lower.includes('shake')) return 'shakeStrength';
        if (lower.includes('vignette')) return 'vignetteAmount';
        return '';
      };
      const offlineReport = buildVerifiedAiInspectionReport({
        fileName: params.fileName,
        rawText: params.rawText,
        sourceByteLength: params.byteLength,
        modelUsed: 'Local Deterministic Parser',
        aiCandidates: localParsed.extractedEntries
          .map((entry) => ({
            field: mapTargetToField(entry.mappedTarget),
            extractedValue: entry.literalValue,
            evidenceQuote: entry.literalValue || entry.tagOrKey,
          }))
          .filter((c) => Boolean(c.field)),
      });
      commitProjectChange((prev) =>
        applyAiInspectionToProject(params.baseProjectAfterParse || prev, offlineReport, {
          preserveKeyframesAndOverlays: params.preserveStructural,
        }),
      );
    } finally {
      setIsInspectingAi(false);
    }
  }

  async function handleSaveTransitionPreset(input: {
    name?: string;
    transitionType: EditTransitionType;
    durationSec: number;
    flashBoost?: number;
    zoomBoost?: number;
    sourceFileName?: string;
  }) {
    if (input.transitionType === 'none') return;
    const cleanName =
      (input.name || '').trim() ||
      `${input.transitionType.replace('_', ' ')} (${input.durationSec.toFixed(1)}s)`;
    const optimisticList = saveIsolatedTransition(ownerKey, {
      name: cleanName,
      transitionType: input.transitionType,
      durationSec: input.durationSec,
      flashBoost: input.flashBoost,
      zoomBoost: input.zoomBoost,
      sourceFileName: input.sourceFileName,
    });
    setSavedTransitions(optimisticList);
    setTransitionNameInput('');
    setTransitionSaveMsg(
      isAr ? `تم حفظ الانتقال "${cleanName}" في مكتبتك الخاصة.` : `Saved "${cleanName}" to your transitions.`,
    );
    window.setTimeout(() => setTransitionSaveMsg(''), 2600);

    try {
      const savedEntry = optimisticList[0];
      const res = await fetch('/api/edit-studio/transitions', {
        method: 'POST',
        headers: getOwnerHeaders(true),
        body: JSON.stringify({
          id: savedEntry?.id,
          name: cleanName,
          transitionType: input.transitionType,
          durationSec: input.durationSec,
          flashBoost: input.flashBoost,
          zoomBoost: input.zoomBoost,
          sourceFileName: input.sourceFileName,
        }),
      });
      if (res.ok) {
        const data = await parseJsonSafely<{ ownerKey?: string; transitions?: SavedTransitionPreset[] }>(res);
        if (Array.isArray(data.transitions)) {
          setSavedTransitions(replaceIsolatedSavedTransitions(ownerKey, data.transitions));
        }
      }
    } catch {
      // Local isolated persistence already succeeded
    }
  }

  async function handleDeleteSavedTransition(id: string) {
    const next = deleteIsolatedTransition(ownerKey, id);
    setSavedTransitions(next);
    try {
      await fetch(`/api/edit-studio/transitions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getOwnerHeaders(false),
      });
    } catch {
      // Local isolated delete already succeeded
    }
  }

  function handleAddDemoPipOverlay() {
    const demoUrl = buildDemoPipOverlayDataUrl();
    const id = `pip-${Date.now().toString(36).slice(-4)}`;
    commitProjectChange((p) =>
      addPipOverlay(p, {
        id,
        label: isAr ? 'تراكب شعار PRO' : 'PRO Badge PIP',
        mediaKind: 'image',
        mediaSrc: demoUrl,
        startSec: Number(Math.max(0, playheadSec).toFixed(1)),
        endSec: Number(Math.min(totalDurationSec, Math.max(playheadSec + 3.5, 3)).toFixed(1)),
        xPct: 74,
        yPct: 24,
        scalePct: 36,
        opacityPct: 92,
        blendMode: 'normal',
        muted: true,
      }),
    );
    setSelectedPipId(id);
    setActiveTool('pip');
  }

  async function handleSelectPipFile(file: File | null) {
    if (!file) return;
    const isVid = file.type.startsWith('video/') || isAllowedVideoFile(file.name, file.type);
    const isImg =
      file.type.startsWith('image/') ||
      /\.(png|jpg|jpeg|webp|gif)$/i.test(file.name);
    if (!isVid && !isImg) {
      setErrorMsg(
        isAr
          ? 'اختر صورة (PNG/JPG/WebP) أو فيديو للطبقة المتراكبة.'
          : 'Please choose an image or video file for the Overlay / PIP track.',
      );
      return;
    }

    const id = `pip-${Date.now().toString(36).slice(-4)}`;
    let mediaSrc = '';
    if (isImg) {
      // Resize PNG/WebP dataURL for crisp Canvas compositing AND server FFmpeg decode
      mediaSrc = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (!dataUrl || dataUrl.length < 220_000) {
            resolve(dataUrl);
            return;
          }
          const img = new Image();
          img.onload = () => {
            const maxDim = 640;
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const c = document.createElement('canvas');
            c.width = Math.max(32, Math.round((img.width || 320) * scale));
            c.height = Math.max(32, Math.round((img.height || 180) * scale));
            const cx = c.getContext('2d');
            if (cx) {
              cx.drawImage(img, 0, 0, c.width, c.height);
              resolve(c.toDataURL('image/png'));
            } else {
              resolve(dataUrl);
            }
          };
          img.onerror = () => resolve(dataUrl);
          img.src = dataUrl;
        };
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      });
    } else {
      mediaSrc = URL.createObjectURL(file);
      pipFileMapRef.current.set(id, file);
    }

    if (!mediaSrc) return;
    commitProjectChange((p) =>
      addPipOverlay(p, {
        id,
        label: file.name.slice(0, 28),
        mediaKind: isVid ? 'video' : 'image',
        mediaSrc,
        startSec: Number(Math.max(0, playheadSec).toFixed(1)),
        endSec: Number(Math.min(totalDurationSec, Math.max(playheadSec + 3.5, 3)).toFixed(1)),
        xPct: 72,
        yPct: 26,
        scalePct: 36,
        opacityPct: 92,
        blendMode: 'normal',
        muted: true,
      }),
    );
    setSelectedPipId(id);
    setActiveTool('pip');
  }

  async function handleImportCcFile(file: File | null) {
    if (!file) return;
    setCcImportMsg('');
    try {
      const readResult = await readAeFileViaFileReader(file);
      if (readResult.kind === 'binary') {
        const res = await parseAfterEffectsProjectFile(readResult.fileName, readResult.bytes, project);
        if (res.parseStatus === 'binary_locked') {
          setCcImportMsg(BINARY_AE_STOP_AI_MESSAGE_AR);
          return;
        }
        if (res.translatedProject.cc.ccEnabled) {
          commitProjectChange((p) => applyCcPresetOnly(p, res.translatedProject.cc));
          setCcImportMsg(isAr ? `تم تطبيق ألوان CC من ${file.name} فقط.` : `Applied CC colors from ${file.name} only.`);
          return;
        }
        setCcImportMsg(isAr ? 'لم يُعثر على قيم ألوان CC في الملف.' : 'No CC values found in file.');
        return;
      }

      const parsed = parseAfterEffectsTextContent(
        readResult.fileName,
        readResult.rawText,
        readResult.byteLength,
      );
      if (parsed.translatedProject.cc.ccEnabled) {
        commitProjectChange((p) => applyCcPresetOnly(p, parsed.translatedProject.cc));
        setCcImportMsg(isAr ? `تم استيراد ألوان CC فقط من ${file.name} دون المساس بالمقاطع.` : `Imported CC only from ${file.name}.`);
      } else {
        setCcImportMsg(isAr ? 'لم يُعثر على قيم ألوان CC صريحة في الملف.' : 'No explicit CC color values found in file.');
      }
    } catch {
      setCcImportMsg(isAr ? 'تعذر قراءة ملف الألوان.' : 'Could not read CC file.');
    }
  }

  async function handleImportAeFile(file: File | null) {
    if (!file) return;
    setIsParsingAe(true);
    setShowTechDetails(false);
    setAeError('');
    setAiInspectError('');
    try {
      const readResult = await readAeFileViaFileReader(file);
      const freshBaseline: EditStudioProject = {
        ...DEFAULT_EDIT_PROJECT,
        pipOverlays: project.pipOverlays,
        stickers: project.stickers,
        clips: project.clips.map((c, idx) =>
          idx === 0
            ? {
                ...c,
                speed: 1,
                speedRamp: 'none',
                reversed: false,
                transitionIn: 'none',
                transitionDurationSec: 0.4,
              }
            : { ...c },
        ),
      };

      if (readResult.kind === 'binary') {
        const result = await parseAfterEffectsProjectFile(
          readResult.fileName,
          readResult.bytes,
          project,
        );
        if (result.parseStatus === 'binary_locked') {
          // Strictly stop AI inspection and leave existing project parameters untouched
          setLastReadableTextFile(null);
          const blockedReport: AiFileInspectionReport = {
            status: 'blocked_binary',
            fileName: readResult.fileName,
            sourceByteLength: readResult.byteLength,
            message: BINARY_AE_STOP_AI_MESSAGE_AR,
            foundInText: [],
            appliedToCanvas: [],
            notFoundInText: AI_INSPECT_FIELD_SPECS.map((s) => ({
              field: s.field,
              labelAr: s.labelAr,
              labelEn: s.labelEn,
              defaultKept: s.defaultKept,
            })),
            analyzedAt: Date.now(),
          };
          commitProjectChange(() => ({
            ...result.translatedProject,
            aiInspectionReport: blockedReport,
          }));
          setPlayheadSec(0);
          return;
        }

        // Valid .mogrt container: inspect FULL decompressed textual XML/JSON if available
        commitProjectChange(() => result.translatedProject);
        if (result.translatedProject.clips[0]) {
          setSelectedClipId(result.translatedProject.clips[0].id);
        }
        setPlayheadSec(0);
        const mogrtFullText = result.fullExtractedText || result.rawSnippet;
        if (mogrtFullText) {
          await runAiInspectionRequest({
            fileName: readResult.fileName,
            rawText: mogrtFullText,
            byteLength: readResult.byteLength,
            baseProjectAfterParse: result.translatedProject,
            preserveStructural: true,
          });
        }
        return;
      }

      // Text file read via FileReader.readAsText(file)
      const readability = assessFileTextReadability(readResult.fileName, readResult.rawText);
      const result = parseAfterEffectsTextContent(
        readResult.fileName,
        readResult.rawText,
        readResult.byteLength,
        readability.reason === 'binary' ? project : freshBaseline,
      );
      const preserveStructural =
        result.detectedFormat === 'aepx' || result.detectedFormat === 'xml';
      commitProjectChange(() => result.translatedProject);
      if (result.translatedProject.clips[0]) {
        setSelectedClipId(result.translatedProject.clips[0].id);
      }
      setPlayheadSec(0);

      await runAiInspectionRequest({
        fileName: readResult.fileName,
        rawText: readResult.rawText,
        byteLength: readResult.byteLength,
        baseProjectAfterParse: result.translatedProject,
        preserveStructural,
      });
    } catch (err) {
      setAeError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذر قراءة ملف After Effects.'
            : 'Unable to parse After Effects file.',
      );
    } finally {
      setIsParsingAe(false);
    }
  }

  async function handleLoadSampleAepx() {
    setIsParsingAe(true);
    setAeError('');
    setAiInspectError('');
    try {
      const sampleFile = new File(
        [buildSampleAepxPresetContent()],
        'CapCut_AE_Hero_Motion.aepx',
        { type: 'application/xml' },
      );
      const readResult = await readAeFileViaFileReader(sampleFile);
      const freshBaseline: EditStudioProject = {
        ...DEFAULT_EDIT_PROJECT,
        pipOverlays: project.pipOverlays,
        stickers: project.stickers,
        clips: project.clips.map((c, idx) =>
          idx === 0
            ? {
                ...c,
                speed: 1,
                speedRamp: 'none',
                reversed: false,
                transitionIn: 'none',
                transitionDurationSec: 0.4,
              }
            : { ...c },
        ),
      };
      const result =
        readResult.kind === 'text'
          ? parseAfterEffectsTextContent(
              readResult.fileName,
              readResult.rawText,
              readResult.byteLength,
              freshBaseline,
            )
          : await parseAfterEffectsProjectFile(readResult.fileName, readResult.bytes, freshBaseline);
      commitProjectChange(() => result.translatedProject);
      if (result.translatedProject.clips[0]) {
        setSelectedClipId(result.translatedProject.clips[0].id);
      }
      setPlayheadSec(0);

      if (readResult.kind === 'text') {
        await runAiInspectionRequest({
          fileName: readResult.fileName,
          rawText: readResult.rawText,
          byteLength: readResult.byteLength,
          baseProjectAfterParse: result.translatedProject,
          preserveStructural: true,
        });
      }
    } catch (err) {
      setAeError(err instanceof Error ? err.message : 'Failed loading sample .aepx preset.');
    } finally {
      setIsParsingAe(false);
    }
  }

  async function handleStartCfrExport(forcePhoneLocal = false) {
    if (isSubmitting) return;
    if (localExportBlobUrl) {
      URL.revokeObjectURL(localExportBlobUrl);
      setLocalExportBlobUrl('');
    }
    setErrorMsg('');
    setIsSubmitting(true);
    setUploadPct(0);
    setPublishedReelId(null);

    const controller = new AbortController();
    uploadAbortRef.current = controller;

    try {
      if (forcePhoneLocal || window.location.protocol === 'file:') {
        throw new Error('offline-standalone');
      }
      let videoSessionId: string | undefined;
      if (!useSampleClip) {
        if (!selectedFile) {
          throw new Error(
            isAr
              ? 'اختر فيديو أولاً أو فعّل الفيديو التجريبي.'
              : 'Please upload a video clip or use the sample clip first.',
          );
        }
        const initRes = await fetch('/api/ai/upload/init', {
          method: 'POST',
          headers: getOwnerHeaders(true),
          signal: controller.signal,
          body: JSON.stringify({
            mediaKind: 'video',
            fileName: selectedFile.name,
            fileSize: selectedFile.size,
            mimeType: selectedFile.type || 'video/mp4',
          }),
        });
        const initData = await parseJsonSafely<{ sessionId?: string; error?: string }>(initRes);
        if (!initRes.ok || !initData.sessionId) {
          if (isBackendUnavailableResponse(initRes.status, initRes.headers.get('content-type'))) {
            throw new Error('offline-standalone');
          }
          throw new Error(initData.error || 'Could not initialize upload.');
        }
        videoSessionId = initData.sessionId;
        await uploadFileInChunks({
          sessionId: videoSessionId,
          file: selectedFile,
          authToken: userToken || undefined,
          extraHeaders: visitorId ? { 'X-Visitor-Id': visitorId } : undefined,
          chunkEndpointBase: '/api/ai/upload',
          signal: controller.signal,
          onProgress: (pct) => setUploadPct(pct),
        });
      }

      // Upload any pending File-backed PIP overlays cleanly under owner headers
      const updatedPips = [...project.pipOverlays];
      for (let i = 0; i < updatedPips.length; i++) {
        const pip = updatedPips[i];
        const pipFile = pipFileMapRef.current.get(pip.id);
        if (pipFile && !pip.mediaSessionId) {
          const pInitRes = await fetch('/api/ai/upload/init', {
            method: 'POST',
            headers: getOwnerHeaders(true),
            signal: controller.signal,
            body: JSON.stringify({
              mediaKind: pip.mediaKind,
              fileName: pipFile.name,
              fileSize: pipFile.size,
              mimeType: pipFile.type || (pip.mediaKind === 'image' ? 'image/png' : 'video/mp4'),
            }),
          });
          const pInitData = await parseJsonSafely<{ sessionId?: string; error?: string }>(pInitRes);
          if (pInitRes.ok && pInitData.sessionId) {
            await uploadFileInChunks({
              sessionId: pInitData.sessionId,
              file: pipFile,
              authToken: userToken || undefined,
              extraHeaders: visitorId ? { 'X-Visitor-Id': visitorId } : undefined,
              chunkEndpointBase: '/api/ai/upload',
              signal: controller.signal,
              onProgress: () => {},
            });
            updatedPips[i] = { ...pip, mediaSessionId: pInitData.sessionId };
          }
        }
      }
      const exportProject: EditStudioProject = {
        ...project,
        pipOverlays: updatedPips,
      };

      const res = await fetch('/api/ai/edit-studio/start', {
        method: 'POST',
        headers: getOwnerHeaders(true),
        body: JSON.stringify({
          useSampleClip,
          videoSessionId,
          project: exportProject,
        }),
      });
      const data = await parseJsonSafely<{ job?: AiStudioJobPublic; error?: string }>(res);
      if (!res.ok || !data.job) {
        if (isBackendUnavailableResponse(res.status, res.headers.get('content-type'))) {
          throw new Error('offline-standalone');
        }
        throw new Error(
          data.error ||
            (isAr ? 'تعذر بدء تصدير الفيديو.' : 'Could not start Edit Studio CFR export.'),
        );
      }
      rememberAiJobInStorage(
        {
          id: data.job.id,
          jobToken: data.job.jobToken,
          createdAt: data.job.createdAt,
        },
        undefined,
        ownerKey,
      );
      setActiveJob(data.job);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const shouldTryLocalRender = isLocalRenderFallbackError(msg);
      const vid = videoElRef.current;
      if (shouldTryLocalRender && vid) {
        try {
          setIsPlaying(false);
          const localRes = await renderVideoViaBrowserCanvas({
            sourceVideo: vid,
            durationSec: totalDurationSec,
            width: filterPlan.targetWidth,
            height: filterPlan.targetHeight,
            fps: project.targetCfrFps,
            filterCss: frameState.cc.canvasFilterString,
            signal: controller.signal,
            onProgress: (pct) => setUploadPct(pct),
            postDrawEffect: (ctx, timeSec, w, h) => {
              const fState = computeCanvasFrameState(
                project,
                timeSec,
                Math.round(timeSec * project.targetCfrFps),
              );
              if (!glowCanvasRef.current) {
                glowCanvasRef.current = document.createElement('canvas');
              }
              applyEditPostCcStagesToCtx(ctx, w, h, fState, {
                glowCanvas: glowCanvasRef.current,
              });
            },
            renderOverlay: (ctx, timeSec, w, h) => {
              for (const ov of project.overlays) {
                if (!ov.text.trim() || timeSec < ov.startSec || timeSec > ov.endSec) continue;
                const fsPx = Math.max(16, Math.round((ov.fontSizePx * w) / 720));
                ctx.save();
                ctx.font = `700 ${fsPx}px Cairo, sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.shadowColor = 'rgba(0,0,0,0.85)';
                ctx.shadowBlur = 4;
                ctx.fillStyle = ov.colorHex || '#FFFFFF';
                ctx.fillText(ov.text, (ov.xPct / 100) * w, (ov.yPct / 100) * h);
                ctx.restore();
              }
            },
          });
          setLocalExportBlobUrl(localRes.blobUrl);
          setLocalExportExt(localRes.fileNameExt);
          setActiveJob({
            id: `local-${Date.now()}`,
            type: 'edit_studio',
            status: 'completed',
            progressPct: 100,
            stageLabel: isAr ? 'اكتمل التصدير المحلي في المتصفح' : 'Local browser export complete',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            startedAtMs: Date.now(),
            completedAt: Date.now(),
            inputVideo: {
              fileName: selectedFile?.name || 'Clip.mp4',
              mimeType: selectedFile?.type || 'video/mp4',
              sizeBytes: selectedFile?.size || 0,
              qualityLabel: probe?.qualityLabel || 'HD',
            },
            outputVideo: {
              fileName: `${sanitizeDownloadFileName(project.projectName || 'edit-studio')}.${localRes.fileNameExt}`,
              mimeType: localRes.mimeType,
              sizeBytes: localRes.sizeBytes,
              width: filterPlan.targetWidth,
              height: filterPlan.targetHeight,
              fps: project.targetCfrFps,
              durationSec: totalDurationSec,
              qualityLabel: `${filterPlan.targetHeight}p`,
            },
            editSummary: filterPlan.videoFilterSummary,
          });
          return;
        } catch (localErr) {
          setErrorMsg(
            localErr instanceof Error
              ? localErr.message
              : isAr
                ? 'تعذر التصدير المحلي في المتصفح.'
                : 'Local export failed.',
          );
          return;
        }
      }
      if (err instanceof Error && err.message === 'Upload cancelled.') {
        setErrorMsg(isAr ? 'تم إلغاء الرفع.' : 'Upload cancelled.');
        return;
      }
      setErrorMsg(
        sanitizeFriendlyNetworkError(
          msg || (isAr ? 'حدث خطأ أثناء بدء التصدير.' : 'Export failed to start.'),
        ),
      );
    } finally {
      uploadAbortRef.current = null;
      setIsSubmitting(false);
    }
  }

  async function handleCancelEditExport() {
    if (isSubmitting && uploadAbortRef.current) {
      uploadAbortRef.current.abort();
      uploadAbortRef.current = null;
      setIsSubmitting(false);
      setErrorMsg(isAr ? 'تم إلغاء الرفع.' : 'Upload cancelled.');
      return;
    }
    if (!activeJob?.id) return;
    try {
      const tokenQ = activeJob.jobToken
        ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}`
        : '';
      const res = await fetch(`/api/ai/jobs/${encodeURIComponent(activeJob.id)}/cancel${tokenQ}`, {
        method: 'POST',
        headers: getOwnerHeaders(false),
      });
      const data = await parseJsonSafely<{ job?: AiStudioJobPublic }>(res);
      if (data.job) {
        setActiveJob(data.job);
      }
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(
        sanitizeFriendlyNetworkError(err instanceof Error ? err.message : 'Could not cancel export.'),
      );
    }
  }

  async function handleDownloadExportedMp4() {
    if (!activeJob) return;
    if (localExportBlobUrl) {
      const a = document.createElement('a');
      a.href = localExportBlobUrl;
      a.download = sanitizeDownloadFileName(
        activeJob.outputVideo?.fileName || `edit-${activeJob.id.slice(0, 8)}.${localExportExt}`,
      );
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    setIsDownloading(true);
    setDownloadPct(0);
    try {
      const tokenQuery = activeJob.jobToken
        ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}`
        : '';
      const url = getDirectDownloadHref(`/api/ai/jobs/${activeJob.id}/download${tokenQuery}`);
      const fileName = sanitizeDownloadFileName(
        activeJob.outputVideo?.fileName || `edit-${activeJob.id.slice(0, 8)}.mp4`,
      );
      await downloadFileViaBlob({
        url,
        fileName,
        authToken: userToken || undefined,
        expectedTotalBytes: activeJob.outputVideo?.sizeBytes,
        onReadyUrl: (href) => setReadyDownloadUrl(href),
        onProgress: (pct) => setDownloadPct(pct),
      });
    } catch (err) {
      setErrorMsg(
        sanitizeFriendlyNetworkError(err instanceof Error ? err.message : 'Download failed.'),
      );
    } finally {
      setIsDownloading(false);
    }
  }

  async function handlePublishToReels() {
    if (!activeJob || isPublishingReel) return;
    setIsPublishingReel(true);
    try {
      const res = await fetch('/api/reels/publish', {
        method: 'POST',
        headers: getOwnerHeaders(true),
        body: JSON.stringify({
          jobId: activeJob.id,
          jobToken: activeJob.jobToken,
          viewerId: getOrCreateAnonymousViewerId(),
          title: project.projectName,
          authorName: currentUser?.displayName || 'Creator',
        }),
      });
      const data = await parseJsonSafely<{ reel?: { id: string }; error?: string }>(res);
      if (!res.ok || !data.reel) {
        throw new Error(data.error || 'Could not publish to Reels.');
      }
      setPublishedReelId(data.reel.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not publish to Reels.');
    } finally {
      setIsPublishingReel(false);
    }
  }

  const activeVideoSrc = useSampleClip ? SAMPLE_EDIT_CLIP_URL : localPreviewUrl;

  const aspectClass =
    project.aspectPreset === '9:16'
      ? 'aspect-[9/16] w-full max-w-[225px] mx-auto'
      : project.aspectPreset === '1:1'
        ? 'aspect-square w-full max-w-[340px] mx-auto'
        : 'aspect-video w-full';

  const aeReport = project.importedAeReport;
  const topazCfg = project.topazDetail || DEFAULT_EDIT_TOPAZ_DETAIL;
  const audioCfg = project.audio || DEFAULT_EDIT_AUDIO;

  const toolButtons: Array<{ id: EditToolTab; labelEn: string; labelAr: string; icon: typeof Layers }> = [
    { id: 'speed', labelEn: 'Speed/Rev', labelAr: 'السرعة', icon: Gauge },
    { id: 'fx', labelEn: 'Transitions', labelAr: 'انتقالات', icon: Sparkles },
    { id: 'pip', labelEn: 'Overlay', labelAr: 'تراكب', icon: PictureInPicture2 },
    { id: 'cc', labelEn: 'Color CC', labelAr: 'ألوان CC', icon: Palette },
    { id: 'topaz', labelEn: 'Topaz', labelAr: 'توباز', icon: Wand2 },
    { id: 'audio', labelEn: 'Audio', labelAr: 'صوت', icon: Volume2 },
    { id: 'templates', labelEn: 'AE Presets', labelAr: 'قوالب AE', icon: LayoutTemplate },
    { id: 'import', labelEn: 'Import AE', labelAr: 'استيراد AE', icon: FileCode2 },
    { id: 'motion', labelEn: 'Motion', labelAr: 'الحركة', icon: Diamond },
    { id: 'text', labelEn: 'Text/Stk', labelAr: 'نصوص', icon: TypeIcon },
    { id: 'export', labelEn: 'Export', labelAr: 'تصدير', icon: Download },
  ];

  function handleSaveCurrentToLibrary() {
    const nextLib = saveProjectToIsolatedLibrary(ownerKey, project);
    setProjectsLibrary(nextLib);
    setBackupMsg(
      isAr ? `تم حفظ المشروع "${project.projectName}" في مكتبتك.` : `Saved "${project.projectName}" to your projects.`,
    );
    window.setTimeout(() => setBackupMsg(''), 2500);
  }

  function handleCreateNewProject() {
    const fresh: EditStudioProject = {
      ...DEFAULT_EDIT_PROJECT,
      id: `proj-${Date.now().toString(36)}`,
      projectName: isAr ? `مشروع ${projectsLibrary.length + 1}` : `Project ${projectsLibrary.length + 1}`,
      updatedAt: Date.now(),
    };
    const nextLib = saveProjectToIsolatedLibrary(ownerKey, fresh);
    setProjectsLibrary(nextLib);
    setProject(fresh);
    setSelectedClipId(fresh.clips[0].id);
    setPlayheadSec(0);
    setUndoStack([]);
    setRedoStack([]);
  }

  function handleExportJsonBackup() {
    try {
      const json = exportEditBackupJson(project, savedTransitions, ownerKey);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sanitizeDownloadFileName(project.projectName || 'edit-project')}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1200);
      setBackupMsg(isAr ? 'تم تصدير النسخة الاحتياطية JSON.' : 'JSON backup downloaded.');
      window.setTimeout(() => setBackupMsg(''), 2500);
    } catch {
      setBackupMsg(isAr ? 'تعذر تصدير النسخة الاحتياطية.' : 'Failed exporting backup.');
    }
  }

  async function handleImportJsonBackup(file: File | null) {
    if (!file) return;
    try {
      const text = await file.text();
      const restored = parseEditBackupJson(text, ownerKey);
      if (!restored) {
        setBackupMsg(isAr ? 'ملف JSON غير صالح للاستعادة.' : 'Invalid project backup JSON.');
        return;
      }
      commitProjectChange(() => restored.project);
      if (restored.project.clips[0]) {
        setSelectedClipId(restored.project.clips[0].id);
      }
      if (restored.savedTransitions.length > 0) {
        setSavedTransitions(
          replaceIsolatedSavedTransitions(ownerKey, [
            ...restored.savedTransitions,
            ...savedTransitions,
          ]),
        );
      }
      const nextLib = saveProjectToIsolatedLibrary(ownerKey, restored.project);
      setProjectsLibrary(nextLib);
      setBackupMsg(isAr ? `تمت استعادة المشروع "${restored.project.projectName}" بنجاح.` : `Restored "${restored.project.projectName}".`);
      window.setTimeout(() => setBackupMsg(''), 3000);
    } catch {
      setBackupMsg(isAr ? 'تعذر قراءة ملف النسخة الاحتياطية.' : 'Failed reading backup file.');
    }
  }

  const tokenQ = activeJob?.jobToken ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}` : '';
  const previewTokenQ = activeJob?.jobToken
    ? `?jobToken=${encodeURIComponent(activeJob.jobToken)}&preview=1`
    : '?preview=1';
  const jobDone = activeJob?.status === 'completed' && Boolean(activeJob.outputVideo);

  return (
    <section
      id="edit-studio"
      data-testid="edit-studio-section"
      className="border-b border-zinc-800/80 bg-[#09090B]"
    >
      <div className="mx-auto max-w-6xl px-3 sm:px-6 py-4 sm:py-8 space-y-4">
        {/* Compact Room Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="font-display text-lg sm:text-2xl font-bold tracking-tight text-zinc-50">
              {t.editStudioTitle}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              {t.editStudioSubtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-700 bg-[#111114] px-3 py-1.5 text-xs font-semibold text-zinc-100 hover:border-amber-500/50 transition-colors cursor-pointer"
            >
              <UploadCloud className="h-4 w-4 text-amber-400 shrink-0" />
              <span>{isAr ? 'رفع فيديو' : 'Upload Clip'}</span>
            </button>
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => void handleSelectVideoFile(e.target.files?.[0] || null)}
            />
            <button
              type="button"
              onClick={() => {
                setUseSampleClip(true);
                setSelectedFile(null);
              }}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                useSampleClip
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-800 bg-[#111114] text-zinc-300 hover:border-zinc-700'
              }`}
            >
              <Film className="h-4 w-4 shrink-0" />
              <span>{isAr ? 'تجريبي' : 'Sample'}</span>
            </button>
            <button
              type="button"
              data-testid="edit-projects-toggle-btn"
              onClick={() => setShowProjectsDrawer((v) => !v)}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                showProjectsDrawer
                  ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                  : 'border-zinc-800 bg-[#111114] text-zinc-200 hover:border-amber-500/40'
              }`}
            >
              <FolderOpen className="h-4 w-4 text-amber-400 shrink-0" />
              <span>
                {isAr ? `مشاريعي (${projectsLibrary.length})` : `Projects (${projectsLibrary.length})`}
              </span>
            </button>
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              aria-label="Undo edit"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-zinc-800 bg-[#111114] text-zinc-300 hover:border-zinc-700 disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Redo edit"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-zinc-800 bg-[#111114] text-zinc-300 hover:border-zinc-700 disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Isolated Multi-Project Library & JSON Backup Strip */}
        {showProjectsDrawer ? (
          <div
            data-testid="edit-projects-bar"
            className="rounded-2xl border border-zinc-800 bg-[#111114] p-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-1 min-w-[180px] items-center gap-2">
                <input
                  type="text"
                  data-testid="edit-project-name-input"
                  value={project.projectName}
                  onChange={(e) =>
                    setProject((prev) => ({ ...prev, projectName: e.target.value.slice(0, 80) }))
                  }
                  className="flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-zinc-100"
                  placeholder={isAr ? 'اسم المشروع' : 'Project name'}
                />
                <button
                  type="button"
                  data-testid="save-project-library-btn"
                  onClick={handleSaveCurrentToLibrary}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-amber-500 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-400 cursor-pointer shrink-0"
                >
                  <span>{isAr ? 'حفظ المشروع' : 'Save'}</span>
                </button>
                <button
                  type="button"
                  data-testid="new-project-library-btn"
                  onClick={handleCreateNewProject}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-200 hover:border-amber-500/50 cursor-pointer shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{isAr ? 'مشروع جديد' : 'New'}</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="export-json-backup-btn"
                  onClick={handleExportJsonBackup}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-200 hover:border-amber-500/50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-amber-400" />
                  <span>{isAr ? 'تصدير JSON' : 'Export JSON'}</span>
                </button>
                <button
                  type="button"
                  data-testid="import-json-backup-btn"
                  onClick={() => backupInputRef.current?.click()}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-200 hover:border-amber-500/50 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5 text-amber-400" />
                  <span>{isAr ? 'استيراد JSON' : 'Import JSON'}</span>
                </button>
                <input
                  ref={backupInputRef}
                  data-testid="import-json-backup-input"
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    e.currentTarget.value = '';
                    void handleImportJsonBackup(f);
                  }}
                />
              </div>
            </div>

            {backupMsg ? (
              <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                {backupMsg}
              </div>
            ) : null}

            {projectsLibrary.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto">
                {projectsLibrary.map((item) => {
                  const isCurrent = item.id === (project.id || 'proj-default');
                  const itemDur = computeProjectTotalDurationSec(item.project);
                  return (
                    <div
                      key={item.id}
                      data-testid={`project-card-${item.id}`}
                      className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 text-xs ${
                        isCurrent ? 'border-amber-500 bg-amber-500/10' : 'border-zinc-800 bg-zinc-950'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setProject(sanitizeEditStudioProject(item.project));
                          setSelectedClipId(item.project.clips[0]?.id || 'clip-1');
                          setPlayheadSec(0);
                          setUndoStack([]);
                          setRedoStack([]);
                        }}
                        className="min-w-0 text-start flex-1 cursor-pointer"
                      >
                        <div className="font-bold text-zinc-100 truncate">{item.project.projectName}</div>
                        <div dir="ltr" className="font-mono text-[10px] text-zinc-400 tabular-nums">
                          {item.project.clips.length} clips · {itemDur.toFixed(1)}s · {item.project.targetCfrFps}fps
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          data-testid={`duplicate-project-${item.id}`}
                          onClick={() => {
                            const res = duplicateProjectInIsolatedLibrary(ownerKey, item.id);
                            setProjectsLibrary(res.library);
                          }}
                          className="rounded-md border border-zinc-700 p-1.5 text-zinc-300 hover:border-amber-500/50 cursor-pointer"
                          title={isAr ? 'نسخ سريع' : 'Quick Duplicate'}
                          aria-label={`Duplicate ${item.project.projectName}`}
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setProjectsLibrary(deleteProjectFromIsolatedLibrary(ownerKey, item.id))
                          }
                          className="rounded-md border border-zinc-700 p-1.5 text-zinc-400 hover:text-rose-400 cursor-pointer"
                          aria-label={`Delete ${item.project.projectName}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* CapCut Mobile-First Workspace: Left 7 cols = Preview + Timeline + Single-Row Thumb Toolbar | Right 5 cols = Active Drawer */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
          {/* Primary CapCut Monitor + Timeline + Thumb Bar */}
          <div className="lg:col-span-7 space-y-3">
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-2.5 sm:p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                <span className="font-mono text-[11px] tabular-nums text-zinc-200 truncate max-w-full">
                  {filterPlan.videoFilterSummary}
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    data-testid="edit-draft-preview-toggle"
                    onClick={() =>
                      setProject((p) => ({ ...p, draftPreview: !p.draftPreview }))
                    }
                    className={`min-h-[30px] rounded-lg border px-2 text-[10px] font-semibold transition-colors cursor-pointer ${
                      project.draftPreview
                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {isAr ? 'معاينة سريعة' : 'Draft Preview'}
                  </button>
                  <button
                    type="button"
                    data-testid="edit-compare-toggle"
                    onClick={() => setCompareSplitEnabled((v) => !v)}
                    className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2 text-[10px] font-semibold transition-colors cursor-pointer ${
                      compareSplitEnabled
                        ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                        : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <Columns2 className="h-3 w-3" />
                    <span>{isAr ? 'قبل/بعد' : 'Compare'}</span>
                  </button>
                  {(['original', '9:16', '16:9', '1:1'] as EditAspectPreset[]).map((asp) => (
                    <button
                      key={asp}
                      type="button"
                      onClick={() =>
                        commitProjectChange((p) => ({ ...p, aspectPreset: asp }))
                      }
                      className={`min-h-[30px] rounded-lg px-2 text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                        project.aspectPreset === asp
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {asp === 'original' ? (isAr ? 'أصلي' : 'Orig') : asp}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lightweight Per-Frame Canvas Viewport + Hidden Decoding Video Source */}
              <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-black flex items-center justify-center min-h-[190px] max-h-[320px]">
                <div className={`relative overflow-hidden ${aspectClass} bg-black`}>
                  {activeVideoSrc ? (
                    <video
                      ref={videoElRef}
                      src={activeVideoSrc}
                      crossOrigin="anonymous"
                      playsInline
                      preload="metadata"
                      aria-hidden="true"
                      onLoadedMetadata={(e) => {
                        const vid = e.currentTarget;
                        if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                          setVideoNaturalSize({ w: vid.videoWidth, h: vid.videoHeight });
                        }
                        if (vid.currentTime < 0.05 && Number.isFinite(vid.duration) && vid.duration > 0.2) {
                          vid.currentTime = Math.min(0.25, vid.duration * 0.05);
                        }
                        setVideoRenderTick((c) => c + 1);
                      }}
                      onLoadedData={() => setVideoRenderTick((c) => c + 1)}
                      onCanPlay={() => setVideoRenderTick((c) => c + 1)}
                      onSeeked={() => setVideoRenderTick((c) => c + 1)}
                      onTimeUpdate={() => {
                        if (isPlaying) setVideoRenderTick((c) => c + 1);
                      }}
                      className="pointer-events-none absolute h-1 w-1 opacity-0"
                    />
                  ) : null}

                  <canvas
                    ref={canvasElRef}
                    data-testid="edit-preview-canvas"
                    width={canvasDims.w}
                    height={canvasDims.h}
                    className="block h-full w-full object-contain"
                  />
                </div>
              </div>

              {compareSplitEnabled ? (
                <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px]">
                  <span className="font-semibold text-zinc-200 shrink-0">
                    {isAr ? 'قبل' : 'Before'}
                  </span>
                  <input
                    type="range"
                    data-testid="edit-compare-slider"
                    min={10}
                    max={90}
                    value={compareSplitPct}
                    onChange={(e) => setCompareSplitPct(Number(e.target.value))}
                    aria-label={isAr ? 'شريط مقارنة قبل وبعد' : 'Before and After split slider'}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <span className="font-semibold text-amber-300 shrink-0">
                    {isAr ? 'بعد' : 'After'}
                  </span>
                </div>
              ) : null}

              {/* Deterministic Canvas Frame Engine Readout */}
              <div
                data-testid="canvas-frame-telemetry"
                dir="ltr"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950 px-2.5 py-1 font-mono text-[10px] tabular-nums text-zinc-300"
              >
                <span>
                  #{frameState.frameIndex} · {frameState.currentTimeSec.toFixed(2)}s →{' '}
                  {frameState.sourceVideoTimeSec.toFixed(2)}s
                </span>
                <span>
                  {frameState.topazDetail.isActive ? 'Topaz ON · ' : ''}
                  {frameState.styleLook !== 'none' ? `Look:${frameState.styleLook} · ` : ''}
                  CC: {frameState.cc.isIdentity ? 'Original 100%' : 'Active'} ·{' '}
                  <strong
                    className={
                      frameState.hasAnyModification ? 'text-amber-400' : 'text-emerald-400'
                    }
                  >
                    {frameState.hasAnyModification ? 'Active' : 'Original 100%'}
                  </strong>
                </span>
              </div>

              {/* Play / Pause & Playhead Scrubber */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  data-testid="edit-play-toggle"
                  onClick={() => setIsPlaying((p) => !p)}
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-amber-500 text-zinc-950 hover:bg-amber-400 transition-colors cursor-pointer shrink-0"
                  aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                >
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  data-testid="edit-quick-mute-btn"
                  onClick={() =>
                    commitProjectChange((p) => ({
                      ...p,
                      audio: {
                        ...(p.audio || DEFAULT_EDIT_AUDIO),
                        masterMuted: !(p.audio?.masterMuted ?? false),
                      },
                    }))
                  }
                  className={`inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border transition-colors cursor-pointer shrink-0 ${
                    audioCfg.masterMuted
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                  }`}
                  aria-label={audioCfg.masterMuted ? 'Unmute audio' : 'Mute audio'}
                >
                  {audioCfg.masterMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={totalDurationSec}
                  step={0.05}
                  value={Math.min(totalDurationSec, playheadSec)}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setPlayheadSec(Number(e.target.value));
                  }}
                  aria-label="Timeline playhead"
                  className="w-full accent-amber-500 cursor-pointer"
                />
                <span
                  dir="ltr"
                  className="font-mono text-[11px] tabular-nums text-zinc-300 shrink-0"
                >
                  {playheadSec.toFixed(2)}s / {totalDurationSec.toFixed(2)}s
                </span>
              </div>
            </div>

            {/* Touch-First CapCut Timeline + Single-Row Bottom Thumb Toolbar */}
            <div className="rounded-2xl border border-zinc-800 bg-[#111114] p-2.5 sm:p-3.5 space-y-2.5">
              <EditStudioTimeline
                isAr={isAr}
                project={project}
                selectedClip={selectedClip}
                totalDurationSec={totalDurationSec}
                playheadSec={playheadSec}
                timelineZoom={timelineZoom}
                filterPlan={filterPlan}
                onChangeTimelineZoom={setTimelineZoom}
                onSeekPlayhead={(sec) => {
                  setIsPlaying(false);
                  setPlayheadSec(sec);
                }}
                onSelectClip={setSelectedClipId}
                onSplitClip={() =>
                  commitProjectChange((p) => splitClipAtPlayhead(p, playheadSec))
                }
                onMergeClip={(clipId) => {
                  const res = mergeAdjacentClipSegment(project, clipId);
                  commitProjectChange(() => res.project);
                  setSelectedClipId(res.mergedClipId);
                }}
                onToggleReverse={(clipId) =>
                  commitProjectChange((p) => toggleClipReverse(p, clipId))
                }
                onDuplicateClip={(clipId) =>
                  commitProjectChange((p) => duplicateClipSegment(p, clipId))
                }
                onReorderClip={(clipId, dir) =>
                  commitProjectChange((p) => reorderClipSegment(p, clipId, dir))
                }
                onDeleteClip={(clipId) => {
                  const remaining = project.clips.filter((c) => c.id !== clipId);
                  commitProjectChange((p) => deleteClipSegment(p, clipId));
                  setSelectedClipId(remaining[0]?.id || 'clip-1');
                }}
                onOpenPipTool={(pipId) => {
                  if (pipId) setSelectedPipId(pipId);
                  setActiveTool('pip');
                }}
                onOpenTextTool={() => setActiveTool('text')}
                onOpenMotionAtTime={(timeSec) => {
                  setPlayheadSec(timeSec);
                  setActiveTool('motion');
                }}
              />

              {/* Lightweight One-Thumb Single-Row Bottom Toolbar */}
              <div
                data-testid="capcut-bottom-toolbar"
                className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-zinc-800 pb-0.5"
              >
                <button
                  type="button"
                  data-testid="toolbar-split-btn"
                  onClick={() =>
                    commitProjectChange((p) => splitClipAtPlayhead(p, playheadSec))
                  }
                  className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] min-w-[54px] shrink-0 rounded-xl border border-amber-500/60 bg-amber-500/15 px-2.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                >
                  <Scissors className="h-4 w-4 shrink-0" />
                  <span>{isAr ? 'قص' : 'Split'}</span>
                </button>

                {toolButtons.slice(0, 4).map((btn) => {
                  const Icon = btn.icon;
                  const isAct = activeTool === btn.id;
                  return (
                    <button
                      key={btn.id}
                      type="button"
                      data-testid={`tool-tab-${btn.id}`}
                      onClick={() => setActiveTool(btn.id)}
                      className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] min-w-[58px] shrink-0 rounded-xl border px-2 text-[10px] font-semibold transition-colors cursor-pointer ${
                        isAct
                          ? 'border-amber-500 bg-amber-500 text-zinc-950'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="whitespace-nowrap">
                        {isAr ? btn.labelAr : btn.labelEn}
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  data-testid="toolbar-save-transition-btn"
                  onClick={() => {
                    if (selectedClip && selectedClip.transitionIn !== 'none') {
                      void handleSaveTransitionPreset({
                        transitionType: selectedClip.transitionIn,
                        durationSec: selectedClip.transitionDurationSec,
                        flashBoost: project.fx.flashStrength > 0 ? project.fx.flashStrength : undefined,
                        zoomBoost: project.fx.zoomPulseStrength > 0 ? project.fx.zoomPulseStrength : undefined,
                      });
                      setActiveTool('fx');
                    } else {
                      setActiveTool('fx');
                    }
                  }}
                  className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] min-w-[66px] shrink-0 rounded-xl border border-zinc-800 bg-zinc-950 px-2 text-[10px] font-semibold text-zinc-300 hover:border-amber-500/50 cursor-pointer"
                >
                  <Bookmark className="h-4 w-4 text-amber-400 shrink-0" />
                  <span className="whitespace-nowrap">
                    {isAr ? 'حفظ الانتقال' : 'Save Trans'}
                  </span>
                </button>

                {toolButtons.slice(4).map((btn) => {
                  const Icon = btn.icon;
                  const isAct = activeTool === btn.id;
                  return (
                    <button
                      key={btn.id}
                      type="button"
                      data-testid={`tool-tab-${btn.id}`}
                      onClick={() => setActiveTool(btn.id)}
                      className={`flex flex-col items-center justify-center gap-0.5 min-h-[48px] min-w-[58px] shrink-0 rounded-xl border px-2 text-[10px] font-semibold transition-colors cursor-pointer ${
                        isAct
                          ? 'border-amber-500 bg-amber-500 text-zinc-950'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="whitespace-nowrap">
                        {isAr ? btn.labelAr : btn.labelEn}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* CapCut One-Thumb Active Tool Parameter Drawer (Right 5 cols on desktop, cleanly below toolbar on mobile) */}
          <div className="lg:col-span-5 rounded-2xl border border-zinc-800 bg-[#111114] p-3.5 sm:p-4 space-y-3.5">
            {/* Import AE Panel */}
            {activeTool === 'import' ? (
              <div className="space-y-4">
                <div className="flex flex-col gap-1">
                  <h3 className="font-display text-sm font-bold text-zinc-100">
                    {isAr ? 'استيراد وقراءة ملفات After Effects الحقيقية' : 'Real After Effects File Reader'}
                  </h3>
                  <span dir="ltr" className="font-mono text-[10px] text-amber-400/90">
                    .aepx · .xml · .mogrt · .json · .txt · .aep · .ffx
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="ae-upload-btn"
                    onClick={() => aeInputRef.current?.click()}
                    disabled={isParsingAe}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-500/60 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 transition-colors cursor-pointer"
                  >
                    <FileCode2 className="h-4 w-4 shrink-0" />
                    <span>{isAr ? 'رفع ملف AE / XML / JSON' : 'Import AE / XML / JSON'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="load-sample-aepx-btn"
                    onClick={() => void handleLoadSampleAepx()}
                    disabled={isParsingAe}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 hover:border-amber-500/50 transition-colors cursor-pointer"
                  >
                    <Wand2 className="h-4 w-4 text-amber-400 shrink-0" />
                    <span>{isAr ? 'تجربة مشروع .aepx' : 'Load Sample .aepx'}</span>
                  </button>
                  <input
                    ref={aeInputRef}
                    data-testid="ae-file-input"
                    type="file"
                    accept=".aepx,.xml,.mogrt,.aep,.ffx,.json,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      e.currentTarget.value = '';
                      void handleImportAeFile(f);
                    }}
                  />
                </div>

                {aeError ? (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
                    {aeError}
                  </div>
                ) : null}

                {aeReport ? (
                  <div
                    data-testid="ae-analysis-report"
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-zinc-100 truncate">{aeReport.fileName}</div>
                        <div className="text-[11px] text-zinc-400">
                          {aeReport.extractedEntries.length > 0
                            ? isAr
                              ? `${aeReport.extractedEntries.length} خاصية مقروءة`
                              : `${aeReport.extractedEntries.length} properties read`
                            : isAr
                              ? '0 خصائص مقروءة'
                              : '0 properties read'}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid="toggle-tech-details-btn"
                        onClick={() => setShowTechDetails((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-300 hover:border-amber-500/50 cursor-pointer shrink-0"
                      >
                        <span>{isAr ? 'تفاصيل تقنية' : 'Tech Details'}</span>
                        {showTechDetails ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    {/* Concise Binary / Status Guidance (1-line clean message) */}
                    {aeReport.guidanceNote ? (
                      <div
                        data-testid="ae-binary-guidance"
                        className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200"
                      >
                        {aeReport.guidanceNote}
                      </div>
                    ) : null}

                    {/* Collapsible Technical Details (ByteLength, Hex, Raw Snippet, Literal Tag Dump) */}
                    {showTechDetails ? (
                      <div
                        data-testid="ae-tech-details-panel"
                        className="space-y-2.5 border-t border-zinc-800 pt-2.5"
                      >
                        <div dir="ltr" className="font-mono text-[10px] text-zinc-400 tabular-nums">
                          {aeReport.readMethod} · {aeReport.fileByteLength} bytes
                          {aeReport.first16BytesHex ? ` · Hex: ${aeReport.first16BytesHex}` : ''}
                        </div>

                        <div className="space-y-1">
                          <div className="text-[10px] font-semibold text-amber-300">
                            النص الخام المقروء (Raw Extracted Snippet)
                          </div>
                          <pre
                            data-testid="ae-raw-snippet"
                            dir="ltr"
                            className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-zinc-800 bg-black p-2 font-mono text-[10px] leading-relaxed text-zinc-300"
                          >
                            {aeReport.rawSnippet}
                          </pre>
                        </div>

                        {aeReport.extractedEntries.length === 0 ? (
                          <div
                            data-testid="ae-extracted-entries"
                            className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-2 text-[11px] text-zinc-300"
                          >
                            0 خصائص مقروءة · {NO_SUPPORTED_VALUES_MESSAGE_AR}
                          </div>
                        ) : (
                          <ul
                            data-testid="ae-extracted-entries"
                            dir="ltr"
                            className="space-y-1 font-mono text-[10px] text-zinc-300 max-h-32 overflow-y-auto rounded-lg border border-zinc-800 bg-black/70 p-2"
                          >
                            {aeReport.extractedEntries.map((entry, i) => (
                              <li key={i} className="border-b border-zinc-800/60 pb-1 last:border-b-0 last:pb-0">
                                <span className="text-amber-400">
                                  {entry.lineNumber ? `L${entry.lineNumber} ` : ''}
                                  {entry.tagOrKey}
                                </span>{' '}
                                <span className="text-zinc-400">[{entry.literalValue}]</span>{' '}
                                <span className="text-emerald-400">→ {entry.mappedTarget}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-xs leading-relaxed text-zinc-400">
                    {isAr
                      ? 'استورد ملفات .aepx / .xml / .json / .txt / .mogrt لاستخراج الإعدادات الحقيقية، أو استخدم أدوات الغرفة مباشرة لضبط الألوان والانتقالات.'
                      : 'Import .aepx, .xml, .json, .txt, or .mogrt files to load real values, or adjust transitions and CC directly in the studio.'}
                  </p>
                )}

                {/* Concise AI File Inspection Report Card (skipped clutter when binary blocked) */}
                {isInspectingAi || aiInspectError || (project.aiInspectionReport && project.aiInspectionReport.status !== 'blocked_binary') ? (
                  <div
                    data-testid="ai-inspection-report"
                    className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-display font-bold text-zinc-100">
                        <Sparkles className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                        <span>{isAr ? 'فحص AI للملف النصي' : 'AI Text File Scan'}</span>
                      </div>
                      {lastReadableTextFile ? (
                        <button
                          type="button"
                          data-testid="ai-inspect-rerun-btn"
                          disabled={isInspectingAi}
                          onClick={() =>
                            void runAiInspectionRequest({
                              fileName: lastReadableTextFile.fileName,
                              rawText: lastReadableTextFile.rawText,
                              byteLength: lastReadableTextFile.byteLength,
                              baseProjectAfterParse: project,
                              preserveStructural: lastReadableTextFile.preserveStructural,
                            })
                          }
                          className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:border-amber-500/50 disabled:opacity-50 cursor-pointer"
                        >
                          {isInspectingAi
                            ? isAr ? 'جارٍ الفحص...' : 'Scanning...'
                            : isAr ? 'إعادة فحص AI' : 'Re-scan AI'}
                        </button>
                      ) : null}
                    </div>

                    {isInspectingAi ? (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200 animate-pulse">
                        {isAr ? 'جارٍ استخراج القيم الصريحة من الملف...' : 'Scanning readable text via AI...'}
                      </div>
                    ) : null}

                    {aiInspectError ? (
                      <div
                        data-testid="ai-inspection-error"
                        className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-[11px] text-rose-300"
                      >
                        {aiInspectError}
                      </div>
                    ) : null}

                    {project.aiInspectionReport && project.aiInspectionReport.status !== 'blocked_binary' ? (
                      <div className="space-y-2">
                        <div
                          data-testid="ai-inspection-message"
                          className={`rounded-lg border p-2 text-[11px] leading-relaxed ${
                            project.aiInspectionReport.status === 'completed'
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                              : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                          }`}
                        >
                          {project.aiInspectionReport.message}
                        </div>

                        {project.aiInspectionReport.status === 'completed' && project.aiInspectionReport.foundInText.length > 0 ? (
                          <div
                            data-testid="ai-applied-to-canvas"
                            className="rounded-lg border border-zinc-800 bg-black/60 p-2 text-[11px] text-amber-300 space-y-0.5"
                          >
                            {project.aiInspectionReport.appliedToCanvas.map((line, i) => (
                              <div key={i}>• {line}</div>
                            ))}
                          </div>
                        ) : null}

                        {showTechDetails && project.aiInspectionReport.status === 'completed' ? (
                          <div
                            data-testid="ai-not-found-in-text"
                            className="grid grid-cols-1 sm:grid-cols-2 gap-1 max-h-24 overflow-y-auto rounded-lg border border-zinc-800 bg-black/40 p-2 text-[10px] text-zinc-400"
                          >
                            {project.aiInspectionReport.notFoundInText.map((m) => (
                              <div key={m.field} className="truncate">
                                • {isAr ? m.labelAr : m.labelEn}: <span className="text-zinc-500">{m.defaultKept}</span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Save Imported / Detected Transition Directly into User's Isolated Library */}
                {selectedClip && selectedClip.transitionIn !== 'none' ? (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-amber-300">
                        {isAr ? 'انتقال جاهز للحفظ في مكتبتك:' : 'Transition Ready to Save:'}
                      </span>
                      <span dir="ltr" className="font-mono text-[11px] text-zinc-200">
                        {selectedClip.transitionIn} · {selectedClip.transitionDurationSec.toFixed(2)}s
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={transitionNameInput}
                        onChange={(e) => setTransitionNameInput(e.target.value)}
                        placeholder={
                          isAr
                            ? 'اسم الانتقال (مثلاً: Zoom Whip)'
                            : 'Transition name (e.g. Zoom Whip)'
                        }
                        className="flex-1 min-w-[140px] rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                      />
                      <button
                        type="button"
                        data-testid="save-imported-transition-btn"
                        onClick={() =>
                          void handleSaveTransitionPreset({
                            name:
                              transitionNameInput ||
                              (aeReport?.fileName
                                ? `${aeReport.fileName.replace(/\.[^.]+$/, '')} (${selectedClip.transitionIn})`
                                : undefined),
                            transitionType: selectedClip.transitionIn,
                            durationSec: selectedClip.transitionDurationSec,
                            flashBoost: project.fx.flashStrength > 0 ? project.fx.flashStrength : undefined,
                            zoomBoost: project.fx.zoomPulseStrength > 0 ? project.fx.zoomPulseStrength : undefined,
                            sourceFileName: aeReport?.fileName,
                          })
                        }
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-amber-400 cursor-pointer"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        <span>{isAr ? 'حفظ الانتقال' : 'Save Transition'}</span>
                      </button>
                    </div>
                    {transitionSaveMsg ? (
                      <div className="text-[11px] text-emerald-300">{transitionSaveMsg}</div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* One-Tap After Effects Templates Panel */}
            {activeTool === 'templates' ? (
              <div data-testid="ae-templates-panel" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-zinc-100">
                    {isAr ? 'قوالب After Effects بلمسة واحدة' : '1-Tap After Effects Templates'}
                  </h3>
                  <span className="font-mono text-[11px] text-amber-400">
                    {AE_STYLE_TEMPLATES.length} {isAr ? 'قوالب' : 'Presets'}
                  </span>
                </div>
                <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                  {AE_STYLE_TEMPLATES.map((tpl) => {
                    const isActive = project.appliedTemplateId === tpl.id;
                    return (
                      <div
                        key={tpl.id}
                        className={`rounded-xl border p-3 transition-colors space-y-2 ${
                          isActive
                            ? 'border-amber-500 bg-amber-500/10'
                            : 'border-zinc-800 bg-zinc-950'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-zinc-100">
                              {isAr ? tpl.nameAr : tpl.nameEn}
                            </div>
                            <p className="mt-0.5 text-[11px] text-zinc-400">
                              {isAr ? tpl.descriptionAr : tpl.descriptionEn}
                            </p>
                          </div>
                          <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-400 shrink-0">
                            {tpl.badge}
                          </span>
                        </div>
                        <button
                          type="button"
                          data-testid={`apply-ae-template-${tpl.id}`}
                          onClick={() =>
                            commitProjectChange((p) => applyAeTemplateToProject(p, tpl.id))
                          }
                          className={`w-full inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                            isActive
                              ? 'bg-emerald-500 text-zinc-950'
                              : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
                          }`}
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                          <span>
                            {isActive
                              ? isAr ? 'القالب مطبّق ✓' : 'Template Active ✓'
                              : isAr ? 'تطبيق بلمسة واحدة' : 'Apply One-Tap'}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Overlay / PIP Track Panel */}
            {activeTool === 'pip' ? (
              <div data-testid="pip-overlay-panel" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-zinc-100">
                    {isAr ? 'تراكب اللقطات (Overlay / PIP)' : 'Overlay / Picture-in-Picture'}
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="add-demo-pip-btn"
                      onClick={handleAddDemoPipOverlay}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-100 hover:border-amber-500/50 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5 text-amber-400" />
                      <span>{isAr ? 'تراكب سريع' : 'Quick PIP'}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="upload-pip-file-btn"
                      onClick={() => pipInputRef.current?.click()}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-amber-500 px-2.5 text-[11px] font-bold text-zinc-950 hover:bg-amber-400 cursor-pointer"
                    >
                      <UploadCloud className="h-3.5 w-3.5" />
                      <span>{isAr ? 'رفع صورة/فيديو' : 'Upload Media'}</span>
                    </button>
                    <input
                      ref={pipInputRef}
                      data-testid="pip-file-input"
                      type="file"
                      accept="image/*,video/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        e.currentTarget.value = '';
                        void handleSelectPipFile(f);
                      }}
                    />
                  </div>
                </div>

                {project.pipOverlays.length === 0 ? (
                  <p className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
                    {isAr
                      ? 'أضف لقطة فيديو أو صورة فوق اللقطة الرئيسية وتحكم بالموضع والحجم والشفافية ونمط الدمج.'
                      : 'Add an image or secondary video layer above the main clip and adjust position, scale, opacity, and blend mode.'}
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-80 overflow-y-auto pr-0.5">
                    {project.pipOverlays.map((pip) => {
                      const isSel = selectedPipId === pip.id || project.pipOverlays.length === 1;
                      return (
                        <div
                          key={pip.id}
                          className={`rounded-xl border p-3 space-y-2.5 text-xs ${
                            isSel ? 'border-sky-500/60 bg-zinc-950' : 'border-zinc-800 bg-zinc-950/70'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedPipId(pip.id)}
                              className="font-semibold text-zinc-100 truncate cursor-pointer"
                            >
                              {pip.label} ({pip.mediaKind})
                            </button>
                            <button
                              type="button"
                              data-testid={`delete-pip-${pip.id}`}
                              onClick={() => {
                                pipFileMapRef.current.delete(pip.id);
                                commitProjectChange((p) => removePipOverlay(p, pip.id));
                              }}
                              className="text-zinc-500 hover:text-rose-400 p-1 cursor-pointer"
                              aria-label={`Delete overlay ${pip.label}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <SliderRow
                            label={isAr ? 'الحجم (Scale)' : 'Scale'}
                            valueText={`${pip.scalePct}%`}
                            min={15}
                            max={100}
                            value={pip.scalePct}
                            onChange={(v) =>
                              commitProjectChange((p) => updatePipOverlay(p, pip.id, { scalePct: v }))
                            }
                          />
                          <SliderRow
                            label={isAr ? 'الشفافية (Opacity)' : 'Opacity'}
                            valueText={`${pip.opacityPct}%`}
                            min={10}
                            max={100}
                            value={pip.opacityPct}
                            onChange={(v) =>
                              commitProjectChange((p) => updatePipOverlay(p, pip.id, { opacityPct: v }))
                            }
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <SliderRow
                              label={isAr ? 'موضع X' : 'Pos X'}
                              valueText={`${pip.xPct}%`}
                              min={10}
                              max={90}
                              value={pip.xPct}
                              onChange={(v) =>
                                commitProjectChange((p) => updatePipOverlay(p, pip.id, { xPct: v }))
                              }
                            />
                            <SliderRow
                              label={isAr ? 'موضع Y' : 'Pos Y'}
                              valueText={`${pip.yPct}%`}
                              min={10}
                              max={90}
                              value={pip.yPct}
                              onChange={(v) =>
                                commitProjectChange((p) => updatePipOverlay(p, pip.id, { yPct: v }))
                              }
                            />
                          </div>

                          {pip.mediaKind === 'video' ? (
                            <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-zinc-300">
                                  {isAr ? 'صوت اللقطة المتراكبة' : 'Overlay Video Audio'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    commitProjectChange((p) =>
                                      updatePipOverlay(p, pip.id, { muted: !pip.muted }),
                                    )
                                  }
                                  className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                                    pip.muted
                                      ? 'border-zinc-700 bg-zinc-900 text-zinc-400'
                                      : 'border-amber-500 bg-amber-500/20 text-amber-300'
                                  }`}
                                >
                                  {pip.muted ? (isAr ? 'مكتوم' : 'Muted') : (isAr ? 'مفعّل' : 'Audio ON')}
                                </button>
                              </div>
                              {!pip.muted ? (
                                <SliderRow
                                  label={isAr ? 'مستوى صوت التراكب' : 'PIP Volume'}
                                  valueText={`${pip.volumePct ?? 80}%`}
                                  min={0}
                                  max={150}
                                  value={pip.volumePct ?? 80}
                                  onChange={(v) =>
                                    commitProjectChange((p) =>
                                      updatePipOverlay(p, pip.id, { volumePct: v }),
                                    )
                                  }
                                />
                              ) : null}
                            </div>
                          ) : null}

                          <div className="space-y-1">
                            <div className="text-[11px] text-zinc-400">
                              {isAr ? 'وضع الدمج (Blend Mode):' : 'Blend Mode:'}
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                              {(['normal', 'screen', 'multiply', 'overlay', 'lighten'] as EditBlendMode[]).map(
                                (bm) => (
                                  <button
                                    key={bm}
                                    type="button"
                                    data-testid={`pip-blend-${bm}`}
                                    onClick={() =>
                                      commitProjectChange((p) => updatePipOverlay(p, pip.id, { blendMode: bm }))
                                    }
                                    className={`min-h-[34px] rounded-lg border text-[10px] font-mono font-semibold cursor-pointer ${
                                      pip.blendMode === bm
                                        ? 'border-amber-500 bg-amber-500 text-zinc-950'
                                        : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                                    }`}
                                  >
                                    {bm}
                                  </button>
                                ),
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}

            {/* Motion & Keyframes Panel (Transform + Keyframeable CC Offsets) */}
            {activeTool === 'motion' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-zinc-100">
                    {isAr ? 'مفاتيح الحركة و CC (Keyframes)' : 'Motion & Keyframe CC'}
                  </h3>
                  <button
                    type="button"
                    data-testid="add-keyframe-btn"
                    onClick={() =>
                      commitProjectChange((p) =>
                        upsertKeyframeAtTime(p, {
                          timeSec: playheadSec,
                          scalePct: kfScale,
                          panXPct: kfPanX,
                          panYPct: kfPanY,
                          rotationDeg: kfRot,
                          opacityPct: kfOpacity,
                          ccBrightnessOffset: kfCcBri,
                          ccContrastOffset: kfCcCon,
                          ccSaturationOffset: kfCcSat,
                          easing: kfEasing,
                        }),
                      )
                    }
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-amber-400 cursor-pointer"
                  >
                    <Diamond className="h-3.5 w-3.5" />
                    <span>{isAr ? `تثبيت عند ${playheadSec.toFixed(1)}ث` : `Set @ ${playheadSec.toFixed(1)}s`}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 text-xs">
                  <SliderRow
                    label={isAr ? 'التقريب (Scale)' : 'Scale'}
                    valueText={`${kfScale}%`}
                    min={50}
                    max={300}
                    value={kfScale}
                    onChange={setKfScale}
                  />
                  <SliderRow
                    label={isAr ? 'إزاحة أفقية (Pan X)' : 'Pan X'}
                    valueText={`${kfPanX}%`}
                    min={-45}
                    max={45}
                    value={kfPanX}
                    onChange={setKfPanX}
                  />
                  <SliderRow
                    label={isAr ? 'إزاحة رأسية (Pan Y)' : 'Pan Y'}
                    valueText={`${kfPanY}%`}
                    min={-45}
                    max={45}
                    value={kfPanY}
                    onChange={setKfPanY}
                  />
                  <SliderRow
                    label={isAr ? 'الدوران (Rotation)' : 'Rotation'}
                    valueText={`${kfRot}°`}
                    min={-180}
                    max={180}
                    value={kfRot}
                    onChange={setKfRot}
                  />
                  <SliderRow
                    label={isAr ? 'الشفافية (Opacity)' : 'Opacity'}
                    valueText={`${kfOpacity}%`}
                    min={0}
                    max={100}
                    value={kfOpacity}
                    onChange={setKfOpacity}
                  />
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 space-y-2 mt-1">
                    <div className="text-[11px] font-semibold text-amber-300">
                      {isAr ? 'تدرج ألوان CC عبر المفتاح:' : 'Keyframe CC Offsets:'}
                    </div>
                    <SliderRow
                      testId="kf-cc-brightness"
                      label={isAr ? 'Δ سطوع المفتاح' : 'Δ Brightness'}
                      valueText={`${kfCcBri}`}
                      min={-50}
                      max={50}
                      value={kfCcBri}
                      onChange={setKfCcBri}
                    />
                    <SliderRow
                      testId="kf-cc-contrast"
                      label={isAr ? 'Δ تباين المفتاح' : 'Δ Contrast'}
                      valueText={`${kfCcCon}`}
                      min={-40}
                      max={40}
                      value={kfCcCon}
                      onChange={setKfCcCon}
                    />
                    <SliderRow
                      testId="kf-cc-saturation"
                      label={isAr ? 'Δ تشبع المفتاح' : 'Δ Saturation'}
                      valueText={`${kfCcSat}`}
                      min={-50}
                      max={50}
                      value={kfCcSat}
                      onChange={setKfCcSat}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(['linear', 'ease_in', 'ease_out', 'ease_in_out'] as EditEasingType[]).map(
                    (ease) => (
                      <button
                        key={ease}
                        type="button"
                        onClick={() => setKfEasing(ease)}
                        className={`min-h-[38px] rounded-lg border px-2.5 text-[11px] font-semibold cursor-pointer ${
                          kfEasing === ease
                            ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {ease.replace(/_/g, ' ')}
                      </button>
                    ),
                  )}
                </div>

                <div className="space-y-1.5 pt-1 border-t border-zinc-800">
                  <div className="text-[11px] font-semibold text-zinc-400">
                    {isAr ? 'المفاتيح المثبتة:' : 'Placed Keyframes:'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {project.keyframes.map((kf) => (
                      <div
                        key={kf.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] font-mono text-zinc-200"
                      >
                        <button
                          type="button"
                          onClick={() => setPlayheadSec(kf.timeSec)}
                          className="hover:text-amber-400 cursor-pointer"
                        >
                          {kf.timeSec.toFixed(2)}s · {kf.scalePct}%
                        </button>
                        {project.keyframes.length > 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              commitProjectChange((p) => deleteKeyframeById(p, kf.id))
                            }
                            className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                            aria-label="Delete keyframe"
                          >
                            ×
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Speed & Reverse Panel */}
            {activeTool === 'speed' && selectedClip ? (
              <div className="space-y-3.5">
                <h3 className="font-display text-sm font-bold text-zinc-100">
                  {isAr ? `السرعة والعكس (${selectedClip.label})` : `Speed & Reverse (${selectedClip.label})`}
                </h3>

                <div className="grid grid-cols-4 gap-1.5">
                  {[0.5, 1, 1.5, 2].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() =>
                        commitProjectChange((p) => setClipSpeed(p, selectedClip.id, spd))
                      }
                      className={`min-h-[42px] rounded-xl border font-mono text-xs font-bold cursor-pointer ${
                        Math.abs(selectedClip.speed - spd) < 0.05
                          ? 'border-amber-500 bg-amber-500 text-zinc-950'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>

                <SliderRow
                  label={isAr ? 'تخصيص السرعة' : 'Custom Speed'}
                  valueText={`${selectedClip.speed.toFixed(2)}x`}
                  min={25}
                  max={400}
                  value={Math.round(selectedClip.speed * 100)}
                  onChange={(v) =>
                    commitProjectChange((p) => setClipSpeed(p, selectedClip.id, v / 100))
                  }
                />

                <div className="space-y-1.5">
                  <div className="text-xs text-zinc-400">
                    {isAr ? 'منحنى السرعة (Speed Ramp):' : 'Speed Ramp Curve:'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'none', en: 'Linear 1x', ar: 'ثابت' },
                        { id: 'hero_slow', en: 'Hero Slow', ar: 'بطء سينمائي' },
                        { id: 'pulse_ramp', en: 'Pulse Boost', ar: 'نبض سريع' },
                        { id: 'bullet_ramp', en: 'Bullet Ramp', ar: 'رأس الرصاصة' },
                      ] as Array<{ id: EditSpeedRampPreset; en: string; ar: string }>
                    ).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() =>
                          commitProjectChange((p) => setClipSpeedRamp(p, selectedClip.id, r.id))
                        }
                        className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                          selectedClip.speedRamp === r.id
                            ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                        }`}
                      >
                        {isAr ? r.ar : r.en}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="toggle-reverse-btn"
                  onClick={() =>
                    commitProjectChange((p) => toggleClipReverse(p, selectedClip.id))
                  }
                  className={`w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold cursor-pointer ${
                    selectedClip.reversed
                      ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                      : 'border-zinc-700 bg-zinc-900 text-zinc-200'
                  }`}
                >
                  <ArrowLeftRight className="h-4 w-4" />
                  <span>
                    {selectedClip.reversed
                      ? isAr ? 'عكس المقطع مفعّل (Reverse ON)' : 'Reverse Clip ON'
                      : isAr ? 'عكس اتجاه المقطع (Reverse)' : 'Reverse Clip'}
                  </span>
                </button>
              </div>
            ) : null}

            {/* FX & Transitions Panel */}
            {activeTool === 'fx' ? (
              <div className="space-y-3">
                <h3 className="font-display text-sm font-bold text-zinc-100">
                  {isAr ? 'مؤثرات After Effects والانتقالات' : 'AE FX & Clip Transitions'}
                </h3>

                {selectedClip ? (
                  <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-2.5">
                    <div className="text-[11px] font-semibold text-zinc-300">
                      {isAr ? `الانتقال على ${selectedClip.label}:` : `Transition (${selectedClip.label}):`}
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {(
                        [
                          { id: 'none', en: 'None', ar: 'بدون' },
                          { id: 'crossfade', en: 'Fade', ar: 'Fade' },
                          { id: 'zoom_blur', en: 'Zoom', ar: 'Zoom' },
                          { id: 'wipe_left', en: 'Slide', ar: 'Slide' },
                          { id: 'flash', en: 'Flash', ar: 'Flash' },
                        ] as Array<{ id: EditTransitionType; en: string; ar: string }>
                      ).map((tr) => (
                        <button
                          key={tr.id}
                          type="button"
                          data-testid={`transition-btn-${tr.id}`}
                          onClick={() =>
                            commitProjectChange((p) => setClipTransition(p, selectedClip.id, tr.id))
                          }
                          className={`min-h-[38px] rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            selectedClip.transitionIn === tr.id
                              ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                              : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                          }`}
                        >
                          {isAr ? tr.ar : tr.en}
                        </button>
                      ))}
                    </div>
                    {selectedClip.transitionIn !== 'none' ? (
                      <div className="space-y-2 pt-1">
                        <SliderRow
                          label={isAr ? 'مدة الانتقال' : 'Transition Duration'}
                          valueText={`${selectedClip.transitionDurationSec.toFixed(2)}s`}
                          min={20}
                          max={150}
                          value={Math.round(selectedClip.transitionDurationSec * 100)}
                          onChange={(v) =>
                            commitProjectChange((p) =>
                              setClipTransition(p, selectedClip.id, selectedClip.transitionIn, v / 100),
                            )
                          }
                        />
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={transitionNameInput}
                            onChange={(e) => setTransitionNameInput(e.target.value)}
                            placeholder={isAr ? 'اسم الانتقال للحفظ' : 'Name to save'}
                            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
                          />
                          <button
                            type="button"
                            data-testid="save-fx-transition-btn"
                            onClick={() =>
                              void handleSaveTransitionPreset({
                                name: transitionNameInput,
                                transitionType: selectedClip.transitionIn,
                                durationSec: selectedClip.transitionDurationSec,
                                flashBoost: project.fx.flashStrength > 0 ? project.fx.flashStrength : undefined,
                                zoomBoost: project.fx.zoomPulseStrength > 0 ? project.fx.zoomPulseStrength : undefined,
                              })
                            }
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-amber-500 px-2.5 text-[11px] font-bold text-zinc-950 hover:bg-amber-400 cursor-pointer"
                          >
                            <Bookmark className="h-3 w-3" />
                            <span>{isAr ? 'حفظ الانتقال' : 'Save'}</span>
                          </button>
                        </div>
                        {transitionSaveMsg ? (
                          <div className="text-[11px] text-emerald-300">{transitionSaveMsg}</div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Isolated Saved Transitions Library (Strictly Owned by Current User / Device) */}
                <div
                  data-testid="saved-transitions-library"
                  className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-200">
                    <span>
                      {isAr ? 'مكتبة انتقالاتك المحفوظة' : 'Your Saved Transitions'}
                    </span>
                    <span className="font-mono text-amber-400 tabular-nums">
                      {savedTransitions.length}
                    </span>
                  </div>
                  {savedTransitions.length === 0 ? (
                    <div className="text-[11px] text-zinc-500">
                      {isAr
                        ? 'لا توجد انتقالات محفوظة لهذا الحساب/الجهاز بعد.'
                        : 'No saved transitions for this account/device yet.'}
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {savedTransitions.map((preset) => (
                        <div
                          key={preset.id}
                          data-testid={`saved-transition-item-${preset.id}`}
                          className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-zinc-100">{preset.name}</div>
                            <div dir="ltr" className="font-mono text-[10px] text-zinc-400">
                              {preset.transitionType} · {preset.durationSec.toFixed(2)}s
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              data-testid={`apply-saved-transition-${preset.id}`}
                              onClick={() => {
                                if (!selectedClip) return;
                                commitProjectChange((p) =>
                                  applySavedTransitionToClip(p, selectedClip.id, preset),
                                );
                              }}
                              className="rounded-md bg-amber-500 px-2 py-1 text-[10px] font-bold text-zinc-950 hover:bg-amber-400 cursor-pointer"
                            >
                              {isAr ? 'تطبيق' : 'Apply'}
                            </button>
                            <button
                              type="button"
                              data-testid={`delete-saved-transition-${preset.id}`}
                              onClick={() => void handleDeleteSavedTransition(preset.id)}
                              className="rounded-md border border-zinc-700 p-1 text-zinc-400 hover:text-rose-400 cursor-pointer"
                              aria-label={`Delete transition ${preset.name}`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <SliderRow
                    label={isAr ? 'اهتزاز الكاميرا (Shake)' : 'Camera Shake'}
                    valueText={`${project.fx.shakeStrength}%`}
                    min={0}
                    max={100}
                    value={project.fx.shakeStrength}
                    onChange={(v) =>
                      commitProjectChange((p) => ({ ...p, fx: { ...p.fx, shakeStrength: v } }))
                    }
                  />
                  <SliderRow
                    label={isAr ? 'نبض التقريب (Zoom Pulse)' : 'Zoom Pulse'}
                    valueText={`${project.fx.zoomPulseStrength}%`}
                    min={0}
                    max={100}
                    value={project.fx.zoomPulseStrength}
                    onChange={(v) =>
                      commitProjectChange((p) => ({ ...p, fx: { ...p.fx, zoomPulseStrength: v } }))
                    }
                  />
                  <SliderRow
                    label={isAr ? 'فلاش (Flash)' : 'Flash'}
                    valueText={`${project.fx.flashStrength}%`}
                    min={0}
                    max={100}
                    value={project.fx.flashStrength}
                    onChange={(v) =>
                      commitProjectChange((p) => ({ ...p, fx: { ...p.fx, flashStrength: v } }))
                    }
                  />
                  <SliderRow
                    label={isAr ? 'ضبابية الحركة (Motion Blur)' : 'Motion Blur'}
                    valueText={`${project.fx.motionBlurAmount}%`}
                    min={0}
                    max={100}
                    value={project.fx.motionBlurAmount}
                    onChange={(v) =>
                      commitProjectChange((p) => ({ ...p, fx: { ...p.fx, motionBlurAmount: v } }))
                    }
                  />
                  <SliderRow
                    label={isAr ? 'توهج (Glow)' : 'AE Glow'}
                    valueText={`${project.fx.glowIntensity}%`}
                    min={0}
                    max={100}
                    value={project.fx.glowIntensity}
                    onChange={(v) =>
                      commitProjectChange((p) => ({ ...p, fx: { ...p.fx, glowIntensity: v } }))
                    }
                  />
                  <SliderRow
                    label={isAr ? 'تظليل الحواف (Vignette)' : 'Vignette'}
                    valueText={`${project.fx.vignetteAmount}%`}
                    min={0}
                    max={100}
                    value={project.fx.vignetteAmount}
                    onChange={(v) =>
                      commitProjectChange((p) => ({ ...p, fx: { ...p.fx, vignetteAmount: v } }))
                    }
                  />
                </div>

                {/* One-Tap Visual Looks (Cinema / Anime Crisp) */}
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-zinc-300">
                    {isAr ? 'اللمسة البصرية (Look Preset):' : 'Visual Look Preset:'}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'none', en: 'Natural', ar: 'طبيعي' },
                        { id: 'cinema', en: 'Cinema', ar: 'سينما' },
                        { id: 'anime', en: 'Anime Crisp', ar: 'أنمي حاد' },
                      ] as Array<{ id: EditStyleLook; en: string; ar: string }>
                    ).map((lk) => (
                      <button
                        key={lk.id}
                        type="button"
                        data-testid={`style-look-${lk.id}`}
                        onClick={() =>
                          commitProjectChange((p) => ({ ...p, fx: { ...p.fx, styleLook: lk.id } }))
                        }
                        className={`min-h-[36px] rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          (project.fx.styleLook || 'none') === lk.id
                            ? 'border-amber-500 bg-amber-500 text-zinc-950'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                        }`}
                      >
                        {isAr ? lk.ar : lk.en}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Dedicated Topaz Detail, Sharpness & Face Clarity Panel (Runs FIRST before CC) */}
            {activeTool === 'topaz' ? (
              <div data-testid="topaz-detail-panel" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-zinc-100">
                      {isAr ? 'توباز: وضوح وتفاصيل والوجه' : 'Topaz Detail & Face Clarity'}
                    </h3>
                    <p className="text-[11px] text-zinc-400">
                      {isAr
                        ? 'يعمل قبل تعديل الألوان CC بمستويات متوازنة تمنع تجميد أو شمعية البشرة.'
                        : 'Applied BEFORE CC grading at organic, anti-plastic detail levels.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="topaz-detail-toggle-btn"
                    onClick={() =>
                      commitProjectChange((p) => ({
                        ...p,
                        topazDetail: {
                          ...(p.topazDetail || DEFAULT_EDIT_TOPAZ_DETAIL),
                          enabled: !(p.topazDetail?.enabled ?? false),
                        },
                      }))
                    }
                    className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer shrink-0 ${
                      topazCfg.enabled
                        ? 'border-amber-500 bg-amber-500 text-zinc-950'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-300'
                    }`}
                  >
                    {topazCfg.enabled ? 'Topaz ON' : 'Topaz OFF'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    data-testid="topaz-balanced-preset-btn"
                    onClick={() =>
                      commitProjectChange((p) => ({
                        ...p,
                        topazDetail: {
                          enabled: true,
                          detailPct: 45,
                          sharpenPct: 38,
                          faceClarityPct: 48,
                        },
                      }))
                    }
                    className="min-h-[36px] rounded-lg border border-amber-500/50 bg-amber-500/15 px-2.5 text-[11px] font-bold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                  >
                    {isAr ? 'إعداد متوازن 45%' : 'Balanced 45%'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      commitProjectChange((p) => ({
                        ...p,
                        topazDetail: { ...DEFAULT_EDIT_TOPAZ_DETAIL },
                      }))
                    }
                    className="min-h-[36px] rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-300 hover:border-zinc-700 cursor-pointer"
                  >
                    {isAr ? 'إيقاف (0%)' : 'Turn OFF (0%)'}
                  </button>
                </div>

                <div className="space-y-2.5">
                  <SliderRow
                    testId="topaz-detail-slider"
                    label={isAr ? 'وضوح التفاصيل (Detail)' : 'Structural Detail'}
                    valueText={`${topazCfg.detailPct}%`}
                    min={0}
                    max={100}
                    value={topazCfg.detailPct}
                    onChange={(v) =>
                      commitProjectChange((p) => ({
                        ...p,
                        topazDetail: {
                          ...(p.topazDetail || DEFAULT_EDIT_TOPAZ_DETAIL),
                          enabled: v > 0 ? true : (p.topazDetail?.enabled ?? false),
                          detailPct: v,
                        },
                      }))
                    }
                  />
                  <SliderRow
                    testId="topaz-sharpen-slider"
                    label={isAr ? 'حدة الحواف (Sharpness)' : 'Edge Sharpness'}
                    valueText={`${topazCfg.sharpenPct}%`}
                    min={0}
                    max={100}
                    value={topazCfg.sharpenPct}
                    onChange={(v) =>
                      commitProjectChange((p) => ({
                        ...p,
                        topazDetail: {
                          ...(p.topazDetail || DEFAULT_EDIT_TOPAZ_DETAIL),
                          enabled: v > 0 ? true : (p.topazDetail?.enabled ?? false),
                          sharpenPct: v,
                        },
                      }))
                    }
                  />
                  <SliderRow
                    testId="topaz-face-clarity-slider"
                    label={isAr ? 'نقاء الوجه الطبيعي (Face Clarity)' : 'Organic Face Clarity'}
                    valueText={`${topazCfg.faceClarityPct}%`}
                    min={0}
                    max={100}
                    value={topazCfg.faceClarityPct}
                    onChange={(v) =>
                      commitProjectChange((p) => ({
                        ...p,
                        topazDetail: {
                          ...(p.topazDetail || DEFAULT_EDIT_TOPAZ_DETAIL),
                          enabled: v > 0 ? true : (p.topazDetail?.enabled ?? false),
                          faceClarityPct: v,
                        },
                      }))
                    }
                  />
                </div>
              </div>
            ) : null}

            {/* Audio Mixer & Fades Panel */}
            {activeTool === 'audio' ? (
              <div data-testid="audio-panel" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-zinc-100">
                    {isAr ? 'التحكم الكامل بالصوت والتلاشي' : 'Master Audio & Fades'}
                  </h3>
                  <button
                    type="button"
                    data-testid="audio-master-mute-btn"
                    onClick={() =>
                      commitProjectChange((p) => ({
                        ...p,
                        audio: {
                          ...(p.audio || DEFAULT_EDIT_AUDIO),
                          masterMuted: !(p.audio?.masterMuted ?? false),
                        },
                      }))
                    }
                    className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
                      audioCfg.masterMuted
                        ? 'border-rose-500 bg-rose-500/20 text-rose-300'
                        : 'border-amber-500 bg-amber-500 text-zinc-950'
                    }`}
                  >
                    {audioCfg.masterMuted ? (isAr ? 'مكتوم Muted' : 'Muted') : (isAr ? 'الصوت مفعّل' : 'Sound ON')}
                  </button>
                </div>

                <SliderRow
                  testId="audio-master-volume-slider"
                  label={isAr ? 'مستوى الصوت الرئيسي' : 'Master Volume'}
                  valueText={`${audioCfg.masterVolumePct}%`}
                  min={0}
                  max={200}
                  value={audioCfg.masterVolumePct}
                  onChange={(v) =>
                    commitProjectChange((p) => ({
                      ...p,
                      audio: { ...(p.audio || DEFAULT_EDIT_AUDIO), masterVolumePct: v, masterMuted: v === 0 },
                    }))
                  }
                />
                <SliderRow
                  testId="audio-fade-in-slider"
                  label={isAr ? 'دخول صوت تدريجي (Fade In)' : 'Audio Fade In'}
                  valueText={`${audioCfg.fadeInSec.toFixed(1)}s`}
                  min={0}
                  max={30}
                  value={Math.round(audioCfg.fadeInSec * 10)}
                  onChange={(v) =>
                    commitProjectChange((p) => ({
                      ...p,
                      audio: { ...(p.audio || DEFAULT_EDIT_AUDIO), fadeInSec: Number((v / 10).toFixed(1)) },
                    }))
                  }
                />
                <SliderRow
                  testId="audio-fade-out-slider"
                  label={isAr ? 'خروج صوت تدريجي (Fade Out)' : 'Audio Fade Out'}
                  valueText={`${audioCfg.fadeOutSec.toFixed(1)}s`}
                  min={0}
                  max={30}
                  value={Math.round(audioCfg.fadeOutSec * 10)}
                  onChange={(v) =>
                    commitProjectChange((p) => ({
                      ...p,
                      audio: { ...(p.audio || DEFAULT_EDIT_AUDIO), fadeOutSec: Number((v / 10).toFixed(1)) },
                    }))
                  }
                />

                {selectedClip ? (
                  <button
                    type="button"
                    onClick={() =>
                      commitProjectChange((p) => ({
                        ...p,
                        clips: p.clips.map((c) =>
                          c.id === selectedClip.id ? { ...c, muted: !c.muted } : c,
                        ),
                      }))
                    }
                    className={`w-full min-h-[38px] rounded-xl border text-xs font-semibold cursor-pointer ${
                      selectedClip.muted
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-200'
                    }`}
                  >
                    {selectedClip.muted
                      ? isAr ? `صوت المقطع "${selectedClip.label}" مكتوم` : `Clip "${selectedClip.label}" Muted`
                      : isAr ? `كتم صوت المقطع "${selectedClip.label}" فقط` : `Mute Clip "${selectedClip.label}" Only`}
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Full Independent Color Correction (CC) Layer Panel */}
            {activeTool === 'cc' ? (
              <div data-testid="cc-panel" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-zinc-100">
                    {isAr ? 'ألوان CC المستقلة' : 'Independent Color CC'}
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="cc-import-file-btn"
                      onClick={() => ccInputRef.current?.click()}
                      className="min-h-[34px] rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-200 hover:border-amber-500/50 cursor-pointer"
                    >
                      {isAr ? 'استيراد CC' : 'Import CC'}
                    </button>
                    <input
                      ref={ccInputRef}
                      data-testid="cc-file-input"
                      type="file"
                      accept=".json,.xml,.aepx,.txt,.aep,.ffx"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        e.currentTarget.value = '';
                        void handleImportCcFile(f);
                      }}
                    />
                    <button
                      type="button"
                      data-testid="cc-toggle-btn"
                      onClick={() =>
                        commitProjectChange((p) => ({
                          ...p,
                          cc: { ...p.cc, ccEnabled: !p.cc.ccEnabled },
                        }))
                      }
                      className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-bold cursor-pointer ${
                        project.cc.ccEnabled
                          ? 'border-amber-500 bg-amber-500 text-zinc-950'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-300'
                      }`}
                    >
                      {project.cc.ccEnabled ? 'CC ON' : 'CC OFF'}
                    </button>
                  </div>
                </div>

                {ccImportMsg ? (
                  <div
                    data-testid="cc-import-message"
                    className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200"
                  >
                    {ccImportMsg}
                  </div>
                ) : null}

                {/* Quick CC Presets + Neutral 0 Reset */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {CC_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`cc-preset-${preset.id}`}
                      onClick={() =>
                        commitProjectChange((p) => applyCcPresetOnly(p, preset.cc))
                      }
                      className="min-h-[36px] rounded-lg border border-zinc-800 bg-zinc-900 px-2 text-[11px] font-semibold text-zinc-200 hover:border-amber-500/50 cursor-pointer truncate"
                    >
                      {isAr ? preset.labelAr : preset.labelEn}
                    </button>
                  ))}
                  <button
                    type="button"
                    data-testid="cc-reset-btn"
                    onClick={() => {
                      setCcImportMsg('');
                      commitProjectChange((p) => ({
                        ...p,
                        cc: { ...DEFAULT_EDIT_PROJECT.cc },
                      }));
                    }}
                    className="min-h-[36px] rounded-lg border border-zinc-800 bg-zinc-950 px-2 text-[11px] font-semibold text-zinc-400 hover:text-zinc-200 cursor-pointer"
                  >
                    {isAr ? 'إعادة لـ 0' : 'Reset 0'}
                  </button>
                </div>

                <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                  <SliderRow
                    testId="cc-slider-brightness"
                    label={isAr ? 'السطوع (Brightness)' : 'Brightness'}
                    valueText={`${project.cc.brightness}`}
                    min={-100}
                    max={100}
                    value={project.cc.brightness}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { brightness: v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-exposure"
                    label={isAr ? 'التعريض (Exposure)' : 'Exposure'}
                    valueText={`${project.cc.exposure}`}
                    min={-100}
                    max={100}
                    value={project.cc.exposure}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { exposure: v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-contrast"
                    label={isAr ? 'التباين (Contrast)' : 'Contrast'}
                    valueText={`${project.cc.contrast - 100}`}
                    min={-50}
                    max={50}
                    value={project.cc.contrast - 100}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { contrast: 100 + v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-saturation"
                    label={isAr ? 'التشبع (Saturation)' : 'Saturation'}
                    valueText={`${project.cc.saturation - 100}`}
                    min={-100}
                    max={100}
                    value={project.cc.saturation - 100}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { saturation: 100 + v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-highlights"
                    label={isAr ? 'الإضاءة (Highlights)' : 'Highlights'}
                    valueText={`${project.cc.highlights}`}
                    min={-100}
                    max={100}
                    value={project.cc.highlights}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { highlights: v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-shadows"
                    label={isAr ? 'الظلال (Shadows)' : 'Shadows'}
                    valueText={`${project.cc.shadows}`}
                    min={-100}
                    max={100}
                    value={project.cc.shadows}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { shadows: v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-temperature"
                    label={isAr ? 'الحرارة (Temp)' : 'Temperature'}
                    valueText={`${project.cc.temperature}`}
                    min={-50}
                    max={50}
                    value={project.cc.temperature}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { temperature: v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-sharpen"
                    label={isAr ? 'الحدة (Sharpen)' : 'Sharpen'}
                    valueText={`${project.cc.sharpen}`}
                    min={0}
                    max={100}
                    value={project.cc.sharpen}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { sharpen: v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-subtleGlow"
                    label={isAr ? 'Glow خفيف' : 'Subtle Glow'}
                    valueText={`${project.cc.subtleGlow}`}
                    min={0}
                    max={100}
                    value={project.cc.subtleGlow}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { subtleGlow: v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-coldCc"
                    label={isAr ? 'كولد CC (برودة نقية)' : 'Cold CC (Pure Cool)'}
                    valueText={`${project.cc.coldCc ?? 0}`}
                    min={0}
                    max={100}
                    value={project.cc.coldCc ?? 0}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { coldCc: v }))
                    }
                  />
                  <SliderRow
                    testId="cc-slider-lightStreaks"
                    label={isAr ? 'خطوط ضوء حساسة للضوء' : 'Light-Reactive Streaks'}
                    valueText={`${project.cc.lightStreaks ?? 0}`}
                    min={0}
                    max={100}
                    value={project.cc.lightStreaks ?? 0}
                    onChange={(v) =>
                      commitProjectChange((p) => applyCcPresetOnly(p, { lightStreaks: v }))
                    }
                  />
                </div>
              </div>
            ) : null}

            {/* Text, Stickers & MOGRT Panel */}
            {activeTool === 'text' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-zinc-100">
                    {isAr ? 'النصوص والملصقات و MOGRT' : 'Text, Stickers & MOGRT'}
                  </h3>
                  <button
                    type="button"
                    data-testid="add-text-overlay-btn"
                    onClick={() =>
                      commitProjectChange((p) => ({
                        ...p,
                        overlays: [
                          ...p.overlays,
                          {
                            id: `txt-${Date.now().toString(36).slice(-4)}`,
                            text: isAr ? 'عنوان مميز' : 'HERO TITLE',
                            startSec: Number(Math.max(0, playheadSec).toFixed(1)),
                            endSec: Number(Math.min(totalDurationSec, playheadSec + 3).toFixed(1)),
                            xPct: 50,
                            yPct: 78,
                            fontSizePx: 44,
                            colorHex: '#FFFFFF',
                          },
                        ],
                      }))
                    }
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-amber-500 px-3 text-xs font-bold text-zinc-950 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{isAr ? 'إضافة نص' : 'Add Text'}</span>
                  </button>
                </div>

                {/* One-Tap CapCut Stickers Strip */}
                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-300">
                    <span className="flex items-center gap-1">
                      <Smile className="h-3.5 w-3.5 text-amber-400" />
                      {isAr ? 'ملصقات متحركة (Stickers):' : 'Quick Stickers:'}
                    </span>
                    <span className="font-mono text-zinc-400">{project.stickers.length}</span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {QUICK_STICKER_CHOICES.map((st) => (
                      <button
                        key={st.label}
                        type="button"
                        data-testid={`add-sticker-${st.label.toLowerCase()}`}
                        onClick={() =>
                          commitProjectChange((p) =>
                            addStickerOverlay(p, {
                              emojiOrBadge: st.emoji,
                              label: st.label,
                              startSec: Number(Math.max(0, playheadSec).toFixed(1)),
                              endSec: Number(Math.min(totalDurationSec, Math.max(playheadSec + 3, 2.5)).toFixed(1)),
                              xPct: 50,
                              yPct: 24,
                              sizePx: 64,
                              rotationDeg: 0,
                              opacityPct: 100,
                            }),
                          )
                        }
                        className="min-h-[36px] rounded-lg border border-zinc-800 bg-zinc-900 text-base hover:border-amber-500/60 cursor-pointer"
                        title={st.label}
                      >
                        {st.emoji}
                      </button>
                    ))}
                  </div>
                  {project.stickers.length > 0 ? (
                    <div className="space-y-2 pt-1 border-t border-zinc-800 max-h-36 overflow-y-auto">
                      {project.stickers.map((stk) => (
                        <div key={stk.id} className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-2 space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-zinc-100">
                              {stk.emojiOrBadge} {stk.label || 'Sticker'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                commitProjectChange((p) => removeStickerOverlay(p, stk.id))
                              }
                              className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                              aria-label="Delete sticker"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <SliderRow
                            label={isAr ? 'حجم الملصق' : 'Size'}
                            valueText={`${stk.sizePx}px`}
                            min={28}
                            max={120}
                            value={stk.sizePx}
                            onChange={(v) =>
                              commitProjectChange((p) => updateStickerOverlay(p, stk.id, { sizePx: v }))
                            }
                          />
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>

                {aeReport && aeReport.mogrtControls.length > 0 ? (
                  <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                    <div className="text-[11px] font-bold text-amber-300">
                      {isAr ? 'عناصر تحكم قالب MOGRT المستخرجة:' : 'Extracted MOGRT Template Controls:'}
                    </div>
                    {aeReport.mogrtControls.map((ctrl) => (
                      <div key={ctrl.id} className="space-y-1 text-xs">
                        <label className="block text-[11px] text-zinc-300">{ctrl.label}</label>
                        {ctrl.type === 'text' ? (
                          <input
                            type="text"
                            value={String(ctrl.value)}
                            onChange={(e) =>
                              commitProjectChange((p) =>
                                applyMogrtControlToProject(p, ctrl.id, e.target.value),
                              )
                            }
                            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                          />
                        ) : ctrl.type === 'color' ? (
                          <input
                            type="color"
                            value={String(ctrl.value)}
                            onChange={(e) =>
                              commitProjectChange((p) =>
                                applyMogrtControlToProject(p, ctrl.id, e.target.value),
                              )
                            }
                            className="h-9 w-16 rounded border border-zinc-700 bg-zinc-950 cursor-pointer"
                          />
                        ) : ctrl.type === 'checkbox' ? (
                          <input
                            type="checkbox"
                            checked={Boolean(ctrl.value)}
                            onChange={(e) =>
                              commitProjectChange((p) =>
                                applyMogrtControlToProject(p, ctrl.id, e.target.checked),
                              )
                            }
                            className="h-4 w-4 accent-amber-500"
                          />
                        ) : (
                          <input
                            type="range"
                            min={ctrl.min ?? 0}
                            max={ctrl.max ?? 100}
                            value={Number(ctrl.value) || 0}
                            onChange={(e) =>
                              commitProjectChange((p) =>
                                applyMogrtControlToProject(p, ctrl.id, Number(e.target.value)),
                              )
                            }
                            className="w-full accent-amber-500"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {project.overlays.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      {isAr ? 'لا توجد نصوص مضافة بعد.' : 'No text overlays added yet.'}
                    </p>
                  ) : (
                    project.overlays.map((ov) => (
                      <div
                        key={ov.id}
                        className="rounded-xl border border-zinc-800 bg-zinc-950 p-2.5 space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={ov.text}
                            onChange={(e) =>
                              commitProjectChange((p) => ({
                                ...p,
                                overlays: p.overlays.map((item) =>
                                  item.id === ov.id ? { ...item, text: e.target.value } : item,
                                ),
                              }))
                            }
                            className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100"
                          />
                          <input
                            type="color"
                            value={ov.colorHex}
                            onChange={(e) =>
                              commitProjectChange((p) => ({
                                ...p,
                                overlays: p.overlays.map((item) =>
                                  item.id === ov.id ? { ...item, colorHex: e.target.value } : item,
                                ),
                              }))
                            }
                            className="h-8 w-9 rounded border border-zinc-800 bg-zinc-900 cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              commitProjectChange((p) => ({
                                ...p,
                                overlays: p.overlays.filter((item) => item.id !== ov.id),
                              }))
                            }
                            className="text-zinc-500 hover:text-rose-400 p-1 cursor-pointer"
                            aria-label="Delete overlay"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}

            {/* Export MP4 CFR Panel */}
            {activeTool === 'export' ? (
              <div className="space-y-3.5">
                <h3 className="font-display text-sm font-bold text-zinc-100">
                  {isAr ? 'تصدير MP4 متوافق وثابت الإطارات (CFR)' : 'Mobile-Compatible CFR MP4 Export'}
                </h3>

                <div className="space-y-1.5">
                  <div className="text-xs text-zinc-400">
                    {isAr ? 'معدل الإطارات الثابت (CFR):' : 'Constant Frame Rate Lock (CFR):'}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {([24, 30, 60] as Array<24 | 30 | 60>).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() =>
                          commitProjectChange((p) => ({ ...p, targetCfrFps: fps }))
                        }
                        className={`min-h-[42px] rounded-xl border font-mono text-xs font-bold cursor-pointer ${
                          project.targetCfrFps === fps
                            ? 'border-amber-500 bg-amber-500 text-zinc-950'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-300'
                        }`}
                      >
                        {fps} fps
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-300 space-y-1 font-mono tabular-nums">
                  <div>
                    H.264 Main L4.0 · yuv420p · AAC 44.1kHz
                  </div>
                  <div className="text-zinc-400">{filterPlan.videoFilterSummary}</div>
                </div>

                {errorMsg ? (
                  <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
                    {errorMsg}
                  </div>
                ) : null}

                <button
                  type="button"
                  data-testid="edit-export-btn"
                  disabled={isSubmitting || (activeJob ? isActiveCloudJobStatus(activeJob.status) : false)}
                  onClick={() => void handleStartCfrExport(false)}
                  className="w-full inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-zinc-950 hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Flame className="h-4 w-4" />
                  <span>
                    {isSubmitting
                      ? uploadPct > 0
                        ? `${uploadPct}%`
                        : isAr ? 'جارٍ التجهيز...' : 'Preparing...'
                      : isAr
                        ? `تصدير MP4 (${project.targetCfrFps}fps CFR)`
                        : `Export ${project.targetCfrFps}fps CFR MP4`}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="edit-local-phone-export-btn"
                  disabled={isSubmitting || (activeJob ? isActiveCloudJobStatus(activeJob.status) : false)}
                  onClick={() => void handleStartCfrExport(true)}
                  className="w-full inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-amber-500/50 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Sliders className="h-3.5 w-3.5" />
                  <span>
                    {isAr
                      ? 'تصدير محلي سريع على معالج الهاتف (بدون انتظار الرفع)'
                      : 'Fast Local Phone-Processor Export (Zero Upload)'}
                  </span>
                </button>

                <div
                  data-testid="phone-processor-pipeline-info"
                  className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-1.5 text-[11px] leading-relaxed text-zinc-400"
                >
                  <div className="font-semibold text-zinc-200">
                    {isAr
                      ? 'آلية المعالجة على معالج الهاتف (ترتيب ذكي بدون تعليق أو بهتان):'
                      : 'How Phone-Processor Pipeline Works (Ordered & Smooth):'}
                  </div>
                  <p>
                    {isAr
                      ? '١) سحب الإطار بدقة من الفيديو وإيقاف أي معالجة فور الإيقاف المؤقت لتوفير البطارية والذاكرة. ٢) توباز للتفاصيل والوجوه ثم فلاتر الـ CC الأساسية قبل الرسم. ٣) Cold CC وخطوط الضوء الحساسة للبياض ثم Glow خفيف والحدة فوق النتيجة النهائية بدون بهتان أو تقطيع للصوت.'
                      : '1) Captures decoded frame cleanly & pauses heavy work immediately when paused. 2) Runs Topaz detail first, then Base CC before drawImage. 3) Applies Cold CC + light-reactive streaks, Subtle Glow, and Sharpen on top with rich color & synced audio.'}
                  </p>
                </div>

                {onOpenCloudQueue ? (
                  <button
                    type="button"
                    onClick={onOpenCloudQueue}
                    className="w-full inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-xs font-semibold text-zinc-300 hover:border-amber-500/40 cursor-pointer"
                  >
                    <Cloud className="h-3.5 w-3.5 text-amber-400" />
                    <span>{t.navCloudQueue}</span>
                  </button>
                ) : null}

                <a
                  href="./topazedent-studio-standalone.html"
                  download="topazedent-studio-standalone.html"
                  data-testid="edit-download-singlefile-btn"
                  className="w-full inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isAr ? 'تنزيل ملف HTML متكامل واحد' : 'Download Single-File HTML App'}</span>
                </a>
              </div>
            ) : null}
          </div>
        </div>

        {/* Active Export Progress & Completed Output Card */}
        {activeJob ? (
          <div
            data-testid="edit-export-status-card"
            className="rounded-2xl border border-zinc-800 bg-[#111114] p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {jobDone ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                ) : (
                  <Sliders className="h-5 w-5 text-amber-400 animate-pulse" />
                )}
                <span className="text-sm font-bold text-zinc-100">
                  {activeJob.stageLabel}
                </span>
              </div>
              <span className="font-mono text-xs tabular-nums text-amber-400">
                {activeJob.progressPct}%
                {typeof activeJob.estimatedRemainingSec === 'number' && !jobDone && activeJob.status !== 'failed'
                  ? ` · ~${formatRemainingDuration(activeJob.estimatedRemainingSec)}`
                  : ''}
              </span>
            </div>

            {!jobDone && activeJob.status !== 'failed' ? (
              <div className="space-y-2">
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${Math.max(4, activeJob.progressPct)}%` }}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    data-testid="edit-cancel-job-btn"
                    onClick={() => void handleCancelEditExport()}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                    <span>{isAr ? 'إلغاء التصدير' : 'Cancel Export'}</span>
                  </button>
                </div>
              </div>
            ) : null}

            {jobDone && activeJob.outputVideo ? (
              <div className="space-y-4">
                <AiUpscalePreviewSlider
                  t={t}
                  beforeLabel={isAr ? 'قبل التعديل' : 'Original'}
                  afterLabel={isAr ? 'بعد المونتاج CFR' : 'Edited CFR MP4'}
                  beforeSrc={localExportBlobUrl ? activeVideoSrc : `/api/ai/jobs/${activeJob.id}/stream/input${previewTokenQ}`}
                  afterSrc={localExportBlobUrl || `/api/ai/jobs/${activeJob.id}/stream/output${previewTokenQ}`}
                  sharpenPercent={project.cc.ccEnabled ? project.cc.sharpen : 0}
                  isLivePreviewMode={false}
                />

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-300 font-mono tabular-nums">
                  <span>
                    {activeJob.outputVideo.width}×{activeJob.outputVideo.height} ·{' '}
                    {activeJob.outputVideo.fps}fps CFR · {formatBytes(activeJob.outputVideo.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void copyTextReliable(activeJob.editSummary || filterPlan.videoFilterSummary).then(
                        () => {
                          setCopiedSummary(true);
                          window.setTimeout(() => setCopiedSummary(false), 1800);
                        },
                      );
                    }}
                    className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  >
                    {copiedSummary ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{isAr ? 'نسخ الملخص' : 'Copy Spec'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <button
                    type="button"
                    data-testid="edit-download-mp4-btn"
                    disabled={isDownloading}
                    onClick={() => void handleDownloadExportedMp4()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-zinc-950 hover:bg-amber-400 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    <span>
                      {isDownloading
                        ? `${downloadPct}%`
                        : isAr ? 'تنزيل MP4' : 'Download MP4'}
                    </span>
                  </button>

                  {readyDownloadUrl ? (
                    <a
                      href={readyDownloadUrl}
                      download={sanitizeDownloadFileName(
                        activeJob.outputVideo?.fileName || `edit-${activeJob.id.slice(0, 8)}.mp4`,
                      )}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      <Download className="h-4 w-4" />
                      <span>{t.directBackupDownloadLabel}</span>
                    </a>
                  ) : null}

                  <button
                    type="button"
                    disabled={isPublishingReel || Boolean(publishedReelId)}
                    onClick={() => void handlePublishToReels()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 hover:border-amber-500/50 cursor-pointer"
                  >
                    <Film className="h-4 w-4 text-amber-400" />
                    <span>
                      {publishedReelId
                        ? isAr ? 'تم النشر في الريلز ✓' : 'Published ✓'
                        : isAr ? 'نشر في الريلز' : 'Publish Reel'}
                    </span>
                  </button>

                  {onHandoffToTopaz ? (
                    <button
                      type="button"
                      data-testid="handoff-to-topaz-btn"
                      onClick={() =>
                        onHandoffToTopaz({
                          jobId: activeJob.id,
                          jobToken: activeJob.jobToken || '',
                          fileName: activeJob.outputVideo?.fileName || 'edited.mp4',
                          previewUrl: `/api/ai/jobs/${activeJob.id}/stream/output${previewTokenQ}`,
                        })
                      }
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                    >
                      <Sliders className="h-4 w-4" />
                      <span>{isAr ? 'تحسين في توباز' : 'Enhance in Topaz'}</span>
                    </button>
                  ) : null}

                  {onHandoffToUltra10x ? (
                    <button
                      type="button"
                      data-testid="handoff-to-ultra-btn"
                      onClick={() =>
                        onHandoffToUltra10x({
                          jobId: activeJob.id,
                          jobToken: activeJob.jobToken || '',
                          fileName: activeJob.outputVideo?.fileName || 'edited.mp4',
                          previewUrl: `/api/ai/jobs/${activeJob.id}/stream/output${previewTokenQ}`,
                        })
                      }
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                    >
                      <Zap className="h-4 w-4" />
                      <span>{isAr ? 'إرسال لـ Ultra 10×' : 'Send to Ultra 10×'}</span>
                    </button>
                  ) : null}
                </div>

                {publishedReelId && onOpenReels ? (
                  <button
                    type="button"
                    onClick={onOpenReels}
                    className="text-xs font-semibold text-amber-400 hover:underline cursor-pointer"
                  >
                    {isAr ? 'فتح معرض الريلز الآن →' : 'Open Reels Showcase →'}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

interface SliderRowProps {
  testId?: string;
  label: string;
  valueText: string;
  min: number;
  max: number;
  value: number;
  onChange: (val: number) => void;
}

function SliderRow({
  testId,
  label,
  valueText,
  min,
  max,
  value,
  onChange,
}: SliderRowProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-300">{label}</span>
        <span dir="ltr" className="font-mono tabular-nums text-amber-400 font-semibold">
          {valueText}
        </span>
      </div>
      <input
        type="range"
        data-testid={testId}
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-amber-500 cursor-pointer"
      />
    </div>
  );
}
