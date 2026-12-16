import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded } from '../db/seed';
import { skillMapSeed } from '../seed';
import { makeAttempt, makeCard } from '../test/factories';
import { SummaryScreen } from './SummaryScreen';

const FR_VOICE = { name: 'Thomas', lang: 'fr-FR' };

beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      getVoices: () => [FR_VOICE],
      addEventListener: () => {},
      removeEventListener: () => {},
      speak: () => {},
      cancel: () => {},
    },
  });
});

afterEach(() => {
  // @ts-expect-error removing the stand-in
  delete window.speechSynthesis;
});

async function readCss(): Promise<string> {
  // @ts-expect-error node:fs has no type declarations in this project
  const fs = (await import('node:fs')) as { readFileSync: (p: string, enc: string) => string };
  return fs.readFileSync('src/styles/session.css', 'utf8');
}

describe('summary exercise list', () => {
  async function seed() {
    const nodeId = (await db.nodes.toCollection().first())!.id;
    const heard = makeCard({ nodeId, shape: 'dictation', prompt: 'Listen and type what you hear.', reference: 'Je suis fatigué ce soir.' });
    const skipped = makeCard({ nodeId, shape: 'dictation', prompt: 'Listen and type what you hear.', reference: 'Où est la gare, s’il vous plaît ?' });
    const said = makeCard({ nodeId, shape: 'translate', prompt: 'I am tired.', reference: 'Je suis fatigué.' });
    const read = makeCard({ nodeId, shape: 'reading', prompt: 'Where does Marie work?', reference: 'A bakery.', passage: 'Marie travaille.' });
    await db.cards.bulkAdd([heard, skipped, said, read]);
    await db.sessions.add({
      id: 'sum-x', kind: 'lesson', startedAt: 1, finishedAt: 2, cardIds: [heard.id, skipped.id, said.id, read.id],
      nodeId, focusTag: null, score: 0, xpEarned: 0, francsEarned: 0,
    });
    const base = { nodeId, sessionId: 'sum-x' };
    await db.attempts.bulkAdd([
      makeAttempt({ ...base, cardId: heard.id, shape: 'dictation', verdict: 'correct', corrected: heard.reference }),
      makeAttempt({ ...base, cardId: said.id, shape: 'translate', verdict: 'minor', answer: 'Je suis fatigue', corrected: 'Je suis fatigué.' }),
      makeAttempt({ ...base, cardId: read.id, shape: 'reading', verdict: 'correct', corrected: 'A bakery.' }),
    ]);
  }

  function renderSummary() {
    return render(
      <MemoryRouter initialEntries={['/summary/sum-x']}>
        <Routes>
          <Route path="/summary/:sessionId" element={<SummaryScreen />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('hides the sentence of an unanswered dictation and shows the instruction instead', async () => {
    await seed();
    renderSummary();
    await screen.findByTestId('score');
    expect(screen.getByText('Listen and type what you hear.')).toBeInTheDocument();
    expect(screen.queryByText('Où est la gare, s’il vous plaît ?')).not.toBeInTheDocument();
  });

  it('gives every French sentence in the list a play button, and none to English text', async () => {
    await seed();
    renderSummary();
    await screen.findByTestId('score');
    const list = screen.getByRole('region', { name: 'Exercises' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(4);
    const byShape = (shape: string) => rows.find((r) => r.getAttribute('data-shape') === shape && r.textContent!.includes('Je suis'))!;
    const dictation = byShape('dictation');
    expect(within(dictation).getByText('Je suis fatigué ce soir.')).toHaveAttribute('lang', 'fr');
    expect(within(dictation).getByRole('button', { name: 'Play the sentence' })).toBeInTheDocument();
    const translate = byShape('translate');
    expect(within(translate).getByText('Je suis fatigué.')).toHaveAttribute('lang', 'fr');
    expect(within(translate).getByRole('button', { name: 'Play the correct version' })).toBeInTheDocument();
    const reading = rows.find((r) => r.getAttribute('data-shape') === 'reading')!;
    expect(within(reading).queryByRole('button')).not.toBeInTheDocument();
    const skipped = rows.find((r) => r.textContent!.includes('Not answered') && r.getAttribute('data-shape') === 'dictation')!;
    expect(within(skipped).queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps French rows at least 44px tall and never wider than the screen', async () => {
    const css = await readCss();
    expect(css.match(/\.sum-item__french \{[^}]*\}/)![0]).toMatch(/min-height: var\(--tap\)/);
    expect(css.match(/\.sum-item__text \{[^}]*\}/)![0]).toMatch(/overflow-wrap: anywhere/);
    expect(css.match(/\.sum-item__text \{[^}]*\}/)![0]).toMatch(/min-width: 0/);
  });
});
