import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { db } from '../db/db';
import { getLlmClient, LlmError } from '../api';
import { STATS_WINDOW_DAYS } from '../domain/constants';
import { parseLocalDate } from '../domain/dates';
import { errorTagCounts } from '../domain/picker';
import { accuracyTrend, overallAccuracy, topTag, trendSummary } from '../domain/stats';
import type { TrendDay } from '../domain/stats';
import { startLessonSession } from '../services/session';
import { whenVoicesReady } from '../audio/speak';
import { useSnapshot } from '../hooks/useSnapshot';
import { Empty, ErrorState, Loading } from '../components/States';
import './../styles/stats.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shortDate(iso: string): string {
  const d = new Date(parseLocalDate(iso));
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

const CHART = { w: 328, h: 176, left: 36, right: 10, top: 10, bottom: 30 };

export function TrendChart({ trend }: { trend: TrendDay[] }) {
  const plotW = CHART.w - CHART.left - CHART.right;
  const plotH = CHART.h - CHART.top - CHART.bottom;
  const x = (i: number) => CHART.left + (trend.length > 1 ? (i / (trend.length - 1)) * plotW : plotW / 2);
  const y = (share: number) => CHART.top + (1 - share) * plotH;

  // Runs of consecutive days with answers; an empty day breaks the line.
  const runs: Array<Array<{ i: number; share: number }>> = [];
  let run: Array<{ i: number; share: number }> = [];
  trend.forEach((d, i) => {
    if (d.share === null) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push({ i, share: d.share });
  });
  if (run.length) runs.push(run);

  return (
    <svg
      className="trend"
      viewBox={`0 0 ${CHART.w} ${CHART.h}`}
      role="img"
      aria-label={`Daily share correct over the last ${trend.length} days`}
    >
      {[0, 0.5, 1].map((g) => (
        <g key={g}>
          <line className={g === 0 ? 'trend__axis' : 'trend__grid'} x1={CHART.left} x2={CHART.w - CHART.right} y1={y(g)} y2={y(g)} />
          <text className="trend__label" x={CHART.left - 6} y={y(g) + 4} textAnchor="end">
            {Math.round(g * 100)}%
          </text>
        </g>
      ))}
      {runs.map((r, k) =>
        r.length > 1 ? (
          <polyline
            key={k}
            className="trend__line"
            points={r.map((p) => `${x(p.i).toFixed(1)},${y(p.share).toFixed(1)}`).join(' ')}
          />
        ) : null,
      )}
      {trend.map((d, i) =>
        d.share === null ? null : (
          <circle key={d.date} className="trend__dot" data-date={d.date} cx={x(i)} cy={y(d.share)} r={3.5} />
        ),
      )}
      <text className="trend__label" x={CHART.left} y={CHART.h - 8} textAnchor="start">
        {shortDate(trend[0].date)}
      </text>
      <text className="trend__label" x={CHART.w - CHART.right} y={CHART.h - 8} textAnchor="end">
        {shortDate(trend[trend.length - 1].date)}
      </text>
    </svg>
  );
}

export default function Stats() {
  const { snapshot, error } = useSnapshot();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; kind: string } | null>(null);

  const attempts = snapshot?.attempts;
  const sessions = snapshot?.sessions;
  const stats = useMemo(() => {
    if (!attempts || !sessions) return null;
    const now = Date.now();
    const trend = accuracyTrend(attempts, now, STATS_WINDOW_DAYS);
    const since = parseLocalDate(trend[0].date);
    const counts = errorTagCounts(attempts, since);
    const sorted = [...counts].sort((a, b) => b.count - a.count); // stable: ties keep ERROR_TAGS order
    return {
      trend,
      overall: overallAccuracy(attempts, since),
      sorted,
      max: sorted[0]?.count ?? 0,
      top: topTag(counts),
      finished: sessions.filter((s) => s.finishedAt !== null && s.finishedAt >= since).length,
      anyGraded: attempts.some((a) => a.verdict !== 'pending'),
    };
  }, [attempts, sessions]);

  if (error) return <main className="page"><ErrorState message={error.message} /></main>;
  if (!snapshot || !stats) return <main className="page"><Loading /></main>;

  if (!stats.anyGraded) {
    return (
      <main className="page">
        <header className="page-header">
          <h1>Stats</h1>
        </header>
        <Empty
          title="No answers yet"
          body="Finish a session and your weak spots show up here."
          action={
            <Link to="/" className="btn">
              Back to Home
            </Link>
          }
        />
      </main>
    );
  }

  const { overall, trend, sorted, max, top, finished } = stats;
  const activeSession = snapshot.activeSession;

  async function practise() {
    if (!snapshot || !top) return;
    if (activeSession) {
      navigate('/session');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await startLessonSession(db, getLlmClient(snapshot.settings), { now: Date.now(), focusTag: top, speechAvailable: await whenVoicesReady() });
      navigate('/session');
    } catch (e) {
      if (e instanceof LlmError) setProblem({ message: e.message, kind: e.kind });
      else setProblem({ message: e instanceof Error ? e.message : 'Could not start a session.', kind: 'other' });
      setBusy(false);
    }
  }

  return (
    <main className="page stats">
      <header className="page-header">
        <h1>Stats</h1>
      </header>
      <p className="small muted">Last {STATS_WINDOW_DAYS} days</p>

      <section className="card" aria-label="Headline numbers">
        <dl className="facts">
          <div>
            <dt className="label">Answers</dt>
            <dd data-testid="stat-answers">{overall.total}</dd>
          </div>
          <div>
            <dt className="label">Correct</dt>
            <dd data-testid="stat-correct">{overall.share === null ? '–' : `${Math.round(overall.share * 100)}%`}</dd>
          </div>
          <div>
            <dt className="label">Sessions</dt>
            <dd data-testid="stat-sessions">{finished}</dd>
          </div>
        </dl>
      </section>

      <section className="stack" aria-labelledby="stats-errors">
        <h2 id="stats-errors">Errors by type</h2>
        <div className="rule" />
        {top ? (
          <ol className="stat-bars" aria-label="Errors by type">
            {sorted.map(({ tag, count }) => (
              <li
                key={tag}
                className={`stat-row${count === 0 ? ' stat-row--zero' : ''}`}
                data-tag={tag}
                data-count={count}
              >
                <span className="stat-row__name">
                  {tag}
                  {tag === top ? <span className="tag stat-row__flag">Most missed</span> : null}
                </span>
                <span className="stat-row__bar" aria-hidden="true">
                  <span style={{ width: `${max > 0 ? (count / max) * 100 : 0}%` }} />
                </span>
                <span className="stat-row__count">{count}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">No errors tagged in the last {STATS_WINDOW_DAYS} days.</p>
        )}
      </section>

      <section className="stack" aria-labelledby="stats-trend">
        <h2 id="stats-trend">Accuracy trend</h2>
        <div className="rule" />
        <TrendChart trend={trend} />
        <p className="small muted" data-testid="trend-summary">
          {trendSummary(trend)}
        </p>
      </section>

      {top ? (
        <section className="stack stats__action">
          {problem ? (
            <div className="card stack" role="alert">
              <p>{problem.message}</p>
              <div className="row">
                <button type="button" className="btn" onClick={practise}>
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
          <button type="button" className="btn btn--primary btn--block" disabled={busy} onClick={practise}>
            {activeSession ? 'Resume session' : `Practise ${top}`}
          </button>
        </section>
      ) : null}
    </main>
  );
}
