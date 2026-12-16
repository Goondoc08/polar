import type { ChatTurn, ConverseReply, Debrief, DebriefError, LlmClient, NodeBrief } from '../api/types';
import type { PolarDb } from '../db/db';
import { getSettings } from '../db/seed';
import { CONVERSATION_TURNS, DEBRIEF_WHOLE_TURN_RATIO, REWARDS } from '../domain/constants';
import { answerReward } from '../domain/progression';
import { ERROR_TAGS } from '../domain/types';
import type { Attempt, CatalogItem, ErrorTag, Session, SkillNode, Verdict } from '../domain/types';
import { itemCatalog } from '../seed';
import { addRewards, settleSession, type NewReward } from './rewards';
import { ANSWER_REASON } from './session';
import { loadSnapshot } from './snapshot';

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

const learnerTurnCount = (history: ChatTurn[]) => history.filter((t) => t.role === 'learner').length;

/**
 * The case to play: a situation node that is not locked. Anything else is an error whose message
 * is safe to show. Any unlocked case may be interviewed, closed or not.
 */
export async function loadCase(db: PolarDb, nodeId: string, now: number): Promise<SkillNode> {
  const snap = await loadSnapshot(db, now);
  const view = snap.views.find((v) => v.node.id === nodeId);
  if (!view) throw new Error('This case could not be found.');
  if (view.node.type !== 'situation') throw new Error('Only situations can be played as an interview.');
  if (view.status === 'locked') throw new Error('This case is still locked. Practise the earlier stops first.');
  return view.node;
}

/** The partner's first line. */
export function openConversation(llm: LlmClient, node: SkillNode): Promise<ConverseReply> {
  return llm.converse({ node: briefOf(node), history: [], learnerTurnsLeft: CONVERSATION_TURNS });
}

/**
 * The partner's next line, given a history that ends with a learner turn. After the last learner
 * turn (`learnerTurnsLeft` 0) the reply closes the conversation.
 */
export function replyInConversation(llm: LlmClient, node: SkillNode, history: ChatTurn[]): Promise<ConverseReply> {
  const left = Math.max(0, CONVERSATION_TURNS - learnerTurnCount(history));
  return llm.converse({ node: briefOf(node), history, learnerTurnsLeft: left });
}

/** The worst severity wins: any wrong error makes the turn wrong, else any error makes it minor. */
function verdictOf(errors: DebriefError[]): Verdict {
  if (errors.some((e) => e.severity === 'wrong')) return 'wrong';
  return errors.length > 0 ? 'minor' : 'correct';
}

/**
 * Which learner turn (1-based) an error belongs to. An `original` that matches exactly one learner
 * turn wins over the model's `turn`; otherwise an in-range `turn` is trusted; otherwise the error is dropped.
 */
function turnOf(e: DebriefError, learner: ChatTurn[]): number | null {
  const original = e.original.trim();
  const matches = learner.flatMap((t, i) => (original && t.text.trim() === original ? [i + 1] : []));
  if (matches.length === 1) return matches[0];
  if (Number.isInteger(e.turn) && e.turn >= 1 && e.turn <= learner.length) return e.turn;
  return null;
}

/**
 * The corrected turn: the last error correction that rewrites most of the turn (at least
 * `DEBRIEF_WHOLE_TURN_RATIO` of its length), since a correction of one phrase is not a corrected turn.
 * With none, the learner's turn unchanged.
 */
function correctedTurn(turn: string, errors: DebriefError[]): string {
  const whole = errors.filter((e) => e.corrected.trim().length >= DEBRIEF_WHOLE_TURN_RATIO * turn.trim().length);
  return whole.length > 0 ? whole[whole.length - 1].corrected : turn;
}

/**
 * A turn's explanations, one per error, in the order of the turn's tags (an error sorts by its first
 * tag; one with no tag goes last). Blank ones are dropped. Stored joined by a newline.
 */
function explanationsOf(errors: DebriefError[]): string[] {
  const rank = (e: DebriefError) => {
    const ranks = e.errorTags.map((t) => ERROR_TAGS.indexOf(t)).filter((i) => i >= 0);
    return ranks.length > 0 ? Math.min(...ranks) : ERROR_TAGS.length;
  };
  return errors
    .map((e, i) => ({ text: e.explanation.trim(), rank: rank(e), i }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.text)
    .filter(Boolean);
}

/** Step one: the model's debrief of the learner's turns. Nothing is saved, so a failure can simply be retried. */
export async function requestDebrief(llm: LlmClient, node: SkillNode, history: ChatTurn[]): Promise<Debrief> {
  if (learnerTurnCount(history) === 0) throw new Error('There is nothing to debrief yet.');
  return llm.debrief({ node: briefOf(node), history });
}

/**
 * Step two: saves a debriefed conversation in one transaction: a finished 'conversation' session,
 * one attempt per learner turn, and the usual rewards (answer rewards, session-complete francs,
 * perks, cycle progress, rank-ups). Mastery, strength and case closing are lesson-only and untouched.
 * Returns the session id.
 */
export async function saveConversation(
  db: PolarDb,
  input: {
    node: SkillNode;
    history: ChatTurn[];
    debrief: Debrief;
    startedAt: number;
    now: number;
    catalog?: CatalogItem[];
  },
): Promise<string> {
  const { node, history, debrief, startedAt, now } = input;
  const catalog = input.catalog ?? itemCatalog.items;
  const learner = history.filter((t) => t.role === 'learner');
  if (learner.length === 0) throw new Error('There is nothing to debrief yet.');
  await getSettings(db);

  const byTurn = new Map<number, DebriefError[]>();
  for (const e of debrief.errors) {
    const turn = turnOf(e, learner);
    if (turn === null) continue;
    byTurn.set(turn, [...(byTurn.get(turn) ?? []), e]);
  }

  const sessionId = crypto.randomUUID();
  const attempts: Attempt[] = learner.map((t, i) => {
    const errors = byTurn.get(i + 1) ?? [];
    const tags = ERROR_TAGS.filter((tag) => errors.some((e) => e.errorTags.includes(tag)));
    return {
      id: crypto.randomUUID(),
      cardId: null,
      nodeId: node.id,
      sessionId,
      source: 'conversation',
      shape: 'situation',
      answer: t.text,
      verdict: verdictOf(errors),
      corrected: correctedTurn(t.text, errors),
      errorTags: tags,
      explanation: explanationsOf(errors).join('\n'),
      // Offset by the turn so the order of the turns is stable.
      createdAt: now + i,
    };
  });

  const session: Session = {
    id: sessionId,
    kind: 'conversation',
    startedAt,
    finishedAt: now,
    cardIds: [],
    nodeId: node.id,
    focusTag: null,
    score: 0,
    xpEarned: 0,
    francsEarned: 0,
    ...(debrief.summary.trim() ? { note: debrief.summary.trim() } : {}),
  };

  const rewards: NewReward[] = [];
  for (const a of attempts) {
    const amounts = answerReward(a.verdict as Verdict);
    const base = { sessionId, reason: ANSWER_REASON[a.verdict as Verdict], refId: a.id, createdAt: now };
    if (amounts.xp) rewards.push({ ...base, currency: 'xp', amount: amounts.xp });
    if (amounts.francs) rewards.push({ ...base, currency: 'francs', amount: amounts.francs });
  }
  if (REWARDS.sessionComplete.francs > 0) {
    rewards.push({
      sessionId,
      currency: 'francs',
      reason: 'session_complete',
      amount: REWARDS.sessionComplete.francs,
      refId: null,
      createdAt: now,
    });
  }

  await db.transaction(
    'rw',
    [db.nodes, db.cards, db.attempts, db.sessions, db.rewards, db.inventory, db.settings],
    async () => {
      await db.sessions.add(session);
      await db.attempts.bulkAdd(attempts);
      await addRewards(db, rewards);
      await settleSession(db, sessionId, now, catalog);
    },
  );
  return sessionId;
}

/**
 * Debriefs the conversation, then saves it (see `requestDebrief` and `saveConversation`).
 * If the debrief call fails nothing is written, so the caller can keep the transcript and retry.
 */
export async function finishConversation(
  db: PolarDb,
  llm: LlmClient,
  input: { node: SkillNode; history: ChatTurn[]; startedAt: number; now: number; catalog?: CatalogItem[] },
): Promise<string> {
  const debrief = await requestDebrief(llm, input.node, input.history);
  return saveConversation(db, { ...input, debrief });
}

export interface DebriefEntry {
  /** 1-based learner turn. */
  turn: number;
  original: string;
  corrected: string;
  explanation: string;
  severity: 'minor' | 'wrong';
}

export interface ConversationDebrief {
  session: Session;
  /** The model's two-sentence summary; '' if none was saved. */
  note: string;
  totalTurns: number;
  /** Turns with no error. */
  cleanTurns: number;
  /** Errors grouped by tag, most frequent first; ties keep the order of ERROR_TAGS. `null` is a turn with errors but no tag. */
  groups: Array<{ tag: ErrorTag | null; entries: DebriefEntry[] }>;
}

/** The saved conversation, ready to show. Everything is read from the session and its attempts. */
export async function getConversationDebrief(db: PolarDb, sessionId: string): Promise<ConversationDebrief> {
  const session = await db.sessions.get(sessionId);
  if (!session || session.kind !== 'conversation') throw new Error('Conversation not found.');
  const attempts = await db.attempts.where('sessionId').equals(sessionId).toArray();
  attempts.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  const groups = new Map<ErrorTag | null, DebriefEntry[]>();
  attempts.forEach((a, i) => {
    if (a.verdict !== 'minor' && a.verdict !== 'wrong') return;
    // One explanation per tag, in the tags' order, when the counts match; otherwise the text once.
    const parts = a.explanation.split('\n').map((p) => p.trim()).filter(Boolean);
    const perTag = a.errorTags.length > 0 && parts.length === a.errorTags.length;
    const tags: Array<ErrorTag | null> = a.errorTags.length > 0 ? a.errorTags : [null];
    tags.forEach((tag, ti) => {
      const entry: DebriefEntry = {
        turn: i + 1,
        original: a.answer,
        corrected: a.corrected,
        explanation: perTag ? parts[ti] : parts.join(' '),
        severity: a.verdict as 'minor' | 'wrong',
      };
      groups.set(tag, [...(groups.get(tag) ?? []), entry]);
    });
  });
  const order: Array<ErrorTag | null> = [...ERROR_TAGS, null];
  const sorted = order
    .filter((t) => groups.has(t))
    .sort((x, y) => groups.get(y)!.length - groups.get(x)!.length);

  return {
    session,
    note: session.note ?? '',
    totalTurns: attempts.length,
    cleanTurns: attempts.filter((a) => a.verdict === 'correct').length,
    groups: sorted.map((tag) => ({ tag, entries: groups.get(tag)! })),
  };
}
