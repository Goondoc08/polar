// Pure helpers for the Stats screen. `now` is always passed in.

import { STATS_WINDOW_DAYS } from './constants';
import { localDateString } from './dates';
import { ERROR_TAGS } from './types';
import type { Attempt, ErrorTag } from './types';

export interface TrendDay {
  /** Local day, "YYYY-MM-DD". */
  date: string;
  total: number;
  correct: number;
  /** correct / total, or null on a day with no graded answers. */
  share: number | null;
}

/** One entry per local day for the last `days` days, oldest first, today last. Pending answers are left out. */
export function accuracyTrend(attempts: Attempt[], now: number, days = STATS_WINDOW_DAYS): TrendDay[] {
  const today = new Date(now);
  const out: TrendDay[] = [];
  const index = new Map<string, TrendDay>();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const entry: TrendDay = { date: localDateString(d.getTime()), total: 0, correct: 0, share: null };
    out.push(entry);
    index.set(entry.date, entry);
  }
  for (const a of attempts) {
    if (a.verdict === 'pending') continue;
    const entry = index.get(localDateString(a.createdAt));
    if (!entry) continue;
    entry.total += 1;
    if (a.verdict === 'correct') entry.correct += 1;
  }
  for (const e of out) e.share = e.total > 0 ? e.correct / e.total : null;
  return out;
}

export interface Accuracy {
  total: number;
  correct: number;
  minor: number;
  wrong: number;
  share: number | null;
}

/** Graded answers at or after `sinceMs`. Pending answers are left out. */
export function overallAccuracy(attempts: Attempt[], sinceMs: number): Accuracy {
  let correct = 0;
  let minor = 0;
  let wrong = 0;
  for (const a of attempts) {
    if (a.verdict === 'pending' || a.createdAt < sinceMs) continue;
    if (a.verdict === 'correct') correct++;
    else if (a.verdict === 'minor') minor++;
    else wrong++;
  }
  const total = correct + minor + wrong;
  return { total, correct, minor, wrong, share: total > 0 ? correct / total : null };
}

/** The tag with the highest count above zero; a tie goes to the earlier tag in ERROR_TAGS. */
export function topTag(counts: Array<{ tag: ErrorTag; count: number }>): ErrorTag | null {
  let best: { tag: ErrorTag; count: number } | null = null;
  for (const c of counts) {
    if (c.count <= 0) continue;
    if (
      !best ||
      c.count > best.count ||
      (c.count === best.count && ERROR_TAGS.indexOf(c.tag) < ERROR_TAGS.indexOf(best.tag))
    ) {
      best = c;
    }
  }
  return best ? best.tag : null;
}

function pooled(days: TrendDay[]): number | null {
  let total = 0;
  let correct = 0;
  for (const d of days) {
    total += d.total;
    correct += d.correct;
  }
  return total > 0 ? correct / total : null;
}

const pct = (share: number) => `${Math.round(share * 100)}%`;

/** Plain-text reading of the chart: the last 7 days against the 7 before them. */
export function trendSummary(trend: TrendDay[]): string {
  const last = pooled(trend.slice(-7));
  const prev = pooled(trend.slice(-14, -7));
  if (last === null && prev === null) return 'No graded answers in the last 14 days.';
  if (last === null) return `No answers in the last 7 days. The week before: ${pct(prev as number)} correct.`;
  if (prev === null) return `Last 7 days: ${pct(last)} correct. No answers the week before.`;
  const a = Math.round(last * 100);
  const b = Math.round(prev * 100);
  if (a > b) return `Last 7 days: ${a}% correct, up from ${b}% the week before.`;
  if (a < b) return `Last 7 days: ${a}% correct, down from ${b}% the week before.`;
  return `Last 7 days: ${a}% correct, the same as the week before.`;
}
