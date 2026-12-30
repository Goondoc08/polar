import { createEmptyCard, fsrs, generatorParameters, Rating, State } from 'ts-fsrs';
import type { Grade } from 'ts-fsrs';
import { FSRS_RETENTION } from './constants';
import { DAY_MS } from './dates';
import type { FsrsState, Verdict } from './types';

const params = generatorParameters({ enable_fuzz: false, request_retention: FSRS_RETENTION });
const scheduler = fsrs(params);

const DECAY = -params.w[20];
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1;

const RATING: Record<Verdict, Grade> = {
  correct: Rating.Good,
  minor: Rating.Hard,
  wrong: Rating.Again,
};

function toCard(s: FsrsState) {
  return {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: s.elapsed_days,
    scheduled_days: s.scheduled_days,
    learning_steps: s.learning_steps,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state as State,
    last_review: s.last_review == null ? undefined : new Date(s.last_review),
  };
}

export function newFsrsState(now: number): FsrsState {
  const c = createEmptyCard(new Date(now));
  return {
    due: c.due.getTime(),
    stability: c.stability,
    difficulty: c.difficulty,
    elapsed_days: 0,
    scheduled_days: c.scheduled_days,
    learning_steps: c.learning_steps,
    reps: c.reps,
    lapses: c.lapses,
    state: c.state,
    last_review: null,
  };
}

export function reviewCard(state: FsrsState, verdict: Verdict, at: number): FsrsState {
  // A phone's clock can be set back; the scheduler throws on a review dated before the last one.
  const now = Math.max(at, state.last_review ?? at);
  const { card } = scheduler.next(toCard(state), new Date(now), RATING[verdict]);
  const elapsed =
    state.last_review == null ? 0 : Math.max(0, Math.floor((now - state.last_review) / DAY_MS));
  return {
    due: card.due.getTime(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: elapsed,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    last_review: card.last_review ? card.last_review.getTime() : now,
  };
}

/** 0..1 chance of recall now; 0 for a never-reviewed card. */
export function retrievability(state: FsrsState, now: number): number {
  if (state.reps === 0 || state.last_review == null) return 0;
  return retrievabilityFor(state.stability, (now - state.last_review) / DAY_MS);
}

/** FSRS forgetting curve for a hypothetical card. 1 at elapsed 0, 0.9 at elapsed === stability. */
export function retrievabilityFor(stabilityDays: number, elapsedDays: number): number {
  if (elapsedDays <= 0) return 1;
  if (stabilityDays <= 0) return 0;
  return Math.pow(1 + (FACTOR * elapsedDays) / stabilityDays, DECAY);
}
