import { describe, expect, it } from 'vitest';
import { makeAttempt, makeNode } from '../test/factories';
import { TRAIT_IDS } from './types';
import type { NodeType } from './types';
import type { NodeView } from './strength';
import { computeTraits, traitForExercise, weakestTrait } from './traits';

const settings = { cycleLength: 3, cycleAnchor: '2026-03-01', cycleTarget: 2 };
const NOW = new Date(2026, 2, 14, 12).getTime(); // cycle 4
const view = (type: NodeType, strength: number): NodeView => ({
  node: makeNode({ type }), strength, evidenceMastered: false, status: 'practicing', reviewedCards: 0,
});
const base = { views: [] as NodeView[], attempts: [], sessions: [], settings, streak: 0, now: NOW };
const byId = (t: ReturnType<typeof computeTraits>, id: string) => t.find((x) => x.id === id)!.value;

describe('traitForExercise', () => {
  it('maps shapes and node types', () => {
    expect(traitForExercise('grammar', 'dictation')).toBe('ear');
    expect(traitForExercise('vocabulary', 'reading')).toBe('insight');
    expect(traitForExercise('grammar', 'situation')).toBe('charm');
    expect(traitForExercise('situation', 'translate')).toBe('charm');
    expect(traitForExercise('vocabulary', 'translate')).toBe('lexicon');
    expect(traitForExercise('grammar', 'translate')).toBe('logic');
  });
});

describe('computeTraits', () => {
  it('returns every trait in order with labels', () => {
    const t = computeTraits(base);
    expect(t.map((x) => x.id)).toEqual(TRAIT_IDS);
    expect(t.every((x) => x.label && x.reflects)).toBe(true);
  });

  it('scales mean strength to 1..20', () => {
    const t = computeTraits({ ...base, views: [view('vocabulary', 100), view('vocabulary', 100), view('grammar', 0), view('grammar', 50)] });
    expect(byId(t, 'lexicon')).toBe(20);
    expect(byId(t, 'logic')).toBe(1 + Math.round(0.25 * 19));
    expect(byId(computeTraits({ ...base, views: [view('vocabulary', 0)] }), 'lexicon')).toBe(1);
  });

  it('is null for untrained accuracy traits and pending attempts do not count', () => {
    const t = computeTraits({ ...base, attempts: [makeAttempt({ shape: 'dictation', verdict: 'pending' })] });
    expect(byId(t, 'ear')).toBeNull();
    expect(byId(t, 'insight')).toBeNull();
    expect(byId(t, 'charm')).toBeNull();
  });

  it('measures the share of correct verdicts per shape', () => {
    const attempts = [
      makeAttempt({ shape: 'situation', verdict: 'correct' }),
      makeAttempt({ shape: 'situation', verdict: 'correct' }),
      makeAttempt({ shape: 'situation', verdict: 'correct' }),
      makeAttempt({ shape: 'situation', verdict: 'minor' }),
      makeAttempt({ shape: 'dictation', verdict: 'wrong' }),
      makeAttempt({ shape: 'reading', verdict: 'correct' }),
    ];
    const t = computeTraits({ ...base, attempts });
    expect(byId(t, 'charm')).toBe(1 + Math.round(0.75 * 19));
    expect(byId(t, 'ear')).toBe(1);
    expect(byId(t, 'insight')).toBe(20);
  });

  it('only looks at the most recent 100 attempts', () => {
    const attempts = Array.from({ length: 110 }, (_, i) =>
      makeAttempt({ shape: 'dictation', verdict: i < 10 ? 'wrong' : 'correct', createdAt: i }),
    );
    expect(byId(computeTraits({ ...base, attempts }), 'ear')).toBe(20);
  });

  it('builds grit from the streak and recent sessions', () => {
    expect(byId(computeTraits(base), 'grit')).toBe(1);
    const s = (finishedAt: number) => ({
      id: String(finishedAt), kind: 'lesson' as const, startedAt: 0, finishedAt, cardIds: [], nodeId: null,
      focusTag: null, score: 0, xpEarned: 0, francsEarned: 0,
    });
    // cycle 4 = Mar 13-15; window is cycles 0..4 = Mar 1-15. Target 2 x 5 cycles = 10 sessions for full marks.
    const ten = Array.from({ length: 10 }, (_, i) => s(new Date(2026, 2, 1 + i, 12).getTime()));
    expect(byId(computeTraits({ ...base, streak: 5, sessions: ten }), 'grit')).toBe(20);
    expect(byId(computeTraits({ ...base, streak: 5 }), 'grit')).toBe(1 + Math.round(0.5 * 19));
    // Sessions older than the window do not count.
    const old = [s(new Date(2026, 1, 1, 12).getTime())];
    expect(byId(computeTraits({ ...base, sessions: old }), 'grit')).toBe(1);
  });
});

describe('weakestTrait', () => {
  it('picks the lowest trained trait, ties by trait order, null when none', () => {
    const mk = (vals: Array<number | null>) =>
      TRAIT_IDS.map((id, i) => ({ id, label: id, reflects: '', value: vals[i] }));
    expect(weakestTrait(mk([8, null, 5, 5, 9, 7]))?.id).toBe('grit');
    expect(weakestTrait(mk([8, 3, 5, 3, 9, 7]))?.id).toBe('ear');
    expect(weakestTrait(mk([null, null, null, null, null, null]))).toBeNull();
  });
});
