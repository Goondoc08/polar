import { STREAK_WARD_RECHARGE } from './constants';
import { daysBetween, parseLocalDate } from './dates';
import type { Session, Settings } from './types';

export type CycleSettings = Pick<Settings, 'cycleLength' | 'cycleAnchor' | 'cycleTarget'>;

/** Cycle index containing `ms`: floor(days since the anchor / length). Negative before the anchor. */
export function cycleIndexFor(ms: number, anchor: string, length: number): number {
  return Math.floor(daysBetween(parseLocalDate(anchor), ms) / length);
}

function addLocalDays(ms: number, days: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** Local midnight start and (exclusive) end of a cycle. DST-safe: steps by calendar days. */
export function cycleRange(
  index: number,
  anchor: string,
  length: number,
): { startMs: number; endMs: number } {
  const anchorMs = parseLocalDate(anchor);
  return {
    startMs: addLocalDays(anchorMs, index * length),
    endMs: addLocalDays(anchorMs, (index + 1) * length),
  };
}

/** Finished lessons and conversations count toward a cycle. Placement does not. */
export function countsForCycle(s: Session): boolean {
  return s.finishedAt !== null && (s.kind === 'lesson' || s.kind === 'conversation');
}

export interface CycleInfo {
  index: number;
  startMs: number;
  endMs: number;
  length: number;
  /** 1-based; clamped to 1..length (a past cycle reads as its last day). */
  dayInCycle: number;
  /** Days after today before the cycle ends (0 on the last day). */
  daysLeft: number;
  sessionsDone: number;
  target: number;
  met: boolean;
  /** A counted session on every day of the cycle. */
  perfect: boolean;
  daysWithSession: boolean[];
}

export function cycleInfo(
  index: number,
  sessions: Session[],
  settings: CycleSettings,
  now: number,
): CycleInfo {
  const { cycleAnchor, cycleLength: length, cycleTarget: target } = settings;
  const { startMs, endMs } = cycleRange(index, cycleAnchor, length);
  const daysWithSession = Array<boolean>(length).fill(false);
  let sessionsDone = 0;
  for (const s of sessions) {
    if (!countsForCycle(s)) continue;
    const at = s.finishedAt as number;
    if (at < startMs || at >= endMs) continue;
    sessionsDone++;
    const day = daysBetween(startMs, at);
    if (day >= 0 && day < length) daysWithSession[day] = true;
  }
  const dayInCycle = Math.min(length, Math.max(1, daysBetween(startMs, now) + 1));
  return {
    index,
    startMs,
    endMs,
    length,
    dayInCycle,
    daysLeft: length - dayInCycle,
    sessionsDone,
    target,
    met: sessionsDone >= target,
    perfect: daysWithSession.every(Boolean),
    daysWithSession,
  };
}

export function currentCycle(sessions: Session[], settings: CycleSettings, now: number): CycleInfo {
  return cycleInfo(cycleIndexFor(now, settings.cycleAnchor, settings.cycleLength), sessions, settings, now);
}

export interface StreakResult {
  streak: number;
  /** True when a ward is set and currently charged. */
  wardCharged: boolean;
  forgivenCycles: number[];
}

/**
 * Consecutive cycles that met the target, counted from the cycle holding the earliest counted
 * session. A missed past cycle resets the streak unless a charged ward (acquired before that
 * cycle ended) forgives it. The ward recharges after STREAK_WARD_RECHARGE met cycles since use.
 * The current cycle adds one once met and never breaks the streak while unmet.
 */
export function cycleStreak(
  sessions: Session[],
  settings: CycleSettings,
  now: number,
  ward: { acquiredAt: number } | null,
): StreakResult {
  const { cycleAnchor, cycleLength: length, cycleTarget: target } = settings;
  const counted = sessions.filter(countsForCycle);
  if (counted.length === 0) return { streak: 0, wardCharged: ward !== null, forgivenCycles: [] };

  const perCycle = new Map<number, number>();
  let first = Infinity;
  for (const s of counted) {
    const i = cycleIndexFor(s.finishedAt as number, cycleAnchor, length);
    perCycle.set(i, (perCycle.get(i) ?? 0) + 1);
    if (i < first) first = i;
  }
  const current = cycleIndexFor(now, cycleAnchor, length);

  let streak = 0;
  let charged = ward !== null;
  let metSinceUse = 0;
  const forgivenCycles: number[] = [];

  const onMet = () => {
    streak++;
    if (ward && !charged) {
      metSinceUse++;
      if (metSinceUse >= STREAK_WARD_RECHARGE) {
        charged = true;
        metSinceUse = 0;
      }
    }
  };

  for (let i = first; i < current; i++) {
    if ((perCycle.get(i) ?? 0) >= target) {
      onMet();
    } else if (ward && charged && ward.acquiredAt < cycleRange(i, cycleAnchor, length).endMs) {
      charged = false;
      metSinceUse = 0;
      forgivenCycles.push(i);
    } else {
      streak = 0;
    }
  }
  if ((perCycle.get(current) ?? 0) >= target) onMet();

  return { streak, wardCharged: ward !== null && charged, forgivenCycles };
}
