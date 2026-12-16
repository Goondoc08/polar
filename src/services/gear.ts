import type { PolarDb } from '../db/db';
import { getSettings } from '../db/seed';
import { REWARDS } from '../domain/constants';
import { cycleIndexFor } from '../domain/cycle';
import { luckyPercent } from '../domain/perks';
import { rollParcel } from '../domain/parcels';
import { francBalance, parcelCount, rankForXp, totalXp } from '../domain/progression';
import { shopStock } from '../domain/shop';
import { GEAR_SLOTS } from '../domain/types';
import type { CatalogItem, GearSlot, InventoryRow, Perk } from '../domain/types';
import { itemCatalog } from '../seed';

export function equippedItems(
  inventory: InventoryRow[],
  catalog: CatalogItem[] = itemCatalog.items,
): Record<GearSlot, CatalogItem | null> {
  const byId = new Map(catalog.map((i) => [i.id, i]));
  const out = Object.fromEntries(GEAR_SLOTS.map((s) => [s, null])) as Record<GearSlot, CatalogItem | null>;
  // The catalog decides which slot an item fills, not the stored row. If two rows claim one
  // slot, the most recently acquired wins.
  const worn = inventory
    .filter((r) => r.equippedSlot)
    .sort((a, b) => a.acquiredAt - b.acquiredAt || a.id.localeCompare(b.id));
  for (const row of worn) {
    const item = byId.get(row.itemId);
    if (item) out[item.slot] = item;
  }
  return out;
}

export function equippedPerks(inventory: InventoryRow[], catalog: CatalogItem[] = itemCatalog.items): Perk[] {
  return Object.values(equippedItems(inventory, catalog))
    .filter((i): i is CatalogItem => i !== null)
    .map((i) => i.perk);
}

export async function buyItem(
  db: PolarDb,
  itemId: string,
  now: number,
  catalog: CatalogItem[] = itemCatalog.items,
): Promise<InventoryRow> {
  await getSettings(db);
  return db.transaction('rw', [db.rewards, db.inventory, db.settings], async () => {
    const item = catalog.find((i) => i.id === itemId);
    if (!item) throw new Error('That item is not in the catalog.');
    const [inventory, rewards, settings] = await Promise.all([
      db.inventory.toArray(),
      db.rewards.toArray(),
      db.settings.get('settings'),
    ]);
    if (inventory.some((r) => r.itemId === itemId)) throw new Error('You already own that item.');
    const rank = rankForXp(totalXp(rewards)).rank;
    if (rank < item.rankRequired) throw new Error(`You need rank ${item.rankRequired} to buy that.`);
    const cycle = cycleIndexFor(now, settings!.cycleAnchor, settings!.cycleLength);
    if (!shopStock(catalog, cycle).some((i) => i.id === itemId)) {
      throw new Error('That item is not in the shop this cycle.');
    }
    if (francBalance(rewards) < item.price) throw new Error('Not enough francs.');

    await db.rewards.add({
      id: crypto.randomUUID(),
      sessionId: null,
      currency: 'francs',
      reason: 'purchase',
      amount: -item.price,
      refId: itemId,
      createdAt: now,
    });
    const row: InventoryRow = {
      id: crypto.randomUUID(),
      itemId,
      source: 'shop',
      acquiredAt: now,
      equippedSlot: null,
    };
    await db.inventory.add(row);
    return row;
  });
}

export async function equipItem(
  db: PolarDb,
  inventoryId: string,
  catalog: CatalogItem[] = itemCatalog.items,
): Promise<void> {
  await db.transaction('rw', db.inventory, async () => {
    const row = await db.inventory.get(inventoryId);
    if (!row) throw new Error('You do not own that item.');
    const item = catalog.find((i) => i.id === row.itemId);
    if (!item) throw new Error('That item is not in the catalog.');
    const others = await db.inventory.filter((r) => r.equippedSlot === item.slot && r.id !== row.id).toArray();
    for (const o of others) await db.inventory.update(o.id, { equippedSlot: null });
    await db.inventory.update(row.id, { equippedSlot: item.slot });
  });
}

export async function unequipItem(db: PolarDb, inventoryId: string): Promise<void> {
  await db.inventory.update(inventoryId, { equippedSlot: null });
}

export async function openParcel(
  db: PolarDb,
  now: number,
  rand: () => number = Math.random,
  catalog: CatalogItem[] = itemCatalog.items,
): Promise<{ item: CatalogItem | null; francs: number }> {
  return db.transaction('rw', [db.rewards, db.inventory], async () => {
    const [rewards, inventory] = await Promise.all([db.rewards.toArray(), db.inventory.toArray()]);
    if (parcelCount(rewards) < 1) throw new Error('You have no parcels to open.');
    const rank = rankForXp(totalXp(rewards)).rank;
    const owned = new Set(inventory.map((r) => r.itemId));
    const item = rollParcel(catalog, owned, rank, luckyPercent(equippedPerks(inventory, catalog)), rand);

    await db.rewards.add({
      id: crypto.randomUUID(),
      sessionId: null,
      currency: 'parcel',
      reason: 'parcel_opened',
      amount: -1,
      refId: item?.id ?? null,
      createdAt: now,
    });
    if (item) {
      await db.inventory.add({
        id: crypto.randomUUID(),
        itemId: item.id,
        source: 'parcel',
        acquiredAt: now,
        equippedSlot: null,
      });
      return { item, francs: 0 };
    }
    const francs = REWARDS.parcelDuplicate.francs;
    await db.rewards.add({
      id: crypto.randomUUID(),
      sessionId: null,
      currency: 'francs',
      reason: 'parcel_duplicate',
      amount: francs,
      refId: null,
      createdAt: now,
    });
    return { item: null, francs };
  });
}
