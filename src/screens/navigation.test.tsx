// A slow lesson must not pull the learner off another screen, and a failed finish can be retried.
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { setLlmClientOverride } from '../api';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded } from '../db/seed';
import { skillMapSeed } from '../seed';
import { getSessionCards, startLessonSession, submitAnswer } from '../services/session';
import { createFakeLlm } from '../test/fakeLlm';
import Home from './Home';
import { SessionScreen } from './SessionScreen';

let llm: ReturnType<typeof createFakeLlm>;
beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
  llm = createFakeLlm();
  setLlmClientOverride(llm);
});

function Nav() {
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => navigate('/map')}>go map</button>
      <button onClick={() => navigate('/')}>go home</button>
    </>
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Nav />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/map" element={<p>Map screen</p>} />
        <Route path="/session" element={<SessionScreen />} />
        <Route path="/summary/:id" element={<p>Summary screen</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

it('a lesson that arrives after the learner left Home does not pull them away, and is not written twice', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const real = llm.generateExercises.bind(llm);
  llm.generateExercises = async (req) => {
    const out = real(req);
    await gate;
    return out;
  };
  const user = userEvent.setup();
  renderAt('/');
  await user.click(await screen.findByRole('button', { name: 'Start' }));
  await waitFor(() => expect(llm.calls.generateExercises).toBe(1), { timeout: 4000 });
  await user.click(screen.getByText('go map'));
  await user.click(screen.getByText('go home'));
  await user.click(await screen.findByRole('button', { name: 'Start' }));
  await user.click(screen.getByText('go map'));
  await act(async () => {
    release();
    await new Promise((r) => setTimeout(r, 100));
  });
  expect(screen.getByText('Map screen')).toBeInTheDocument();
  expect(llm.calls.generateExercises).toBe(1);
  expect(await db.sessions.count()).toBe(1);
});

it('a finish that fails can be tried again', async () => {
  const session = await startLessonSession(db, llm, { now: Date.now(), speechAvailable: false });
  const cards = await getSessionCards(db, session);
  for (const c of cards.slice(0, -1)) await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: 'x', now: Date.now() });
  const user = userEvent.setup();
  renderAt('/session');
  await user.click(await screen.findByLabelText(/^Your (French|answer)$/));
  await user.paste('x');
  await user.click(screen.getByRole('button', { name: 'Submit' }));
  const finish = await screen.findByRole('button', { name: 'Finish' });
  const real = db.transaction.bind(db) as (...a: unknown[]) => Promise<unknown>;
  const spy = vi
    .spyOn(db, 'transaction')
    .mockImplementation(((...a: unknown[]) => (Array.isArray(a[1]) && a[0] === 'rw' ? Promise.reject(new Error('Storage is busy.')) : real(...a))) as never);
  await user.click(finish);
  expect(await screen.findByText('Storage is busy.')).toBeInTheDocument();
  spy.mockRestore();
  await user.click(screen.getByRole('button', { name: 'Finish' }));
  expect(await screen.findByText('Summary screen')).toBeInTheDocument();
});

it('a session reopened with every answer given offers another try when finishing fails', async () => {
  const session = await startLessonSession(db, llm, { now: Date.now(), speechAvailable: false });
  for (const id of session.cardIds) await submitAnswer(db, llm, { sessionId: session.id, cardId: id, answer: 'x', now: Date.now() });
  const real = db.transaction.bind(db) as (...a: unknown[]) => Promise<unknown>;
  const spy = vi
    .spyOn(db, 'transaction')
    .mockImplementation(((...a: unknown[]) => (Array.isArray(a[1]) && a[0] === 'rw' ? Promise.reject(new Error('Storage is busy.')) : real(...a))) as never);
  const user = userEvent.setup();
  renderAt('/session');
  const again = await screen.findByRole('button', { name: 'Try again' });
  spy.mockRestore();
  await user.click(again);
  expect(await screen.findByText('Summary screen')).toBeInTheDocument();
});
