import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getLlmClient } from '../api';
import { ExerciseRunner } from '../components/ExerciseRunner';
import { LeaveSheet } from '../components/LeaveSheet';
import { db } from '../db/db';
import { getSettings } from '../db/seed';
import type { Attempt, Card, Session } from '../domain/types';
import { abandonSession, finishSession, getSessionCards, submitAnswer } from '../services/session';
import './../styles/session.css';

type Loaded =
  | { ok: true; session: Session | null; cards: Card[]; attempts: Attempt[]; voice: string }
  | { ok: false; message: string };

async function loadActive(pinnedId: string | null): Promise<Loaded> {
  try {
    const voice = (await db.settings.get('settings'))?.voice ?? '';
    let session: Session | null | undefined;
    if (pinnedId) session = await db.sessions.get(pinnedId);
    else {
      const open = await db.sessions.filter((s) => s.kind === 'lesson' && s.finishedAt === null).toArray();
      session = open.sort((a, b) => b.startedAt - a.startedAt)[0];
    }
    if (!session) return { ok: true, session: null, cards: [], attempts: [], voice };
    const cards = await getSessionCards(db, session);
    const attempts = await db.attempts.where('sessionId').equals(session.id).toArray();
    return { ok: true, session, cards, attempts, voice };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Could not load the session.' };
  }
}

export function SessionScreen() {
  const navigate = useNavigate();
  // Once a session is on screen we stick with it: finishing it clears "the active session".
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  const data = useLiveQuery(() => loadActive(pinnedId), [pinnedId, retry]);

  // Pin on first sight, and keep the card list steady once the runner is up.
  const [frozen, setFrozen] = useState<{ session: Session; cards: Card[]; attempts: Attempt[]; voice: string } | null>(null);
  if (data && data.ok && data.session && !frozen) {
    setFrozen({ session: data.session, cards: data.cards, attempts: data.attempts, voice: data.voice });
    setPinnedId(data.session.id);
  }

  if (!data) {
    return (
      <main className="page page--no-tabs xr-page">
        <div className="state" role="status">
          <p>Opening your case…</p>
        </div>
      </main>
    );
  }
  if (!data.ok) {
    return (
      <main className="page page--no-tabs xr-page">
        <div className="state state--error" role="alert">
          <p>{data.message}</p>
          <button type="button" className="btn" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
          <button type="button" className="btn btn--quiet" onClick={() => navigate('/')}>
            Back to Home
          </button>
        </div>
      </main>
    );
  }
  if (!frozen) {
    return (
      <main className="page page--no-tabs xr-page">
        <div className="state">
          <h2>No session open</h2>
          <p>Start one from Home.</p>
          <button type="button" className="btn btn--primary" onClick={() => navigate('/')}>
            Back to Home
          </button>
        </div>
      </main>
    );
  }

  const { session, cards, attempts, voice } = frozen;

  /** Reopened with nothing left to answer: the runner shows no card and so no Finish button. */
  const allAnswered = cards.every((c) => attempts.some((a) => a.cardId === c.id));

  async function finish() {
    setFinishError(null);
    try {
      await finishSession(db, session.id, Date.now());
      navigate(`/summary/${session.id}`, { replace: true });
    } catch (e) {
      setFinishError(e instanceof Error ? e.message : 'Could not finish the session.');
      throw e;
    }
  }

  return (
    <main className="page page--no-tabs xr-page">
      <ExerciseRunner
        key={session.id}
        cards={cards}
        attempts={attempts}
        voice={voice}
        header={
          <button type="button" className="icon-btn" aria-label="Leave session" onClick={() => setLeaving(true)}>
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
        onDone={finish}
      />
      {finishError && (
        <div role="alert" className="stack">
          <p className="small">{finishError}</p>
          {allAnswered && (
            <button type="button" className="btn btn--block" onClick={() => void finish().catch(() => {})}>
              Try again
            </button>
          )}
        </div>
      )}
      {leaving && (
        <LeaveSheet
          title="Leave this session?"
          onStay={() => setLeaving(false)}
          onLeave={() => navigate('/')}
          onDiscard={() => {
            void (async () => {
              try {
                await abandonSession(db, session.id);
                navigate('/', { replace: true });
              } catch (e) {
                setLeaving(false);
                setFinishError(e instanceof Error ? e.message : 'Could not discard the session.');
              }
            })();
          }}
        />
      )}
    </main>
  );
}
