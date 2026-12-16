import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { db } from '../db/db';
import { getLlmClient, LlmError } from '../api';
import { startLessonSession } from '../services/session';
import { whenVoicesReady } from '../audio/speak';
import { useSnapshot } from '../hooks/useSnapshot';
import { Bar } from '../components/Bar';
import { Detective } from '../components/Detective';
import '../styles/dossier.css';
import { ErrorState, Loading } from '../components/States';
import { formatFrancs } from '../domain/format';

function SettingsIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" />
    </svg>
  );
}

export default function Home() {
  const { snapshot, error } = useSnapshot();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; kind: string } | null>(null);

  if (error) return <main className="page"><ErrorState message={error.message} /></main>;
  if (!snapshot) return <main className="page"><Loading /></main>;

  const { rank, settings, activeSession, cycle } = snapshot;
  const atTop = rank.xpForNext === 0;

  async function start() {
    if (!snapshot) return;
    if (activeSession) {
      navigate('/session');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await startLessonSession(db, getLlmClient(snapshot.settings), { now: Date.now(), speechAvailable: await whenVoicesReady() });
      navigate('/session');
    } catch (e) {
      if (e instanceof LlmError) setProblem({ message: e.message, kind: e.kind });
      else setProblem({ message: e instanceof Error ? e.message : 'Could not start a session.', kind: 'other' });
      setBusy(false);
    }
  }

  return (
    <main className="page home">
      <header className="page-header">
        <div className="stack home__who">
          <p className="label">{settings.detectiveName || 'Detective'}</p>
        </div>
        <Link to="/settings" className="icon-btn" aria-label="Settings">
          <SettingsIcon />
        </Link>
      </header>

      <section className="home__hero">
        <div className="home__figure">
          <Detective size={84} equipped={snapshot.equipped} />
        </div>
        <div className="stack home__rank">
          <p className="label">Rank {rank.rank}</p>
          <h1>{rank.title}</h1>
          {atTop ? (
            <p className="small muted">Top rank reached</p>
          ) : (
            <>
              <Bar value={rank.xpIntoRank} max={rank.xpForNext} label="XP toward next rank" />
              <p className="small muted">
                {rank.xpIntoRank} / {rank.xpForNext} XP
              </p>
            </>
          )}
        </div>
      </section>

      <div className="rule" />

      <section className="home__facts">
        <div>
          <p className="label">Purse</p>
          <p className="home__num">{formatFrancs(snapshot.francs)}</p>
        </div>
        <div>
          <p className="label">Reviews due</p>
          <p className="home__num">{snapshot.dueReviewCount}</p>
        </div>
      </section>

      <div className="home__cycle" data-slot="cycle-pips">
        <div className="cycle">
          <div className="pips" role="img" aria-label={`${Math.min(cycle.sessionsDone, cycle.target)} of ${cycle.target} sessions done this cycle`} data-testid="cycle-pips">
            {Array.from({ length: cycle.target }, (_, i) => (
              <span key={i} className={i < cycle.sessionsDone ? 'pip pip--on' : 'pip'} />
            ))}
            {cycle.sessionsDone > cycle.target ? (
              <span className="cycle__more">+{cycle.sessionsDone - cycle.target}</span>
            ) : null}
          </div>
          <p className="small muted">
            Cycle day {cycle.dayInCycle} of {cycle.length} · {cycle.sessionsDone} of {cycle.target} sessions
            {snapshot.streak >= 1 ? ` · Streak ${snapshot.streak}` : ''}
          </p>
          {snapshot.parcels > 0 ? (
            <Link to="/dossier" className="cycle__parcel accent">
              Parcel waiting
            </Link>
          ) : null}
        </div>
      </div>

      <section className="stack home__action">
        {problem ? (
          <div className="card stack" role="alert">
            <p>{problem.message}</p>
            <div className="row">
              <button type="button" className="btn" onClick={start}>
                Retry
              </button>
              {problem.kind === 'no_key' ? (
                <Link to="/settings" className="btn btn--quiet">
                  Open settings
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
        {busy ? <p className="muted" role="status">Setting the scene…</p> : null}
        <button type="button" className="btn btn--big btn--primary btn--block" disabled={busy} onClick={start}>
          {activeSession ? 'Resume' : 'Start'}
        </button>
      </section>
    </main>
  );
}
