import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getLlmClient, setLlmClientOverride } from '../api';
import { App } from '../App';
import { isSpeechAvailable } from '../audio/speak';
import { ExerciseRunner } from '../components/ExerciseRunner';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded, getSettings, updateSettings } from '../db/seed';
import { RANK_TITLES, REWARDS } from '../domain/constants';
import type { Attempt } from '../domain/types';
import { skillMapSeed } from '../seed';
import { LlmError } from '../api/types';
import { createFakeLlm } from '../test/fakeLlm';
import { finishSession, getSessionCards, startLessonSession, submitAnswer } from '../services/session';
import { makeAttempt, makeCard } from '../test/factories';
import { PlacementScreen } from './PlacementScreen';
import { SessionScreen } from './SessionScreen';
import { SummaryScreen } from './SummaryScreen';

beforeEach(async () => {
  setLlmClientOverride(null);
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { demoMode: true });
  window.location.hash = '#/';
});

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<p>Home screen</p>} />
        <Route path="/session" element={<SessionScreen />} />
        <Route path="/placement" element={<PlacementScreen />} />
        <Route path="/summary/:sessionId" element={<SummaryScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function newLesson() {
  const llm = getLlmClient(await getSettings(db));
  const session = await startLessonSession(db, llm, { now: Date.now(), speechAvailable: isSpeechAvailable() });
  const cards = await getSessionCards(db, session);
  return { session, cards, llm };
}

/** The answer field: "Your French", or "Your answer" on a reading card. */
const ANSWER_FIELD = /^Your (French|answer)$/;

const actionButton = () => screen.getByRole('button', { name: /^(Submit|Checking…|Next|Finish)$/ });

async function answerCurrent(user: ReturnType<typeof userEvent.setup>, text: string) {
  const field = await screen.findByLabelText(ANSWER_FIELD);
  await user.click(field);
  await user.paste(text);
  await user.click(actionButton());
}

/** A clean session can master its node and rank the learner up; tap through any moments. */
async function findScore(user: ReturnType<typeof userEvent.setup>) {
  for (;;) {
    const found = await waitFor(() => {
      const score = screen.queryByTestId('score');
      const tap = screen.queryByText('Tap to continue');
      if (!score && !tap) throw new Error('waiting');
      return { score, tap };
    });
    if (found.score) return found.score;
    await user.click(found.tap!);
  }
}

describe('session screen', () => {
  it('answers every card with feedback each time and lands on the summary', async () => {
    const user = userEvent.setup();
    const { cards } = await newLesson();
    renderApp('/session');

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      expect(await screen.findByText(card.prompt)).toBeInTheDocument();
      await answerCurrent(user, i % 2 === 0 ? card.reference : 'zzz qqq');
      expect(await screen.findByTestId('corrected')).toHaveTextContent(card.reference);
      const last = i === cards.length - 1;
      await waitFor(() => expect(actionButton()).toHaveTextContent(last ? 'Finish' : 'Next'));
      expect(actionButton()).toHaveFocus();
      await user.click(actionButton());
    }

    const right = Math.ceil(cards.length / 2);
    const wrong = cards.length - right;
    expect(await screen.findByTestId('score')).toHaveTextContent(`${right} / ${cards.length}`);
    const xp = right * REWARDS.answerCorrect.xp + wrong * REWARDS.answerWrong.xp;
    expect(screen.getByTestId('xp')).toHaveTextContent(`+${xp}`);
    expect(screen.getByText(/Most missed/)).toBeInTheDocument();
  });

  it('shows an empty state with a way home when no session is open', async () => {
    const user = userEvent.setup();
    renderApp('/session');
    await user.click(await screen.findByRole('button', { name: 'Back to Home' }));
    expect(screen.getByText('Home screen')).toBeInTheDocument();
  });

  it('asks before leaving and keeps the session', async () => {
    const user = userEvent.setup();
    const { session } = await newLesson();
    renderApp('/session');
    await user.click(await screen.findByRole('button', { name: 'Leave session' }));
    expect(screen.getByText(/Leave this session\? Your answers so far are kept\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.queryByText(/Leave this session\?/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Leave session' }));
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(screen.getByText('Home screen')).toBeInTheDocument();
    expect((await db.sessions.get(session.id))?.finishedAt).toBeNull();
  });

  it('discards the session from the leave sheet, keeping graded answers', async () => {
    const user = userEvent.setup();
    const { session, cards, llm } = await newLesson();
    await submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: cards[0].reference, now: Date.now() });
    renderApp('/session');
    await user.click(await screen.findByRole('button', { name: 'Leave session' }));
    expect(screen.getByText('Unanswered questions are dropped; your answers are kept.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard session' }));
    expect(await screen.findByText('Home screen')).toBeInTheDocument();
    expect(await db.sessions.get(session.id)).toBeUndefined();
    expect(await db.attempts.count()).toBe(1);
  });

  it('resumes at the first unanswered card', async () => {
    const user = userEvent.setup();
    const { session, cards, llm } = await newLesson();
    await submitAnswer(db, llm, { sessionId: session.id, cardId: cards[0].id, answer: cards[0].reference, now: Date.now() });
    renderApp('/session');
    expect(await screen.findByText(cards[1].prompt)).toBeInTheDocument();
    expect(screen.queryByText(cards[0].prompt)).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
    void user;
  });
});

describe('layout stability contract', () => {
  it('keeps the prompt, answer field, stage and action button as the same nodes through feedback', async () => {
    const user = userEvent.setup();
    const { cards } = await newLesson();
    renderApp('/session');

    const field = await screen.findByLabelText(ANSWER_FIELD);
    const stage = field.closest('.xr__stage') as HTMLElement;
    const prompt = screen.getByRole('region', { name: 'Prompt' });
    const action = actionButton();
    const panes = () => Array.from(stage.children) as HTMLElement[];

    // Both panes live in the one stage from the start; only aria-hidden (visibility) differs.
    expect(panes()).toHaveLength(2);
    expect(panes().map((p) => p.className.split(' ')[1])).toEqual(['xr__answer', 'xr__feedback']);
    expect(panes().map((p) => p.getAttribute('aria-hidden'))).toEqual(['false', 'true']);
    expect(stage).toHaveAttribute('data-phase', 'answering');

    await answerCurrent(user, cards[0].reference);
    await screen.findByTestId('corrected');

    expect(stage).toHaveAttribute('data-phase', 'feedback');
    expect(screen.getByLabelText(ANSWER_FIELD)).toBe(field);
    expect(field.closest('.xr__stage')).toBe(stage);
    expect(screen.getByRole('region', { name: 'Prompt' })).toBe(prompt);
    expect(actionButton()).toBe(action);
    expect(panes()).toHaveLength(2);
    expect(panes().map((p) => p.getAttribute('aria-hidden'))).toEqual(['true', 'false']);
    expect(within(prompt).getByText(cards[0].prompt)).toBeInTheDocument();
  });
});

describe('accent row', () => {
  it('inserts at the caret and keeps focus in the field', async () => {
    const user = userEvent.setup();
    const card = makeCard({ prompt: 'Hello', reference: 'Bonjour' });
    const attempt = makeAttempt({ cardId: card.id });
    render(
      <ExerciseRunner
        cards={[card]}
        attempts={[]}
        voice=""
        onSubmit={async () => attempt}
        onDone={() => {}}
      />,
    );
    const field = (await screen.findByLabelText('Your French')) as HTMLTextAreaElement;
    await user.click(field);
    await user.paste('abc');
    field.setSelectionRange(1, 1);
    await user.click(screen.getByRole('button', { name: 'Insert é' }));
    expect(field.value).toBe('aébc');
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(2);
    await user.click(screen.getByRole('button', { name: 'Insert ç' }));
    expect(field.value).toBe('aéçbc');
  });

  it('submits on Enter and not on Shift+Enter', async () => {
    const user = userEvent.setup();
    const card = makeCard({ prompt: 'Hello', reference: 'Bonjour' });
    const onSubmit = vi.fn(async (): Promise<Attempt> => makeAttempt({ cardId: card.id, corrected: 'Bonjour', verdict: 'correct' }));
    render(<ExerciseRunner cards={[card]} attempts={[]} voice="" onSubmit={onSubmit} onDone={() => {}} />);
    const field = await screen.findByLabelText('Your French');
    await user.type(field, 'Bonjour{Shift>}{Enter}{/Shift}');
    expect(onSubmit).not.toHaveBeenCalled();
    await user.type(field, '{Enter}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Correct')).toBeInTheDocument();
  });

  it('says a pending answer is saved', async () => {
    const user = userEvent.setup();
    const card = makeCard();
    render(
      <ExerciseRunner
        cards={[card]}
        attempts={[]}
        voice=""
        onSubmit={async () => makeAttempt({ cardId: card.id, verdict: 'pending', answer: 'x' })}
        onDone={() => {}}
      />,
    );
    await answerCurrent(user, 'x');
    expect(await screen.findByText(/Saved — will be graded when you're back online\./)).toBeInTheDocument();
  });
});

describe('runner errors', () => {
  const card = makeCard({ prompt: 'Hello', reference: 'Bonjour' });

  it('shows a non-connectivity error inline, keeps the text and retries', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const onSubmit = vi.fn(async (): Promise<Attempt> => {
      if (++calls === 1) throw new LlmError('no_key', 'Add your Anthropic API key in Settings to start.');
      return makeAttempt({ cardId: card.id, corrected: 'Bonjour', verdict: 'correct' });
    });
    render(<ExerciseRunner cards={[card]} attempts={[]} voice="" onSubmit={onSubmit} onDone={() => {}} />);
    await answerCurrent(user, 'Bonjur');
    expect(await screen.findByRole('alert')).toHaveTextContent('Add your Anthropic API key in Settings to start.');
    expect(screen.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', '#/settings');
    expect(screen.getByLabelText('Your French')).toHaveValue('Bonjur');
    await user.click(actionButton());
    expect(await screen.findByText('Correct')).toBeInTheDocument();
  });

  it('offers no Settings link for a malformed reply', async () => {
    const user = userEvent.setup();
    const onSubmit = async (): Promise<Attempt> => {
      throw new LlmError('bad_output', 'The reply could not be read.');
    };
    render(<ExerciseRunner cards={[card]} attempts={[]} voice="" onSubmit={onSubmit} onDone={() => {}} />);
    await answerCurrent(user, 'x');
    expect(await screen.findByRole('alert')).toHaveTextContent('The reply could not be read.');
    expect(screen.queryByRole('link', { name: 'Open Settings' })).not.toBeInTheDocument();
  });

  it('says the service is busy for a busy-queued answer', async () => {
    const user = userEvent.setup();
    render(
      <ExerciseRunner
        cards={[card]}
        attempts={[]}
        voice=""
        onSubmit={async () => makeAttempt({ cardId: card.id, verdict: 'pending', answer: 'x', explanation: 'busy' })}
        onDone={() => {}}
      />,
    );
    await answerCurrent(user, 'x');
    expect(await screen.findByText('Saved — the service is busy; this will be graded shortly.')).toBeInTheDocument();
  });
});

describe('summary screen', () => {
  it('shows a rank-up moment before the summary', async () => {
    const user = userEvent.setup();
    const { session, cards, llm } = await newLesson();
    for (const c of cards) {
      await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: c.reference, now: Date.now() });
    }
    await finishSession(db, session.id, Date.now());
    await db.rewards.add({
      id: 'rank-up-row',
      sessionId: session.id,
      currency: 'francs',
      reason: 'rank_up',
      amount: REWARDS.rankUp.francs,
      refId: '2',
      createdAt: Date.now(),
    });
    renderApp(`/summary/${session.id}`);
    expect(await screen.findByText('Rank 2')).toBeInTheDocument();
    expect(screen.getByText(RANK_TITLES[1])).toBeInTheDocument();
    expect(screen.getByText('+100 francs')).toBeInTheDocument();
    expect(screen.queryByTestId('score')).not.toBeInTheDocument();
    await user.click(screen.getByText('Tap to continue'));
    expect(await screen.findByTestId('score')).toHaveTextContent(`${cards.length} / ${cards.length}`);
    expect(screen.getByText('No errors — clean sheet.')).toBeInTheDocument();
  });

  it('shows no clean sheet when an answer was only almost right, and no tag line without a tag', async () => {
    const { session, cards } = await newLesson();
    for (const [i, c] of cards.entries()) {
      await db.attempts.add(
        makeAttempt({ cardId: c.id, nodeId: c.nodeId, sessionId: session.id, verdict: i === 0 ? 'minor' : 'correct' }),
      );
    }
    await db.sessions.update(session.id, { finishedAt: Date.now() });
    renderApp(`/summary/${session.id}`);
    await screen.findByTestId('score');
    expect(screen.queryByText('No errors — clean sheet.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Most missed/)).not.toBeInTheDocument();
  });

  it('starts another session and opens it', async () => {
    const user = userEvent.setup();
    const { session, cards, llm } = await newLesson();
    for (const c of cards) {
      await submitAnswer(db, llm, { sessionId: session.id, cardId: c.id, answer: c.reference, now: Date.now() });
    }
    await finishSession(db, session.id, Date.now());
    renderApp(`/summary/${session.id}`);
    await findScore(user);
    await user.click(screen.getByRole('button', { name: 'Another session' }));
    expect(await screen.findByRole('region', { name: 'Prompt' })).toBeInTheDocument();
    const open = await db.sessions.filter((x) => x.finishedAt === null).toArray();
    expect(open).toHaveLength(1);
    expect(open[0].id).not.toBe(session.id);
  });

  it('shows the grader error when queued answers cannot be graded', async () => {
    const user = userEvent.setup();
    const { session, cards } = await newLesson();
    await updateSettings(db, { demoMode: false });
    for (const c of cards) {
      await db.attempts.add(
        makeAttempt({ cardId: c.id, nodeId: c.nodeId, sessionId: session.id, verdict: 'pending', answer: c.reference }),
      );
    }
    await db.sessions.update(session.id, { finishedAt: Date.now() });
    const bad = createFakeLlm();
    bad.failWith('auth');
    setLlmClientOverride(bad);
    renderApp(`/summary/${session.id}`);
    await user.click(await screen.findByRole('button', { name: 'Grade now' }));
    expect(await screen.findByText('fake failure: auth')).toBeInTheDocument();
  });

  it('shows an error state for an unknown session', async () => {
    renderApp('/summary/nope');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('does not let the demo grader mark real answers', async () => {
    const user = userEvent.setup();
    const { session, cards } = await newLesson();
    for (const c of cards) {
      await db.attempts.add(makeAttempt({ cardId: c.id, nodeId: c.nodeId, sessionId: session.id, verdict: 'pending', answer: 'x' }));
    }
    await db.sessions.update(session.id, { finishedAt: Date.now() });
    renderApp(`/summary/${session.id}`);
    await user.click(await screen.findByRole('button', { name: 'Grade now' }));
    expect(await screen.findByText(/Demo mode is on/)).toBeInTheDocument();
    expect(await db.attempts.where('verdict').equals('pending').count()).toBe(cards.length);
  });

  it('offers to grade queued answers', async () => {
    const user = userEvent.setup();
    const { session, cards } = await newLesson();
    await updateSettings(db, { demoMode: false });
    setLlmClientOverride(createFakeLlm());
    for (const c of cards) {
      await db.attempts.add(
        makeAttempt({ cardId: c.id, nodeId: c.nodeId, sessionId: session.id, verdict: 'pending', answer: c.reference }),
      );
    }
    await db.sessions.update(session.id, { finishedAt: Date.now() });
    renderApp(`/summary/${session.id}`);
    expect(await screen.findByText(`${cards.length} answers are waiting to be graded`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Grade now' }));
    await waitFor(() => expect(screen.queryByText(/waiting to be graded/)).not.toBeInTheDocument());
    expect(await findScore(user)).toHaveTextContent(`${cards.length} / ${cards.length}`);
  });
});

describe('placement screen', () => {
  it('begins, stops after three misses in a band and records the result', async () => {
    const user = userEvent.setup();
    renderApp('/placement');
    expect(await screen.findByText(/About twenty questions/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Begin' }));

    for (let i = 0; i < 3; i++) {
      await answerCurrent(user, 'zzz qqq');
      await screen.findByTestId('corrected');
      await waitFor(() => expect(actionButton()).toHaveTextContent('Next'));
      await user.click(actionButton());
    }

    expect(await screen.findByText(/You're placed at A1/)).toBeInTheDocument();
    expect(screen.getByText(/Anything marked wrongly will come back for review soon\./)).toBeInTheDocument();
    expect((await db.settings.get('settings'))?.placementDone).toBe(true);
  });

  it('skips straight to Home', async () => {
    const user = userEvent.setup();
    renderApp('/placement');
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Home screen')).toBeInTheDocument();
    expect((await db.settings.get('settings'))?.placementDone).toBe(true);
  });
});

describe('whole app', () => {
  it('welcome, demo mode, skip placement, start, answer all, summary', async () => {
    const user = userEvent.setup();
    for (const name of TABLE_NAMES) await db.table(name).clear();
    window.location.hash = '#/';
    render(<App />);

    await screen.findByRole('button', { name: /start placement/i });
    await user.click(screen.getByLabelText(/try demo mode/i));
    await user.click(screen.getByRole('button', { name: /skip/i }));

    await user.click(await screen.findByRole('button', { name: /^start$/i }));

    const session = await waitFor(async () => {
      const open = await db.sessions.filter((s) => s.kind === 'lesson' && s.finishedAt === null).first();
      expect(open).toBeTruthy();
      return open!;
    });
    const cards = await getSessionCards(db, session);
    for (const card of cards) {
      expect(await screen.findByText(card.prompt)).toBeInTheDocument();
      await answerCurrent(user, card.reference);
      await screen.findByTestId('corrected');
      await waitFor(() => expect(actionButton()).toHaveFocus());
      await user.click(actionButton());
    }
    expect(await findScore(user)).toHaveTextContent(`${cards.length} / ${cards.length}`);
    const xp = Number(screen.getByTestId('xp').textContent!.replace('+', ''));
    expect(xp).toBeGreaterThanOrEqual(cards.length * REWARDS.answerCorrect.xp);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('button', { name: /^start$/i })).toBeInTheDocument();
  });
});
