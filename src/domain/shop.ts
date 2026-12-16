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
 * The shop's stock for one cycle. The order comes from the cycle index alone, so stock is
 * stable within a cycle (a rank-up can only swap items in or out at the edge) and changes
 * every cycle. At least half the stock is within reach (rank + 1); the rest is aspirational.
 * Owned items are not filtered out.
 */
export function shopStock(
  catalog: CatalogItem[],
  cycleIndex: number,
  rank: number,
  size = SHOP_SIZE,
): CatalogItem[] {
  const sorted = [...catalog].sort((a, b) => a.id.localeCompare(b.id));
  const order = seededShuffle(sorted, mulberry32(Math.imul(cycleIndex | 0, 0x9e3779b1) ^ 0x5bd1e995));
  const near = order.filter((i) => i.rankRequired <= rank + 1);
  const far = order.filter((i) => i.rankRequired > rank + 1);
  const picked: CatalogItem[] = near.slice(0, Math.min(Math.ceil(size / 2), near.length));
  for (const item of far) if (picked.length < size) picked.push(item);
  for (const item of near) if (picked.length < size && !picked.includes(item)) picked.push(item);
  return picked.slice(0, size);
}
