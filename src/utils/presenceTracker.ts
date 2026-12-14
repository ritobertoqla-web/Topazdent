export const PRESENCE_TTL_MS = 75_000;
const MAX_STORED_VISITOR_IDS = 10_000;

export interface PresenceStoreState {
  activeVisitors: Record<string, number>;
  knownVisitorIds: string[];
  totalVisitorsCount: number;
}

export interface PresenceSnapshot {
  onlineCount: number;
  totalUsersCount: number;
}

export function createInitialPresenceState(
  raw?: Partial<PresenceStoreState> | null,
): PresenceStoreState {
  const activeVisitors: Record<string, number> = {};
  if (raw?.activeVisitors && typeof raw.activeVisitors === 'object') {
    for (const [key, ts] of Object.entries(raw.activeVisitors)) {
      const clean = sanitizeVisitorId(key);
      if (clean && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
        activeVisitors[clean] = ts;
      }
    }
  }

  const seen = new Set<string>();
  const knownVisitorIds: string[] = [];
  if (Array.isArray(raw?.knownVisitorIds)) {
    for (const id of raw.knownVisitorIds) {
      const clean = sanitizeVisitorId(id);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        knownVisitorIds.push(clean);
      }
    }
  }

  const storedTotal = Number(raw?.totalVisitorsCount);
  const totalVisitorsCount = Math.max(
    knownVisitorIds.length,
    Number.isFinite(storedTotal) && storedTotal >= 0 ? Math.floor(storedTotal) : 0,
  );

  return {
    activeVisitors,
    knownVisitorIds: knownVisitorIds.slice(-MAX_STORED_VISITOR_IDS),
    totalVisitorsCount,
  };
}

export function sanitizeVisitorId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80);
  return cleaned.length >= 2 ? cleaned : '';
}

export function pruneExpiredActiveVisitors(
  state: PresenceStoreState,
  nowMs: number,
  ttlMs = PRESENCE_TTL_MS,
): boolean {
  let pruned = false;
  for (const [id, lastSeen] of Object.entries(state.activeVisitors)) {
    if (!Number.isFinite(lastSeen) || nowMs - lastSeen > ttlMs) {
      delete state.activeVisitors[id];
      pruned = true;
    }
  }
  return pruned;
}

export function recordPresenceHeartbeat(
  state: PresenceStoreState,
  params: {
    visitorId: string;
    nowMs: number;
    registeredUsersCount?: number;
    ttlMs?: number;
  },
): PresenceSnapshot & { isNewVisitor: boolean } {
  const nowMs = Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
  const ttlMs = params.ttlMs ?? PRESENCE_TTL_MS;
  pruneExpiredActiveVisitors(state, nowMs, ttlMs);

  const cleanId = sanitizeVisitorId(params.visitorId);
  let isNewVisitor = false;

  if (cleanId) {
    state.activeVisitors[cleanId] = nowMs;
    if (!state.knownVisitorIds.includes(cleanId)) {
      isNewVisitor = true;
      state.knownVisitorIds.push(cleanId);
      if (state.knownVisitorIds.length > MAX_STORED_VISITOR_IDS) {
        state.knownVisitorIds.splice(
          0,
          state.knownVisitorIds.length - MAX_STORED_VISITOR_IDS,
        );
      }
      state.totalVisitorsCount = Math.max(
        state.totalVisitorsCount + 1,
        state.knownVisitorIds.length,
      );
    }
  }

  const onlineCount = Math.max(1, Object.keys(state.activeVisitors).length);
  const regCount = Math.max(0, Math.floor(Number(params.registeredUsersCount || 0)));
  const totalUsersCount = Math.max(
    onlineCount,
    state.totalVisitorsCount,
    regCount,
  );

  return {
    onlineCount,
    totalUsersCount,
    isNewVisitor,
  };
}

export function removeActiveVisitor(
  state: PresenceStoreState,
  params: {
    visitorId: string;
    nowMs: number;
    registeredUsersCount?: number;
    ttlMs?: number;
  },
): PresenceSnapshot {
  const nowMs = Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
  pruneExpiredActiveVisitors(state, nowMs, params.ttlMs ?? PRESENCE_TTL_MS);

  const cleanId = sanitizeVisitorId(params.visitorId);
  if (cleanId) {
    delete state.activeVisitors[cleanId];
  }

  return getPresenceSnapshot(state, nowMs, params.registeredUsersCount, params.ttlMs);
}

export function getPresenceSnapshot(
  state: PresenceStoreState,
  nowMs: number,
  registeredUsersCount = 0,
  ttlMs = PRESENCE_TTL_MS,
): PresenceSnapshot {
  pruneExpiredActiveVisitors(state, nowMs, ttlMs);
  const onlineCount = Object.keys(state.activeVisitors).length;
  const regCount = Math.max(0, Math.floor(Number(registeredUsersCount || 0)));
  const totalUsersCount = Math.max(
    onlineCount,
    state.totalVisitorsCount,
    regCount,
  );
  return {
    onlineCount,
    totalUsersCount,
  };
}
