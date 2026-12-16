import { gradeDictation } from '../api/textMatch';
import { LlmError } from '../api/types';
import type { GeneratedExercise, GradeResult, LlmClient, NodeBrief } from '../api/types';
import type { PolarDb } from '../db/db';
import { RANK_TITLES, RECENT_ATTEMPTS_FOR_TAGS, REWARDS, TOP_ERROR_TAGS_IN_PROMPT } from '../domain/constants';
import { newFsrsState, reviewCard } from '../domain/fsrs';
import { pickSession, topErrorTags } from '../domain/picker';
import { cleanSweepBonus, applyTraitPerks } from '../domain/perks';
import { answerReward } from '../domain/progression';
import { traitForExercise } from '../domain/traits';
import { masteredBands } from '../domain/strength';
import { ERROR_TAGS } from '../domain/types';
import type {
  Attempt,
  CatalogItem,
  Card,
  ErrorTag,
  ExerciseShape,
  Reward,
  RewardReason,
  Session,
  SkillNode,
} from '../domain/types';
import { itemCatalog } from '../seed';
import { equippedPerks } from './gear';
import { addReward, addRewards, settleSession, type NewReward } from './rewards';
import { loadSnapshot } from './snapshot';

const ALL_TABLES = (db: PolarDb) => [
  db.nodes,
  db.cards,
  db.attempts,
  db.sessions,
  db.rewards,
  db.inventory,
  db.settings,
];

function briefOf(node: SkillNode): NodeBrief {
  return {
    id: node.id,
    type: node.type,
    title: node.title,
    cefr: node.cefr,
    teachingNote: node.teachingNote,
    ...(node.canDo ? { canDo: node.canDo } : {}),
  };
}

function shapePlan(node: SkillNode, newCount: number): ExerciseShape[] {
  if (node.type === 'situation') return Array<ExerciseShape>(newCount).fill('situation');
  const plan = Array<ExerciseShape>(newCount).fill('translate');
  if (newCount >= 3) plan[newCount - 1] = 'situation';
  return plan;
}

function countShapes(plan: ExerciseShape[]): Partial<Record<ExerciseShape, number>> {
  const counts: Partial<Record<ExerciseShape, number>> = {};
  for (const s of plan) counts[s] = (counts[s] ?? 0) + 1;
  return counts;
}

function makeCard(nodeId: string, ex: GeneratedExercise, now: number, offset: number): Card {
  const fsrs = newFsrsState(now);
  return {
    id: crypto.randomUUID(),
    nodeId,
    shape: ex.shape,
    prompt: ex.prompt,
    reference: ex.reference,
    ...(ex.passage ? { passage: ex.passage } : {}),
    fsrs,
    due: fsrs.due,
    // Offset by the index so "oldest first" is a stable order within one batch.
    createdAt: now + offset,
  };
}

function newSession(
  now: number,
  cardIds: string[],
  nodeId: string | null,
  focusTag: ErrorTag | null,
): Session {
  return {
    id: crypto.randomUUID(),
    kind: 'lesson',
    startedAt: now,
    finishedAt: null,
    cardIds,
    nodeId,
    focusTag,
    score: 0,
    xpEarned: 0,
    francsEarned: 0,
  };
}

/** Only these failures are about reaching the service; anything else is shown at once. */
function isQueueable(e: LlmError): boolean {
  return e.kind === 'offline' || e.kind === 'busy';
}

async function findUnfinishedLesson(db: PolarDb): Promise<Session | null> {
  const open = await db.sessions
    .filter((s) => s.kind === 'lesson' && s.finishedAt === null)
    .toArray();
  return open.sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
}

export async function startLessonSession(
  db: PolarDb,
  llm: LlmClient,
  opts: { now: number; preferredNodeId?: string | null; focusTag?: ErrorTag | null },
): Promise<Session> {
  const existing = await findUnfinishedLesson(db);
  if (existing) return existing;

  const { now } = opts;
  const focusTag = opts.focusTag ?? null;
  const snap = await loadSnapshot(db, now);
  const sessionLength = snap.settings.sessionLength;
  const pick = pickSession({
    views: snap.views,
    cards: snap.cards,
    sessionLength,
    now,
    preferredNodeId: opts.preferredNodeId,
    allNew: focusTag !== null,
  });
  const node = pick.nodeId ? snap.nodes.find((n) => n.id === pick.nodeId) ?? null : null;

  const dueCards = snap.cards
    .filter((c) => c.fsrs.reps > 0 && c.fsrs.due <= now)
    .sort((a, b) => a.fsrs.due - b.fsrs.due);

  const reviewsOnly = async (): Promise<Session> => {
    const ids = dueCards.slice(0, sessionLength).map((c) => c.id);
    const session = newSession(now, ids, null, null);
    return db.transaction('rw', db.sessions, async () => {
      const raced = await findUnfinishedLesson(db);
      if (raced) return raced;
      await db.sessions.add(session);
      return session;
    });
  };

  if (!node) {
    if (dueCards.length === 0) throw new LlmError('other', 'Nothing to practise right now.');
    return reviewsOnly();
  }

  const plan = shapePlan(node, pick.newCount);

  // Reuse this node's never-answered cards (cached from a session that was abandoned).
  const answeredSessionIds = new Set(snap.attempts.map((a) => a.sessionId));
  const used = new Set<string>(snap.attempts.map((a) => a.cardId).filter((x): x is string => !!x));
  for (const s of snap.sessions) if (answeredSessionIds.has(s.id)) s.cardIds.forEach((id) => used.add(id));
  const reusable = snap.cards
    .filter((c) => c.nodeId === node.id && c.fsrs.reps === 0 && !used.has(c.id))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  const reused: Card[] = [];
  const missingPlan: ExerciseShape[] = [];
  for (const shape of plan) {
    const i = reusable.findIndex((c) => c.shape === shape);
    if (i >= 0) reused.push(...reusable.splice(i, 1));
    else missingPlan.push(shape);
  }

  let generated: GeneratedExercise[] = [];
  if (missingPlan.length > 0) {
    try {
      generated = await llm.generateExercises({
        node: briefOf(node),
        counts: countShapes(missingPlan),
        masteredBands: masteredBands(snap.views),
        topErrorTags: topErrorTags(snap.attempts, TOP_ERROR_TAGS_IN_PROMPT, RECENT_ATTEMPTS_FOR_TAGS),
        focusTag,
        avoidPrompts: snap.cards.filter((c) => c.nodeId === node.id).map((c) => c.prompt),
      });
      // Keep only shapes that were asked for, and no more of each than were asked for.
      const wanted = countShapes(missingPlan);
      const taken: Partial<Record<ExerciseShape, number>> = {};
      generated = generated.filter((ex) => {
        const n = taken[ex.shape] ?? 0;
        if (n >= (wanted[ex.shape] ?? 0)) return false;
        taken[ex.shape] = n + 1;
        return true;
      });
      if (generated.length === 0) throw new LlmError('bad_output', 'The model returned no exercises.');
    } catch (e) {
      if (e instanceof LlmError && isQueueable(e) && dueCards.length > 0) return reviewsOnly();
      throw e;
    }
  }

  const newCards = generated.map((ex, i) => makeCard(node.id, ex, now, i));
  const cardIds = [...pick.reviewCardIds, ...reused.map((c) => c.id), ...newCards.map((c) => c.id)];
  const session = newSession(now, cardIds, node.id, focusTag);

  return db.transaction('rw', db.cards, db.sessions, async () => {
    const raced = await findUnfinishedLesson(db);
    if (raced) return raced;
    if (newCards.length) await db.cards.bulkAdd(newCards);
    await db.sessions.add(session);
    return session;
  });
}

export async function getSessionCards(db: PolarDb, session: Session): Promise<Card[]> {
  const rows = await db.cards.bulkGet(session.cardIds);
  return rows.filter((c): c is Card => !!c);
}

async function gradeCard(
  db: PolarDb,
  llm: LlmClient,
  card: Card,
  answer: string,
): Promise<GradeResult> {
  if (card.shape === 'dictation') return gradeDictation(answer, card.reference);
  const node = await db.nodes.get(card.nodeId);
  return llm.gradeAnswer({
    shape: card.shape,
    prompt: card.prompt,
    reference: card.reference,
    ...(card.passage ? { passage: card.passage } : {}),
    answer,
    nodeTitle: node?.title ?? '',
  });
}

export async function submitAnswer(
  db: PolarDb,
  llm: LlmClient,
  input: { sessionId: string; cardId: string; answer: string; now: number; catalog?: CatalogItem[] },
): Promise<Attempt> {
  const { sessionId, cardId, answer, now } = input;
  const session = await db.sessions.get(sessionId);
  if (!session) throw new Error('Session not found.');
  const card = await db.cards.get(cardId);
  if (!card) throw new Error('Card not found.');

  const attempt = await db.transaction('rw', db.attempts, async () => {
    const dup = await db.attempts
      .where('sessionId')
      .equals(sessionId)
      .filter((a) => a.cardId === cardId)
      .first();
    if (dup) return { row: dup, fresh: false };
    const row: Attempt = {
      id: crypto.randomUUID(),
      cardId,
      nodeId: card.nodeId,
      sessionId,
      source: session.kind === 'placement' ? 'placement' : 'session',
      shape: card.shape,
      answer,
      verdict: 'pending',
      corrected: '',
      errorTags: [],
      explanation: '',
      createdAt: now,
    };
    await db.attempts.add(row);
    return { row, fresh: true };
  });
  if (!attempt.fresh) return attempt.row;

  try {
    const grade = await gradeCard(db, llm, card, answer);
    return await applyGrade(db, attempt.row.id, grade, now, input.catalog);
  } catch (e) {
    if (e instanceof LlmError && isQueueable(e)) {
      // Queued. A busy queue is marked in `explanation` (empty on a pending row otherwise)
      // so the feedback can say why; grading overwrites it.
      if (e.kind !== 'busy') return attempt.row;
      const queued: Attempt = { ...attempt.row, explanation: 'busy' };
      await db.attempts.put(queued);
      return queued;
    }
    // Not a connectivity problem: drop the placeholder so the learner can fix it and retry.
    await db.attempts.delete(attempt.row.id);
    throw e;
  }
}

const REASON: Record<'correct' | 'minor' | 'wrong', RewardReason> = {
  correct: 'answer_correct',
  minor: 'answer_minor',
  wrong: 'answer_wrong',
};

export async function applyGrade(
  db: PolarDb,
  attemptId: string,
  grade: GradeResult,
  now: number,
  catalog: CatalogItem[] = itemCatalog.items,
): Promise<Attempt> {
  return db.transaction('rw', [db.attempts, db.cards, db.rewards, db.nodes, db.inventory], async () => {
    const attempt = await db.attempts.get(attemptId);
    if (!attempt) throw new Error('Attempt not found.');
    if (attempt.verdict !== 'pending') return attempt;

    const updated: Attempt = {
      ...attempt,
      verdict: grade.verdict,
      corrected: grade.corrected,
      errorTags: grade.errorTags,
      explanation: grade.explanation,
    };
    await db.attempts.put(updated);

    let wasReview = false;
    if (attempt.cardId) {
      const card = await db.cards.get(attempt.cardId);
      if (card) {
        wasReview = card.fsrs.reps > 0;
        const fsrs = reviewCard(card.fsrs, grade.verdict, now);
        await db.cards.put({ ...card, fsrs, due: fsrs.due });
      }
    }

    const amounts = answerReward(grade.verdict);
    const base = {
      sessionId: attempt.sessionId,
      reason: REASON[grade.verdict],
      refId: attempt.id,
      createdAt: now,
    };
    const rows: NewReward[] = [];
    if (amounts.xp) rows.push({ ...base, currency: 'xp', amount: amounts.xp });
    if (amounts.francs) rows.push({ ...base, currency: 'francs', amount: amounts.francs });
    // Gear perks only add to what the answer already earned.
    const perks = equippedPerks(await db.inventory.toArray(), catalog);
    if (perks.length) {
      const node = await db.nodes.get(attempt.nodeId);
      let bonusXp = 0;
      let bonusFrancs = 0;
      if (node) {
        const traits = [traitForExercise(node.type, attempt.shape)];
        // Grit has no exercise of its own; its perks apply to reviews (cards seen before).
        if (wasReview) traits.push('grit');
        for (const t of traits) {
          const b = applyTraitPerks(amounts, t, perks);
          bonusXp += b.bonusXp;
          bonusFrancs += b.bonusFrancs;
        }
      }
      const perkBase = { sessionId: attempt.sessionId, reason: 'perk_bonus' as const, refId: attempt.id, createdAt: now };
      if (bonusXp) rows.push({ ...perkBase, currency: 'xp', amount: bonusXp });
      if (bonusFrancs) rows.push({ ...perkBase, currency: 'francs', amount: bonusFrancs });
    }
    await addRewards(db, rows);
    return updated;
  });
}

export async function gradePending(
  db: PolarDb,
  llm: LlmClient,
  now: number,
): Promise<{ graded: number; remaining: number; error: LlmError | null }> {
  const pending = (await db.attempts.where('verdict').equals('pending').toArray()).sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  let graded = 0;
  let error: LlmError | null = null;
  const affected = new Set<string>();
  for (const attempt of pending) {
    if (!attempt.cardId) continue;
    const card = await db.cards.get(attempt.cardId);
    if (!card) continue;
    try {
      const grade = await gradeCard(db, llm, card, attempt.answer);
      await applyGrade(db, attempt.id, grade, now);
      graded++;
      affected.add(attempt.sessionId);
    } catch (e) {
      if (!(e instanceof LlmError)) throw e;
      error = e;
      if (e.kind === 'offline' || e.kind === 'no_key' || e.kind === 'auth') break;
      // busy / bad_output / refused / other: leave this one queued, try the rest.
    }
  }
  for (const sessionId of affected) {
    const s = await db.sessions.get(sessionId);
    if (s && s.finishedAt !== null) await settleSession(db, sessionId, now);
  }
  const remaining = await db.attempts.where('verdict').equals('pending').count();
  return { graded, remaining, error };
}

/**
 * A review card is one the learner had answered in an earlier session (an attempt on the same
 * card from another session), so it already had reps before this session.
 */
async function sessionHadReview(db: PolarDb, sessionId: string, attempts: Attempt[]): Promise<boolean> {
  for (const a of attempts) {
    if (!a.cardId) continue;
    const earlier = await db.attempts
      .where('cardId')
      .equals(a.cardId)
      .filter((o) => o.sessionId !== sessionId && o.verdict !== 'pending')
      .count();
    if (earlier > 0) return true;
  }
  return false;
}

export async function finishSession(
  db: PolarDb,
  sessionId: string,
  now: number,
  catalog: CatalogItem[] = itemCatalog.items,
): Promise<void> {
  await db.transaction('rw', ALL_TABLES(db), async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) throw new Error('Session not found.');
    const attempts = await db.attempts.where('sessionId').equals(sessionId).toArray();
    const answered = new Set(attempts.map((a) => a.cardId));
    if (session.cardIds.some((id) => !answered.has(id))) {
      throw new Error('Every exercise needs an answer before the session can finish.');
    }
    if (session.finishedAt === null) {
      await db.sessions.update(sessionId, { finishedAt: now });
    }
    if (session.kind === 'lesson' && REWARDS.sessionComplete.francs > 0) {
      const had = await db.rewards
        .where('sessionId')
        .equals(sessionId)
        .filter((r) => r.reason === 'session_complete')
        .count();
      if (!had) {
        await addReward(db, {
          sessionId,
          currency: 'francs',
          reason: 'session_complete',
          amount: REWARDS.sessionComplete.francs,
          refId: null,
          createdAt: now,
        });
      }
    }
    // Clean sweep: a lesson that included a review and left no review due.
    if (session.kind === 'lesson') {
      const bonus = cleanSweepBonus(equippedPerks(await db.inventory.toArray(), catalog));
      if (bonus > 0) {
        const had = await db.rewards
          .where('sessionId')
          .equals(sessionId)
          .filter((r) => r.reason === 'clean_sweep')
          .count();
        if (!had && (await sessionHadReview(db, sessionId, attempts))) {
          const dueLeft = await db.cards.filter((c) => c.fsrs.reps > 0 && c.fsrs.due <= now).count();
          if (dueLeft === 0) {
            await addReward(db, {
              sessionId,
              currency: 'xp',
              reason: 'clean_sweep',
              amount: bonus,
              refId: sessionId,
              createdAt: now,
            });
          }
        }
      }
    }
    await settleSession(db, sessionId, now);
  });
}

export async function abandonSession(db: PolarDb, sessionId: string): Promise<void> {
  await db.transaction('rw', db.sessions, db.attempts, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session || session.finishedAt !== null) return;
    const pending = await db.attempts
      .where('sessionId')
      .equals(sessionId)
      .filter((a) => a.verdict === 'pending')
      .primaryKeys();
    await db.attempts.bulkDelete(pending);
    await db.sessions.delete(sessionId);
  });
}

export interface SessionSummary {
  session: Session;
  cards: Card[];
  attempts: Attempt[];
  total: number;
  correct: number;
  minor: number;
  wrong: number;
  pending: number;
  xp: number;
  francs: number;
  parcels: number;
  rankUps: Array<{ rank: number; title: string }>;
  masteredNodes: SkillNode[];
  closedCases: SkillNode[];
  /** Bonus XP and francs from gear perks on this session's answers. */
  perkBonusXp: number;
  perkBonusFrancs: number;
  cleanSweepXp: number;
  cycleTargetMet: boolean;
  perfectCycle: boolean;
  topErrorTag: ErrorTag | null;
  rewards: Reward[];
}

export async function getSessionSummary(db: PolarDb, sessionId: string): Promise<SessionSummary> {
  const session = await db.sessions.get(sessionId);
  if (!session) throw new Error('Session not found.');
  const [cards, attempts, rewards] = await Promise.all([
    getSessionCards(db, session),
    db.attempts.where('sessionId').equals(sessionId).toArray(),
    db.rewards.where('sessionId').equals(sessionId).toArray(),
  ]);
  attempts.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const sum = (c: Reward['currency'], positiveOnly = false) =>
    rewards.reduce((t, r) => (r.currency === c && (!positiveOnly || r.amount > 0) ? t + r.amount : t), 0);

  const sumReason = (reason: RewardReason, c: Reward['currency']) =>
    rewards.reduce((t, r) => (r.reason === reason && r.currency === c ? t + r.amount : t), 0);

  const refIds = (reason: RewardReason) => [
    ...new Set(rewards.filter((r) => r.reason === reason && r.refId != null).map((r) => r.refId as string)),
  ];
  const nodeIdsFor = async (reason: RewardReason) => {
    const rows = await db.nodes.bulkGet(refIds(reason));
    return rows.filter((n): n is SkillNode => !!n);
  };

  const tagCounts = new Map<ErrorTag, number>();
  for (const a of attempts) for (const t of a.errorTags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const topErrorTag =
    ERROR_TAGS.filter((t) => (tagCounts.get(t) ?? 0) > 0).sort(
      (a, b) => tagCounts.get(b)! - tagCounts.get(a)!,
    )[0] ?? null;

  return {
    session,
    cards,
    attempts,
    total: session.cardIds.length,
    correct: attempts.filter((a) => a.verdict === 'correct').length,
    minor: attempts.filter((a) => a.verdict === 'minor').length,
    wrong: attempts.filter((a) => a.verdict === 'wrong').length,
    pending: attempts.filter((a) => a.verdict === 'pending').length,
    xp: sum('xp'),
    francs: sum('francs'),
    parcels: sum('parcel', true),
    rankUps: refIds('rank_up')
      .map(Number)
      .sort((a, b) => a - b)
      .map((rank) => ({ rank, title: RANK_TITLES[rank - 1] ?? '' })),
    masteredNodes: await nodeIdsFor('node_mastered'),
    closedCases: await nodeIdsFor('case_closed'),
    perkBonusXp: sumReason('perk_bonus', 'xp'),
    perkBonusFrancs: sumReason('perk_bonus', 'francs'),
    cleanSweepXp: sumReason('clean_sweep', 'xp'),
    cycleTargetMet: rewards.some((r) => r.reason === 'cycle_target'),
    perfectCycle: rewards.some((r) => r.reason === 'perfect_cycle'),
    topErrorTag,
    rewards,
  };
}
