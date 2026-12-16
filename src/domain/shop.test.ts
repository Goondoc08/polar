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

const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'legendary'];
const mixed = Array.from({ length: 40 }, (_, i) => item(i, 1 + (i % 15), RARITIES[i % 4]));

describe('shopStock', () => {
  it('is stable within a cycle and different across cycles', () => {
    const a = shopStock(catalog, 3).map((i) => i.id);
    expect(shopStock(catalog, 3).map((i) => i.id)).toEqual(a);
    const others = [4, 5, 6, 7].map((c) => shopStock(catalog, c).map((i) => i.id).join());
    expect(others.some((o) => o !== a.join())).toBe(true);
    expect(new Set(others).size).toBeGreaterThan(1);
  });
  it('depends on the cycle only, never on rank', () => {
    // The catalog's rank requirements do not enter into it: re-tagging them changes nothing.
    const retagged = mixed.map((i) => ({ ...i, rankRequired: 1 }));
    for (let c = 0; c < 20; c++) {
      expect(shopStock(retagged, c).map((i) => i.id)).toEqual(shopStock(mixed, c).map((i) => i.id));
    }
  });
  it('has the requested size and no duplicates', () => {
    for (let c = -2; c < 20; c++) {
      const s = shopStock(catalog, c);
      expect(s).toHaveLength(6);
      expect(new Set(s.map((i) => i.id)).size).toBe(6);
    }
    expect(shopStock(catalog, 1, 3)).toHaveLength(3);
  });
  it('includes at least two commons and at most one legendary where the catalog allows', () => {
    for (let c = 0; c < 60; c++) {
      const s = shopStock(mixed, c);
      expect(s.filter((i) => i.rarity === 'common').length).toBeGreaterThanOrEqual(2);
      expect(s.filter((i) => i.rarity === 'legendary').length).toBeLessThanOrEqual(1);
    }
  });
  it('copes with small catalogs and with a catalog of only legendaries', () => {
    const tiny = [item(1, 1), item(2, 9)];
    expect(shopStock(tiny, 0)).toHaveLength(2);
    expect(shopStock([], 0)).toEqual([]);
    const legends = Array.from({ length: 10 }, (_, i) => item(i, 1, 'legendary'));
    expect(shopStock(legends, 0)).toHaveLength(6);
  });
  it('does not drop owned items (that is the callers job)', () => {
    expect(shopStock(catalog, 0).length).toBe(6);
  });
});
