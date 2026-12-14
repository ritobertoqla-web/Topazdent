import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  BINARY_UNSUPPORTED_MESSAGE_AR,
  NO_SUPPORTED_VALUES_MESSAGE_AR,
  buildSampleAepxPresetContent,
  formatFirst16BytesHex,
  parseAeTimeToSeconds,
  parseAfterEffectsProjectFile,
  parseAfterEffectsTextContent,
} from './afterEffectsParser';
import { DEFAULT_EDIT_PROJECT } from './editStudioEngine';

function createStoredAndDeflatedZip(
  entries: Array<{ name: string; content: string; deflate?: boolean }>,
): Uint8Array {
  const chunks: Buffer[] = [];
  const centralRecords: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.from(entry.content, 'utf8');
    const useDeflate = Boolean(entry.deflate);
    const dataBuf = useDeflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = useDeflate ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(0, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    chunks.push(lfh, nameBuf, dataBuf);

    const cdfh = Buffer.alloc(46);
    cdfh.writeUInt32LE(0x02014b50, 0);
    cdfh.writeUInt16LE(20, 4);
    cdfh.writeUInt16LE(20, 6);
    cdfh.writeUInt16LE(0, 8);
    cdfh.writeUInt16LE(method, 10);
    cdfh.writeUInt16LE(0, 12);
    cdfh.writeUInt16LE(0, 14);
    cdfh.writeUInt32LE(0, 16);
    cdfh.writeUInt32LE(dataBuf.length, 20);
    cdfh.writeUInt32LE(rawBuf.length, 24);
    cdfh.writeUInt16LE(nameBuf.length, 28);
    cdfh.writeUInt16LE(0, 30);
    cdfh.writeUInt16LE(0, 32);
    cdfh.writeUInt16LE(0, 34);
    cdfh.writeUInt16LE(0, 36);
    cdfh.writeUInt32LE(0, 38);
    cdfh.writeUInt32LE(offset, 42);

    centralRecords.push(cdfh, nameBuf);
    offset += lfh.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralRecords);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...chunks, centralDir, eocd]));
}

test('parseAeTimeToSeconds converts AE timecodes and frame counts to CFR seconds', () => {
  assert.equal(parseAeTimeToSeconds('00:00:01:15', 30, 30), 1.5);
  assert.equal(parseAeTimeToSeconds('45f', 30, 30), 1.5);
  assert.equal(parseAeTimeToSeconds('2.5s', 24, 30), 2.5);
});

test('parseAfterEffectsTextContent parses .aepx verbatim with exact rawSnippet, line numbers, and zero spurious camera keyframes', () => {
  const xml = buildSampleAepxPresetContent();
  const res = parseAfterEffectsTextContent('CapCut_AE_Hero_Motion.aepx', xml);

  assert.equal(res.detectedFormat, 'aepx');
  assert.equal(res.parseStatus, 'parsed_full');
  assert.equal(res.readMethod, 'FileReader.readAsText');
  assert.equal(res.rawSnippet, xml.slice(0, 400));
  assert.equal(res.compWidth, 1080);
  assert.equal(res.compHeight, 1920);
  assert.equal(res.targetCfrFps, 30);
  assert.ok(res.extractedEntries.length >= 10);
  assert.ok(res.extractedEntries.every((e) => typeof e.lineNumber === 'number' && e.lineNumber > 0));

  assert.equal(res.translatedProject.clips[0].reversed, true);
  assert.equal(res.translatedProject.fx.glowIntensity, 42);
  assert.equal(res.translatedProject.fx.motionBlurAmount, 38);
  assert.equal(res.translatedProject.fx.shakeStrength, 24);
  assert.equal(res.translatedProject.cc.ccEnabled, true);
  assert.equal(res.translatedProject.cc.exposure, 14);
  assert.equal(res.translatedProject.cc.contrast, 118); // Curves Strength 18 -> 118 (not hardcoded 112)
  assert.equal(res.translatedProject.cc.saturation, 112);

  assert.equal(res.translatedProject.aspectPreset, '9:16');
  assert.ok(res.translatedProject.keyframes.some((k) => k.scalePct === 142 && k.easing === 'ease_in_out'));
  assert.ok(!res.translatedProject.keyframes.some((k) => Math.abs(k.timeSec - 0.3) < 0.01 && k.panYPct === 27));
  const titleOverlay = res.translatedProject.overlays.find((o) => o.text === 'ULTRA MOTION');
  assert.ok(titleOverlay);
  assert.equal(titleOverlay?.xPct, 50);
  assert.equal(titleOverlay?.yPct, 77);
});

test('parseAfterEffectsTextContent refuses to invent values on empty or unsupported XML/TXT files', () => {
  const emptyRes = parseAfterEffectsTextContent('empty.txt', '   \n ', 5, DEFAULT_EDIT_PROJECT);
  assert.equal(emptyRes.parseStatus, 'empty_or_unsupported');
  assert.equal(emptyRes.extractedEntries.length, 0);
  assert.equal(emptyRes.guidanceNote, NO_SUPPORTED_VALUES_MESSAGE_AR);
  assert.deepEqual(emptyRes.translatedProject.fx, DEFAULT_EDIT_PROJECT.fx);
  assert.deepEqual(emptyRes.translatedProject.cc, DEFAULT_EDIT_PROJECT.cc);

  const paramlessXml = `<?xml version="1.0"?><Comp name="NoValues"><Layer type="video" name="V1"><Effects><Effect name="Glow" matchName="ADBE Glo2" /></Effects></Layer></Comp>`;
  const noValRes = parseAfterEffectsTextContent('no_values.xml', paramlessXml, undefined, DEFAULT_EDIT_PROJECT);
  assert.equal(noValRes.translatedProject.fx.glowIntensity, 0); // NEVER fabricates 42!
  assert.equal(noValRes.translatedProject.cc.ccEnabled, false);
});

test('parseAfterEffectsProjectFile unzips .mogrt archive and extracts definition.json controls', async () => {
  const definitionJson = JSON.stringify({
    name: 'Neon Reel Title',
    compWidth: 1080,
    compHeight: 1920,
    frameRate: 60,
    duration: 5,
    clientControls: [
      {
        id: 'ctrl-title',
        uiName: 'Main Headline',
        controlType: 'text',
        value: { textEditValue: 'NEXT LEVEL EDIT' },
      },
      {
        id: 'ctrl-color',
        uiName: 'Accent Color',
        controlType: 'color',
        colorValue: [0.2, 0.85, 0.95],
      },
      {
        id: 'ctrl-glow',
        uiName: 'Glow Intensity',
        controlType: 'slider',
        value: 68,
        min: 0,
        max: 100,
      },
    ],
  });

  const mogrtBytes = createStoredAndDeflatedZip([
    { name: 'definition.json', content: definitionJson, deflate: true },
    { name: 'project.aepx', content: buildSampleAepxPresetContent(), deflate: false },
  ]);

  const res = await parseAfterEffectsProjectFile('neon_reel_title.mogrt', mogrtBytes);
  assert.equal(res.detectedFormat, 'mogrt');
  assert.equal(res.parseStatus, 'parsed_mogrt');
  assert.equal(res.targetCfrFps, 60);
  assert.equal(res.mogrtControls.length, 3);
  assert.equal(res.translatedProject.fx.glowIntensity, 68);
  assert.ok(res.translatedProject.overlays.some((o) => o.text === 'NEXT LEVEL EDIT'));
});

test('binary .aep and .ffx NEVER invent presets, CC, FX, or transitions and show exact 16-byte Hex + unsupported message', async () => {
  const header = Buffer.from('RIFX\x00\x01\x00\x00Egg!....ADBE Glo2\x00ADBE Motion Blur\x00S_Shake\x00', 'latin1');
  const res = await parseAfterEffectsProjectFile('hero_project.aep', new Uint8Array(header), DEFAULT_EDIT_PROJECT);

  assert.equal(res.detectedFormat, 'aep_binary');
  assert.equal(res.parseStatus, 'binary_locked');
  assert.equal(res.readMethod, 'FileReader.readAsArrayBuffer');
  assert.equal(res.fileByteLength, header.byteLength);
  assert.equal(res.first16BytesHex, formatFirst16BytesHex(new Uint8Array(header)));
  assert.equal(res.extractedEntries.length, 0);
  assert.equal(res.translatedProperties.length, 0);
  assert.equal(res.binaryDetectedTags.length, 0);
  assert.equal(res.guidanceNote, BINARY_UNSUPPORTED_MESSAGE_AR);

  // Strictly zero modifications to project state
  assert.deepEqual(res.translatedProject.fx, DEFAULT_EDIT_PROJECT.fx);
  assert.deepEqual(res.translatedProject.cc, DEFAULT_EDIT_PROJECT.cc);
  assert.deepEqual(res.translatedProject.clips, DEFAULT_EDIT_PROJECT.clips);
});

test('parseAfterEffectsTextContent parses generic XML, JSON, and key-value TXT presets without false zero while preserving strict zero-fabrication on prose', () => {
  const genericXml = `<Preset><Color saturation="132" contrast="116" temperature="12" /><Transition type="zoom_blur" duration="0.6" /><Motion shake="18" glow="35" /></Preset>`;
  const xmlRes = parseAfterEffectsTextContent('capcut_zoom.xml', genericXml);
  assert.equal(xmlRes.parseStatus, 'parsed_full');
  assert.ok(xmlRes.extractedEntries.length >= 5);
  assert.equal(xmlRes.translatedProject.cc.ccEnabled, true);
  assert.equal(xmlRes.translatedProject.cc.saturation, 132);
  assert.equal(xmlRes.translatedProject.cc.contrast, 116);
  assert.equal(xmlRes.translatedProject.cc.temperature, 12);
  assert.equal(xmlRes.translatedProject.clips[0].transitionIn, 'zoom_blur');
  assert.equal(xmlRes.translatedProject.clips[0].transitionDurationSec, 0.6);
  assert.equal(xmlRes.translatedProject.fx.shakeStrength, 18);
  assert.equal(xmlRes.translatedProject.fx.glowIntensity, 35);

  const jsonPreset = JSON.stringify({
    color: { exposure: 14, saturation: 128 },
    fx: { flash: 40, motionBlur: 25 },
    transition: { type: 'flash', duration: 0.55 },
    reverse: true,
    speed: 1.5,
  });
  const jsonRes = parseAfterEffectsTextContent('velocity_flash.json', jsonPreset);
  assert.equal(jsonRes.parseStatus, 'parsed_full');
  assert.ok(jsonRes.extractedEntries.length >= 6);
  assert.equal(jsonRes.translatedProject.cc.exposure, 14);
  assert.equal(jsonRes.translatedProject.cc.saturation, 128);
  assert.equal(jsonRes.translatedProject.fx.flashStrength, 40);
  assert.equal(jsonRes.translatedProject.fx.motionBlurAmount, 25);
  assert.equal(jsonRes.translatedProject.clips[0].transitionIn, 'flash');
  assert.equal(jsonRes.translatedProject.clips[0].transitionDurationSec, 0.55);
  assert.equal(jsonRes.translatedProject.clips[0].reversed, true);
  assert.equal(jsonRes.translatedProject.clips[0].speed, 1.5);

  const txtPreset = `brightness: 10\ncontrast: 120\ntransition: wipe\ntransitionDuration: 0.45\nglow = 52`;
  const txtRes = parseAfterEffectsTextContent('moody_preset.txt', txtPreset);
  assert.equal(txtRes.parseStatus, 'parsed_full');
  assert.ok(txtRes.extractedEntries.length >= 4);
  assert.equal(txtRes.translatedProject.cc.exposure, 10);
  assert.equal(txtRes.translatedProject.cc.contrast, 120);
  assert.equal(txtRes.translatedProject.clips[0].transitionIn, 'wipe_left');
  assert.equal(txtRes.translatedProject.clips[0].transitionDurationSec, 0.45);
  assert.equal(txtRes.translatedProject.fx.glowIntensity, 52);

  // Random unrelated prose must stay strictly at 0 extracted values
  const proseRes = parseAfterEffectsTextContent('notes.txt', 'Today I walked to the coffee shop and took notes.');
  assert.equal(proseRes.parseStatus, 'empty_or_unsupported');
  assert.equal(proseRes.extractedEntries.length, 0);
  assert.deepEqual(proseRes.translatedProject.fx, DEFAULT_EDIT_PROJECT.fx);
  assert.deepEqual(proseRes.translatedProject.cc, DEFAULT_EDIT_PROJECT.cc);
});

test('parseAfterEffectsProjectFile populates fullExtractedText on .mogrt archives for complete AI inspection', async () => {
  const longComment = 'A'.repeat(600);
  const definitionJson = JSON.stringify({
    name: 'Long Template',
    comment: longComment,
    compWidth: 1080,
    compHeight: 1920,
    frameRate: 30,
  });
  const mogrtBytes = createStoredAndDeflatedZip([
    { name: 'definition.json', content: definitionJson, deflate: true },
  ]);
  const res = await parseAfterEffectsProjectFile('long.mogrt', mogrtBytes);
  assert.equal(res.parseStatus, 'parsed_mogrt');
  assert.ok(res.fullExtractedText && res.fullExtractedText.length > 600);
});
