import { describe, expect, it } from 'vitest';
import { PLACEMENT } from '../domain/constants';
import { createFakeLlm } from '../test/fakeLlm';
import { makeDb, T0 } from '../test/serviceHarness';
import { finishPlacement, placementProgress, setManualMastery, skipPlacement, startPlacement } from './placement';
import { getSessionCards, submitAnswer } from './session';
import { getSettings } from '../db/seed';

type Db = Awaited<ReturnType<typeof makeDb>>;

async function answer(db: Db, llm: ReturnType<typeof createFakeLlm>, sessionId: string, from: number, to: number, ok: boolean) {
  const s = (await db.sessions.get(sessionId))!;
  const cards = await getSessionCards(db, s);
  for (let i = from; i < to; i++) {
    await submitAnswer(db, llm, { sessionId, cardId: cards[i].id, answer: ok ? cards[i].reference : 'nope', now: T0 });
  }
}

describe('placement', () => {
  it('builds band-ordered cards and resumes', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startPlacement(db, llm, T0);
    expect(s.kind).toBe('placement');
    expect(s.cardIds).toHaveLength(3 * PLACEMENT.itemsPerBand);
    const cards = await getSessionCards(db, s);
    const bands = cards.map((c) => (c.nodeId === 'g3' ? 'B1' : c.nodeId === 'g2' || c.nodeId === 's1' ? 'A2' : 'A1'));
    expect(bands).toEqual([...bands].sort());
    expect((await startPlacement(db, llm, T0)).id).toBe(s.id);
    expect(llm.calls.generatePlacement).toBe(1);
    expect(await placementProgress(db, s.id)).toEqual({ index: 0, total: 21, shouldStop: false, hasPending: false });
  });

  it('stops after three misses in a band and marks lower bands mastered', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startPlacement(db, llm, T0);
    await answer(db, llm, s.id, 0, 7, true); // A1
    await answer(db, llm, s.id, 7, 9, false);
    expect((await placementProgress(db, s.id)).shouldStop).toBe(false);
    await answer(db, llm, s.id, 9, 10, false);
    const p = await placementProgress(db, s.id);
    expect(p).toMatchObject({ index: 10, shouldStop: true, hasPending: false });

    const out = await finishPlacement(db, s.id, T0 + 5);
    expect(out.stoppedBand).toBe('A2');
    expect(out.masteredNodeIds).toEqual(['g1', 'v1']);
    const nodes = await db.nodes.toArray();
    expect(nodes.filter((n) => n.manualStatus === 'mastered').map((n) => n.id).sort()).toEqual(['g1', 'v1']);
    expect(nodes.find((n) => n.id === 'g1')!.manualAt).toBe(T0 + 5);
    expect((await getSettings(db)).placementDone).toBe(true);
    expect((await db.sessions.get(s.id))!.finishedAt).toBe(T0 + 5);
    expect(await db.rewards.where('reason').equals('session_complete').count()).toBe(0);

    // idempotent
    const again = await finishPlacement(db, s.id, T0 + 9999);
    expect(again).toEqual(out);
    expect((await db.nodes.get('g1'))!.manualAt).toBe(T0 + 5);
    // Placement pays no mastery rewards; they are earned later through lessons.
    expect(await db.rewards.where('reason').equals('node_mastered').count()).toBe(0);
  });

  it('treats a full run as finished', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startPlacement(db, llm, T0);
    await answer(db, llm, s.id, 0, 21, true);
    expect((await placementProgress(db, s.id)).shouldStop).toBe(true);
    const out = await finishPlacement(db, s.id, T0);
    expect(out.stoppedBand).toBeNull();
    expect(out.masteredNodeIds).toHaveLength(5);
  });

  it('flags queued answers', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startPlacement(db, llm, T0);
    llm.failWith('offline');
    await answer(db, llm, s.id, 0, 2, true);
    expect(await placementProgress(db, s.id)).toMatchObject({ index: 0, hasPending: true });
  });

  it('drops unknown node ids and fails on an empty result', async () => {
    const db = await makeDb();
    const llm = createFakeLlm({
      placementItems: [
        { nodeId: 'ghost', cefr: 'A1', shape: 'translate', prompt: 'p', reference: 'r' },
        { nodeId: 'g2', cefr: 'A2', shape: 'translate', prompt: 'p2', reference: 'r2' },
        { nodeId: 'g1', cefr: 'A1', shape: 'translate', prompt: 'p1', reference: 'r1' },
      ],
    });
    const s = await startPlacement(db, llm, T0);
    const cards = await getSessionCards(db, s);
    expect(cards.map((c) => c.nodeId)).toEqual(['g1', 'g2']);

    const db2 = await makeDb();
    const bad = createFakeLlm({ placementItems: [{ nodeId: 'ghost', cefr: 'A1', shape: 'translate', prompt: 'p', reference: 'r' }] });
    await expect(startPlacement(db2, bad, T0)).rejects.toMatchObject({ kind: 'bad_output' });
  });

  it('propagates LlmError from generation', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    llm.failWith('no_key');
    await expect(startPlacement(db, llm, T0)).rejects.toMatchObject({ kind: 'no_key' });
  });

  it('skip sets placementDone and deletes the open session, keeping cards', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    await startPlacement(db, llm, T0);
    await skipPlacement(db);
    expect((await getSettings(db)).placementDone).toBe(true);
    expect(await db.sessions.count()).toBe(0);
    expect(await db.cards.count()).toBe(21);
  });

  it('sets and clears manual mastery', async () => {
    const db = await makeDb();
    await setManualMastery(db, 'g1', true, T0);
    expect(await db.nodes.get('g1')).toMatchObject({ manualStatus: 'mastered', manualAt: T0 });
    await setManualMastery(db, 'g1', false, T0 + 1);
    expect(await db.nodes.get('g1')).toMatchObject({ manualStatus: null, manualAt: null });
  });
});
