import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getLlmClient } from '../api';
import { ErrorState, Loading } from '../components/States';
import { db } from '../db/db';
import { getSettings } from '../db/seed';
import { REWARDS, SUMMARY_MOMENT_WINDOW_MS } from '../domain/constants';
import { francWord, formatFrancs, SHAPE_LABEL } from '../domain/format';
import type { Attempt, Card } from '../domain/types';
import { getConversationDebrief, type ConversationDebrief } from '../services/conversation';
import { DEMO_GRADE_MESSAGE, getSessionSummary, gradePending, startLessonSession, type SessionSummary } from '../services/session';
import { whenVoicesReady } from '../audio/speak';
import { useMounted } from '../hooks/useMounted';
import { SpeakButton } from '../components/SpeakButton';
import { Stamp } from '../components/Stamp';
import './../styles/session.css';
import './../styles/dossier.css';

const VERDICT_WORD = { correct: 'Correct', minor: 'Almost', wrong: 'Not quite', pending: 'Waiting' } as const;

/**
 * What to show for an exercise afterwards: the sentence for dictation once it has been graded (an
 * unanswered one must not give the sentence away), the question for reading, the prompt otherwise.
 */
function exerciseText(card: Card, attempt: Attempt | undefined): string {
  if (card.shape !== 'dictation') return card.prompt;
  return attempt && attempt.verdict !== 'pending' ? card.reference : 'Listen and type what you hear.';
}

type Loaded = { ok: true; summary: SessionSummary; debrief: ConversationDebrief | null } | { ok: false; message: string };

export function SummaryScreen() {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const mounted = useMounted();
  const [retry, setRetry] = useState(0);
  const [momentIdx, setMomentIdx] = useState(0);
  /** When the screen opened: moments are judged against this, so they do not vanish mid-way. */
  const openedAt = useRef(Date.now());
  const [grading, setGrading] = useState(false);
  const [gradeNote, setGradeNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const data = useLiveQuery<Loaded>(async () => {
    try {
      const summary = await getSessionSummary(db, sessionId);
      const debrief = summary.session.kind === 'conversation' ? await getConversationDebrief(db, sessionId) : null;
      return { ok: true, summary, debrief };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : 'Could not load this summary.' };
    }
  }, [sessionId, retry]);

  const voice = useLiveQuery(async () => (await db.settings.get('settings'))?.voice ?? '', []) ?? '';

  if (!data) {
    return (
      <main className="page page--no-tabs">
        <Loading label="Opening the file…" />
      </main>
    );
  }
  if (!data.ok) {
    return (
      <main className="page page--no-tabs">
        <ErrorState message={data.message} onRetry={() => setRetry((n) => n + 1)} />
        <button type="button" className="btn btn--quiet" onClick={() => navigate('/')}>
          Back to Home
        </button>
      </main>
    );
  }

  const s = data.summary;
  const debrief = data.debrief;
  const caseNodeId = debrief ? s.session.nodeId : null;

  // Moments play once, right after the session: a revisit later shows the plain summary.
  const fresh = openedAt.current - (s.session.finishedAt ?? s.session.startedAt) <= SUMMARY_MOMENT_WINDOW_MS;

  // One full-screen moment per rank-up, before the summary.
  const rankUp = fresh ? s.rankUps[momentIdx] : undefined;
  if (rankUp) {
    return (
      <button type="button" className="moment moment--tap" onClick={() => setMomentIdx((i) => i + 1)}>
        <span className="label">New rank</span>
        <span className="label">Rank {rankUp.rank}</span>
        <span className="moment__rank">{rankUp.title}</span>
        <span className="moment__bonus">+{formatFrancs(REWARDS.rankUp.francs)}</span>
        <span className="small muted">Tap to continue</span>
      </button>
    );
  }
  // Then one moment per closed case, then one for a parcel that has arrived.
  const caseIdx = momentIdx - s.rankUps.length;
  const closedCase = fresh && caseIdx >= 0 ? s.closedCases[caseIdx] : undefined;
  if (closedCase) {
    return (
      <button type="button" className="moment moment--tap" onClick={() => setMomentIdx((i) => i + 1)}>
        <span className="label">Case closed</span>
        <span className="moment__text">{closedCase.canDo ?? closedCase.title}</span>
        <Stamp large date={s.session.finishedAt ?? s.session.startedAt} />
        <span className="small muted">Tap to continue</span>
      </button>
    );
  }
  if (fresh && s.parcels > 0 && caseIdx === s.closedCases.length) {
    return (
      <div className="moment" role="dialog" aria-label="Parcel">
        <span className="label">A parcel has arrived</span>
        <span className="moment__text">The dealer left something at the door.</span>
        <div className="stack moment__actions">
          <button type="button" className="btn btn--primary" onClick={() => setMomentIdx((i) => i + 1)}>
            Continue
          </button>
        </div>
      </div>
    );
  }

  async function gradeNow() {
    setGrading(true);
    setGradeNote(null);
    try {
      const settings = await getSettings(db);
      if (settings.demoMode) {
        setGradeNote(DEMO_GRADE_MESSAGE);
        return;
      }
      const r = await gradePending(db, getLlmClient(settings), Date.now());
      if (r.remaining > 0) {
        setGradeNote(r.error?.message ?? 'Some answers are still waiting to be graded.');
      }
    } catch (e) {
      setGradeNote(e instanceof Error ? e.message : 'Could not grade right now.');
    } finally {
      setGrading(false);
    }
  }

  async function another() {
    setStarting(true);
    setStartError(null);
    try {
      const settings = await getSettings(db);
      await startLessonSession(db, getLlmClient(settings), { now: Date.now(), speechAvailable: await whenVoicesReady() });
      if (mounted()) navigate('/session', { replace: true });
    } catch (e) {
      setStartError(e instanceof Error && e.message ? e.message : 'Could not start a session.');
      setStarting(false);
    }
  }

  return (
    <main className="page page--no-tabs">
      <header className="page-header">
        <h2>Case report</h2>
      </header>

      <section className="card stack" aria-label="Score">
        <p className="label">Score</p>
        <p className="sum-score" data-testid="score">
          {s.correct} / {debrief ? s.attempts.length : s.total}
        </p>
        <div className="sum-counts">
          <div>
            <strong>{s.correct}</strong>
            <span className="small muted">Correct</span>
          </div>
          <div>
            <strong>{s.minor}</strong>
            <span className="small muted">Almost</span>
          </div>
          <div>
            <strong>{s.wrong}</strong>
            <span className="small muted">Not quite</span>
          </div>
        </div>
        {s.pending > 0 && (
          <div className="stack">
            <p>
              {s.pending === 1 ? '1 answer is' : `${s.pending} answers are`} waiting to be graded
            </p>
            <button type="button" className="btn" onClick={() => void gradeNow()} disabled={grading}>
              {grading ? 'Grading…' : 'Grade now'}
            </button>
            {gradeNote && (
              <p className="small muted" role="status">
                {gradeNote}
              </p>
            )}
          </div>
        )}
      </section>

      <section className="card stack" aria-label="Rewards">
        <p className="label">Earned</p>
        <div className="sum-rewards">
          <p className="accent">
            <strong data-testid="xp">+{s.xp}</strong> XP
          </p>
          <p className="accent">
            <strong data-testid="francs">+{s.francs}</strong> {francWord(s.francs)}
          </p>
        </div>
        <div className="stack">
          {(s.perkBonusXp > 0 || s.perkBonusFrancs > 0) && (
            <p className="small accent">
              Gear bonus
              {s.perkBonusXp > 0 ? ` +${s.perkBonusXp} XP` : ''}
              {s.perkBonusFrancs > 0 ? ` +${s.perkBonusFrancs} ${francWord(s.perkBonusFrancs)}` : ''}
            </p>
          )}
          {s.cleanSweepXp > 0 && <p className="small accent">Clean sweep +{s.cleanSweepXp} XP</p>}
          {s.cycleTargetMet && (
            <p className="small accent">
              Cycle target met +{REWARDS.cycleTarget.xp} XP +{REWARDS.cycleTarget.francs} francs
            </p>
          )}
          {s.parcels > 0 && (
            <button type="button" className="btn btn--block" onClick={() => navigate('/dossier', { replace: true })}>
              Open parcel in your dossier
            </button>
          )}
          {s.perfectCycle && (
            <p className="small accent">
              Perfect cycle +{REWARDS.perfectCycle.xp} XP +{REWARDS.perfectCycle.francs} francs +1 parcel
            </p>
          )}
        </div>
      </section>

      {!debrief && (
      <section className="card stack" aria-label="Notes">
        {s.minor + s.wrong === 0 && s.pending === 0 ? (
          <p>No errors — clean sheet.</p>
        ) : s.topErrorTag ? (
          <p>Most missed: {s.topErrorTag}</p>
        ) : s.pending > 0 ? (
          <p>Waiting on the grader.</p>
        ) : null}
        {s.masteredNodes.length > 0 && (
          <div className="stack">
            <p className="label">Newly mastered</p>
            <ul className="stack" style={{ margin: 0, paddingLeft: 'var(--space-4)' }}>
              {s.masteredNodes.map((n) => (
                <li key={n.id}>{n.title}</li>
              ))}
            </ul>
          </div>
        )}
      </section>
      )}

      {debrief && (
        <section className="card stack" aria-label="Debrief">
          <h2>Debrief</h2>
          {debrief.note && <p>{debrief.note}</p>}
          {debrief.groups.length === 0 ? (
            <p>A clean interview. Nothing to report.</p>
          ) : (
            debrief.groups.map((g) => (
              <div key={g.tag ?? 'other'} className="stack">
                <div className="row row--between">
                  <h3>{g.tag ?? 'Other'}</h3>
                  <span className="small muted">
                    {g.entries.length} {g.entries.length === 1 ? 'error' : 'errors'}
                  </span>
                </div>
                <ul className="plain-list">
                  {g.entries.map((e) => (
                    <li key={e.turn} className="deb-entry">
                      <span className="label">Turn {e.turn}</span>
                      <span className="label deb-entry__tag">You wrote</span>
                      <p lang="fr" className="deb-entry__line deb-entry__yours">
                        {e.original}
                      </p>
                      {e.corrected.trim() && <span className="label deb-entry__tag">Better</span>}
                      {e.corrected.trim() && (
                        <div className="row sum-item__french">
                          <span lang="fr" className="sum-item__text">
                            {e.corrected}
                          </span>
                          <SpeakButton text={e.corrected} voice={voice} label="Play the correct version" />
                        </div>
                      )}
                      {e.explanation && <p className="small muted">{e.explanation}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
          <p className="small muted">
            {debrief.cleanTurns} of {debrief.totalTurns} {debrief.totalTurns === 1 ? 'turn' : 'turns'} had no errors
          </p>
        </section>
      )}

      {s.cards.length > 0 && (
        <section className="card stack" aria-label="Exercises">
          <p className="label">Exercises</p>
          <ul className="plain-list sum-list">
            {s.cards.map((c) => {
              const attempt = s.attempts.find((a) => a.cardId === c.id);
              const french = c.shape === 'dictation' && !!attempt && attempt.verdict !== 'pending';
              const isProduction = c.shape === 'translate' || c.shape === 'situation';
              return (
                <li key={c.id} className="sum-item" data-shape={c.shape}>
                  <span className="label">{SHAPE_LABEL[c.shape]}</span>
                  {c.shape === 'dictation' && french ? (
                    <div className="row sum-item__french">
                      <span lang="fr" className="sum-item__text">
                        {c.reference}
                      </span>
                      <SpeakButton text={c.reference} voice={voice} label="Play the sentence" />
                    </div>
                  ) : (
                    <span className="sum-item__text">{exerciseText(c, attempt)}</span>
                  )}
                  {isProduction && attempt && attempt.verdict !== 'pending' && attempt.corrected.trim() && (
                    <div className="row sum-item__french">
                      <span lang="fr" className="sum-item__text">
                        {attempt.corrected}
                      </span>
                      <SpeakButton text={attempt.corrected} voice={voice} label="Play the correct version" />
                    </div>
                  )}
                  <span className="small muted">{attempt ? VERDICT_WORD[attempt.verdict] : 'Not answered'}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="stack" style={{ marginTop: 'auto' }}>
        {debrief ? (
          <>
            <button type="button" className="btn btn--primary btn--big btn--block" onClick={() => navigate('/dossier', { replace: true })}>
              Back to the dossier
            </button>
            {caseNodeId && (
              <button type="button" className="btn btn--block" onClick={() => navigate(`/conversation/${caseNodeId}`, { replace: true })}>
                Another interview
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" className="btn btn--primary btn--big btn--block" onClick={() => navigate('/', { replace: true })}>
              Done
            </button>
            {startError && (
              <p role="alert" className="small">
                {startError}
              </p>
            )}
            <button type="button" className="btn btn--block" disabled={starting} onClick={() => void another()}>
              {starting ? 'Setting the scene…' : 'Another session'}
            </button>
          </>
        )}
      </div>
    </main>
  );
}
