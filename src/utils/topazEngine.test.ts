import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOPAZ_SETTINGS,
  TOPAZ_BUILTIN_PRESETS,
  buildHdrToneCurveFilter,
  buildManualColorEqFilter,
  buildOneClickUltraMaxSettings,
  buildTopazFfmpegPlan,
  computeAdaptiveVideoEncodingArgs,
  exportTopazPresetJson,
  parseTopazPresetFile,
  resolveColorPreservationProfile,
  resolveTopazOutputDimensions,
  sanitizeHdrControl,
  sanitizeManualColorControl,
  sanitizeTopazSettings,
} from './topazEngine';

test('sanitizeTopazSettings clamps numeric bounds and normalizes model IDs', () => {
  const s = sanitizeTopazSettings({
    model: 'proteus' as never,
    sharpen: 160,
    revertCompression: -15,
    recoverOriginalDetail: 42.6,
    crf: 40,
    targetFps: 60,
    interpolationModel: 'none',
    faceMicroDotsStrength: 2400,
  });
  assert.equal(s.model, 'prob-4');
  assert.equal(s.sharpen, 100);
  assert.equal(s.revertCompression, 0);
  assert.equal(s.recoverOriginalDetail, 43);
  assert.equal(s.crf, 24);
  assert.equal(s.targetFps, 60);
  assert.equal(s.interpolationModel, 'apo-8');
  assert.equal(s.faceMicroDotsStrength, 1000);
});

test('parseTopazPresetFile imports official Topaz JSON preset with filters array', () => {
  const topazJson = JSON.stringify({
    name: 'Pro Football 4K Proteus',
    filters: [
      {
        id: 'enhancement',
        filter: 'tvai_up',
        model: 'prob-4',
        scale: 2,
        compression: 0.42,
        details: 0.56,
        sharpen: 0.68,
        noise: 0.25,
        halo: 0.14,
        blur: 0.22,
        blend: 0.18,
      },
      {
        id: 'interpolation',
        filter: 'tvai_fi',
        model: 'apo-8',
        fps: 60,
      },
      {
        id: 'stabilization',
        filter: 'tvai_stb',
        enabled: true,
        strength: 0.45,
      },
      {
        id: 'grain',
        enabled: true,
        amount: 3,
        size: 2,
      },
    ],
    output: {
      codec: 'h265',
      crf: 15,
    },
  });

  const parsed = parseTopazPresetFile('pro-football.json', topazJson);
  assert.equal(parsed.info.sourceFormat, 'topaz_json_preset');
  assert.equal(parsed.settings.presetName, 'Pro Football 4K Proteus');
  assert.equal(parsed.settings.model, 'prob-4');
  assert.equal(parsed.settings.resolutionPreset, '2x');
  assert.equal(parsed.settings.revertCompression, 42);
  assert.equal(parsed.settings.recoverDetail, 56);
  assert.equal(parsed.settings.sharpen, 68);
  assert.equal(parsed.settings.reduceNoise, 25);
  assert.equal(parsed.settings.dehalo, 14);
  assert.equal(parsed.settings.antiAliasDeblur, 22);
  assert.equal(parsed.settings.recoverOriginalDetail, 18);
  assert.equal(parsed.settings.targetFps, 60);
  assert.equal(parsed.settings.interpolationModel, 'apo-8');
  assert.equal(parsed.settings.stabilizeEnabled, true);
  assert.equal(parsed.settings.grainEnabled, true);
  assert.equal(parsed.settings.grainAmount, 3);
  assert.equal(parsed.settings.codec, 'h265');
  assert.equal(parsed.settings.crf, 15);
});

test('parseTopazPresetFile imports real Topaz Video AI FFmpeg tvai_up CLI command', () => {
  const cliCmd =
    'ffmpeg -i input.mp4 -vf "tvai_up=model=iris-3:scale=2:w=3840:h=2160:compression=0.55:details=0.62:blur=0.35:noise=0.40:halo=0.18:sharpen=0.72:blend=0.20,tvai_fi=model=chr-2:fps=60" -c:v libx265 -crf 14 output.mp4';

  const parsed = parseTopazPresetFile('topaz-export-cmd.txt', cliCmd);
  assert.equal(parsed.info.sourceFormat, 'topaz_cli_command');
  assert.equal(parsed.settings.model, 'iris-3');
  assert.equal(parsed.settings.resolutionPreset, '4k_uhd');
  assert.equal(parsed.settings.revertCompression, 55);
  assert.equal(parsed.settings.recoverDetail, 62);
  assert.equal(parsed.settings.antiAliasDeblur, 35);
  assert.equal(parsed.settings.reduceNoise, 40);
  assert.equal(parsed.settings.dehalo, 18);
  assert.equal(parsed.settings.sharpen, 72);
  assert.equal(parsed.settings.recoverOriginalDetail, 20);
  assert.equal(parsed.settings.targetFps, 60);
  assert.equal(parsed.settings.interpolationModel, 'chr-2');
  assert.equal(parsed.settings.codec, 'h265');
  assert.equal(parsed.settings.crf, 14);
});

test('exportTopazPresetJson round-trips identically through parseTopazPresetFile', () => {
  const custom = sanitizeTopazSettings({
    ...DEFAULT_TOPAZ_SETTINGS,
    presetName: 'My Custom Topaz',
    model: 'nyx-3',
    resolutionPreset: '4k_uhd',
    revertCompression: 48,
    recoverDetail: 64,
    sharpen: 71,
    reduceNoise: 52,
    dehalo: 24,
    antiAliasDeblur: 31,
    recoverOriginalDetail: 22,
    targetFps: 60,
    interpolationModel: 'apo-8',
    stabilizeEnabled: true,
    stabilizeStrength: 55,
    grainEnabled: true,
    grainAmount: 4,
    grainSize: 3,
    codec: 'h265',
    crf: 15,
    faceRecoveryEnabled: false,
    faceRecoveryStrength: 62,
    faceMicroDotsStrength: 450,
  });

  const jsonStr = exportTopazPresetJson(custom);
  const reimported = parseTopazPresetFile('my-custom.json', jsonStr);
  assert.deepEqual(reimported.settings, custom);
});

test('parseTopazPresetFile rejects HTML or unrelated JSON safely', () => {
  assert.throws(
    () => parseTopazPresetFile('bad.html', '<html><body>hello</body></html>'),
    /HTML webpage/,
  );
  assert.throws(
    () => parseTopazPresetFile('unrelated.json', '{"foo":"bar"}'),
    /recognized Topaz Video AI parameters/,
  );
});

test('buildTopazFfmpegPlan produces real FFmpeg filters without darkening shadows and exposes neural face recovery settings', () => {
  assert.deepEqual(resolveTopazOutputDimensions(1280, 720, '4k_uhd'), {
    width: 3840,
    height: 2160,
  });
  assert.deepEqual(resolveTopazOutputDimensions(1080, 1080, '1080p'), {
    width: 1080,
    height: 1080,
  });
  assert.deepEqual(resolveTopazOutputDimensions(720, 1280, '2x'), {
    width: 1440,
    height: 2560,
  });

  const plan = buildTopazFfmpegPlan(
    {
      ...DEFAULT_TOPAZ_SETTINGS,
      model: 'nyx-3',
      resolutionPreset: '2k_qhd',
      revertCompression: 50,
      recoverDetail: 60,
      sharpen: 70,
      reduceNoise: 55,
      dehalo: 20,
      antiAliasDeblur: 30,
      recoverOriginalDetail: 25,
      targetFps: 60,
      interpolationModel: 'apo-8',
      stabilizeEnabled: true,
      stabilizeStrength: 60,
      grainEnabled: true,
      grainAmount: 3,
      grainSize: 2,
      codec: 'h265',
      crf: 15,
      faceRecoveryEnabled: true,
      faceRecoveryStrength: 85,
    },
    { width: 1280, height: 720, fps: 30, durationSec: 8 },
  );

  assert.equal(plan.outWidth, 2560);
  assert.equal(plan.outHeight, 1440);
  assert.equal(plan.needsTwoPassStab, true);
  // Original detail blend is disabled automatically when stabilizing or changing FPS to prevent ghosting
  assert.equal(plan.usedOriginalDetailBlend, false);
  assert.equal(plan.faceRecoveryEnabled, true);
  assert.equal(plan.faceRecoveryStrength, 85);
  assert.equal(plan.codec, 'h265');

  const graph = plan.buildFilterGraph('/tmp/stab.trf');
  assert.equal(graph.useFilterComplex, false);
  assert.match(graph.graphString, /vidstabtransform=/);
  // Neural redraw ON: zero atadenoise, zero temporal luma_tmp, zero wide 5:5/7:7 wave ringing, full CAS + 3x3 clarity
  assert.equal(/atadenoise=/.test(graph.graphString), false);
  assert.match(graph.graphString, /hqdn3d=luma_spatial=0\.0:.*luma_tmp=0\.00:chroma_tmp=0\.00/);
  assert.match(graph.graphString, /scale=2560:1440:/);
  assert.match(graph.graphString, /cas=strength=/);
  assert.match(graph.graphString, /unsharp=3:3:/);
  assert.equal(/unsharp=7:7:/.test(graph.graphString), false);
  assert.equal(/unsharp=5:5:/.test(graph.graphString), false);
  assert.equal(/minterpolate=/.test(graph.graphString), false);
  assert.match(graph.graphString, /fps=60:round=near/);
  assert.match(graph.graphString, /noise=c0s=\d+:c0f=t\+u:c1s=0:c2s=0/);
  assert.equal(/mix=inputs=2/.test(graph.graphString), false);
  assert.equal(/lutyuv=.*lt\(val,90\)/.test(graph.graphString), false);

  // When Neural AI is off, pure spatial denoise (luma_tmp=0.00), debanding (gradfun), & 7:7 structure filter apply without atadenoise ghosting
  const noNeuralPlan = buildTopazFfmpegPlan(
    { ...DEFAULT_TOPAZ_SETTINGS, faceRecoveryEnabled: false, recoverDetail: 60, revertCompression: 50, reduceNoise: 55 },
    { width: 1280, height: 720, fps: 30, durationSec: 8 },
  );
  const noNeuralGraph = noNeuralPlan.buildFilterGraph().graphString;
  assert.equal(/atadenoise=/.test(noNeuralGraph), false);
  assert.match(noNeuralGraph, /hqdn3d=.*luma_tmp=0\.00:chroma_tmp=0\.00/);
  assert.match(noNeuralGraph, /gradfun=/);
  assert.match(noNeuralGraph, /unsharp=7:7:/);
});

test('parseTopazPresetFile supports filters[].parameters, apollo fpsNumerator, output.resolution, JSON arrays, XML presets, and embedded CLI JSONs', () => {
  // 1. Nested parameters + apollo fpsNumerator + output.resolution object + text field
  const nestedJson = JSON.stringify({
    text: 'Topaz Official Style 4K',
    version: '4.0',
    filters: [
      {
        model: 'proteus',
        parameters: {
          revertCompression: 38,
          recoverDetail: 47,
          sharpen: 61,
          reduceNoise: 19,
          haloReduce: 14,
          antiSqueeze: 25,
        },
      },
      {
        model: 'apollo',
        parameters: {
          fpsNumerator: 60,
          fpsDenominator: 1,
        },
      },
    ],
    output: {
      resolution: { width: 3840, height: 2160 },
      encoder: 'hevc',
    },
  });

  const r1 = parseTopazPresetFile('official-v4.tzpreset', `\uFEFF${nestedJson}`);
  assert.equal(r1.settings.presetName, 'Topaz Official Style 4K');
  assert.equal(r1.settings.model, 'prob-4');
  assert.equal(r1.settings.revertCompression, 38);
  assert.equal(r1.settings.recoverDetail, 47);
  assert.equal(r1.settings.sharpen, 61);
  assert.equal(r1.settings.reduceNoise, 19);
  assert.equal(r1.settings.dehalo, 14);
  assert.equal(r1.settings.antiAliasDeblur, 25);
  assert.equal(r1.settings.targetFps, 60);
  assert.equal(r1.settings.interpolationModel, 'apo-8');
  assert.equal(r1.settings.resolutionPreset, '4k_uhd');
  assert.equal(r1.settings.codec, 'h265');

  // 2. JSON array root + embedded tvai_up command + trailing comma
  const embeddedJson = `[
    {
      // User exported wrapper
      "title": "Portrait Iris Rescue",
      "command": "ffmpeg -i in.mp4 -vf \\"tvai_up=model=iris-3:compression=0.52:details=0.60:sharpen=0.74\\" -c:v libx265 -crf 15 out.mp4",
    }
  ]`;
  const r2 = parseTopazPresetFile('iris-wrapper.topaz', embeddedJson);
  assert.equal(r2.settings.presetName, 'Portrait Iris Rescue');
  assert.equal(r2.settings.model, 'iris-3');
  assert.equal(r2.settings.revertCompression, 52);
  assert.equal(r2.settings.recoverDetail, 60);
  assert.equal(r2.settings.sharpen, 74);
  assert.equal(r2.settings.codec, 'h265');
  assert.equal(r2.settings.crf, 15);

  // 3. XML preset & INI with % and portrait resolution
  const xmlPreset = `<?xml version="1.0"?>
    <TopazVideoAI name="XML Night Master">
      <model>nyx-3</model>
      <noise>65%</noise>
      <sharpen>44%</sharpen>
      <resolution>1440x2560</resolution>
      <fps>60fps</fps>
    </TopazVideoAI>`;
  const r3 = parseTopazPresetFile('night.xml', xmlPreset);
  assert.equal(r3.settings.presetName, 'XML Night Master');
  assert.equal(r3.settings.model, 'nyx-3');
  assert.equal(r3.settings.reduceNoise, 65);
  assert.equal(r3.settings.sharpen, 44);
  assert.equal(r3.settings.resolutionPreset, '2k_qhd');
  assert.equal(r3.settings.targetFps, 60);
});

test('resolveColorPreservationProfile and rgbPipeColor lock BT.709/BT.601 matrices and luma-only CAS', () => {
  const hdProf = resolveColorPreservationProfile({
    width: 1080,
    height: 1080,
    colorSpace: 'bt709',
    colorPrimaries: 'bt709',
    colorTransfer: 'smpte170m',
    colorRange: 'tv',
  });
  assert.equal(hdProf.swsMatrix, 'bt709');
  assert.equal(hdProf.swsRange, 'tv');
  assert.deepEqual(hdProf.encoderColorArgs, [
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'smpte170m',
    '-color_range',
    'tv',
  ]);

  const sdProf = resolveColorPreservationProfile({
    width: 480,
    height: 272,
    colorSpace: 'bt470bg',
    colorRange: 'tv',
  });
  assert.equal(sdProf.swsMatrix, 'bt601');
  assert.equal(sdProf.ffmpegColorSpace, 'bt470bg');

  const plan = buildTopazFfmpegPlan(
    { ...DEFAULT_TOPAZ_SETTINGS, sharpen: 60, faceRecoveryEnabled: true },
    {
      width: 1080,
      height: 1080,
      fps: 30,
      durationSec: 4,
      rgbPipeColor: { swsMatrix: hdProf.swsMatrix, swsRange: hdProf.swsRange },
    },
  );
  const g = plan.buildFilterGraph().graphString;
  assert.match(g, /scale=in_color_matrix=bt709:out_color_matrix=bt709:in_range=full:out_range=tv/);
  assert.match(g, /cas=strength=[0-9.]+:planes=1/);
});

test('parseTopazPresetFile imports Apple XML plist, embedded JSON wrapper, and standalone model token fallback', () => {
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0">
  <dict>
    <key>presetName</key><string>Sports Plist Broadcast</string>
    <key>model</key><string>prob-4</string>
    <key>compression</key><real>0.46</real>
    <key>details</key><real>0.64</real>
    <key>sharpen</key><real>0.58</real>
    <key>fps</key><integer>60</integer>
    <key>stabilizeEnabled</key><true/>
  </dict>
  </plist>`;
  const rPlist = parseTopazPresetFile('sports.plist', plist);
  assert.equal(rPlist.settings.presetName, 'Sports Plist Broadcast');
  assert.equal(rPlist.settings.model, 'prob-4');
  assert.equal(rPlist.settings.revertCompression, 46);
  assert.equal(rPlist.settings.recoverDetail, 64);
  assert.equal(rPlist.settings.sharpen, 58);
  assert.equal(rPlist.settings.targetFps, 60);
  assert.equal(rPlist.settings.stabilizeEnabled, true);

  // Embedded JSON inside noisy Qt header prefix/suffix
  const wrapped = `TVAI_HEADER_V3\n{"presetName":"Qt Project Sports","model":"ahq-12","sharpen":52,"details":44}\nEND_BLOCK`;
  const rWrapped = parseTopazPresetFile('match.tvproj', wrapped);
  assert.equal(rWrapped.settings.presetName, 'Qt Project Sports');
  assert.equal(rWrapped.settings.model, 'ahq-12');
  assert.equal(rWrapped.settings.sharpen, 52);

  // Standalone model token fallback inside minimal Topaz export
  const tokenOnly = 'Topaz Binary Project Data\nprob-4\n';
  const rTok = parseTopazPresetFile('minimal.tzpreset', tokenOnly);
  assert.equal(rTok.settings.model, 'prob-4');
});

test('DEFAULT_TOPAZ_SETTINGS, built-in presets, long 60fps plan, and computeAdaptiveVideoEncodingArgs avoid ghosting, waves, and bitrate shrinkage', () => {
  assert.equal(DEFAULT_TOPAZ_SETTINGS.recoverOriginalDetail, 0);
  assert.equal(DEFAULT_TOPAZ_SETTINGS.crf, 13);
  for (const preset of TOPAZ_BUILTIN_PRESETS) {
    assert.equal(
      preset.settings.recoverOriginalDetail,
      0,
      `Preset ${preset.id} must have recoverOriginalDetail=0 to prevent double-frame ghosting`,
    );
  }

  const longSmoothPlan = buildTopazFfmpegPlan(
    { ...DEFAULT_TOPAZ_SETTINGS, targetFps: 60, interpolationModel: 'apo-8' },
    { width: 576, height: 768, fps: 30, durationSec: 22.467 },
  );
  const longGraph = longSmoothPlan.buildFilterGraph().graphString;
  assert.equal(/mi_mode=blend/.test(longGraph), false);
  assert.match(longGraph, /fps=60:round=near/);

  const enc2k60 = computeAdaptiveVideoEncodingArgs({
    outWidth: 1440,
    outHeight: 1440,
    targetFps: 60,
    codec: 'h264',
    crf: 13,
    inputBitRate: 17_190_000,
    preset: 'faster',
  });
  assert.ok(
    enc2k60.targetBitrateKbps >= 20_000,
    `Expected >= 20 Mbps for 1440x1440@60fps vs 17.2 Mbps input, got ${enc2k60.targetBitrateKbps} kbps`,
  );
  assert.ok(enc2k60.videoArgs.includes('libx264'));

  const enc4kHevc = computeAdaptiveVideoEncodingArgs({
    outWidth: 3840,
    outHeight: 2160,
    targetFps: 30,
    codec: 'h265',
    crf: 13,
    inputBitRate: 12_000_000,
  });
  assert.ok(enc4kHevc.targetBitrateKbps >= 30_000);
  assert.ok(enc4kHevc.videoArgs.includes('libx265'));
  assert.ok(enc4kHevc.videoArgs.includes('hvc1'));
  assert.equal(enc4kHevc.videoArgs.includes('-crf'), false);
});

test('distantSubjectsEnabled defaults off for zero perf overhead and round-trips through Topaz preset JSON', () => {
  assert.equal(DEFAULT_TOPAZ_SETTINGS.distantSubjectsEnabled, false);
  assert.equal(DEFAULT_TOPAZ_SETTINGS.distantSubjectsStrength, 75);

  const custom = {
    ...DEFAULT_TOPAZ_SETTINGS,
    presetName: 'Stadium Distant Players',
    distantSubjectsEnabled: true,
    distantSubjectsStrength: 88,
  };
  const exported = exportTopazPresetJson(custom);
  const reimported = parseTopazPresetFile('stadium.json', exported);
  assert.equal(reimported.settings.distantSubjectsEnabled, true);
  assert.equal(reimported.settings.distantSubjectsStrength, 88);

  const plan = buildTopazFfmpegPlan(reimported.settings, {
    width: 1280,
    height: 720,
    fps: 30,
    durationSec: 5,
  });
  assert.equal(plan.distantSubjectsEnabled, true);
  assert.equal(plan.distantSubjectsStrength, 88);
});

test('faceRecoveryMultiplier clamps 1..5, round-trips through preset JSON, and amplifies FFmpeg pure-luma fine detail', () => {
  assert.equal(DEFAULT_TOPAZ_SETTINGS.faceRecoveryMultiplier, 1);
  assert.equal(sanitizeTopazSettings({ faceRecoveryMultiplier: 99 }).faceRecoveryMultiplier, 5);
  assert.equal(sanitizeTopazSettings({ faceRecoveryMultiplier: -3 }).faceRecoveryMultiplier, 1);

  const custom = {
    ...DEFAULT_TOPAZ_SETTINGS,
    presetName: '5x Detail & Grass',
    faceRecoveryEnabled: true,
    faceRecoveryMultiplier: 5,
    distantSubjectsEnabled: true,
    distantSubjectsStrength: 85,
  };
  const jsonStr = exportTopazPresetJson(custom);
  const parsed = parseTopazPresetFile('5x-preset.json', jsonStr);
  assert.equal(parsed.settings.faceRecoveryMultiplier, 5);

  const plan1x = buildTopazFfmpegPlan(
    { ...DEFAULT_TOPAZ_SETTINGS, faceRecoveryEnabled: true, faceRecoveryMultiplier: 1, distantSubjectsEnabled: false },
    { width: 1280, height: 720, fps: 30, durationSec: 4 },
  );
  const plan5x = buildTopazFfmpegPlan(
    { ...DEFAULT_TOPAZ_SETTINGS, faceRecoveryEnabled: true, faceRecoveryMultiplier: 5, distantSubjectsEnabled: true, distantSubjectsStrength: 90 },
    { width: 1280, height: 720, fps: 30, durationSec: 4 },
  );
  assert.equal(plan5x.faceRecoveryMultiplier, 5);

  const cas1 = Number(plan1x.buildFilterGraph().graphString.match(/cas=strength=([0-9.]+)/)?.[1] || '0');
  const cas5 = Number(plan5x.buildFilterGraph().graphString.match(/cas=strength=([0-9.]+)/)?.[1] || '0');
  assert.ok(cas5 > cas1, `Expected 5x + distant subjects CAS (${cas5}) > 1x CAS (${cas1})`);
});

test('strict manual-only color control defaults off, keeps eq= omitted unless adjusted, and aligns untagged SD color matrix', () => {
  assert.equal(DEFAULT_TOPAZ_SETTINGS.colorAdjustmentEnabled, false);
  assert.equal(DEFAULT_TOPAZ_SETTINGS.colorSaturation, 100);
  assert.equal(DEFAULT_TOPAZ_SETTINGS.colorContrast, 100);
  assert.equal(DEFAULT_TOPAZ_SETTINGS.colorBrightness, 0);
  assert.equal(DEFAULT_TOPAZ_SETTINGS.colorGamma, 100);

  // Disabled or neutral sliders must NEVER emit an FFmpeg eq= filter
  assert.equal(buildManualColorEqFilter(DEFAULT_TOPAZ_SETTINGS), null);
  assert.equal(
    buildManualColorEqFilter({
      colorAdjustmentEnabled: false,
      colorSaturation: 150,
      colorContrast: 120,
      colorBrightness: 10,
      colorGamma: 110,
    }),
    null,
  );
  assert.equal(
    buildManualColorEqFilter({
      colorAdjustmentEnabled: true,
      colorSaturation: 100,
      colorContrast: 100,
      colorBrightness: 0,
      colorGamma: 100,
    }),
    null,
  );

  // Explicitly enabled + modified emits exact eq= parameters
  const eq = buildManualColorEqFilter({
    colorAdjustmentEnabled: true,
    colorSaturation: 125,
    colorContrast: 108,
    colorBrightness: 5,
    colorGamma: 105,
  });
  assert.equal(eq, 'eq=contrast=1.08:brightness=0.05:saturation=1.25:gamma=1.05');

  const neutralPlan = buildTopazFfmpegPlan(DEFAULT_TOPAZ_SETTINGS, {
    width: 576,
    height: 768,
    fps: 30,
    durationSec: 5,
  });
  assert.equal(neutralPlan.usedManualColorControl, false);
  assert.equal(/\beq=/.test(neutralPlan.buildFilterGraph().graphString), false);

  const manualPlan = buildTopazFfmpegPlan(
    {
      ...DEFAULT_TOPAZ_SETTINGS,
      colorAdjustmentEnabled: true,
      colorSaturation: 115,
    },
    { width: 1280, height: 720, fps: 30, durationSec: 5 },
  );
  assert.equal(manualPlan.usedManualColorControl, true);
  assert.match(manualPlan.buildFilterGraph().graphString, /eq=contrast=1\.00:brightness=0\.00:saturation=1\.15:gamma=1\.00/);

  // Untagged portrait 576x768 SD clip resolves BT.601 instead of mis-tagging BT.709
  const untaggedSd = resolveColorPreservationProfile({ width: 576, height: 768 });
  assert.equal(untaggedSd.swsMatrix, 'bt601');

  const untaggedHd = resolveColorPreservationProfile({ width: 1280, height: 720 });
  assert.equal(untaggedHd.swsMatrix, 'bt709');

  const explicitHd = resolveColorPreservationProfile({
    width: 576,
    height: 768,
    colorSpace: 'bt709',
  });
  assert.equal(explicitHd.swsMatrix, 'bt709');

  // Calibrated bitrate for 576x768@30fps should be proportional (well below old 24 Mbps bloat, >= 1.6 Mbps)
  const sanitizedManual = sanitizeManualColorControl({ colorSaturation: 999, colorContrast: 10 });
  assert.equal(sanitizedManual.colorSaturation, 200);
  assert.equal(sanitizedManual.colorContrast, 50);

  const sdEnc = computeAdaptiveVideoEncodingArgs({
    outWidth: 576,
    outHeight: 768,
    targetFps: 30,
    codec: 'h264',
    crf: 13,
    inputBitRate: 600_000,
  });
  assert.ok(sdEnc.targetBitrateKbps >= 1600 && sdEnc.targetBitrateKbps <= 6000, `Expected proportional bitrate for 576x768, got ${sdEnc.targetBitrateKbps}`);
});

test('8K UHD resolution, One-Click Ultra Max preset, and independent HDR OFF-by-default behavior', () => {
  assert.equal(DEFAULT_TOPAZ_SETTINGS.hdrEnabled, false);
  assert.equal(DEFAULT_TOPAZ_SETTINGS.hdrMode, 'off');
  assert.equal(DEFAULT_TOPAZ_SETTINGS.hdrStrength, 0);

  assert.deepEqual(resolveTopazOutputDimensions(1920, 1080, '8k_uhd'), {
    width: 7680,
    height: 4320,
  });
  assert.deepEqual(resolveTopazOutputDimensions(1080, 1920, '8k_uhd'), {
    width: 4320,
    height: 7680,
  });

  const ultra8k = buildOneClickUltraMaxSettings('8k_uhd');
  assert.equal(ultra8k.resolutionPreset, '8k_uhd');
  assert.equal(ultra8k.faceRecoveryEnabled, true);
  assert.equal(ultra8k.distantSubjectsEnabled, true);
  assert.equal(ultra8k.hdrEnabled, false);
  assert.equal(ultra8k.hdrMode, 'off');
  assert.equal(ultra8k.colorAdjustmentEnabled, false);

  // HDR OFF omits curves= completely
  assert.equal(buildHdrToneCurveFilter(DEFAULT_TOPAZ_SETTINGS), null);
  assert.equal(
    buildHdrToneCurveFilter({ hdrEnabled: false, hdrMode: 'manual', hdrStrength: 80 }),
    null,
  );

  // HDR Auto & Manual emit highlight-preserving tone curve
  const autoHdr = buildHdrToneCurveFilter({ hdrEnabled: true, hdrMode: 'auto', hdrStrength: 50 });
  assert.match(autoHdr || '', /^curves=master='/);
  const manualHdr = buildHdrToneCurveFilter({ hdrEnabled: true, hdrMode: 'manual', hdrStrength: 85 });
  assert.match(manualHdr || '', /^curves=master='/);
  assert.notEqual(autoHdr, manualHdr);

  const sanitizedHdr = sanitizeHdrControl({ hdrEnabled: true, hdrMode: 'manual', hdrStrength: 180 });
  assert.equal(sanitizedHdr.hdrStrength, 100);

  const hdrPlan = buildTopazFfmpegPlan(
    { ...DEFAULT_TOPAZ_SETTINGS, hdrEnabled: true, hdrMode: 'manual', hdrStrength: 75 },
    { width: 1280, height: 720, fps: 30, durationSec: 4 },
  );
  assert.equal(hdrPlan.usedHdrMode, 'manual');
  assert.match(hdrPlan.buildFilterGraph().graphString, /curves=master=/);

  const offHdrPlan = buildTopazFfmpegPlan(DEFAULT_TOPAZ_SETTINGS, {
    width: 1280,
    height: 720,
    fps: 30,
    durationSec: 4,
  });
  assert.equal(offHdrPlan.usedHdrMode, 'off');
  assert.equal(/curves=master=/.test(offHdrPlan.buildFilterGraph().graphString), false);
});
