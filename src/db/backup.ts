// Automatic backup to Nicholas's backup-receiver (tailnet only). Ported from the client in NAM Fit,
// itself a copy of backup-receiver/client/src/db/backup.ts: same "halfedge-backup" file, same rules.
//
// - The file never holds a secret. It is built by exportAll, which drops the API key; the server
//   address and token live in localStorage, outside the database, and are cut out of any text.
// - A push follows a change after a quiet spell, and runs at least daily while the app is used.
// - An unreachable server is normal (no Tailscale, no network): it is retried quietly. An answer
//   that will not fix itself (a rejected token) pauses backups until the learner acts.
// - A device that has never pushed asks the server first and never replaces a backup already there.
//   A database with no progress in it is never pushed.
// - Unchanged data is not sent again, so it does not push older versions out of the server's 30.

import Dexie from 'dexie';
import type { SkillMapSeed } from '../domain/types';
import { SCHEMA_VERSION, type PolarDb } from './db';
import { exportAll, importAll, parseExport, type ExportFile } from './exportImport';
import { ensureSeeded } from './seed';

export const BACKUP_APP = 'polar';
export const DEFAULT_BACKUP_URL = 'https://nasferatu.tail9e1138.ts.net:18443';
const FORMAT = 'halfedge-backup';
const FORMAT_VERSION = 1;
const PREFIX = `halfedge-backup:${BACKUP_APP}`;
export const BACKUP_SETTINGS_KEY = `${PREFIX}:settings`;
export const BACKUP_STATUS_KEY = `${PREFIX}:status`;

export const BACKUP_DEBOUNCE_MS = 2 * 60_000;
const MAX_WAIT_MS = 10 * 60_000;
const DAILY_MS = 24 * 60 * 60_000;
const CHECK_MS = 15 * 60_000;
const LAUNCH_DELAY_MS = 3_000;
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 30 * 60_000;
const TIMEOUT_MS = 60_000;
const MAX_BYTES = 20 * 1024 * 1024;

export interface BackupSettings {
  baseUrl: string;
  token: string;
}

export interface BackupProblem {
  code: string;
  message: string;
  httpStatus: number | null;
  retryable: boolean;
}

interface Persisted {
  lastSuccessAt: string | null;
  lastError: BackupProblem | null;
  dirty: boolean;
  /** This device may push without asking: it has pushed, restored, or found the server empty. */
  seeded: boolean;
  /** Digest of the data last pushed. */
  digest: string | null;
}

export interface BackupStatus extends Omit<Persisted, 'seeded' | 'digest'> {
  state: 'unconfigured' | 'pushing' | 'error' | 'waiting' | 'pending' | 'ok' | 'idle';
}

export type PushResult =
  | { ok: true; skipped?: 'up_to_date' | 'empty' }
  | { ok: false; skipped?: 'unconfigured' | 'blocked'; error?: BackupProblem };

export interface FetchedBackup {
  file: ExportFile;
  savedAt: string | null;
}

const EMPTY: Persisted = { lastSuccessAt: null, lastError: null, dirty: false, seeded: false, digest: null };

export class BackupError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus: number | null = null,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

function problemOf(err: unknown): BackupProblem {
  if (err instanceof BackupError) {
    return { code: err.code, message: err.message, httpStatus: err.httpStatus, retryable: err.retryable };
  }
  // Something on this device (a storage hiccup): worth another try, and never shown as the server's fault.
  return { code: 'client_error', message: err instanceof Error ? err.message : String(err), httpStatus: null, retryable: true };
}

export function normaliseBaseUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new BackupError('invalid_url', 'That server address is not a valid URL.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new BackupError('invalid_url', 'The server address must start with https://.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new BackupError('invalid_url', 'The server address must not hold a login, a query or a fragment.');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

function validToken(input: string): string {
  const token = input.trim();
  if (!/^[\x21-\x7e]{16,512}$/.test(token)) {
    throw new BackupError('invalid_token', 'The token must be 16 to 512 characters, with no spaces.');
  }
  return token;
}

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Full or blocked storage: backups carry on in memory.
  }
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

async function digestOf(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function backupSettings(): BackupSettings | null {
  const s = readJson<Partial<BackupSettings>>(BACKUP_SETTINGS_KEY);
  if (typeof s?.baseUrl !== 'string' || typeof s.token !== 'string') return null;
  return { baseUrl: s.baseUrl, token: s.token };
}

/** Secrets that must be cut out of anything leaving the device, beside the API key. */
export function backupSecrets(): string[] {
  const s = backupSettings();
  return s ? [s.token] : [];
}

/** True once there is something to lose: an answer, a reward, a session, an item or a mastered stop. */
async function hasProgress(db: PolarDb): Promise<boolean> {
  const counts = await Promise.all([
    db.attempts.count(),
    db.rewards.count(),
    db.inventory.count(),
    db.sessions.count(),
    db.nodes.filter((n) => n.manualStatus !== null).count(),
  ]);
  return counts.some((n) => n > 0);
}

/** The backup file: the normal export in the receiver's envelope. */
export async function createSnapshot(db: PolarDb, now: number) {
  const { tables, exportedAt } = await exportAll(db, now, { known: backupSecrets() });
  return {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    app: BACKUP_APP,
    schemaVersion: SCHEMA_VERSION,
    dbName: BACKUP_APP,
    dbVerno: db.verno,
    exportedAt,
    tables,
  };
}

/** Checks a backup as strictly as an import, before anything on the device is touched. */
export function parseBackup(text: string): ExportFile {
  let b: Record<string, unknown> | null;
  try {
    b = JSON.parse(text);
  } catch {
    throw new BackupError('invalid_backup', 'The backup is not valid JSON.');
  }
  if (typeof b !== 'object' || b === null || b.format !== FORMAT || b.formatVersion !== FORMAT_VERSION) {
    throw new BackupError('invalid_backup', 'The server did not return a backup this app can read.');
  }
  if (b.app !== BACKUP_APP) throw new BackupError('app_mismatch', `That backup belongs to "${String(b.app)}", not Polar.`);
  return parseExport(b);
}

export function createBackup(db: PolarDb, seed: SkillMapSeed) {
  let persisted: Persisted = { ...EMPTY, ...readJson<Persisted>(BACKUP_STATUS_KEY) };
  let changeSeq = 0;
  let pushing = false;
  let running: Promise<PushResult> | null = null;
  let attempts = 0;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let firstPendingAt: number | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();

  const reload = () => (persisted = { ...EMPTY, ...readJson<Persisted>(BACKUP_STATUS_KEY) });
  const persist = (patch: Partial<Persisted>) => {
    persisted = { ...persisted, ...patch };
    writeJson(BACKUP_STATUS_KEY, persisted);
  };

  let status: BackupStatus = buildStatus();
  function buildStatus(): BackupStatus {
    const s = backupSettings();
    const { lastSuccessAt, lastError, dirty } = persisted;
    const state = !s
      ? 'unconfigured'
      : pushing
        ? 'pushing'
        : lastError
          ? lastError.retryable
            ? 'waiting'
            : 'error'
          : dirty
            ? 'pending'
            : lastSuccessAt
              ? 'ok'
              : 'idle';
    return { state, lastSuccessAt, lastError, dirty };
  }
  const emit = () => {
    status = buildStatus();
    listeners.forEach((fn) => fn());
  };

  const active = () => backupSettings() !== null;
  const blocked = () => persisted.lastError !== null && !persisted.lastError.retryable;
  const dailyDue = () => !persisted.lastSuccessAt || Date.now() - Date.parse(persisted.lastSuccessAt) >= DAILY_MS;

  function clearDebounce() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = null;
    firstPendingAt = null;
  }
  function clearRetry() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  }
  function scheduleDebounce() {
    const now = Date.now();
    firstPendingAt ??= now;
    if (debounceTimer) clearTimeout(debounceTimer);
    const wait = Math.max(0, Math.min(BACKUP_DEBOUNCE_MS, firstPendingAt + MAX_WAIT_MS - now));
    debounceTimer = setTimeout(() => {
      clearDebounce();
      autoPush();
    }, wait);
  }
  function scheduleRetry() {
    clearRetry();
    attempts++;
    if (offline()) return; // the `online` listener takes over
    const base = Math.min(RETRY_BASE_MS * 2 ** (attempts - 1), RETRY_MAX_MS);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      autoPush();
    }, Math.round(base * (0.8 + Math.random() * 0.4)));
  }

  async function errorFrom(res: Response): Promise<BackupError> {
    let code = `http_${res.status}`;
    let message = `The backup server answered ${res.status}.`;
    try {
      const body = await res.json();
      if (typeof body.error === 'string') code = body.error;
      if (typeof body.message === 'string') message = body.message;
    } catch {
      // No readable reason: the status will do.
    }
    if (res.status === 401) message = 'The backup server rejected the token.';
    return new BackupError(code, message, res.status, res.status >= 500 || res.status === 408 || res.status === 429);
  }

  async function request<T>(
    settings: BackupSettings,
    method: 'GET' | 'HEAD' | 'POST',
    path: string,
    read: (res: Response) => Promise<T>,
    body?: string,
  ): Promise<T> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const init: RequestInit = {
      method,
      headers: {
        Accept: 'application/json',
        ...(path === '/health' ? {} : { Authorization: `Bearer ${settings.token}` }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    };
    const url = settings.baseUrl + path;
    try {
      let res: Response;
      try {
        // Chrome's Local Network Access hint: *.ts.net is a private address. Other browsers ignore it.
        res = await fetch(url, { targetAddressSpace: 'local', ...init } as RequestInit);
      } catch (e) {
        if (signal.aborted) throw e;
        res = await fetch(url, init); // some builds reject the hint
      }
      return await read(res);
    } catch (e) {
      if (e instanceof BackupError) throw e;
      if (signal.aborted) throw new BackupError('timeout', 'The backup server did not answer in time.', null, true);
      if (offline()) throw new BackupError('offline', 'This device is offline.', null, true);
      throw new BackupError(
        'network',
        'Could not reach the backup server. Check that Tailscale is on, and that Chrome may use the local network.',
        null,
        true,
      );
    }
  }

  const latestPath = `/backup/${BACKUP_APP}/latest`;
  /** When the server's newest backup was saved, or null if it has none. */
  const latestSavedAt = (settings: BackupSettings) =>
    request(settings, 'HEAD', latestPath, async (res) => {
      if (res.status === 404) return null;
      if (!res.ok) throw await errorFrom(res);
      return res.headers.get('X-Backup-Saved-At') ?? 'an earlier date';
    });

  function required(): BackupSettings {
    const s = backupSettings();
    if (!s) throw new BackupError('unconfigured', 'Set up the backup server first.');
    return s;
  }

  async function pushLocked(force: boolean): Promise<PushResult> {
    reload(); // another tab may have pushed while this one waited
    const settings = backupSettings();
    if (!settings) return { ok: false, skipped: 'unconfigured' };
    if (!force && blocked()) return { ok: false, skipped: 'blocked' };
    // Backup can be turned off, or pointed elsewhere, while this runs: its result then means nothing.
    const record = (patch: Partial<Persisted>) => {
      if (JSON.stringify(backupSettings()) === JSON.stringify(settings)) persist(patch);
    };
    const seq = changeSeq;
    pushing = true;
    emit();
    try {
      if (!(await hasProgress(db))) {
        record({ dirty: false, lastError: null });
        return { ok: true, skipped: 'empty' };
      }
      if (!force && !persisted.seeded) {
        const existing = await latestSavedAt(settings);
        if (existing !== null) {
          throw new BackupError(
            'server_has_backup',
            'The server already has a Polar backup. Restore it, or tap Back up now to save this phone\'s data as the newest one.',
          );
        }
        record({ seeded: true });
      }
      const snapshot = await createSnapshot(db, Date.now());
      const digest = await digestOf(JSON.stringify(snapshot.tables));
      if (!force && digest === persisted.digest && !dailyDue()) {
        record({ dirty: changeSeq !== seq, lastError: null });
        return { ok: true, skipped: 'up_to_date' };
      }
      const body = JSON.stringify(snapshot);
      if (new Blob([body]).size > MAX_BYTES) {
        throw new BackupError('too_large', 'The backup is over the server\'s 20 MB limit. Use Export data instead.');
      }
      const savedAt = await request(
        settings,
        'POST',
        `/backup/${BACKUP_APP}`,
        async (res) => {
          if (!res.ok) throw await errorFrom(res);
          const saved = await res.json().catch(() => ({}));
          return typeof saved.savedAt === 'string' ? saved.savedAt : new Date().toISOString();
        },
        body,
      );
      attempts = 0;
      clearRetry();
      record({ lastSuccessAt: savedAt, lastError: null, seeded: true, digest, dirty: changeSeq !== seq });
      return { ok: true };
    } catch (e) {
      const error = problemOf(e);
      record({ lastError: error });
      if (error.retryable) scheduleRetry();
      return { ok: false, error };
    } finally {
      pushing = false;
      emit();
      if (persisted.dirty && active() && !persisted.lastError && !debounceTimer) scheduleDebounce();
    }
  }

  /** One push at a time, in this tab and across tabs. */
  function push(force: boolean): Promise<PushResult> {
    if (running) return force ? running.then(() => push(true)) : running;
    clearDebounce();
    clearRetry();
    const locked = () => pushLocked(force);
    const run = navigator.locks ? navigator.locks.request(`${PREFIX}:push`, locked) : locked();
    running = (run as Promise<PushResult>).finally(() => {
      running = null;
    });
    return running;
  }

  function autoPush() {
    if (active() && !blocked()) void push(false).catch(() => {});
  }
  function pushIfDue() {
    if (debounceTimer || retryTimer) return;
    if (persisted.dirty || dailyDue() || persisted.lastError?.retryable) autoPush();
  }

  function markDirty() {
    changeSeq++;
    if (!persisted.dirty) persist({ dirty: true });
    if (active() && !blocked() && !retryTimer) scheduleDebounce();
    emit();
  }

  return {
    getStatus: () => status,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },

    /**
     * Saves the address and token once the server accepts them. Call it from a tap: the first request
     * is what makes Chrome ask for access to the local network. Returns the date of a backup already there.
     */
    async connect(url: string, token: string): Promise<{ existing: string | null }> {
      const settings = { baseUrl: normaliseBaseUrl(url), token: validToken(token) };
      await request(settings, 'GET', '/health', async (res) => {
        if (!res.ok) throw await errorFrom(res);
      });
      const existing = await latestSavedAt(settings);
      writeJson(BACKUP_SETTINGS_KEY, settings);
      attempts = 0;
      persist({ lastError: null });
      emit();
      const waits = existing !== null && !persisted.seeded;
      if (waits) await push(false); // records that it waits for a choice
      else autoPush();
      return { existing: waits ? existing : null };
    },

    /** Turns backup off and forgets the address and token. The server keeps what it has. */
    disconnect() {
      localStorage.removeItem(BACKUP_SETTINGS_KEY);
      clearDebounce();
      clearRetry();
      // A later connect must look at the server again before it pushes on its own.
      persist({ lastError: null, seeded: false, digest: null });
      emit();
    },

    pushNow: () => push(true),

    /** The newest backup, checked and ready to restore. Nothing on the device has changed yet. */
    async fetchLatest(): Promise<FetchedBackup> {
      return request(required(), 'GET', latestPath, async (res) => {
        if (res.status === 404) throw new BackupError('no_backup', 'There is no Polar backup on the server yet.', 404);
        if (!res.ok) throw await errorFrom(res);
        return { file: parseBackup(await res.text()), savedAt: res.headers.get('X-Backup-Saved-At') };
      });
    },

    /** Replaces the data on this device with a fetched backup, in one transaction. The API key stays. */
    async restore(backup: FetchedBackup): Promise<void> {
      await importAll(db, backup.file);
      await ensureSeeded(db, seed, Date.now());
      persist({ seeded: true, lastError: null });
      emit();
    },

    /** Watches for changes. Returns a function that stops. */
    start(): () => void {
      const onMutated = (parts: object) => {
        // Keys look like idb://polar/cards/...; this also hears writes made in other tabs.
        if (Object.keys(parts).some((k) => k.startsWith(`idb://${db.name}/`))) markDirty();
      };
      const onOnline = () => {
        attempts = 0;
        clearRetry();
        pushIfDue();
      };
      const onVisibility = () => {
        if (document.visibilityState === 'visible') pushIfDue();
        else if (persisted.dirty && !retryTimer) autoPush(); // last chance before the phone sleeps the tab
      };
      const onStorage = (e: StorageEvent) => {
        if (e.key !== BACKUP_STATUS_KEY && e.key !== BACKUP_SETTINGS_KEY) return;
        reload();
        emit();
      };
      Dexie.on('storagemutated', onMutated);
      window.addEventListener('online', onOnline);
      window.addEventListener('storage', onStorage);
      document.addEventListener('visibilitychange', onVisibility);
      const daily = setInterval(pushIfDue, CHECK_MS);
      const launch = setTimeout(pushIfDue, LAUNCH_DELAY_MS);
      return () => {
        Dexie.on('storagemutated').unsubscribe(onMutated);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('storage', onStorage);
        document.removeEventListener('visibilitychange', onVisibility);
        clearInterval(daily);
        clearTimeout(launch);
        clearDebounce();
        clearRetry();
      };
    },
  };
}

export type Backup = ReturnType<typeof createBackup>;

export function describeStatus(s: BackupStatus, now: number): string {
  const min = s.lastSuccessAt ? Math.max(0, Math.floor((now - Date.parse(s.lastSuccessAt)) / 60_000)) : null;
  const last =
    min === null
      ? 'Never backed up'
      : `Last backed up ${min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} days ago`}`;
  switch (s.state) {
    case 'unconfigured':
      return 'Backup is not set up.';
    case 'pushing':
      return 'Backing up…';
    case 'error':
      return `${last}. ${s.lastError!.message}`;
    case 'waiting':
      return ['network', 'offline', 'timeout'].includes(s.lastError!.code)
        ? `${last}. The backup server is out of reach; Polar will try again by itself.`
        : `${last}. ${s.lastError!.message} Polar will try again by itself.`;
    case 'pending':
      return `${last}. Changes are waiting to be sent.`;
    default:
      return `${last}.`;
  }
}
