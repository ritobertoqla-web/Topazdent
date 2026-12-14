import type {
  AiFileInspectionFoundItem,
  AiFileInspectionMissingItem,
  AiFileInspectionReport,
  EditStudioProject,
  EditTransitionType,
} from '../types/studio';
import { DEFAULT_EDIT_PROJECT, sanitizeEditStudioProject } from './editStudioEngine';

export const BINARY_AE_STOP_AI_MESSAGE_AR =
  'ملف After Effects ثنائي؛ يمكنك ضبط التأثير أو التراكب مباشرة من أدوات الغرفة وحفظه.';

export const EMPTY_UNREADABLE_FILE_MESSAGE_AR =
  'الملف فارغ أو لا يحتوي على نص واضح مقروء؛ بقي المشروع على الإعدادات الافتراضية دون تعديل.';

export type SupportedAiInspectField = AiFileInspectionFoundItem['field'];

interface FieldSpec {
  field: SupportedAiInspectField;
  labelAr: string;
  labelEn: string;
  defaultKept: string;
}

export const AI_INSPECT_FIELD_SPECS: readonly FieldSpec[] = [
  { field: 'brightness', labelAr: 'السطوع (Brightness)', labelEn: 'Brightness', defaultKept: '0 (افتراضي)' },
  { field: 'exposure', labelAr: 'التعريض (Exposure)', labelEn: 'Exposure', defaultKept: '0 (افتراضي)' },
  { field: 'contrast', labelAr: 'التباين (Contrast)', labelEn: 'Contrast', defaultKept: '0 (افتراضي 100%)' },
  { field: 'saturation', labelAr: 'التشبع اللوني (Saturation)', labelEn: 'Saturation', defaultKept: '0 (افتراضي 100%)' },
  { field: 'highlights', labelAr: 'الإضاءة (Highlights)', labelEn: 'Highlights', defaultKept: '0 (افتراضي)' },
  { field: 'shadows', labelAr: 'الظلال (Shadows)', labelEn: 'Shadows', defaultKept: '0 (افتراضي)' },
  { field: 'temperature', labelAr: 'حرارة اللون (Temperature)', labelEn: 'Color Temperature', defaultKept: '0 (افتراضي)' },
  { field: 'sharpen', labelAr: 'الحدة (Sharpen)', labelEn: 'Sharpen', defaultKept: '0 (افتراضي)' },
  { field: 'subtleGlow', labelAr: 'توهج خفيف (Subtle Glow)', labelEn: 'Subtle Glow', defaultKept: '0 (افتراضي)' },
  { field: 'speed', labelAr: 'سرعة التشغيل (Speed)', labelEn: 'Playback Speed', defaultKept: '1.0x (افتراضي)' },
  { field: 'reversed', labelAr: 'عكس الفيديو (Reverse)', labelEn: 'Reverse Playback', defaultKept: 'OFF (افتراضي)' },
  { field: 'transitionIn', labelAr: 'نوع الانتقال (Transition)', labelEn: 'Transition Type', defaultKept: 'none (افتراضي)' },
  { field: 'transitionDurationSec', labelAr: 'مدة الانتقال (Duration)', labelEn: 'Transition Duration', defaultKept: '0.40s (افتراضي)' },
  { field: 'glowIntensity', labelAr: 'التوهج (Glow)', labelEn: 'AE Glow', defaultKept: '0% (افتراضي)' },
  { field: 'motionBlurAmount', labelAr: 'ضبابية الحركة (Motion Blur)', labelEn: 'Motion Blur', defaultKept: '0% (افتراضي)' },
  { field: 'shakeStrength', labelAr: 'اهتزاز الكاميرا (Shake)', labelEn: 'Camera Shake', defaultKept: '0% (افتراضي)' },
  { field: 'vignetteAmount', labelAr: 'تظليل الحواف (Vignette)', labelEn: 'Vignette', defaultKept: '0% (افتراضي)' },
];

export interface ReadabilityCheckResult {
  readable: boolean;
  reason?: 'binary' | 'empty';
  message?: string;
}

/**
 * Checks strictly whether an uploaded file has readable plain text or is a binary/empty file.
 * Blocks .aep, .ffx, binary headers (RIFX/XFIR/ELF/etc.), NUL bytes, and unreadable byte streams BEFORE any AI call.
 */
export function assessFileTextReadability(
  fileName: string,
  rawText?: string,
  rawBytes?: Uint8Array,
): ReadabilityCheckResult {
  const lower = String(fileName || '').toLowerCase();

  if (rawBytes && rawBytes.length > 0) {
    const sample = rawBytes.subarray(0, Math.min(rawBytes.length, 4096));
    let nulOrCtrl = 0;
    for (let i = 0; i < sample.length; i++) {
      const b = sample[i];
      if (b === 0) {
        return { readable: false, reason: 'binary', message: BINARY_AE_STOP_AI_MESSAGE_AR };
      }
      if (b < 0x09 || (b > 0x0d && b < 0x20)) {
        nulOrCtrl++;
      }
    }
    if (nulOrCtrl / sample.length > 0.08) {
      return { readable: false, reason: 'binary', message: BINARY_AE_STOP_AI_MESSAGE_AR };
    }
  }

  const text = String(rawText ?? '');
  const trimmed = text.trim();

  if (lower.endsWith('.aep') || lower.endsWith('.ffx')) {
    const hasExplicitXmlOrJson =
      trimmed.startsWith('<?xml') ||
      trimmed.startsWith('<AfterEffectsProject') ||
      trimmed.startsWith('<Comp') ||
      trimmed.startsWith('{');
    if (!hasExplicitXmlOrJson) {
      return { readable: false, reason: 'binary', message: BINARY_AE_STOP_AI_MESSAGE_AR };
    }
  }

  if (!trimmed) {
    return { readable: false, reason: 'empty', message: EMPTY_UNREADABLE_FILE_MESSAGE_AR };
  }

  const head = text.slice(0, 4096);
  if (head.startsWith('RIFX') || head.startsWith('XFIR')) {
    return { readable: false, reason: 'binary', message: BINARY_AE_STOP_AI_MESSAGE_AR };
  }

  let badChars = 0;
  for (let i = 0; i < head.length; i++) {
    const code = head.charCodeAt(i);
    if (code === 0 || code === 0xfffd || (code < 0x20 && code !== 9 && code !== 10 && code !== 13)) {
      badChars++;
    }
  }
  if (badChars / head.length > 0.06) {
    return { readable: false, reason: 'binary', message: BINARY_AE_STOP_AI_MESSAGE_AR };
  }

  return { readable: true };
}

export interface RawAiCandidateItem {
  field: string;
  extractedValue: string;
  evidenceQuote: string;
}

function normalizeForMatch(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

function stripPunctuationForMatch(s: string): string {
  return s
    .replace(/['"`<>()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function doesEvidenceExistInText(rawText: string, evidenceQuote: string): boolean {
  const normQuote = normalizeForMatch(evidenceQuote);
  if (normQuote.length < 2) return false;
  const normRaw = normalizeForMatch(rawText);
  if (normRaw.includes(normQuote)) return true;

  const cleanQuote = stripPunctuationForMatch(evidenceQuote);
  if (cleanQuote.length < 3) return false;
  return stripPunctuationForMatch(rawText).includes(cleanQuote);
}

function extractNumbersFromText(s: string): number[] {
  const m = s.match(/-?\d+(?:\.\d+)?/g);
  if (!m) return [];
  return m.map(Number).filter((n) => Number.isFinite(n));
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function parseTransitionAlias(rawVal: string): EditTransitionType | null {
  const l = rawVal.toLowerCase().trim();
  if (!l || l === 'none' || l === 'بدون') return null;
  if (l.includes('crossfade') || l.includes('fade') || l.includes('dissolve') || l.includes('تلاشي')) {
    return 'crossfade';
  }
  if (l.includes('zoom') || l.includes('زوم') || l.includes('تكبير')) {
    return 'zoom_blur';
  }
  if (l.includes('wipe') || l.includes('slide') || l.includes('انزلاق') || l.includes('سحب')) {
    return 'wipe_left';
  }
  if (l.includes('flash') || l.includes('فلاش') || l.includes('وميض')) {
    return 'flash';
  }
  return null;
}

function verifyNumericMatchesEvidence(
  field: SupportedAiInspectField,
  parsedNum: number,
  evidenceQuote: string,
): boolean {
  const quoteNums = extractNumbersFromText(evidenceQuote);
  if (quoteNums.length === 0) return false;

  return quoteNums.some((q) => {
    if (Math.abs(q - parsedNum) < 0.06) return true;
    // Normalized scale / multiplier representations: e.g. 1.25 -> 125 for contrast/saturation, or 1.2 -> +20 exposure
    if (field === 'contrast' || field === 'saturation') {
      if (Math.abs(100 + q - parsedNum) < 0.6) return true;
      if (q > 0 && q <= 3 && Math.abs(q * 100 - parsedNum) < 1.5) return true;
    }
    if (field === 'exposure') {
      if (Math.abs((q - 1) * 100 - parsedNum) < 1.5) return true;
      if (q > 50 && q <= 200 && Math.abs(q - 100 - parsedNum) < 1.5) return true;
    }
    if (field === 'speed' && q > 5 && Math.abs(100 / Math.abs(q) - parsedNum) < 0.06) {
      return true;
    }
    // Positive percentage vs signed temperature/contrast
    if (Math.abs(Math.abs(q) - Math.abs(parsedNum)) < 0.06) return true;
    return false;
  });
}

function validateAndNormalizeCandidate(
  rawText: string,
  candidate: RawAiCandidateItem,
): AiFileInspectionFoundItem | null {
  const spec = AI_INSPECT_FIELD_SPECS.find((s) => s.field === candidate.field);
  if (!spec) return null;

  const evidenceQuote = String(candidate.evidenceQuote || '').trim();
  const extractedValue = String(candidate.extractedValue ?? '').trim();
  if (!evidenceQuote || !extractedValue) return null;

  if (!doesEvidenceExistInText(rawText, evidenceQuote)) {
    return null;
  }

  const field = spec.field;

  if (field === 'reversed') {
    const valLower = extractedValue.toLowerCase();
    const evLower = evidenceQuote.toLowerCase();
    const hasNegStretch = /stretch\s*=\s*["']-\d+/i.test(evidenceQuote);
    const hasRevKeyword =
      evLower.includes('reverse') ||
      evLower.includes('عكس') ||
      evLower.includes('معكوس') ||
      evLower.includes('backward') ||
      hasNegStretch;
    if (!hasRevKeyword) return null;

    const isTrue =
      valLower === 'true' ||
      valLower === 'on' ||
      valLower === 'yes' ||
      valLower === 'نعم' ||
      valLower === 'مفعل' ||
      hasNegStretch;
    if (!isTrue) return null;

    return {
      field,
      labelAr: spec.labelAr,
      labelEn: spec.labelEn,
      extractedValue,
      numericOrBoolValue: true,
      evidenceQuote,
      appliedToCanvas: true,
    };
  }

  if (field === 'transitionIn') {
    const mapped =
      parseTransitionAlias(extractedValue) || parseTransitionAlias(evidenceQuote);
    if (!mapped) return null;
    // Also check evidenceQuote actually talks about a transition keyword
    const evHasCue = Boolean(parseTransitionAlias(evidenceQuote));
    if (!evHasCue) return null;

    return {
      field,
      labelAr: spec.labelAr,
      labelEn: spec.labelEn,
      extractedValue: mapped,
      numericOrBoolValue: mapped,
      evidenceQuote,
      appliedToCanvas: true,
    };
  }

  // Numeric fields
  const nums = extractNumbersFromText(extractedValue);
  if (nums.length === 0) return null;
  const rawNum = nums[0];

  if (!verifyNumericMatchesEvidence(field, rawNum, evidenceQuote)) {
    return null;
  }

  let clamped: number = rawNum;
  if (field === 'brightness' || field === 'exposure' || field === 'highlights' || field === 'shadows') {
    clamped = Math.round(clamp(rawNum, -100, 100));
  } else if (field === 'contrast') clamped = Math.round(clamp(rawNum, 50, 150));
  else if (field === 'saturation') clamped = Math.round(clamp(rawNum, 0, 200));
  else if (field === 'temperature') clamped = Math.round(clamp(rawNum, -50, 50));
  else if (
    field === 'sharpen' ||
    field === 'subtleGlow' ||
    field === 'glowIntensity' ||
    field === 'motionBlurAmount' ||
    field === 'shakeStrength' ||
    field === 'vignetteAmount'
  ) {
    clamped = Math.round(clamp(rawNum, 0, 100));
  } else if (field === 'speed') {
    clamped = Number(clamp(rawNum, 0.25, 4).toFixed(2));
  } else if (field === 'transitionDurationSec') {
    clamped = Number(clamp(rawNum, 0.2, 1.5).toFixed(2));
  }

  return {
    field,
    labelAr: spec.labelAr,
    labelEn: spec.labelEn,
    extractedValue: String(clamped),
    numericOrBoolValue: clamped,
    evidenceQuote,
    appliedToCanvas: true,
  };
}

function formatAppliedLabel(item: AiFileInspectionFoundItem): string {
  switch (item.field) {
    case 'brightness':
      return `السطوع (Brightness) → ${Number(item.numericOrBoolValue) > 0 ? `+${item.numericOrBoolValue}` : item.numericOrBoolValue}`;
    case 'exposure':
      return `التعريض (Exposure) → ${Number(item.numericOrBoolValue) > 0 ? `+${item.numericOrBoolValue}` : item.numericOrBoolValue}`;
    case 'contrast':
      return `التباين (Contrast) → ${item.numericOrBoolValue}%`;
    case 'saturation':
      return `التشبع (Saturation) → ${item.numericOrBoolValue}%`;
    case 'highlights':
      return `الإضاءة (Highlights) → ${Number(item.numericOrBoolValue) > 0 ? `+${item.numericOrBoolValue}` : item.numericOrBoolValue}`;
    case 'shadows':
      return `الظلال (Shadows) → ${Number(item.numericOrBoolValue) > 0 ? `+${item.numericOrBoolValue}` : item.numericOrBoolValue}`;
    case 'temperature':
      return `حرارة اللون (Temperature) → ${item.numericOrBoolValue}`;
    case 'sharpen':
      return `الحدة (Sharpen) → ${item.numericOrBoolValue}%`;
    case 'subtleGlow':
      return `توهج خفيف (Subtle Glow) → ${item.numericOrBoolValue}%`;
    case 'speed':
      return `السرعة (Speed) → ${item.numericOrBoolValue}x`;
    case 'reversed':
      return 'عكس التشغيل (Reverse) → مفعّل ON';
    case 'transitionIn':
      return `نوع الانتقال (Transition) → ${item.numericOrBoolValue}`;
    case 'transitionDurationSec':
      return `مدة الانتقال → ${item.numericOrBoolValue}s`;
    case 'glowIntensity':
      return `التوهج (Glow) → ${item.numericOrBoolValue}%`;
    case 'motionBlurAmount':
      return `ضبابية الحركة (Motion Blur) → ${item.numericOrBoolValue}%`;
    case 'shakeStrength':
      return `اهتزاز الكاميرا (Shake) → ${item.numericOrBoolValue}%`;
    case 'vignetteAmount':
      return `تظليل الحواف (Vignette) → ${item.numericOrBoolValue}%`;
  }
}

/**
 * Builds a strict, zero-fabrication AI inspection report.
 * Discards any AI output whose literal evidenceQuote & value cannot be verified inside rawText.
 */
export function buildVerifiedAiInspectionReport(params: {
  fileName: string;
  rawText: string;
  sourceByteLength: number;
  modelUsed: string;
  aiCandidates: RawAiCandidateItem[];
}): AiFileInspectionReport {
  const verifiedByField = new Map<SupportedAiInspectField, AiFileInspectionFoundItem>();

  for (const cand of params.aiCandidates) {
    if (!cand || typeof cand.field !== 'string') continue;
    const verified = validateAndNormalizeCandidate(params.rawText, cand);
    if (verified && !verifiedByField.has(verified.field)) {
      verifiedByField.set(verified.field, verified);
    }
  }

  const foundInText = Array.from(verifiedByField.values());
  const appliedToCanvas = foundInText.map(formatAppliedLabel);
  const notFoundInText: AiFileInspectionMissingItem[] = AI_INSPECT_FIELD_SPECS.filter(
    (s) => !verifiedByField.has(s.field),
  ).map((s) => ({
    field: s.field,
    labelAr: s.labelAr,
    labelEn: s.labelEn,
    defaultKept: s.defaultKept,
  }));

  return {
    status: 'completed',
    fileName: params.fileName,
    sourceByteLength: params.sourceByteLength,
    modelUsed: params.modelUsed,
    message:
      foundInText.length > 0
        ? `تم فحص النص عبر AI وتطبيق ${foundInText.length} قيمة صريحة فقط؛ وبقيت ${notFoundInText.length} خاصية غير مذكورة على وضعها الافتراضي.`
        : 'تم فحص النص عبر AI ولم يتم العثور على أي قيم تعديل صريحة؛ بقيت جميع الإعدادات على وضعها الافتراضي (100% أصلية).',
    foundInText,
    appliedToCanvas,
    notFoundInText,
    analyzedAt: Date.now(),
  };
}

/**
 * Applies verified AI inspection results onto an EditStudioProject.
 * Strictly resets unmentioned CC/FX/Speed/Reverse/Transition fields to defaults so ZERO unmentioned/stale values leak.
 */
export function applyAiInspectionToProject(
  baseProject: EditStudioProject,
  report: AiFileInspectionReport,
  options?: { preserveKeyframesAndOverlays?: boolean },
): EditStudioProject {
  const cleanClip0 = baseProject.clips[0] ?? DEFAULT_EDIT_PROJECT.clips[0];
  const preserveMeta = Boolean(options?.preserveKeyframesAndOverlays);

  if (report.status !== 'completed') {
    return sanitizeEditStudioProject({
      ...baseProject,
      aiInspectionReport: report,
    });
  }

  const nextCc = { ...DEFAULT_EDIT_PROJECT.cc };
  const nextFx = { ...DEFAULT_EDIT_PROJECT.fx };
  let speed = 1;
  let reversed = false;
  let transitionIn: EditTransitionType = 'none';
  let transitionDurationSec = 0.4;

  for (const item of report.foundInText) {
    if (item.field === 'brightness' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.brightness = item.numericOrBoolValue;
    } else if (item.field === 'exposure' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.exposure = item.numericOrBoolValue;
    } else if (item.field === 'contrast' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.contrast = item.numericOrBoolValue;
    } else if (item.field === 'saturation' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.saturation = item.numericOrBoolValue;
    } else if (item.field === 'highlights' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.highlights = item.numericOrBoolValue;
    } else if (item.field === 'shadows' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.shadows = item.numericOrBoolValue;
    } else if (item.field === 'temperature' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.temperature = item.numericOrBoolValue;
    } else if (item.field === 'sharpen' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.sharpen = item.numericOrBoolValue;
    } else if (item.field === 'subtleGlow' && typeof item.numericOrBoolValue === 'number') {
      nextCc.ccEnabled = true;
      nextCc.subtleGlow = item.numericOrBoolValue;
    } else if (item.field === 'speed' && typeof item.numericOrBoolValue === 'number') {
      speed = item.numericOrBoolValue;
    } else if (item.field === 'reversed' && item.numericOrBoolValue === true) {
      reversed = true;
    } else if (item.field === 'transitionIn' && typeof item.numericOrBoolValue === 'string') {
      transitionIn = item.numericOrBoolValue as EditTransitionType;
    } else if (item.field === 'transitionDurationSec' && typeof item.numericOrBoolValue === 'number') {
      transitionDurationSec = item.numericOrBoolValue;
    } else if (item.field === 'glowIntensity' && typeof item.numericOrBoolValue === 'number') {
      nextFx.glowIntensity = item.numericOrBoolValue;
    } else if (item.field === 'motionBlurAmount' && typeof item.numericOrBoolValue === 'number') {
      nextFx.motionBlurAmount = item.numericOrBoolValue;
    } else if (item.field === 'shakeStrength' && typeof item.numericOrBoolValue === 'number') {
      nextFx.shakeStrength = item.numericOrBoolValue;
    } else if (item.field === 'vignetteAmount' && typeof item.numericOrBoolValue === 'number') {
      nextFx.vignetteAmount = item.numericOrBoolValue;
    }
  }

  return sanitizeEditStudioProject({
    ...baseProject,
    clips: [
      {
        ...cleanClip0,
        speed,
        speedRamp: 'none',
        reversed,
        transitionIn,
        transitionDurationSec,
      },
      ...baseProject.clips.slice(1),
    ],
    keyframes: preserveMeta ? baseProject.keyframes : [...DEFAULT_EDIT_PROJECT.keyframes],
    overlays: preserveMeta ? baseProject.overlays : [],
    pipOverlays: baseProject.pipOverlays ?? [],
    stickers: baseProject.stickers ?? [],
    cc: nextCc,
    fx: nextFx,
    aiInspectionReport: report,
  });
}
