import { describe, expect, it } from 'vitest';
import type { CatalogItem, ItemCatalogSeed, SkillMapSeed } from '../domain/types';
import { itemCatalog, skillMapSeed, validateCatalog, validateSkillMap } from './index';

type SeedNode = SkillMapSeed['nodes'][number];

function node(id: string, over: Partial<SeedNode> = {}): SeedNode {
  return { id, type: 'grammar', title: id, cefr: 'A1', line: 'g', prereqIds: [], teachingNote: 'note', ...over };
}
function map(nodes: SeedNode[]): SkillMapSeed {
  return {
    version: 1,
    lines: [
      { id: 'g', name: 'Grammar', type: 'grammar' },
      { id: 's', name: 'Situations', type: 'situation' },
    ],
    nodes,
  };
}
function item(id: string, over: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id,
    name: id,
    slot: 'hat',
    rarity: 'common',
    rankRequired: 1,
    price: 10,
    perk: { kind: 'streakWard' },
    description: 'd',
    svg: 'x.svg',
    ...over,
  };
}
const cat = (items: CatalogItem[]): ItemCatalogSeed => ({ version: 1, items });

describe('validateSkillMap', () => {
  it('accepts a clean map', () => {
    expect(validateSkillMap(map([node('a'), node('b', { prereqIds: ['a'] })]))).toEqual([]);
  });
  it('catches duplicates', () => {
    expect(validateSkillMap(map([node('a'), node('a')])).join()).toMatch(/Duplicate node id/);
  });
  it('catches unknown prereqs', () => {
    expect(validateSkillMap(map([node('a', { prereqIds: ['zz'] })])).join()).toMatch(/unknown prerequisite "zz"/);
  });
  it('catches cycles', () => {
    const p = validateSkillMap(map([node('a', { prereqIds: ['b'] }), node('b', { prereqIds: ['a'] })]));
    expect(p.join()).toMatch(/cycle/);
  });
  it('catches unknown line and type mismatch', () => {
    expect(validateSkillMap(map([node('a', { line: 'nope' })])).join()).toMatch(/unknown line/);
    expect(validateSkillMap(map([node('a', { type: 'vocabulary' })])).join()).toMatch(/line "g" is type/);
  });
  it('catches situation without canDo', () => {
    const p = validateSkillMap(map([node('a', { type: 'situation', line: 's' })]));
    expect(p.join()).toMatch(/canDo/);
    expect(validateSkillMap(map([node('a', { type: 'situation', line: 's', canDo: 'I can x' })]))).toEqual([]);
  });
  it('catches empty title, note and bad cefr', () => {
    const p = validateSkillMap(map([node('a', { title: ' ', teachingNote: '', cefr: 'C2' as never })])).join();
    expect(p).toMatch(/empty title/);
    expect(p).toMatch(/empty teaching note/);
    expect(p).toMatch(/CEFR/);
  });
  it('real skill map has no problems', () => {
    expect(validateSkillMap(skillMapSeed)).toEqual([]);
  });
});

describe('validateCatalog', () => {
  it('accepts a clean catalog', () => {
    expect(validateCatalog(cat([item('a'), item('c', { slot: 'curio', rarity: 'rare' })]))).toEqual([]);
  });
  it('catches duplicate ids', () => {
    expect(validateCatalog(cat([item('a'), item('a')])).join()).toMatch(/Duplicate item id/);
  });
  it('catches bad slot and rarity', () => {
    const p = validateCatalog(cat([item('a', { slot: 'boots' as never, rarity: 'epic' as never })])).join();
    expect(p).toMatch(/invalid slot/);
    expect(p).toMatch(/invalid rarity/);
  });
  it('catches rank and price', () => {
    expect(validateCatalog(cat([item('a', { rankRequired: 0 })])).join()).toMatch(/rankRequired/);
    expect(validateCatalog(cat([item('a', { rankRequired: 21 })])).join()).toMatch(/rankRequired/);
    expect(validateCatalog(cat([item('a', { price: 0 })])).join()).toMatch(/price/);
  });
  it('catches missing svg and unknown perk', () => {
    expect(validateCatalog(cat([item('a', { svg: '' })])).join()).toMatch(/svg/);
    expect(validateCatalog(cat([item('a', { perk: { kind: 'magic' } as never })])).join()).toMatch(/perk kind/);
  });
  it('catches common curios', () => {
    expect(validateCatalog(cat([item('a', { slot: 'curio', rarity: 'uncommon' })])).join()).toMatch(/curio/);
  });
  it('real catalog has no problems', () => {
    expect(validateCatalog(itemCatalog)).toEqual([]);
  });
});
