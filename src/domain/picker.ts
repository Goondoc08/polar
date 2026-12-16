import { NEW_ITEM_SHARE } from './constants';
import type { NodeView } from './strength';
import { CEFR_ORDER, ERROR_TAGS } from './types';
import type { Attempt, Card, ErrorTag } from './types';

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
}): { reviewCardIds: string[]; nodeId: string | null; newCount: number } {
  const { views, cards, sessionLength, now } = input;
  const newTarget = input.allNew
    ? sessionLength
    : Math.max(1, Math.round(sessionLength * NEW_ITEM_SHARE));
  const due = cards
    .filter((c) => c.fsrs.reps > 0 && c.fsrs.due <= now)
    .sort((a, b) => a.fsrs.due - b.fsrs.due);
  const node = pickNode(views, input.preferredNodeId);
  if (!node) {
    return { reviewCardIds: due.slice(0, sessionLength).map((c) => c.id), nodeId: null, newCount: 0 };
  }
  const reviewCardIds = due.slice(0, Math.max(0, sessionLength - newTarget)).map((c) => c.id);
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
    if (a.createdAt < sinceMs) continue;
    for (const t of a.errorTags) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return ERROR_TAGS.map((tag) => ({ tag, count: counts.get(tag) ?? 0 }));
}
