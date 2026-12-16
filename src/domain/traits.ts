import { GRIT_CYCLE_WINDOW, TRAIT_ATTEMPT_WINDOW, TRAIT_MAX } from './constants';
import { countsForCycle, cycleIndexFor, cycleRange, type CycleSettings } from './cycle';
import type { NodeView } from './strength';
import { TRAIT_IDS } from './types';
import type { Attempt, ExerciseShape, NodeType, Session, TraitId } from './types';

/** Which trait an exercise trains. Grit is earned through habit, not a kind of exercise. */
export function traitForExercise(nodeType: NodeType, shape: ExerciseShape): TraitId {
  if (shape === 'dictation') return 'ear';
  if (shape === 'reading') return 'insight';
  if (shape === 'situation' || nodeType === 'situation') return 'charm';
  return nodeType === 'vocabulary' ? 'lexicon' : 'logic';
}

export interface TraitValue {
  id: TraitId;
  label: string;
  reflects: string;
  /** 1..TRAIT_MAX, or null while untrained. */
  value: number | null;
}

const TRAIT_TEXT: Record<TraitId, { label: string; reflects: string }> = {
  lexicon: { label: 'Lexicon', reflects: 'How firmly your vocabulary holds' },
  ear: { label: 'Ear', reflects: 'How accurately you catch spoken French' },
  grit: { label: 'Grit', reflects: 'Your streak and how steadily you show up' },
  logic: { label: 'Logic', reflects: 'How firmly your grammar holds' },
  insight: { label: 'Insight', reflects: 'How well you read French' },
  charm: { label: 'Charm', reflects: 'How well you handle real situations' },
};

export const traitLabel = (id: TraitId): string => TRAIT_TEXT[id].label;

const scale = (x: number): number => 1 + Math.round(Math.min(1, Math.max(0, x)) * (TRAIT_MAX - 1));

function accuracy(attempts: Attempt[], shape: ExerciseShape): number | null {
  const recent = attempts
    .filter((a) => a.shape === shape && a.verdict !== 'pending')
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, TRAIT_ATTEMPT_WINDOW);
  if (recent.length === 0) return null;
  return recent.filter((a) => a.verdict === 'correct').length / recent.length;
}

function meanStrength(views: NodeView[], type: NodeType): number | null {
  const of = views.filter((v) => v.node.type === type);
  if (of.length === 0) return null;
  return of.reduce((t, v) => t + v.strength, 0) / of.length / 100;
}

export function computeTraits(input: {
  views: NodeView[];
  attempts: Attempt[];
  sessions: Session[];
  settings: CycleSettings;
  streak: number;
  now: number;
}): TraitValue[] {
  const { views, attempts, sessions, settings, streak, now } = input;

  const current = cycleIndexFor(now, settings.cycleAnchor, settings.cycleLength);
  const from = cycleRange(current - (GRIT_CYCLE_WINDOW - 1), settings.cycleAnchor, settings.cycleLength).startMs;
  const to = cycleRange(current, settings.cycleAnchor, settings.cycleLength).endMs;
  const recentSessions = sessions.filter(
    (s) => countsForCycle(s) && (s.finishedAt as number) >= from && (s.finishedAt as number) < to,
  ).length;
  const grit =
    0.5 * Math.min(1, streak / GRIT_CYCLE_WINDOW) +
    0.5 * Math.min(1, recentSessions / (GRIT_CYCLE_WINDOW * Math.max(1, settings.cycleTarget)));

  const raw: Record<TraitId, number | null> = {
    lexicon: meanStrength(views, 'vocabulary'),
    logic: meanStrength(views, 'grammar'),
    charm: accuracy(attempts, 'situation'),
    ear: accuracy(attempts, 'dictation'),
    insight: accuracy(attempts, 'reading'),
    grit,
  };
  return TRAIT_IDS.map((id) => ({
    id,
    ...TRAIT_TEXT[id],
    value: raw[id] === null ? null : scale(raw[id] as number),
  }));
}

/** Lowest trained trait; ties go to the earlier one in TRAIT_IDS. */
export function weakestTrait(traits: TraitValue[]): TraitValue | null {
  let best: TraitValue | null = null;
  for (const id of TRAIT_IDS) {
    const t = traits.find((x) => x.id === id);
    if (t && t.value !== null && (best === null || t.value < (best.value as number))) best = t;
  }
  return best;
}
