// Answers waiting to be graded: slow and failed checks, grading twice, and late grades.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LlmError } from '../api/types';
import type { GradeResult } from '../api/types';
import type { PolarDb } from '../db/db';
import { DAY_MS } from '../domain/dates';
import { createFakeLlm } from '../test/fakeLlm';
import { makeDb, T0 } from '../test/serviceHarness';
import {
  abandonSession,
  finishSession,
  getSessionCards,
  gradePending,
  SAVE_STALL_MS,
  startLessonSession,
  submitAnswer,
} from './session';
import { loadSnapshot } from './snapshot';

const GOOD: GradeResult = { verdict: 'correct', corrected: 'ok', errorTags: [], explanation: 'Good.' };

/** A grader whose calls wait until the test settles them, in order. */
function heldGrader() {
  const calls: Array<{ resolve: (g: GradeResult) => void; reject: (e: unknown) => void }> = [];
  const llm = createFakeLlm();
  llm.gradeAnswer = () =>
    new Promise<GradeResult>((resolve, reject) => {
      calls.push({ resolve, reject });
    });
  return { llm, calls };
}

async function lesson(db: PolarDb, llm = createFakeLlm(), now = T0) {
  const session = await startLessonSession(db, llm, { now, speechAvailable: false });
  return { session, cards: await getSessionCards(db, session) };
}

const xpRows = (db: PolarDb) => db.rewards.where('reason').equals('answer_correct').count();

describe('checking an answer', () => {
  it('the queue leaves an answer alone while it is being checked', async () => {
    const db = await makeDb();
    const { llm, calls } = heldGrader();
    const { session, cards } = await lesson(db, llm);
    const live = submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: 'x', now: T0 });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(await gradePending(db, llm, T0 + 10)).toMatchObject({ graded: 0 });
    expect(calls).toHaveLength(1);
    calls[0].resolve(GOOD);
    expect((await live).verdict).toBe('correct');
    expect((await db.cards.get(cards[0].id))!.fsrs.reps).toBe(1);
  });

  it.each(['busy', 'offline', 'other'] as const)('a late %s failure never undoes a grade that landed meanwhile', async (kind) => {
    const db = await makeDb();
    const { llm, calls } = heldGrader();
    const { session, cards } = await lesson(db, llm);
    const live = submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: 'x', now: T0 });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    // Graded by another tab.
    const row = (await db.attempts.toArray())[0];
    await db.attempts.put({ ...row, verdict: 'correct', corrected: 'ok' });
    calls[0].reject(new LlmError(kind, 'late'));
    expect((await live).verdict).toBe('correct');
    expect((await db.attempts.toArray()).map((a) => a.verdict)).toEqual(['correct']);
    expect(await gradePending(db, createFakeLlm(), T0 + 10)).toMatchObject({ graded: 0, remaining: 0 });
  });

  it('keeps the answer when its check fails after the session was finished', async () => {
    const db = await makeDb();
    const { llm, calls } = heldGrader();
    const { session, cards } = await lesson(db, llm);
    const live = submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: 'x', now: T0 });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const quick = createFakeLlm();
    for (const c of cards.slice(1)) {
      await submitAnswer(db, quick, { sessionId: session.id, cardId: c.id, answer: c.reference, now: T0 });
    }
    await finishSession(db, session.id, T0);
    calls[0].reject(new LlmError('other', 'server error'));
    expect((await live).verdict).toBe('pending');
    expect(await db.attempts.where('sessionId').equals(session.id).count()).toBe(cards.length);
  });

  it('settles a finished session when its last check comes back late', async () => {
    const db = await makeDb();
    const { llm, calls } = heldGrader();
    const { session, cards } = await lesson(db, llm);
    const live = submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: 'x', now: T0 });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const quick = createFakeLlm();
    for (const c of cards.slice(1)) {
      await submitAnswer(db, quick, { sessionId: session.id, cardId: c.id, answer: c.reference, now: T0 });
    }
    await finishSession(db, session.id, T0);
    expect((await db.sessions.get(session.id))!.score).toBe(cards.length - 1);
    calls[0].resolve(GOOD);
    await live;
    expect((await db.sessions.get(session.id))!.score).toBe(cards.length);
  });

  it('checks the newest answer when an earlier save was never checked', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const { session, cards } = await lesson(db, llm);
    llm.failWith('offline');
    await submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: 'old', now: T0 });
    llm.failWith(null);
    const a = await submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: cards[0].reference, now: T0 + 5 });
    expect(a).toMatchObject({ verdict: 'correct', answer: cards[0].reference });
    expect(await db.attempts.count()).toBe(1);
  });
});

describe('a save that stalls', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => void vi.useRealTimers());

  it('is not written after the learner was told it failed', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const { session, cards } = await lesson(db, llm);
    const real = db.transaction.bind(db) as (...a: unknown[]) => Promise<unknown>;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let late: Promise<unknown> | undefined;
    const spy = vi.spyOn(db, 'transaction').mockImplementationOnce(((...args: unknown[]) => {
      late = gate.then(() => real(...args));
      return late;
    }) as never);
    const input = { sessionId: session.id, cardId: cards[0].id, answer: 'first', now: T0 };
    const failed = expect(submitAnswer(db, llm, input)).rejects.toThrow(/Couldn't save/);
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(SAVE_STALL_MS);
    await failed;
    release();
    await late!.catch(() => {});
    expect(await db.attempts.count()).toBe(0);
  });
});

describe('the queue', () => {
  it('schedules from when the answer was given, and pays when it is graded', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const { session, cards } = await lesson(db, llm);
    llm.failWith('offline');
    await submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: cards[0].reference, now: T0 });
    llm.failWith(null);
    await gradePending(db, llm, T0 + 3 * DAY_MS);
    expect((await db.cards.get(cards[0].id))!.fsrs.last_review).toBe(T0);
    expect((await db.rewards.toArray()).every((r) => r.createdAt === T0 + 3 * DAY_MS)).toBe(true);
  });

  it('an answer dated before the last review (the clock was set back) still gets graded', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const { session, cards } = await lesson(db, llm);
    const c = cards[0];
    await db.cards.update(c.id, { fsrs: { ...c.fsrs, reps: 1, stability: 3, difficulty: 5, state: 2, last_review: T0 + DAY_MS, due: T0 + 2 * DAY_MS } });
    const a = await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: c.reference, now: T0 });
    expect(a.verdict).toBe('correct');
    expect((await db.cards.get(c.id))!.fsrs.reps).toBe(2);
  });

  it('one answer that cannot be graded does not hold up the others', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const { session, cards } = await lesson(db, llm);
    llm.failWith('offline');
    for (const [i, c] of cards.slice(0, 2).entries()) {
      await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: c.reference, now: T0 + i });
    }
    llm.failWith(null);
    await db.cards.update(cards[0].id, { fsrs: { ...cards[0].fsrs, reps: 1, stability: Number.NaN, last_review: T0, state: 2 } });
    const r = await gradePending(db, llm, T0 + 10);
    expect(r).toMatchObject({ graded: 1, remaining: 1 });
    expect(r.error).toBeInstanceOf(LlmError);
  });

  it('two runs at once ask about each answer only once', async () => {
    const db = await makeDb();
    const { session, cards } = await lesson(db);
    const off = createFakeLlm();
    off.failWith('offline');
    for (const [i, c] of cards.slice(0, 3).entries())
      await submitAnswer(db, off, { sessionId: session.id, cardId: c.id, answer: `a${i}`, now: T0 + i });
    const llm = createFakeLlm();
    const asked: string[] = [];
    llm.gradeAnswer = async ({ answer }) => {
      asked.push(answer);
      if (answer === 'a0') await new Promise((r) => setTimeout(r, 100));
      return GOOD;
    };
    const first = gradePending(db, llm, T0 + 10);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await Promise.all([first, gradePending(db, llm, T0 + 11)]);
    expect(asked.sort()).toEqual(['a0', 'a1', 'a2']);
  });

  it('settles each finished session as it goes, so stopping half-way loses nothing', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const { session, cards } = await lesson(db, llm);
    llm.failWith('offline');
    for (const c of cards) await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: c.reference, now: T0 });
    await finishSession(db, session.id, T0);
    llm.failWith(null);
    const scores: number[] = [];
    const real = llm.gradeAnswer.bind(llm);
    llm.gradeAnswer = async (req) => {
      scores.push((await db.sessions.get(session.id))!.score);
      return real(req);
    };
    await gradePending(db, llm, T0 + 10);
    expect(scores).toEqual(cards.map((_, i) => i));
  });

  it('does not ask a review again while its last answer waits for a grade', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const first = await lesson(db, llm);
    for (const c of first.cards) await submitAnswer(db, llm, { sessionId: first.session.id, cardId: c.id, answer: 'x', now: T0 });
    await finishSession(db, first.session.id, T0);

    const later = T0 + 2 * DAY_MS;
    expect((await loadSnapshot(db, later)).dueReviewCount).toBe(first.cards.length);
    llm.failWith('offline');
    const second = await lesson(db, llm, later);
    for (const c of second.cards) await submitAnswer(db, llm, { sessionId: second.session.id, cardId: c.id, answer: 'x', now: later });
    await finishSession(db, second.session.id, later);
    expect((await loadSnapshot(db, later)).dueReviewCount).toBe(0);
    await expect(startLessonSession(db, llm, { now: later + 1000, speechAvailable: false })).rejects.toMatchObject({ kind: 'offline' });

    llm.failWith(null);
    await gradePending(db, llm, later + 2000);
    expect((await db.cards.toArray()).every((c) => c.fsrs.reps === 2)).toBe(true);
  });

  it('keeps and grades the waiting answers of a discarded session', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const { session, cards } = await lesson(db, llm);
    llm.failWith('busy');
    await submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: cards[0].reference, now: T0 });
    await abandonSession(db, session.id);
    llm.failWith(null);
    expect(await gradePending(db, llm, T0 + 10)).toMatchObject({ graded: 1, remaining: 0 });
    expect(await xpRows(db)).toBeGreaterThan(0);
  });
});
