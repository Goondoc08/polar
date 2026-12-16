import { describe, expect, it } from 'vitest';
import { LlmError } from '../api/types';
import { DAY_MS } from '../domain/dates';
import { createFakeLlm } from '../test/fakeLlm';
import { makeDb, T0 } from '../test/serviceHarness';
import {
  abandonSession,
  finishSession,
  getSessionCards,
  getSessionSummary,
  gradePending,
  startLessonSession,
  submitAnswer,
} from './session';
import { loadSnapshot } from './snapshot';

type Db = Awaited<ReturnType<typeof makeDb>>;

async function answerAll(
  db: Db,
  llm: ReturnType<typeof createFakeLlm>,
  sessionId: string,
  makeAnswer: (ref: string, i: number) => string,
  now = T0,
) {
  const session = (await db.sessions.get(sessionId))!;
  const cards = await getSessionCards(db, session);
  const out = [];
  for (let i = 0; i < cards.length; i++) {
    out.push(
      await submitAnswer(db, llm, { sessionId, cardId: cards[i].id, answer: makeAnswer(cards[i].reference, i), now }),
    );
  }
  return out;
}

describe('lesson session', () => {
  it('runs start, answer, finish and summarises it', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const session = await startLessonSession(db, llm, { now: T0 });
    expect(session.cardIds).toHaveLength(6);
    expect(session.nodeId).toBe('g1');
    const cards = await getSessionCards(db, session);
    // Four production cards, one dictation and one reading, interleaved (never dictation first).
    expect(cards.map((c) => c.shape)).toEqual(['translate', 'reading', 'translate', 'dictation', 'translate', 'situation']);

    // 3 correct, 1 minor, 2 wrong (the dictation card, at index 3, is graded on the device and a stray "~" is just punctuation)
    const verdicts = ['', '', '~', '', 'x', 'y'];
    await answerAll(db, llm, session.id, (ref, i) => (verdicts[i] === '' ? ref : verdicts[i] === '~' ? ref + '~' : 'nope'));
    await finishSession(db, session.id, T0);

    const sum = await getSessionSummary(db, session.id);
    expect(sum.total).toBe(6);
    expect([sum.correct, sum.minor, sum.wrong, sum.pending]).toEqual([3, 1, 2, 0]);
    expect(sum.xp).toBe(3 * 10 + 6 + 2 * 2);
    expect(sum.francs).toBe(3 + 20);
    expect(sum.parcels).toBe(0);
    expect(sum.masteredNodes).toEqual([]);
    expect(sum.topErrorTag).toBe('vocabulary');
    const row = (await db.sessions.get(session.id))!;
    expect(row.finishedAt).toBe(T0);
    expect([row.score, row.xpEarned, row.francsEarned]).toEqual([3, sum.xp, sum.francs]);
  });

  it('finish is idempotent and refuses an incomplete session', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const session = await startLessonSession(db, llm, { now: T0 });
    await expect(finishSession(db, session.id, T0)).rejects.toThrow();
    await answerAll(db, llm, session.id, (r) => r);
    await finishSession(db, session.id, T0);
    await finishSession(db, session.id, T0 + 5000);
    const done = await db.rewards.where('reason').equals('session_complete').toArray();
    expect(done).toHaveLength(1);
    expect((await db.sessions.get(session.id))!.finishedAt).toBe(T0);
  });

  it('returns the existing attempt when a card is answered twice', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const session = await startLessonSession(db, llm, { now: T0 });
    const [c] = await getSessionCards(db, session);
    const a1 = await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: c.reference, now: T0 });
    const a2 = await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: 'other', now: T0 });
    expect(a2.id).toBe(a1.id);
    expect(llm.calls.gradeAnswer).toBe(1);
    expect(await db.rewards.count()).toBe(2);
  });

  it('brings a missed item back the next day', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s1 = await startLessonSession(db, llm, { now: T0 });
    const cards = await getSessionCards(db, s1);
    await answerAll(db, llm, s1.id, (ref, i) => (i === 2 ? 'wrong' : ref));
    await finishSession(db, s1.id, T0);

    const s2 = await startLessonSession(db, llm, { now: T0 + DAY_MS });
    expect(s2.id).not.toBe(s1.id);
    expect(s2.cardIds).toContain(cards[2].id);
    expect(s2.cardIds).toHaveLength(6);
    expect((await loadSnapshot(db, T0 + DAY_MS)).dueReviewCount).toBeGreaterThan(0);
  });

  it('queues answers offline, then grades them on reconnect', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    // Dictation is graded on the device, so it never queues; leave it out to test the queue.
    const session = await startLessonSession(db, llm, { now: T0, speechAvailable: false });
    llm.failWith('offline');
    const attempts = await answerAll(db, llm, session.id, (ref, i) => (i === 0 ? 'wrong' : ref));
    expect(attempts.every((a) => a.verdict === 'pending')).toBe(true);
    expect((await loadSnapshot(db, T0)).xp).toBe(0);
    expect((await db.cards.toArray()).every((c) => c.fsrs.reps === 0)).toBe(true);

    await finishSession(db, session.id, T0);
    const pendingSummary = await getSessionSummary(db, session.id);
    expect(pendingSummary.pending).toBe(6);

    const stuck = await gradePending(db, llm, T0 + 1000);
    expect(stuck).toMatchObject({ graded: 0, remaining: 6 });
    expect(stuck.error?.kind).toBe('offline');
    llm.failWith(null);
    expect(await gradePending(db, llm, T0 + 1000)).toEqual({ graded: 6, remaining: 0, error: null });

    const snap = await loadSnapshot(db, T0 + 1000);
    // 5 correct + 1 wrong = 52 xp. One review each is not mastery, so no node or rank rewards yet.
    expect(snap.xp).toBe(52);
    expect(snap.cards.every((c) => c.fsrs.reps === 1)).toBe(true);
    const row = (await db.sessions.get(session.id))!;
    expect(row.score).toBe(5);
    expect(row.xpEarned).toBe(52);
    expect(row.francsEarned).toBe(5 + 20);
    // idempotent
    expect(await gradePending(db, llm, T0 + 2000)).toEqual({ graded: 0, remaining: 0, error: null });
    expect((await loadSnapshot(db, T0 + 2000)).xp).toBe(52);
  });

  it('falls back to a reviews-only session when generation fails and reviews are due', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s1 = await startLessonSession(db, llm, { now: T0 });
    await answerAll(db, llm, s1.id, (r) => r);
    await finishSession(db, s1.id, T0);

    llm.failWith('offline');
    const s2 = await startLessonSession(db, llm, { now: T0 + DAY_MS });
    expect(s2.nodeId).toBeNull();
    expect(s2.cardIds).toHaveLength(6);
  });

  it('only offline and busy generation failures fall back to reviews', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s1 = await startLessonSession(db, llm, { now: T0 });
    await answerAll(db, llm, s1.id, (r) => r);
    await finishSession(db, s1.id, T0);

    llm.failWith('busy');
    expect((await startLessonSession(db, llm, { now: T0 + DAY_MS })).nodeId).toBeNull();
    await abandonSession(db, (await db.sessions.filter((x) => x.finishedAt === null).first())!.id);

    for (const kind of ['no_key', 'auth', 'bad_output', 'refused', 'other'] as const) {
      llm.failWith(kind);
      await expect(startLessonSession(db, llm, { now: T0 + DAY_MS })).rejects.toMatchObject({ kind });
    }
  });

  it('keeps only requested shapes and no more than the requested count', async () => {
    const db = await makeDb();
    const llm = createFakeLlm({
      generated: (req) => {
        const n = req.counts.translate ?? 0;
        const good = Array.from({ length: n + 2 }, (_, i) => ({ shape: 'translate' as const, prompt: `EN ${i}`, reference: `FR ${i}` }));
        return [{ shape: 'dictation' as const, prompt: 'stray', reference: 'stray' }, ...good];
      },
    });
    const s = await startLessonSession(db, llm, { now: T0, speechAvailable: false });
    const cards = await getSessionCards(db, s);
    expect(cards.every((c) => c.shape !== 'dictation')).toBe(true);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(6);
  });

  it('treats a reply with no requested shape as bad_output', async () => {
    const db = await makeDb();
    const llm = createFakeLlm({ generated: () => [{ shape: 'dictation', prompt: 'x', reference: 'x' }] });
    await expect(startLessonSession(db, llm, { now: T0, speechAvailable: false })).rejects.toMatchObject({ kind: 'bad_output' });
    expect(await db.sessions.count()).toBe(0);
  });

  it('queues a busy answer, but drops the attempt and rethrows other errors', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startLessonSession(db, llm, { now: T0 });
    const cards = await getSessionCards(db, s);
    const input = { sessionId: s.id, cardId: cards[0].id, answer: 'x', now: T0 };

    llm.failWith('busy');
    const queued = await submitAnswer(db, llm, input);
    expect(queued).toMatchObject({ verdict: 'pending', explanation: 'busy' });
    await db.attempts.delete(queued.id);

    for (const kind of ['no_key', 'auth', 'bad_output', 'refused', 'other'] as const) {
      llm.failWith(kind);
      await expect(submitAnswer(db, llm, input)).rejects.toMatchObject({ kind });
      expect(await db.attempts.count()).toBe(0);
    }
    llm.failWith(null);
    expect((await submitAnswer(db, llm, input)).verdict).toBe('wrong');
  });

  it('rejects with the LlmError when generation fails and nothing is due', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    llm.failWith('offline');
    await expect(startLessonSession(db, llm, { now: T0 })).rejects.toMatchObject({ name: 'LlmError', kind: 'offline' });
    expect(await db.sessions.count()).toBe(0);
  });

  it('throws when there is nothing to practise at all', async () => {
    const db = await makeDb({ version: 1, lines: [], nodes: [] });
    const err = await startLessonSession(db, createFakeLlm(), { now: T0 }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err.kind).toBe('other');
  });

  it('resumes the unfinished session', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const a = await startLessonSession(db, llm, { now: T0 });
    const b = await startLessonSession(db, llm, { now: T0 + 1000 });
    expect(b.id).toBe(a.id);
    expect(llm.calls.generateExercises).toBe(1);
  });

  it('reuses unanswered cards after abandon instead of regenerating', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const a = await startLessonSession(db, llm, { now: T0 });
    await abandonSession(db, a.id);
    expect(await db.sessions.count()).toBe(0);
    const b = await startLessonSession(db, llm, { now: T0 + 1000 });
    expect(llm.calls.generateExercises).toBe(1);
    expect([...b.cardIds].sort()).toEqual([...a.cardIds].sort());
    expect(await db.cards.count()).toBe(6);
  });

  it('abandon keeps graded attempts and cards, drops pending ones', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startLessonSession(db, llm, { now: T0 });
    const cards = await getSessionCards(db, s);
    await submitAnswer(db, llm, { sessionId: s.id, cardId: cards[0].id, answer: cards[0].reference, now: T0 });
    llm.failWith('offline');
    await submitAnswer(db, llm, { sessionId: s.id, cardId: cards[1].id, answer: 'x', now: T0 });
    await abandonSession(db, s.id);
    const attempts = await db.attempts.toArray();
    expect(attempts).toHaveLength(1);
    expect(attempts[0].verdict).toBe('correct');
    expect(await db.cards.count()).toBe(6);
    llm.failWith(null);
    // The answered card is not reused; the other five are, plus one generated.
    const next = await startLessonSession(db, llm, { now: T0 + 1000 });
    expect(next.cardIds).not.toContain(cards[0].id);
    expect(llm.calls.generateExercises).toBe(2);
  });

  it('grades dictation locally', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startLessonSession(db, llm, { now: T0 });
    const [c] = await getSessionCards(db, s);
    await db.cards.update(c.id, { shape: 'dictation' });
    const a = await submitAnswer(db, llm, { sessionId: s.id, cardId: c.id, answer: c.reference, now: T0 });
    expect(a.verdict).toBe('correct');
    expect(llm.calls.gradeAnswer).toBe(0);
  });

  it('uses an all-new session with a focus tag', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s1 = await startLessonSession(db, llm, { now: T0 });
    await answerAll(db, llm, s1.id, (r) => r);
    await finishSession(db, s1.id, T0);
    const s2 = await startLessonSession(db, llm, { now: T0 + DAY_MS, focusTag: 'negation' });
    expect(s2.focusTag).toBe('negation');
    const cards = await getSessionCards(db, s2);
    expect(cards.every((c) => c.fsrs.reps === 0)).toBe(true);
    expect(llm.generateRequests.at(-1)?.focusTag).toBe('negation');
  });

  it('sends the focus tag to the prompt even when unanswered cards are cached', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s1 = await startLessonSession(db, llm, { now: T0 });
    await abandonSession(db, s1.id);
    expect(llm.calls.generateExercises).toBe(1);
    const s2 = await startLessonSession(db, llm, { now: T0 + 1000, focusTag: 'negation' });
    expect(llm.calls.generateExercises).toBe(2);
    expect(llm.generateRequests.at(-1)?.focusTag).toBe('negation');
    const cached = new Set(s1.cardIds);
    expect(s2.cardIds.some((id) => cached.has(id))).toBe(false);
  });

  it('drops unusable generated items: an empty prompt or reference, a reading with no passage', async () => {
    const db = await makeDb();
    const llm = createFakeLlm({
      generated: () => [
        { shape: 'reading', prompt: 'Q?', reference: 'A', passage: '  ' },
        { shape: 'reading', prompt: 'Q2?', reference: 'A2' },
        { shape: 'translate', prompt: '', reference: 'FR' },
        { shape: 'translate', prompt: 'EN', reference: ' ' },
        { shape: 'translate', prompt: 'EN ok', reference: 'FR ok' },
        { shape: 'reading', prompt: 'Q3?', reference: 'A3', passage: 'Un passage.' },
      ],
    });
    const s = await startLessonSession(db, llm, { now: T0 });
    const cards = await getSessionCards(db, s);
    expect(cards.map((c) => c.prompt).sort()).toEqual(['EN ok', 'Q3?']);
  });

  it('treats a reply with only unusable items as bad_output', async () => {
    const db = await makeDb();
    const llm = createFakeLlm({
      generated: () => [
        { shape: 'reading', prompt: 'Q?', reference: 'A', passage: '' },
        { shape: 'translate', prompt: '', reference: '' },
      ],
    });
    await expect(startLessonSession(db, llm, { now: T0 })).rejects.toMatchObject({ kind: 'bad_output' });
    expect(await db.sessions.count()).toBe(0);
  });

  it('lists what the node already has to avoid: sentences for dictation, questions for reading, never the instruction', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s1 = await startLessonSession(db, llm, { now: T0 });
    const first = await getSessionCards(db, s1);
    await answerAll(db, llm, s1.id, (r) => r);
    await finishSession(db, s1.id, T0);
    await startLessonSession(db, llm, { now: T0 + DAY_MS });
    const avoid = llm.generateRequests.at(-1)!.avoidPrompts ?? [];
    const dictation = first.find((c) => c.shape === 'dictation')!;
    const reading = first.find((c) => c.shape === 'reading')!;
    const translate = first.find((c) => c.shape === 'translate')!;
    expect(avoid).toContain(dictation.reference);
    expect(avoid).toContain(reading.prompt);
    expect(avoid).toContain(translate.prompt);
    expect(avoid).not.toContain(dictation.prompt);
    expect(avoid).not.toContain('Listen and type what you hear.');
  });

  it('never logs error tags for a reading answer, even if the grader returns some', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startLessonSession(db, llm, { now: T0 });
    const reading = (await getSessionCards(db, s)).find((c) => c.shape === 'reading')!;
    const a = await submitAnswer(db, llm, { sessionId: s.id, cardId: reading.id, answer: 'nonsense', now: T0 });
    expect(a.verdict).toBe('wrong');
    expect(a.errorTags).toEqual([]);
  });

  it('a wrong dictation answer logs no error tag', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const s = await startLessonSession(db, llm, { now: T0 });
    const dictation = (await getSessionCards(db, s)).find((c) => c.shape === 'dictation')!;
    const a = await submitAnswer(db, llm, { sessionId: s.id, cardId: dictation.id, answer: 'zzz qqq', now: T0 });
    expect(a.verdict).toBe('wrong');
    expect(a.errorTags).toEqual([]);
  });
});
