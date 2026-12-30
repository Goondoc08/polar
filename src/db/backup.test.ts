import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { skillMapSeed } from '../seed';
import { makeAttempt } from '../test/factories';
import { fakeReceiver, TOKEN } from '../test/fakeReceiver';
import {
  BACKUP_DEBOUNCE_MS, BACKUP_SETTINGS_KEY, createBackup, createSnapshot, describeStatus, normaliseBaseUrl, parseBackup, type Backup,
} from './backup';
import { PolarDb } from './db';
import { exportAll } from './exportImport';
import { ensureSeeded, updateSettings } from './seed';

const URL_ = 'https://nas.example.ts.net:18443';
const KEY = 'sk-ant-api03-Ab3dEfGh1jKlMn0pQrStUvWxYz';
let db: PolarDb;
let server: ReturnType<typeof fakeReceiver>;
let backup: Backup;
let stop: (() => void) | null = null;

async function newPhone() {
  localStorage.clear();
  db = new PolarDb('test-' + crypto.randomUUID());
  await ensureSeeded(db, skillMapSeed, Date.now());
  await updateSettings(db, { apiKey: KEY });
  backup = createBackup(db, skillMapSeed);
}
const answer = (text = 'Bonjour') => db.attempts.add(makeAttempt({ id: crypto.randomUUID(), answer: text }));
const posts = () => server.requests.filter((r) => r.startsWith('POST')).length;

beforeEach(async () => {
  server = fakeReceiver();
  await newPhone();
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  db.close();
});

describe('what is sent', () => {
  it('sends every table in the receiver\'s format, with no key and no token', async () => {
    await answer(`mon code ${KEY} ${TOKEN}`);
    await backup.connect(URL_, TOKEN);
    await backup.pushNow();
    const text = server.saved.at(-1)!;
    expect(JSON.parse(text)).toMatchObject({ format: 'halfedge-backup', formatVersion: 1, app: 'polar', schemaVersion: 1 });
    expect(JSON.parse(text).tables.nodes).toHaveLength(skillMapSeed.nodes.length);
    for (const secret of [KEY, 'sk-ant', 'apiKey', TOKEN]) expect(text).not.toContain(secret);
  });

  it('never sends an empty database', async () => {
    await backup.connect(URL_, TOKEN);
    expect(await backup.pushNow()).toEqual({ ok: true, skipped: 'empty' });
    expect(posts()).toBe(0);
  });

  it('does not send unchanged data twice on its own', async () => {
    await answer();
    await backup.connect(URL_, TOKEN);
    await vi.waitFor(() => expect(posts()).toBe(1));
    await vi.waitFor(() => expect(backup.getStatus().state).toBe('ok'));
    await backup.connect(URL_, TOKEN);
    await vi.waitFor(() => expect(backup.getStatus().state).toBe('ok'));
    expect(posts()).toBe(1);
  });
});

it('turning backup off while a push runs leaves nothing armed', async () => {
  await answer();
  await backup.connect(URL_, TOKEN);
  const pushing = backup.pushNow();
  backup.disconnect();
  await pushing;
  expect(backup.getStatus()).toMatchObject({ state: 'unconfigured', lastSuccessAt: null });
});

describe('when it runs', () => {
  it('backs up by itself after a change and a quiet spell', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'], shouldAdvanceTime: true });
    await answer();
    await backup.connect(URL_, TOKEN);
    await vi.waitFor(() => expect(posts()).toBe(1));
    await vi.waitFor(() => expect(backup.getStatus().state).toBe('ok'));
    stop = backup.start();
    await answer('Merci');
    expect(backup.getStatus().state).toBe('pending');
    expect(posts()).toBe(1);
    await vi.advanceTimersByTimeAsync(BACKUP_DEBOUNCE_MS + 100);
    await vi.waitFor(() => expect(posts()).toBe(2));
    expect(server.saved.at(-1)).toContain('Merci');
  });

  it('keeps quiet about an unreachable server and sends once it is back', async () => {
    await answer();
    await backup.connect(URL_, TOKEN);
    await vi.waitFor(() => expect(posts()).toBe(1));
    await answer('Merci');
    server.fault = 'down';
    expect((await backup.pushNow()).ok).toBe(false);
    expect(backup.getStatus().state).toBe('waiting');
    expect(describeStatus(backup.getStatus(), Date.now())).toMatch(/^Last backed up just now.*try again by itself\.$/);
    stop = backup.start();
    server.fault = null;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(server.saved.at(-1)).toContain('Merci'));
    await vi.waitFor(() => expect(backup.getStatus().state).toBe('ok'));
  });

  it('stops and says so when the token is rejected later', async () => {
    await answer();
    await backup.connect(URL_, TOKEN);
    await vi.waitFor(() => expect(backup.getStatus().state).toBe('ok'));
    server.fault = 401;
    await backup.pushNow();
    expect(backup.getStatus()).toMatchObject({ state: 'error', lastError: { httpStatus: 401, retryable: false } });
    expect(describeStatus(backup.getStatus(), Date.now())).toContain('rejected the token');
  });

  it('saves nothing when the first connection fails', async () => {
    await expect(backup.connect(URL_, 'wrong-token-0123456789')).rejects.toThrow(/rejected the token/);
    expect(localStorage.getItem(BACKUP_SETTINGS_KEY)).toBeNull();
    server.fault = 'down';
    await expect(backup.connect(URL_, TOKEN)).rejects.toThrow(/Tailscale/);
    expect(backup.getStatus().state).toBe('unconfigured');
  });
});

describe('a new phone', () => {
  async function backUpOldPhone() {
    await answer('Vieux téléphone');
    await db.nodes.update(skillMapSeed.nodes[0].id, { manualStatus: 'mastered', manualAt: 5 });
    await updateSettings(db, { detectiveName: 'Maigret', placementDone: true });
    await backup.connect(URL_, TOKEN);
    await vi.waitFor(() => expect(posts()).toBe(1));
    await vi.waitFor(() => expect(backup.getStatus().state).toBe('ok'));
    const tables = (await exportAll(db, 0)).tables;
    db.close();
    return tables;
  }

  it('never replaces the backup already there on its own', async () => {
    await backUpOldPhone();
    await newPhone();
    await answer('Nouveau');
    expect((await backup.connect(URL_, TOKEN)).existing).toBe('2026-12-01T10:00:00.000Z');
    expect(backup.getStatus()).toMatchObject({ state: 'error', lastError: { code: 'server_has_backup' } });
    expect(posts()).toBe(1);
    expect((await backup.pushNow()).ok).toBe(true);
    expect(posts()).toBe(2);
  });

  it('restores everything, and keeps this phone\'s API key', async () => {
    const before = await backUpOldPhone();
    await newPhone();
    await updateSettings(db, { apiKey: 'sk-ant-new-phone' });
    await backup.connect(URL_, TOKEN);
    await backup.restore(await backup.fetchLatest());
    expect((await exportAll(db, 0)).tables).toEqual(before);
    expect((await db.settings.get('settings'))!.apiKey).toBe('sk-ant-new-phone');
  });

  it('a damaged or foreign backup changes nothing', async () => {
    await answer('Précieux');
    const good = JSON.stringify(await createSnapshot(db, 0));
    const foreign = good.replace('"app":"polar"', '"app":"nam-fit"');
    for (const bad of ['{', '{}', foreign, good.replace('"attempts":', '"x":')]) {
      expect(() => parseBackup(bad)).toThrow();
      server.saved = [bad];
      await expect(backup.connect(URL_, TOKEN).then(() => backup.fetchLatest())).rejects.toThrow();
    }
    expect((await db.attempts.toArray())[0].answer).toBe('Précieux');
  });
});

it('takes only a plain https address', () => {
  expect(normaliseBaseUrl(' https://nas.example:18443/ ')).toBe('https://nas.example:18443');
  for (const bad of ['nas', 'http://nas.example', 'https://u:p@nas.example', 'https://nas.example/?a=1']) {
    expect(() => normaliseBaseUrl(bad)).toThrow();
  }
});
