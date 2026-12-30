import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { db } from '../db/db';
import { ensureSeeded, updateSettings } from '../db/seed';
import { parseExport } from '../db/exportImport';
import { skillMapSeed } from '../seed';
import Settings from './Settings';

const KEY = 'sk-ant-api03-Ab3dEfGh1jKlMn0pQrStUvWxYz';
let saved: { name: string; blob: Blob }[] = [];

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { apiKey: KEY, detectiveName: `Maigret ${KEY}` });
  saved = [];
  let blob: Blob;
  URL.createObjectURL = vi.fn((b: Blob) => ((blob = b), 'blob:x'));
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ name: this.download, blob });
  });
});
afterEach(() => vi.restoreAllMocks());

it.each([
  ['Export data', /^polar-export-\d{4}-\d\d-\d\d\.json$/],
  ['Export for review', /^polar-review-\d{4}-\d\d-\d\d\.json$/],
])('%s downloads a complete file with no key in it', async (button, name) => {
  render(<MemoryRouter><Settings /></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: button }));
  expect(await screen.findByRole('status')).toHaveTextContent('Your API key is not in it.');
  expect(saved).toHaveLength(1);
  expect(saved[0].name).toMatch(name);
  const text = await saved[0].blob.text();
  expect(text).not.toContain('sk-ant');
  expect(text).toContain('Maigret');
  expect(parseExport(JSON.parse(text)).tables.nodes).toHaveLength(skillMapSeed.nodes.length);
});
