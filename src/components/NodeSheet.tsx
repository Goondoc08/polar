import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../db/db';
import { getLlmClient, LlmError } from '../api';
import { abandonSession, startLessonSession } from '../services/session';
import { whenVoicesReady } from '../audio/speak';
import { setManualMastery } from '../services/placement';
import type { NodeView } from '../domain/strength';
import { useSnapshot } from '../hooks/useSnapshot';
import { Bar } from './Bar';
import { NodeStatusGlyph, STATUS_LABEL } from './NodeStatusGlyph';

/** Bottom sheet for one skill node. Reused by the list map now and the Métro map later. */
export function NodeSheet({ view, onClose }: { view: NodeView; onClose: () => void }) {
  const { snapshot } = useSnapshot();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Prefer the live copy so the sheet follows changes made inside it.
  const current = snapshot?.views.find((v) => v.node.id === view.node.id) ?? view;
  const { node, status, strength } = current;
  const manual = node.manualStatus === 'mastered';

  const unmet = snapshot
    ? node.prereqIds
        .filter((p) => {
          const pv = snapshot.views.find((v) => v.node.id === p);
          return pv && pv.status !== 'mastered' && !snapshot.everMasteredIds.has(p);
        })
        .map((p) => snapshot.views.find((v) => v.node.id === p)!.node.title)
    : [];
  const activeSession = snapshot?.activeSession ?? null;
  const locked = status === 'locked';

  async function practice() {
    if (!snapshot) return;
    setBusy(true);
    setProblem('');
    try {
      await startLessonSession(db, getLlmClient(snapshot.settings), {
        now: Date.now(),
        preferredNodeId: node.id,
        speechAvailable: await whenVoicesReady(),
      });
      navigate('/session');
    } catch (e) {
      setProblem(
        e instanceof LlmError || e instanceof Error ? e.message : 'Could not start a session.',
      );
      setBusy(false);
    }
  }

  async function discardAndPractice() {
    if (!activeSession) return;
    setProblem('');
    try {
      await abandonSession(db, activeSession.id);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not discard the session.');
      return;
    }
    await practice();
  }

  async function toggleMastery() {
    setProblem('');
    try {
      await setManualMastery(db, node.id, !manual, Date.now());
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not update this node.');
    }
  }

  return (
    <div
      className="sheet-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-label={node.title}>
        <div className="row row--between">
          <h2>{node.title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M4 4l12 12M16 4 4 16" />
            </svg>
          </button>
        </div>

        <div className="row">
          <span className="tag">{node.cefr}</span>
          <span className="row sheet__status">
            <NodeStatusGlyph status={status} />
            <span>{STATUS_LABEL[status]}</span>
          </span>
        </div>

        <div className="stack sheet__strength">
          <p className="label">Strength {strength}%</p>
          <Bar value={strength} max={100} label="Strength" />
        </div>

        <div className="rule" />

        <div className="paper stack">
          <p className="label sheet__label-ink">Teaching note</p>
          <p className="sheet__note">{node.teachingNote}</p>
        </div>

        {node.canDo ? (
          <div className="stack">
            <p className="label">You can</p>
            <p>{node.canDo}</p>
          </div>
        ) : null}

        {problem ? (
          <p role="alert" className="small">
            {problem}
          </p>
        ) : null}

        <div className="stack">
          {activeSession ? (
            <>
              <p className="small muted">A session is already in progress.</p>
              <button type="button" className="btn btn--primary btn--block" onClick={() => navigate('/session')}>
                Resume
              </button>
              <button
                type="button"
                className="btn btn--block"
                disabled={locked || busy || !snapshot}
                onClick={discardAndPractice}
              >
                Discard it and practise this
              </button>
              <p className="small muted">Unanswered questions are dropped; graded answers are kept.</p>
            </>
          ) : (
            <>
              {locked ? (
                <p className="small muted">
                  Locked.{' '}
                  {unmet.length ? `Practice ${unmet.join(', ')} first.` : 'Practice the earlier stops on this line first.'}
                </p>
              ) : null}
              <button
                type="button"
                className="btn btn--primary btn--block"
                disabled={locked || busy || !snapshot}
                onClick={practice}
              >
                {busy ? 'Setting the scene…' : 'Practice'}
              </button>
            </>
          )}
          {node.type === 'situation' && !locked ? (
            <button type="button" className="btn btn--block" onClick={() => navigate(`/conversation/${node.id}`)}>
              Interview (role-play)
            </button>
          ) : null}
          <button type="button" className="btn btn--block" onClick={toggleMastery}>
            {manual ? 'Clear manual mastery' : 'Mark as mastered'}
          </button>
        </div>
      </div>
    </div>
  );
}
