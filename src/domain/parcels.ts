import { PARCEL_WEIGHTS } from './constants';
import type { CatalogItem } from './types';

/** One random item the detective does not own and can wear; null when nothing is left. */
export function rollParcel(
  catalog: CatalogItem[],
  ownedItemIds: Set<string>,
  rank: number,
  luckyPct: number,
  rand: () => number,
): CatalogItem | null {
  const candidates = catalog.filter((i) => !ownedItemIds.has(i.id) && i.rankRequired <= rank);
  if (candidates.length === 0) return null;
  const boost = 1 + Math.max(0, luckyPct) / 100;
  const weights = candidates.map((i) => {
    const w = PARCEL_WEIGHTS[i.rarity];
    return i.rarity === 'rare' || i.rarity === 'legendary' ? w * boost : w;
  });
  const total = weights.reduce((t, w) => t + w, 0);
  let pick = rand() * total;
  for (let i = 0; i < candidates.length; i++) {
    pick -= weights[i];
    if (pick < 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}
