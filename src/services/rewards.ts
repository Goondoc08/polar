import type { PolarDb } from '../db/db';
import { getSettings } from '../db/seed';
import { REWARDS } from '../domain/constants';
import { countsForCycle, cycleIndexFor, cycleInfo } from '../domain/cycle';
import { localDateString, parseLocalDate } from '../domain/dates';
import { applyTraitPerks, cleanSweepBonus } from '../domain/perks';
import { answerReward, rankForXp, totalXp } from '../domain/progression';
import { buildNodeViews } from '../domain/strength';
import { traitForExercise } from '../domain/traits';
import type { Attempt, CatalogItem, Reward, TraitId } from '../domain/types';
import { itemCatalog } from '../seed';
import { equippedPerks } from './gear';

export type NewReward = Omit<Reward, 'id' | 'createdAt'> & { createdAt: number };

export async function addReward(db: PolarDb, r: NewReward): Promise<Reward> {
  const row: Reward = { ...r, id: crypto.randomUUID() };
  await db.rewards.add(row);
  return row;
}

export async function addRewards(db: PolarDb, list: NewReward[]): Promise<Reward[]> {
  const rows: Reward[] = list.map((r) => ({ ...r, id: crypto.randomUUID() }));
  if (rows.length) await db.rewards.bulkAdd(rows);
  return rows;
}

/** Step a: one-time rewards for nodes this session touched that are now Mastered. */
export async function grantNodeMasteryRewards(
  db: PolarDb,
  sessionId: string,
  now: number,
): Promise<void> {
  const attempts = await db.attempts.where('sessionId').equals(sessionId).toArray();
  const touched = new Set(attempts.filter((a) => a.verdict !== 'pending').map((a) => a.nodeId));
  if (touched.size === 0) return;
  const [nodes, cards, rewards] = await Promise.all([
    db.nodes.toArray(),
    db.cards.toArray(),
    db.rewards.toArray(),
  ]);
  const ever = new Set(
    rewards.filter((r) => r.reason === 'node_mastered' && r.refId != null).map((r) => r.refId as string),
  );
  const views = buildNodeViews(nodes, cards, ever, now);
  const out: NewReward[] = [];
  for (const v of views) {
    if (!touched.has(v.node.id) || !v.evidenceMastered || ever.has(v.node.id)) continue;
    const base = { sessionId, reason: 'node_mastered' as const, refId: v.node.id, createdAt: now };
    if (REWARDS.nodeMastered.xp) out.push({ ...base, currency: 'xp', amount: REWARDS.nodeMastered.xp });
    if (REWARDS.nodeMastered.francs)
      out.push({ ...base, currency: 'francs', amount: REWARDS.nodeMastered.francs });
  }
  await addRewards(db, out);
}

/** Step b: francs and a parcel for every rank reached that has not been paid yet. */
export async function grantRankUpRewards(db: PolarDb, sessionId: string, now: number): Promise<void> {
  const rewards = await db.rewards.toArray();
  const current = rankForXp(totalXp(rewards)).rank;
  let paid = 1;
  for (const r of rewards) {
    if (r.reason !== 'rank_up' || r.refId == null) continue;
    const n = Number(r.refId);
    if (Number.isFinite(n) && n > paid) paid = n;
  }
  const out: NewReward[] = [];
  for (let rank = paid + 1; rank <= current; rank++) {
    const base = { sessionId, reason: 'rank_up' as const, refId: String(rank), createdAt: now };
    if (REWARDS.rankUp.francs) out.push({ ...base, currency: 'francs', amount: REWARDS.rankUp.francs });
    if (REWARDS.rankUp.parcels) out.push({ ...base, currency: 'parcel', amount: REWARDS.rankUp.parcels });
  }
  await addRewards(db, out);
}

/** Step c: rewrite the per-session totals stored on the session row. */
export async function rewriteSessionTotals(db: PolarDb, sessionId: string): Promise<void> {
  const session = await db.sessions.get(sessionId);
  if (!session) return;
  const [attempts, rewards] = await Promise.all([
    db.attempts.where('sessionId').equals(sessionId).toArray(),
    db.rewards.where('sessionId').equals(sessionId).toArray(),
  ]);
  const sum = (currency: Reward['currency']) =>
    rewards.reduce((t, r) => (r.currency === currency ? t + r.amount : t), 0);
  await db.sessions.update(sessionId, {
    score: attempts.filter((a) => a.verdict === 'correct').length,
    xpEarned: sum('xp'),
    francsEarned: sum('francs'),
  });
}

/** Phase 2: a parcel for every situation node that is mastered but whose case is not yet closed. */
export async function grantCaseClosedRewards(db: PolarDb, sessionId: string, now: number): Promise<void> {
  const [nodes, rewards] = await Promise.all([db.nodes.toArray(), db.rewards.toArray()]);
  const mastered = new Set(
    rewards.filter((r) => r.reason === 'node_mastered' && r.refId != null).map((r) => r.refId as string),
  );
  const closed = new Set(
    rewards.filter((r) => r.reason === 'case_closed' && r.refId != null).map((r) => r.refId as string),
  );
  const out: NewReward[] = [];
  for (const n of nodes.sort((a, b) => a.order - b.order)) {
    if (n.type !== 'situation' || !mastered.has(n.id) || closed.has(n.id)) continue;
    if (REWARDS.caseClosed.parcels) {
      out.push({
        sessionId,
        currency: 'parcel',
        reason: 'case_closed',
        amount: REWARDS.caseClosed.parcels,
        refId: n.id,
        createdAt: now,
      });
    }
  }
  await addRewards(db, out);
}

/**
 * Phase 2: cycle target and perfect cycle, each once per cycle. Keyed by the cycle's start date,
 * not its number (Settings can renumber cycles), and skipped if any earlier payment of that kind
 * is dated inside this cycle, so changing the length or anchor never pays the same days twice.
 */
export async function grantCycleRewards(db: PolarDb, sessionId: string, now: number): Promise<void> {
  const session = await db.sessions.get(sessionId);
  if (!session || !countsForCycle(session)) return;
  const [settings, sessions, rewards] = await Promise.all([
    db.settings.get('settings'),
    db.sessions.toArray(),
    db.rewards.toArray(),
  ]);
  if (!settings) return;
  const index = cycleIndexFor(session.finishedAt as number, settings.cycleAnchor, settings.cycleLength);
  const info = cycleInfo(index, sessions, settings, now);
  const refId = localDateString(info.startMs);
  const has = (reason: Reward['reason']) =>
    rewards.some((r) => {
      if (r.reason !== reason || !r.refId || !/^\d{4}-\d{2}-\d{2}$/.test(r.refId)) return false;
      const at = parseLocalDate(r.refId);
      return at >= info.startMs && at < info.endMs;
    });
  const out: NewReward[] = [];
  const push = (reason: 'cycle_target' | 'perfect_cycle', xp: number, francs: number, parcels: number) => {
    const base = { sessionId, reason, refId, createdAt: now };
    if (xp) out.push({ ...base, currency: 'xp', amount: xp });
    if (francs) out.push({ ...base, currency: 'francs', amount: francs });
    if (parcels) out.push({ ...base, currency: 'parcel', amount: parcels });
  };
  if (info.met && !has('cycle_target')) {
    push('cycle_target', REWARDS.cycleTarget.xp, REWARDS.cycleTarget.francs, 0);
  }
  if (info.perfect && !has('perfect_cycle')) {
    push('perfect_cycle', REWARDS.perfectCycle.xp, REWARDS.perfectCycle.francs, REWARDS.perfectCycle.parcels);
  }
  await addRewards(db, out);
}

/** True if the card had been answered (and graded) in an earlier session, so this attempt was a review. */
async function attemptWasReview(db: PolarDb, attempt: Attempt): Promise<boolean> {
  if (!attempt.cardId) return false;
  const earlier = await db.attempts
    .where('cardId')
    .equals(attempt.cardId)
    .filter((o) => o.sessionId !== attempt.sessionId && o.verdict !== 'pending' && o.createdAt < attempt.createdAt)
    .count();
  return earlier > 0;
}

/**
 * Trait perks, settled once per session with exact maths: the fractional bonus of every graded
 * answer is totalled per currency and the whole units are paid in one top-up row. Safe to repeat;
 * it only ever pays the difference to what the session has already received, never a negative.
 */
export async function grantPerkBonuses(
  db: PolarDb,
  sessionId: string,
  now: number,
  catalog: CatalogItem[] = itemCatalog.items,
): Promise<void> {
  const perks = equippedPerks(await db.inventory.toArray(), catalog);
  if (!perks.some((p) => p.kind === 'trait')) return;
  const attempts = await db.attempts.where('sessionId').equals(sessionId).toArray();
  let xp = 0;
  let francs = 0;
  for (const a of attempts) {
    if (a.verdict === 'pending') continue;
    const node = await db.nodes.get(a.nodeId);
    if (!node) continue;
    const base = answerReward(a.verdict);
    const traits: TraitId[] = [traitForExercise(node.type, a.shape)];
    // Grit has no exercise of its own; its perks apply to reviews (cards seen before).
    if (await attemptWasReview(db, a)) traits.push('grit');
    for (const t of traits) {
      const b = applyTraitPerks(base, t, perks);
      xp += b.bonusXp;
      francs += b.bonusFrancs;
    }
  }
  const rewards = await db.rewards.where('sessionId').equals(sessionId).toArray();
  const out: NewReward[] = [];
  for (const [currency, total] of [['xp', xp], ['francs', francs]] as const) {
    const paid = rewards
      .filter((r) => r.reason === 'perk_bonus' && r.currency === currency)
      .reduce((t, r) => t + r.amount, 0);
    const due = Math.floor(total + 1e-9) - paid;
    if (due > 0) out.push({ sessionId, currency, reason: 'perk_bonus', amount: due, refId: sessionId, createdAt: now });
  }
  await addRewards(db, out);
}

/**
 * Clean sweep: a finished lesson that included a review, has no answer still waiting to be graded,
 * and left no review due. Checked at settle so reviews queued offline at finish are revisited.
 */
export async function grantCleanSweep(
  db: PolarDb,
  sessionId: string,
  now: number,
  catalog: CatalogItem[] = itemCatalog.items,
): Promise<void> {
  const session = await db.sessions.get(sessionId);
  if (!session || session.kind !== 'lesson' || session.finishedAt === null) return;
  const bonus = cleanSweepBonus(equippedPerks(await db.inventory.toArray(), catalog));
  if (bonus <= 0) return;
  const rewards = await db.rewards.where('sessionId').equals(sessionId).toArray();
  if (rewards.some((r) => r.reason === 'clean_sweep')) return;
  const attempts = await db.attempts.where('sessionId').equals(sessionId).toArray();
  if (attempts.some((a) => a.verdict === 'pending')) return;
  let hadReview = false;
  for (const a of attempts) {
    if (await attemptWasReview(db, a)) {
      hadReview = true;
      break;
    }
  }
  if (!hadReview) return;
  const dueLeft = await db.cards.filter((c) => c.fsrs.reps > 0 && c.fsrs.due <= now).count();
  if (dueLeft > 0) return;
  await addReward(db, { sessionId, currency: 'xp', reason: 'clean_sweep', amount: bonus, refId: sessionId, createdAt: now });
}

/** Idempotent: safe to call any number of times. One-time rewards are keyed by refId. */
export async function settleSession(
  db: PolarDb,
  sessionId: string,
  now: number,
  catalog: CatalogItem[] = itemCatalog.items,
): Promise<void> {
  await getSettings(db);
  await db.transaction(
    'rw',
    [db.nodes, db.cards, db.attempts, db.sessions, db.rewards, db.inventory, db.settings],
    async () => {
      const session = await db.sessions.get(sessionId);
      if (!session) return;
      // Mastery and closed cases are earned through lessons only. Placement marks many nodes as
      // mastered at once (a starting point, not an achievement), and a conversation adds no card
      // evidence, so neither pays mastery or case rewards; they come later through lessons.
      if (session.kind === 'lesson') {
        await grantNodeMasteryRewards(db, sessionId, now);
        // Case closed and cycle rewards come before rank-ups: they can add XP that moves the rank.
        await grantCaseClosedRewards(db, sessionId, now);
      }
      await grantCycleRewards(db, sessionId, now);
      await grantPerkBonuses(db, sessionId, now, catalog);
      await grantCleanSweep(db, sessionId, now, catalog);
      await grantRankUpRewards(db, sessionId, now);
      await rewriteSessionTotals(db, sessionId);
    },
  );
}
