import type { PolarDb } from '../db/db';
import { francBalance, parcelCount, rankForXp, totalXp } from '../domain/progression';
import { buildNodeViews, type NodeView } from '../domain/strength';
import type {
  Attempt,
  CatalogItem,
  Card,
  GearSlot,
  InventoryRow,
  Reward,
  Session,
  Settings,
  SkillNode,
} from '../domain/types';
import { getSettings } from '../db/seed';
import { closedCases } from '../domain/cases';
import { currentCycle, cycleStreak, type CycleInfo } from '../domain/cycle';
import { shopStock } from '../domain/shop';
import { computeTraits, type TraitValue } from '../domain/traits';
import { itemCatalog } from '../seed';
import { equippedItems } from './gear';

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
  cycle: CycleInfo;
  /** Consecutive cycles that met the target, including the current one once met. */
  streak: number;
  /** null when no streak ward is equipped. */
  wardCharged: boolean | null;
  traits: TraitValue[];
  equipped: Record<GearSlot, CatalogItem | null>;
  ownedItemIds: Set<string>;
  closedCases: Array<{ node: SkillNode; closedAt: number }>;
  /** This cycle's stock. Owned items are included; the UI marks them sold. */
  shop: CatalogItem[];
}

/** Cards whose latest answer is saved but not graded yet, so their schedule is out of date. */
export function cardsAwaitingGrade(attempts: Attempt[]): Set<string> {
  return new Set(attempts.flatMap((a) => (a.verdict === 'pending' && a.cardId ? [a.cardId] : [])));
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
  const catalog = itemCatalog.items;
  const equipped = equippedItems(raw.inventory, catalog);
  const wardItem = Object.values(equipped).find((i) => i?.perk.kind === 'streakWard') ?? null;
  const wardRow = wardItem ? raw.inventory.find((r) => r.itemId === wardItem.id && r.equippedSlot) : undefined;
  const cycle = currentCycle(raw.sessions, raw.settings, now);
  const streakResult = cycleStreak(
    raw.sessions,
    raw.settings,
    now,
    wardRow ? { acquiredAt: wardRow.acquiredAt } : null,
  );
  const rank = rankForXp(xp);
  const waiting = cardsAwaitingGrade(raw.attempts);
  return {
    ...raw,
    views,
    everMasteredIds,
    xp,
    francs: francBalance(raw.rewards),
    parcels: parcelCount(raw.rewards),
    rank,
    dueReviewCount: raw.cards.filter((c) => c.fsrs.reps > 0 && c.fsrs.due <= now && !waiting.has(c.id)).length,
    activeSession,
    cycle,
    streak: streakResult.streak,
    wardCharged: wardRow ? streakResult.wardCharged : null,
    traits: computeTraits({
      views,
      attempts: raw.attempts,
      sessions: raw.sessions,
      settings: raw.settings,
      streak: streakResult.streak,
      now,
    }),
    equipped,
    ownedItemIds: new Set(raw.inventory.map((r) => r.itemId)),
    closedCases: closedCases(raw.nodes, raw.rewards),
    shop: shopStock(catalog, cycle.index),
  };
}
