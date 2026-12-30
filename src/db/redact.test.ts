import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { itemCatalog, skillMapSeed } from '../seed';
import fixtures from '../api/fixtures/exercises.json';
import { DEFAULT_MODELS } from '../domain/constants';
import { PolarDb } from './db';
import { exportAll, exportForReview, importAll } from './exportImport';
import { redact, REDACTED, redactText } from './redact';
import { ensureSeeded, updateSettings } from './seed';

const KEY = 'sk-ant-api03-Ab3_dEfGh1jKlMn0pQrStUvWxYz-0123456789AbCdEfGhIjKlMnOpQrStUvWxYz-AA';
const TOKEN = 'correct.horse.battery.staple';
/** Everything that must never leave the device, in one place: no file may match any of these. */
const FORBIDDEN = [KEY, KEY.slice(0, 20), KEY.slice(-20), 'sk-ant', 'apiKey', TOKEN];

let db: PolarDb;
beforeEach(() => {
  db = new PolarDb('test-' + crypto.randomUUID());
});
afterEach(async () => {
  db.close();
  await db.delete();
});

/** A database with the key in its own field and pasted into every kind of free text. */
async function populateWithLeaks() {
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { apiKey: KEY, detectiveName: KEY });
  const nodeId = skillMapSeed.nodes[0].id;
  await db.cards.add({
    id: crypto.randomUUID(), nodeId, shape: 'reading', prompt: `Q ${KEY}?`, reference: 'oui', passage: `x ${KEY}`,
    fsrs: { due: 1, stability: 1, difficulty: 1, elapsed_days: 0, scheduled_days: 0, learning_steps: 0, reps: 1, lapses: 0, state: 2, last_review: 1 },
    due: 1, createdAt: 1,
  });
  await db.attempts.add({
    id: crypto.randomUUID(), cardId: null, nodeId, sessionId: 's', source: 'session', shape: 'translate',
    answer: `Bonjour ${KEY} et ${TOKEN}`, verdict: 'minor', corrected: `(${KEY})`, errorTags: [], explanation: `"${KEY}"`, createdAt: 1,
  });
  await db.sessions.add({
    id: 's', kind: 'conversation', startedAt: 1, finishedAt: 2, cardIds: [], nodeId, focusTag: null, score: 0,
    xpEarned: 0, francsEarned: 0, note: `Note ${KEY}`,
  });
}

describe('nothing secret leaves the device', () => {
  it.each([
    ['the normal export', () => exportAll(db, 0, { known: [TOKEN] })],
    ['Export for review', () => exportForReview(db, 0, [TOKEN])],
  ])('%s holds no key, wherever it was typed', async (_name, make) => {
    await populateWithLeaks();
    const text = JSON.stringify(await make());
    for (const secret of FORBIDDEN) expect(text).not.toContain(secret);
    expect(text).toContain('Bonjour');
  });

  it('Export for review keeps every row, and all of its other text', async () => {
    await ensureSeeded(db, skillMapSeed, Date.now());
    await updateSettings(db, { apiKey: KEY, detectiveName: 'Maigret' });
    const file = await exportForReview(db, 0);
    expect(file.purpose).toBe('review');
    expect(file.tables.nodes).toEqual(await db.nodes.toArray());
    const { apiKey, ...rest } = (await db.settings.get('settings'))!;
    expect(apiKey).toBe(KEY);
    expect(file.tables.settings).toEqual([rest]);
  });

  it('a review file can be imported, and the import keeps this device\'s key', async () => {
    await populateWithLeaks();
    const file = JSON.parse(JSON.stringify(await exportForReview(db, 0)));
    await importAll(db, file);
    expect((await db.settings.get('settings'))!.apiKey).toBe(KEY);
    expect(await db.attempts.count()).toBe(1);
  });

  it('an old export that still holds a key never replaces this device\'s key', async () => {
    await ensureSeeded(db, skillMapSeed, Date.now());
    const old = JSON.parse(JSON.stringify(await exportAll(db, 0)));
    old.tables.settings[0].apiKey = 'sk-ant-someone-else';
    await importAll(db, old);
    expect((await db.settings.get('settings'))!.apiKey).toBe('');
    await updateSettings(db, { apiKey: KEY });
    await importAll(db, old);
    expect((await db.settings.get('settings'))!.apiKey).toBe(KEY);
  });
});

describe('redactText', () => {
  it.each([
    'sk-ant-abc', 'sk-proj-0a1b2c3d', 'SK-ANT-API03-XX', 'ghp_0123456789abcdefABCDEF0123456789abcd', 'AKIAIOSFODNN7EXAMPLE',
    'AIzaSyA-1234567890abcdefghijklmnopqrstu', 'Bearer abcdefgh.ijkl', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
    '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08', 'q7RkP2vX9sLm4TzB8nWc6HdY', 'QwErTyUiOpAsDfGhJkLzXcVbNmQwErTyUi',
  ])('strict removes %s', (secret) => {
    expect(redactText(`avant ${secret}, après`, { strict: true })).not.toContain(secret);
  });

  it('strict leaves ids, dates, model names and all of the app\'s own French alone', () => {
    const own = [
      crypto.randomUUID(), '2026-12-30', '2026-03-04T12:00:00.000Z', ...Object.values(DEFAULT_MODELS), 'claude-haiku-4-5-20251001',
      'Il est 15h30, train numéro 8471.', 'anticonstitutionnellement', JSON.stringify(fixtures), JSON.stringify(itemCatalog), JSON.stringify(skillMapSeed),
    ];
    for (const text of own) expect(redactText(text, { strict: true })).toBe(text);
  });

  it('drops secret fields at any depth and keeps numbers, nulls and lists', () => {
    expect(redact({ a: [{ api_key: 'x', authToken: 'y', n: 1 }], b: null, c: 'sk-ant-1' })).toEqual({ a: [{ n: 1 }], b: null, c: REDACTED });
  });
});
