import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { setLlmClientOverride } from '../api';
import { NodeSheet } from '../components/NodeSheet';
import { db, TABLE_NAMES } from '../db/db';
import { ensureSeeded, updateSettings } from '../db/seed';
import { skillMapSeed } from '../seed';
import { loadSnapshot } from '../services/snapshot';
import { createFakeLlm } from '../test/fakeLlm';
import { ConversationScreen } from './ConversationScreen';
import Dossier from './Dossier';
import { SummaryScreen } from './SummaryScreen';

let llm: ReturnType<typeof createFakeLlm>;

beforeEach(async () => {
  for (const name of TABLE_NAMES) await db.table(name).clear();
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { demoMode: true });
  llm = createFakeLlm();
  setLlmClientOverride(llm);
  window.location.hash = '#/';
});

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/" element={<p>Home screen</p>} />
        <Route path="/dossier" element={<p>Dossier screen</p>} />
        <Route path="/conversation/:nodeId" element={<ConversationScreen />} />
        <Route path="/summary/:sessionId" element={<SummaryScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** An open (unlocked) situation node, made so by marking its prerequisites mastered by hand. */
async function openCase() {
  const snap = await loadSnapshot(db, Date.now());
  const node = snap.nodes.filter((n) => n.type === 'situation').sort((a, b) => a.order - b.order)[0];
  for (const p of node.prereqIds) await db.nodes.update(p, { manualStatus: 'mastered', manualAt: Date.now() });
  return node;
}

const FIELD = 'Your reply in French';
const LINES = ['Un café, merci.', 'Je voudrais du thé~', 'zzz mal', 'Oui, avec du sucre.', 'Voilà l’argent~'];

async function say(user: ReturnType<typeof userEvent.setup>, text: string) {
  const field = await screen.findByLabelText(FIELD);
  await user.click(field);
  await user.paste(text);
  await user.click(screen.getByRole('button', { name: 'Send' }));
}

async function playFive(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText('Bonjour, que désirez-vous ?');
  for (let i = 0; i < 5; i++) {
    await say(user, LINES[i]);
    if (i < 4) await screen.findByText(`Réponse ${i + 1} ?`);
  }
  await screen.findByText('Merci, au revoir.');
}

describe('conversation screen', () => {
  it('plays five turns, then the debrief lists the errors by tag and they land in the log', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);

    expect(screen.getByText('Setting the scene…')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: node.title })).toBeInTheDocument();
    expect(screen.getByTestId('turn-count')).toHaveTextContent('Turn 1 of 5');
    const field = screen.getByLabelText(FIELD);
    expect(field).toHaveAttribute('lang', 'fr');
    expect(screen.getByRole('group', { name: 'French letters' })).toBeInTheDocument();

    await screen.findByText('Bonjour, que désirez-vous ?');
    // The English gloss is hidden until asked for.
    expect(screen.queryByText('Hello, what would you like?')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show English' }));
    expect(screen.getByText('Hello, what would you like?')).toBeInTheDocument();

    await say(user, LINES[0]);
    await screen.findByText('Réponse 1 ?');
    expect(screen.getByTestId('turn-count')).toHaveTextContent('Turn 2 of 5');
    expect(screen.getByLabelText(FIELD)).toHaveValue('');
    await say(user, LINES[1]);
    await screen.findByText('Réponse 2 ?');
    await say(user, LINES[2]);
    await screen.findByText('Réponse 3 ?');
    await say(user, LINES[3]);
    await screen.findByText('Réponse 4 ?');
    await say(user, LINES[4]);

    // The closing line, and the composer gives way to the debrief button.
    await screen.findByText('Merci, au revoir.');
    expect(screen.getByTestId('turn-count')).toHaveTextContent('Turn 5 of 5');
    expect(screen.queryByLabelText(FIELD)).not.toBeInTheDocument();
    expect(llm.converseRequests.at(-1)!.learnerTurnsLeft).toBe(0);
    expect(await db.sessions.count()).toBe(0);

    await user.click(screen.getByRole('button', { name: 'See the debrief' }));
    expect(await screen.findByRole('heading', { name: 'Debrief' })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/summary\//);

    expect(screen.getByText('It went fine. Work on verbs.')).toBeInTheDocument();
    for (const tag of ['spelling and accents', 'verb conjugation', 'word order']) {
      expect(screen.getByRole('heading', { name: tag })).toBeInTheDocument();
    }
    const spelling = screen.getByRole('heading', { name: 'spelling and accents' }).closest('div')!.parentElement!;
    expect(within(spelling).getByText('2 errors')).toBeInTheDocument();
    expect(within(spelling).getByText('Je voudrais du thé')).toBeInTheDocument();
    expect(within(spelling).getByText('Slip in turn 2.')).toBeInTheDocument();
    expect(screen.getByText('2 of 5 turns had no errors')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to the dossier' })).toBeInTheDocument();

    // The errors are in the attempts table and the session is saved once.
    const attempts = await db.attempts.toArray();
    expect(attempts).toHaveLength(5);
    expect(attempts.flatMap((a) => a.errorTags).sort()).toEqual(['spelling and accents', 'spelling and accents', 'verb conjugation', 'word order']);
    expect(await db.sessions.count()).toBe(1);
  });

  it('shows the empty state for a clean interview, and Another interview restarts the case', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await screen.findByText('Bonjour, que désirez-vous ?');
    for (let i = 0; i < 5; i++) {
      await say(user, `Phrase ${i + 1}.`);
      if (i < 4) await screen.findByText(`Réponse ${i + 1} ?`);
    }
    await screen.findByText('Merci, au revoir.');
    await user.click(screen.getByRole('button', { name: 'See the debrief' }));
    expect(await screen.findByText('A clean interview. Nothing to report.')).toBeInTheDocument();
    expect(screen.getByText('5 of 5 turns had no errors')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Another interview' }));
    expect(await screen.findByLabelText(FIELD)).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(`/conversation/${node.id}`);
  });

  it('keeps the learner text when the partner fails to reply, and Retry works', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await screen.findByText('Bonjour, que désirez-vous ?');

    llm.failWith('offline');
    await say(user, 'Un café, merci.');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('fake failure: offline');
    expect(screen.getByText('Un café, merci.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open Settings' })).not.toBeInTheDocument();

    llm.failWith(null);
    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    await screen.findByText('Réponse 1 ?');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The history sent on retry held the learner turn once.
    expect(llm.converseRequests.at(-1)!.history.filter((t) => t.role === 'learner')).toHaveLength(1);
    expect(screen.getAllByText('Un café, merci.')).toHaveLength(1);
  });

  it('points to Settings when there is no key', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await screen.findByText('Bonjour, que désirez-vous ?');
    llm.failWith('no_key');
    await say(user, 'Bonjour.');
    expect(await screen.findByRole('link', { name: 'Open Settings' })).toBeInTheDocument();
  });

  it('a failed debrief keeps the transcript and Retry saves it', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await playFive(user);

    llm.failWith('busy');
    await user.click(screen.getByRole('button', { name: 'See the debrief' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('fake failure: busy');
    expect(await db.sessions.count()).toBe(0);
    expect(await db.attempts.count()).toBe(0);
    expect(screen.getByText('Merci, au revoir.')).toBeInTheDocument();

    llm.failWith(null);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Debrief' })).toBeInTheDocument();
    expect(await db.sessions.count()).toBe(1);
  });

  it('leaving asks first and saves nothing', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    renderAt(`/conversation/${node.id}`);
    await screen.findByText('Bonjour, que désirez-vous ?');
    await say(user, 'Un café, merci.');
    await screen.findByText('Réponse 1 ?');

    await user.click(screen.getByRole('button', { name: 'Leave the interview' }));
    expect(screen.getByText('Leave the interview? Nothing from it will be saved.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.queryByText(/Nothing from it will be saved/)).not.toBeInTheDocument();
    expect(screen.getByText('Un café, merci.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Leave the interview' }));
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('Home screen')).toBeInTheDocument();
    for (const t of ['sessions', 'attempts', 'rewards', 'cards']) expect(await db.table(t).count()).toBe(0);
    expect(llm.calls.debrief).toBe(0);
  });

  it('shows an error for an unknown node, a non-situation node and a locked case', async () => {
    renderAt('/conversation/does-not-exist');
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be found');
    expect(screen.getByRole('button', { name: 'Back to Home' })).toBeInTheDocument();
  });

  it('refuses a grammar node and a locked situation', async () => {
    const snap = await loadSnapshot(db, Date.now());
    const grammar = snap.nodes.find((n) => n.type === 'grammar')!;
    const view = render(
      <MemoryRouter initialEntries={[`/conversation/${grammar.id}`]}>
        <Routes>
          <Route path="/conversation/:nodeId" element={<ConversationScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Only situations');
    view.unmount();

    const locked = snap.views.find((v) => v.node.type === 'situation' && v.status === 'locked')!;
    renderAt(`/conversation/${locked.node.id}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('still locked');
    expect(llm.calls.converse).toBe(0);
  });

  it('an error opening the scene offers Retry', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    llm.failWith('busy');
    renderAt(`/conversation/${node.id}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('fake failure: busy');
    llm.failWith(null);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Bonjour, que désirez-vous ?')).toBeInTheDocument();
  });
});

describe('interview entry points', () => {
  it('the node sheet offers an interview for an open situation only', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    const snap = await loadSnapshot(db, Date.now());
    const view = (id: string) => snap.views.find((v) => v.node.id === id)!;
    const sheet = (id: string) =>
      render(
        <MemoryRouter>
          <Where />
          <NodeSheet view={view(id)} onClose={() => {}} />
        </MemoryRouter>,
      );

    const open = sheet(node.id);
    const button = await screen.findByRole('button', { name: 'Interview (role-play)' });
    await user.click(button);
    expect(screen.getByTestId('where')).toHaveTextContent(`/conversation/${node.id}`);
    open.unmount();

    const grammar = snap.views.find((v) => v.node.type === 'grammar')!;
    const g = sheet(grammar.node.id);
    await screen.findByRole('button', { name: 'Practice' });
    expect(screen.queryByRole('button', { name: /Interview/ })).not.toBeInTheDocument();
    g.unmount();

    const locked = snap.views.find((v) => v.node.type === 'situation' && v.status === 'locked')!;
    sheet(locked.node.id);
    await screen.findByRole('button', { name: 'Practice' });
    expect(screen.queryByRole('button', { name: /Interview/ })).not.toBeInTheDocument();
  });

  it('the dossier lists every case with an Interview action, disabled while locked', async () => {
    const user = userEvent.setup();
    const node = await openCase();
    const snap = await loadSnapshot(db, Date.now());
    const situations = snap.views.filter((v) => v.node.type === 'situation');
    const lockedCount = situations.filter((v) => v.status === 'locked').length;
    expect(lockedCount).toBeGreaterThan(0);

    render(
      <MemoryRouter>
        <Where />
        <Dossier />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Open cases' });
    const buttons = screen.getAllByRole('button', { name: 'Interview' });
    expect(buttons).toHaveLength(situations.length);
    expect(buttons.filter((b) => (b as HTMLButtonElement).disabled)).toHaveLength(lockedCount);
    expect(screen.getAllByText('Locked. Practise the earlier stops first.')).toHaveLength(lockedCount);

    const enabled = buttons.find((b) => !(b as HTMLButtonElement).disabled)!;
    await user.click(enabled);
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/conversation\//);
    expect(node.id).toBeTruthy();
  });
});
