import {
  FULL_STABILITY_DAYS,
  MASTERY_CARD_TARGET,
  MASTERY_LINE,
  PLACEMENT_STABILITY_DAYS,
} from './constants';
import { DAY_MS } from './dates';
import { retrievability, retrievabilityFor } from './fsrs';
import { CEFR_ORDER } from './types';
import type { Card, Cefr, NodeStatus, SkillNode } from './types';

export function cardScore(card: Card, now: number): number {
  if (card.fsrs.reps === 0) return 0;
  return retrievability(card.fsrs, now) * Math.min(1, card.fsrs.stability / FULL_STABILITY_DAYS);
}

function strengthOf(node: SkillNode, nodeCards: Card[], now: number, withManual: boolean): number {
  const reviewed = nodeCards.filter((c) => c.fsrs.reps > 0);
  const cov = Math.min(1, reviewed.length / MASTERY_CARD_TARGET);
  const cardMean = reviewed.length
    ? reviewed.reduce((sum, c) => sum + cardScore(c, now), 0) / reviewed.length
    : 0;
  const manual =
    withManual && node.manualStatus === 'mastered' && node.manualAt != null
      ? retrievabilityFor(PLACEMENT_STABILITY_DAYS, (now - node.manualAt) / DAY_MS)
      : 0;
  return Math.round(100 * (cov * cardMean + (1 - cov) * manual));
}

/** 0..100 integer. */
export function nodeStrength(node: SkillNode, nodeCards: Card[], now: number): number {
  return strengthOf(node, nodeCards, now, true);
}

/** Strength from reviewed cards alone, ignoring placement and hand-marked credit. */
export function evidenceStrength(node: SkillNode, nodeCards: Card[], now: number): number {
  return strengthOf(node, nodeCards, now, false);
}

export interface NodeView {
  node: SkillNode;
  strength: number;
  /** True when card evidence alone clears the mastery line. */
  evidenceMastered: boolean;
  status: NodeStatus;
  reviewedCards: number;
}

export function buildNodeViews(
  nodes: SkillNode[],
  cards: Card[],
  everMasteredIds: Set<string>,
  now: number,
): NodeView[] {
  const sorted = [...nodes].sort((a, b) => a.order - b.order);
  const byNode = new Map<string, Card[]>();
  for (const c of cards) {
    const list = byNode.get(c.nodeId);
    if (list) list.push(c);
    else byNode.set(c.nodeId, [c]);
  }
  const strengths = new Map<string, number>();
  const evidence = new Map<string, number>();
  const nodeById = new Map(sorted.map((n) => [n.id, n]));
  const reviewedCounts = new Map<string, number>();
  for (const n of sorted) {
    const nc = byNode.get(n.id) ?? [];
    strengths.set(n.id, nodeStrength(n, nc, now));
    evidence.set(n.id, evidenceStrength(n, nc, now));
    reviewedCounts.set(n.id, nc.filter((c) => c.fsrs.reps > 0).length);
  }
  const currentlyMastered = (id: string) => (strengths.get(id) ?? 0) >= MASTERY_LINE;
  return sorted.map((node) => {
    const strength = strengths.get(node.id)!;
    const reviewedCards = reviewedCounts.get(node.id)!;
    let status: NodeStatus;
    if (strength >= MASTERY_LINE) status = 'mastered';
    else if (reviewedCards > 0 || node.manualStatus === 'mastered') status = 'practicing';
    else if (
      node.prereqIds.some(
        (p) =>
          strengths.has(p) &&
          !currentlyMastered(p) &&
          !everMasteredIds.has(p) &&
          nodeById.get(p)?.manualStatus !== 'mastered',
      )
    )
      status = 'locked';
    else status = 'available';
    const evidenceMastered = (evidence.get(node.id) ?? 0) >= MASTERY_LINE;
    return { node, strength, evidenceMastered, status, reviewedCards };
  });
}

export function masteredBands(views: NodeView[]): Cefr[] {
  return CEFR_ORDER.filter((band) => {
    const inBand = views.filter((v) => v.node.cefr === band);
    return inBand.length > 0 && inBand.every((v) => v.status === 'mastered');
  });
}
