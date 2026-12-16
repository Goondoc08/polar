import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SkillMapSeed } from '../domain/types';

// A tiny map keeps this test independent of the real seed's contents.
vi.mock('../seed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../seed')>();
  const tiny: SkillMapSeed = {
    version: 1,
    lines: [{ id: 'test-line', name: 'Test line', type: 'grammar' }],
    nodes: [
      {
        id: 'node-a',
        type: 'grammar',
        title: 'First stop',
        cefr: 'A1',
        line: 'test-line',
        prereqIds: [],
        teachingNote: 'Teaching note for the first stop.',
      },
      {
        id: 'node-b',
        type: 'grammar',
        title: 'Second stop',
        cefr: 'A1',
        line: 'test-line',
        prereqIds: ['node-a'],
        teachingNote: 'Teaching note for the second stop.',
      },
    ],
  };
  return { ...actual, skillMapSeed: tiny };
});

import { App } from '../App';
import { db, TABLE_NAMES } from '../db/db';
import { getLlmClient, setLlmClientOverride } from '../api';
import { getSettings } from '../db/seed';
import { startLessonSession } from '../services/session';

beforeEach(async () => {
  setLlmClientOverride(null);
  for (const name of TABLE_NAMES) await db.table(name).clear();
  window.location.hash = '#/';
});

async function skipToHome(user: ReturnType<typeof userEvent.setup>) {
  render(<App />);
  await screen.findByRole('button', { name: /start placement/i });
  await user.click(screen.getByLabelText(/try demo mode/i));
  await user.click(screen.getByRole('button', { name: /skip/i }));
  await screen.findByRole('button', { name: /^start$/i });
}

describe('app shell', () => {
  it('shows Welcome on first launch, with placement disabled until a key or demo mode', async () => {
    const user = userEvent.setup();
    render(<App />);
    const start = await screen.findByRole('button', { name: /start placement/i });
    expect(start).toBeDisabled();
    expect(screen.queryByRole('navigation', { name: /main/i })).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/try demo mode/i));
    expect(start).toBeEnabled();
  });

  it('skips placement to Home with a Start button and the tab bar', async () => {
    const user = userEvent.setup();
    await skipToHome(user);
    const tabs = screen.getByRole('navigation', { name: /main/i });
    for (const label of ['Home', 'Map', 'Dossier', 'Stats']) {
      expect(tabs).toHaveTextContent(label);
    }
    expect((await db.settings.get('settings'))?.placementDone).toBe(true);
    expect((await db.settings.get('settings'))?.demoMode).toBe(true);
  });

  it('changes session length in Settings and persists it', async () => {
    const user = userEvent.setup();
    await skipToHome(user);
    await user.click(screen.getByRole('link', { name: /settings/i }));
    const field = await screen.findByLabelText(/session length/i);
    await user.clear(field);
    await user.type(field, '9');
    await user.tab();
    await waitFor(async () => expect((await db.settings.get('settings'))?.sessionLength).toBe(9));
  });

  it('saves text fields on change, without waiting for blur', async () => {
    const user = userEvent.setup();
    await skipToHome(user);
    await user.click(screen.getByRole('link', { name: /settings/i }));
    const name = await screen.findByLabelText(/detective name/i);
    await user.type(name, ' Maigret ');
    await waitFor(async () => expect((await db.settings.get('settings'))?.detectiveName).toBe('Maigret'));
    await user.type(screen.getByLabelText(/anthropic api key/i), 'sk-abc');
    await waitFor(async () => expect((await db.settings.get('settings'))?.apiKey).toBe('sk-abc'));
    await user.type(screen.getByLabelText(/generation model/i), 'x');
    await waitFor(async () => expect((await db.settings.get('settings'))?.models.generation).toMatch(/x$/));
  });

  it('discards the open session from a node sheet and starts a new one', async () => {
    const user = userEvent.setup();
    await skipToHome(user);
    const first = await startLessonSession(db, getLlmClient(await getSettings(db)), { now: Date.now() });
    await user.click(screen.getByRole('link', { name: /^map$/i }));
    await user.click(await screen.findByRole('button', { name: /first stop/i }));
    expect(await screen.findByText('A session is already in progress.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard it and practise this' }));
    await waitFor(async () => {
      const open = await db.sessions.filter((x) => x.finishedAt === null).toArray();
      expect(open).toHaveLength(1);
      expect(open[0].id).not.toBe(first.id);
    });
    expect(await db.sessions.get(first.id)).toBeUndefined();
  });

  it('lists nodes on the Map and opens the teaching note', async () => {
    const user = userEvent.setup();
    await skipToHome(user);
    await user.click(screen.getByRole('link', { name: /^map$/i }));
    const row = await screen.findByRole('button', { name: /first stop/i });
    expect(screen.getByRole('button', { name: /second stop/i })).toBeInTheDocument();
    await user.click(row);
    expect(await screen.findByText('Teaching note for the first stop.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /^practice$/i })).toBeEnabled());
  });
});
