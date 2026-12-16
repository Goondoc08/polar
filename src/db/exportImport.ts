import { defaultSettings } from '../domain/constants';
import { GEAR_SLOTS } from '../domain/types';
import type { Attempt, Card, InventoryRow, Reward, Session, Settings, SkillNode } from '../domain/types';
import { SCHEMA_VERSION, TABLE_NAMES, type PolarDb } from './db';

export interface ExportFile {
  app: 'polar';
  schemaVersion: number;
  exportedAt: string;
  tables: {
    nodes: SkillNode[];
    cards: Card[];
    attempts: Attempt[];
    sessions: Session[];
    rewards: Reward[];
    inventory: InventoryRow[];
    settings: Settings[];
  };
}

function localDateString(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export async function exportAll(db: PolarDb, now: number): Promise<ExportFile> {
  return db.transaction(
    'r',
    [db.nodes, db.cards, db.attempts, db.sessions, db.rewards, db.inventory, db.settings],
    async () => ({
      app: 'polar' as const,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date(now).toISOString(),
      tables: {
        nodes: await db.nodes.toArray(),
        cards: await db.cards.toArray(),
        attempts: await db.attempts.toArray(),
        sessions: await db.sessions.toArray(),
        rewards: await db.rewards.toArray(),
        inventory: await db.inventory.toArray(),
        settings: await db.settings.toArray(),
      },
    }),
  );
}

type Row = Record<string, unknown>;
type Check = (r: Row) => string | null;

const isStr = (v: unknown) => typeof v === 'string';
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Build a row check from field names and type tests; returns the first bad field name. */
function fields(spec: Record<string, (v: unknown) => boolean>): Check {
  return (r) => Object.keys(spec).find((k) => !spec[k](r[k])) ?? null;
}

const ROW_CHECKS: Partial<Record<(typeof TABLE_NAMES)[number], Check>> = {
  nodes: fields({ type: isStr, title: isStr }),
  cards: fields({ nodeId: isStr, shape: isStr, prompt: isStr, reference: isStr, fsrs: isObj, due: isNum }),
  sessions: fields({ kind: isStr, startedAt: isNum, cardIds: Array.isArray, note: (v) => v === undefined || isStr(v) }),
  attempts: fields({ nodeId: isStr, sessionId: isStr, verdict: isStr, errorTags: Array.isArray }),
  rewards: fields({ currency: isStr, amount: isNum }),
  inventory: fields({ itemId: isStr, equippedSlot: (v) => v === null || (GEAR_SLOTS as readonly unknown[]).includes(v) }),
};

export function parseExport(data: unknown): ExportFile {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('This is not a Polar export file.');
  }
  const f = data as Record<string, unknown>;
  if (f.app !== 'polar') throw new Error('This file was not made by Polar (the "app" field is not "polar").');
  if (typeof f.schemaVersion !== 'number' || !Number.isInteger(f.schemaVersion) || f.schemaVersion < 1) {
    throw new Error('This export file has no valid schema version, so it cannot be imported safely.');
  }
  if (f.schemaVersion > SCHEMA_VERSION) {
    throw new Error(
      `This export comes from a newer version of Polar (schema ${f.schemaVersion}; this app understands up to ${SCHEMA_VERSION}). Update the app and try again.`,
    );
  }
  const tables = f.tables;
  if (typeof tables !== 'object' || tables === null || Array.isArray(tables)) {
    throw new Error('This export file has no tables.');
  }
  const t = tables as Record<string, unknown>;
  for (const name of TABLE_NAMES) {
    const rows = t[name];
    if (rows === undefined) throw new Error(`This export file is missing the "${name}" table.`);
    if (!Array.isArray(rows)) throw new Error(`The "${name}" table in this export file is not a list.`);
    rows.forEach((row, i) => {
      if (typeof row !== 'object' || row === null || typeof (row as { id?: unknown }).id !== 'string') {
        throw new Error(`Row ${i + 1} of the "${name}" table has no text id.`);
      }
      const bad = ROW_CHECKS[name]?.(row as Row);
      if (bad) throw new Error(`Row ${i + 1} of the "${name}" table has a missing or invalid "${bad}" field.`);
    });
  }
  const settingsRows = t.settings as Row[];
  if (settingsRows.length !== 1 || settingsRows[0].id !== 'settings') {
    throw new Error('The settings in this export file are not valid (expected exactly one settings row).');
  }
  const defaults = defaultSettings(localDateString(Date.now()));
  const given = settingsRows[0] as Partial<Settings>;
  const settings: Settings = {
    ...defaults,
    ...given,
    models: { ...defaults.models, ...(isObj(given.models) ? given.models : {}) },
    id: 'settings',
  };
  return {
    app: 'polar',
    schemaVersion: f.schemaVersion,
    exportedAt: typeof f.exportedAt === 'string' ? f.exportedAt : '',
    tables: { ...(t as unknown as ExportFile['tables']), settings: [settings] },
  };
}

export async function importAll(db: PolarDb, data: unknown): Promise<void> {
  const file = parseExport(data);
  const t = file.tables;
  await db.transaction(
    'rw',
    [db.nodes, db.cards, db.attempts, db.sessions, db.rewards, db.inventory, db.settings],
    async () => {
      await Promise.all([
        db.nodes.clear(),
        db.cards.clear(),
        db.attempts.clear(),
        db.sessions.clear(),
        db.rewards.clear(),
        db.inventory.clear(),
        db.settings.clear(),
      ]);
      await db.nodes.bulkAdd(t.nodes);
      await db.cards.bulkAdd(t.cards);
      await db.attempts.bulkAdd(t.attempts);
      await db.sessions.bulkAdd(t.sessions);
      await db.rewards.bulkAdd(t.rewards);
      await db.inventory.bulkAdd(t.inventory);
      await db.settings.bulkAdd(t.settings);
    },
  );
}

export function exportFileName(now: number): string {
  return `polar-export-${localDateString(now)}.json`;
}

export async function downloadExport(db: PolarDb): Promise<void> {
  const now = Date.now();
  const file = await exportAll(db, now);
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = exportFileName(now);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function readImportFile(file: File): Promise<unknown> {
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON, so it cannot be imported.');
  }
}
