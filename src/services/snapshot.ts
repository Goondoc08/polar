import type { PolarDb } from '../db/db';
import { francBalance, parcelCount, rankForXp, totalXp } from '../domain/progression';
import { buildNodeViews, type NodeView } from '../domain/strength';
import type { Attempt, Card, InventoryRow, Reward, Session, Settings, SkillNode } from '../domain/types';
import { getSettings } from '../db/seed';

export interface Snapshot {
  settings: Settings;
  nodes: SkillNode[];
  cards: Card[];
  attempts: Attempt[];
  sessions: Session[];
  rewards: Reward[];
  inventory: InventoryRow[];
  views: NodeView[];
  everMasteredIds: Set<string>;
  xp: number;
  francs: number;
  parcels: number;
  rank: ReturnType<typeof rankForXp>;
  dueReviewCount: number;
  activeSession: Session | null;
}

/** Read every table in one read transaction and derive everything else. Nothing here is stored. */
export async function loadSnapshot(db: PolarDb, now: number): Promise<Snapshot> {
  // Make sure the settings row exists before the read-only transaction opens.
  await getSettings(db);
  const raw = await db.transaction(
    'r',
    [db.nodes, db.cards, db.attempts, db.sessions, db.rewards, db.inventory, db.settings],
    async () => ({
      settings: (await db.settings.get('settings'))!,
      nodes: await db.nodes.toArray(),
      cards: await db.cards.toArray(),
      attempts: await db.attempts.toArray(),
      sessions: await db.sessions.toArray(),
      rewards: await db.rewards.toArray(),
      inventory: await db.inventory.toArray(),
    }),
  );
  const everMasteredIds = new Set<string>(
    raw.rewards
      .filter((r) => r.reason === 'node_mastered' && r.refId != null)
      .map((r) => r.refId as string),
  );
  const views = buildNodeViews(raw.nodes, raw.cards, everMasteredIds, now);
  const xp = totalXp(raw.rewards);
  const activeSession =
    raw.sessions
      .filter((s) => s.kind === 'lesson' && s.finishedAt === null)
      .sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
  return {
    ...raw,
    views,
    everMasteredIds,
    xp,
    francs: francBalance(raw.rewards),
    parcels: parcelCount(raw.rewards),
    rank: rankForXp(xp),
    dueReviewCount: raw.cards.filter((c) => c.fsrs.reps > 0 && c.fsrs.due <= now).length,
    activeSession,
  };
}
