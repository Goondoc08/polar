import { describe, expect, it } from 'vitest';
import { LlmError } from '../api/types';
import { DAY_MS } from '../domain/dates';
import { newFsrsState, reviewCard } from '../domain/fsrs';
import { chooseReviews, kindOfShape, type ExerciseKind } from '../domain/picker';
import type { Card, ExerciseShape } from '../domain/types';
import { updateSettings } from '../db/seed';
import { makeCard, makeNode } from '../test/factories';
import { createFakeLlm } from '../test/fakeLlm';
import { makeDb, T0 } from '../test/serviceHarness';
import { finishSession, getSessionCards, shapePlan, startLessonSession, submitAnswer } from './session';

type Db = Awaited<ReturnType<typeof makeDb>>;

const kindsOf = (cards: Card[]): Set<ExerciseKind> => new Set(cards.map((c) => kindOfShape(c.shape)));
const ALL: ExerciseKind[] = ['production', 'listening', 'reading'];

/** A reviewed card on node g1 that has been due for `daysAgo` days at `now`. */
async function addDue(db: Db, shape: ExerciseShape, daysAgo: number, now: number, tag = shape): Promise<Card> {
  const fsrs = { ...reviewCard(newFsrsState(0), 'correct', 0), due: now - daysAgo * DAY_MS };
  const card = makeCard({
    nodeId: 'g1',
    shape,
    prompt: `${tag} prompt ${daysAgo}`,
    reference: `${tag} ref ${daysAgo}`,
    ...(shape === 'reading' ? { passage: 'Un passage.' } : {}),
    fsrs,
    due: fsrs.due,
  });
  await db.cards.add(card);
  return card;
}

describe('every normal session holds all three kinds', () => {
  it('four due production reviews still get a dictation and a reading from the new cards', async () => {
    const db = await makeDb();
    for (const d of [5, 4, 3, 2]) await addDue(db, 'translate', d, T0);
    const session = await startLessonSession(db, createFakeLlm(), { now: T0 });
    const cards = await getSessionCards(db, session);
    expect(cards).toHaveLength(6);
    expect(cards.filter((c) => c.fsrs.reps > 0)).toHaveLength(4);
    expect(kindsOf(cards)).toEqual(new Set(ALL));
    expect(cards[0].shape).not.toBe('dictation');
  });

  it('holds across a 30-session loop with a mix of right and wrong answers, a day apart', async () => {
    for (const length of [4, 6]) {
      const db = await makeDb();
      await updateSettings(db, { sessionLength: length });
      const llm = createFakeLlm();
      for (let i = 0; i < 30; i++) {
        const now = T0 + i * DAY_MS;
        const session = await startLessonSession(db, llm, { now });
        const cards = await getSessionCards(db, session);
        expect(cards, `length ${length}, session ${i}`).toHaveLength(length);
        expect(kindsOf(cards), `length ${length}, session ${i}`).toEqual(new Set(ALL));
        for (const [j, card] of cards.entries()) {
          const right = (i * 7 + j * 3) % 4 !== 0;
          await submitAnswer(db, llm, { sessionId: session.id, cardId: card.id, answer: right ? card.reference : 'zzz qqq', now });
        }
        await finishSession(db, session.id, now);
      }
    }
  });

  it('without a French voice, dictation is not a required kind', async () => {
    const db = await makeDb();
    for (const d of [5, 4, 3, 2]) await addDue(db, 'translate', d, T0);
    const session = await startLessonSession(db, createFakeLlm(), { now: T0, speechAvailable: false });
    const kinds = kindsOf(await getSessionCards(db, session));
    expect(kinds).toEqual(new Set<ExerciseKind>(['production', 'reading']));
  });

  it('reviews-only fallback covers the kinds that are due and never opens on dictation', async () => {
    const db = await makeDb();
    // The oldest cards are all production; one dictation and one reading are due, but newer.
    for (const d of [9, 8, 7, 6, 5]) await addDue(db, 'translate', d, T0);
    await addDue(db, 'dictation', 3, T0);
    await addDue(db, 'reading', 2, T0);
    await updateSettings(db, { sessionLength: 4 });
    const llm = createFakeLlm();
    llm.failWith('offline');
    const session = await startLessonSession(db, llm, { now: T0 });
    expect(session.nodeId).toBeNull();
    const cards = await getSessionCards(db, session);
    expect(cards).toHaveLength(4);
    expect(kindsOf(cards)).toEqual(new Set(ALL));
    expect(cards[0].shape).not.toBe('dictation');
  });

  it('reviews-only fallback with only dictation due still starts, on the one card it has', async () => {
    const db = await makeDb();
    await addDue(db, 'dictation', 3, T0);
    const llm = createFakeLlm();
    llm.failWith('busy');
    const session = await startLessonSession(db, llm, { now: T0 });
    expect((await getSessionCards(db, session)).map((c) => c.shape)).toEqual(['dictation']);
  });

  it('other generation failures still surface', async () => {
    const db = await makeDb();
    await addDue(db, 'translate', 3, T0);
    const llm = createFakeLlm();
    llm.failWith('auth');
    await expect(startLessonSession(db, llm, { now: T0 })).rejects.toBeInstanceOf(LlmError);
  });
});

describe('chooseReviews', () => {
  const card = (shape: ExerciseShape, daysAgo: number) =>
    makeCard({ shape, fsrs: { ...newFsrsState(0), reps: 1, due: T0 - daysAgo * DAY_MS }, due: T0 - daysAgo * DAY_MS });
  const due = [card('translate', 9), card('translate', 8), card('translate', 7), card('dictation', 6), card('reading', 5)];

  it('takes the oldest when the new cards can supply what is missing', () => {
    const picked = chooseReviews(due, 3, 3, true);
    expect(picked.map((c) => c.id)).toEqual(due.slice(0, 3).map((c) => c.id));
  });

  it('covers kinds from the reviews when there are too few new slots', () => {
    const picked = chooseReviews(due, 3, 1, true);
    expect(kindsOf(picked).size).toBeGreaterThanOrEqual(2);
    expect(picked).toHaveLength(3);
    const none = chooseReviews(due, 3, 0, true);
    expect(kindsOf(none)).toEqual(new Set(ALL));
    expect(none[0].fsrs.due).toBeLessThanOrEqual(none[2].fsrs.due);
  });

  it('does not require dictation without a French voice', () => {
    const picked = chooseReviews(due, 2, 0, false);
    expect(kindsOf(picked)).toEqual(new Set<ExerciseKind>(['production', 'reading']));
  });
});

describe('shapePlan', () => {
  const node = makeNode({ type: 'grammar' });
  const plan = (n: number, covered: ExerciseKind[], speech = true, deck = { dictation: 0, reading: 0 }) =>
    shapePlan(node, n, deck, speech, covered).slice().sort();

  it('supplies the missing kinds first, then production', () => {
    expect(plan(2, ['production'])).toEqual(['dictation', 'reading']);
    expect(plan(2, ['production', 'listening'])).toEqual(['reading', 'translate']);
    expect(plan(4, ['production'])).toEqual(['dictation', 'reading', 'translate', 'translate']);
    expect(plan(3, [])).toEqual(['dictation', 'reading', 'translate']);
  });

  it('keeps the variety rule when the reviews already cover every kind', () => {
    expect(plan(3, ALL)).toEqual(['dictation', 'reading', 'translate']);
    expect(plan(2, ALL, true, { dictation: 3, reading: 1 })).toEqual(['reading', 'translate']);
    expect(plan(2, ALL, true, { dictation: 1, reading: 1 })).toEqual(['dictation', 'translate']);
    expect(plan(1, ALL)).toEqual(['translate']);
  });

  it('with too few slots, production comes first and the rest by deck balance', () => {
    expect(plan(1, [])).toEqual(['translate']);
    expect(plan(2, [], true, { dictation: 2, reading: 0 })).toEqual(['reading', 'translate']);
    expect(plan(1, ['production'], true, { dictation: 2, reading: 0 })).toEqual(['reading']);
    expect(plan(2, [], false)).toEqual(['reading', 'translate']);
  });
});
