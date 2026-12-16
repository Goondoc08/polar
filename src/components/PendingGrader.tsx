import { useEffect, useRef } from 'react';
import { getLlmClient } from '../api';
import { db } from '../db/db';
import { getSettings } from '../db/seed';
import { gradePending } from '../services/session';

/** Grades queued (offline) answers whenever the app starts, comes online or is brought back. */
export function PendingGrader() {
  const running = useRef(false);

  useEffect(() => {
    let alive = true;
    async function run() {
      if (running.current || !alive) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      running.current = true;
      try {
        const pending = await db.attempts.where('verdict').equals('pending').count();
        if (pending > 0 && alive) {
          const settings = await getSettings(db);
          await gradePending(db, getLlmClient(settings), Date.now());
        }
      } catch {
        // Grading is best effort; the answers stay queued.
      } finally {
        running.current = false;
      }
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void run();
    };
    void run();
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.removeEventListener('online', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return null;
}
