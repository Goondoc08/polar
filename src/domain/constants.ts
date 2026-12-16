// Every tunable number lives here. Nothing else in the app hard-codes reward or balance values.

import type { Rarity, Settings } from './types';

/** XP and francs per event (spec: "XP and francs" table). */
export const REWARDS = {
  answerCorrect: { xp: 10, francs: 1 },
  answerMinor: { xp: 6, francs: 0 },
  answerWrong: { xp: 2, francs: 0 },
  sessionComplete: { xp: 0, francs: 20 },
  nodeMastered: { xp: 100, francs: 50 },
  cycleTarget: { xp: 150, francs: 75 },
  /** Plus one parcel. */
  perfectCycle: { xp: 150, francs: 100, parcels: 1 },
  /** Plus one parcel. */
  rankUp: { xp: 0, francs: 100, parcels: 1 },
  caseClosed: { xp: 0, francs: 0, parcels: 1 },
  /** Francs paid when a parcel has nothing new left to give. */
  parcelDuplicate: { francs: 25 },
} as const;

export const MAX_RANK = 20;
/** XP needed to go from rank r to r+1 is XP_PER_RANK * r. Rank 20 = 23,750 total XP. */
export const XP_PER_RANK = 125;

/** One title per rank, index 0 = rank 1. */
export const RANK_TITLES: string[] = [
  'Touriste',
  'Badaud',
  'Flâneur',
  'Curieux',
  'Indic',
  'Fouineur',
  'Fileur',
  'Enquêteur',
  'Limier',
  'Fin limier',
  'Détective',
  'Détective privé',
  'Inspecteur stagiaire',
  'Inspecteur',
  'Inspecteur principal',
  'Inspecteur divisionnaire',
  'Inspecteur-chef',
  'Commissaire stagiaire',
  'Commissaire adjoint',
  'Commissaire',
];

/** Strength (0-100) at or above which a node is Mastered. */
export const MASTERY_LINE = 80;
/** Reviewed cards a node needs before its strength rests fully on real evidence. */
export const MASTERY_CARD_TARGET = 4;
/** A card counts at full weight once its FSRS stability reaches a week, which takes at least two successful reviews. */
export const FULL_STABILITY_DAYS = 7;
/** Manual or placement mastery fades like a single review with this stability (days). */
export const PLACEMENT_STABILITY_DAYS = 4;

/** FSRS target retention. */
export const FSRS_RETENTION = 0.9;

/** Share of a session given to new items (the rest is due reviews): 2 of 6 by default. */
export const NEW_ITEM_SHARE = 1 / 3;

/** Placement run. */
export const PLACEMENT = {
  itemsPerBand: 7,
  missesToStop: 3,
} as const;

/** How many of the most frequent recent error tags the generation prompt carries. */
export const TOP_ERROR_TAGS_IN_PROMPT = 5;
/** Attempts looked at when counting "recent" error tags for the generation prompt. */
export const RECENT_ATTEMPTS_FOR_TAGS = 100;

/** Stats screen window. */
export const STATS_WINDOW_DAYS = 30;

/** Traits run 1 to 20. Accuracy traits look at this many recent attempts. */
export const TRAIT_MAX = 20;
export const TRAIT_ATTEMPT_WINDOW = 100;
/** Grit looks at this many past cycles. */
export const GRIT_CYCLE_WINDOW = 5;

/** Shop. */
export const SHOP_SIZE = 6;

/** Parcel odds by rarity before the Lucky perk. Weights, not percentages. */
export const PARCEL_WEIGHTS: Record<Rarity, number> = {
  common: 60,
  uncommon: 28,
  rare: 10,
  legendary: 2,
};

/** Streak ward recharges after this many met cycles. */
export const STREAK_WARD_RECHARGE = 3;

/** Phase 3: how a session's new items are split between production, listening and reading. */
export const SESSION_MIX = {
  /** New dictation items per session once there are enough new items for every kind. */
  dictation: 1,
  /** New reading items per session once there are enough new items for every kind. */
  reading: 1,
  /** With at least this many new items, a session gets both a dictation and a reading item. */
  bothFrom: 3,
  /** With exactly this many, one slot goes to whichever of dictation/reading the deck has fewer of. */
  alternateAt: 2,
  /** With at least this many production items, the last one is a situation exercise (grammar and vocabulary nodes). */
  situationFrom: 3,
} as const;

/** Dictation: the speech rate of the "Slow" button (1 is normal). */
export const DICTATION_SLOW_RATE = 0.7;

/** A summary shows its rank-up, case and parcel moments only this soon after the session finished. */
export const SUMMARY_MOMENT_WINDOW_MS = 2 * 60 * 1000;

/** Phase 4: an error's correction counts as a whole corrected turn when it is at least this share of the turn's length. */
export const DEBRIEF_WHOLE_TURN_RATIO = 0.6;

/** Phase 4: learner turns in a role-play conversation. */
export const CONVERSATION_TURNS = 5;

export const DEFAULT_MODELS = {
  generation: 'claude-opus-5-5',
  grading: 'claude-haiku-5-5',
} as const;

export function defaultSettings(today: string): Settings {
  return {
    id: 'settings',
    apiKey: '',
    models: { ...DEFAULT_MODELS },
    demoMode: false,
    sessionLength: 6,
    cycleLength: 6,
    cycleAnchor: today,
    cycleTarget: 4,
    voice: '',
    detectiveName: '',
    placementDone: false,
  };
}
