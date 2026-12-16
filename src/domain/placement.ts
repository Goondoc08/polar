import { PLACEMENT } from './constants';
import { CEFR_ORDER } from './types';
import type { Cefr, SkillNode, Verdict } from './types';

export function placementShouldStop(items: Array<{ cefr: Cefr }>, verdicts: Verdict[]): boolean {
  const n = PLACEMENT.missesToStop;
  if (verdicts.length < n) return false;
  const lastV = verdicts.slice(-n);
  if (!lastV.every((v) => v === 'wrong')) return false;
  const bands = items.slice(verdicts.length - n, verdicts.length).map((i) => i.cefr);
  return bands.length === n && bands.every((b) => b === bands[0]);
}

export function placementOutcome(
  nodes: SkillNode[],
  items: Array<{ nodeId: string; cefr: Cefr }>,
  verdicts: Verdict[],
): { stoppedBand: Cefr | null; masteredNodeIds: string[] } {
  const answered = items.slice(0, verdicts.length);
  const stopped = placementShouldStop(items, verdicts);
  const lastBand = answered.length ? answered[answered.length - 1].cefr : null;
  const finishedAll = verdicts.length >= items.length;

  const stoppedBand: Cefr | null = stopped ? lastBand : null;
  // Effective cutoff band: below it everything is mastered.
  const cutoff: Cefr | null = stopped ? lastBand : finishedAll ? null : lastBand;

  const ids = new Set<string>();
  if (cutoff === null && !finishedAll) return { stoppedBand, masteredNodeIds: [] }; // nothing answered
  const cutIdx = cutoff === null ? CEFR_ORDER.length : CEFR_ORDER.indexOf(cutoff);
  for (const n of nodes) if (CEFR_ORDER.indexOf(n.cefr) < cutIdx) ids.add(n.id);
  if (cutoff !== null) {
    answered.forEach((it, i) => {
      if (it.cefr === cutoff && verdicts[i] === 'correct') ids.add(it.nodeId);
    });
  }
  return { stoppedBand, masteredNodeIds: nodes.filter((n) => ids.has(n.id)).map((n) => n.id) };
}
