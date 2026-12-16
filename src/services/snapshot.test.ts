import { describe, expect, it } from 'vitest';
import { makeDb, T0 } from '../test/serviceHarness';
import { createFakeLlm } from '../test/fakeLlm';
import { loadSnapshot } from './snapshot';
import { startLessonSession } from './session';

describe('loadSnapshot', () => {
  it('derives an empty snapshot', async () => {
    const db = await makeDb();
    const s = await loadSnapshot(db, T0);
    expect(s.nodes).toHaveLength(5);
    expect(s.xp).toBe(0);
    expect(s.rank.rank).toBe(1);
    expect(s.dueReviewCount).toBe(0);
    expect(s.activeSession).toBeNull();
    expect(s.views.find((v) => v.node.id === 'g1')!.status).toBe('available');
  });

  it('reports the unfinished lesson as the active session', async () => {
    const db = await makeDb();
    const session = await startLessonSession(db, createFakeLlm(), { now: T0 });
    const s = await loadSnapshot(db, T0);
    expect(s.activeSession?.id).toBe(session.id);
    expect(s.cards).toHaveLength(6);
  });
});
