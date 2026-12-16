import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SkillMapSeed } from '../domain/types';
import { PolarDb } from './db';
import { ensureSeeded, getSettings, updateSettings } from './seed';

let db: PolarDb;
beforeEach(() => {
  db = new PolarDb('test-' + crypto.randomUUID());
});
afterEach(async () => {
  db.close();
  await db.delete();
});

function seed(titles: Record<string, string>): SkillMapSeed {
  return {
    version: 1,
    lines: [{ id: 'g', name: 'Grammar', type: 'grammar' }],
    nodes: Object.entries(titles).map(([id, title]) => ({
      id,
      type: 'grammar' as const,
      title,
      cefr: 'A1' as const,
      line: 'g',
      prereqIds: [],
      teachingNote: 'n',
    })),
  };
}

describe('ensureSeeded', () => {
  it('loads nodes in order and creates default settings', async () => {
    const now = new Date(2026, 4, 7, 15, 0).getTime();
    await ensureSeeded(db, seed({ a: 'A', b: 'B' }), now);
    const sorted = (await db.nodes.toArray()).sort((x, y) => x.order - y.order);
    expect(sorted.map((n) => [n.id, n.order, n.manualStatus, n.manualAt])).toEqual([
      ['a', 0, null, null],
      ['b', 1, null, null],
    ]);
    const s = await getSettings(db);
    expect(s.cycleAnchor).toBe('2026-05-07');
    expect(s.sessionLength).toBe(6);
  });

  it('second run updates titles, keeps manual status, drops removed nodes, keeps settings', async () => {
    await ensureSeeded(db, seed({ a: 'A', b: 'B', c: 'C' }), Date.UTC(2026, 0, 10, 12));
    await db.nodes.update('b', { manualStatus: 'mastered', manualAt: 12345 });
    await updateSettings(db, { detectiveName: 'Clouseau', cycleTarget: 9 });

    await ensureSeeded(db, seed({ c: 'C2', b: 'B2' }), Date.UTC(2027, 5, 1, 12));
    const nodes = await db.nodes.toArray();
    expect(nodes.map((n) => n.id).sort()).toEqual(['b', 'c']);
    const b = nodes.find((n) => n.id === 'b')!;
    const c = nodes.find((n) => n.id === 'c')!;
    expect(b.title).toBe('B2');
    expect(b.order).toBe(1);
    expect(b.manualStatus).toBe('mastered');
    expect(b.manualAt).toBe(12345);
    expect(c.title).toBe('C2');
    expect(c.order).toBe(0);
    expect(c.manualStatus).toBeNull();

    const s = await getSettings(db);
    expect(s.detectiveName).toBe('Clouseau');
    expect(s.cycleTarget).toBe(9);
    expect(s.cycleAnchor).toMatch(/^2026-01-/);
  });
});

describe('settings', () => {
  it('getSettings creates defaults; updateSettings merges', async () => {
    expect(await db.settings.count()).toBe(0);
    const s = await getSettings(db);
    expect(s.id).toBe('settings');
    const u = await updateSettings(db, { demoMode: true, models: { generation: 'g', grading: 'h' } });
    expect(u.demoMode).toBe(true);
    expect(u.models.grading).toBe('h');
    expect((await getSettings(db)).demoMode).toBe(true);
    expect(await db.settings.count()).toBe(1);
  });
});
