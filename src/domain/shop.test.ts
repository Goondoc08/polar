import { describe, expect, it } from 'vitest';
import { shopStock } from './shop';
import type { CatalogItem, Rarity } from './types';

function item(n: number, rankRequired: number, rarity: Rarity = 'common'): CatalogItem {
  return {
    id: `i${n}`, name: `Item ${n}`, slot: 'hat', rarity, rankRequired, price: 10,
    perk: { kind: 'streakWard' }, description: '', svg: 'x.svg',
  };
}
const catalog = Array.from({ length: 30 }, (_, i) => item(i, 1 + (i % 15)));

describe('shopStock', () => {
  it('is stable within a cycle and different across cycles', () => {
    const a = shopStock(catalog, 3, 5).map((i) => i.id);
    expect(shopStock(catalog, 3, 5).map((i) => i.id)).toEqual(a);
    const others = [4, 5, 6, 7].map((c) => shopStock(catalog, c, 5).map((i) => i.id).join());
    expect(others.some((o) => o !== a.join())).toBe(true);
    expect(new Set(others).size).toBeGreaterThan(1);
  });
  it('has the requested size and no duplicates', () => {
    for (let c = -2; c < 20; c++) {
      const s = shopStock(catalog, c, 4);
      expect(s).toHaveLength(6);
      expect(new Set(s.map((i) => i.id)).size).toBe(6);
    }
    expect(shopStock(catalog, 1, 4, 3)).toHaveLength(3);
  });
  it('keeps at least half within reach', () => {
    for (let c = 0; c < 30; c++) {
      const s = shopStock(catalog, c, 3);
      expect(s.filter((i) => i.rankRequired <= 4).length).toBeGreaterThanOrEqual(3);
    }
  });
  it('fills up with out-of-reach items when too few are near, and copes with small catalogs', () => {
    const far = Array.from({ length: 10 }, (_, i) => item(i, 15));
    expect(shopStock(far, 0, 1)).toHaveLength(6);
    const tiny = [item(1, 1), item(2, 9)];
    expect(shopStock(tiny, 0, 1)).toHaveLength(2);
    expect(shopStock([], 0, 1)).toEqual([]);
  });
  it('does not drop owned items (that is the caller\'s job)', () => {
    expect(shopStock(catalog, 0, 20).length).toBe(6);
  });
});
