import type { Reward, SkillNode } from './types';

/** Situation nodes whose case has closed, oldest first. */
export function closedCases(
  nodes: SkillNode[],
  rewards: Reward[],
): Array<{ node: SkillNode; closedAt: number }> {
  const byId = new Map(nodes.filter((n) => n.type === 'situation').map((n) => [n.id, n]));
  const at = new Map<string, number>();
  for (const r of rewards) {
    if (r.reason !== 'case_closed' || r.refId == null || !byId.has(r.refId)) continue;
    const prev = at.get(r.refId);
    if (prev === undefined || r.createdAt < prev) at.set(r.refId, r.createdAt);
  }
  return [...at.entries()]
    .map(([id, closedAt]) => ({ node: byId.get(id)!, closedAt }))
    .sort((a, b) => a.closedAt - b.closedAt || a.node.order - b.node.order);
}

/** Situation nodes not yet closed, in map order. */
export function openCases(nodes: SkillNode[], rewards: Reward[]): SkillNode[] {
  const closed = new Set(closedCases(nodes, rewards).map((c) => c.node.id));
  return nodes.filter((n) => n.type === 'situation' && !closed.has(n.id)).sort((a, b) => a.order - b.order);
}
