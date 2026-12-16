import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { loadSnapshot, type Snapshot } from '../services/snapshot';

/** How often strength is recomputed with no database change (it fades with time). */
const REFRESH_MS = 60_000;

let sequence = 0;

/**
 * Everything the screens show, live. Re-runs on any table change and once a minute.
 *
 * A live query only observes reads. loadSnapshot opens its own transactions (one of them
 * read-write, via getSettings), which Dexie forbids inside a live query. So the live query
 * only reads every table to subscribe to changes and returns a counter; the snapshot itself
 * is loaded outside it whenever that counter or the minute tick moves.
 */
export function useSnapshot(): { snapshot: Snapshot | undefined; error: Error | null } {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ snapshot?: Snapshot; error: Error | null }>({ error: null });

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  const changes = useLiveQuery(async () => {
    await Promise.all([
      db.nodes.toArray(),
      db.cards.toArray(),
      db.attempts.toArray(),
      db.sessions.toArray(),
      db.rewards.toArray(),
      db.inventory.toArray(),
      db.settings.toArray(),
    ]);
    return ++sequence;
  }, []);

  useEffect(() => {
    if (changes === undefined) return;
    let live = true;
    loadSnapshot(db, Date.now()).then(
      (snapshot) => {
        if (live) setState({ snapshot, error: null });
      },
      (e: unknown) => {
        if (live) setState((s) => ({ ...s, error: e instanceof Error ? e : new Error(String(e)) }));
      },
    );
    return () => {
      live = false;
    };
  }, [changes, tick]);

  return { snapshot: state.snapshot, error: state.error };
}
