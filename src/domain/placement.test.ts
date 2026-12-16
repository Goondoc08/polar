import { makeNode } from '../test/factories';
import { placementOutcome, placementShouldStop } from './placement';
import type { Cefr, Verdict } from './types';

const nodes = [
  makeNode({ id: 'a1x', cefr: 'A1' }),
  makeNode({ id: 'a1y', cefr: 'A1' }),
  makeNode({ id: 'a2x', cefr: 'A2' }),
  makeNode({ id: 'a2y', cefr: 'A2' }),
  makeNode({ id: 'b1x', cefr: 'B1' }),
];
const items: Array<{ nodeId: string; cefr: Cefr }> = [
  { nodeId: 'a1x', cefr: 'A1' },
  { nodeId: 'a1y', cefr: 'A1' },
  { nodeId: 'a2x', cefr: 'A2' },
  { nodeId: 'a2y', cefr: 'A2' },
  { nodeId: 'a2x', cefr: 'A2' },
  { nodeId: 'b1x', cefr: 'B1' },
];
const C: Verdict = 'correct';
const W: Verdict = 'wrong';
const M: Verdict = 'minor';

describe('placementShouldStop', () => {
  it('needs three wrongs in a row in one band', () => {
    expect(placementShouldStop(items, [C, W, W])).toBe(false);
    expect(placementShouldStop(items, [C, C, W, W, W])).toBe(true);
    expect(placementShouldStop(items, [W, W, M])).toBe(false);
  });
  it('misses straddling two bands do not stop', () => {
    expect(placementShouldStop(items, [C, W, W, W])).toBe(false); // items 1..3 = A1,A2,A2
    expect(placementShouldStop(items, [W, W, W])).toBe(false); // A1,A1,A2
  });
  it('is false with fewer than three answers', () => {
    expect(placementShouldStop(items, [W, W])).toBe(false);
  });
});

describe('placementOutcome', () => {
  it('stopped in A2: A1 mastered, plus correct A2 items', () => {
    const v: Verdict[] = [C, C, C, W, W]; // A2: a2x ok, a2y wrong, a2x wrong -> only 2 misses
    expect(placementShouldStop(items, v)).toBe(false);
    const v2: Verdict[] = [C, C, W, W, W];
    const r = placementOutcome(nodes, items, v2);
    expect(r.stoppedBand).toBe('A2');
    expect(r.masteredNodeIds).toEqual(['a1x', 'a1y']);
  });
  it('credits correct items inside the stopped band', () => {
    const r = placementOutcome(nodes, items, [C, C, C, W, W, W].slice(0, 5).concat([]));
    // 5 answers: C C C W W -> not stopped, ended early; band of last = A2
    expect(r.stoppedBand).toBeNull();
    expect(r.masteredNodeIds).toEqual(['a1x', 'a1y', 'a2x']);
  });
  it('stopped in A1 masters nothing below it', () => {
    const it2 = [
      { nodeId: 'a1x', cefr: 'A1' as Cefr },
      { nodeId: 'a1y', cefr: 'A1' as Cefr },
      { nodeId: 'a1x', cefr: 'A1' as Cefr },
    ];
    const r = placementOutcome(nodes, it2, [W, W, W]);
    expect(r).toEqual({ stoppedBand: 'A1', masteredNodeIds: [] });
  });
  it('all answered with no stop: every band mastered', () => {
    const r = placementOutcome(nodes, items, [C, M, C, W, C, C]);
    expect(r.stoppedBand).toBeNull();
    expect(r.masteredNodeIds).toEqual(['a1x', 'a1y', 'a2x', 'a2y', 'b1x']);
  });
  it('stopped in B1 masters A1 and A2', () => {
    const it3 = [...items.slice(0, 5), ...[1, 2, 3].map(() => ({ nodeId: 'b1x', cefr: 'B1' as Cefr }))];
    const r = placementOutcome(nodes, it3, [C, C, C, C, C, W, W, W]);
    expect(r.stoppedBand).toBe('B1');
    expect(r.masteredNodeIds).toEqual(['a1x', 'a1y', 'a2x', 'a2y']);
  });
  it('nothing answered masters nothing', () => {
    expect(placementOutcome(nodes, items, [])).toEqual({ stoppedBand: null, masteredNodeIds: [] });
  });
});
