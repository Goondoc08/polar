import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLlmClientOverride } from '../api';
import { LlmError } from '../api/types';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded, updateSettings } from '../db/seed';
import { createFakeLlm } from '../test/fakeLlm';
import { TEST_MAP } from '../test/serviceHarness';
import { startLessonSession, submitAnswer } from '../services/session';
import { GRADE_RETRY_MS, PendingGrader } from './PendingGrader';

beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, TEST_MAP, Date.now());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  setLlmClientOverride(null);
});

const verdicts = async () => (await db.attempts.toArray()).map((a) => a.verdict);
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function queueOne(llm: ReturnType<typeof createFakeLlm>) {
  const s = await startLessonSession(db, llm, { now: Date.now(), speechAvailable: false });
  llm.failWith('busy');
  await submitAnswer(db, llm, { sessionId: s.id, cardId: s.cardIds[0], answer: 'x', now: Date.now() });
}

it('grades an answer queued while the app stays open, once the service is back', async () => {
  const llm = createFakeLlm();
  setLlmClientOverride(llm);
  render(<PendingGrader />);
  await tick(50);
  await queueOne(llm);
  await tick(50);
  expect(llm.calls.gradeAnswer).toBe(1);
  // Still busy at the first retry, so it waits longer before the next.
  await tick(GRADE_RETRY_MS[0]);
  await vi.waitFor(() => expect(llm.calls.gradeAnswer).toBe(2));
  llm.failWith(null);
  await tick(GRADE_RETRY_MS[0]);
  expect(await verdicts()).toEqual(['pending']);
  await tick(GRADE_RETRY_MS[1]);
  await vi.waitFor(async () => expect(await verdicts()).toEqual(['wrong']));
});

it('does not keep asking about an answer the service will not grade', async () => {
  const llm = createFakeLlm();
  setLlmClientOverride(llm);
  await queueOne(llm);
  llm.failWith('refused');
  render(<PendingGrader />);
  await tick(50);
  await vi.waitFor(() => expect(llm.calls.gradeAnswer).toBe(2));
  await tick(GRADE_RETRY_MS[2] * 3);
  expect(llm.calls.gradeAnswer).toBe(2);
});

it('retries a busy answer without asking again about a refused one', async () => {
  const llm = createFakeLlm();
  setLlmClientOverride(llm);
  const s = await startLessonSession(db, llm, { now: Date.now(), speechAvailable: false });
  llm.failWith('busy');
  for (const [i, answer] of ['refuse', 'busy'].entries())
    await submitAnswer(db, llm, { sessionId: s.id, cardId: s.cardIds[i], answer, now: Date.now() + i });
  llm.failWith(null);
  const asked: string[] = [];
  llm.gradeAnswer = async ({ answer }) => {
    asked.push(answer);
    if (answer === 'refuse' || asked.length < 3) throw new LlmError(answer === 'refuse' ? 'refused' : 'busy', 'x');
    return { verdict: 'correct', corrected: '', errorTags: [], explanation: '' };
  };
  render(<PendingGrader />);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  await tick(50);
  await tick(GRADE_RETRY_MS[0]);
  await vi.waitFor(() => expect(asked).toEqual(['refuse', 'busy', 'busy']));
  await vi.waitFor(async () => expect((await verdicts()).sort()).toEqual(['correct', 'pending']));
});

it('leaves real answers alone in demo mode', async () => {
  const llm = createFakeLlm();
  setLlmClientOverride(llm);
  await queueOne(llm);
  llm.failWith(null);
  await updateSettings(db, { demoMode: true });
  render(<PendingGrader />);
  await tick(GRADE_RETRY_MS[2]);
  expect(await verdicts()).toEqual(['pending']);
});
