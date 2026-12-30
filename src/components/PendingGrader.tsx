import { liveQuery } from 'dexie';
import { useEffect } from 'react';
import { getLlmClient } from '../api';
import { db } from '../db/db';
import { getSettings } from '../db/seed';
import { gradePending } from '../services/session';

/** Waits between tries while the app stays open and the service cannot be reached. */
export const GRADE_RETRY_MS = [30_000, 120_000, 300_000];

/**
 * Grades queued answers whenever the app starts, comes online or is brought back, and keeps trying
 * while it is open: an answer queued because the service was busy gets no "online" event.
 */
export function PendingGrader() {
  useEffect(() => {
    let alive = true;
    let running = false;
    let tries = 0;
    let known = 0;
    /** Answers the model will not grade. Left alone until the app is next opened, or Grade now. */
    const declined = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const canRun = () =>
      navigator.onLine !== false &&
      // A background tab must not grade: the browser can freeze it mid-write and block the tab in use.
      document.visibilityState !== 'hidden';

    function later() {
      clearTimeout(timer);
      if (!alive) return;
      timer = setTimeout(() => void run(), GRADE_RETRY_MS[Math.min(tries, GRADE_RETRY_MS.length - 1)]);
      tries++;
    }

    async function run() {
      if (running || !alive || !canRun()) return;
      running = true;
      clearTimeout(timer);
      let unreachable = false;
      let stuck = false;
      try {
        const pending = await db.attempts.where('verdict').equals('pending').count();
        if (pending > 0 && alive) {
          const settings = await getSettings(db);
          // The demo's canned grader must never mark real answers.
          if (settings.demoMode) return;
          const grade = async () => {
            await gradePending(db, getLlmClient(settings), Date.now(), undefined, {
              skip: declined,
              onError: (id, { kind }) => {
                if (kind === 'refused' || kind === 'bad_output') declined.add(id);
                else if (kind === 'offline' || kind === 'busy') unreachable = true;
                else stuck = true;
              },
            });
          };
          // One tab at a time, where the browser can enforce it.
          if (navigator.locks) await navigator.locks.request('polar-grade-pending', { ifAvailable: true }, (lock) => (lock ? grade() : undefined));
          else await grade();
        }
        const ids = (await db.attempts.where('verdict').equals('pending').primaryKeys()) as string[];
        // Only trouble reaching the service is worth asking about again on a timer; a rejected key or
        // model name (stuck) needs the learner first.
        if (ids.some((id) => !declined.has(id)) && (unreachable || !stuck)) later();
      } catch {
        // Grading is best effort; the answers stay queued.
      } finally {
        running = false;
      }
    }

    const wake = () => {
      if (!canRun()) return;
      tries = 0;
      void run();
    };
    wake();
    // A newly queued answer starts the wait; it is not asked about at once, since it has just failed.
    const watch = liveQuery(() => db.attempts.where('verdict').equals('pending').count()).subscribe({
      next: (n) => {
        if (n > known && !running) {
          tries = 0;
          later();
        }
        known = n;
      },
      error: () => {},
    });
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      alive = false;
      clearTimeout(timer);
      watch.unsubscribe();
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, []);

  return null;
}
