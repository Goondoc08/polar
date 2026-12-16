import { traitLabel } from './traits';
import type { Perk, TraitId } from './types';

/** Extra XP and francs for one answer, from trait perks matching `trait`. Exact (fractional); callers total these over a session and round down once. */
export function applyTraitPerks(
  base: { xp: number; francs: number },
  trait: TraitId,
  perks: Perk[],
): { bonusXp: number; bonusFrancs: number } {
  let xpPct = 0;
  let francPct = 0;
  for (const p of perks) {
    if (p.kind !== 'trait' || p.trait !== trait) continue;
    if (p.currency === 'xp') xpPct += p.percent;
    else francPct += p.percent;
  }
  const bonus = (amount: number, pct: number) => (amount > 0 && pct > 0 ? (amount * pct) / 100 : 0);
  return { bonusXp: bonus(base.xp, xpPct), bonusFrancs: bonus(base.francs, francPct) };
}

export function cleanSweepBonus(perks: Perk[]): number {
  return perks.reduce((t, p) => (p.kind === 'cleanSweep' ? t + p.bonusXp : t), 0);
}

export function luckyPercent(perks: Perk[]): number {
  return perks.reduce((t, p) => (p.kind === 'lucky' ? t + p.percent : t), 0);
}

export function hasStreakWard(perks: Perk[]): boolean {
  return perks.some((p) => p.kind === 'streakWard');
}

const TRAIT_FOCUS: Record<TraitId, string> = {
  lexicon: 'vocabulary exercises',
  logic: 'grammar exercises',
  charm: 'situation exercises',
  ear: 'listening exercises',
  insight: 'reading exercises',
  grit: 'review exercises',
};

export function describePerk(perk: Perk): string {
  switch (perk.kind) {
    case 'trait':
      return `+${perk.percent}% ${perk.currency === 'xp' ? 'XP' : 'francs'} on ${TRAIT_FOCUS[perk.trait]} (${traitLabel(perk.trait)})`;
    case 'streakWard':
      return 'Forgives one missed cycle, then recharges after three met cycles';
    case 'cleanSweep':
      return `+${perk.bonusXp} XP when a session clears every due review`;
    case 'lucky':
      return `+${perk.percent}% odds of rare finds in parcels`;
  }
}
