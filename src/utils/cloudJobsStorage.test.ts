import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_JOBS_STORAGE_KEY,
  computeCloudQueueSummary,
  filterCloudJobsByTab,
  forgetAiJobFromStorage,
  migrateLegacyAiJobsToOwner,
  readRememberedAiJobs,
  rememberAiJobInStorage,
  upsertCloudJobInList,
} from './cloudJobsStorage';
import type { AiStudioJobPublic } from '../types/studio';

function makeMockStorage() {
  const map = new Map<string, string>();
  return {
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
  };
}

function makeFakeJob(
  id: string,
  status: AiStudioJobPublic['status'],
  createdAt: number,
): AiStudioJobPublic {
  return {
    id,
    type: 'topaz_studio',
    status,
    progressPct: status === 'completed' ? 100 : status === 'failed' ? 0 : 42,
    stageLabel: `Stage ${status}`,
    createdAt,
    inputVideo: {
      fileName: `${id}.mp4`,
      mimeType: 'video/mp4',
      sizeBytes: 2_000_000,
      qualityLabel: '1080p FHD',
    },
  };
}

describe('cloudJobsStorage helpers', () => {
  it('stores, deduplicates, reads, and removes remembered cloud job refs', () => {
    const store = makeMockStorage();
    rememberAiJobInStorage({ id: 'job-1', jobToken: 'tok-1', createdAt: 100 }, store);
    rememberAiJobInStorage({ id: 'job-2', jobToken: 'tok-2', createdAt: 200 }, store);
    rememberAiJobInStorage({ id: 'job-1', jobToken: 'tok-1b', createdAt: 300 }, store);

    const refs = readRememberedAiJobs(store);
    assert.equal(refs.length, 2);
    assert.equal(refs[0].id, 'job-1');
    assert.equal(refs[0].jobToken, 'tok-1b');
    assert.ok(store.getItem(AI_JOBS_STORAGE_KEY));

    const afterForget = forgetAiJobFromStorage('job-2', store);
    assert.equal(afterForget.length, 1);
    assert.equal(afterForget[0].id, 'job-1');
  });

  it('migrates legacy unprefixed jobs once to the scoped ownerKey without leaking across visitors', () => {
    const store = makeMockStorage();
    rememberAiJobInStorage({ id: 'legacy-1', jobToken: 'tok-leg', createdAt: 500 }, store);
    const migrated = migrateLegacyAiJobsToOwner('device:v-alpha', store);
    assert.equal(migrated.length, 1);
    assert.equal(migrated[0].id, 'legacy-1');
    assert.equal(store.getItem(AI_JOBS_STORAGE_KEY), null);
    assert.equal(readRememberedAiJobs(store, 'device:v-alpha').length, 1);
    assert.equal(readRememberedAiJobs(store, 'device:v-beta').length, 0);
  });

  it('handles corrupted localStorage JSON gracefully', () => {
    const store = makeMockStorage();
    store.setItem(AI_JOBS_STORAGE_KEY, '{bad-json');
    assert.deepEqual(readRememberedAiJobs(store), []);
  });

  it('upserts, filters by tab, and computes summary counts accurately', () => {
    let list: AiStudioJobPublic[] = [];
    list = upsertCloudJobInList(list, makeFakeJob('a', 'queued', 10));
    list = upsertCloudJobInList(list, makeFakeJob('b', 'rendering_ffmpeg', 30));
    list = upsertCloudJobInList(list, makeFakeJob('c', 'completed', 20));
    list = upsertCloudJobInList(list, makeFakeJob('d', 'failed', 40));

    assert.deepEqual(list.map((j) => j.id), ['d', 'b', 'c', 'a']);
    assert.deepEqual(computeCloudQueueSummary(list), {
      total: 4,
      active: 2,
      completed: 1,
      failed: 1,
    });

    assert.equal(filterCloudJobsByTab(list, 'all').length, 4);
    assert.deepEqual(filterCloudJobsByTab(list, 'active').map((j) => j.id), ['b', 'a']);
    assert.deepEqual(filterCloudJobsByTab(list, 'completed').map((j) => j.id), ['c']);
    assert.deepEqual(filterCloudJobsByTab(list, 'failed').map((j) => j.id), ['d']);
  });
});
