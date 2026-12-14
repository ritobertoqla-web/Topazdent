import type { AiStudioJobPublic } from '../types/studio';

export const AI_JOBS_STORAGE_KEY = 'topazedent_ai_jobs_v1';
export const CLOUD_JOBS_UPDATED_EVENT = 'topazedent:cloud-jobs-updated';

export interface RememberedCloudJobRef {
  id: string;
  jobToken: string;
  createdAt: number;
}

export type CloudJobFilterTab = 'all' | 'active' | 'completed' | 'failed';

export interface CloudQueueSummary {
  total: number;
  active: number;
  completed: number;
  failed: number;
}

function getSafeStorage(
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): (Pick<Storage, 'getItem' | 'setItem'> & { removeItem?: (k: string) => void }) | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

function notifyCloudJobsUpdated(usingDefaultBrowserStorage: boolean): void {
  if (usingDefaultBrowserStorage && typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(CLOUD_JOBS_UPDATED_EVENT));
    } catch {
      // Ignore event dispatch errors
    }
  }
}

export function resolveCloudJobsStorageKey(ownerKey?: string | null): string {
  const clean = String(ownerKey || '').trim().replace(/[^a-zA-Z0-9:_-]/g, '');
  return clean ? `${AI_JOBS_STORAGE_KEY}:${clean}` : AI_JOBS_STORAGE_KEY;
}

function parseRememberedArray(raw: string | null): RememberedCloudJobRef[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const valid: RememberedCloudJobRef[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const id = String((item as Record<string, unknown>).id || '').trim();
      const jobToken = String((item as Record<string, unknown>).jobToken || '').trim();
      const createdAt = Number((item as Record<string, unknown>).createdAt) || 0;
      if (!id || !jobToken || seen.has(id)) continue;
      seen.add(id);
      valid.push({ id, jobToken, createdAt });
    }
    return valid.slice(0, 30);
  } catch {
    return [];
  }
}

export function readRememberedAiJobs(
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
  ownerKey?: string | null,
): RememberedCloudJobRef[] {
  const target = getSafeStorage(storage);
  if (!target) return [];
  const key = resolveCloudJobsStorageKey(ownerKey);
  try {
    return parseRememberedArray(target.getItem(key));
  } catch {
    return [];
  }
}

export function migrateLegacyAiJobsToOwner(
  ownerKey: string,
  storage?: (Pick<Storage, 'getItem' | 'setItem'> & { removeItem?: (k: string) => void }) | null,
): RememberedCloudJobRef[] {
  const target = getSafeStorage(storage);
  if (!target || !ownerKey) return [];
  const scopedKey = resolveCloudJobsStorageKey(ownerKey);
  if (scopedKey === AI_JOBS_STORAGE_KEY) return readRememberedAiJobs(target, ownerKey);
  try {
    const legacyRaw = target.getItem(AI_JOBS_STORAGE_KEY);
    if (!legacyRaw) return readRememberedAiJobs(target, ownerKey);
    const legacy = parseRememberedArray(legacyRaw);
    const existing = readRememberedAiJobs(target, ownerKey);
    if (legacy.length === 0) {
      target.removeItem?.(AI_JOBS_STORAGE_KEY);
      return existing;
    }
    const mergedMap = new Map<string, RememberedCloudJobRef>();
    for (const item of [...existing, ...legacy]) {
      if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
    }
    const merged = Array.from(mergedMap.values())
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 30);
    target.setItem(scopedKey, JSON.stringify(merged));
    target.removeItem?.(AI_JOBS_STORAGE_KEY);
    notifyCloudJobsUpdated(storage === undefined);
    return merged;
  } catch {
    return readRememberedAiJobs(target, ownerKey);
  }
}

export function rememberAiJobInStorage(
  job: { id: string; jobToken?: string; createdAt?: number },
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
  ownerKey?: string | null,
): RememberedCloudJobRef[] {
  const target = getSafeStorage(storage);
  const existing = readRememberedAiJobs(target, ownerKey);
  if (!job.id || !job.jobToken) return existing;
  const entry: RememberedCloudJobRef = {
    id: job.id,
    jobToken: job.jobToken,
    createdAt: Number(job.createdAt) || Date.now(),
  };
  const next = [entry, ...existing.filter((item) => item.id !== job.id)].slice(0, 30);
  if (target) {
    try {
      target.setItem(resolveCloudJobsStorageKey(ownerKey), JSON.stringify(next));
      notifyCloudJobsUpdated(storage === undefined);
    } catch {
      // Ignore storage quota errors safely
    }
  }
  return next;
}

export function forgetAiJobFromStorage(
  jobId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
  ownerKey?: string | null,
): RememberedCloudJobRef[] {
  const target = getSafeStorage(storage);
  const existing = readRememberedAiJobs(target, ownerKey);
  const next = existing.filter((item) => item.id !== jobId);
  if (target) {
    try {
      target.setItem(resolveCloudJobsStorageKey(ownerKey), JSON.stringify(next));
      notifyCloudJobsUpdated(storage === undefined);
    } catch {
      // Ignore storage errors safely
    }
  }
  return next;
}

export function isActiveCloudJobStatus(status: AiStudioJobPublic['status']): boolean {
  return status === 'queued' || status === 'analyzing_ai' || status === 'rendering_ffmpeg';
}

export function upsertCloudJobInList(
  jobs: AiStudioJobPublic[],
  job: AiStudioJobPublic,
): AiStudioJobPublic[] {
  const filtered = jobs.filter((item) => item.id !== job.id);
  return [job, ...filtered].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function filterCloudJobsByTab(
  jobs: AiStudioJobPublic[],
  tab: CloudJobFilterTab,
): AiStudioJobPublic[] {
  if (tab === 'active') {
    return jobs.filter((j) => isActiveCloudJobStatus(j.status));
  }
  if (tab === 'completed') {
    return jobs.filter((j) => j.status === 'completed');
  }
  if (tab === 'failed') {
    return jobs.filter((j) => j.status === 'failed');
  }
  return jobs;
}

export function computeCloudQueueSummary(jobs: AiStudioJobPublic[]): CloudQueueSummary {
  let active = 0;
  let completed = 0;
  let failed = 0;
  for (const job of jobs) {
    if (job.status === 'completed') {
      completed += 1;
    } else if (job.status === 'failed') {
      failed += 1;
    } else {
      active += 1;
    }
  }
  return {
    total: jobs.length,
    active,
    completed,
    failed,
  };
}
