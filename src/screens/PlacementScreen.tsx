import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getLlmClient } from '../api';
import { ExerciseRunner } from '../components/ExerciseRunner';
import { LeaveSheet } from '../components/LeaveSheet';
import { db } from '../db/db';
import { getSettings } from '../db/seed';
import type { Attempt, Card, Cefr, Session } from '../domain/types';
import { finishPlacement, placementProgress, skipPlacement, startPlacement } from '../services/placement';
import { DEMO_GRADE_MESSAGE, getSessionCards, gradePending, submitAnswer } from '../services/session';
import './../styles/session.css';

type Stage =
  | { name: 'loading' }
  | { name: 'intro' }
  | { name: 'running'; session: Session; cards: Card[]; attempts: Attempt[]; voice: string }
  | { name: 'finishing'; session: Session }
  | { name: 'offline'; session: Session }
  | { name: 'result'; band: Cefr; mastered: number };

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export function PlacementScreen() {
  const navigate = useNavigate();
  const [stage, setStage] = useState<Stage>({ name: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  async function openRun(session: Session) {
    const settings = await getSettings(db);
    const cards = await getSessionCards(db, session);
    const attempts = await db.attempts.where('sessionId').equals(session.id).toArray();
    setStage({ name: 'running', session, cards, attempts, voice: settings.voice });
  }

  // Pick up a placement that was started and left unfinished.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const open = await db.sessions.filter((s) => s.kind === 'placement' && s.finishedAt === null).toArray();
        const session = open.sort((a, b) => b.startedAt - a.startedAt)[0];
        if (!alive) return;
        if (session) await openRun(session);
        else setStage({ name: 'intro' });
      } catch {
        if (alive) setStage({ name: 'intro' });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function begin() {
    setBusy(true);
    setError(null);
    try {
      const settings = await getSettings(db);
      const session = await startPlacement(db, getLlmClient(settings), Date.now());
      await openRun(session);
    } catch (e) {
      setError(errorText(e, 'Could not prepare the placement. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    setBusy(true);
    try {
      await skipPlacement(db);
      navigate('/', { replace: true });
    } catch (e) {
      setError(errorText(e, 'Could not skip right now.'));
      setBusy(false);
    }
  }

  async function wrapUp(session: Session, problem: string | null = null) {
    setError(null);
    try {
      const progress = await placementProgress(db, session.id);
      if (progress.hasPending) {
        setError(problem);
        setStage({ name: 'offline', session });
        return;
      }
      setStage({ name: 'finishing', session });
      const out = await finishPlacement(db, session.id, Date.now());
      setStage({ name: 'result', band: out.stoppedBand ?? 'B1', mastered: out.masteredNodeIds.length });
    } catch (e) {
      setError(errorText(e, 'Could not finish the placement.'));
      setStage({ name: 'offline', session });
    }
  }

  async function retryGrading(session: Session) {
    setBusy(true);
    setError(null);
    let problem: string | null = null;
    try {
      const settings = await getSettings(db);
      if (settings.demoMode) throw new Error(DEMO_GRADE_MESSAGE);
      const r = await gradePending(db, getLlmClient(settings), Date.now());
      if (r.error && r.remaining > 0) problem = r.error.message;
    } catch (e) {
      problem = errorText(e, 'Could not grade right now.');
    }
    setBusy(false);
    await wrapUp(session, problem);
  }

  if (stage.name === 'loading') {
    return (
      <main className="page page--no-tabs">
        <div className="state" role="status">
          <p className="label">Loading…</p>
        </div>
      </main>
    );
  }

  if (stage.name === 'intro') {
    return (
      <main className="page page--no-tabs">
        <div className="pl-body">
          <h1>Find your level</h1>
          <section className="card stack">
            <p>
              About twenty questions will climb from easy to hard, and stop when they get too hard.
            </p>
            <p className="muted">
              Everything below your level is marked as known, so you start in the right place.
            </p>
          </section>
          {error && (
            <p role="alert" className="card">
              {error}
            </p>
          )}
        </div>
        <div className="stack">
          <button type="button" className="btn btn--primary btn--big btn--block" disabled={busy} onClick={() => void begin()}>
            {busy ? 'Preparing your case file…' : error ? 'Retry' : 'Begin'}
          </button>
          <button type="button" className="btn btn--quiet btn--block" disabled={busy} onClick={() => void skip()}>
            Skip
          </button>
        </div>
      </main>
    );
  }

  if (stage.name === 'running') {
    const { session, cards, attempts, voice } = stage;
    return (
      <main className="page page--no-tabs xr-page">
        <ExerciseRunner
          cards={cards}
          attempts={attempts}
          voice={voice}
          header={
            <button type="button" className="icon-btn" aria-label="Leave placement" onClick={() => setLeaving(true)}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="square" />
              </svg>
            </button>
          }
          onSubmit={async (card, answer) => {
            const settings = await getSettings(db);
            return submitAnswer(db, getLlmClient(settings), {
              sessionId: session.id,
              cardId: card.id,
              answer,
              now: Date.now(),
            });
          }}
          shouldStopEarly={async () => (await placementProgress(db, session.id)).shouldStop}
          onDone={() => void wrapUp(session)}
        />
        {leaving && (
          <LeaveSheet title="Leave placement?" onStay={() => setLeaving(false)} onLeave={() => navigate('/')} />
        )}
      </main>
    );
  }

  if (stage.name === 'finishing') {
    return (
      <main className="page page--no-tabs">
        <div className="state" role="status">
          <p className="label">Marking your map…</p>
        </div>
      </main>
    );
  }

  if (stage.name === 'offline') {
    const { session } = stage;
    return (
      <main className="page page--no-tabs">
        <div className="pl-body">
          <h2>Placement needs a connection</h2>
          <p className="muted">Some answers could not be graded yet. Connect, then try again.</p>
          {error && (
            <p role="alert" className="card">
              {error}
            </p>
          )}
        </div>
        <div className="stack">
          <button type="button" className="btn btn--primary btn--big btn--block" disabled={busy} onClick={() => void retryGrading(session)}>
            {busy ? 'Grading…' : 'Retry'}
          </button>
          <button type="button" className="btn btn--quiet btn--block" onClick={() => navigate('/')}>
            Back to Home
          </button>
        </div>
      </main>
    );
  }

  const { band, mastered } = stage;
  return (
    <main className="page page--no-tabs">
      <div className="pl-body">
        <h1>Case file open</h1>
        <section className="card stack">
          <p>
            You&apos;re placed at {band} —{' '}
            {mastered === 0
              ? 'no stations marked as mastered'
              : `${mastered} ${mastered === 1 ? 'station' : 'stations'} marked as mastered`}
            . Anything marked wrongly will come back for review soon.
          </p>
        </section>
      </div>
      <button type="button" className="btn btn--primary btn--big btn--block" onClick={() => navigate('/', { replace: true })}>
        To Home
      </button>
    </main>
  );
}
