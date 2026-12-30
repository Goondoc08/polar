import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { db } from '../db/db';
import { ensureSeeded, updateSettings } from '../db/seed';
import { skillMapSeed } from '../seed';
import Settings from './Settings';

const KEY = 'sk-ant-old';
beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { apiKey: KEY });
  render(<MemoryRouter><Settings /></MemoryRouter>);
});
const saved = async () => (await db.settings.get('settings'))!;
const settle = () => new Promise((r) => setTimeout(r, 50));

it('clearing the key field or typing something else keeps the saved key', async () => {
  const user = userEvent.setup();
  const field = await screen.findByLabelText('Anthropic API key');
  await user.clear(field);
  await settle();
  expect((await saved()).apiKey).toBe(KEY);
  expect(screen.getByText(/Your saved key is kept/)).toBeInTheDocument();
  await user.type(field, 'hello');
  await settle();
  expect((await saved()).apiKey).toBe(KEY);
  expect(screen.getByText(/does not look like an Anthropic key/)).toBeInTheDocument();
  await user.clear(field);
  await user.paste('  sk-ant-new ');
  await waitFor(async () => expect((await saved()).apiKey).toBe('sk-ant-new'));
});

it('deleting characters never saves a piece of the key', async () => {
  const user = userEvent.setup();
  const field = await screen.findByLabelText('Anthropic API key');
  await user.type(field, '{Backspace}{Backspace}{Backspace}');
  await settle();
  expect((await saved()).apiKey).toBe(KEY);
  expect(screen.getByText(/Your saved key is kept/)).toBeInTheDocument();
  await user.type(field, '{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}');
  await settle();
  expect((await saved()).apiKey).toBe(KEY);
});

it('Remove key deletes it', async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Remove key' }));
  await waitFor(async () => expect((await saved()).apiKey).toBe(''));
  expect(screen.getByLabelText('Anthropic API key')).toHaveValue('');
});

it('says when a change could not be saved, until one is', async () => {
  const user = userEvent.setup();
  const name = await screen.findByLabelText('Detective name');
  const spy = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('blocked'));
  await user.type(name, 'M');
  expect(await screen.findByRole('alert')).toHaveTextContent('That change was not saved.');
  spy.mockRestore();
  await user.type(name, 'a');
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
});
