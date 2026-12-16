import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded } from '../db/seed';
import { SUMMARY_MOMENT_WINDOW_MS } from '../domain/constants';
import { itemCatalog, skillMapSeed } from '../seed';
import { loadSnapshot } from '../services/snapshot';
import { makeReward } from '../test/factories';
import type { CatalogItem, InventoryRow, Reward, Session } from '../domain/types';
import Dossier from './Dossier';
import Home from './Home';
import { SummaryScreen } from './SummaryScreen';

beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
});

const TOP_RANK_XP = 30_000;

async function addRewards(...rows: Array<Partial<Reward>>) {
  await db.rewards.bulkAdd(rows.map((r) => makeReward({ id: crypto.randomUUID(), ...r })));
}
const topRank = () => addRewards({ currency: 'xp', reason: 'node_mastered', amount: TOP_RANK_XP });
const francs = (amount: number) => addRewards({ currency: 'francs', reason: 'session_complete', amount });

function ownRow(item: CatalogItem, equippedSlot: InventoryRow['equippedSlot'] = null): InventoryRow {
  return { id: crypto.randomUUID(), itemId: item.id, source: 'shop', acquiredAt: Date.now(), equippedSlot };
}

function renderDossier() {
  return render(
    <MemoryRouter>
      <Dossier />
    </MemoryRouter>,
  );
}

const detective = () => screen.getByRole('img', { name: 'Your detective' });

describe('Dossier', () => {
  it('shows six traits and marks the untrained ones', async () => {
    renderDossier();
    await screen.findByRole('heading', { name: 'Traits' });
    for (const label of ['Lexicon', 'Ear', 'Grit', 'Logic', 'Insight', 'Charm']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(document.querySelectorAll('[data-trait]')).toHaveLength(6);
    const ear = document.querySelector('[data-trait="ear"]') as HTMLElement;
    expect(within(ear).getByText('Untrained')).toBeInTheDocument();
    expect(ear.querySelectorAll('.meter__step--on')).toHaveLength(0);
    expect(ear.querySelectorAll('.meter__step')).toHaveLength(20);
    expect(screen.getByText(/^Weakest: /)).toBeInTheDocument();
  });

  it('lists every item in the snapshot shop, each with a button (disabled ones are labelled with a reason)', async () => {
    const snap = await loadSnapshot(db, Date.now());
    renderDossier();
    const section = await screen.findByRole('region', { name: 'The back room' });
    const rows = section.querySelectorAll('.shop-row');
    expect(rows).toHaveLength(snap.shop.length);
    expect(snap.shop).toHaveLength(6);
    for (const row of rows) expect(within(row as HTMLElement).getAllByRole('button')).toHaveLength(1);
  });

  it('buys an item after a confirm and takes the price from the purse', async () => {
    await topRank();
    const snap = await loadSnapshot(db, Date.now());
    const item = snap.shop[0];
    await francs(item.price + 50);
    const user = userEvent.setup();
    renderDossier();
    await screen.findByText(item.name, { selector: '.gear-line__name' });
    expect(screen.getByTestId('francs')).toHaveTextContent(`${item.price + 50} francs`);

    await user.click(screen.getByRole('button', { name: `Buy ${item.name}` }));
    await user.click(await screen.findByRole('button', { name: 'Confirm purchase' }));

    await waitFor(async () => expect(await db.inventory.where('itemId').equals(item.id).count()).toBe(1));
    await screen.findByText('Yours now.');
    expect(screen.getByRole('button', { name: `Equip ${item.name}` })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('francs')).toHaveTextContent('50 francs'));
  });

  it('disables Buy with a reason when francs are short', async () => {
    await topRank();
    const snap = await loadSnapshot(db, Date.now());
    const item = snap.shop[0];
    await francs(item.price - 1);
    renderDossier();
    const btn = await screen.findByRole('button', { name: `${item.name}: Need 1 more franc` });
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent('Need 1 more franc');
  });

  it('puts equipped gear on the silhouette and takes it off again', async () => {
    const hat = itemCatalog.items.find((i) => i.slot === 'hat')!;
    const row = ownRow(hat);
    await db.inventory.add(row);
    const user = userEvent.setup();
    renderDossier();
    await user.click(await screen.findByRole('button', { name: 'Hat slot' }));
    expect(detective().querySelector('[data-layer="hat"]')).toBeNull();

    await user.click(await screen.findByRole('button', { name: `Equip ${hat.name}` }));
    await waitFor(() => expect(detective().querySelector('[data-layer="hat"]')).not.toBeNull());
    expect(within(screen.getByRole('button', { name: 'Hat slot' })).getByText(hat.name)).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: `Unequip ${hat.name}` }));
    await waitFor(() => expect(detective().querySelector('[data-layer="hat"]')).toBeNull());
    expect(within(screen.getByRole('button', { name: 'Hat slot' })).getByText('Empty')).toBeInTheDocument();
  });

  it('opens a parcel, shows the reveal and adds an inventory row', async () => {
    await topRank();
    await addRewards({ currency: 'parcel', reason: 'case_closed', amount: 1 });
    const user = userEvent.setup();
    renderDossier();
    await user.click(await screen.findByRole('button', { name: 'Open parcel (1)' }));
    await user.click(await screen.findByRole('button', { name: 'Open the parcel' }));
    await screen.findByRole('button', { name: 'Keep in inventory' });
    expect(screen.getByRole('button', { name: 'Equip now' })).toBeInTheDocument();
    expect(await db.inventory.count()).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Keep in inventory' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open parcel (1)' })).toBeNull());
  });

  it('lists a closed case with its stamp', async () => {
    const node = skillMapSeed.nodes.find((n) => n.type === 'situation')!;
    await addRewards({ currency: 'parcel', reason: 'case_closed', amount: 1, refId: node.id });
    renderDossier();
    await screen.findByText(node.canDo!);
    expect(screen.getByTestId('stamp')).toHaveTextContent('Affaire classée');
    expect(screen.getByText(/cases? still open/)).toBeInTheDocument();
  });

  it('says so when no case is closed', async () => {
    renderDossier();
    await screen.findByText(/No cases closed yet/);
  });
});

describe('Home cycle pips', () => {
  it('fills one pip per finished session this cycle', async () => {
    const now = Date.now();
    const base: Session = {
      id: '',
      kind: 'lesson',
      startedAt: now - 2000,
      finishedAt: now - 1000,
      cardIds: [],
      nodeId: null,
      focusTag: null,
      score: 0,
      xpEarned: 0,
      francsEarned: 0,
    };
    await db.sessions.bulkAdd([
      { ...base, id: 's-a' },
      { ...base, id: 's-b' },
    ]);
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    const pips = await screen.findByTestId('cycle-pips');
    await waitFor(() => expect(pips.querySelectorAll('.pip--on')).toHaveLength(2));
    expect(screen.getByText(/2 of \d+ sessions/)).toBeInTheDocument();
  });
});

describe('Summary moments', () => {
  it('shows the case-closed moment, then the parcel moment', async () => {
    const node = skillMapSeed.nodes.find((n) => n.type === 'situation')!;
    const now = Date.now();
    await db.sessions.add({
      id: 'sum-1',
      kind: 'lesson',
      startedAt: now - 2000,
      finishedAt: now - 1000,
      cardIds: [],
      nodeId: null,
      focusTag: null,
      score: 0,
      xpEarned: 0,
      francsEarned: 0,
    });
    await addRewards({ sessionId: 'sum-1', currency: 'parcel', reason: 'case_closed', amount: 1, refId: node.id });
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/summary/sum-1']}>
        <Routes>
          <Route path="/summary/:sessionId" element={<SummaryScreen />} />
          <Route path="/dossier" element={<p>Dossier page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText(node.canDo!);
    expect(screen.getByTestId('stamp')).toHaveTextContent('Affaire classée');
    await user.click(screen.getByRole('button', { name: /tap to continue/i }));
    await screen.findByText('A parcel has arrived');
    // Continue stays on the summary, which then offers the parcel.
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Case report' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open parcel in your dossier' }));
    await screen.findByText('Dossier page');
  });

  async function addSession(id: string, kind: 'lesson' | 'conversation', finishedAgoMs: number) {
    const now = Date.now();
    await db.sessions.add({
      id,
      kind,
      startedAt: now - finishedAgoMs - 1000,
      finishedAt: now - finishedAgoMs,
      cardIds: [],
      nodeId: null,
      focusTag: null,
      score: 0,
      xpEarned: 0,
      francsEarned: 0,
    });
    await addRewards({ sessionId: id, currency: 'parcel', reason: 'case_closed', amount: 1, refId: null });
  }

  function renderSummary(id: string) {
    return render(
      <MemoryRouter initialEntries={[`/summary/${id}`]}>
        <Routes>
          <Route path="/summary/:sessionId" element={<SummaryScreen />} />
          <Route path="/dossier" element={<p>Dossier page</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('a conversation summary shows its debrief after the parcel moment and links to the parcel', async () => {
    await addSession('conv-1', 'conversation', 1000);
    const user = userEvent.setup();
    renderSummary('conv-1');
    await screen.findByText('A parcel has arrived');
    expect(screen.queryByRole('heading', { name: 'Debrief' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('heading', { name: 'Debrief' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open parcel in your dossier' })).toBeInTheDocument();
  });

  it('shows no moments when the session finished more than two minutes ago, but still links the parcel', async () => {
    await addSession('old-1', 'lesson', SUMMARY_MOMENT_WINDOW_MS + 5000);
    renderSummary('old-1');
    expect(await screen.findByRole('heading', { name: 'Case report' })).toBeInTheDocument();
    expect(screen.queryByText('A parcel has arrived')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open parcel in your dossier' })).toBeInTheDocument();
  });

  it('shows no parcel link when the session granted no parcel', async () => {
    const now = Date.now();
    await db.sessions.add({
      id: 'plain-1', kind: 'lesson', startedAt: now - 2000, finishedAt: now - 1000, cardIds: [], nodeId: null,
      focusTag: null, score: 0, xpEarned: 0, francsEarned: 0,
    });
    renderSummary('plain-1');
    expect(await screen.findByRole('heading', { name: 'Case report' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open parcel in your dossier' })).not.toBeInTheDocument();
  });
});
