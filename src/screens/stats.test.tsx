import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { setLlmClientOverride } from '../api';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded, updateSettings } from '../db/seed';
import { skillMapSeed } from '../seed';
import type { ErrorTag } from '../domain/types';
import { makeAttempt } from '../test/factories';
import { createFakeLlm } from '../test/fakeLlm';
import { finishConversation } from '../services/conversation';
import { loadSnapshot } from '../services/snapshot';
import Stats from './Stats';

beforeEach(async () => {
  setLlmClientOverride(null);
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { demoMode: true });
});

function renderStats() {
  return render(
    <MemoryRouter initialEntries={['/stats']}>
      <Routes>
        <Route path="/stats" element={<Stats />} />
        <Route path="/session" element={<p>Session screen</p>} />
        <Route path="/" element={<p>Home screen</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function addMisses(tag: ErrorTag, n: number, verdict: 'wrong' | 'minor' = 'wrong') {
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    await db.attempts.add(makeAttempt({ createdAt: now - 1000 * (i + 1), verdict, errorTags: [tag] }));
  }
}

describe('Stats', () => {
  it('shows the empty state with no answers', async () => {
    renderStats();
    expect(await screen.findByText('No answers yet')).toBeInTheDocument();
    expect(screen.getByText(/weak spots show up here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /practise/i })).not.toBeInTheDocument();
  });

  it('treats pending answers as no answers', async () => {
    await db.attempts.add(makeAttempt({ createdAt: Date.now(), verdict: 'pending' }));
    renderStats();
    expect(await screen.findByText('No answers yet')).toBeInTheDocument();
  });

  it('lists error tags by count, marks the most missed, and shows headline numbers', async () => {
    await addMisses('pronouns', 5);
    await addMisses('negation', 3, 'minor');
    await addMisses('word order', 1);
    await db.attempts.add(makeAttempt({ createdAt: Date.now(), verdict: 'correct' }));
    renderStats();
    const list = await screen.findByRole('list', { name: 'Errors by type' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(11);
    expect(rows.slice(0, 3).map((r) => [r.getAttribute('data-tag'), r.getAttribute('data-count')])).toEqual([
      ['pronouns', '5'],
      ['negation', '3'],
      ['word order', '1'],
    ]);
    expect(rows.slice(3).every((r) => r.getAttribute('data-count') === '0')).toBe(true);
    expect(rows.slice(3).every((r) => r.className.includes('stat-row--zero'))).toBe(true);
    expect(within(rows[0]).getByText('Most missed')).toBeInTheDocument();
    expect(screen.getAllByText('Most missed')).toHaveLength(1);
    expect(screen.getByTestId('stat-answers')).toHaveTextContent('10');
    expect(screen.getByTestId('stat-correct')).toHaveTextContent('10%');
    expect(screen.getByTestId('trend-summary')).toHaveTextContent(/Last 7 days: 10% correct/);
  });

  it('starts a session aimed at the top tag', async () => {
    const user = userEvent.setup();
    const llm = createFakeLlm();
    setLlmClientOverride(llm);
    await addMisses('prepositions', 4);
    await addMisses('vocabulary', 2);
    renderStats();
    await user.click(await screen.findByRole('button', { name: 'Practise prepositions' }));
    expect(await screen.findByText('Session screen')).toBeInTheDocument();
    await waitFor(async () => {
      const open = await db.sessions.filter((s) => s.finishedAt === null).toArray();
      expect(open).toHaveLength(1);
      expect(open[0].focusTag).toBe('prepositions');
    });
    expect(llm.generateRequests.at(-1)?.focusTag).toBe('prepositions');
  });

  it('offers to resume when a session is in progress', async () => {
    const user = userEvent.setup();
    await addMisses('spelling and accents', 2);
    await db.sessions.add({
      id: 's-open',
      kind: 'lesson',
      startedAt: Date.now(),
      finishedAt: null,
      cardIds: [],
      nodeId: null,
      focusTag: null,
      score: 0,
      xpEarned: 0,
      francsEarned: 0,
    });
    renderStats();
    await user.click(await screen.findByRole('button', { name: 'Resume session' }));
    expect(await screen.findByText('Session screen')).toBeInTheDocument();
  });

  it('hides the practise button when no attempt has an error tag', async () => {
    await db.attempts.add(makeAttempt({ createdAt: Date.now(), verdict: 'correct' }));
    renderStats();
    await screen.findByRole('list', { name: /errors by type/i }).catch(() => undefined);
    expect(await screen.findByText(/No errors tagged/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /practise|resume/i })).not.toBeInTheDocument();
  });

  it('counts the error tags of a conversation like any other answer', async () => {
    const snap = await loadSnapshot(db, Date.now());
    const node = snap.nodes.find((n) => n.type === 'situation')!;
    // Enough to unlock it is not needed: the service takes the node directly.
    const history = ['Un café.', 'Je voudrais du thé~', 'zzz mal'].flatMap((text) => [
      { role: 'partner' as const, text: 'Oui ?' },
      { role: 'learner' as const, text },
    ]);
    await finishConversation(db, createFakeLlm(), { node, history, startedAt: Date.now() - 1000, now: Date.now() });
    renderStats();
    const list = await screen.findByRole('list', { name: 'Errors by type' });
    const count = (tag: string) => list.querySelector(`[data-tag="${tag}"]`)?.getAttribute('data-count');
    expect(count('spelling and accents')).toBe('1');
    expect(count('verb conjugation')).toBe('1');
    expect(count('word order')).toBe('1');
    expect(screen.getByTestId('stat-answers')).toHaveTextContent('3');
  });
});
