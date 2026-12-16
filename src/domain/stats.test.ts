import { describe, expect, it } from 'vitest';
import { accuracyTrend, overallAccuracy, topTag, trendSummary } from './stats';
import { DAY_MS, localDateString } from './dates';
import { ERROR_TAGS } from './types';
import { makeAttempt } from '../test/factories';

const NOW = new Date(2026, 11, 15, 14, 0, 0).getTime(); // 15 Dec 2026, local

describe('accuracyTrend', () => {
  it('returns one entry per local day, oldest first, ending today', () => {
    const t = accuracyTrend([], NOW);
    expect(t).toHaveLength(30);
    expect(t[29].date).toBe('2026-12-15');
    expect(t[0].date).toBe('2026-11-16');
    expect(new Set(t.map((d) => d.date)).size).toBe(30);
  });

  it('buckets by local day and gives null share on empty days', () => {
    const early = new Date(2026, 11, 14, 0, 5).getTime();
    const late = new Date(2026, 11, 14, 23, 55).getTime();
    const today = new Date(2026, 11, 15, 9, 0).getTime();
    const t = accuracyTrend(
      [
        makeAttempt({ createdAt: early, verdict: 'correct' }),
        makeAttempt({ createdAt: late, verdict: 'wrong' }),
        makeAttempt({ createdAt: today, verdict: 'minor' }),
      ],
      NOW,
    );
    const d14 = t.find((d) => d.date === '2026-12-14')!;
    expect(d14).toMatchObject({ total: 2, correct: 1, share: 0.5 });
    const d15 = t.find((d) => d.date === '2026-12-15')!;
    expect(d15).toMatchObject({ total: 1, correct: 0, share: 0 });
    expect(t.find((d) => d.date === '2026-12-13')).toMatchObject({ total: 0, share: null });
  });

  it('leaves out pending answers and answers outside the window', () => {
    const t = accuracyTrend(
      [
        makeAttempt({ createdAt: NOW - 1000, verdict: 'pending' }),
        makeAttempt({ createdAt: NOW - 40 * DAY_MS, verdict: 'correct' }),
      ],
      NOW,
    );
    expect(t.every((d) => d.total === 0 && d.share === null)).toBe(true);
    expect(localDateString(NOW)).toBe(t[29].date);
  });

  it('honours a custom window', () => {
    expect(accuracyTrend([], NOW, 7)).toHaveLength(7);
  });
});

describe('overallAccuracy', () => {
  it('counts graded answers since the cut-off', () => {
    const a = overallAccuracy(
      [
        makeAttempt({ createdAt: 100, verdict: 'correct' }),
        makeAttempt({ createdAt: 100, verdict: 'minor' }),
        makeAttempt({ createdAt: 100, verdict: 'wrong' }),
        makeAttempt({ createdAt: 100, verdict: 'pending' }),
        makeAttempt({ createdAt: 10, verdict: 'correct' }),
      ],
      50,
    );
    expect(a).toEqual({ total: 3, correct: 1, minor: 1, wrong: 1, share: 1 / 3 });
  });

  it('has a null share with nothing graded', () => {
    expect(overallAccuracy([], 0).share).toBeNull();
  });
});

describe('topTag', () => {
  const zero = ERROR_TAGS.map((tag) => ({ tag, count: 0 }));
  it('is null when every count is zero', () => {
    expect(topTag(zero)).toBeNull();
  });
  it('picks the highest count', () => {
    const counts = zero.map((c) => (c.tag === 'pronouns' ? { ...c, count: 4 } : c.tag === 'negation' ? { ...c, count: 2 } : c));
    expect(topTag(counts)).toBe('pronouns');
  });
  it('breaks ties by ERROR_TAGS order, whatever the input order', () => {
    const counts = [
      { tag: 'negation' as const, count: 3 },
      { tag: 'verb conjugation' as const, count: 3 },
      { tag: 'vocabulary' as const, count: 3 },
    ];
    expect(topTag(counts)).toBe('verb conjugation');
  });
});

describe('trendSummary', () => {
  const day = (i: number, total: number, correct: number) => ({
    date: `d${i}`,
    total,
    correct,
    share: total ? correct / total : null,
  });
  const build = (prev: [number, number], last: [number, number]) =>
    Array.from({ length: 14 }, (_, i) => {
      if (i === 0) return day(i, prev[0], prev[1]);
      if (i === 7) return day(i, last[0], last[1]);
      return day(i, 0, 0);
    });
  it('compares the last week with the one before', () => {
    expect(trendSummary(build([100, 64], [100, 78]))).toBe('Last 7 days: 78% correct, up from 64% the week before.');
    expect(trendSummary(build([100, 80], [100, 70]))).toBe('Last 7 days: 70% correct, down from 80% the week before.');
  });
  it('handles missing sides', () => {
    expect(trendSummary(build([0, 0], [10, 5]))).toBe('Last 7 days: 50% correct. No answers the week before.');
    expect(trendSummary(build([10, 5], [0, 0]))).toContain('No answers in the last 7 days');
    expect(trendSummary(build([0, 0], [0, 0]))).toBe('No graded answers in the last 14 days.');
  });
});
