import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded } from '../db/seed';
import { skillMapSeed } from '../seed';
import Settings from './Settings';

beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
});
afterEach(() => vi.unstubAllEnvs());

function renderSettings() {
  render(
    <MemoryRouter>
      <Settings />
    </MemoryRouter>,
  );
}

describe('Settings version', () => {
  it('shows the number of the published release', async () => {
    vi.stubEnv('VITE_APP_VERSION', '1.0.5');
    renderSettings();
    expect(await screen.findByText('Polar 1.0.5')).toBeInTheDocument();
  });

  it('does not claim a release number for a copy built elsewhere', async () => {
    vi.stubEnv('VITE_APP_VERSION', '');
    renderSettings();
    expect(await screen.findByText('Polar local build')).toBeInTheDocument();
  });
});
