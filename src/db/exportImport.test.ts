import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSettings } from '../domain/constants';
import { SCHEMA_VERSION, PolarDb } from './db';
import { exportAll, exportFileName, importAll, parseExport, readImportFile } from './exportImport';

let db: PolarDb;
beforeEach(() => {
  db = new PolarDb('test-' + crypto.randomUUID());
});
afterEach(async () => {
  db.close();
  await db.delete();
});

async function populate() {
  await db.nodes.bulkAdd([
    { id: 'n1', type: 'grammar', title: 'Être', cefr: 'A1', line: 'g', order: 0, prereqIds: [], teachingNote: 'x', manualStatus: null, manualAt: null },
    { id: 'n2', type: 'situation', title: 'Café', cefr: 'A2', line: 's', order: 1, prereqIds: ['n1'], teachingNote: 'y', canDo: 'I can order', manualStatus: 'mastered', manualAt: 99 },
  ]);
  await db.cards.add({
    id: 'c1', nodeId: 'n1', shape: 'reading', prompt: 'Q?', reference: 'oui', passage: 'Bonjour.',
    fsrs: { due: 1000, stability: 2.5, difficulty: 5.1, elapsed_days: 3, scheduled_days: 4, learning_steps: 0, reps: 3, lapses: 1, state: 2, last_review: 500 },
    due: 1000, createdAt: 400,
  });
  await db.attempts.add({
    id: 'a1', cardId: 'c1', nodeId: 'n1', sessionId: 's1', source: 'session', shape: 'translate',
    answer: 'je suis', verdict: 'minor', corrected: 'Je suis', errorTags: ['spelling and accents', 'word order'],
    explanation: 'Capital.', createdAt: 600,
  });
  await db.sessions.add({
    id: 's1', kind: 'lesson', startedAt: 300, finishedAt: null, cardIds: ['c1'], nodeId: 'n1',
    focusTag: 'verb conjugation', score: 0, xpEarned: 6, francsEarned: 0,
  });
  await db.rewards.bulkAdd([
    { id: 'r1', sessionId: 's1', currency: 'xp', reason: 'answer_minor', amount: 6, refId: null, createdAt: 601 },
    { id: 'r2', sessionId: null, currency: 'francs', reason: 'purchase', amount: -40, refId: 'item-x', createdAt: 700 },
  ]);
  await db.inventory.bulkAdd([
    { id: 'i1', itemId: 'item-x', source: 'shop', acquiredAt: 700, equippedSlot: 'hat' },
    { id: 'i2', itemId: 'item-y', source: 'parcel', acquiredAt: 710, equippedSlot: null },
  ]);
  await db.settings.add({ ...defaultSettings('2026-01-02'), apiKey: 'sk-test', detectiveName: 'Maigret' });
}

async function snapshot(d: PolarDb) {
  const f = await exportAll(d, 0);
  const sort = <T extends { id: string }>(r: T[]) => [...r].sort((a, b) => a.id.localeCompare(b.id));
  return Object.fromEntries(Object.entries(f.tables).map(([k, v]) => [k, sort(v as { id: string }[])]));
}

describe('export / import', () => {
  it('round trips every table through JSON', async () => {
    await populate();
    const before = await snapshot(db);
    const file = await exportAll(db, Date.UTC(2026, 2, 4, 12));
    expect(file.app).toBe('polar');
    expect(file.schemaVersion).toBe(SCHEMA_VERSION);
    expect(file.exportedAt).toBe('2026-03-04T12:00:00.000Z');

    const roundTripped = JSON.parse(JSON.stringify(file));
    await Promise.all(db.tables.map((t) => t.clear()));
    expect(await db.nodes.count()).toBe(0);

    await importAll(db, roundTripped);
    expect(await snapshot(db)).toEqual(before);
    expect((await db.cards.get('c1'))!.fsrs.last_review).toBe(500);
    expect((await db.rewards.get('r2'))!.amount).toBe(-40);
  });

  it('a bad file rejects and leaves existing data intact', async () => {
    await populate();
    const before = await snapshot(db);
    const good = JSON.parse(JSON.stringify(await exportAll(db, 0)));

    await expect(importAll(db, { app: 'other' })).rejects.toThrow(/not made by Polar/);
    const missing = JSON.parse(JSON.stringify(good));
    delete missing.tables.cards;
    await expect(importAll(db, missing)).rejects.toThrow(/missing the "cards"/);
    const notArray = JSON.parse(JSON.stringify(good));
    notArray.tables.rewards = {};
    await expect(importAll(db, notArray)).rejects.toThrow(/not a list/);
    const noId = JSON.parse(JSON.stringify(good));
    noId.tables.inventory[0].id = 5;
    await expect(importAll(db, noId)).rejects.toThrow(/no text id/);
    // Passes parsing but fails inside the transaction (duplicate key): must roll back.
    const dup = JSON.parse(JSON.stringify(good));
    dup.tables.sessions.push({ ...dup.tables.sessions[0] });
    await expect(importAll(db, dup)).rejects.toThrow();

    expect(await snapshot(db)).toEqual(before);
  });

  it('rejects a newer or missing schemaVersion', async () => {
    const file = JSON.parse(JSON.stringify(await exportAll(db, 0)));
    await expect(importAll(db, { ...file, schemaVersion: SCHEMA_VERSION + 1 })).rejects.toThrow(/newer version/);
    const noVersion = { ...file };
    delete noVersion.schemaVersion;
    expect(() => parseExport(noVersion)).toThrow(/schema version/);
  });

  it('names the file by local date', () => {
    expect(exportFileName(new Date(2026, 10, 5, 9).getTime())).toBe('polar-export-2026-11-05.json');
  });

  it('readImportFile explains invalid JSON', async () => {
    await expect(readImportFile(new File(['{nope'], 'x.json'))).rejects.toThrow(/not valid JSON/);
    expect(await readImportFile(new File(['{"a":1}'], 'x.json'))).toEqual({ a: 1 });
  });
});
