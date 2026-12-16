import type { PolarDb } from '../db/db';
import { getSettings } from '../db/seed';
import { REWARDS } from '../domain/constants';
import { countsForCycle, cycleIndexFor, cycleInfo } from '../domain/cycle';
import { rankForXp, totalXp } from '../domain/progression';
import { buildNodeViews } from '../domain/strength';
import type { Reward } from '../domain/types';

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

/** Phase 2: cycle target and perfect cycle, each once per cycle. */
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
  const has = (reason: Reward['reason']) =>
    rewards.some((r) => r.reason === reason && r.refId === String(index));
  const out: NewReward[] = [];
  const push = (reason: 'cycle_target' | 'perfect_cycle', xp: number, francs: number, parcels: number) => {
    const base = { sessionId, reason, refId: String(index), createdAt: now };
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

/** Idempotent: safe to call any number of times. One-time rewards are keyed by refId. */
export async function settleSession(db: PolarDb, sessionId: string, now: number): Promise<void> {
  await getSettings(db);
  await db.transaction(
    'rw',
    [db.nodes, db.cards, db.attempts, db.sessions, db.rewards, db.inventory, db.settings],
    async () => {
      const session = await db.sessions.get(sessionId);
      if (!session) return;
      // Placement marks many nodes as mastered at once; that is a starting point, not an
      // achievement, so it pays no mastery rewards. They are earned later through lessons.
      if (session.kind !== 'placement') await grantNodeMasteryRewards(db, sessionId, now);
      // Case closed and cycle rewards come before rank-ups: they can add XP that moves the rank.
      await grantCaseClosedRewards(db, sessionId, now);
      await grantCycleRewards(db, sessionId, now);
      await grantRankUpRewards(db, sessionId, now);
      await rewriteSessionTotals(db, sessionId);
    },
  );
}
