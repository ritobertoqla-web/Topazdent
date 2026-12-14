import type {
  AeDeepAnalysisReport,
  AeExtractedEntry,
  AeLayerSummary,
  EditColorCorrectionConfig,
  EditEasingType,
  EditFxConfig,
  EditKeyframe,
  EditStudioProject,
  EditTextOverlay,
  MogrtEditableControl,
} from '../types/studio';
import { DEFAULT_EDIT_PROJECT, sanitizeEditStudioProject } from './editStudioEngine';

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  attrRaw: string;
  text: string;
  lineNumber: number;
  children: XmlNode[];
}

export type FileReaderReadResult =
  | {
      kind: 'text';
      fileName: string;
      byteLength: number;
      rawText: string;
    }
  | {
      kind: 'binary';
      fileName: string;
      byteLength: number;
      bytes: Uint8Array;
    };

export const BINARY_UNSUPPORTED_MESSAGE_AR =
  'ملف After Effects ثنائي؛ يمكنك ضبط التأثير أو التراكب مباشرة من أدوات الغرفة وحفظه.';

export const NO_SUPPORTED_VALUES_MESSAGE_AR = 'لم يتم العثور على قيم مدعومة في الملف';

export function formatFirst16BytesHex(bytes: Uint8Array): string {
  if (bytes.length === 0) return '(0 bytes)';
  return Array.from(bytes.subarray(0, 16))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export function isBinaryAeExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.aep') || lower.endsWith('.ffx') || lower.endsWith('.mogrt');
}

/**
 * Reads an uploaded file strictly via browser FileReader:
 * - FileReader.readAsArrayBuffer(file) for .aep, .ffx, .mogrt
 * - FileReader.readAsText(file) for .aepx, .xml, .json, .txt
 */
export function readAeFileViaFileReader(file: File): Promise<FileReaderReadResult> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const useBinary = isBinaryAeExtension(file.name);
    reader.onerror = () => {
      reject(reader.error || new Error('FileReader failed to read file.'));
    };
    reader.onload = () => {
      if (useBinary) {
        const buf = reader.result instanceof ArrayBuffer ? reader.result : new ArrayBuffer(0);
        resolve({
          kind: 'binary',
          fileName: file.name,
          byteLength: file.size || buf.byteLength,
          bytes: new Uint8Array(buf),
        });
      } else {
        const rawText = typeof reader.result === 'string' ? reader.result : '';
        resolve({
          kind: 'text',
          fileName: file.name,
          byteLength: file.size || new TextEncoder().encode(rawText).byteLength,
          rawText,
        });
      }
    };
    if (useBinary) {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file);
    }
  });
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function parseXmlAttributes(attrRaw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrRaw)) !== null) {
    attrs[match[1]] = decodeXmlEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

function countLineAtOffset(text: string, offset: number): number {
  let line = 1;
  const max = Math.min(text.length, Math.max(0, offset));
  for (let i = 0; i < max; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function findJsonKeyLine(rawText: string, key: string): number {
  if (!rawText || !key) return 1;
  const lines = rawText.split(/\r?\n/);
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyPattern = new RegExp(`["']${escaped}["']\\s*:`);
  for (let i = 0; i < lines.length; i++) {
    if (keyPattern.test(lines[i])) return i + 1;
  }
  const plainIdx = lines.findIndex((l) => l.includes(key));
  return plainIdx >= 0 ? plainIdx + 1 : 1;
}

export function parseXmlDocument(xmlText: string): XmlNode | null {
  // Replace XML PIs, comments, and DOCTYPE with spaces while preserving newlines so line numbers stay exact
  const cleaned = String(xmlText || '')
    .replace(/^\uFEFF/, ' ')
    .replace(/<\?[\s\S]*?\?>/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/<!DOCTYPE[\s\S]*?>/gi, (m) => m.replace(/[^\n]/g, ' '));

  const root: XmlNode = {
    tag: '__root__',
    attrs: {},
    attrRaw: '',
    text: '',
    lineNumber: 1,
    children: [],
  };
  const stack: XmlNode[] = [root];

  const tokenRegex =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<\/([A-Za-z_][A-Za-z0-9_.:-]*)\s*>|<([A-Za-z_][A-Za-z0-9_.:-]*)(\s[^<>]*?)?(\/?)\s*>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    const top = stack[stack.length - 1];
    if (match[1] !== undefined) {
      top.text += match[1];
    } else if (match[2] !== undefined) {
      const closeTag = match[2];
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (match[3] !== undefined) {
      const tag = match[3];
      const attrStr = match[4] || '';
      const selfClosing = match[5] === '/';
      const node: XmlNode = {
        tag,
        attrs: parseXmlAttributes(attrStr),
        attrRaw: attrStr.trim(),
        text: '',
        lineNumber: countLineAtOffset(cleaned, match.index),
        children: [],
      };
      top.children.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
    } else if (match[6] !== undefined) {
      const txt = decodeXmlEntities(match[6]);
      if (txt.trim()) {
        top.text += (top.text ? ' ' : '') + txt.trim();
      }
    }
  }

  return root.children[0] ?? null;
}

function walkNodes(node: XmlNode | null, visitor: (n: XmlNode) => void): void {
  if (!node) return;
  visitor(node);
  for (const child of node.children) {
    walkNodes(child, visitor);
  }
}

function findFirstAttrOrChildText(
  node: XmlNode,
  keys: string[],
): { value: string; lineNumber: number } | undefined {
  for (const key of keys) {
    for (const [attrKey, attrVal] of Object.entries(node.attrs)) {
      if (attrKey.toLowerCase() === key.toLowerCase() && attrVal.trim()) {
        return { value: attrVal.trim(), lineNumber: node.lineNumber };
      }
    }
  }
  for (const child of node.children) {
    for (const key of keys) {
      if (child.tag.toLowerCase() === key.toLowerCase()) {
        const val = child.attrs.val || child.attrs.value || child.text;
        if (val && val.trim()) {
          return { value: val.trim(), lineNumber: child.lineNumber };
        }
      }
    }
  }
  return undefined;
}

function parseNumberList(raw: string | undefined): number[] {
  if (!raw) return [];
  const matches = raw.match(/-?\d+(?:\.\d+)?/g);
  if (!matches) return [];
  return matches.map((s) => Number(s)).filter((n) => Number.isFinite(n));
}

export function parseAeTimeToSeconds(
  raw: string | undefined,
  sourceFps: number,
  targetCfrFps: 24 | 30 | 60,
): number {
  const safeSrcFps = Number.isFinite(sourceFps) && sourceFps > 0 ? sourceFps : 30;
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 0;

  let seconds = 0;

  if (/^\d{1,2}:\d{2}:\d{2}[:;]\d{1,3}$/.test(trimmed)) {
    const parts = trimmed.split(/[:;]/).map(Number);
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / safeSrcFps;
  } else if (/^\d{1,2}:\d{2}[:;]\d{1,3}$/.test(trimmed)) {
    const parts = trimmed.split(/[:;]/).map(Number);
    seconds = parts[0] * 60 + parts[1] + parts[2] / safeSrcFps;
  } else if (/f$/i.test(trimmed)) {
    const frames = Number(trimmed.slice(0, -1));
    seconds = Number.isFinite(frames) ? frames / safeSrcFps : 0;
  } else if (/s$/i.test(trimmed)) {
    const sec = Number(trimmed.slice(0, -1));
    seconds = Number.isFinite(sec) ? sec : 0;
  } else {
    const num = Number(trimmed);
    if (Number.isFinite(num)) {
      seconds = num;
    }
  }

  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  return Number((Math.round(seconds * targetCfrFps) / targetCfrFps).toFixed(3));
}

function mapAeEasing(raw: string | undefined): EditEasingType {
  const lower = String(raw || '').toLowerCase();
  if (lower.includes('in_out') || lower.includes('inout') || lower.includes('easy')) {
    return 'ease_in_out';
  }
  if (lower.includes('easein') || lower.includes('ease_in') || lower === 'in') {
    return 'ease_in';
  }
  if (lower.includes('easeout') || lower.includes('ease_out') || lower === 'out') {
    return 'ease_out';
  }
  return 'linear';
}

function chooseNearestCfrFps(rawFps: number): 24 | 30 | 60 {
  if (!Number.isFinite(rawFps) || rawFps <= 0) return 30;
  if (rawFps <= 26) return 24;
  if (rawFps >= 48) return 60;
  return 30;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function buildSampleAepxPresetContent(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<AfterEffectsProject version="24.0">
  <Comp name="CapCut_AE_Hero_Motion" width="1080" height="1920" frameRate="30" duration="6.0">
    <Layer type="video" name="Hero_Subject_Clip" inPoint="0" outPoint="6.0" startTime="0" stretch="-100">
      <Transform>
        <Property name="Scale" matchName="ADBE Scale">
          <Keyframe time="00:00:00:00" value="100,100" easing="easyEase" />
          <Keyframe time="00:00:01:15" value="142,142" easing="easeInOut" />
          <Keyframe time="00:00:03:00" value="112,112" easing="easeOut" />
        </Property>
        <Property name="Position" matchName="ADBE Position">
          <Keyframe time="0" value="540,960" easing="linear" />
          <Keyframe time="1.5" value="585,910" easing="easeInOut" />
          <Keyframe time="3.0" value="540,960" easing="easeOut" />
        </Property>
        <Property name="Rotation" matchName="ADBE Rotate Z">
          <Keyframe time="0" value="0" easing="linear" />
          <Keyframe time="1.5" value="-6" easing="easeInOut" />
          <Keyframe time="3.0" value="0" easing="easeOut" />
        </Property>
        <Property name="Opacity" matchName="ADBE Opacity">
          <Keyframe time="0" value="95" easing="easeIn" />
          <Keyframe time="0.5" value="100" easing="linear" />
        </Property>
      </Transform>
      <Effects>
        <Effect name="Glow" matchName="ADBE Glo2">
          <Param name="Glow Intensity" value="42" />
        </Effect>
        <Effect name="Motion Blur" matchName="ADBE Motion Blur">
          <Param name="Shutter Angle" value="38" />
        </Effect>
        <Effect name="Camera Shake" matchName="S_Shake">
          <Param name="Amplitude" value="24" />
        </Effect>
      </Effects>
    </Layer>
    <Layer type="adjustment" name="Cinema_CC_Grade" inPoint="0" outPoint="6.0">
      <Effects>
        <Effect name="Exposure" matchName="ADBE Exposure2">
          <Param name="Exposure" value="14" />
        </Effect>
        <Effect name="Brightness &amp; Contrast" matchName="ADBE Brightness &amp; Contrast 2">
          <Param name="Contrast" value="116" />
        </Effect>
        <Effect name="Hue/Saturation" matchName="ADBE HUE SATURATION">
          <Param name="Saturation" value="112" />
        </Effect>
        <Effect name="Curves" matchName="ADBE CurvesCustom">
          <Param name="Strength" value="18" />
        </Effect>
        <Effect name="CC Vignette" matchName="CC Vignette">
          <Param name="Amount" value="28" />
        </Effect>
      </Effects>
    </Layer>
    <Layer type="text" name="Hero_Title_Text" inPoint="0.3" outPoint="4.5" text="ULTRA MOTION">
      <Transform>
        <Property name="Position" matchName="ADBE Position" value="540,1480" />
      </Transform>
      <Style fontSize="48" color="#FFFFFF" />
    </Layer>
  </Comp>
</AfterEffectsProject>`;
}

interface ParsedKfBucket {
  timeSec: number;
  scalePct?: number;
  panXPct?: number;
  panYPct?: number;
  rotationDeg?: number;
  opacityPct?: number;
  easing: EditEasingType;
}

function upsertBucket(
  buckets: Map<number, ParsedKfBucket>,
  timeSec: number,
  easing: EditEasingType,
): ParsedKfBucket {
  const key = Number(timeSec.toFixed(3));
  let b = buckets.get(key);
  if (!b) {
    b = { timeSec: key, easing };
    buckets.set(key, b);
  } else if (easing !== 'linear') {
    b.easing = easing;
  }
  return b;
}

function buildEmptyUnsupportedReport(params: {
  fileName: string;
  detectedFormat: AeDeepAnalysisReport['detectedFormat'];
  readMethod: AeDeepAnalysisReport['readMethod'];
  fileByteLength: number;
  rawSnippet: string;
  first16BytesHex?: string;
  baseProject?: Partial<EditStudioProject>;
  guidanceNote?: string;
  parseStatus?: AeDeepAnalysisReport['parseStatus'];
  binaryDetectedTags?: string[];
}): AeDeepAnalysisReport & { translatedProject: EditStudioProject } {
  const cleanProject = sanitizeEditStudioProject({ ...DEFAULT_EDIT_PROJECT, ...params.baseProject });
  const report: AeDeepAnalysisReport = {
    fileName: params.fileName,
    detectedFormat: params.detectedFormat,
    parseStatus: params.parseStatus ?? 'empty_or_unsupported',
    readMethod: params.readMethod,
    fileByteLength: params.fileByteLength,
    rawSnippet: params.rawSnippet,
    first16BytesHex: params.first16BytesHex,
    compName: cleanProject.projectName,
    compWidth: 0,
    compHeight: 0,
    sourceFps: 0,
    targetCfrFps: cleanProject.targetCfrFps,
    durationSec: 0,
    layersFoundCount: 0,
    keyframesFoundCount: 0,
    effectsFoundCount: 0,
    extractedLayers: [],
    extractedEntries: [],
    translatedProperties: [],
    mogrtControls: [],
    binaryDetectedTags: params.binaryDetectedTags ?? [],
    guidanceNote: params.guidanceNote ?? NO_SUPPORTED_VALUES_MESSAGE_AR,
  };
  cleanProject.importedAeReport = report;
  return { ...report, translatedProject: cleanProject };
}

function mapGenericTransitionName(raw: string): EditStudioProject['clips'][number]['transitionIn'] | null {
  const lower = raw.toLowerCase().trim();
  if (!lower || lower === 'none' || lower === 'بدون') return null;
  if (lower.includes('crossfade') || lower.includes('fade') || lower.includes('dissolve') || lower.includes('تلاشي')) {
    return 'crossfade';
  }
  if (lower.includes('zoom') || lower.includes('زوم') || lower.includes('تكبير')) {
    return 'zoom_blur';
  }
  if (lower.includes('wipe') || lower.includes('slide') || lower.includes('انزلاق') || lower.includes('سحب')) {
    return 'wipe_left';
  }
  if (lower.includes('flash') || lower.includes('فلاش') || lower.includes('وميض')) {
    return 'flash';
  }
  return null;
}

function applyRecognizedKeyValue(params: {
  rawKey: string;
  rawVal: string;
  lineNumber: number;
  tagOrKey: string;
  cc: EditColorCorrectionConfig;
  fx: EditFxConfig;
  clip0: EditStudioProject['clips'][number];
  extractedEntries: AeExtractedEntry[];
  translatedProperties: string[];
}): boolean {
  const k = params.rawKey.toLowerCase().replace(/[\s_-]+/g, '');
  const vStr = params.rawVal.trim();
  if (!vStr) return false;

  if (k === 'reverse' || k === 'reversed') {
    const lv = vStr.toLowerCase();
    if (lv === 'true' || lv === 'on' || lv === 'yes' || lv === '1' || lv === 'مفعل') {
      params.clip0.reversed = true;
      params.extractedEntries.push({
        tagOrKey: params.tagOrKey,
        lineNumber: params.lineNumber,
        literalValue: vStr,
        mappedTarget: 'Reverse ON',
      });
      params.translatedProperties.push('Reverse ON');
      return true;
    }
    return false;
  }

  if (k === 'transition' || k === 'transitionin' || k === 'transitiontype') {
    const mapped = mapGenericTransitionName(vStr);
    if (mapped) {
      params.clip0.transitionIn = mapped;
      params.extractedEntries.push({
        tagOrKey: params.tagOrKey,
        lineNumber: params.lineNumber,
        literalValue: vStr,
        mappedTarget: `Transition → ${mapped}`,
      });
      params.translatedProperties.push(`Transition → ${mapped}`);
      return true;
    }
    return false;
  }

  const nums = parseNumberList(vStr);
  if (nums.length === 0) return false;
  const num = nums[0];

  if (k === 'transitionduration' || k === 'transitiondurationsec') {
    params.clip0.transitionDurationSec = Number(clamp(num, 0.2, 1.5).toFixed(2));
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `Transition Duration → ${params.clip0.transitionDurationSec}s`,
    });
    params.translatedProperties.push(`Transition Duration → ${params.clip0.transitionDurationSec}s`);
    return true;
  }
  if (k === 'exposure' || k === 'brightness') {
    params.cc.ccEnabled = true;
    const val = k === 'brightness' && num > 0 && num <= 3 ? (num - 1) * 100 : num;
    params.cc.exposure = clamp(Math.round(val), -100, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Exposure → ${params.cc.exposure}`,
    });
    params.translatedProperties.push(`Exposure → ${params.cc.exposure}`);
    return true;
  }
  if (k === 'contrast') {
    params.cc.ccEnabled = true;
    const val = num > 0 && num <= 3 ? num * 100 : num < 50 ? 100 + num : num;
    params.cc.contrast = clamp(Math.round(val), 50, 150);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Contrast → ${params.cc.contrast}%`,
    });
    params.translatedProperties.push(`Contrast → ${params.cc.contrast}%`);
    return true;
  }
  if (k === 'saturation' || k === 'sat') {
    params.cc.ccEnabled = true;
    const val = num > 0 && num <= 3 ? num * 100 : num < 30 ? 100 + num : num;
    params.cc.saturation = clamp(Math.round(val), 0, 200);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Saturation → ${params.cc.saturation}%`,
    });
    params.translatedProperties.push(`Saturation → ${params.cc.saturation}%`);
    return true;
  }
  if (k === 'temperature' || k === 'warmth' || k === 'temp') {
    params.cc.ccEnabled = true;
    params.cc.temperature = clamp(Math.round(num), -50, 50);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Temperature → ${params.cc.temperature}`,
    });
    params.translatedProperties.push(`Temperature → ${params.cc.temperature}`);
    return true;
  }
  if (k === 'ccbrightness' || k === 'luminance') {
    params.cc.ccEnabled = true;
    params.cc.brightness = clamp(Math.round(num), -100, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Brightness → ${params.cc.brightness}`,
    });
    params.translatedProperties.push(`Brightness → ${params.cc.brightness}`);
    return true;
  }
  if (k === 'highlights' || k === 'highlight') {
    params.cc.ccEnabled = true;
    params.cc.highlights = clamp(Math.round(num), -100, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Highlights → ${params.cc.highlights}`,
    });
    params.translatedProperties.push(`Highlights → ${params.cc.highlights}`);
    return true;
  }
  if (k === 'shadows' || k === 'shadow') {
    params.cc.ccEnabled = true;
    params.cc.shadows = clamp(Math.round(num), -100, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Shadows → ${params.cc.shadows}`,
    });
    params.translatedProperties.push(`Shadows → ${params.cc.shadows}`);
    return true;
  }
  if (k === 'subtleglow' || k === 'ccglow' || k === 'softglow') {
    params.cc.ccEnabled = true;
    params.cc.subtleGlow = clamp(Math.round(num), 0, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Subtle Glow → ${params.cc.subtleGlow}%`,
    });
    params.translatedProperties.push(`Subtle Glow → ${params.cc.subtleGlow}%`);
    return true;
  }
  if (k === 'sharpen' || k === 'sharpness' || k === 'unsharp') {
    params.cc.ccEnabled = true;
    params.cc.sharpen = clamp(Math.round(num), 0, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `CC Sharpen → ${params.cc.sharpen}%`,
    });
    params.translatedProperties.push(`Sharpen → ${params.cc.sharpen}%`);
    return true;
  }
  if (k === 'speed' || k === 'speedfactor' || k === 'playbackspeed') {
    params.clip0.speed = Number(clamp(num, 0.25, 4).toFixed(2));
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `Speed → ${params.clip0.speed}x`,
    });
    params.translatedProperties.push(`Speed → ${params.clip0.speed}x`);
    return true;
  }
  if (k === 'glow' || k === 'glowintensity') {
    params.fx.glowIntensity = clamp(Math.round(num), 0, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `AE Glow → ${params.fx.glowIntensity}%`,
    });
    params.translatedProperties.push(`Glow → ${params.fx.glowIntensity}%`);
    return true;
  }
  if (k === 'motionblur' || k === 'motionbluramount' || k === 'shutterangle') {
    params.fx.motionBlurAmount = clamp(Math.round(num), 0, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `Motion Blur → ${params.fx.motionBlurAmount}%`,
    });
    params.translatedProperties.push(`Motion Blur → ${params.fx.motionBlurAmount}%`);
    return true;
  }
  if (k === 'shake' || k === 'shakestrength' || k === 'camerashake') {
    params.fx.shakeStrength = clamp(Math.round(num), 0, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `Camera Shake → ${params.fx.shakeStrength}%`,
    });
    params.translatedProperties.push(`Camera Shake → ${params.fx.shakeStrength}%`);
    return true;
  }
  if (k === 'flash' || k === 'flashstrength') {
    params.fx.flashStrength = clamp(Math.round(num), 0, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `Flash → ${params.fx.flashStrength}%`,
    });
    params.translatedProperties.push(`Flash → ${params.fx.flashStrength}%`);
    return true;
  }
  if (k === 'zoompulse' || k === 'zoompulsestrength') {
    params.fx.zoomPulseStrength = clamp(Math.round(num), 0, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `Zoom Pulse → ${params.fx.zoomPulseStrength}%`,
    });
    params.translatedProperties.push(`Zoom Pulse → ${params.fx.zoomPulseStrength}%`);
    return true;
  }
  if (k === 'vignette' || k === 'vignetteamount') {
    params.fx.vignetteAmount = clamp(Math.round(num), 0, 100);
    params.extractedEntries.push({
      tagOrKey: params.tagOrKey,
      lineNumber: params.lineNumber,
      literalValue: vStr,
      mappedTarget: `Vignette → ${params.fx.vignetteAmount}%`,
    });
    params.translatedProperties.push(`Vignette → ${params.fx.vignetteAmount}%`);
    return true;
  }

  return false;
}

function analyzeXmlAst(
  root: XmlNode,
  fileName: string,
  detectedFormat: 'aepx' | 'xml' | 'mogrt',
  meta: {
    rawText: string;
    readMethod: AeDeepAnalysisReport['readMethod'];
    fileByteLength: number;
    rawSnippet: string;
    first16BytesHex?: string;
  },
  baseProject?: Partial<EditStudioProject>,
): AeDeepAnalysisReport & { translatedProject: EditStudioProject } {
  let compNode: XmlNode | null = null;
  const layerNodes: XmlNode[] = [];
  const standalonePropsOrFx: XmlNode[] = [];

  walkNodes(root, (n) => {
    const tagLower = n.tag.toLowerCase();
    if (!compNode && (tagLower === 'comp' || tagLower === 'composition' || tagLower === 'compitem')) {
      compNode = n;
    }
    if (
      tagLower === 'layer' ||
      tagLower === 'avlayer' ||
      tagLower === 'textlayer' ||
      tagLower === 'adjustmentlayer' ||
      tagLower === 'shapelayer' ||
      tagLower === 'cameralayer'
    ) {
      layerNodes.push(n);
    }
    if (tagLower === 'property' || tagLower === 'prop' || tagLower === 'effect' || tagLower === 'fx') {
      standalonePropsOrFx.push(n);
    }
  });

  const foundComp = compNode as XmlNode | null;
  if (!foundComp && layerNodes.length === 0 && standalonePropsOrFx.length === 0) {
    // Fallback: inspect generic XML tags & attributes (e.g. Premiere/FCP/Preset/CC/Transition XML)
    const genericProject = sanitizeEditStudioProject({ ...DEFAULT_EDIT_PROJECT, ...baseProject });
    const clip0 = { ...genericProject.clips[0] };
    const cc = { ...genericProject.cc };
    const fx = { ...genericProject.fx };
    const extractedEntries: AeExtractedEntry[] = [];
    const translatedProperties: string[] = [];

    walkNodes(root, (n) => {
      for (const [ak, av] of Object.entries(n.attrs)) {
        applyRecognizedKeyValue({
          rawKey:
            ak === 'type' || ak === 'name'
              ? `${n.tag}`
              : ak === 'value' || ak === 'val'
                ? n.tag
                : ak,
          rawVal: av,
          lineNumber: n.lineNumber,
          tagOrKey: `<${n.tag} ${ak}="${av}">`,
          cc,
          fx,
          clip0,
          extractedEntries,
          translatedProperties,
        });
        if (n.tag.toLowerCase().includes('transition') && ak.toLowerCase() === 'duration') {
          applyRecognizedKeyValue({
            rawKey: 'transitionDurationSec',
            rawVal: av,
            lineNumber: n.lineNumber,
            tagOrKey: `<${n.tag} duration="${av}">`,
            cc,
            fx,
            clip0,
            extractedEntries,
            translatedProperties,
          });
        }
      }
      if (n.text && n.text.trim()) {
        applyRecognizedKeyValue({
          rawKey: n.tag,
          rawVal: n.text,
          lineNumber: n.lineNumber,
          tagOrKey: `<${n.tag}>`,
          cc,
          fx,
          clip0,
          extractedEntries,
          translatedProperties,
        });
      }
    });

    if (extractedEntries.length === 0) {
      return buildEmptyUnsupportedReport({
        fileName,
        detectedFormat,
        readMethod: meta.readMethod,
        fileByteLength: meta.fileByteLength,
        rawSnippet: meta.rawSnippet,
        first16BytesHex: meta.first16BytesHex,
        baseProject,
        guidanceNote: NO_SUPPORTED_VALUES_MESSAGE_AR,
      });
    }

    const translatedProject = sanitizeEditStudioProject({
      ...genericProject,
      clips: [clip0, ...genericProject.clips.slice(1)],
      cc,
      fx,
    });
    const report: AeDeepAnalysisReport = {
      fileName,
      detectedFormat,
      parseStatus: 'parsed_full',
      readMethod: meta.readMethod,
      fileByteLength: meta.fileByteLength,
      rawSnippet: meta.rawSnippet,
      fullExtractedText: meta.rawText,
      first16BytesHex: meta.first16BytesHex,
      compName: translatedProject.projectName,
      compWidth: 0,
      compHeight: 0,
      sourceFps: 0,
      targetCfrFps: translatedProject.targetCfrFps,
      durationSec: 0,
      layersFoundCount: 0,
      keyframesFoundCount: 0,
      effectsFoundCount: extractedEntries.length,
      extractedLayers: [],
      extractedEntries,
      translatedProperties: Array.from(new Set(translatedProperties)),
      mogrtControls: [],
      binaryDetectedTags: [],
    };
    translatedProject.importedAeReport = report;
    return { ...report, translatedProject };
  }

  const compTarget: XmlNode = foundComp || root;
  const compNameMatch = findFirstAttrOrChildText(compTarget, ['name', 'compName', 'string']);
  const compName =
    compNameMatch?.value || fileName.replace(/\.[^.]+$/, '') || 'After Effects Comp';

  const widthMatch = findFirstAttrOrChildText(compTarget, ['width', 'compWidth']);
  const heightMatch = findFirstAttrOrChildText(compTarget, ['height', 'compHeight']);
  const fpsMatch = findFirstAttrOrChildText(compTarget, ['frameRate', 'fps', 'rate']);
  const durMatch = findFirstAttrOrChildText(compTarget, ['duration', 'durationSec', 'outPoint']);

  const hasExplicitCompDims = Boolean(widthMatch && heightMatch);
  const compWidth = widthMatch ? clamp(Number(widthMatch.value) || 0, 240, 7680) : 0;
  const compHeight = heightMatch ? clamp(Number(heightMatch.value) || 0, 240, 7680) : 0;
  const rawFps = fpsMatch ? Number(fpsMatch.value) || 0 : 0;
  const targetCfrFps = rawFps > 0 ? chooseNearestCfrFps(rawFps) : baseProject?.targetCfrFps ?? 30;
  const safeSrcFpsForTime = rawFps > 0 ? rawFps : targetCfrFps;
  const normWidth = compWidth > 0 ? compWidth : 1080;
  const normHeight = compHeight > 0 ? compHeight : 1920;

  const compDurationSec = durMatch
    ? clamp(parseAeTimeToSeconds(durMatch.value, safeSrcFpsForTime, targetCfrFps), 0.5, 180)
    : baseProject?.clips?.[0]?.trimEndSec ?? DEFAULT_EDIT_PROJECT.clips[0].trimEndSec;

  const extractedEntries: AeExtractedEntry[] = [];
  const translatedProperties: string[] = [];

  if (foundComp) {
    if (widthMatch && heightMatch) {
      extractedEntries.push({
        tagOrKey: `<${foundComp.tag} width="${widthMatch.value}" height="${heightMatch.value}">`,
        lineNumber: foundComp.lineNumber,
        literalValue: `${widthMatch.value}×${heightMatch.value}`,
        mappedTarget: `Comp Size ${compWidth}×${compHeight}`,
      });
      translatedProperties.push(`Comp ${compWidth}×${compHeight}`);
    }
    if (fpsMatch && rawFps > 0) {
      extractedEntries.push({
        tagOrKey: `<${foundComp.tag} frameRate="${fpsMatch.value}">`,
        lineNumber: fpsMatch.lineNumber,
        literalValue: fpsMatch.value,
        mappedTarget: `FPS ${rawFps} → ${targetCfrFps}fps CFR`,
      });
      translatedProperties.push(`Frame Rate ${rawFps} → ${targetCfrFps}fps CFR`);
    }
    if (durMatch) {
      extractedEntries.push({
        tagOrKey: `<${foundComp.tag} duration="${durMatch.value}">`,
        lineNumber: foundComp.lineNumber,
        literalValue: durMatch.value,
        mappedTarget: `Duration ${compDurationSec}s`,
      });
    }
  }

  const kfBuckets = new Map<number, ParsedKfBucket>();
  const fx: EditFxConfig = { ...(baseProject?.fx ?? DEFAULT_EDIT_PROJECT.fx) };
  const cc: EditColorCorrectionConfig = {
    ...(baseProject?.cc ?? DEFAULT_EDIT_PROJECT.cc),
  };
  const overlays: EditTextOverlay[] = [];
  const extractedLayers: AeLayerSummary[] = [];

  let anyReverse = false;
  let hasExplicitSpeed = false;
  let globalSpeed = 1;
  let totalKfRead = 0;
  let totalEffectsRead = 0;

  const targetNodes = layerNodes.length > 0 ? layerNodes : [root];

  for (const layer of targetNodes) {
    const isRealLayer = layer !== root;
    const tagLower = layer.tag.toLowerCase();
    const rawType = (layer.attrs.type || tagLower).toLowerCase();
    let layerType: AeLayerSummary['layerType'] = 'video';
    if (rawType.includes('adjust')) layerType = 'adjustment';
    else if (rawType.includes('text')) layerType = 'text';
    else if (rawType.includes('camera') || rawType.includes('null')) layerType = 'null_camera';
    else if (rawType.includes('shape')) layerType = 'shape';

    const layerNameMatch = findFirstAttrOrChildText(layer, ['name', 'layerName']);
    const layerName = layerNameMatch?.value || `Layer ${extractedLayers.length + 1}`;
    const inMatch = findFirstAttrOrChildText(layer, ['inPoint', 'in']);
    const outMatch = findFirstAttrOrChildText(layer, ['outPoint', 'out']);
    const inSec = inMatch ? parseAeTimeToSeconds(inMatch.value, safeSrcFpsForTime, targetCfrFps) : 0;
    const outSecRaw = outMatch
      ? parseAeTimeToSeconds(outMatch.value, safeSrcFpsForTime, targetCfrFps)
      : compDurationSec;
    const outSec = outSecRaw > inSec ? outSecRaw : compDurationSec;

    const stretchMatch = findFirstAttrOrChildText(layer, ['stretch', 'timeStretch']);
    const stretchVal = stretchMatch ? Number(stretchMatch.value) : NaN;
    const revMatch = findFirstAttrOrChildText(layer, ['reverse', 'reversed']);
    const explicitReverse = String(revMatch?.value || '').toLowerCase() === 'true';
    let layerReversed = explicitReverse || (Number.isFinite(stretchVal) && stretchVal < 0);

    let layerSpeed = 1;
    if (Number.isFinite(stretchVal) && Math.abs(stretchVal) > 5) {
      const computedSpeed = clamp(Number((100 / Math.abs(stretchVal)).toFixed(2)), 0.25, 4);
      if (Math.abs(computedSpeed - 1) > 0.01) {
        layerSpeed = computedSpeed;
        hasExplicitSpeed = true;
      }
      if (stretchMatch && stretchVal < 0) {
        extractedEntries.push({
          tagOrKey: `<${layer.tag} name="${layerName}" stretch>`,
          lineNumber: stretchMatch.lineNumber,
          literalValue: `stretch="${stretchMatch.value}"`,
          mappedTarget: 'Clip Reverse ON',
        });
      }
    }

    const explicitSpeedMatch = findFirstAttrOrChildText(layer, ['speed', 'speedFactor']);
    const explicitSpeed = explicitSpeedMatch ? Number(explicitSpeedMatch.value) : NaN;
    if (Number.isFinite(explicitSpeed) && explicitSpeed > 0) {
      layerSpeed = clamp(explicitSpeed, 0.25, 4);
      hasExplicitSpeed = true;
      extractedEntries.push({
        tagOrKey: `<${layer.tag} speed>`,
        lineNumber: explicitSpeedMatch!.lineNumber,
        literalValue: explicitSpeedMatch!.value,
        mappedTarget: `Clip Speed → ${layerSpeed}x`,
      });
    }

    let layerKfCount = 0;
    const layerEffects: string[] = [];

    walkNodes(layer, (node) => {
      const nTag = node.tag.toLowerCase();
      if (nTag === 'property' || nTag === 'prop' || nTag === 'param') {
        const propNameRaw = node.attrs.matchName || node.attrs.name || node.attrs.id || '';
        const propName = propNameRaw.toLowerCase();

        if (propName.includes('time remap') || propName.includes('timeremap')) {
          const kfs = node.children.filter((c) => {
            const ct = c.tag.toLowerCase();
            return ct === 'keyframe' || ct === 'key' || ct === 'k';
          });
          if (kfs.length >= 2) {
            const firstRaw = kfs[0].attrs.value || kfs[0].attrs.v || kfs[0].text;
            const lastRaw =
              kfs[kfs.length - 1].attrs.value || kfs[kfs.length - 1].attrs.v || kfs[kfs.length - 1].text;
            const firstVal = parseNumberList(firstRaw)[0];
            const lastVal = parseNumberList(lastRaw)[0];
            if (Number.isFinite(firstVal) && Number.isFinite(lastVal) && lastVal < firstVal) {
              layerReversed = true;
              extractedEntries.push({
                tagOrKey: `<${node.tag} name="${propNameRaw}">`,
                lineNumber: node.lineNumber,
                literalValue: `${firstRaw} → ${lastRaw}`,
                mappedTarget: 'Time Remap → Reverse ON',
              });
            }
          }
        }

        const isScale = propName.includes('scale');
        const isPos = propName.includes('position');
        const isRot = propName.includes('rotat');
        const isOpacity = propName.includes('opacity') || propName.includes('alpha');
        const isVideoMotionLayer = layerType === 'video' || layerType === 'null_camera';

        if (isVideoMotionLayer && (isScale || isPos || isRot || isOpacity)) {
          const kfNodes = node.children.filter((c) => {
            const ct = c.tag.toLowerCase();
            return ct === 'keyframe' || ct === 'key' || ct === 'k';
          });

          const applyVal = (
            timeSec: number,
            rawTime: string,
            valStr: string | undefined,
            easingRaw: string | undefined,
            lineNum: number,
          ) => {
            const nums = parseNumberList(valStr);
            if (nums.length === 0) return;
            const easing = mapAeEasing(easingRaw);
            const bucket = upsertBucket(kfBuckets, timeSec, easing);
            layerKfCount += 1;
            totalKfRead += 1;

            if (isScale) {
              const avgScale = nums.length >= 2 ? (nums[0] + nums[1]) / 2 : nums[0];
              bucket.scalePct = clamp(Math.round(avgScale), 50, 300);
              extractedEntries.push({
                tagOrKey: `<${node.tag} name="${propNameRaw}">`,
                lineNumber: lineNum,
                literalValue: `t=${rawTime} val="${valStr}"`,
                mappedTarget: `Scale → ${bucket.scalePct}% @ ${timeSec}s`,
              });
            } else if (isPos && nums.length >= 2) {
              const px = ((nums[0] - normWidth / 2) / normWidth) * 100;
              const py = ((nums[1] - normHeight / 2) / normHeight) * 100;
              bucket.panXPct = clamp(Math.round(px), -45, 45);
              bucket.panYPct = clamp(Math.round(py), -45, 45);
              extractedEntries.push({
                tagOrKey: `<${node.tag} name="${propNameRaw}">`,
                lineNumber: lineNum,
                literalValue: `t=${rawTime} val="${valStr}"`,
                mappedTarget: `Pan → (${bucket.panXPct}%, ${bucket.panYPct}%) @ ${timeSec}s`,
              });
            } else if (isRot) {
              bucket.rotationDeg = clamp(Math.round(nums[0]), -180, 180);
              extractedEntries.push({
                tagOrKey: `<${node.tag} name="${propNameRaw}">`,
                lineNumber: lineNum,
                literalValue: `t=${rawTime} val="${valStr}"`,
                mappedTarget: `Rotation → ${bucket.rotationDeg}° @ ${timeSec}s`,
              });
            } else if (isOpacity) {
              bucket.opacityPct = clamp(Math.round(nums[0]), 0, 100);
              extractedEntries.push({
                tagOrKey: `<${node.tag} name="${propNameRaw}">`,
                lineNumber: lineNum,
                literalValue: `t=${rawTime} val="${valStr}"`,
                mappedTarget: `Opacity → ${bucket.opacityPct}% @ ${timeSec}s`,
              });
            }
          };

          if (kfNodes.length > 0) {
            for (const kf of kfNodes) {
              const rawTime =
                kf.attrs.time || kf.attrs.t || findFirstAttrOrChildText(kf, ['time', 't'])?.value || '0';
              const t = parseAeTimeToSeconds(rawTime, safeSrcFpsForTime, targetCfrFps);
              const val =
                kf.attrs.value || kf.attrs.v || findFirstAttrOrChildText(kf, ['value', 'v'])?.value || kf.text;
              const ease = kf.attrs.easing || kf.attrs.ease || findFirstAttrOrChildText(kf, ['easing'])?.value;
              applyVal(t, rawTime, val, ease, kf.lineNumber);
            }
          } else if (node.attrs.value || node.text) {
            applyVal(inSec, String(inSec), node.attrs.value || node.text, node.attrs.easing, node.lineNumber);
          }
        }
      }

      if (nTag === 'effect' || nTag === 'fx') {
        const effRaw = `${node.attrs.matchName || ''} ${node.attrs.name || ''}`.trim();
        const effLower = effRaw.toLowerCase();
        const effDisplay = node.attrs.name || node.attrs.matchName || 'AE Effect';
        layerEffects.push(effDisplay);
        totalEffectsRead += 1;

        let paramNode: XmlNode | undefined;
        let firstNumericParam: number | undefined;
        let rawParamValueStr = '';
        for (const ch of node.children) {
          const rawStr = ch.attrs.value || ch.attrs.v || ch.text;
          const nums = parseNumberList(rawStr);
          if (nums.length > 0) {
            paramNode = ch;
            firstNumericParam = nums[0];
            rawParamValueStr = `${ch.attrs.name || ch.tag}="${rawStr}"`;
            break;
          }
        }
        if (firstNumericParam === undefined) {
          const directRaw = node.attrs.value || node.attrs.strength;
          const direct = parseNumberList(directRaw);
          if (direct.length > 0) {
            firstNumericParam = direct[0];
            rawParamValueStr = `value="${directRaw}"`;
          }
        }

        const entryLine = paramNode?.lineNumber ?? node.lineNumber;
        if (firstNumericParam === undefined) {
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: '(لا توجد قيمة رقمية)',
            mappedTarget: 'Detected tag only (no numeric parameter in file)',
          });
          return;
        }

        if (effLower.includes('glo') || effLower.includes('glow')) {
          fx.glowIntensity = clamp(Math.round(firstNumericParam), 0, 100);
          translatedProperties.push(`${effDisplay} → Glow ${fx.glowIntensity}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `AE Glow → ${fx.glowIntensity}%`,
          });
        } else if (effLower.includes('motion blur') || effLower.includes('motionblur')) {
          fx.motionBlurAmount = clamp(Math.round(firstNumericParam), 0, 100);
          translatedProperties.push(`${effDisplay} → Motion Blur ${fx.motionBlurAmount}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `Motion Blur → ${fx.motionBlurAmount}%`,
          });
        } else if (effLower.includes('shake') || effLower.includes('wiggle')) {
          fx.shakeStrength = clamp(Math.round(firstNumericParam), 0, 100);
          translatedProperties.push(`${effDisplay} → Camera Shake ${fx.shakeStrength}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `Camera Shake → ${fx.shakeStrength}%`,
          });
        } else if (effLower.includes('flash') || effLower.includes('burst')) {
          fx.flashStrength = clamp(Math.round(firstNumericParam), 0, 100);
          translatedProperties.push(`${effDisplay} → Flash ${fx.flashStrength}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `Flash → ${fx.flashStrength}%`,
          });
        } else if (effLower.includes('vignette')) {
          fx.vignetteAmount = clamp(Math.round(firstNumericParam), 0, 100);
          translatedProperties.push(`${effDisplay} → Vignette ${fx.vignetteAmount}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `Vignette → ${fx.vignetteAmount}%`,
          });
        } else if (effLower.includes('exposure')) {
          cc.ccEnabled = true;
          cc.exposure = clamp(Math.round(firstNumericParam), -100, 100);
          translatedProperties.push(
            `${effDisplay} → Exposure ${cc.exposure > 0 ? `+${cc.exposure}` : cc.exposure}`,
          );
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `CC Exposure → ${cc.exposure}`,
          });
        } else if (effLower.includes('contrast') || effLower.includes('brightness')) {
          cc.ccEnabled = true;
          const v = firstNumericParam;
          cc.contrast = clamp(v < 50 ? 100 + Math.round(v) : Math.round(v), 50, 150);
          translatedProperties.push(`${effDisplay} → Contrast ${cc.contrast}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `CC Contrast → ${cc.contrast}%`,
          });
        } else if (effLower.includes('hue') || effLower.includes('saturation')) {
          cc.ccEnabled = true;
          const v = firstNumericParam;
          cc.saturation = clamp(v < 30 ? 100 + Math.round(v) : Math.round(v), 0, 200);
          translatedProperties.push(`${effDisplay} → Saturation ${cc.saturation}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `CC Saturation → ${cc.saturation}%`,
          });
        } else if (effLower.includes('curve')) {
          cc.ccEnabled = true;
          cc.contrast = clamp(Math.max(cc.contrast, 100 + Math.round(firstNumericParam)), 50, 150);
          translatedProperties.push(`${effDisplay} → Contrast ${cc.contrast}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `CC Curves Contrast → ${cc.contrast}%`,
          });
        } else if (effLower.includes('sharpen') || effLower.includes('unsharp')) {
          cc.ccEnabled = true;
          cc.sharpen = clamp(Math.round(firstNumericParam), 0, 100);
          translatedProperties.push(`${effDisplay} → Sharpen ${cc.sharpen}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `CC Sharpen → ${cc.sharpen}%`,
          });
        } else if (effLower.includes('optics') || effLower.includes('zoom')) {
          fx.zoomPulseStrength = clamp(Math.round(firstNumericParam), 0, 100);
          translatedProperties.push(`${effDisplay} → Zoom Pulse ${fx.zoomPulseStrength}%`);
          extractedEntries.push({
            tagOrKey: `<${node.tag} name="${effDisplay}">`,
            lineNumber: entryLine,
            literalValue: rawParamValueStr,
            mappedTarget: `Zoom Pulse → ${fx.zoomPulseStrength}%`,
          });
        }
      }
    });

    if (layerType === 'text') {
      const txtMatch = findFirstAttrOrChildText(layer, ['text', 'sourceText', 'content']);
      if (txtMatch?.value) {
        let styleColor = '#FFFFFF';
        let fontSizePx = 42;
        let textXPct = 50;
        let textYPct = 78;
        walkNodes(layer, (sn) => {
          const snTag = sn.tag.toLowerCase();
          if (snTag === 'style') {
            if (sn.attrs.color && /^#[0-9a-f]{3,8}$/i.test(sn.attrs.color)) {
              styleColor = sn.attrs.color;
            }
            if (sn.attrs.fontSize) {
              fontSizePx = clamp(Number(sn.attrs.fontSize) || 42, 18, 96);
            }
          } else if (snTag === 'property' || snTag === 'prop' || snTag === 'param') {
            const pName = (sn.attrs.matchName || sn.attrs.name || sn.attrs.id || '').toLowerCase();
            if (pName.includes('position')) {
              const firstKf = sn.children.find((c) => {
                const ct = c.tag.toLowerCase();
                return ct === 'keyframe' || ct === 'key' || ct === 'k';
              });
              const posRaw = firstKf
                ? firstKf.attrs.value || firstKf.attrs.v || firstKf.text
                : sn.attrs.value || sn.text;
              const nums = parseNumberList(posRaw);
              if (nums.length >= 2) {
                textXPct = clamp(Math.round((nums[0] / normWidth) * 100), 10, 90);
                textYPct = clamp(Math.round((nums[1] / normHeight) * 100), 10, 90);
              }
            }
          }
        });
        overlays.push({
          id: `ae-txt-${overlays.length + 1}`,
          text: txtMatch.value.slice(0, 60),
          startSec: Number(inSec.toFixed(2)),
          endSec: Number(Math.max(inSec + 0.5, outSec).toFixed(2)),
          xPct: textXPct,
          yPct: textYPct,
          fontSizePx,
          colorHex: styleColor,
        });
        translatedProperties.push(`Text Layer "${txtMatch.value.slice(0, 24)}"`);
        extractedEntries.push({
          tagOrKey: `<${layer.tag} name="${layerName}" text>`,
          lineNumber: txtMatch.lineNumber,
          literalValue: `"${txtMatch.value}" (${textXPct}%, ${textYPct}%)`,
          mappedTarget: `Text Overlay (${styleColor})`,
        });
      }
    }

    if (layerType === 'video' && isRealLayer) {
      if (layerReversed) {
        anyReverse = true;
        translatedProperties.push(`Layer "${layerName}" → Reverse`);
      }
      if (hasExplicitSpeed) {
        globalSpeed = layerSpeed;
        translatedProperties.push(`Layer "${layerName}" Speed → ${layerSpeed}x`);
      }
    }

    if (isRealLayer) {
      extractedLayers.push({
        name: layerName,
        layerType,
        inSec,
        outSec,
        reversed: layerReversed,
        speedFactor: layerSpeed,
        keyframesCount: layerKfCount,
        effects: layerEffects,
      });
    }
  }

  if (extractedEntries.length === 0 && extractedLayers.length === 0) {
    return buildEmptyUnsupportedReport({
      fileName,
      detectedFormat,
      readMethod: meta.readMethod,
      fileByteLength: meta.fileByteLength,
      rawSnippet: meta.rawSnippet,
      first16BytesHex: meta.first16BytesHex,
      baseProject,
      guidanceNote: NO_SUPPORTED_VALUES_MESSAGE_AR,
    });
  }

  const keyframes: EditKeyframe[] = Array.from(kfBuckets.values())
    .sort((a, b) => a.timeSec - b.timeSec)
    .map((b, idx) => ({
      id: `ae-kf-${idx + 1}`,
      timeSec: b.timeSec,
      scalePct: b.scalePct ?? 100,
      panXPct: b.panXPct ?? 0,
      panYPct: b.panYPct ?? 0,
      rotationDeg: b.rotationDeg ?? 0,
      opacityPct: b.opacityPct ?? 100,
      easing: b.easing,
    }));

  if (keyframes.length > 0) {
    translatedProperties.push(
      `Transform Motion → ${keyframes.length} Keyframe${keyframes.length > 1 ? 's' : ''} (CFR snapped)`,
    );
  }

  const aspectPreset = hasExplicitCompDims
    ? compHeight > compWidth * 1.25
      ? '9:16'
      : compWidth > compHeight * 1.25
        ? '16:9'
        : Math.abs(compWidth - compHeight) < 80
          ? '1:1'
          : 'original'
    : baseProject?.aspectPreset ?? DEFAULT_EDIT_PROJECT.aspectPreset;

  const baseClip = baseProject?.clips?.[0] ?? DEFAULT_EDIT_PROJECT.clips[0];
  const translatedProject = sanitizeEditStudioProject({
    ...baseProject,
    projectName: compName,
    targetCfrFps,
    aspectPreset,
    clips: [
      {
        ...baseClip,
        trimStartSec: 0,
        trimEndSec: Number(compDurationSec.toFixed(2)),
        speed: hasExplicitSpeed ? globalSpeed : baseClip.speed,
        reversed: anyReverse ? true : baseClip.reversed,
      },
      ...(baseProject?.clips && baseProject.clips.length > 1 ? baseProject.clips.slice(1) : []),
    ],
    keyframes: keyframes.length > 0 ? keyframes : baseProject?.keyframes ?? DEFAULT_EDIT_PROJECT.keyframes,
    fx,
    cc,
    overlays: overlays.length > 0 ? overlays : baseProject?.overlays ?? [],
  });

  const report: AeDeepAnalysisReport = {
    fileName,
    detectedFormat,
    parseStatus: 'parsed_full',
    readMethod: meta.readMethod,
    fileByteLength: meta.fileByteLength,
    rawSnippet: meta.rawSnippet,
    fullExtractedText: meta.rawText,
    first16BytesHex: meta.first16BytesHex,
    compName,
    compWidth: compWidth || 0,
    compHeight: compHeight || 0,
    sourceFps: rawFps || 0,
    targetCfrFps,
    durationSec: durMatch ? compDurationSec : 0,
    layersFoundCount: extractedLayers.length,
    keyframesFoundCount: totalKfRead,
    effectsFoundCount: totalEffectsRead,
    extractedLayers,
    extractedEntries,
    translatedProperties: Array.from(new Set(translatedProperties)),
    mogrtControls: [],
    binaryDetectedTags: [],
  };

  translatedProject.importedAeReport = report;
  return { ...report, translatedProject };
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([compressed as unknown as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  }
  const zlibMod = await import('node:zlib');
  const out = zlibMod.inflateRawSync(compressed);
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

export interface ExtractedZipEntry {
  name: string;
  data: Uint8Array;
}

export async function extractZipEntries(bytes: Uint8Array): Promise<ExtractedZipEntry[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const entries: ExtractedZipEntry[] = [];

  let eocdOffset = -1;
  const searchMin = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= searchMin; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset !== -1) {
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const cdEnd = Math.min(bytes.length, cdOffset + cdSize);
    let ptr = cdOffset;
    while (ptr + 46 <= cdEnd && view.getUint32(ptr, true) === 0x02014b50) {
      const compressionMethod = view.getUint16(ptr + 10, true);
      const compressedSize = view.getUint32(ptr + 20, true);
      const fileNameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);
      const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + fileNameLen));
      ptr += 46 + fileNameLen + extraLen + commentLen;

      if (name.endsWith('/') || localHeaderOffset + 30 > bytes.length) continue;
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;

      const lNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const dataEnd = Math.min(bytes.length, dataStart + compressedSize);
      const rawSlice = bytes.subarray(dataStart, dataEnd);

      try {
        if (compressionMethod === 0) {
          entries.push({ name, data: new Uint8Array(rawSlice) });
        } else if (compressionMethod === 8) {
          entries.push({ name, data: await inflateRawBytes(rawSlice) });
        }
      } catch {
        // Skip corrupt entry cleanly
      }
    }
    return entries;
  }

  let ptr = 0;
  while (ptr + 30 <= bytes.length && view.getUint32(ptr, true) === 0x04034b50) {
    const compressionMethod = view.getUint16(ptr + 8, true);
    const compressedSize = view.getUint32(ptr + 18, true);
    const nameLen = view.getUint16(ptr + 26, true);
    const extraLen = view.getUint16(ptr + 28, true);
    const name = decoder.decode(bytes.subarray(ptr + 30, ptr + 30 + nameLen));
    const dataStart = ptr + 30 + nameLen + extraLen;
    const dataEnd = Math.min(bytes.length, dataStart + compressedSize);
    const rawSlice = bytes.subarray(dataStart, dataEnd);
    ptr = dataEnd;

    if (name.endsWith('/')) continue;
    try {
      if (compressionMethod === 0) {
        entries.push({ name, data: new Uint8Array(rawSlice) });
      } else if (compressionMethod === 8) {
        entries.push({ name, data: await inflateRawBytes(rawSlice) });
      }
    } catch {
      // Skip corrupt entry
    }
  }

  return entries;
}

function rgbArrayToHex(val: unknown): string {
  if (typeof val === 'string' && /^#[0-9a-f]{6}$/i.test(val.trim())) {
    return val.trim().toUpperCase();
  }
  if (Array.isArray(val) && val.length >= 3) {
    const nums = val.slice(0, 3).map(Number);
    const isNormalized = nums.every((n) => n >= 0 && n <= 1.001);
    const scale = isNormalized ? 255 : 1;
    const hex = nums
      .map((n) => clamp(Math.round(n * scale), 0, 255).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    return `#${hex}`;
  }
  return '#FFFFFF';
}

function extractMogrtControlsFromDefinition(defJson: Record<string, unknown>): {
  controls: MogrtEditableControl[];
  compName?: string;
  compWidth?: number;
  compHeight?: number;
  fps?: number;
  durationSec?: number;
} {
  const controls: MogrtEditableControl[] = [];
  const rawControls = Array.isArray(defJson.clientControls)
    ? defJson.clientControls
    : Array.isArray(defJson.controls)
      ? defJson.controls
      : [];

  for (let i = 0; i < rawControls.length; i++) {
    const item = rawControls[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;

    const id = String(item.id || item.matchName || `mogrt-ctrl-${i + 1}`);
    const label = String(
      item.uiName || item.label || item.name || item.englishName || `Control ${i + 1}`,
    );
    const rawType = String(item.controlType || item.type || '').toLowerCase();
    const rawVal = item.value ?? item.defaultValue ?? item.textEditValue;

    if (rawType.includes('text') || (typeof rawVal === 'object' && rawVal && 'textEditValue' in rawVal)) {
      const textVal =
        typeof rawVal === 'object' && rawVal && 'textEditValue' in rawVal
          ? String((rawVal as { textEditValue?: unknown }).textEditValue ?? '')
          : String(rawVal ?? '');
      controls.push({
        id,
        label,
        type: 'text',
        value: textVal,
      });
    } else if (rawType.includes('color') || item.colorValue !== undefined) {
      controls.push({
        id,
        label,
        type: 'color',
        value: rgbArrayToHex(item.colorValue ?? rawVal),
      });
    } else if (rawType.includes('check') || typeof rawVal === 'boolean') {
      controls.push({
        id,
        label,
        type: 'checkbox',
        value: Boolean(rawVal),
      });
    } else if (rawType.includes('drop') || Array.isArray(item.options)) {
      const opts = Array.isArray(item.options) ? item.options.map(String) : [];
      controls.push({
        id,
        label,
        type: 'dropdown',
        value: String(rawVal ?? opts[0] ?? ''),
        options: opts,
      });
    } else if (rawVal !== undefined && Number.isFinite(Number(rawVal))) {
      controls.push({
        id,
        label,
        type: 'slider',
        value: Number(rawVal),
        min: Number.isFinite(Number(item.min)) ? Number(item.min) : -100,
        max: Number.isFinite(Number(item.max)) ? Number(item.max) : 200,
      });
    }
  }

  const sourceInfo = (defJson.sourceInfo as Record<string, unknown> | undefined) || {};
  const compWidth = Number(defJson.compWidth ?? sourceInfo.width);
  const compHeight = Number(defJson.compHeight ?? sourceInfo.height);
  const fps = Number(defJson.frameRate ?? sourceInfo.frameRate);
  const durationSec = Number(defJson.duration ?? defJson.durationSec ?? sourceInfo.duration);

  return {
    controls,
    compName: typeof defJson.name === 'string' ? defJson.name : undefined,
    compWidth: Number.isFinite(compWidth) ? compWidth : undefined,
    compHeight: Number.isFinite(compHeight) ? compHeight : undefined,
    fps: Number.isFinite(fps) ? fps : undefined,
    durationSec: Number.isFinite(durationSec) ? durationSec : undefined,
  };
}

function walkJsonEntries(
  obj: unknown,
  prefix: string,
  cb: (key: string, pathKey: string, val: string) => void,
): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => walkJsonEntries(item, `${prefix}[${idx}]`, cb));
    return;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const pathKey = prefix ? `${prefix}.${k}` : k;
    if (v === null || v === undefined) continue;
    if (typeof v === 'object') {
      walkJsonEntries(v, pathKey, cb);
    } else {
      cb(k, pathKey, String(v));
    }
  }
}

/**
 * Parses text-based After Effects / JSON / XML / Key-Value TXT files read directly via FileReader.readAsText(file).
 * Strictly zero fabrication: empty or unsupported files return 0 extracted properties and leave project untouched.
 */
export function parseAfterEffectsTextContent(
  fileName: string,
  rawText: string,
  byteLength?: number,
  baseProject?: Partial<EditStudioProject>,
): AeDeepAnalysisReport & { translatedProject: EditStudioProject } {
  const safeText = String(rawText ?? '');
  const actualBytes = byteLength ?? new TextEncoder().encode(safeText).byteLength;
  const rawSnippet = safeText.slice(0, 400);
  const lowerName = fileName.toLowerCase();
  const trimmedStart = safeText.trimStart();

  const defaultFormat: AeDeepAnalysisReport['detectedFormat'] = lowerName.endsWith('.xml')
    ? 'xml'
    : lowerName.endsWith('.json')
      ? 'json'
      : lowerName.endsWith('.txt')
        ? 'txt'
        : 'aepx';

  if (safeText.trim().length === 0) {
    return buildEmptyUnsupportedReport({
      fileName,
      detectedFormat: defaultFormat,
      readMethod: 'FileReader.readAsText',
      fileByteLength: actualBytes,
      rawSnippet: rawSnippet || '(ملف فارغ / 0 bytes)',
      baseProject,
      guidanceNote: NO_SUPPORTED_VALUES_MESSAGE_AR,
    });
  }

  // 1. Explicit XML / .aepx structure (even inside .txt if valid XML tags)
  const looksLikeXml =
    trimmedStart.startsWith('<?xml') ||
    trimmedStart.startsWith('<AfterEffectsProject') ||
    trimmedStart.startsWith('<Comp') ||
    ((lowerName.endsWith('.aepx') || lowerName.endsWith('.xml') || lowerName.endsWith('.txt')) &&
      trimmedStart.startsWith('<'));

  if (looksLikeXml) {
    const ast = parseXmlDocument(safeText);
    if (ast) {
      return analyzeXmlAst(
        ast,
        fileName,
        lowerName.endsWith('.xml') ? 'xml' : 'aepx',
        {
          rawText: safeText,
          readMethod: 'FileReader.readAsText',
          fileByteLength: actualBytes,
          rawSnippet,
        },
        baseProject,
      );
    }
  }

  // 2. Explicit JSON timeline or generic preset JSON
  if (lowerName.endsWith('.json') || trimmedStart.startsWith('{')) {
    try {
      const parsed = JSON.parse(safeText) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return buildEmptyUnsupportedReport({
          fileName,
          detectedFormat: 'json',
          readMethod: 'FileReader.readAsText',
          fileByteLength: actualBytes,
          rawSnippet,
          baseProject,
          guidanceNote: NO_SUPPORTED_VALUES_MESSAGE_AR,
        });
      }

      const extractedEntries: AeExtractedEntry[] = [];
      const translatedProperties: string[] = [];
      const recognizedKeys = [
        'projectName',
        'targetCfrFps',
        'aspectPreset',
        'clips',
        'keyframes',
        'fx',
        'cc',
        'overlays',
        'pipOverlays',
        'stickers',
      ] as const;

      const fxObj = parsed.fx && typeof parsed.fx === 'object' && !Array.isArray(parsed.fx)
        ? (parsed.fx as Record<string, unknown>)
        : null;
      const ccObj = parsed.cc && typeof parsed.cc === 'object' && !Array.isArray(parsed.cc)
        ? (parsed.cc as Record<string, unknown>)
        : null;
      const isStudioSchemaJson =
        Array.isArray(parsed.clips) ||
        Array.isArray(parsed.keyframes) ||
        Array.isArray(parsed.overlays) ||
        Array.isArray(parsed.pipOverlays) ||
        Array.isArray(parsed.stickers) ||
        Boolean(fxObj && ('glowIntensity' in fxObj || 'motionBlurAmount' in fxObj || 'flashStrength' in fxObj)) ||
        Boolean(ccObj && ('ccEnabled' in ccObj || 'vignette' in ccObj));

      if (isStudioSchemaJson) {
        for (const k of recognizedKeys) {
          if (k in parsed && parsed[k] !== undefined) {
            const valRaw = JSON.stringify(parsed[k]);
            extractedEntries.push({
              tagOrKey: `"${k}"`,
              lineNumber: findJsonKeyLine(safeText, k),
              literalValue: valRaw.length > 90 ? `${valRaw.slice(0, 90)}...` : valRaw,
              mappedTarget: `Studio ${k}`,
            });
            translatedProperties.push(`JSON "${k}"`);
          }
        }
      }

      let merged = sanitizeEditStudioProject({
        ...DEFAULT_EDIT_PROJECT,
        ...baseProject,
        ...(isStudioSchemaJson ? parsed : {}),
      });

      // Generic preset JSON (nested or flat, e.g. { color: { exposure: 14 }, transition: { type: "flash", duration: 0.55 } })
      if (!isStudioSchemaJson || extractedEntries.length === 0) {
        const clip0 = { ...merged.clips[0] };
        const cc = { ...merged.cc };
        const fx = { ...merged.fx };
        walkJsonEntries(parsed, '', (key, pathKey, val) => {
          const segments = pathKey.split('.');
          const parentSeg = segments.length >= 2 ? segments[segments.length - 2].toLowerCase() : '';
          const kl = key.toLowerCase().replace(/[\s_-]+/g, '');
          const mappedKey =
            (kl === 'type' || kl === 'name' || kl === 'value') && parentSeg.includes('transition')
              ? 'transitionType'
              : (kl === 'duration' || kl === 'durationsec') && parentSeg.includes('transition')
                ? 'transitionDurationSec'
                : key;

          applyRecognizedKeyValue({
            rawKey: mappedKey,
            rawVal: val,
            lineNumber: findJsonKeyLine(safeText, key),
            tagOrKey: `"${pathKey}"`,
            cc,
            fx,
            clip0,
            extractedEntries,
            translatedProperties,
          });
        });
        merged = sanitizeEditStudioProject({
          ...merged,
          clips: [clip0, ...merged.clips.slice(1)],
          cc,
          fx,
        });
      }

      if (extractedEntries.length === 0) {
        return buildEmptyUnsupportedReport({
          fileName,
          detectedFormat: 'json',
          readMethod: 'FileReader.readAsText',
          fileByteLength: actualBytes,
          rawSnippet,
          baseProject,
          guidanceNote: NO_SUPPORTED_VALUES_MESSAGE_AR,
        });
      }

      const report: AeDeepAnalysisReport = {
        fileName,
        detectedFormat: 'json',
        parseStatus: 'parsed_full',
        readMethod: 'FileReader.readAsText',
        fileByteLength: actualBytes,
        rawSnippet,
        fullExtractedText: safeText,
        compName: merged.projectName,
        compWidth: 0,
        compHeight: 0,
        sourceFps: merged.targetCfrFps,
        targetCfrFps: merged.targetCfrFps,
        durationSec: merged.clips.reduce((acc, c) => acc + (c.trimEndSec - c.trimStartSec), 0),
        layersFoundCount: merged.clips.length + merged.overlays.length + merged.pipOverlays.length,
        keyframesFoundCount: merged.keyframes.length,
        effectsFoundCount: Object.values(merged.fx).filter((v) => v > 0).length || extractedEntries.length,
        extractedLayers: [],
        extractedEntries,
        translatedProperties: Array.from(new Set(translatedProperties)),
        mogrtControls: [],
        binaryDetectedTags: [],
      };
      merged.importedAeReport = report;
      return { ...report, translatedProject: merged };
    } catch {
      return buildEmptyUnsupportedReport({
        fileName,
        detectedFormat: defaultFormat,
        readMethod: 'FileReader.readAsText',
        fileByteLength: actualBytes,
        rawSnippet,
        baseProject,
        guidanceNote: NO_SUPPORTED_VALUES_MESSAGE_AR,
      });
    }
  }

  // 3. Structured Plain TXT / Key-Value presets (e.g. "Saturation: 130", "Transition: zoom_blur", "Duration: 0.6s")
  const txtBase = sanitizeEditStudioProject({ ...DEFAULT_EDIT_PROJECT, ...baseProject });
  const txtClip0 = { ...txtBase.clips[0] };
  const txtCc = { ...txtBase.cc };
  const txtFx = { ...txtBase.fx };
  const txtExtracted: AeExtractedEntry[] = [];
  const txtTranslated: string[] = [];

  const lines = safeText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const kvMatch = line.match(/^([A-Za-z][A-Za-z0-9 _-]{1,36})\s*[:=]\s*(.+)$/);
    if (!kvMatch) continue;
    const rawKey = kvMatch[1].trim();
    const rawVal = kvMatch[2].trim();
    const normalizedKey = rawKey.toLowerCase().replace(/[\s_-]+/g, '');
    if (normalizedKey === 'duration' || normalizedKey === 'durationsec') {
      if (txtClip0.transitionIn !== 'none' || /transition/i.test(safeText)) {
        applyRecognizedKeyValue({
          rawKey: 'transitionDurationSec',
          rawVal,
          lineNumber: i + 1,
          tagOrKey: rawKey,
          cc: txtCc,
          fx: txtFx,
          clip0: txtClip0,
          extractedEntries: txtExtracted,
          translatedProperties: txtTranslated,
        });
        continue;
      }
    }
    applyRecognizedKeyValue({
      rawKey,
      rawVal,
      lineNumber: i + 1,
      tagOrKey: rawKey,
      cc: txtCc,
      fx: txtFx,
      clip0: txtClip0,
      extractedEntries: txtExtracted,
      translatedProperties: txtTranslated,
    });
  }

  if (txtExtracted.length > 0) {
    const txtProject = sanitizeEditStudioProject({
      ...txtBase,
      clips: [txtClip0, ...txtBase.clips.slice(1)],
      cc: txtCc,
      fx: txtFx,
    });
    const report: AeDeepAnalysisReport = {
      fileName,
      detectedFormat: defaultFormat,
      parseStatus: 'parsed_full',
      readMethod: 'FileReader.readAsText',
      fileByteLength: actualBytes,
      rawSnippet,
      fullExtractedText: safeText,
      compName: txtProject.projectName,
      compWidth: 0,
      compHeight: 0,
      sourceFps: txtProject.targetCfrFps,
      targetCfrFps: txtProject.targetCfrFps,
      durationSec: txtProject.clips.reduce((acc, c) => acc + (c.trimEndSec - c.trimStartSec), 0),
      layersFoundCount: txtProject.clips.length,
      keyframesFoundCount: 0,
      effectsFoundCount: txtExtracted.length,
      extractedLayers: [],
      extractedEntries: txtExtracted,
      translatedProperties: Array.from(new Set(txtTranslated)),
      mogrtControls: [],
      binaryDetectedTags: [],
    };
    txtProject.importedAeReport = report;
    return { ...report, translatedProject: txtProject };
  }

  // Plain TXT without explicit key-value editing entries -> 0 properties read, no guesses
  return buildEmptyUnsupportedReport({
    fileName,
    detectedFormat: defaultFormat,
    readMethod: 'FileReader.readAsText',
    fileByteLength: actualBytes,
    rawSnippet,
    baseProject,
    guidanceNote: NO_SUPPORTED_VALUES_MESSAGE_AR,
  });
}

/**
 * Parses binary files (.mogrt ZIP or locked .aep / .ffx) or raw byte buffers.
 * Binary .aep / .ffx files NEVER invent presets, CC values, transitions, or sliders.
 */
export async function parseAfterEffectsProjectFile(
  fileName: string,
  inputBytes: Uint8Array | ArrayBuffer,
  baseProject?: Partial<EditStudioProject>,
): Promise<AeDeepAnalysisReport & { translatedProject: EditStudioProject }> {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const lowerName = fileName.toLowerCase();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const first16Hex = formatFirst16BytesHex(bytes);

  // 1. Check .mogrt / ZIP archive
  const isZipHeader = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (lowerName.endsWith('.mogrt') || isZipHeader) {
    const entries = await extractZipEntries(bytes);
    const defEntry = entries.find((e) => e.name.toLowerCase().endsWith('definition.json'));
    const embeddedXmlEntries = entries.filter(
      (e) => e.name.toLowerCase().endsWith('.aepx') || e.name.toLowerCase().endsWith('.xml'),
    );
    const otherTextEntries = entries.filter((e) => {
      const n = e.name.toLowerCase();
      return (n.endsWith('.json') || n.endsWith('.txt')) && e !== defEntry;
    });

    const defJsonRaw = defEntry ? decoder.decode(defEntry.data) : '';
    const fullTextChunks: string[] = [];
    if (defJsonRaw) fullTextChunks.push(`--- definition.json ---\n${defJsonRaw}`);
    for (const xe of embeddedXmlEntries) {
      fullTextChunks.push(`--- ${xe.name} ---\n${decoder.decode(xe.data)}`);
    }
    for (const te of otherTextEntries.slice(0, 6)) {
      fullTextChunks.push(`--- ${te.name} ---\n${decoder.decode(te.data)}`);
    }
    const fullExtractedText = fullTextChunks.join('\n\n').slice(0, 120_000);

    const binaryHeaderSnippet = `ByteLength: ${bytes.byteLength} bytes\nHeader (16 bytes Hex): ${first16Hex}${
      defJsonRaw ? `\n--- definition.json ---\n${defJsonRaw.slice(0, 320)}` : ''
    }`;

    let project = sanitizeEditStudioProject({ ...DEFAULT_EDIT_PROJECT, ...baseProject });
    let mogrtControls: MogrtEditableControl[] = [];
    const extractedEntries: AeExtractedEntry[] = [];
    const translatedProperties: string[] = [];
    let compName = fileName.replace(/\.[^.]+$/, '');
    let compWidth = 0;
    let compHeight = 0;
    let sourceFps = 0;
    let durationSec = project.clips[0]?.trimEndSec ?? 6;

    for (const embeddedXml of embeddedXmlEntries) {
      const xmlText = decoder.decode(embeddedXml.data);
      const xmlAst = parseXmlDocument(xmlText);
      if (xmlAst) {
        const xmlRes = analyzeXmlAst(
          xmlAst,
          fileName,
          'mogrt',
          {
            rawText: xmlText,
            readMethod: 'FileReader.readAsArrayBuffer',
            fileByteLength: bytes.byteLength,
            rawSnippet: binaryHeaderSnippet,
            first16BytesHex: first16Hex,
          },
          project,
        );
        project = xmlRes.translatedProject;
        if (xmlRes.compName) compName = xmlRes.compName;
        if (xmlRes.compWidth) compWidth = xmlRes.compWidth;
        if (xmlRes.compHeight) compHeight = xmlRes.compHeight;
        if (xmlRes.sourceFps) sourceFps = xmlRes.sourceFps;
        if (xmlRes.durationSec) durationSec = xmlRes.durationSec;
        extractedEntries.push(...xmlRes.extractedEntries);
        translatedProperties.push(...xmlRes.translatedProperties);
      }
    }

    if (defEntry && defJsonRaw) {
      try {
        const parsedDef = JSON.parse(defJsonRaw) as Record<string, unknown>;
        const extracted = extractMogrtControlsFromDefinition(parsedDef);
        mogrtControls = extracted.controls;
        if (extracted.compName) {
          compName = extracted.compName;
          extractedEntries.push({
            tagOrKey: 'definition.json → "name"',
            lineNumber: findJsonKeyLine(defJsonRaw, 'name'),
            literalValue: extracted.compName,
            mappedTarget: 'MOGRT Comp Name',
          });
        }
        if (extracted.compWidth && extracted.compHeight) {
          compWidth = extracted.compWidth;
          compHeight = extracted.compHeight;
          extractedEntries.push({
            tagOrKey: 'definition.json → "compWidth" / "compHeight"',
            lineNumber: findJsonKeyLine(defJsonRaw, 'compWidth'),
            literalValue: `${extracted.compWidth}×${extracted.compHeight}`,
            mappedTarget: `MOGRT Size ${extracted.compWidth}×${extracted.compHeight}`,
          });
        } else {
          if (extracted.compWidth) compWidth = extracted.compWidth;
          if (extracted.compHeight) compHeight = extracted.compHeight;
        }
        if (extracted.fps) {
          sourceFps = extracted.fps;
          extractedEntries.push({
            tagOrKey: 'definition.json → "frameRate"',
            lineNumber: findJsonKeyLine(defJsonRaw, 'frameRate'),
            literalValue: String(extracted.fps),
            mappedTarget: `MOGRT FPS → ${chooseNearestCfrFps(extracted.fps)} CFR`,
          });
        }
        if (extracted.durationSec) durationSec = extracted.durationSec;

        const nextOverlays: EditTextOverlay[] = [...project.overlays];
        const nextCc = { ...project.cc };
        const nextFx = { ...project.fx };
        let primaryColorHex = '#FFFFFF';

        for (const ctrl of mogrtControls) {
          if (ctrl.type === 'color' && typeof ctrl.value === 'string') {
            primaryColorHex = ctrl.value;
          }
        }

        for (const ctrl of mogrtControls) {
          extractedEntries.push({
            tagOrKey: `definition.json → "${ctrl.label}" (${ctrl.type})`,
            lineNumber: findJsonKeyLine(defJsonRaw, ctrl.label),
            literalValue: String(ctrl.value),
            mappedTarget: `MOGRT Control (${ctrl.type})`,
          });

          if (ctrl.type === 'text' && typeof ctrl.value === 'string' && ctrl.value.trim()) {
            const existingIdx = nextOverlays.findIndex((o) => o.mogrtControlId === ctrl.id);
            const overlayItem: EditTextOverlay = {
              id: `mogrt-txt-${ctrl.id}`,
              text: ctrl.value.trim().slice(0, 60),
              startSec: 0,
              endSec: Math.max(2, Math.min(durationSec, 6)),
              xPct: 50,
              yPct: 76 - Math.min(nextOverlays.length, 3) * 12,
              fontSizePx: 42,
              colorHex: primaryColorHex,
              mogrtControlId: ctrl.id,
            };
            if (existingIdx >= 0) nextOverlays[existingIdx] = overlayItem;
            else nextOverlays.push(overlayItem);
            translatedProperties.push(`MOGRT Text "${ctrl.label}" → Overlay`);
          } else if (ctrl.type === 'slider' && typeof ctrl.value === 'number') {
            const lowerLbl = ctrl.label.toLowerCase();
            if (lowerLbl.includes('glow')) {
              nextFx.glowIntensity = clamp(Math.round(ctrl.value), 0, 100);
              translatedProperties.push(`MOGRT Slider "${ctrl.label}" → Glow ${nextFx.glowIntensity}%`);
            } else if (lowerLbl.includes('blur')) {
              nextFx.motionBlurAmount = clamp(Math.round(ctrl.value), 0, 100);
              translatedProperties.push(`MOGRT Slider "${ctrl.label}" → Motion Blur ${nextFx.motionBlurAmount}%`);
            } else if (lowerLbl.includes('expos')) {
              nextCc.ccEnabled = true;
              nextCc.exposure = clamp(Math.round(ctrl.value), -100, 100);
              translatedProperties.push(`MOGRT Slider "${ctrl.label}" → Exposure`);
            } else if (lowerLbl.includes('saturat')) {
              nextCc.ccEnabled = true;
              nextCc.saturation = clamp(Math.round(ctrl.value), 0, 200);
              translatedProperties.push(`MOGRT Slider "${ctrl.label}" → Saturation`);
            } else if (lowerLbl.includes('scale') || lowerLbl.includes('zoom')) {
              if (project.keyframes.length > 0) {
                project.keyframes[0] = {
                  ...project.keyframes[0],
                  scalePct: clamp(Math.round(ctrl.value), 50, 300),
                };
              }
              translatedProperties.push(`MOGRT Slider "${ctrl.label}" → Keyframe Zoom`);
            }
          }
        }

        project = sanitizeEditStudioProject({
          ...project,
          projectName: compName,
          targetCfrFps: sourceFps > 0 ? chooseNearestCfrFps(sourceFps) : project.targetCfrFps,
          overlays: nextOverlays,
          cc: nextCc,
          fx: nextFx,
        });
      } catch {
        // Ignore malformed definition.json safely
      }
    }

    const report: AeDeepAnalysisReport = {
      fileName,
      detectedFormat: 'mogrt',
      parseStatus: mogrtControls.length > 0 || extractedEntries.length > 0 ? 'parsed_mogrt' : 'empty_or_unsupported',
      readMethod: 'FileReader.readAsArrayBuffer',
      fileByteLength: bytes.byteLength,
      rawSnippet: binaryHeaderSnippet,
      fullExtractedText: fullExtractedText || undefined,
      first16BytesHex: first16Hex,
      compName,
      compWidth,
      compHeight,
      sourceFps,
      targetCfrFps: sourceFps > 0 ? chooseNearestCfrFps(sourceFps) : project.targetCfrFps,
      durationSec,
      layersFoundCount: extractedEntries.length > 0 ? Math.max(1, project.overlays.length) : 0,
      keyframesFoundCount: extractedEntries.length > 0 ? project.keyframes.length : 0,
      effectsFoundCount: mogrtControls.length,
      extractedLayers: [],
      extractedEntries,
      translatedProperties,
      mogrtControls,
      binaryDetectedTags: entries.slice(0, 12).map((e) => e.name),
      guidanceNote:
        mogrtControls.length === 0 && extractedEntries.length === 0 ? NO_SUPPORTED_VALUES_MESSAGE_AR : undefined,
    };

    project.importedAeReport = report;
    return { ...report, translatedProject: project };
  }

  // 2. If non-binary text file was passed via Uint8Array (e.g. unit tests or XML text), parse via text path
  if (!lowerName.endsWith('.aep') && !lowerName.endsWith('.ffx')) {
    return parseAfterEffectsTextContent(fileName, decoder.decode(bytes), bytes.byteLength, baseProject);
  }

  // 3. Check if an .aep/.ffx actually contains explicit plain UTF-8 XML structure
  const headSample = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 4096))).trimStart();
  const hasExplicitXml =
    headSample.startsWith('<?xml') || headSample.startsWith('<AfterEffectsProject');
  if (hasExplicitXml) {
    return parseAfterEffectsTextContent(fileName, decoder.decode(bytes), bytes.byteLength, baseProject);
  }

  // 4. STRICT BINARY LOCKED (.aep / .ffx): ZERO fabrication, ZERO presets, ZERO CC/transitions/numbers!
  const isFfx = lowerName.endsWith('.ffx');
  const rawBinaryProof = `ByteLength: ${bytes.byteLength} bytes\nHeader (16 bytes Hex): ${first16Hex}`;

  return buildEmptyUnsupportedReport({
    fileName,
    detectedFormat: isFfx ? 'ffx_binary' : 'aep_binary',
    parseStatus: 'binary_locked',
    readMethod: 'FileReader.readAsArrayBuffer',
    fileByteLength: bytes.byteLength,
    rawSnippet: rawBinaryProof,
    first16BytesHex: first16Hex,
    baseProject,
    guidanceNote: BINARY_UNSUPPORTED_MESSAGE_AR,
  });
}
