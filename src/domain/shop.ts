import { SHOP_SIZE } from './constants';
import type { CatalogItem } from './types';

/** Small seeded PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(list: T[], rand: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The shop's stock for one cycle. It depends on the cycle index and the catalog alone, so it is
 * stable for the whole cycle (a rank-up never changes it) and changes every cycle. Where the
 * catalog allows, at least two items are common and at most one is legendary, so there is always
 * something cheap to buy. Owned items are not filtered out.
 */
export function shopStock(catalog: CatalogItem[], cycleIndex: number, size = SHOP_SIZE): CatalogItem[] {
  const sorted = [...catalog].sort((a, b) => a.id.localeCompare(b.id));
  const order = seededShuffle(sorted, mulberry32(Math.imul(cycleIndex | 0, 0x9e3779b1) ^ 0x5bd1e995));
  const picked = new Set<CatalogItem>(order.filter((i) => i.rarity === 'common').slice(0, Math.min(2, size)));
  let legendary = 0;
  for (const item of order) {
    if (picked.size >= size) break;
    if (picked.has(item)) continue;
    if (item.rarity === 'legendary') {
      if (legendary >= 1) continue;
      legendary++;
    }
    picked.add(item);
  }
  // Only legendaries left: a full shop beats the cap.
  for (const item of order) if (picked.size < size) picked.add(item);
  return order.filter((i) => picked.has(i));
}
