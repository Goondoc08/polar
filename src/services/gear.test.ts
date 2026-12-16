import { describe, expect, it } from 'vitest';
import { REWARDS } from '../domain/constants';
import { cycleIndexFor } from '../domain/cycle';
import { shopStock } from '../domain/shop';
import type { CatalogItem, GearSlot, Perk, Rarity } from '../domain/types';
import { makeDb, T0 } from '../test/serviceHarness';
import { buyItem, equipItem, equippedItems, equippedPerks, openParcel, unequipItem } from './gear';
import { addReward } from './rewards';
import { loadSnapshot } from './snapshot';

function item(id: string, slot: GearSlot, price: number, perk: Perk, rankRequired = 1, rarity: Rarity = 'common'): CatalogItem {
  return { id, name: id, slot, rarity, rankRequired, price, perk, description: '', svg: 'x.svg' };
}
const hatA = item('hatA', 'hat', 50, { kind: 'trait', trait: 'logic', currency: 'xp', percent: 10 });
const hatB = item('hatB', 'hat', 40, { kind: 'trait', trait: 'lexicon', currency: 'francs', percent: 15 });
const coat = item('coat', 'coat', 30, { kind: 'streakWard' });
const lucky = item('lucky', 'tool', 10, { kind: 'lucky', percent: 50 }, 10, 'rare');
const curio = item('curio', 'curio', 20, { kind: 'cleanSweep', bonusXp: 30 }, 1, 'rare');
const small = [hatA, hatB, coat, lucky, curio];

const fund = (db: Awaited<ReturnType<typeof makeDb>>, francs: number, xp = 0) =>
  Promise.all([
    addReward(db, { sessionId: null, currency: 'francs', reason: 'session_complete', amount: francs, refId: null, createdAt: T0 }),
    xp ? addReward(db, { sessionId: null, currency: 'xp', reason: 'answer_correct', amount: xp, refId: null, createdAt: T0 }) : null,
  ]);

describe('equippedItems', () => {
  const row = (id: string, itemId: string, equippedSlot: GearSlot | null, acquiredAt: number) => ({
    id, itemId, source: 'shop' as const, acquiredAt, equippedSlot,
  });
  it('places an item by the catalog slot, not the stored one', () => {
    const out = equippedItems([row('r1', 'hatA', 'coat', 1)], small);
    expect(out.hat?.id).toBe('hatA');
    expect(out.coat).toBeNull();
  });
  it('keeps the most recently acquired when two rows claim one slot', () => {
    const rows = [row('r2', 'hatB', 'hat', 20), row('r1', 'hatA', 'hat', 10)];
    expect(equippedItems(rows, small).hat?.id).toBe('hatB');
    expect(equippedItems([...rows].reverse(), small).hat?.id).toBe('hatB');
  });
  it('ignores unequipped rows and unknown items', () => {
    const out = equippedItems([row('r1', 'hatA', null, 1), row('r2', 'ghost', 'hat', 2)], small);
    expect(out.hat).toBeNull();
  });
});

describe('buyItem', () => {
  it('buys: writes a negative franc reward and an inventory row', async () => {
    const db = await makeDb();
    await fund(db, 100);
    const row = await buyItem(db, 'hatA', T0, small);
    expect(row).toMatchObject({ itemId: 'hatA', source: 'shop', equippedSlot: null, acquiredAt: T0 });
    expect(await db.inventory.count()).toBe(1);
    const purchase = (await db.rewards.where('reason').equals('purchase').toArray())[0];
    expect(purchase).toMatchObject({ currency: 'francs', amount: -50, refId: 'hatA' });
    const snap = await loadSnapshot(db, T0);
    expect(snap.francs).toBe(50);
    expect(snap.ownedItemIds.has('hatA')).toBe(true);
  });

  it('refuses an unknown item, a second purchase, low rank, low funds and out-of-stock items', async () => {
    const db = await makeDb();
    await fund(db, 80);
    await expect(buyItem(db, 'nope', T0, small)).rejects.toThrow(/catalog/);
    await buyItem(db, 'hatB', T0, small);
    await expect(buyItem(db, 'hatB', T0, small)).rejects.toThrow(/already own/);
    await expect(buyItem(db, 'lucky', T0, small)).rejects.toThrow(/rank 10/);
    await expect(buyItem(db, 'hatA', T0, small)).rejects.toThrow(/Not enough francs/);
    expect(await db.inventory.count()).toBe(1);

    const many = Array.from({ length: 12 }, (_, i) => item(`m${i}`, 'hat', 5, { kind: 'streakWard' }));
    const cycle = cycleIndexFor(T0, (await db.settings.get('settings'))!.cycleAnchor, 6);
    const stocked = new Set(shopStock(many, cycle).map((i) => i.id));
    const missing = many.find((i) => !stocked.has(i.id))!;
    await expect(buyItem(db, missing.id, T0, many)).rejects.toThrow(/not in the shop/);
    const here = many.find((i) => stocked.has(i.id))!;
    await expect(buyItem(db, here.id, T0, many)).resolves.toBeTruthy();
  });
});

describe('equip', () => {
  it('swaps within a slot and leaves other slots alone', async () => {
    const db = await makeDb();
    await fund(db, 500);
    const a = await buyItem(db, 'hatA', T0, small);
    const b = await buyItem(db, 'hatB', T0, small);
    const c = await buyItem(db, 'coat', T0, small);
    await equipItem(db, a.id, small);
    await equipItem(db, c.id, small);
    let inv = await db.inventory.toArray();
    expect(equippedItems(inv, small).hat?.id).toBe('hatA');
    await equipItem(db, b.id, small);
    inv = await db.inventory.toArray();
    const eq = equippedItems(inv, small);
    expect(eq.hat?.id).toBe('hatB');
    expect(eq.coat?.id).toBe('coat');
    expect(inv.find((r) => r.id === a.id)!.equippedSlot).toBeNull();
    expect(equippedPerks(inv, small)).toHaveLength(2);
    await unequipItem(db, b.id);
    expect(equippedItems(await db.inventory.toArray(), small).hat).toBeNull();
    await expect(equipItem(db, 'missing', small)).rejects.toThrow();
  });

  it('skips unknown item ids', () => {
    const rows = [{ id: 'r', itemId: 'ghost', source: 'shop' as const, acquiredAt: 0, equippedSlot: 'hat' as const }];
    expect(equippedItems(rows, small).hat).toBeNull();
    expect(equippedPerks(rows, small)).toEqual([]);
  });
});

describe('openParcel', () => {
  const parcel = (db: Awaited<ReturnType<typeof makeDb>>) =>
    addReward(db, { sessionId: null, currency: 'parcel', reason: 'rank_up', amount: 1, refId: '2', createdAt: T0 });

  it('throws without a parcel', async () => {
    const db = await makeDb();
    await expect(openParcel(db, T0, Math.random, small)).rejects.toThrow(/no parcels/);
  });

  it('gives an item the learner can wear and spends the parcel', async () => {
    const db = await makeDb();
    await parcel(db);
    const got = await openParcel(db, T0, () => 0, small);
    expect(got.item).not.toBeNull();
    expect(got.item!.rankRequired).toBeLessThanOrEqual(1);
    expect(got.francs).toBe(0);
    const inv = await db.inventory.toArray();
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ itemId: got.item!.id, source: 'parcel', equippedSlot: null });
    const opened = await db.rewards.where('reason').equals('parcel_opened').toArray();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ currency: 'parcel', amount: -1, refId: got.item!.id });
    expect((await loadSnapshot(db, T0)).parcels).toBe(0);
  });

  it('pays francs when nothing new is left', async () => {
    const db = await makeDb();
    const one = [hatA];
    await db.inventory.add({ id: 'x', itemId: 'hatA', source: 'shop', acquiredAt: T0, equippedSlot: null });
    await parcel(db);
    const got = await openParcel(db, T0, Math.random, one);
    expect(got).toEqual({ item: null, francs: REWARDS.parcelDuplicate.francs });
    expect(await db.inventory.count()).toBe(1);
    const dup = await db.rewards.where('reason').equals('parcel_duplicate').toArray();
    expect(dup[0]).toMatchObject({ currency: 'francs', amount: REWARDS.parcelDuplicate.francs });
    const opened = await db.rewards.where('reason').equals('parcel_opened').toArray();
    expect(opened[0].refId).toBeNull();
    expect((await loadSnapshot(db, T0)).parcels).toBe(0);
  });

  it('uses the equipped Lucky perk', async () => {
    const db = await makeDb();
    await fund(db, 0, 0);
    const pool = [item('c1', 'hat', 1, { kind: 'streakWard' }), item('r1', 'coat', 1, { kind: 'streakWard' }, 1, 'rare'), lucky];
    pool[2] = { ...lucky, rankRequired: 1 };
    await db.inventory.add({ id: 'l', itemId: 'lucky', source: 'shop', acquiredAt: T0, equippedSlot: 'tool' });
    await parcel(db);
    // Pool weights: c1 60, r1 10 x 1.5 = 15 (lucky is owned). rand just above 60/75 picks r1 only with Lucky.
    const got = await openParcel(db, T0, () => 0.81, pool);
    expect(got.item?.id).toBe('r1');
  });
});
