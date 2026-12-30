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

  it('round trips a conversation session with its note and card-less attempts', async () => {
    await populate();
    await db.sessions.add({
      id: 'cv1', kind: 'conversation', startedAt: 800, finishedAt: 900, cardIds: [], nodeId: 'n2',
      focusTag: null, score: 1, xpEarned: 10, francsEarned: 21, note: 'Good start. Watch the accents.',
    });
    await db.attempts.add({
      id: 'a2', cardId: null, nodeId: 'n2', sessionId: 'cv1', source: 'conversation', shape: 'situation',
      answer: 'un cafe', verdict: 'minor', corrected: 'un café', errorTags: ['spelling and accents'],
      explanation: 'Accent.', createdAt: 810,
    });
    const before = await snapshot(db);
    const file = JSON.parse(JSON.stringify(await exportAll(db, 0)));
    await Promise.all(db.tables.map((t) => t.clear()));
    await importAll(db, file);
    expect(await snapshot(db)).toEqual(before);
    expect((await db.sessions.get('cv1'))!.note).toBe('Good start. Watch the accents.');
    expect((await db.attempts.get('a2'))!.cardId).toBeNull();
    // A session without a note stays valid, and a note that is not text is rejected.
    expect((await db.sessions.get('s1'))!.note).toBeUndefined();
    const bad = JSON.parse(JSON.stringify(file));
    bad.tables.sessions.find((s: { id: string }) => s.id === 'cv1').note = 7;
    expect(() => parseExport(bad)).toThrow(/"note"/);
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

  it('rejects a bad schemaVersion and malformed rows', async () => {
    await populate();
    const good = JSON.parse(JSON.stringify(await exportAll(db, 0)));
    const bad = (mutate: (f: any) => void) => {
      const f = JSON.parse(JSON.stringify(good));
      mutate(f);
      return f;
    };
    for (const v of [0, -1, 1.5, '1']) {
      expect(() => parseExport(bad((f) => (f.schemaVersion = v)))).toThrow(/schema version/);
    }
    const cases: Array<[string, (f: any) => void, RegExp]> = [
      ['no settings row', (f) => (f.tables.settings = []), /settings/],
      ['two settings rows', (f) => f.tables.settings.push({ ...f.tables.settings[0] }), /settings/],
      ['wrong settings id', (f) => (f.tables.settings[0].id = 'other'), /settings/],
      ['node without title', (f) => delete f.tables.nodes[0].title, /"nodes".*"title"/],
      ['node type', (f) => (f.tables.nodes[0].type = 3), /"nodes".*"type"/],
      ['card without prompt', (f) => delete f.tables.cards[0].prompt, /"cards".*"prompt"/],
      ['card fsrs', (f) => (f.tables.cards[0].fsrs = 'x'), /"cards".*"fsrs"/],
      ['card due', (f) => (f.tables.cards[0].due = 'soon'), /"cards".*"due"/],
      ['card nodeId', (f) => delete f.tables.cards[0].nodeId, /"cards".*"nodeId"/],
      ['session cardIds', (f) => (f.tables.sessions[0].cardIds = 'c1'), /"sessions".*"cardIds"/],
      ['session kind', (f) => delete f.tables.sessions[0].kind, /"sessions".*"kind"/],
      ['attempt verdict', (f) => delete f.tables.attempts[0].verdict, /"attempts".*"verdict"/],
      ['attempt errorTags', (f) => (f.tables.attempts[0].errorTags = null), /"attempts".*"errorTags"/],
      ['attempt sessionId', (f) => delete f.tables.attempts[0].sessionId, /"attempts".*"sessionId"/],
      ['reward amount', (f) => (f.tables.rewards[0].amount = '5'), /"rewards".*"amount"/],
      ['reward currency', (f) => delete f.tables.rewards[0].currency, /"rewards".*"currency"/],
      ['inventory itemId', (f) => delete f.tables.inventory[0].itemId, /"inventory".*"itemId"/],
      ['inventory equippedSlot', (f) => (f.tables.inventory[0].equippedSlot = 'head'), /"inventory".*"equippedSlot"/],
    ];
    for (const [label, mutate, re] of cases) {
      expect(() => parseExport(bad(mutate)), label).toThrow(re);
    }
  });

  it('merges imported settings over the defaults', async () => {
    await populate();
    const file = JSON.parse(JSON.stringify(await exportAll(db, 0)));
    file.tables.settings = [{ id: 'settings', detectiveName: 'Maigret', models: { generation: 'g-model' } }];
    const parsed = parseExport(file);
    const row = parsed.tables.settings[0];
    expect(row.detectiveName).toBe('Maigret');
    expect(row.models).toEqual({ generation: 'g-model', grading: defaultSettings('2026-01-01').models.grading });
    expect(row.sessionLength).toBe(defaultSettings('2026-01-01').sessionLength);
    expect(row.placementDone).toBe(false);

    await importAll(db, file);
    expect((await db.settings.get('settings'))!.cycleLength).toBe(defaultSettings('2026-01-01').cycleLength);
  });

  it('replaces settings the app could not run with, and keeps the good ones', async () => {
    await populate();
    const file = JSON.parse(JSON.stringify(await exportAll(db, 1)));
    Object.assign(file.tables.settings[0], {
      sessionLength: 0, cycleLength: '3', cycleTarget: null, cycleAnchor: 'soon', voice: 5, models: { generation: '', grading: 'g' }, detectiveName: 'Maigret',
    });
    const d = defaultSettings('2026-06-01');
    const s = parseExport(file).tables.settings[0];
    expect(s).toMatchObject({
      sessionLength: d.sessionLength, cycleLength: d.cycleLength, cycleTarget: d.cycleTarget, voice: d.voice,
      models: { generation: d.models.generation, grading: 'g' }, detectiveName: 'Maigret',
    });
    expect(s.cycleAnchor).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('one card with a broken schedule does not cost the whole file: it starts its schedule again', async () => {
    await populate();
    await db.cards.update('c1', { 'fsrs.stability': Number.NaN });
    const file = parseExport(JSON.parse(JSON.stringify(await exportAll(db, 1))));
    expect(file.tables.cards[0]).toMatchObject({ id: 'c1', prompt: 'Q?', fsrs: { reps: 0, last_review: null } });
  });

  it('names the file by local date', () => {
    expect(exportFileName(new Date(2026, 10, 5, 9).getTime())).toBe('polar-export-2026-11-05.json');
  });

  it('readImportFile explains invalid JSON', async () => {
    await expect(readImportFile(new File(['{nope'], 'x.json'))).rejects.toThrow(/not valid JSON/);
    expect(await readImportFile(new File(['{"a":1}'], 'x.json'))).toEqual({ a: 1 });
  });
});
