import type { PolarDb } from './db';

export interface ProgressCounts {
  attempts: { length: number };
  sessions: { length: number };
  cards: { length: number };
}

/** How much is on this device, to compare with a file before replacing one with the other. */
export async function countProgress(db: PolarDb): Promise<ProgressCounts> {
  const [attempts, sessions, cards] = await Promise.all([db.attempts.count(), db.sessions.count(), db.cards.count()]);
  return { attempts: { length: attempts }, sessions: { length: sessions }, cards: { length: cards } };
}

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function countText(c: ProgressCounts): string {
  return `${some(c.attempts.length, 'answer')}, ${some(c.sessions.length, 'session')}, ${some(c.cards.length, 'card')}`;
}
