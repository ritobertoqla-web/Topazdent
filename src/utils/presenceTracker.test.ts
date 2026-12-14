import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PRESENCE_TTL_MS,
  createInitialPresenceState,
  getPresenceSnapshot,
  recordPresenceHeartbeat,
  removeActiveVisitor,
} from './presenceTracker';

test('presenceTracker tracks real-time online visitors, cumulative total users, TTL expiry, and explicit leave', () => {
  const state = createInitialPresenceState();
  const t0 = 1_700_000_000_000;

  const first = recordPresenceHeartbeat(state, {
    visitorId: 'vis-alpha-1',
    nowMs: t0,
    registeredUsersCount: 0,
  });
  assert.equal(first.onlineCount, 1);
  assert.equal(first.totalUsersCount, 1);
  assert.equal(first.isNewVisitor, true);

  // Repeat heartbeat from same visitor updates timestamp without inflating total
  const repeat = recordPresenceHeartbeat(state, {
    visitorId: 'vis-alpha-1',
    nowMs: t0 + 15_000,
    registeredUsersCount: 0,
  });
  assert.equal(repeat.onlineCount, 1);
  assert.equal(repeat.totalUsersCount, 1);
  assert.equal(repeat.isNewVisitor, false);

  // Second concurrent global user joins
  const second = recordPresenceHeartbeat(state, {
    visitorId: 'vis-beta-2',
    nowMs: t0 + 20_000,
    registeredUsersCount: 0,
  });
  assert.equal(second.onlineCount, 2);
  assert.equal(second.totalUsersCount, 2);
  assert.equal(second.isNewVisitor, true);

  // First visitor leaves explicitly (pagehide beacon) -> online drops to 1, total remains 2
  const afterLeave = removeActiveVisitor(state, {
    visitorId: 'vis-alpha-1',
    nowMs: t0 + 25_000,
  });
  assert.equal(afterLeave.onlineCount, 1);
  assert.equal(afterLeave.totalUsersCount, 2);

  // Second visitor expires after TTL -> online drops to 0, total respects registeredUsersCount floor if higher
  const expired = getPresenceSnapshot(
    state,
    t0 + 25_000 + PRESENCE_TTL_MS + 1000,
    5,
  );
  assert.equal(expired.onlineCount, 0);
  assert.equal(expired.totalUsersCount, 5);
});
