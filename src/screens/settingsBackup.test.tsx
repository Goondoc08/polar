import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { backup } from '../backup';
import { db } from '../db/db';
import { ensureSeeded, updateSettings } from '../db/seed';
import { skillMapSeed } from '../seed';
import { makeAttempt } from '../test/factories';
import { fakeReceiver, TOKEN } from '../test/fakeReceiver';
import Settings from './Settings';

let server: ReturnType<typeof fakeReceiver>;
beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { apiKey: 'sk-ant-mine', detectiveName: 'Maigret' });
  await db.attempts.add(makeAttempt({ id: 'a1', answer: 'Avant' }));
  server = fakeReceiver();
});
afterEach(() => {
  backup.disconnect();
  vi.unstubAllGlobals();
});

it('connects, backs up, and restores only after comparing and confirming', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><Settings /></MemoryRouter>);
  await user.type(await screen.findByLabelText('Backup token'), TOKEN);
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  expect(await screen.findByRole('button', { name: 'Back up now' })).toBeInTheDocument();
  await waitFor(() => expect(server.saved).toHaveLength(1));
  await waitFor(() => expect(screen.getByTestId('backup-status')).toHaveTextContent('Last backed up just now.'));

  await db.attempts.add(makeAttempt({ id: 'a2', answer: 'Après' }));
  await user.click(screen.getByRole('button', { name: 'Restore from backup' }));
  const dialog = await screen.findByRole('alertdialog', { name: 'Confirm restore' });
  expect(dialog).toHaveTextContent('In the backup: 1 answer,');
  expect(dialog).toHaveTextContent('On this device: 2 answers,');
  expect(await db.attempts.count()).toBe(2);

  await user.click(screen.getByRole('button', { name: 'Replace everything' }));
  expect(await screen.findByText(/^Restored\./)).toBeInTheDocument();
  expect((await db.attempts.toArray()).map((a) => a.id)).toEqual(['a1']);
  expect(screen.getByLabelText('Anthropic API key')).toHaveValue('sk-ant-mine');
});
