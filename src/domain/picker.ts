import { NEW_ITEM_SHARE } from './constants';
import type { NodeView } from './strength';
import { CEFR_ORDER, ERROR_TAGS } from './types';
import type { Attempt, Card, ErrorTag, ExerciseShape } from './types';

/** The three kinds every normal session covers: production (translate, situation), dictation, reading. */
export type ExerciseKind = 'production' | 'listening' | 'reading';

export const kindOfShape = (shape: ExerciseShape): ExerciseKind =>
  shape === 'dictation' ? 'listening' : shape === 'reading' ? 'reading' : 'production';

/** Kinds a session must contain, in the order new cards supply them. Without a French voice there is no dictation. */
export function requiredKinds(speechAvailable: boolean): ExerciseKind[] {
  return speechAvailable ? ['production', 'listening', 'reading'] : ['production', 'reading'];
}

/**
 * Picks the review cards. `due` is oldest first. Normally the oldest `reviewSlots` are taken; but when
 * the new cards could not make up the kinds those leave missing (`newSlots` is too small), the
 * reviews cover kinds instead: the oldest due card of each kind first, then the oldest overall.
 */
export function chooseReviews(
  due: Card[],
  reviewSlots: number,
  newSlots: number,
  speechAvailable: boolean,
): Card[] {
  const slots = Math.max(0, reviewSlots);
  const required = requiredKinds(speechAvailable);
  const oldest = due.slice(0, slots);
  const kinds = (cards: Card[]) => new Set(cards.map((c) => kindOfShape(c.shape)));
  const missingOf = (cards: Card[]) => required.filter((k) => !kinds(cards).has(k));
  if (missingOf(oldest).length <= newSlots) return oldest;

  // New cards supply kinds from the front of the list, so reviews cover from the back (unless there are no new cards).
  const order = newSlots > 0 ? [...required].reverse() : required;
  const chosen: Card[] = [];
  let coveredByReviews = 0;
  for (const kind of order) {
    if (required.length - coveredByReviews <= newSlots || chosen.length >= slots) break;
    const card = due.find((c) => kindOfShape(c.shape) === kind);
    if (!card) continue;
    chosen.push(card);
    coveredByReviews++;
  }
  for (const c of due) {
    if (chosen.length >= slots) break;
    if (!chosen.includes(c)) chosen.push(c);
  }
  return chosen.sort((a, b) => a.fsrs.due - b.fsrs.due);
}

function pickNode(views: NodeView[], preferredNodeId?: string | null): NodeView | null {
  if (preferredNodeId) {
    const p = views.find((v) => v.node.id === preferredNodeId);
    if (p && p.status !== 'locked') return p;
  }
  const lowest = (list: NodeView[]) =>
    list.reduce<NodeView | null>((best, v) => (!best || v.strength < best.strength ? v : best), null);
  const practicing = lowest(views.filter((v) => v.status === 'practicing'));
  if (practicing) return practicing;
  const available = views
    .filter((v) => v.status === 'available')
    .sort(
      (a, b) =>
        CEFR_ORDER.indexOf(a.node.cefr) - CEFR_ORDER.indexOf(b.node.cefr) ||
        a.node.order - b.node.order,
    );
  if (available.length) return available[0];
  return lowest(views.filter((v) => v.status === 'mastered'));
}

export function pickSession(input: {
  views: NodeView[];
  cards: Card[];
  sessionLength: number;
  now: number;
  preferredNodeId?: string | null;
  allNew?: boolean;
  /** False when there is no French voice: dictation is then not a required kind. Default true. */
  speechAvailable?: boolean;
}): { reviewCardIds: string[]; nodeId: string | null; newCount: number } {
  const { views, cards, sessionLength, now } = input;
  const speechAvailable = input.speechAvailable ?? true;
  const newTarget = input.allNew
    ? sessionLength
    : Math.max(1, Math.round(sessionLength * NEW_ITEM_SHARE));
  const due = cards
    .filter((c) => c.fsrs.reps > 0 && c.fsrs.due <= now)
    .sort((a, b) => a.fsrs.due - b.fsrs.due);
  const node = pickNode(views, input.preferredNodeId);
  if (!node) {
    return {
      reviewCardIds: chooseReviews(due, sessionLength, 0, speechAvailable).map((c) => c.id),
      nodeId: null,
      newCount: 0,
    };
  }
  const reviewSlots = Math.max(0, sessionLength - newTarget);
  const newSlots = sessionLength - Math.min(reviewSlots, due.length);
  const reviewCardIds = chooseReviews(due, reviewSlots, newSlots, speechAvailable).map((c) => c.id);
  return {
    reviewCardIds,
    nodeId: node.node.id,
    newCount: sessionLength - reviewCardIds.length,
  };
}

export function topErrorTags(attempts: Attempt[], limit: number, window: number): ErrorTag[] {
  const recent = [...attempts].sort((a, b) => b.createdAt - a.createdAt).slice(0, window);
  const counts = new Map<ErrorTag, number>();
  for (const a of recent) {
    if (a.verdict !== 'minor' && a.verdict !== 'wrong') continue;
    if (a.shape === 'reading') continue; // comprehension slips are not grammar errors
    for (const t of a.errorTags) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return ERROR_TAGS.filter((t) => (counts.get(t) ?? 0) > 0)
    .sort((a, b) => counts.get(b)! - counts.get(a)!) // stable: ties keep ERROR_TAGS order
    .slice(0, limit);
}

export function errorTagCounts(
  attempts: Attempt[],
  sinceMs: number,
): Array<{ tag: ErrorTag; count: number }> {
  const counts = new Map<ErrorTag, number>();
  for (const a of attempts) {
    if (a.createdAt < sinceMs || a.shape === 'reading') continue;
    for (const t of a.errorTags) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return ERROR_TAGS.map((tag) => ({ tag, count: counts.get(tag) ?? 0 }));
}
