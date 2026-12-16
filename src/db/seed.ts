import { defaultSettings } from '../domain/constants';
import type { Settings, SkillMapSeed, SkillNode } from '../domain/types';
import type { PolarDb } from './db';

function localDateString(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Load the seed into the db. Idempotent; safe to run on every app start. */
export async function ensureSeeded(db: PolarDb, seed: SkillMapSeed, now: number): Promise<void> {
  await db.transaction('rw', db.nodes, db.settings, async () => {
    const existing = new Map((await db.nodes.toArray()).map((n) => [n.id, n]));
    const seedIds = new Set(seed.nodes.map((n) => n.id));

    const rows: SkillNode[] = seed.nodes.map((n, order) => {
      const old = existing.get(n.id);
      return {
        ...n,
        prereqIds: [...n.prereqIds],
        order,
        manualStatus: old?.manualStatus ?? null,
        manualAt: old?.manualAt ?? null,
      };
    });
    await db.nodes.bulkPut(rows);

    const stale = [...existing.keys()].filter((id) => !seedIds.has(id));
    if (stale.length) await db.nodes.bulkDelete(stale);

    if (!(await db.settings.get('settings'))) {
      await db.settings.add(defaultSettings(localDateString(now)));
    }
  });
}

export async function getSettings(db: PolarDb): Promise<Settings> {
  return db.transaction('rw', db.settings, async () => {
    const row = await db.settings.get('settings');
    if (row) return row;
    const fresh = defaultSettings(localDateString(Date.now()));
    await db.settings.add(fresh);
    return fresh;
  });
}

export async function updateSettings(db: PolarDb, patch: Partial<Omit<Settings, 'id'>>): Promise<Settings> {
  return db.transaction('rw', db.settings, async () => {
    const current = await getSettings(db);
    const next: Settings = { ...current, ...patch, id: 'settings' };
    await db.settings.put(next);
    return next;
  });
}
