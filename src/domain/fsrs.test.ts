import { DAY_MS } from './dates';
import { newFsrsState, retrievability, retrievabilityFor, reviewCard } from './fsrs';

const T0 = new Date(2026, 5, 1, 9).getTime();

describe('fsrs', () => {
  it('new state is unreviewed with retrievability 0', () => {
    const s = newFsrsState(T0);
    expect(s.reps).toBe(0);
    expect(s.last_review).toBeNull();
    expect(retrievability(s, T0 + DAY_MS)).toBe(0);
  });
  it('a Good review records the review and schedules later', () => {
    const s = reviewCard(newFsrsState(T0), 'correct', T0);
    expect(s.reps).toBe(1);
    expect(s.last_review).toBe(T0);
    expect(s.due).toBeGreaterThan(T0);
    expect(s.stability).toBeGreaterThan(0);
    expect(retrievability(s, T0)).toBeCloseTo(1, 5);
  });
  it('wrong comes back sooner than correct', () => {
    const good = reviewCard(newFsrsState(T0), 'correct', T0);
    const bad = reviewCard(newFsrsState(T0), 'wrong', T0);
    expect(bad.due).toBeLessThanOrEqual(good.due);
    expect(bad.stability).toBeLessThan(good.stability);
  });
  it('minor sits between wrong and correct on stability', () => {
    const g = reviewCard(newFsrsState(T0), 'correct', T0).stability;
    const h = reviewCard(newFsrsState(T0), 'minor', T0).stability;
    const a = reviewCard(newFsrsState(T0), 'wrong', T0).stability;
    expect(a).toBeLessThan(h);
    expect(h).toBeLessThan(g);
  });
  it('retrievability decays with time', () => {
    const s = reviewCard(newFsrsState(T0), 'correct', T0);
    expect(retrievability(s, T0 + 10 * DAY_MS)).toBeLessThan(retrievability(s, T0 + DAY_MS));
  });
  it('state survives JSON round trip', () => {
    const s = reviewCard(newFsrsState(T0), 'correct', T0);
    const again = reviewCard(JSON.parse(JSON.stringify(s)), 'correct', T0 + 2 * DAY_MS);
    expect(again.reps).toBe(2);
  });
  it('forgetting curve: 1 at 0, ~0.9 at elapsed === stability', () => {
    expect(retrievabilityFor(4, 0)).toBe(1);
    expect(retrievabilityFor(4, 4)).toBeCloseTo(0.9, 3);
    expect(retrievabilityFor(4, 40)).toBeLessThan(retrievabilityFor(4, 8));
  });
});
