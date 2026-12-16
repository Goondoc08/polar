import { describe, expect, it } from 'vitest';
import { countsForCycle, currentCycle, cycleIndexFor, cycleInfo, cycleRange, cycleStreak } from './cycle';
import type { Session } from './types';

const day = (n: number, hour = 12) => new Date(2026, 2, n, hour).getTime(); // March n
const settings = { cycleLength: 3, cycleAnchor: '2026-03-01', cycleTarget: 2 };

let seq = 0;
function sess(at: number | null, kind: Session['kind'] = 'lesson'): Session {
  return {
    id: `s${++seq}`, kind, startedAt: (at ?? 0) - 1000, finishedAt: at, cardIds: [], nodeId: null,
    focusTag: null, score: 0, xpEarned: 0, francsEarned: 0,
  };
}
/** `n` sessions in cycle k (cycles are 3 days from March 1), spread over its days. */
function inCycle(k: number, n: number): Session[] {
  return Array.from({ length: n }, (_, i) => sess(day(3 * k + 1 + (i % 3))));
}

describe('cycle index and range', () => {
  it('floors days since the anchor by the length', () => {
    expect(cycleIndexFor(day(1, 0), '2026-03-01', 6)).toBe(0);
    expect(cycleIndexFor(day(6, 23), '2026-03-01', 6)).toBe(0);
    expect(cycleIndexFor(day(7, 0), '2026-03-01', 6)).toBe(1);
    expect(cycleIndexFor(day(13, 9), '2026-03-01', 6)).toBe(2);
  });

  it('is negative before the anchor', () => {
    expect(cycleIndexFor(new Date(2026, 1, 28, 12).getTime(), '2026-03-01', 6)).toBe(-1);
    expect(cycleIndexFor(new Date(2026, 1, 23, 12).getTime(), '2026-03-01', 6)).toBe(-1);
    expect(cycleIndexFor(new Date(2026, 1, 22, 12).getTime(), '2026-03-01', 6)).toBe(-2);
  });

  it('gives local-midnight ranges with an exclusive end', () => {
    const r = cycleRange(1, '2026-03-01', 6);
    expect(r.startMs).toBe(new Date(2026, 2, 7).getTime());
    expect(r.endMs).toBe(new Date(2026, 2, 13).getTime());
    expect(cycleIndexFor(r.endMs - 1, '2026-03-01', 6)).toBe(1);
    expect(cycleIndexFor(r.endMs, '2026-03-01', 6)).toBe(2);
    expect(cycleRange(-1, '2026-03-01', 6).startMs).toBe(new Date(2026, 1, 23).getTime());
  });

  it('steps by calendar days across DST changes', () => {
    // Spans the US (Mar 8) and EU (Mar 29) spring-forward dates, whichever zone the tests run in.
    const us = cycleRange(0, '2026-03-05', 6);
    expect(us.startMs).toBe(new Date(2026, 2, 5).getTime());
    expect(us.endMs).toBe(new Date(2026, 2, 11).getTime());
    const eu = cycleRange(0, '2026-03-26', 6);
    expect(eu.endMs).toBe(new Date(2026, 3, 1).getTime());
    expect(cycleIndexFor(new Date(2026, 3, 1, 0, 30).getTime(), '2026-03-26', 6)).toBe(1);
    expect(cycleIndexFor(new Date(2026, 2, 31, 23, 30).getTime(), '2026-03-26', 6)).toBe(0);
  });
});

describe('countsForCycle', () => {
  it('counts finished lessons and conversations only', () => {
    expect(countsForCycle(sess(day(1)))).toBe(true);
    expect(countsForCycle(sess(day(1), 'conversation'))).toBe(true);
    expect(countsForCycle(sess(day(1), 'placement'))).toBe(false);
    expect(countsForCycle(sess(null))).toBe(false);
  });
});

describe('cycleInfo', () => {
  it('reports progress, days and perfect', () => {
    const sessions = [sess(day(4)), sess(day(5)), sess(day(6)), sess(day(6, 20)), sess(day(1), 'placement')];
    const info = currentCycle(sessions, settings, day(5, 18));
    expect(info.index).toBe(1);
    expect(info.startMs).toBe(new Date(2026, 2, 4).getTime());
    expect(info.dayInCycle).toBe(2);
    expect(info.daysLeft).toBe(1);
    expect(info.sessionsDone).toBe(4);
    expect(info.met).toBe(true);
    expect(info.perfect).toBe(true);
    expect(info.daysWithSession).toEqual([true, true, true]);
  });

  it('is not perfect with a gap, and ignores other cycles and unfinished sessions', () => {
    const sessions = [sess(day(4)), sess(day(6)), sess(day(3)), sess(null)];
    const info = cycleInfo(1, sessions, settings, day(4));
    expect(info.sessionsDone).toBe(2);
    expect(info.daysWithSession).toEqual([true, false, true]);
    expect(info.perfect).toBe(false);
    expect(info.dayInCycle).toBe(1);
    expect(info.daysLeft).toBe(2);
  });

  it('clamps the day for past and future cycles', () => {
    expect(cycleInfo(0, [], settings, day(20)).dayInCycle).toBe(3);
    expect(cycleInfo(5, [], settings, day(1)).dayInCycle).toBe(1);
  });
});

describe('cycleStreak', () => {
  it('is zero with no sessions', () => {
    expect(cycleStreak([], settings, day(5), null)).toEqual({ streak: 0, wardCharged: false, forgivenCycles: [] });
  });

  it('counts consecutive met cycles including the current one', () => {
    const sessions = [...inCycle(0, 2), ...inCycle(1, 3)];
    expect(cycleStreak(sessions, settings, day(5), null).streak).toBe(2);
  });

  it('resets after a missed past cycle', () => {
    const sessions = [...inCycle(0, 2), ...inCycle(1, 1), ...inCycle(2, 2)];
    expect(cycleStreak(sessions, settings, day(8), null).streak).toBe(1);
  });

  it('does not break on a current cycle that has not met the target yet', () => {
    expect(cycleStreak(inCycle(0, 2), settings, day(4), null).streak).toBe(1);
    expect(cycleStreak([...inCycle(0, 2), ...inCycle(1, 1)], settings, day(6), null).streak).toBe(1);
  });

  it('breaks across a whole empty cycle', () => {
    expect(cycleStreak([...inCycle(0, 2), ...inCycle(2, 2)], settings, day(8), null).streak).toBe(1);
  });

  it('forgives one missed cycle with a charged ward acquired before it ended', () => {
    const sessions = [...inCycle(0, 2), ...inCycle(1, 1), ...inCycle(2, 2)];
    const r = cycleStreak(sessions, settings, day(8), { acquiredAt: day(1) });
    expect(r).toEqual({ streak: 2, wardCharged: false, forgivenCycles: [1] });
  });

  it('does not use a ward acquired after the missed cycle ended', () => {
    const sessions = [...inCycle(0, 2), ...inCycle(1, 1), ...inCycle(2, 2)];
    const r = cycleStreak(sessions, settings, day(8), { acquiredAt: day(20) });
    expect(r.streak).toBe(1);
    expect(r.forgivenCycles).toEqual([]);
    expect(r.wardCharged).toBe(true);
  });

  it('recharges the ward after three met cycles', () => {
    // c0 met, c1 missed (forgiven), c2 c3 c4 met (recharged), c5 missed (forgiven again), now in c6.
    const sessions = [...inCycle(0, 2), ...inCycle(1, 1), ...inCycle(2, 2), ...inCycle(3, 2), ...inCycle(4, 2), ...inCycle(5, 1)];
    const r = cycleStreak(sessions, settings, day(19), { acquiredAt: day(1) });
    expect(r.forgivenCycles).toEqual([1, 5]);
    expect(r.streak).toBe(4);
    expect(r.wardCharged).toBe(false);
  });

  it('does not recharge early: a second miss after only two met cycles resets', () => {
    const sessions = [...inCycle(0, 2), ...inCycle(1, 1), ...inCycle(2, 2), ...inCycle(3, 2), ...inCycle(4, 1)];
    const r = cycleStreak(sessions, settings, day(16), { acquiredAt: day(1) });
    expect(r.forgivenCycles).toEqual([1]);
    expect(r.streak).toBe(0);
  });

  it('reports a fresh ward as charged', () => {
    expect(cycleStreak(inCycle(0, 2), settings, day(5), { acquiredAt: day(1) }).wardCharged).toBe(true);
  });
});
