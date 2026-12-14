import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearIsolatedEditDraft,
  deleteIsolatedTransition,
  loadIsolatedEditDraft,
  loadIsolatedSavedTransitions,
  resolveEditOwnerKey,
  saveIsolatedEditDraft,
  saveIsolatedTransition,
  serializeProjectForOwnerDraft,
} from './editStudioStorage';
import {
  readRememberedAiJobs,
  rememberAiJobInStorage,
  forgetAiJobFromStorage,
} from './cloudJobsStorage';
import { DEFAULT_EDIT_PROJECT, addPipOverlay } from './editStudioEngine';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

test('resolveEditOwnerKey cleanly distinguishes authenticated users from anonymous visitors', () => {
  assert.equal(resolveEditOwnerKey('user-1', 'visitor-A'), 'user:user-1');
  assert.equal(resolveEditOwnerKey('user-2', 'visitor-A'), 'user:user-2');
  assert.equal(resolveEditOwnerKey(null, 'visitor-A'), 'device:visitor-A');
  assert.equal(resolveEditOwnerKey(undefined, 'visitor-B'), 'device:visitor-B');
});

test('saved transitions and edit drafts stay strictly isolated across users and devices', () => {
  const storage = createMemoryStorage();
  const ownerA = resolveEditOwnerKey('u-alpha', 'v-shared');
  const ownerB = resolveEditOwnerKey('u-beta', 'v-shared');
  const deviceC = resolveEditOwnerKey(null, 'v-device-c');

  const afterSaveA = saveIsolatedTransition(
    ownerA,
    { id: 'tr-a1', name: 'Alpha Zoom', transitionType: 'zoom_blur', durationSec: 0.6 },
    storage,
  );
  assert.equal(afterSaveA.length, 1);

  assert.equal(loadIsolatedSavedTransitions(ownerA, storage).length, 1);
  assert.equal(loadIsolatedSavedTransitions(ownerB, storage).length, 0);
  assert.equal(loadIsolatedSavedTransitions(deviceC, storage).length, 0);

  saveIsolatedTransition(
    ownerB,
    { id: 'tr-b1', name: 'Beta Flash', transitionType: 'flash', durationSec: 0.45 },
    storage,
  );
  assert.equal(loadIsolatedSavedTransitions(ownerA, storage)[0].name, 'Alpha Zoom');
  assert.equal(loadIsolatedSavedTransitions(ownerB, storage)[0].name, 'Beta Flash');

  const afterDeleteA = deleteIsolatedTransition(ownerA, 'tr-a1', storage);
  assert.equal(afterDeleteA.length, 0);
  assert.equal(loadIsolatedSavedTransitions(ownerB, storage).length, 1);

  // Draft isolation & blob URL sanitization
  let projA = addPipOverlay(DEFAULT_EDIT_PROJECT, {
    id: 'pip-blob',
    label: 'Blob Video',
    mediaKind: 'video',
    mediaSrc: 'blob:http://localhost:3000/1234',
    startSec: 0,
    endSec: 3,
    xPct: 50,
    yPct: 50,
    scalePct: 40,
    opacityPct: 90,
    blendMode: 'normal',
    muted: true,
  });
  projA = addPipOverlay(projA, {
    id: 'pip-data',
    label: 'Inline Badge',
    mediaKind: 'image',
    mediaSrc: 'data:image/png;base64,AAA=',
    startSec: 0,
    endSec: 3,
    xPct: 70,
    yPct: 30,
    scalePct: 35,
    opacityPct: 95,
    blendMode: 'screen',
    muted: true,
  });
  const serialized = serializeProjectForOwnerDraft(projA);
  assert.equal(serialized.pipOverlays.length, 1);
  assert.equal(serialized.pipOverlays[0].id, 'pip-data');

  saveIsolatedEditDraft(ownerA, { ...projA, projectName: 'Alpha Project' }, storage);
  assert.equal(loadIsolatedEditDraft(ownerA, storage)?.projectName, 'Alpha Project');
  assert.equal(loadIsolatedEditDraft(ownerB, storage), null);
  assert.equal(loadIsolatedEditDraft(deviceC, storage), null);

  clearIsolatedEditDraft(ownerA, storage);
  assert.equal(loadIsolatedEditDraft(ownerA, storage), null);
});

test('remembered cloud jobs stay isolated when scoped by ownerKey', () => {
  const storage = createMemoryStorage();
  rememberAiJobInStorage({ id: 'job-1', jobToken: 'tok-1', createdAt: 100 }, storage, 'user:u1');
  rememberAiJobInStorage({ id: 'job-2', jobToken: 'tok-2', createdAt: 200 }, storage, 'user:u2');

  const u1Jobs = readRememberedAiJobs(storage, 'user:u1');
  const u2Jobs = readRememberedAiJobs(storage, 'user:u2');
  const anonJobs = readRememberedAiJobs(storage, 'device:anon');

  assert.equal(u1Jobs.length, 1);
  assert.equal(u1Jobs[0].id, 'job-1');
  assert.equal(u2Jobs.length, 1);
  assert.equal(u2Jobs[0].id, 'job-2');
  assert.equal(anonJobs.length, 0);

  forgetAiJobFromStorage('job-1', storage, 'user:u1');
  assert.equal(readRememberedAiJobs(storage, 'user:u1').length, 0);
  assert.equal(readRememberedAiJobs(storage, 'user:u2').length, 1);
});

test('multi-project library save, duplicate, and delete stay strictly isolated per owner', async () => {
  const {
    loadIsolatedEditProjectLibrary,
    saveProjectToIsolatedLibrary,
    duplicateProjectInIsolatedLibrary,
    deleteProjectFromIsolatedLibrary,
  } = await import('./editStudioStorage');
  const storage = createMemoryStorage();
  const ownerA = resolveEditOwnerKey('u-lib-1', 'v-shared');
  const ownerB = resolveEditOwnerKey('u-lib-2', 'v-shared');

  const libA1 = saveProjectToIsolatedLibrary(
    ownerA,
    { ...DEFAULT_EDIT_PROJECT, id: 'p-a1', projectName: 'Reel One' },
    storage,
  );
  assert.equal(libA1.length, 1);
  assert.equal(loadIsolatedEditProjectLibrary(ownerB, storage).length, 0);

  const dupResult = duplicateProjectInIsolatedLibrary(ownerA, 'p-a1', storage);
  assert.equal(dupResult.library.length, 2);
  assert.ok(dupResult.duplicated);
  assert.ok(dupResult.duplicated!.project.projectName.includes('(Copy)'));

  const afterDel = deleteProjectFromIsolatedLibrary(ownerA, 'p-a1', storage);
  assert.equal(afterDel.length, 1);
  assert.equal(loadIsolatedEditProjectLibrary(ownerB, storage).length, 0);
});

