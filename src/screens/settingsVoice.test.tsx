import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded } from '../db/seed';
import { skillMapSeed } from '../seed';

const speech = vi.hoisted(() => ({ voices: [] as Array<{ name: string; lang: string }> }));
vi.mock('../audio/speak', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../audio/speak')>()),
  listFrenchVoices: () => speech.voices,
}));

import Settings from './Settings';

const NOTICE =
  'No French voice found on this device. Play buttons and dictation are hidden until one is installed (Android: Settings, then Text-to-speech output, then install French).';

beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
});

function renderSettings() {
  return render(
    <MemoryRouter>
      <Settings />
    </MemoryRouter>,
  );
}

describe('Settings voice', () => {
  it('says so, and disables Test voice, when the device has no French voice', async () => {
    speech.voices = [];
    renderSettings();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test voice' })).toBeDisabled();
  });

  it('shows no notice and enables Test voice when a French voice exists', async () => {
    speech.voices = [{ name: 'Thomas', lang: 'fr-FR' }];
    renderSettings();
    expect(await screen.findByRole('option', { name: 'Thomas (fr-FR)' })).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test voice' })).toBeEnabled();
  });
});
