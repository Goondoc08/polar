import { describe, expect, it } from 'vitest';
import { updateSettings } from '../db/seed';
import { DAY_MS } from '../domain/dates';
import type { Card, CatalogItem, ExerciseShape, GearSlot, Perk, TraitId } from '../domain/types';
import { createFakeLlm } from '../test/fakeLlm';
import { makeDb, T0 } from '../test/serviceHarness';
import { interleaveByKind } from './session';
import { finishSession, getSessionCards, getSessionSummary, startLessonSession, submitAnswer } from './session';
import { loadSnapshot } from './snapshot';
import { makeCard } from '../test/factories';

type Db = Awaited<ReturnType<typeof makeDb>>;
type Llm = ReturnType<typeof createFakeLlm>;

const PRODUCTION: ExerciseShape[] = ['translate', 'situation'];
const isProduction = (s: ExerciseShape) => PRODUCTION.includes(s);

async function shapesOf(db: Db, sessionId: string) {
  const session = (await db.sessions.get(sessionId))!;
  return (await getSessionCards(db, session)).map((c) => c.shape);
}

/** Answer every card: right ones with the reference, wrong ones with nonsense. */
async function answerAll(db: Db, llm: Llm, sessionId: string, now: number, right: (c: Card) => boolean = () => true) {
  const session = (await db.sessions.get(sessionId))!;
  for (const card of await getSessionCards(db, session)) {
    await submitAnswer(db, llm, {
      sessionId,
      cardId: card.id,
      answer: right(card) ? card.reference : 'zzz qqq',
      now,
    });
  }
}

const traitValue = async (db: Db, id: TraitId, now: number) =>
  (await loadSnapshot(db, now)).traits.find((t) => t.id === id)!.value;

describe('phase 3 (a): the session mix', () => {
  it('a fresh deck with six new cards has production, dictation and reading', async () => {
    const db = await makeDb();
    const session = await startLessonSession(db, createFakeLlm(), { now: T0 });
    const shapes = await shapesOf(db, session.id);
    expect(shapes).toHaveLength(6);
    expect(shapes.filter((s) => s === 'dictation')).toHaveLength(1);
    expect(shapes.filter((s) => s === 'reading')).toHaveLength(1);
    expect(shapes.filter(isProduction)).toHaveLength(4);
    expect(shapes[0]).not.toBe('dictation');
    // Interleaved: no two of the same kind in a row while the others last.
    expect(shapes.slice(0, 4).every((s, i, a) => i === 0 || isProduction(s) !== isProduction(a[i - 1]))).toBe(true);
  });

  it('plans production only for a single new card, and both extras from three', async () => {
    const db = await makeDb();
    await updateSettings(db, { sessionLength: 1 });
    const one = await startLessonSession(db, createFakeLlm(), { now: T0 });
    expect((await shapesOf(db, one.id)).every(isProduction)).toBe(true);

    const db3 = await makeDb();
    await updateSettings(db3, { sessionLength: 3 });
    const three = await startLessonSession(db3, createFakeLlm(), { now: T0 });
    expect((await shapesOf(db3, three.id)).slice().sort()).toEqual(['dictation', 'reading', 'translate']);
  });

  it('keeps situation nodes producing situation exercises', async () => {
    const db = await makeDb();
    await db.nodes.update('g1', { manualStatus: 'mastered', manualAt: T0 });
    const s = await startLessonSession(db, createFakeLlm(), { now: T0, preferredNodeId: 's1' });
    const shapes = await shapesOf(db, s.id);
    expect((await db.sessions.get(s.id))!.nodeId).toBe('s1');
    expect(shapes.filter(isProduction).every((x) => x === 'situation')).toBe(true);
  });

  it('with two new cards, alternates dictation then reading, each with a production card', async () => {
    const db = await makeDb();
    await updateSettings(db, { sessionLength: 2 });
    const llm = createFakeLlm();
    const first = await startLessonSession(db, llm, { now: T0 });
    const s1 = await shapesOf(db, first.id);
    expect(s1.filter(isProduction)).toHaveLength(1);
    expect(s1.filter((s) => s !== 'dictation' && !isProduction(s))).toHaveLength(0);
    expect(s1).toContain('dictation');
    await answerAll(db, llm, first.id, T0);
    await finishSession(db, first.id, T0);

    const second = await startLessonSession(db, llm, { now: T0 });
    const s2 = await shapesOf(db, second.id);
    expect(s2.filter(isProduction)).toHaveLength(1);
    expect(s2).toContain('reading');
    expect(s2).not.toContain('dictation');
    await answerAll(db, llm, second.id, T0);
    await finishSession(db, second.id, T0);

    const third = await startLessonSession(db, llm, { now: T0 });
    expect(await shapesOf(db, third.id)).toContain('dictation');
  });

  it('plans no dictation when speech is not available, and reading takes the odd slot', async () => {
    for (const length of [1, 2, 3, 6, 9]) {
      const db = await makeDb();
      await updateSettings(db, { sessionLength: length });
      const session = await startLessonSession(db, createFakeLlm(), { now: T0, speechAvailable: false });
      const shapes = await shapesOf(db, session.id);
      expect(shapes, `length ${length}`).toHaveLength(length);
      expect(shapes).not.toContain('dictation');
      if (length >= 2) expect(shapes).toContain('reading');
    }
  });

  it('asks the model for the planned counts per shape', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    await startLessonSession(db, llm, { now: T0 });
    expect(llm.generateRequests[0].counts).toEqual({ translate: 3, situation: 1, dictation: 1, reading: 1 });
  });
});

describe('interleaveByKind', () => {
  it('never starts with dictation and spreads the kinds', () => {
    const c = (shape: ExerciseShape) => makeCard({ shape });
    const out = interleaveByKind([c('dictation'), c('dictation'), c('translate'), c('reading'), c('translate'), c('translate')]);
    expect(out[0].shape).not.toBe('dictation');
    const kinds = out.map((x) => (x.shape === 'dictation' ? 'L' : x.shape === 'reading' ? 'R' : 'P'));
    expect(kinds.join('')).not.toMatch(/(.)\1\1/);
    expect(out).toHaveLength(6);
  });

  it('keeps order inside a kind and copes with one kind only', () => {
    const a = makeCard({ shape: 'translate' });
    const b = makeCard({ shape: 'translate' });
    expect(interleaveByKind([a, b]).map((x) => x.id)).toEqual([a.id, b.id]);
    const d = makeCard({ shape: 'dictation' });
    expect(interleaveByKind([d]).map((x) => x.id)).toEqual([d.id]);
  });
});

describe('phase 3 (d): dictation is graded on the device', () => {
  it('makes no model call for dictation, and a wrong one comes back in a later session', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const session = await startLessonSession(db, llm, { now: T0 });
    const cards = await getSessionCards(db, session);
    const dictation = cards.find((c) => c.shape === 'dictation')!;

    const before = llm.calls.gradeAnswer;
    const attempt = await submitAnswer(db, llm, { sessionId: session.id, cardId: dictation.id, answer: 'zzz qqq', now: T0 });
    expect(llm.calls.gradeAnswer).toBe(before);
    expect(attempt.verdict).toBe('wrong');
    expect(attempt.corrected).toBe(dictation.reference);

    // Also works with the service unreachable.
    llm.failWith('offline');
    const ok = cards.find((c) => c.shape !== 'dictation' && c.shape !== 'reading')!;
    expect((await submitAnswer(db, llm, { sessionId: session.id, cardId: ok.id, answer: 'x', now: T0 })).verdict).toBe('pending');
    llm.failWith(null);
    for (const c of cards) {
      if (c.id === dictation.id || c.id === ok.id) continue;
      await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: c.reference, now: T0 });
    }
    await finishSession(db, session.id, T0);

    const next = await startLessonSession(db, llm, { now: T0 + DAY_MS });
    expect(next.cardIds).toContain(dictation.id);
  });

  it('grades a correct dictation answer ignoring case and final punctuation, with no model call', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const session = await startLessonSession(db, llm, { now: T0 });
    const dictation = (await getSessionCards(db, session)).find((c) => c.shape === 'dictation')!;
    const a = await submitAnswer(db, llm, { sessionId: session.id, cardId: dictation.id, answer: dictation.reference.toLowerCase() + '.', now: T0 });
    expect(a.verdict).toBe('correct');
    expect(llm.calls.gradeAnswer).toBe(0);
  });
});

describe('phase 3 (e): Ear and Insight move with results', () => {
  it('are untrained until a dictation or reading answer is graded, then rise and fall', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    expect(await traitValue(db, 'ear', T0)).toBeNull();
    expect(await traitValue(db, 'insight', T0)).toBeNull();

    const s1 = await startLessonSession(db, llm, { now: T0 });
    await answerAll(db, llm, s1.id, T0);
    await finishSession(db, s1.id, T0);
    const ear1 = await traitValue(db, 'ear', T0);
    const insight1 = await traitValue(db, 'insight', T0);
    expect(ear1).toBe(20);
    expect(insight1).toBe(20);

    // A later session where every dictation and reading answer is wrong.
    const later = T0 + 30 * DAY_MS;
    await updateSettings(db, { sessionLength: 10 });
    const s2 = await startLessonSession(db, llm, { now: later });
    const cards2 = await getSessionCards(db, s2);
    expect(cards2.some((c) => c.shape === 'dictation')).toBe(true);
    expect(cards2.some((c) => c.shape === 'reading')).toBe(true);
    await answerAll(db, llm, s2.id, later, (c) => c.shape !== 'dictation' && c.shape !== 'reading');
    await finishSession(db, s2.id, later);
    expect(await traitValue(db, 'ear', later)).toBeLessThan(ear1!);
    expect(await traitValue(db, 'insight', later)).toBeLessThan(insight1!);
    expect(await traitValue(db, 'ear', later)).toBeGreaterThan(0);
  });

  it('a wrong first answer lands at the bottom of the scale', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startLessonSession(db, llm, { now: T0 });
    await answerAll(db, llm, s.id, T0, (c) => c.shape !== 'dictation' && c.shape !== 'reading');
    expect(await traitValue(db, 'ear', T0)).toBe(1);
    expect(await traitValue(db, 'insight', T0)).toBe(1);
  });
});

describe('phase 3 (g): Ear and Insight gear pays on its own exercises', () => {
  const item = (trait: TraitId, slot: GearSlot): CatalogItem => ({
    id: `t-${trait}`, name: trait, slot, rarity: 'common', rankRequired: 1, price: 1,
    perk: { kind: 'trait', trait, currency: 'xp', percent: 50 } as Perk, description: '', svg: 'x',
  });

  async function bonusWith(trait: TraitId) {
    const db = await makeDb();
    const llm = createFakeLlm();
    const catalog = [item(trait, 'hat')];
    await db.inventory.add({ id: 'inv-1', itemId: catalog[0].id, source: 'shop', acquiredAt: T0, equippedSlot: 'hat' });
    const s = await startLessonSession(db, llm, { now: T0 });
    await answerAll(db, llm, s.id, T0);
    await finishSession(db, s.id, T0, catalog);
    return (await getSessionSummary(db, s.id)).perkBonusXp;
  }

  it('an Ear item pays 50% of one correct dictation answer (10 XP) and nothing for the rest', async () => {
    expect(await bonusWith('ear')).toBe(5);
  });

  it('an Insight item pays 50% of one correct reading answer', async () => {
    expect(await bonusWith('insight')).toBe(5);
  });
});
