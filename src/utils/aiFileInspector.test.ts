import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BINARY_AE_STOP_AI_MESSAGE_AR,
  applyAiInspectionToProject,
  assessFileTextReadability,
  buildVerifiedAiInspectionReport,
} from './aiFileInspector';
import { DEFAULT_EDIT_PROJECT, computeCanvasFrameState } from './editStudioEngine';

test('assessFileTextReadability strictly blocks binary .aep/.ffx and null/control byte buffers before AI', () => {
  const binaryCheck = assessFileTextReadability(
    'project.aep',
    'RIFX\x00\x01Egg!',
    new Uint8Array([0x52, 0x49, 0x46, 0x58, 0x00, 0x01, 0x45, 0x67, 0x67, 0x21]),
  );
  assert.equal(binaryCheck.readable, false);
  assert.equal(binaryCheck.reason, 'binary');
  assert.equal(binaryCheck.message, BINARY_AE_STOP_AI_MESSAGE_AR);

  const ffxCheck = assessFileTextReadability('preset.ffx', '');
  assert.equal(ffxCheck.readable, false);
  assert.equal(ffxCheck.reason, 'binary');

  const emptyCheck = assessFileTextReadability('notes.txt', '   \n\t ');
  assert.equal(emptyCheck.readable, false);
  assert.equal(emptyCheck.reason, 'empty');

  const xmlCheck = assessFileTextReadability(
    'settings.xml',
    '<?xml version="1.0"?><Settings saturation="130" speed="1.5" />',
  );
  assert.equal(xmlCheck.readable, true);
});

test('buildVerifiedAiInspectionReport accepts literal verified values and rejects fabricated AI guesses', () => {
  const rawText = [
    '# Color & Speed Notes',
    'Saturation: 135',
    'Speed: 1.5x',
    'Transition: Zoom duration 0.6s',
    'Reverse: true',
  ].join('\n');

  const report = buildVerifiedAiInspectionReport({
    fileName: 'grade.txt',
    rawText,
    sourceByteLength: rawText.length,
    modelUsed: 'gemini-4-hydrogen',
    aiCandidates: [
      { field: 'saturation', extractedValue: '135', evidenceQuote: 'Saturation: 135' },
      { field: 'speed', extractedValue: '1.5', evidenceQuote: 'Speed: 1.5x' },
      { field: 'transitionIn', extractedValue: 'zoom_blur', evidenceQuote: 'Transition: Zoom duration 0.6s' },
      { field: 'transitionDurationSec', extractedValue: '0.6', evidenceQuote: 'Transition: Zoom duration 0.6s' },
      { field: 'reversed', extractedValue: 'true', evidenceQuote: 'Reverse: true' },
      // Hallucinated / fabricated items NOT in rawText -> MUST BE REJECTED!
      { field: 'exposure', extractedValue: '25', evidenceQuote: 'Exposure: 25' },
      { field: 'glowIntensity', extractedValue: '50', evidenceQuote: 'Glow: 50' },
      { field: 'contrast', extractedValue: '120', evidenceQuote: 'Speed: 1.5x' },
    ],
  });

  assert.equal(report.status, 'completed');
  assert.equal(report.foundInText.length, 5);
  assert.ok(report.foundInText.some((i) => i.field === 'saturation' && i.numericOrBoolValue === 135));
  assert.ok(report.foundInText.some((i) => i.field === 'speed' && i.numericOrBoolValue === 1.5));
  assert.ok(report.foundInText.some((i) => i.field === 'transitionIn' && i.numericOrBoolValue === 'zoom_blur'));
  assert.ok(report.foundInText.some((i) => i.field === 'transitionDurationSec' && i.numericOrBoolValue === 0.6));
  assert.ok(report.foundInText.some((i) => i.field === 'reversed' && i.numericOrBoolValue === true));

  // Unmentioned & hallucinated properties stay in notFoundInText!
  assert.ok(report.notFoundInText.some((m) => m.field === 'exposure'));
  assert.ok(report.notFoundInText.some((m) => m.field === 'glowIntensity'));
  assert.ok(report.notFoundInText.some((m) => m.field === 'contrast'));

  // Apply to Canvas project & verify computeCanvasFrameState
  const appliedProject = applyAiInspectionToProject(DEFAULT_EDIT_PROJECT, report);
  assert.equal(appliedProject.cc.ccEnabled, true);
  assert.equal(appliedProject.cc.saturation, 135);
  assert.equal(appliedProject.cc.exposure, 0); // NOT modified!
  assert.equal(appliedProject.cc.contrast, 100); // NOT modified!
  assert.equal(appliedProject.fx.glowIntensity, 0); // NOT modified!
  assert.equal(appliedProject.clips[0].speed, 1.5);
  assert.equal(appliedProject.clips[0].reversed, true);
  assert.equal(appliedProject.clips[0].transitionIn, 'zoom_blur');
  assert.equal(appliedProject.clips[0].transitionDurationSec, 0.6);

  const canvasState = computeCanvasFrameState(appliedProject, 0.2, 6);
  assert.equal(canvasState.cc.saturate, 1.35);
  assert.equal(canvasState.cc.brightness, 1);
  assert.equal(canvasState.cc.contrast, 1);
  assert.equal(canvasState.activeTransition, 'zoom_blur');
  assert.equal(canvasState.clipReversed, true);
});
