import { LlmError } from '../api/types';
import type { LlmClient } from '../api/types';
import type { PolarDb } from '../db/db';
import { updateSettings } from '../db/seed';
import { PLACEMENT } from '../domain/constants';
import { newFsrsState } from '../domain/fsrs';
import { placementOutcome, placementShouldStop } from '../domain/placement';
import { CEFR_ORDER } from '../domain/types';
import type { Attempt, Card, Cefr, Session, Verdict } from '../domain/types';
import { settleSession } from './rewards';

async function unfinishedPlacement(db: PolarDb): Promise<Session | null> {
  const open = await db.sessions
    .filter((s) => s.kind === 'placement' && s.finishedAt === null)
    .toArray();
  return open.sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
}

export async function startPlacement(db: PolarDb, llm: LlmClient, now: number): Promise<Session> {
  const existing = await unfinishedPlacement(db);
  if (existing) return existing;

  const nodes = (await db.nodes.toArray()).sort((a, b) => a.order - b.order);
  const items = await llm.generatePlacement({
    nodes: nodes.map((n) => ({ id: n.id, title: n.title, cefr: n.cefr, type: n.type })),
    itemsPerBand: PLACEMENT.itemsPerBand,
    bands: [...CEFR_ORDER],
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // The node's own band is authoritative; stable sort keeps the model's order within a band.
  const usable = items
    .map((it, i) => ({ it, i, node: byId.get(it.nodeId) }))
    .filter((x): x is { it: typeof x.it; i: number; node: NonNullable<typeof x.node> } => !!x.node)
    .sort(
      (a, b) =>
        CEFR_ORDER.indexOf(a.node.cefr) - CEFR_ORDER.indexOf(b.node.cefr) || a.i - b.i,
    );
  if (usable.length === 0) {
    throw new LlmError('bad_output', 'The placement exercises came back empty. Try again.');
  }

  const cards: Card[] = usable.map(({ it, node }, idx) => {
    const fsrs = newFsrsState(now);
    return {
      id: crypto.randomUUID(),
      nodeId: node.id,
      shape: it.shape,
      prompt: it.prompt,
      reference: it.reference,
      fsrs,
      due: fsrs.due,
      createdAt: now + idx,
    };
  });
  const session: Session = {
    id: crypto.randomUUID(),
    kind: 'placement',
    startedAt: now,
    finishedAt: null,
    cardIds: cards.map((c) => c.id),
    nodeId: null,
    focusTag: null,
    score: 0,
    xpEarned: 0,
    francsEarned: 0,
  };
  return db.transaction('rw', db.cards, db.sessions, async () => {
    const raced = await unfinishedPlacement(db);
    if (raced) return raced;
    await db.cards.bulkAdd(cards);
    await db.sessions.add(session);
    return session;
  });
}

interface PlacementState {
  session: Session;
  /** Items in card order, with the node's band. */
  items: Array<{ nodeId: string; cefr: Cefr }>;
  /** Verdicts of the contiguous run of graded answers from the start. */
  verdicts: Verdict[];
  gradedCount: number;
  hasPending: boolean;
}

async function placementState(db: PolarDb, sessionId: string): Promise<PlacementState> {
  const session = await db.sessions.get(sessionId);
  if (!session) throw new Error('Session not found.');
  const [cards, attempts, nodes] = await Promise.all([
    db.cards.bulkGet(session.cardIds),
    db.attempts.where('sessionId').equals(sessionId).toArray(),
    db.nodes.toArray(),
  ]);
  const bandOf = new Map(nodes.map((n) => [n.id, n.cefr]));
  const byCard = new Map<string, Attempt>();
  for (const a of attempts) if (a.cardId) byCard.set(a.cardId, a);
  const items: PlacementState['items'] = [];
  const verdicts: Verdict[] = [];
  let contiguous = true;
  let gradedCount = 0;
  cards.forEach((c, i) => {
    if (!c) return;
    items.push({ nodeId: c.nodeId, cefr: bandOf.get(c.nodeId) ?? 'A1' });
    const a = byCard.get(session.cardIds[i]);
    if (a && a.verdict !== 'pending') {
      gradedCount++;
      if (contiguous) verdicts.push(a.verdict);
    } else contiguous = false;
  });
  return {
    session,
    items,
    verdicts,
    gradedCount,
    hasPending: attempts.some((a) => a.verdict === 'pending'),
  };
}

export async function placementProgress(
  db: PolarDb,
  sessionId: string,
): Promise<{ index: number; total: number; shouldStop: boolean; hasPending: boolean }> {
  const s = await placementState(db, sessionId);
  const total = s.items.length;
  const shouldStop =
    placementShouldStop(s.items, s.verdicts) || (total > 0 && s.gradedCount >= total);
  return { index: s.gradedCount, total, shouldStop, hasPending: s.hasPending };
}

export async function finishPlacement(
  db: PolarDb,
  sessionId: string,
  now: number,
): Promise<{ stoppedBand: Cefr | null; masteredNodeIds: string[] }> {
  const s = await placementState(db, sessionId);
  const nodes = (await db.nodes.toArray()).sort((a, b) => a.order - b.order);
  const outcome = placementOutcome(nodes, s.items, s.verdicts);
  if (s.session.finishedAt !== null) return outcome;

  await db.transaction(
    'rw',
    [db.nodes, db.cards, db.attempts, db.sessions, db.rewards, db.inventory, db.settings],
    async () => {
      for (const id of outcome.masteredNodeIds) {
        await db.nodes.update(id, { manualStatus: 'mastered', manualAt: now });
      }
      await db.sessions.update(sessionId, { finishedAt: now });
      await updateSettings(db, { placementDone: true });
      await settleSession(db, sessionId, now);
    },
  );
  return outcome;
}

export async function skipPlacement(db: PolarDb): Promise<void> {
  await db.transaction('rw', db.sessions, db.settings, async () => {
    await updateSettings(db, { placementDone: true });
    const open = await db.sessions
      .filter((s) => s.kind === 'placement' && s.finishedAt === null)
      .primaryKeys();
    await db.sessions.bulkDelete(open);
  });
}

export async function setManualMastery(
  db: PolarDb,
  nodeId: string,
  mastered: boolean,
  now: number,
): Promise<void> {
  await db.nodes.update(
    nodeId,
    mastered ? { manualStatus: 'mastered', manualAt: now } : { manualStatus: null, manualAt: null },
  );
}
