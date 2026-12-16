import { describe, expect, it } from 'vitest';
import { rollParcel } from './parcels';
import { mulberry32 } from './shop';
import type { CatalogItem, Rarity } from './types';

function item(id: string, rankRequired: number, rarity: Rarity): CatalogItem {
  return { id, name: id, slot: 'hat', rarity, rankRequired, price: 1, perk: { kind: 'streakWard' }, description: '', svg: 'x.svg' };
}

describe('rollParcel', () => {
  const catalog = [item('a', 1, 'common'), item('b', 3, 'uncommon'), item('c', 9, 'rare')];

  it('respects rank and owned items', () => {
    const rand = mulberry32(1);
    for (let i = 0; i < 100; i++) {
      const got = rollParcel(catalog, new Set(['a']), 3, 0, rand);
      expect(got?.id).toBe('b');
    }
    for (let i = 0; i < 100; i++) expect(['a', 'b']).toContain(rollParcel(catalog, new Set(), 3, 0, rand)?.id);
  });

  it('returns null when nothing is left', () => {
    expect(rollParcel(catalog, new Set(['a', 'b']), 3, 0, Math.random)).toBeNull();
    expect(rollParcel([], new Set(), 20, 0, Math.random)).toBeNull();
    expect(rollParcel(catalog, new Set(), 0, 0, Math.random)).toBeNull();
  });

  it('follows the rarity weights and Lucky shifts the odds toward rare', () => {
    const two = [item('common', 1, 'common'), item('rare', 1, 'rare')];
    const rareShare = (lucky: number) => {
      const rand = mulberry32(42);
      let rare = 0;
      for (let i = 0; i < 6000; i++) if (rollParcel(two, new Set(), 1, lucky, rand)?.id === 'rare') rare++;
      return rare / 6000;
    };
    const plain = rareShare(0); // 10 / 70
    const lucky = rareShare(100); // 20 / 80
    expect(plain).toBeGreaterThan(0.12);
    expect(plain).toBeLessThan(0.17);
    expect(lucky).toBeGreaterThan(0.22);
    expect(lucky).toBeLessThan(0.28);
  });

  it('lets a Lucky boost never lower common odds below zero and picks the last on rand ~ 1', () => {
    expect(rollParcel(catalog, new Set(), 9, 0, () => 0.999999)?.id).toBe('c');
    expect(rollParcel(catalog, new Set(), 9, 0, () => 0)?.id).toBe('a');
  });
});
