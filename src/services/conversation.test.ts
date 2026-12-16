import { describe, expect, it } from 'vitest';
import type { ChatTurn } from '../api/types';
import { CONVERSATION_TURNS, REWARDS } from '../domain/constants';
import { DAY_MS } from '../domain/dates';
import { countsForCycle } from '../domain/cycle';
import { errorTagCounts, topErrorTags } from '../domain/picker';
import type { CatalogItem, SkillNode } from '../domain/types';
import { itemCatalog } from '../seed';
import { createFakeLlm } from '../test/fakeLlm';
import { makeDb, T0 } from '../test/serviceHarness';
import { buyItem, equipItem } from './gear';
import {
  finishConversation,
  getConversationDebrief,
  loadCase,
  openConversation,
  replyInConversation,
} from './conversation';
import { settleSession } from './rewards';
import { getSessionSummary } from './session';
import { loadSnapshot } from './snapshot';

type Db = Awaited<ReturnType<typeof makeDb>>;
type Llm = ReturnType<typeof createFakeLlm>;

async function unlockedCase(db: Db): Promise<SkillNode> {
  await db.nodes.update('g1', { manualStatus: 'mastered', manualAt: T0 });
  return loadCase(db, 's1', T0);
}

/** Plays a whole exchange against the fake: the learner's lines are the given texts. */
async function play(llm: Llm, node: SkillNode, lines: string[]): Promise<ChatTurn[]> {
  const history: ChatTurn[] = [];
  const first = await openConversation(llm, node);
  history.push({ role: 'partner', text: first.reply });
  for (const text of lines) {
    history.push({ role: 'learner', text });
    const reply = await replyInConversation(llm, node, history);
    history.push({ role: 'partner', text: reply.reply });
  }
  return history;
}

// Turn 1 clean, 2 minor, 3 wrong (two errors), 4 clean, 5 minor.
const LINES = ['Un café, merci.', 'Je voudrais du thé~', 'zzz mal', 'Oui, avec du sucre.', 'Voilà l’argent~'];

describe('conversation service', () => {
  it('a five-turn exchange writes one finished session, five attempts and the rewards once', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const node = await unlockedCase(db);
    const history = await play(llm, node, LINES);
    const before = await loadSnapshot(db, T0);
    const strengthBefore = before.views.map((v) => [v.node.id, v.strength, v.status]);

    const sessionId = await finishConversation(db, llm, { node, history, startedAt: T0 - 60_000, now: T0 });
    await settleSession(db, sessionId, T0);
    await settleSession(db, sessionId, T0);

    const sessions = await db.sessions.toArray();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      id: sessionId,
      kind: 'conversation',
      nodeId: 's1',
      cardIds: [],
      startedAt: T0 - 60_000,
      finishedAt: T0,
      note: 'It went fine. Work on verbs.',
    });

    const attempts = (await db.attempts.where('sessionId').equals(sessionId).toArray()).sort((a, b) => a.createdAt - b.createdAt);
    expect(attempts).toHaveLength(CONVERSATION_TURNS);
    expect(attempts.every((a) => a.cardId === null && a.source === 'conversation' && a.shape === 'situation' && a.nodeId === 's1')).toBe(true);
    expect(attempts.map((a) => a.answer)).toEqual(LINES);
    expect(attempts.map((a) => a.verdict)).toEqual(['correct', 'minor', 'wrong', 'correct', 'minor']);
    expect(attempts.map((a) => a.errorTags)).toEqual([
      [],
      ['spelling and accents'],
      ['verb conjugation', 'word order'],
      [],
      ['spelling and accents'],
    ]);
    expect(attempts.map((a) => a.corrected)).toEqual([LINES[0], 'Je voudrais du thé', 'Correct 3.', LINES[3], 'Voilà l’argent']);
    expect(attempts[2].explanation).toBe('Wrong verb in turn 3. Wrong order in turn 3.');

    // Rewards: two correct, two minor, one wrong, plus the session-complete francs, paid once.
    const xp = 2 * REWARDS.answerCorrect.xp + 2 * REWARDS.answerMinor.xp + REWARDS.answerWrong.xp;
    const francs = 2 * REWARDS.answerCorrect.francs + REWARDS.sessionComplete.francs;
    const rewards = await db.rewards.toArray();
    expect(rewards.filter((r) => r.currency === 'xp').reduce((t, r) => t + r.amount, 0)).toBe(xp);
    expect(rewards.filter((r) => r.currency === 'francs').reduce((t, r) => t + r.amount, 0)).toBe(francs);
    const after = (await db.sessions.get(sessionId))!;
    expect(after).toMatchObject({ score: 2, xpEarned: xp, francsEarned: francs });
    expect(rewards.filter((r) => r.reason === 'session_complete')).toHaveLength(1);

    // No mastery, case or clean-sweep rewards; strength and status are untouched.
    expect(rewards.some((r) => ['node_mastered', 'case_closed', 'clean_sweep'].includes(r.reason))).toBe(false);
    const snap = await loadSnapshot(db, T0);
    expect(snap.views.map((v) => [v.node.id, v.strength, v.status])).toEqual(strengthBefore);
    expect(await db.cards.count()).toBe(0);

    // It counts as a session for the cycle.
    expect(countsForCycle(after)).toBe(true);
    expect(snap.cycle.sessionsDone).toBe(1);

    // The errors feed the tag log that Stats and generation read.
    expect(topErrorTags(snap.attempts, 5, 100)).toEqual(['spelling and accents', 'verb conjugation', 'word order']);
    const counts = errorTagCounts(snap.attempts, 0);
    expect(counts.find((c) => c.tag === 'spelling and accents')!.count).toBe(2);
    expect(counts.find((c) => c.tag === 'verb conjugation')!.count).toBe(1);

    // Charm moves: accuracy on situation answers is 2 of 5.
    expect(snap.traits.find((t) => t.id === 'charm')!.value).not.toBeNull();

    // The summary reads it like any session (no cards).
    const summary = await getSessionSummary(db, sessionId);
    expect(summary).toMatchObject({ correct: 2, minor: 2, wrong: 1, total: 0 });
  });

  it('groups the saved errors by tag for the debrief', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const node = await unlockedCase(db);
    const id = await finishConversation(db, llm, { node, history: await play(llm, node, LINES), startedAt: T0, now: T0 });
    const d = await getConversationDebrief(db, id);
    expect(d.note).toBe('It went fine. Work on verbs.');
    expect(d.totalTurns).toBe(5);
    expect(d.cleanTurns).toBe(2);
    expect(d.groups.map((g) => [g.tag, g.entries.map((e) => e.turn)])).toEqual([
      ['spelling and accents', [2, 5]],
      ['verb conjugation', [3]],
      ['word order', [3]],
    ]);
    expect(d.groups[0].entries[0]).toMatchObject({ original: LINES[1], corrected: 'Je voudrais du thé', severity: 'minor' });
  });

  it('feeds Charm gear: a Charm perk adds a bonus on the conversation answers', async () => {
    const db = await makeDb();
    const charmItem = itemCatalog.items.find((i) => i.perk.kind === 'trait' && i.perk.trait === 'charm' && i.perk.currency === 'xp');
    expect(charmItem).toBeTruthy();
    const item: CatalogItem = { ...charmItem!, price: 0, rankRequired: 1, perk: { kind: 'trait', trait: 'charm', currency: 'xp', percent: 100 } };
    const catalog = [item];
    await db.rewards.add({ id: 'seed', sessionId: null, currency: 'francs', reason: 'session_complete', amount: 10, refId: null, createdAt: 0 });
    const row = await buyItem(db, item.id, T0, catalog);
    await equipItem(db, row.id, catalog);

    const llm = createFakeLlm();
    const node = await unlockedCase(db);
    const id = await finishConversation(db, llm, { node, history: await play(llm, node, LINES), startedAt: T0, now: T0, catalog });
    const base = 2 * REWARDS.answerCorrect.xp + 2 * REWARDS.answerMinor.xp + REWARDS.answerWrong.xp;
    const bonus = (await db.rewards.where('sessionId').equals(id).toArray())
      .filter((r) => r.reason === 'perk_bonus' && r.currency === 'xp')
      .reduce((t, r) => t + r.amount, 0);
    expect(bonus).toBe(base);
  });

  it('a failed debrief writes nothing, and a retry with the same transcript succeeds', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const node = await unlockedCase(db);
    const history = await play(llm, node, LINES);
    llm.failWith('offline');
    await expect(finishConversation(db, llm, { node, history, startedAt: T0, now: T0 })).rejects.toMatchObject({ kind: 'offline' });
    expect(await db.sessions.count()).toBe(0);
    expect(await db.attempts.count()).toBe(0);
    expect(await db.rewards.count()).toBe(0);
    llm.failWith(null);
    const id = await finishConversation(db, llm, { node, history, startedAt: T0, now: T0 });
    expect(await db.sessions.count()).toBe(1);
    expect(await db.attempts.where('sessionId').equals(id).count()).toBe(5);
  });

  it('computes learnerTurnsLeft from CONVERSATION_TURNS and closes at zero', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const node = await unlockedCase(db);
    await play(llm, node, LINES);
    expect(llm.converseRequests.map((r) => r.learnerTurnsLeft)).toEqual([5, 4, 3, 2, 1, 0]);
    expect(llm.converseRequests[0].history).toEqual([]);
    expect(llm.converseRequests[5].history.filter((t) => t.role === 'learner')).toHaveLength(5);
  });

  it('keeps an error whose turn number is wrong by matching its text, and drops one it cannot place', async () => {
    const db = await makeDb();
    const node = await unlockedCase(db);
    const llm = createFakeLlm({
      debrief: () => ({
        summary: 'Ok.',
        errors: [
          { turn: 9, original: 'Je voudrais du thé~', corrected: 'Je voudrais du thé.', errorTags: ['spelling and accents'], explanation: 'x', severity: 'minor' },
          { turn: 0, original: 'never said', corrected: 'y', errorTags: ['vocabulary'], explanation: 'y', severity: 'wrong' },
        ],
      }),
    });
    const history = await play(llm, node, LINES);
    const id = await finishConversation(db, llm, { node, history, startedAt: T0, now: T0 });
    const attempts = (await db.attempts.where('sessionId').equals(id).toArray()).sort((a, b) => a.createdAt - b.createdAt);
    expect(attempts.map((a) => a.verdict)).toEqual(['correct', 'minor', 'correct', 'correct', 'correct']);
  });

  it('a clean conversation has no errors and an empty debrief', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const node = await unlockedCase(db);
    const id = await finishConversation(db, llm, { node, history: await play(llm, node, ['a', 'b', 'c', 'd', 'e']), startedAt: T0, now: T0 });
    const d = await getConversationDebrief(db, id);
    expect(d.groups).toEqual([]);
    expect(d.cleanTurns).toBe(5);
  });

  it('refuses an empty transcript', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const node = await unlockedCase(db);
    await expect(finishConversation(db, llm, { node, history: [{ role: 'partner', text: 'Bonjour' }], startedAt: T0, now: T0 })).rejects.toThrow();
    expect(llm.calls.debrief).toBe(0);
  });

  it('loadCase only opens unlocked situation nodes', async () => {
    const db = await makeDb();
    await expect(loadCase(db, 'nope', T0)).rejects.toThrow(/could not be found/);
    await expect(loadCase(db, 'g1', T0)).rejects.toThrow(/Only situations/);
    await expect(loadCase(db, 's1', T0)).rejects.toThrow(/locked/);
    await db.nodes.update('g1', { manualStatus: 'mastered', manualAt: T0 });
    expect((await loadCase(db, 's1', T0)).id).toBe('s1');
  });

  it('counts toward the cycle on its own day', async () => {
    const db = await makeDb();
    const llm = createFakeLlm();
    const node = await unlockedCase(db);
    const now = T0 + 9 * DAY_MS;
    const id = await finishConversation(db, llm, { node, history: await play(llm, node, LINES), startedAt: now, now });
    const snap = await loadSnapshot(db, now);
    expect(snap.sessions.find((s) => s.id === id)!.finishedAt).toBe(now);
    expect(snap.cycle.sessionsDone).toBeGreaterThanOrEqual(1);
  });
});
