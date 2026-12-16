import { makeCard, makeNode } from '../test/factories';
import { MASTERY_LINE } from './constants';
import { DAY_MS } from './dates';
import { newFsrsState, reviewCard } from './fsrs';
import { buildNodeViews, cardScore, evidenceStrength, masteredBands, nodeStrength } from './strength';
import type { Card } from './types';

const T0 = new Date(2026, 5, 1, 9).getTime();

/** A card reviewed Good `times` times, a few days apart, last at `last`. */
function reviewed(nodeId: string, times: number, last: number): Card {
  let s = newFsrsState(0);
  for (let i = times - 1; i >= 0; i--) s = reviewCard(s, 'correct', last - i * 3 * DAY_MS);
  return makeCard({ nodeId, fsrs: s, due: s.due });
}

describe('cardScore', () => {
  it('is 0 for an unreviewed card', () => {
    expect(cardScore(makeCard(), T0)).toBe(0);
  });
  it('a card just answered Good scores high but is capped by stability', () => {
    const s = reviewCard(newFsrsState(T0), 'correct', T0);
    const c = makeCard({ fsrs: s });
    const score = cardScore(c, T0);
    expect(score).toBeGreaterThan(0.3);
    // One review is not a well-known card: stability is under a week.
    expect(score).toBeLessThan(0.6);
  });
  it('a card reviewed repeatedly counts at full weight', () => {
    const c = reviewed('n1', 3, T0);
    expect(cardScore(c, T0)).toBeGreaterThan(0.95);
  });
  it('a Good card is due later than now', () => {
    const s = reviewCard(newFsrsState(T0), 'correct', T0);
    expect(s.due).toBeGreaterThan(T0);
  });
});

describe('nodeStrength', () => {
  it('is 0 with nothing', () => {
    expect(nodeStrength(makeNode(), [], T0)).toBe(0);
  });
  it('manual mastery with no cards starts at 100 and fades', () => {
    const n = makeNode({ manualStatus: 'mastered', manualAt: T0 });
    expect(nodeStrength(n, [], T0)).toBe(100);
    const later = nodeStrength(n, [], T0 + 4 * DAY_MS);
    expect(later).toBeLessThan(100);
    expect(later).toBeLessThan(MASTERY_LINE + 15);
    expect(nodeStrength(n, [], T0 + 60 * DAY_MS)).toBeLessThan(MASTERY_LINE);
  });
  it('one wrong answer on a manually mastered node pulls it below the line', () => {
    const n = makeNode({ manualStatus: 'mastered', manualAt: T0 });
    const wrong = makeCard({ nodeId: n.id, fsrs: reviewCard(newFsrsState(T0), 'wrong', T0) });
    expect(nodeStrength(n, [wrong], T0)).toBeLessThan(MASTERY_LINE);
  });
  it('four well-learned cards reach mastery, then overdue they fall', () => {
    const n = makeNode();
    const cards = [1, 2, 3, 4].map(() => reviewed(n.id, 4, T0));
    const fresh = nodeStrength(n, cards, T0);
    expect(fresh).toBeGreaterThanOrEqual(MASTERY_LINE);
    expect(nodeStrength(n, cards, T0 + 200 * DAY_MS)).toBeLessThan(fresh);
  });
  it('returns an integer', () => {
    const n = makeNode();
    const v = nodeStrength(n, [reviewed(n.id, 1, T0)], T0 + DAY_MS);
    expect(Number.isInteger(v)).toBe(true);
  });
});

describe('buildNodeViews', () => {
  it('locks nodes behind unmet prereqs and unlocks when prereq is mastered', () => {
    const a = makeNode({ order: 1 });
    const b = makeNode({ order: 2, prereqIds: [a.id] });
    const views = buildNodeViews([b, a], [], new Set(), T0);
    expect(views.map((v) => v.node.id)).toEqual([a.id, b.id]);
    expect(views[0].status).toBe('available');
    expect(views[1].status).toBe('locked');

    const mastered = { ...a, manualStatus: 'mastered' as const, manualAt: T0 };
    const v2 = buildNodeViews([mastered, b], [], new Set(), T0);
    expect(v2[0].status).toBe('mastered');
    expect(v2[1].status).toBe('available');
  });
  it('handles prereqs pointing at later nodes and ignores unknown prereqs', () => {
    const a = makeNode({ order: 1, prereqIds: ['ghost'] });
    const b = makeNode({ order: 2 });
    const a2 = { ...a, prereqIds: ['ghost', b.id] };
    const views = buildNodeViews([a2, b], [], new Set(), T0);
    expect(views[0].status).toBe('locked');
    expect(buildNodeViews([a], [], new Set(), T0)[0].status).toBe('available');
  });
  it('a once-mastered prereq stays met after it fades', () => {
    const a = makeNode({ order: 1 });
    const b = makeNode({ order: 2, prereqIds: [a.id] });
    const cards = [1, 2, 3, 4].map(() => reviewed(a.id, 4, T0));
    const late = T0 + 300 * DAY_MS;
    const faded = buildNodeViews([a, b], cards, new Set(), late);
    expect(faded[0].status).toBe('practicing');
    expect(faded[1].status).toBe('locked');
    const kept = buildNodeViews([a, b], cards, new Set([a.id]), late);
    expect(kept[1].status).toBe('available');
  });
  it('a hand-marked or placement-mastered prereq stays met after its strength fades', () => {
    const a = makeNode({ order: 1, manualStatus: 'mastered', manualAt: T0 });
    const b = makeNode({ order: 2, prereqIds: [a.id] });
    const late = T0 + 90 * DAY_MS;
    const views = buildNodeViews([a, b], [], new Set(), late);
    expect(views[0].status).toBe('practicing');
    expect(views[1].status).toBe('available');
  });
  it('evidenceMastered ignores manual credit', () => {
    const manual = makeNode({ order: 1, manualStatus: 'mastered', manualAt: T0 });
    const real = makeNode({ order: 2 });
    const cards = [1, 2, 3, 4].map(() => reviewed(real.id, 4, T0));
    const [m, r] = buildNodeViews([manual, real], cards, new Set(), T0);
    expect(m.status).toBe('mastered');
    expect(m.evidenceMastered).toBe(false);
    expect(r.evidenceMastered).toBe(true);
    expect(evidenceStrength(manual, [], T0)).toBe(0);
  });
  it('a mastered node drops to practicing once its cards are overdue', () => {
    const n = makeNode();
    const cards = [1, 2, 3, 4].map(() => reviewed(n.id, 4, T0));
    expect(buildNodeViews([n], cards, new Set(), T0)[0].status).toBe('mastered');
    const late = buildNodeViews([n], cards, new Set(), T0 + 300 * DAY_MS)[0];
    expect(late.status).toBe('practicing');
    expect(late.reviewedCards).toBe(4);
  });
});

describe('masteredBands', () => {
  it('counts only bands where every node is mastered', () => {
    const mk = (cefr: 'A1' | 'A2' | 'B1', m: boolean) =>
      makeNode({ cefr, manualStatus: m ? 'mastered' : null, manualAt: m ? T0 : null });
    const views = buildNodeViews(
      [mk('A1', true), mk('A1', true), mk('A2', true), mk('A2', false)],
      [],
      new Set(),
      T0,
    );
    expect(masteredBands(views)).toEqual(['A1']);
  });
  it('an empty band does not count', () => {
    expect(masteredBands([])).toEqual([]);
  });
});
