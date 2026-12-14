import type {
  EditProjectLibraryItem,
  EditStudioProject,
  EditTransitionType,
  SavedTransitionPreset,
} from '../types/studio';
import { DEFAULT_EDIT_PROJECT, sanitizeEditStudioProject } from './editStudioEngine';

export const SAVED_TRANSITIONS_KEY_PREFIX = 'topazedent_saved_transitions_v1:';
export const EDIT_DRAFT_KEY_PREFIX = 'topazedent_edit_draft_v1:';
export const EDIT_PROJECTS_LIBRARY_KEY_PREFIX = 'topazedent_edit_projects_v1:';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function getSafeStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function resolveEditOwnerKey(
  userId?: string | null,
  visitorId?: string | null,
): string {
  const cleanUser = String(userId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleanUser.length >= 2) {
    return `user:${cleanUser.slice(0, 64)}`;
  }
  const cleanVisitor = String(visitorId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleanVisitor.length >= 2) {
    return `device:${cleanVisitor.slice(0, 64)}`;
  }
  return 'device:guest';
}

export function getSavedTransitionsStorageKey(ownerKey: string): string {
  return `${SAVED_TRANSITIONS_KEY_PREFIX}${ownerKey}`;
}

export function getEditDraftStorageKey(ownerKey: string): string {
  return `${EDIT_DRAFT_KEY_PREFIX}${ownerKey}`;
}

function sanitizeSavedTransition(
  raw: unknown,
  ownerKey: string,
): SavedTransitionPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id || '').trim();
  const name = String(obj.name || '').trim().slice(0, 60);
  const rawType = String(obj.transitionType || '').trim();
  const transitionType: EditTransitionType | null =
    rawType === 'crossfade' ||
    rawType === 'flash' ||
    rawType === 'zoom_blur' ||
    rawType === 'wipe_left'
      ? rawType
      : null;

  if (!id || !name || !transitionType) return null;
  const durationNum = Number(obj.durationSec);
  const durationSec = Number(
    Math.max(0.2, Math.min(1.5, Number.isFinite(durationNum) ? durationNum : 0.4)).toFixed(2),
  );
  const flashBoost = Number.isFinite(Number(obj.flashBoost))
    ? Math.max(0, Math.min(100, Math.round(Number(obj.flashBoost))))
    : undefined;
  const zoomBoost = Number.isFinite(Number(obj.zoomBoost))
    ? Math.max(0, Math.min(100, Math.round(Number(obj.zoomBoost))))
    : undefined;
  const sourceFileName =
    typeof obj.sourceFileName === 'string' && obj.sourceFileName.trim()
      ? obj.sourceFileName.trim().slice(0, 80)
      : undefined;
  const createdAt = Number.isFinite(Number(obj.createdAt))
    ? Number(obj.createdAt)
    : Date.now();

  return {
    id,
    ownerKey,
    name,
    transitionType,
    durationSec,
    flashBoost,
    zoomBoost,
    sourceFileName,
    createdAt,
  };
}

export function loadIsolatedSavedTransitions(
  ownerKey: string,
  storage?: StorageLike | null,
): SavedTransitionPreset[] {
  const target = getSafeStorage(storage);
  if (!target || !ownerKey) return [];
  try {
    const raw = target.getItem(getSavedTransitionsStorageKey(ownerKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: SavedTransitionPreset[] = [];
    for (const item of parsed) {
      const clean = sanitizeSavedTransition(item, ownerKey);
      if (!clean || seen.has(clean.id)) continue;
      // Enforce strict owner match if persisted item carried another ownerKey
      const rawOwner = String((item as Record<string, unknown>).ownerKey || '');
      if (rawOwner && rawOwner !== ownerKey) continue;
      seen.add(clean.id);
      list.push(clean);
    }
    return list.sort((a, b) => b.createdAt - a.createdAt).slice(0, 40);
  } catch {
    return [];
  }
}

export function saveIsolatedTransition(
  ownerKey: string,
  input: {
    id?: string;
    name: string;
    transitionType: EditTransitionType;
    durationSec: number;
    flashBoost?: number;
    zoomBoost?: number;
    sourceFileName?: string;
    createdAt?: number;
  },
  storage?: StorageLike | null,
): SavedTransitionPreset[] {
  const target = getSafeStorage(storage);
  const existing = loadIsolatedSavedTransitions(ownerKey, target);
  if (input.transitionType === 'none') return existing;

  const entry = sanitizeSavedTransition(
    {
      id: input.id || `tr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ownerKey,
      name: input.name,
      transitionType: input.transitionType,
      durationSec: input.durationSec,
      flashBoost: input.flashBoost,
      zoomBoost: input.zoomBoost,
      sourceFileName: input.sourceFileName,
      createdAt: input.createdAt ?? Date.now(),
    },
    ownerKey,
  );
  if (!entry) return existing;

  const next = [entry, ...existing.filter((item) => item.id !== entry.id)].slice(0, 40);
  if (target) {
    try {
      target.setItem(getSavedTransitionsStorageKey(ownerKey), JSON.stringify(next));
    } catch {
      // Ignore storage quota issues safely
    }
  }
  return next;
}

export function deleteIsolatedTransition(
  ownerKey: string,
  transitionId: string,
  storage?: StorageLike | null,
): SavedTransitionPreset[] {
  const target = getSafeStorage(storage);
  const existing = loadIsolatedSavedTransitions(ownerKey, target);
  const next = existing.filter((item) => item.id !== transitionId);
  if (target) {
    try {
      target.setItem(getSavedTransitionsStorageKey(ownerKey), JSON.stringify(next));
    } catch {
      // Ignore storage errors safely
    }
  }
  return next;
}

export function replaceIsolatedSavedTransitions(
  ownerKey: string,
  items: SavedTransitionPreset[],
  storage?: StorageLike | null,
): SavedTransitionPreset[] {
  const target = getSafeStorage(storage);
  const clean: SavedTransitionPreset[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const validated = sanitizeSavedTransition(item, ownerKey);
    if (!validated || seen.has(validated.id)) continue;
    seen.add(validated.id);
    clean.push(validated);
  }
  const sorted = clean.sort((a, b) => b.createdAt - a.createdAt).slice(0, 40);
  if (target) {
    try {
      target.setItem(getSavedTransitionsStorageKey(ownerKey), JSON.stringify(sorted));
    } catch {
      // Ignore storage errors
    }
  }
  return sorted;
}

export function serializeProjectForOwnerDraft(
  project: EditStudioProject,
): EditStudioProject {
  const clean = sanitizeEditStudioProject(project);
  // Strip unrecoverable browser blob: URLs and bulky embedded AI reports so drafts restore safely across sessions
  const persistentPips = clean.pipOverlays.filter((pip) => {
    if (!pip.mediaSrc) return Boolean(pip.mediaSessionId);
    if (pip.mediaSrc.startsWith('blob:')) return Boolean(pip.mediaSessionId);
    if (pip.mediaSrc.startsWith('data:image/') && pip.mediaSrc.length > 260_000) {
      return false;
    }
    return true;
  });
  return {
    ...clean,
    pipOverlays: persistentPips,
    importedAeReport: null,
    aiInspectionReport: null,
  };
}

export function loadIsolatedEditDraft(
  ownerKey: string,
  storage?: StorageLike | null,
): EditStudioProject | null {
  const target = getSafeStorage(storage);
  if (!target || !ownerKey) return null;
  try {
    const raw = target.getItem(getEditDraftStorageKey(ownerKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ownerKey?: string; project?: Partial<EditStudioProject> };
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.ownerKey && parsed.ownerKey !== ownerKey) return null;
    return sanitizeEditStudioProject({
      ...DEFAULT_EDIT_PROJECT,
      ...(parsed.project || parsed),
    });
  } catch {
    return null;
  }
}

export function saveIsolatedEditDraft(
  ownerKey: string,
  project: EditStudioProject,
  storage?: StorageLike | null,
): void {
  const target = getSafeStorage(storage);
  if (!target || !ownerKey) return;
  try {
    const payload = {
      ownerKey,
      updatedAt: Date.now(),
      project: serializeProjectForOwnerDraft(project),
    };
    target.setItem(getEditDraftStorageKey(ownerKey), JSON.stringify(payload));
  } catch {
    // Ignore storage quota exceeded safely
  }
}

export function clearIsolatedEditDraft(
  ownerKey: string,
  storage?: StorageLike | null,
): void {
  const target = getSafeStorage(storage);
  if (!target || !ownerKey) return;
  try {
    target.removeItem(getEditDraftStorageKey(ownerKey));
  } catch {
    // Ignore storage error
  }
}

export function getEditProjectsLibraryStorageKey(ownerKey: string): string {
  return `${EDIT_PROJECTS_LIBRARY_KEY_PREFIX}${ownerKey}`;
}

export function loadIsolatedEditProjectLibrary(
  ownerKey: string,
  storage?: StorageLike | null,
): EditProjectLibraryItem[] {
  const target = getSafeStorage(storage);
  if (!target || !ownerKey) return [];
  try {
    const raw = target.getItem(getEditProjectsLibraryStorageKey(ownerKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list: EditProjectLibraryItem[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Partial<EditProjectLibraryItem>;
      if (obj.ownerKey && obj.ownerKey !== ownerKey) continue;
      const id = String(obj.id || obj.project?.id || '').trim();
      if (!id || seen.has(id) || !obj.project) continue;
      seen.add(id);
      const updatedAt = Number.isFinite(Number(obj.updatedAt)) ? Number(obj.updatedAt) : Date.now();
      const project = sanitizeEditStudioProject({ ...obj.project, id, updatedAt });
      list.push({ id, ownerKey, updatedAt, project });
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 16);
  } catch {
    return [];
  }
}

export function saveProjectToIsolatedLibrary(
  ownerKey: string,
  project: EditStudioProject,
  storage?: StorageLike | null,
): EditProjectLibraryItem[] {
  const target = getSafeStorage(storage);
  const existing = loadIsolatedEditProjectLibrary(ownerKey, target);
  const projId =
    project.id && project.id.trim()
      ? project.id.trim().slice(0, 64)
      : `proj-${Date.now().toString(36)}`;
  const now = Date.now();
  const safeProj = serializeProjectForOwnerDraft({
    ...project,
    id: projId,
    updatedAt: now,
  });
  const entry: EditProjectLibraryItem = {
    id: projId,
    ownerKey,
    updatedAt: now,
    project: safeProj,
  };
  const next = [entry, ...existing.filter((item) => item.id !== projId)].slice(0, 16);
  if (target) {
    try {
      target.setItem(getEditProjectsLibraryStorageKey(ownerKey), JSON.stringify(next));
    } catch {
      // Ignore quota exceeded
    }
  }
  return next;
}

export function duplicateProjectInIsolatedLibrary(
  ownerKey: string,
  projectId: string,
  storage?: StorageLike | null,
): { library: EditProjectLibraryItem[]; duplicated: EditProjectLibraryItem | null } {
  const existing = loadIsolatedEditProjectLibrary(ownerKey, storage);
  const src = existing.find((item) => item.id === projectId);
  if (!src) return { library: existing, duplicated: null };
  const newId = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const copyProj: EditStudioProject = {
    ...src.project,
    id: newId,
    projectName: `${src.project.projectName} (Copy)`.slice(0, 80),
    updatedAt: Date.now(),
  };
  const next = saveProjectToIsolatedLibrary(ownerKey, copyProj, storage);
  const duplicated = next.find((item) => item.id === newId) || null;
  return { library: next, duplicated };
}

export function deleteProjectFromIsolatedLibrary(
  ownerKey: string,
  projectId: string,
  storage?: StorageLike | null,
): EditProjectLibraryItem[] {
  const target = getSafeStorage(storage);
  const existing = loadIsolatedEditProjectLibrary(ownerKey, target);
  const next = existing.filter((item) => item.id !== projectId);
  if (target) {
    try {
      target.setItem(getEditProjectsLibraryStorageKey(ownerKey), JSON.stringify(next));
    } catch {
      // Ignore error
    }
  }
  return next;
}

