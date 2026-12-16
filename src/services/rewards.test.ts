import { describe, expect, it } from 'vitest';
import { makeDb, T0 } from '../test/serviceHarness';
import { createFakeLlm } from '../test/fakeLlm';
import { addReward, addRewards, settleSession } from './rewards';
import { updateSettings } from '../db/seed';
import { finishPlacement, setManualMastery, startPlacement } from './placement';
import { finishSession, startLessonSession, submitAnswer } from './session';
import { loadSnapshot } from './snapshot';

async function masterG1(db: Awaited<ReturnType<typeof makeDb>>) {
  const llm = createFakeLlm();
  const session = await startLessonSession(db, llm, { now: T0 });
  const cards = await db.cards.bulkGet(session.cardIds);
  for (const c of cards) {
    await submitAnswer(db, llm, { sessionId: session.id, cardId: c!.id, answer: c!.reference, now: T0 });
    // One review is not enough for full weight; stand in for repeated reviews.
    const fresh = (await db.cards.get(c!.id))!;
    await db.cards.update(c!.id, { fsrs: { ...fresh.fsrs, stability: 30 } });
  }
  await finishSession(db, session.id, T0);
  return session;
}

describe('rewards', () => {
  it('adds single and bulk rewards', async () => {
    const db = await makeDb();
    const r = await addReward(db, { sessionId: null, currency: 'xp', reason: 'answer_correct', amount: 5, refId: null, createdAt: T0 });
    expect(r.id).toBeTruthy();
    const rows = await addRewards(db, [
      { sessionId: null, currency: 'francs', reason: 'purchase', amount: -3, refId: 'x', createdAt: T0 },
    ]);
    expect(rows).toHaveLength(1);
    expect(await db.rewards.count()).toBe(2);
  });

  it('grants node_mastered exactly once however often settle runs', async () => {
    const db = await makeDb();
    const session = await masterG1(db);
    for (let i = 0; i < 3; i++) await settleSession(db, session.id, T0);
    const rows = await db.rewards.where('reason').equals('node_mastered').toArray();
    expect(rows.map((r) => r.currency).sort()).toEqual(['francs', 'xp']);
    expect(rows.every((r) => r.refId === 'g1')).toBe(true);
    const snap = await loadSnapshot(db, T0);
    expect(snap.everMasteredIds.has('g1')).toBe(true);
    expect(snap.xp).toBe(60 + 100);
    const row = await db.sessions.get(session.id);
    expect(row!.xpEarned).toBe(snap.xp);
    expect(row!.francsEarned).toBe(snap.francs);
  });

  it('grants each rank-up once: 100 francs and 1 parcel per rank', async () => {
    const db = await makeDb();
    const session = await masterG1(db); // 160 xp -> rank 2
    let rankUps = await db.rewards.where('reason').equals('rank_up').toArray();
    expect(rankUps.filter((r) => r.currency === 'francs').map((r) => [r.refId, r.amount])).toEqual([['2', 100]]);
    expect(rankUps.filter((r) => r.currency === 'parcel').map((r) => [r.refId, r.amount])).toEqual([['2', 1]]);

    await addReward(db, { sessionId: session.id, currency: 'xp', reason: 'perk_bonus', amount: 600, refId: null, createdAt: T0 });
    for (let i = 0; i < 3; i++) await settleSession(db, session.id, T0);
    rankUps = await db.rewards.where('reason').equals('rank_up').toArray();
    const francs = rankUps.filter((r) => r.currency === 'francs');
    expect(francs.map((r) => r.refId).sort()).toEqual(['2', '3', '4']);
    expect(francs.every((r) => r.amount === 100)).toBe(true);
    expect(rankUps.filter((r) => r.currency === 'parcel')).toHaveLength(3);
    expect((await loadSnapshot(db, T0)).parcels).toBe(3);
  });

  it('pays no node_mastered after a clean placement followed by one lesson', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const p = await startPlacement(db, llm, T0);
    for (const id of p.cardIds) {
      await submitAnswer(db, llm, { sessionId: p.id, cardId: id, answer: (await db.cards.get(id))!.reference, now: T0 });
    }
    await finishPlacement(db, p.id, T0);
    const session = await startLessonSession(db, llm, { now: T0 });
    for (const id of session.cardIds) {
      const card = (await db.cards.get(id))!;
      await submitAnswer(db, llm, { sessionId: session.id, cardId: id, answer: card.reference, now: T0 });
    }
    await finishSession(db, session.id, T0);
    expect(await db.rewards.where('reason').equals('node_mastered').count()).toBe(0);
  });

  it('pays no node_mastered when a hand-marked node is only mastered with the manual credit', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    await updateSettings(db, { sessionLength: 3 });
    await setManualMastery(db, 'g1', true, T0);
    const session = await startLessonSession(db, llm, { now: T0, preferredNodeId: 'g1' });
    expect(session.cardIds.length).toBeLessThan(4);
    for (const id of session.cardIds) {
      const card = (await db.cards.get(id))!;
      await submitAnswer(db, llm, { sessionId: session.id, cardId: id, answer: card.reference, now: T0 });
      const fresh = (await db.cards.get(id))!;
      await db.cards.update(id, { fsrs: { ...fresh.fsrs, stability: 30 } });
    }
    await finishSession(db, session.id, T0);
    const view = (await loadSnapshot(db, T0)).views.find((v) => v.node.id === 'g1')!;
    expect(view.status).toBe('mastered');
    expect(view.evidenceMastered).toBe(false);
    expect(await db.rewards.where('reason').equals('node_mastered').count()).toBe(0);
  });

  it('ignores an unknown session', async () => {
    const db = await makeDb();
    await expect(settleSession(db, 'nope', T0)).resolves.toBeUndefined();
  });
});
