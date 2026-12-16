import Dexie, { type EntityTable } from 'dexie';
import type { Attempt, Card, InventoryRow, Reward, Session, Settings, SkillNode } from '../domain/types';

/** Bump when the shape of exported data changes. */
export const SCHEMA_VERSION = 1;

export const TABLE_NAMES = ['nodes', 'cards', 'attempts', 'sessions', 'rewards', 'inventory', 'settings'] as const;
export type TableName = (typeof TABLE_NAMES)[number];

export class PolarDb extends Dexie {
  nodes!: EntityTable<SkillNode, 'id'>;
  cards!: EntityTable<Card, 'id'>;
  attempts!: EntityTable<Attempt, 'id'>;
  sessions!: EntityTable<Session, 'id'>;
  rewards!: EntityTable<Reward, 'id'>;
  inventory!: EntityTable<InventoryRow, 'id'>;
  settings!: EntityTable<Settings, 'id'>;

  constructor(name = 'polar') {
    super(name);
    this.version(1).stores({
      nodes: 'id, type, cefr, line',
      cards: 'id, nodeId, due',
      attempts: 'id, cardId, nodeId, sessionId, verdict, createdAt',
      sessions: 'id, startedAt, finishedAt',
      rewards: 'id, sessionId, currency, reason, createdAt',
      inventory: 'id, itemId',
      settings: 'id',
    });
  }
}

/** The app's single database. Tests create their own PolarDb with a unique name. */
export const db = new PolarDb();
