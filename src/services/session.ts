import { gradeDictation } from '../api/textMatch';
import { LlmError } from '../api/types';
import type { GeneratedExercise, GradeResult, LlmClient, NodeBrief } from '../api/types';
import type { PolarDb } from '../db/db';
import { RANK_TITLES, RECENT_ATTEMPTS_FOR_TAGS, REWARDS, SESSION_MIX, TOP_ERROR_TAGS_IN_PROMPT } from '../domain/constants';
import { newFsrsState, reviewCard } from '../domain/fsrs';
import {
  chooseReviews,
  kindOfShape,
  pickSession,
  requiredKinds,
  topErrorTags,
  type ExerciseKind,
} from '../domain/picker';
import { answerReward } from '../domain/progression';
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
import { addReward, addRewards, settleSession, type NewReward } from './rewards';
import { cardsAwaitingGrade, loadSnapshot } from './snapshot';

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

/**
 * The shapes of a lesson's new cards. Every session should hold all three kinds (production,
 * dictation, reading), so the new cards first supply the kinds the chosen reviews (`covered`) do
 * not: production, then dictation, then reading; the rest of the slots are production. When all
 * kinds are already covered and two or more slots remain, the variety rule applies: three or more
 * get one dictation and one reading, exactly two get one production plus whichever of dictation or
 * reading the deck has fewer of (a tie goes to dictation). When the slots cannot supply every
 * missing kind, production comes first and the others by that same deck balance.
 * Without a French voice dictation is not planned.
 */
export function shapePlan(
  node: SkillNode,
  newCount: number,
  deck: { dictation: number; reading: number } = { dictation: 0, reading: 0 },
  speechAvailable = true,
  covered: Iterable<ExerciseKind> = [],
): ExerciseShape[] {
  const have = new Set(covered);
  const missing = requiredKinds(speechAvailable).filter((k) => !have.has(k));
  const listening: ExerciseShape[] = [];
  if (missing.length === 0) {
    if (newCount >= SESSION_MIX.bothFrom) {
      if (speechAvailable) listening.push(...Array<ExerciseShape>(SESSION_MIX.dictation).fill('dictation'));
      listening.push(...Array<ExerciseShape>(SESSION_MIX.reading).fill('reading'));
    } else if (newCount === SESSION_MIX.alternateAt) {
      listening.push(speechAvailable && deck.dictation <= deck.reading ? 'dictation' : 'reading');
    }
  } else {
    let kinds = missing;
    if (kinds.length > newCount) {
      const rest = kinds
        .filter((k) => k !== 'production')
        .sort((x, y) => {
          const dx = x === 'listening' ? deck.dictation : deck.reading;
          const dy = y === 'listening' ? deck.dictation : deck.reading;
          return dx - dy || (x === 'listening' ? -1 : 1);
        });
      kinds = [...kinds.filter((k) => k === 'production'), ...rest].slice(0, newCount);
    }
    for (const k of kinds) {
      if (k === 'listening') listening.push('dictation');
      else if (k === 'reading') listening.push('reading');
    }
  }
  const productionCount = Math.max(0, newCount - listening.length);
  const production: ExerciseShape[] =
    node.type === 'situation'
      ? Array<ExerciseShape>(productionCount).fill('situation')
      : Array<ExerciseShape>(productionCount).fill('translate');
  if (node.type !== 'situation' && productionCount >= SESSION_MIX.situationFrom) {
    production[productionCount - 1] = 'situation';
  }
  return [...production, ...listening];
}

type Kind = ExerciseKind;
const kindOf = kindOfShape;

/**
 * Orders a session so the kinds alternate where they can. Each step takes from the kind with the
 * most cards left that differs from the last one (ties: production, reading, listening), and the
 * first card is never a dictation unless nothing else is on offer. Order within a kind is kept.
 */
export function interleaveByKind(cards: Card[]): Card[] {
  const order: Kind[] = ['production', 'reading', 'listening'];
  const queues = new Map<Kind, Card[]>(order.map((k) => [k, []]));
  for (const c of cards) queues.get(kindOf(c.shape))!.push(c);
  const out: Card[] = [];
  let last: Kind | null = null;
  while (out.length < cards.length) {
    const left = order.filter((k) => queues.get(k)!.length > 0);
    let pool = left.filter((k) => k !== last);
    if (last === null && pool.length > 1) pool = pool.filter((k) => k !== 'listening');
    if (pool.length === 0) pool = left;
    const kind = pool.reduce((best, k) => (queues.get(k)!.length > queues.get(best)!.length ? k : best));
    out.push(queues.get(kind)!.shift()!);
    last = kind;
  }
  return out;
}

function countShapes(plan: ExerciseShape[]): Partial<Record<ExerciseShape, number>> {
  const counts: Partial<Record<ExerciseShape, number>> = {};
  for (const s of plan) counts[s] = (counts[s] ?? 0) + 1;
  return counts;
}

/** What an existing card is known by in the "do not repeat" list: its sentence or question, never the fixed dictation instruction. */
function avoidText(c: Card): string {
  return c.shape === 'dictation' ? c.reference : c.prompt;
}

function isUsable(ex: GeneratedExercise): boolean {
  if (!ex.prompt?.trim() || !ex.reference?.trim()) return false;
  return ex.shape !== 'reading' || !!ex.passage?.trim();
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

interface LessonOptions {
  now: number;
  preferredNodeId?: string | null;
  focusTag?: ErrorTag | null;
  /** False on a device with no speech synthesis: no new dictation is planned. Default true. */
  speechAvailable?: boolean;
}

const starting = new WeakMap<PolarDb, Promise<Session>>();

/**
 * Opens a lesson, or returns the one already open. Writing one takes a while, so a second request
 * made meanwhile (Start tapped again after a look at the map) joins the first instead of paying twice.
 */
export function startLessonSession(db: PolarDb, llm: LlmClient, opts: LessonOptions): Promise<Session> {
  const underway = starting.get(db);
  if (underway) return underway;
  const started = createLessonSession(db, llm, opts).finally(() => starting.delete(db));
  starting.set(db, started);
  return started;
}

async function createLessonSession(db: PolarDb, llm: LlmClient, opts: LessonOptions): Promise<Session> {
  const existing = await findUnfinishedLesson(db);
  if (existing) return existing;

  const { now } = opts;
  const focusTag = opts.focusTag ?? null;
  const snap = await loadSnapshot(db, now);
  const sessionLength = snap.settings.sessionLength;
  const speechAvailable = opts.speechAvailable ?? true;
  // A card whose last answer still waits to be graded has already been practised: asking it again
  // would review it twice.
  const waiting = cardsAwaitingGrade(snap.attempts);
  const askable = snap.cards.filter((c) => !waiting.has(c.id));
  const pick = pickSession({
    views: snap.views,
    cards: askable,
    sessionLength,
    now,
    preferredNodeId: opts.preferredNodeId,
    allNew: focusTag !== null,
    speechAvailable,
  });
  const node = pick.nodeId ? snap.nodes.find((n) => n.id === pick.nodeId) ?? null : null;

  const dueCards = askable
    .filter((c) => c.fsrs.reps > 0 && c.fsrs.due <= now)
    .sort((a, b) => a.fsrs.due - b.fsrs.due);

  const reviewsOnly = async (): Promise<Session> => {
    const chosen = chooseReviews(dueCards, sessionLength, 0, speechAvailable);
    const ids = interleaveByKind(chosen).map((c) => c.id);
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

  const deck = {
    dictation: snap.cards.filter((c) => c.shape === 'dictation').length,
    reading: snap.cards.filter((c) => c.shape === 'reading').length,
  };
  const byId = new Map(snap.cards.map((c) => [c.id, c]));
  const reviewCards = pick.reviewCardIds.map((id) => byId.get(id)).filter((c): c is Card => !!c);
  const plan = shapePlan(node, pick.newCount, deck, speechAvailable, reviewCards.map((c) => kindOf(c.shape)));

  // Reuse this node's never-answered cards (cached from a session that was abandoned).
  const answeredSessionIds = new Set(snap.attempts.map((a) => a.sessionId));
  const used = new Set<string>(snap.attempts.map((a) => a.cardId).filter((x): x is string => !!x));
  for (const s of snap.sessions) if (answeredSessionIds.has(s.id)) s.cardIds.forEach((id) => used.add(id));
  // A focus tag must reach the prompt, so a focused session always generates fresh cards.
  const reusable = (focusTag ? [] : snap.cards)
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
        avoidPrompts: snap.cards.filter((c) => c.nodeId === node.id).map(avoidText),
      });
      // Keep only shapes that were asked for, and no more of each than were asked for, and
      // nothing the learner could not work with (an empty prompt or reference, a reading without a passage).
      const wanted = countShapes(missingPlan);
      const taken: Partial<Record<ExerciseShape, number>> = {};
      generated = generated.filter(isUsable).filter((ex) => {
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
  const cardIds = interleaveByKind([...reviewCards, ...reused, ...newCards]).map((c) => c.id);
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

export const SAVE_STALL_MS = 8000;
export const SAVE_STALLED_MESSAGE =
  "Couldn't save your answer. Polar may be open in another tab: close the other one and try again.";

/**
 * Answers this tab is checking right now. The queue leaves them alone: grading one twice costs a
 * second call and lets the slower result land on top of the first.
 */
const beingChecked = new Set<string>();

export async function submitAnswer(
  db: PolarDb,
  llm: LlmClient,
  input: { sessionId: string; cardId: string; answer: string; now: number },
): Promise<Attempt> {
  const { sessionId, cardId, answer, now } = input;
  const session = await db.sessions.get(sessionId);
  if (!session) throw new Error('Session not found.');
  const card = await db.cards.get(cardId);
  if (!card) throw new Error('Card not found.');

  // Another Polar tab left in the background can hold the database and stall this write for
  // good. Say so instead of sitting on "Checking…".
  let stall: ReturnType<typeof setTimeout> | undefined;
  let gaveUp = false;
  const stalled = new Promise<never>((_, reject) => {
    stall = setTimeout(() => {
      gaveUp = true;
      reject(new Error(SAVE_STALLED_MESSAGE));
    }, SAVE_STALL_MS);
  });
  const save = db.transaction('rw', db.attempts, async () => {
    // The learner has been told this one was not saved and may be typing another.
    if (gaveUp) throw new Error(SAVE_STALLED_MESSAGE);
    const dup = await db.attempts
      .where('sessionId')
      .equals(sessionId)
      .filter((a) => a.cardId === cardId)
      .first();
    if (dup && (dup.verdict !== 'pending' || beingChecked.has(dup.id))) return { row: dup, check: false };
    if (dup) {
      // Saved earlier but never checked (the save was slow): the newest answer is the one that counts.
      const again: Attempt = { ...dup, answer, explanation: '', createdAt: now };
      await db.attempts.put(again);
      return { row: again, check: true };
    }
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
    beingChecked.add(row.id);
    return { row, check: true };
  });
  save.then(
    ({ row, check }) => {
      if (gaveUp && check) beingChecked.delete(row.id);
    },
    () => {},
  );
  const attempt = await Promise.race([save, stalled]).finally(() => clearTimeout(stall));
  if (!attempt.check) return attempt.row;

  beingChecked.add(attempt.row.id);
  try {
    const grade = await gradeCard(db, llm, card, answer);
    const graded = await applyGrade(db, attempt.row.id, grade, now, answer);
    // Left and finished while this was still being checked: the session was settled without it.
    const after = await db.sessions.get(sessionId);
    if (after && after.finishedAt !== null) await settleSession(db, sessionId, now);
    return graded;
  } catch (e) {
    const kept = await keepOrDrop(db, attempt.row, e);
    if (kept) return kept;
    throw e;
  } finally {
    beingChecked.delete(attempt.row.id);
  }
}

/**
 * After a failed check. Returns the row when the answer is kept (queued, or graded meanwhile by
 * another tab), null when it was dropped so the learner can fix the problem and answer again.
 * Reads the row afresh: it may have changed during the call, and a grade must never be overwritten.
 */
async function keepOrDrop(db: PolarDb, row: Attempt, e: unknown): Promise<Attempt | null> {
  const queue = e instanceof LlmError && isQueueable(e);
  return db.transaction('rw', db.attempts, db.sessions, async () => {
    const current = await db.attempts.get(row.id);
    if (!current) return null;
    if (current.verdict !== 'pending') return current;
    if (queue) {
      // A busy queue is marked in `explanation` (empty on a pending row otherwise) so the
      // feedback can say why; grading overwrites it.
      if (e.kind !== 'busy') return current;
      const queued: Attempt = { ...current, explanation: 'busy' };
      await db.attempts.put(queued);
      return queued;
    }
    // The learner has left this session behind, so nobody can answer again: keep the answer queued.
    const session = await db.sessions.get(row.sessionId);
    if (!session || session.finishedAt !== null) return current;
    await db.attempts.delete(row.id);
    return null;
  });
}

export const ANSWER_REASON: Record<'correct' | 'minor' | 'wrong', RewardReason> = {
  correct: 'answer_correct',
  minor: 'answer_minor',
  wrong: 'answer_wrong',
};

export async function applyGrade(
  db: PolarDb,
  attemptId: string,
  grade: GradeResult,
  now: number,
  /** The text that was graded. If the row holds another answer by now, the grade is not for it. */
  gradedAnswer?: string,
): Promise<Attempt> {
  return db.transaction('rw', [db.attempts, db.cards, db.rewards], async () => {
    const attempt = await db.attempts.get(attemptId);
    if (!attempt) throw new Error('Attempt not found.');
    if (attempt.verdict !== 'pending') return attempt;
    if (gradedAnswer !== undefined && attempt.answer !== gradedAnswer) return attempt;

    const updated: Attempt = {
      ...attempt,
      verdict: grade.verdict,
      corrected: grade.corrected,
      // A reading slip is a comprehension error, not a grammar one: it never feeds the tag log.
      errorTags: attempt.shape === 'reading' ? [] : grade.errorTags,
      explanation: grade.explanation,
    };
    await db.attempts.put(updated);

    if (attempt.cardId) {
      const card = await db.cards.get(attempt.cardId);
      if (card) {
        // Scheduled from when it was answered: an answer can wait hours or days for its grade.
        const fsrs = reviewCard(card.fsrs, grade.verdict, attempt.createdAt);
        await db.cards.put({ ...card, fsrs, due: fsrs.due });
      }
    }

    const amounts = answerReward(grade.verdict);
    const base = {
      sessionId: attempt.sessionId,
      reason: ANSWER_REASON[grade.verdict],
      refId: attempt.id,
      createdAt: now,
    };
    const rows: NewReward[] = [];
    if (amounts.xp) rows.push({ ...base, currency: 'xp', amount: amounts.xp });
    if (amounts.francs) rows.push({ ...base, currency: 'francs', amount: amounts.francs });
    await addRewards(db, rows);
    return updated;
  });
}

/** The demo's canned grader must never mark real answers. */
export const DEMO_GRADE_MESSAGE = 'Demo mode is on. Turn it off in Settings to have these answers graded.';

/** Grades queued answers, oldest first. Callers check demo mode: only real answers ever queue. */
export async function gradePending(
  db: PolarDb,
  llm: LlmClient,
  now: number,
  catalog: CatalogItem[] = itemCatalog.items,
  opts: { skip?: ReadonlySet<string>; onError?: (attemptId: string, error: LlmError) => void } = {},
): Promise<{ graded: number; remaining: number; error: LlmError | null }> {
  const pending = (await db.attempts.where('verdict').equals('pending').toArray()).sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  let graded = 0;
  let error: LlmError | null = null;
  for (const attempt of pending) {
    if (!attempt.cardId || opts.skip?.has(attempt.id) || beingChecked.has(attempt.id)) continue;
    beingChecked.add(attempt.id);
    try {
      // Another run may have graded it since the list was read.
      if ((await db.attempts.get(attempt.id))?.verdict !== 'pending') continue;
      const card = await db.cards.get(attempt.cardId);
      if (!card) continue;
      const grade = await gradeCard(db, llm, card, attempt.answer);
      const row = await applyGrade(db, attempt.id, grade, now, attempt.answer);
      if (row.verdict === 'pending') continue;
      graded++;
      // Settled one at a time: Android can stop the app part-way through the queue.
      const s = await db.sessions.get(attempt.sessionId);
      if (s && s.finishedAt !== null) await settleSession(db, attempt.sessionId, now, catalog);
    } catch (e) {
      // Whatever went wrong, this answer stays queued and the rest still get their turn, unless
      // the reason holds for all of them.
      error = e instanceof LlmError ? e : new LlmError('other', 'Something went wrong while grading. Try again.');
      opts.onError?.(attempt.id, error);
      if (error.kind === 'offline' || error.kind === 'no_key' || error.kind === 'auth') break;
    } finally {
      beingChecked.delete(attempt.id);
    }
  }
  const remaining = await db.attempts.where('verdict').equals('pending').count();
  return { graded, remaining, error };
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
    await settleSession(db, sessionId, now, catalog);
  });
}

/** Drops the session but keeps every answer given in it, graded or still waiting to be graded. */
export async function abandonSession(db: PolarDb, sessionId: string): Promise<void> {
  await db.transaction('rw', db.sessions, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session || session.finishedAt !== null) return;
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
  for (const a of attempts) for (const t of a.shape === 'reading' ? [] : a.errorTags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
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
