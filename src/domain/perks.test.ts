import { describe, expect, it } from 'vitest';
import { applyTraitPerks, cleanSweepBonus, describePerk, hasStreakWard, luckyPercent } from './perks';
import type { Perk } from './types';

const logicXp: Perk = { kind: 'trait', trait: 'logic', currency: 'xp', percent: 10 };
const logicXp2: Perk = { kind: 'trait', trait: 'logic', currency: 'xp', percent: 15 };
const charmFr: Perk = { kind: 'trait', trait: 'charm', currency: 'francs', percent: 15 };

describe('applyTraitPerks', () => {
  it('is exact, not rounded: 10% of 10 XP is 1, 15% of 1 franc is 0.15', () => {
    expect(applyTraitPerks({ xp: 10, francs: 0 }, 'logic', [logicXp])).toEqual({ bonusXp: 1, bonusFrancs: 0 });
    expect(applyTraitPerks({ xp: 0, francs: 1 }, 'charm', [charmFr])).toEqual({ bonusXp: 0, bonusFrancs: 0.15 });
  });
  it('gives nothing on a zero base', () => {
    expect(applyTraitPerks({ xp: 0, francs: 0 }, 'logic', [logicXp, charmFr])).toEqual({ bonusXp: 0, bonusFrancs: 0 });
  });
  it('sums matching percents and ignores other traits, currencies and kinds', () => {
    const perks: Perk[] = [logicXp, logicXp2, charmFr, { kind: 'lucky', percent: 50 }];
    expect(applyTraitPerks({ xp: 10, francs: 4 }, 'logic', perks)).toEqual({ bonusXp: 2.5, bonusFrancs: 0 });
    expect(applyTraitPerks({ xp: 10, francs: 4 }, 'charm', perks)).toEqual({ bonusXp: 0, bonusFrancs: 0.6 });
  });
});

describe('other perk helpers', () => {
  const perks: Perk[] = [
    { kind: 'cleanSweep', bonusXp: 30 }, { kind: 'cleanSweep', bonusXp: 10 },
    { kind: 'lucky', percent: 15 }, { kind: 'lucky', percent: 5 },
  ];
  it('sums clean sweep and lucky', () => {
    expect(cleanSweepBonus(perks)).toBe(40);
    expect(luckyPercent(perks)).toBe(20);
    expect(cleanSweepBonus([])).toBe(0);
  });
  it('detects a streak ward', () => {
    expect(hasStreakWard(perks)).toBe(false);
    expect(hasStreakWard([{ kind: 'streakWard' }])).toBe(true);
  });
  it('describes each perk in plain English', () => {
    expect(describePerk(logicXp2)).toBe('+15% XP on grammar exercises (Logic)');
    expect(describePerk(charmFr)).toBe('+15% francs on situation exercises (Charm)');
    expect(describePerk({ kind: 'streakWard' })).toBe('Forgives one missed cycle, then recharges after three met cycles');
    expect(describePerk({ kind: 'cleanSweep', bonusXp: 30 })).toBe('+30 XP when a session clears every due review');
    expect(describePerk({ kind: 'lucky', percent: 15 })).toBe('+15% odds of rare finds in parcels');
  });
});
