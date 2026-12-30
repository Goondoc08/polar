import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { setLlmClientOverride } from '../api';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded, updateSettings } from '../db/seed';
import { skillMapSeed } from '../seed';
import { loadSnapshot } from '../services/snapshot';
import { createFakeLlm } from '../test/fakeLlm';
import { ConversationScreen } from './ConversationScreen';

const speech = vi.hoisted(() => ({ stopSpeaking: vi.fn() }));
vi.mock('../audio/speak', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../audio/speak')>()),
  stopSpeaking: speech.stopSpeaking,
}));

let llm: ReturnType<typeof createFakeLlm>;

beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { demoMode: true });
  llm = createFakeLlm();
  setLlmClientOverride(llm);
  speech.stopSpeaking.mockClear();
  window.location.hash = '#/';
});

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/" element={<p>Home screen</p>} />
        <Route path="/conversation/:nodeId" element={<ConversationScreen />} />
        <Route path="/summary/:sessionId" element={<p>Summary screen</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function openCase() {
  const snap = await loadSnapshot(db, Date.now());
  const node = snap.nodes.filter((n) => n.type === 'situation').sort((a, b) => a.order - b.order)[0];
  for (const p of node.prereqIds) await db.nodes.update(p, { manualStatus: 'mastered', manualAt: Date.now() });
  return node;
}

const FIELD = 'Your reply in French';

async function say(user: ReturnType<typeof userEvent.setup>, text: string) {
  const field = await screen.findByLabelText(FIELD);
  await user.click(field);
  await user.paste(text);
  await user.click(screen.getByRole('button', { name: 'Send' }));
}

async function playFive(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText('Bonjour, que désirez-vous ?');
  for (let i = 0; i < 5; i++) {
    await say(user, `Phrase ${i + 1}.`);
    if (i < 4) await screen.findByText(`Réponse ${i + 1} ?`);
  }
  await screen.findByText('Merci, au revoir.');
}

/** Holds the debrief call until `release()`. */
function gateDebrief() {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const real = llm.debrief.bind(llm);
  llm.debrief = async (req) => {
    await gate;
    return real(req);
  };
  return release;
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
}

describe('leaving the interview', () => {
  it('leaving while the debrief is being written saves nothing and pays nothing', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await playFive(user);
    const release = gateDebrief();

    await user.click(screen.getByRole('button', { name: 'See the debrief' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Writing up the report…' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Leave the interview' }));
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    expect(await screen.findByText('Home screen')).toBeInTheDocument();

    release();
    await settle();
    expect(llm.calls.debrief).toBe(1);
    expect(await db.sessions.count()).toBe(0);
    expect(await db.attempts.count()).toBe(0);
    expect(await db.rewards.count()).toBe(0);
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
    expect(screen.queryByText('Summary screen')).not.toBeInTheDocument();
  });

  it('the leave button is disabled while the save itself runs, then the summary opens', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await playFive(user);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const realTx = db.transaction.bind(db) as (...a: unknown[]) => Promise<unknown>;
    // Only the multi-table save transaction waits.
    const spy = vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) =>
      Array.isArray(args[1]) ? gate.then(() => realTx(...args)) : realTx(...args)) as unknown as typeof db.transaction);
    try {
      await user.click(screen.getByRole('button', { name: 'See the debrief' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Leave the interview' })).toBeDisabled());
      expect(await db.sessions.count()).toBe(0);
      release();
      await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/summary\//));
      expect(await db.sessions.count()).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('the back button opens the leave sheet once an answer is typed, and Stay keeps the interview', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await screen.findByText('Bonjour, que désirez-vous ?');

    // Nothing to lose yet: no guard.
    const early = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(early);
    expect(early.defaultPrevented).toBe(false);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await say(user, 'Un café, merci.');
    await screen.findByText('Réponse 1 ?');

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    const before = window.history.length;
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByText('Leave the interview? Nothing from it will be saved.')).toBeInTheDocument();
    expect(window.history.length).toBeGreaterThanOrEqual(before);
    expect(screen.getByTestId('where')).toHaveTextContent(`/conversation/${node.id}`);
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.queryByText('Leave the interview? Nothing from it will be saved.')).not.toBeInTheDocument();
    expect(screen.getByText('Un café, merci.')).toBeInTheDocument();
  });

  it('the Settings link in an error asks before dropping the interview', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await screen.findByText('Bonjour, que désirez-vous ?');
    llm.failWith('auth');
    await say(user, 'Un café, merci.');
    await user.click(await screen.findByRole('link', { name: 'Open Settings' }));
    expect(screen.getByText('Leave the interview? Nothing from it will be saved.')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(`/conversation/${node.id}`);
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/settings$/));
  });

  it('drops its spare history entry on the way out, so Back cannot reopen the interview', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await screen.findByText('Bonjour, que désirez-vous ?');
    await say(user, 'Un café, merci.');
    await screen.findByText('Réponse 1 ?');
    const back = vi.spyOn(window.history, 'back');
    const push = vi.spyOn(window.history, 'pushState');
    await user.click(screen.getByRole('button', { name: 'Leave the interview' }));
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    await screen.findByText('Home screen');
    expect(back).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    back.mockRestore();
    push.mockRestore();
  });

  it('stops any speech when the screen goes away', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    const view = renderAt(`/conversation/${node.id}`);
    await screen.findByText('Bonjour, que désirez-vous ?');
    speech.stopSpeaking.mockClear();
    await user.click(screen.getByRole('button', { name: 'Leave the interview' }));
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(speech.stopSpeaking).toHaveBeenCalled();
    view.unmount();
  });
});
