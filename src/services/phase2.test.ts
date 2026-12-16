import { describe, expect, it } from 'vitest';
import { DAY_MS, localDateString } from '../domain/dates';
import { REWARDS } from '../domain/constants';
import { cycleRange } from '../domain/cycle';
import { shopStock } from '../domain/shop';
import { traitForExercise } from '../domain/traits';
import type { CatalogItem, GearSlot, Perk } from '../domain/types';
import { itemCatalog } from '../seed';
import { updateSettings } from '../db/seed';
import { createFakeLlm } from '../test/fakeLlm';
import { makeDb, T0 } from '../test/serviceHarness';
import { buyItem, equipItem } from './gear';
import { addReward, settleSession } from './rewards';
import { finishSession, getSessionSummary, gradePending, startLessonSession, submitAnswer } from './session';
import { loadSnapshot } from './snapshot';

type Db = Awaited<ReturnType<typeof makeDb>>;

async function runSession(
  db: Db,
  now: number,
  opts: { node?: string; catalog?: CatalogItem[]; stability?: number } = {},
) {
  const llm = createFakeLlm();
  const session = await startLessonSession(db, llm, { now, preferredNodeId: opts.node ?? null });
  for (const id of session.cardIds) {
    const card = (await db.cards.get(id))!;
    await submitAnswer(db, llm, { sessionId: session.id, cardId: id, answer: card.reference, now });
    if (opts.stability) {
      const fresh = (await db.cards.get(id))!;
      await db.cards.update(id, { fsrs: { ...fresh.fsrs, stability: opts.stability } });
    }
  }
  await finishSession(db, session.id, now, opts.catalog);
  return session;
}
const count = (db: Db, reason: string, currency?: string) =>
  db.rewards.filter((r) => r.reason === reason && (!currency || r.currency === currency)).count();

describe('phase 2 (a): closing a case', () => {
  it('writes case_closed and one parcel exactly once, and lists it in the dossier', async () => {
    const db = await makeDb();
    await runSession(db, T0, { node: 'g1', stability: 30 });
    expect(await count(db, 'case_closed')).toBe(0);
    const s = await runSession(db, T0, { node: 's1', stability: 30 });
    for (let i = 0; i < 3; i++) await settleSession(db, s.id, T0);

    const closed = await db.rewards.where('reason').equals('case_closed').toArray();
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({ currency: 'parcel', amount: REWARDS.caseClosed.parcels, refId: 's1', sessionId: s.id });
    const snap = await loadSnapshot(db, T0);
    expect(snap.closedCases.map((c) => c.node.id)).toEqual(['s1']);
    expect(snap.closedCases[0].node.canDo).toBe('I can do it');
    const summary = await getSessionSummary(db, s.id);
    expect(summary.closedCases.map((n) => n.id)).toEqual(['s1']);
    expect(summary.parcels).toBeGreaterThanOrEqual(1);
  });

  it('closes no case for a grammar node', async () => {
    const db = await makeDb();
    await runSession(db, T0, { node: 'g1', stability: 30 });
    expect(await count(db, 'node_mastered', 'xp')).toBe(1);
    expect(await count(db, 'case_closed')).toBe(0);
  });
});

describe('phase 2 (b): gear changes the next session', () => {
  it('a bought and equipped trait item adds perk_bonus on matching exercises', async () => {
    const real = itemCatalog.items;
    const wanted = (i: CatalogItem) =>
      i.rankRequired <= 2 && i.perk.kind === 'trait' && i.perk.trait === traitForExercise('grammar', 'translate') && i.perk.currency === 'xp';
    // Find a cycle whose shop stocks such an item (rank 2 after the head-start XP below).
    let cycle = -1;
    let target: CatalogItem | undefined;
    for (let k = 0; k < 400 && !target; k++) {
      target = shopStock(real, k).find(wanted);
      if (target) cycle = k;
    }
    expect(target).toBeDefined();
    const dbBase = await makeDb();
    const anchor = (await dbBase.settings.get('settings'))!.cycleAnchor;
    const now = cycleRange(cycle, anchor, 6).startMs + DAY_MS / 2;

    const prime = async (db: Db) => {
      await addReward(db, { sessionId: null, currency: 'xp', reason: 'answer_correct', amount: 200, refId: null, createdAt: now });
      await addReward(db, { sessionId: null, currency: 'francs', reason: 'session_complete', amount: 1000, refId: null, createdAt: now });
    };
    await prime(dbBase);
    const without = await runSession(dbBase, now, { node: 'g1' });

    const dbGear = await makeDb();
    await prime(dbGear);
    const row = await buyItem(dbGear, target!.id, now);
    await equipItem(dbGear, row.id);
    const snapBefore = await loadSnapshot(dbGear, now);
    expect(snapBefore.equipped[target!.slot as GearSlot]?.id).toBe(target!.id);
    const withGear = await runSession(dbGear, now, { node: 'g1' });

    const a = await getSessionSummary(dbBase, without.id);
    const b = await getSessionSummary(dbGear, withGear.id);
    expect(a.perkBonusXp).toBe(0);
    expect(b.perkBonusXp).toBeGreaterThan(0);
    expect(b.xp - a.xp).toBe(b.perkBonusXp);
    const rows = await dbGear.rewards.where('reason').equals('perk_bonus').toArray();
    expect(rows.every((r) => r.refId && r.sessionId === withGear.id)).toBe(true);
    // Perks only change rewards: the same answers, the same verdicts.
    expect(b.correct).toBe(a.correct);
  });
});

describe('perks in sessions (hand-built catalog)', () => {
  const sweep: CatalogItem = { id: 'sw', name: 'sw', slot: 'curio', rarity: 'rare', rankRequired: 1, price: 1, perk: { kind: 'cleanSweep', bonusXp: 30 }, description: '', svg: 'x' };
  const grit: CatalogItem = { id: 'gr', name: 'gr', slot: 'hat', rarity: 'common', rankRequired: 1, price: 1, perk: { kind: 'trait', trait: 'grit', currency: 'xp', percent: 50 } as Perk, description: '', svg: 'x' };
  const catalog = [sweep, grit];
  const own = (db: Db, itemId: string, slot: GearSlot) =>
    db.inventory.add({ id: 'inv-' + itemId, itemId, source: 'shop', acquiredAt: T0, equippedSlot: slot });

  it('pays the clean sweep once when a session with a review leaves nothing due', async () => {
    const db = await makeDb();
    await own(db, 'sw', 'curio');
    // Three cards in the first session so a later six-card session can review all of them.
    await updateSettings(db, { sessionLength: 3 });
    const first = await runSession(db, T0, { node: 'g1', catalog });
    await updateSettings(db, { sessionLength: 6 });
    expect(await count(db, 'clean_sweep')).toBe(0); // no review in the first session
    const later = T0 + 3 * DAY_MS;
    const second = await runSession(db, later, { node: 'g1', catalog });
    const sweeps = await db.rewards.where('reason').equals('clean_sweep').toArray();
    expect(sweeps).toHaveLength(1);
    expect(sweeps[0]).toMatchObject({ currency: 'xp', amount: 30, sessionId: second.id, refId: second.id });
    await finishSession(db, second.id, later, catalog);
    expect(await count(db, 'clean_sweep')).toBe(1);
    expect((await getSessionSummary(db, second.id)).cleanSweepXp).toBe(30);
    expect((await getSessionSummary(db, first.id)).cleanSweepXp).toBe(0);
  });

  it('pays the clean sweep after reviews queued offline at finish are graded', async () => {
    const db = await makeDb();
    await own(db, 'sw', 'curio');
    await updateSettings(db, { sessionLength: 3 });
    await runSession(db, T0, { node: 'g1', catalog });
    await updateSettings(db, { sessionLength: 6 });
    const later = T0 + 3 * DAY_MS;
    const llm = createFakeLlm();
    const s = await startLessonSession(db, llm, { now: later, preferredNodeId: 'g1' });
    llm.failWith('offline');
    for (const id of s.cardIds) {
      await submitAnswer(db, llm, { sessionId: s.id, cardId: id, answer: (await db.cards.get(id))!.reference, now: later });
    }
    await finishSession(db, s.id, later, catalog);
    expect(await count(db, 'clean_sweep')).toBe(0);
    llm.failWith(null);
    for (let i = 0; i < 2; i++) await gradePending(db, llm, later, catalog);
    const sweeps = await db.rewards.where('reason').equals('clean_sweep').toArray();
    expect(sweeps).toHaveLength(1);
    expect(sweeps[0]).toMatchObject({ amount: 30, sessionId: s.id });
  });

  it('pays no clean sweep while another review is still due, or without the perk', async () => {
    const db = await makeDb();
    await own(db, 'sw', 'curio');
    await updateSettings(db, { sessionLength: 3 });
    await runSession(db, T0, { node: 'g1', catalog });
    await updateSettings(db, { sessionLength: 6 });
    const later = T0 + 3 * DAY_MS;
    const llm = createFakeLlm();
    const s = await startLessonSession(db, llm, { now: later, preferredNodeId: 'g1' });
    // A due card from outside this session stays due at finish.
    const some = (await db.cards.toArray())[0];
    await db.cards.add({
      ...some,
      id: 'outside',
      fsrs: { ...some.fsrs, reps: 1, due: later - 1 },
      due: later - 1,
    });
    for (const id of s.cardIds) {
      await submitAnswer(db, llm, { sessionId: s.id, cardId: id, answer: (await db.cards.get(id))!.reference, now: later });
    }
    await finishSession(db, s.id, later, catalog);
    expect(await count(db, 'clean_sweep')).toBe(0);

    const db2 = await makeDb();
    await updateSettings(db2, { sessionLength: 3 });
    await runSession(db2, T0, { node: 'g1', catalog });
    await updateSettings(db2, { sessionLength: 6 });
    await runSession(db2, T0 + 3 * DAY_MS, { node: 'g1', catalog });
    expect(await count(db2, 'clean_sweep')).toBe(0);
  });

  const trait = (id: string, slot: GearSlot, trait: 'logic' | 'charm', currency: 'xp' | 'francs', percent: number): CatalogItem => ({
    id, name: id, slot, rarity: 'common', rankRequired: 1, price: 1, perk: { kind: 'trait', trait, currency, percent } as Perk, description: '', svg: 'x',
  });
  const both = (currency: 'xp' | 'francs', percent: number) => [
    trait('t-logic', 'hat', 'logic', currency, percent),
    trait('t-charm', 'coat', 'charm', currency, percent),
  ];

  it('+10% XP over six correct answers pays exactly +6 XP, in one row, however often it settles', async () => {
    const db = await makeDb();
    const cat = both('xp', 10);
    await own(db, 't-logic', 'hat');
    await own(db, 't-charm', 'coat');
    const s = await runSession(db, T0, { node: 'g1', catalog: cat });
    for (let i = 0; i < 3; i++) await settleSession(db, s.id, T0, cat);
    const sum = await getSessionSummary(db, s.id);
    expect(sum.correct).toBe(6);
    expect(sum.perkBonusXp).toBe(6);
    const rows = await db.rewards.where('reason').equals('perk_bonus').toArray();
    expect(rows.map((r) => [r.currency, r.amount, r.refId])).toEqual([['xp', 6, s.id]]);
  });

  it('+10% francs over six correct answers pays nothing; +20% over ten pays 2', async () => {
    const db = await makeDb();
    await own(db, 't-logic', 'hat');
    await own(db, 't-charm', 'coat');
    const small = await runSession(db, T0, { node: 'g1', catalog: both('francs', 10) });
    expect((await getSessionSummary(db, small.id)).perkBonusFrancs).toBe(0);
    expect(await count(db, 'perk_bonus')).toBe(0);

    const db2 = await makeDb();
    await own(db2, 't-logic', 'hat');
    await own(db2, 't-charm', 'coat');
    await updateSettings(db2, { sessionLength: 10 });
    const big = await runSession(db2, T0, { node: 'g1', catalog: both('francs', 20) });
    const sum = await getSessionSummary(db2, big.id);
    expect(sum.correct).toBe(10);
    expect(sum.perkBonusFrancs).toBe(2);
  });

  it('applies grit perks to reviews only', async () => {
    const db = await makeDb();
    await own(db, 'gr', 'hat');
    const first = await runSession(db, T0, { node: 'g1', catalog });
    expect((await getSessionSummary(db, first.id)).perkBonusXp).toBe(0);
    const second = await runSession(db, T0 + 3 * DAY_MS, { node: 'g1', catalog });
    expect((await getSessionSummary(db, second.id)).perkBonusXp).toBeGreaterThan(0);
  });
});

describe('phase 2 (c): cycle pips and rewards', () => {
  it('advances sessionsDone and grants cycle_target exactly once', async () => {
    const db = await makeDb();
    await updateSettings(db, { cycleTarget: 2 });
    expect((await loadSnapshot(db, T0)).cycle.sessionsDone).toBe(0);
    const s1 = await runSession(db, T0);
    let snap = await loadSnapshot(db, T0);
    expect(snap.cycle).toMatchObject({ sessionsDone: 1, met: false, index: 0 });
    expect(snap.streak).toBe(0);
    expect(await count(db, 'cycle_target')).toBe(0);

    const s2 = await runSession(db, T0);
    snap = await loadSnapshot(db, T0);
    expect(snap.cycle).toMatchObject({ sessionsDone: 2, met: true });
    expect(snap.streak).toBe(1);
    for (let i = 0; i < 3; i++) await settleSession(db, s2.id, T0);
    const rows = await db.rewards.where('reason').equals('cycle_target').toArray();
    const start = localDateString(snap.cycle.startMs);
    expect(rows.map((r) => [r.currency, r.amount, r.refId]).sort()).toEqual([
      ['francs', REWARDS.cycleTarget.francs, start],
      ['xp', REWARDS.cycleTarget.xp, start],
    ]);
    expect(await count(db, 'perfect_cycle')).toBe(0);
    expect((await getSessionSummary(db, s2.id)).cycleTargetMet).toBe(true);
    expect((await getSessionSummary(db, s1.id)).cycleTargetMet).toBe(false);

    await runSession(db, T0);
    expect(await count(db, 'cycle_target')).toBe(2); // still just the one xp + one francs pair
  });

  it('pays a perfect cycle once, with a parcel', async () => {
    const db = await makeDb();
    await updateSettings(db, { cycleLength: 1, cycleTarget: 1 });
    const s = await runSession(db, T0);
    for (let i = 0; i < 2; i++) await settleSession(db, s.id, T0);
    const perfect = await db.rewards.where('reason').equals('perfect_cycle').toArray();
    expect(perfect.map((r) => [r.currency, r.amount]).sort()).toEqual([
      ['francs', REWARDS.perfectCycle.francs],
      ['parcel', REWARDS.perfectCycle.parcels],
      ['xp', REWARDS.perfectCycle.xp],
    ]);
    expect((await getSessionSummary(db, s.id)).perfectCycle).toBe(true);
    // The next day is a new cycle and pays again.
    await runSession(db, T0 + DAY_MS);
    expect(await count(db, 'perfect_cycle', 'parcel')).toBe(2);
    expect(await count(db, 'cycle_target', 'xp')).toBe(2);
    expect((await loadSnapshot(db, T0 + DAY_MS)).streak).toBe(2);
  });

  it('pays a new cycle after the anchor moves forward when no paid cycle overlaps it', async () => {
    const db = await makeDb();
    await updateSettings(db, { cycleTarget: 1 });
    await runSession(db, T0);
    expect(await count(db, 'cycle_target', 'xp')).toBe(1);
    await updateSettings(db, { cycleAnchor: localDateString(T0 + DAY_MS) });
    await runSession(db, T0 + 2 * DAY_MS);
    expect(await count(db, 'cycle_target', 'xp')).toBe(2);
  });

  it('does not pay twice when the cycle length changes on the same day', async () => {
    const db = await makeDb();
    await updateSettings(db, { cycleTarget: 1, cycleLength: 6 });
    await runSession(db, T0);
    expect(await count(db, 'cycle_target', 'xp')).toBe(1);
    await updateSettings(db, { cycleLength: 3 });
    await runSession(db, T0);
    expect(await count(db, 'cycle_target', 'xp')).toBe(1);
  });

  it('does not pay cycle rewards for placement sessions', async () => {
    const db = await makeDb();
    await updateSettings(db, { cycleTarget: 1 });
    await db.sessions.add({
      id: 'p', kind: 'placement', startedAt: T0, finishedAt: T0, cardIds: [], nodeId: null,
      focusTag: null, score: 0, xpEarned: 0, francsEarned: 0,
    });
    await settleSession(db, 'p', T0);
    expect(await count(db, 'cycle_target')).toBe(0);
    expect((await loadSnapshot(db, T0)).cycle.sessionsDone).toBe(0);
  });
});

describe('snapshot extras', () => {
  it('exposes traits, equipped gear, shop and ward state', async () => {
    const db = await makeDb();
    const snap = await loadSnapshot(db, T0);
    expect(snap.traits).toHaveLength(6);
    expect(snap.shop).toHaveLength(6);
    expect(snap.wardCharged).toBeNull();
    expect(snap.equipped.hat).toBeNull();
    expect(snap.ownedItemIds.size).toBe(0);
    const ward = itemCatalog.items.find((i) => i.perk.kind === 'streakWard')!;
    await db.inventory.add({ id: 'w', itemId: ward.id, source: 'parcel', acquiredAt: T0, equippedSlot: ward.slot });
    const after = await loadSnapshot(db, T0);
    expect(after.wardCharged).toBe(true);
    expect(after.equipped[ward.slot]?.id).toBe(ward.id);
  });
});
