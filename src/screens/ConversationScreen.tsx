import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getLlmClient } from '../api';
import { LlmError } from '../api/types';
import type { ChatTurn } from '../api/types';
import { AccentRow } from '../components/AccentRow';
import { Sheet } from '../components/Sheet';
import { SpeakButton } from '../components/SpeakButton';
import { ErrorState, Loading } from '../components/States';
import { db } from '../db/db';
import { getSettings } from '../db/seed';
import { CONVERSATION_TURNS } from '../domain/constants';
import type { SkillNode } from '../domain/types';
import { finishConversation, loadCase, openConversation, replyInConversation } from '../services/conversation';
import './../styles/session.css';

interface Message extends ChatTurn {
  id: number;
  /** Partner lines only: the English meaning, shown on request. */
  gloss?: string;
}

interface Problem {
  message: string;
  settings: boolean;
}

function problemOf(e: unknown, fallback: string): Problem {
  return {
    message: e instanceof Error && e.message ? e.message : fallback,
    settings: e instanceof LlmError && (e.kind === 'no_key' || e.kind === 'auth'),
  };
}

function SettingsLink() {
  return (
    <>
      {' '}
      <a href="#/settings">Open Settings</a>
    </>
  );
}

function PartnerBubble({ message, voice }: { message: Message; voice: string }) {
  const [shown, setShown] = useState(false);
  return (
    <li className="cv__msg cv__msg--partner">
      <div className="paper cv__bubble">
        <div className="cv__line">
          <p lang="fr" className="cv__text">
            {message.text}
          </p>
          <SpeakButton text={message.text} voice={voice} label="Play this line" />
        </div>
        {message.gloss ? (
          <>
            <button type="button" className="cv__gloss-btn" aria-expanded={shown} onClick={() => setShown((s) => !s)}>
              {shown ? 'Hide English' : 'Show English'}
            </button>
            {shown ? <p className="cv__gloss small">{message.gloss}</p> : null}
          </>
        ) : null}
      </div>
    </li>
  );
}

export function ConversationScreen() {
  const { nodeId = '' } = useParams();
  const navigate = useNavigate();

  const [node, setNode] = useState<SkillNode | null>(null);
  const [voice, setVoice] = useState('');
  const [loadProblem, setLoadProblem] = useState<Problem | null>(null);
  const [loadTry, setLoadTry] = useState(0);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [replyProblem, setReplyProblem] = useState<Problem | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [finishProblem, setFinishProblem] = useState<Problem | null>(null);
  const [leaving, setLeaving] = useState(false);

  const startedAt = useRef(0);
  const nextId = useRef(1);
  const openedFor = useRef('');
  const transcriptRef = useRef<HTMLOListElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | null>(null);

  const learnerTurns = messages.filter((m) => m.role === 'learner').length;
  const closed = learnerTurns >= CONVERSATION_TURNS && !waiting && !replyProblem && messages.at(-1)?.role === 'partner';
  const turnShown = Math.min(learnerTurns + (closed || waiting || replyProblem ? 0 : 1), CONVERSATION_TURNS) || 1;

  // Load the case and the opening line. Once per case and retry; the transcript lives only in this state.
  useEffect(() => {
    const key = `${nodeId}#${loadTry}`;
    if (openedFor.current === key) return;
    openedFor.current = key;
    setNode(null);
    setLoadProblem(null);
    setMessages([]);
    (async () => {
      try {
        const now = Date.now();
        const found = await loadCase(db, nodeId, now);
        const settings = await getSettings(db);
        const first = await openConversation(getLlmClient(settings), found);
        startedAt.current = now;
        setVoice(settings.voice);
        setMessages([{ id: nextId.current++, role: 'partner', text: first.reply, gloss: first.gloss }]);
        setNode(found);
      } catch (e) {
        setLoadProblem(problemOf(e, 'Could not set the scene.'));
      }
    })();
  }, [nodeId, loadTry]);

  // The newest message scrolls into view.
  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, waiting, replyProblem, finishProblem, closed]);

  // Put the caret back after an accent insert re-renders the field.
  useLayoutEffect(() => {
    if (caretRef.current !== null && textRef.current) {
      const pos = caretRef.current;
      caretRef.current = null;
      textRef.current.setSelectionRange(pos, pos);
    }
  }, [draft]);

  const typing = !!node && !waiting && !replyProblem && !closed;
  useEffect(() => {
    if (typing) textRef.current?.focus();
  }, [typing, learnerTurns]);

  const requestReply = useCallback(
    async (history: Message[]) => {
      if (!node) return;
      setWaiting(true);
      setReplyProblem(null);
      try {
        const settings = await getSettings(db);
        const reply = await replyInConversation(
          getLlmClient(settings),
          node,
          history.map(({ role, text }) => ({ role, text })),
        );
        setMessages((m) => [...m, { id: nextId.current++, role: 'partner', text: reply.reply, gloss: reply.gloss }]);
      } catch (e) {
        setReplyProblem(problemOf(e, 'Could not get a reply. Try again.'));
      } finally {
        setWaiting(false);
      }
    },
    [node],
  );

  function insertAccent(ch: string) {
    const el = textRef.current;
    if (!el) return;
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? start;
    caretRef.current = start + ch.length;
    setDraft(draft.slice(0, start) + ch + draft.slice(end));
  }

  function send() {
    const text = draft.trim();
    if (!typing || !text) return;
    const history = [...messages, { id: nextId.current++, role: 'learner' as const, text }];
    setMessages(history);
    setDraft('');
    void requestReply(history);
  }

  async function seeDebrief() {
    if (!node || finishing) return;
    setFinishing(true);
    setFinishProblem(null);
    try {
      const settings = await getSettings(db);
      const id = await finishConversation(db, getLlmClient(settings), {
        node,
        history: messages.map(({ role, text }) => ({ role, text })),
        startedAt: startedAt.current,
        now: Date.now(),
      });
      navigate(`/summary/${id}`, { replace: true });
    } catch (e) {
      setFinishProblem(problemOf(e, 'Could not write up the report. Try again.'));
      setFinishing(false);
    }
  }

  if (loadProblem) {
    return (
      <main className="page page--no-tabs">
        <ErrorState message={loadProblem.message} onRetry={() => setLoadTry((n) => n + 1)} />
        {loadProblem.settings ? (
          <p className="small" style={{ textAlign: 'center' }}>
            <a href="#/settings">Open Settings</a>
          </p>
        ) : null}
        <button type="button" className="btn btn--quiet" onClick={() => navigate('/')}>
          Back to Home
        </button>
      </main>
    );
  }
  if (!node) {
    return (
      <main className="page page--no-tabs">
        <Loading label="Setting the scene…" />
      </main>
    );
  }

  return (
    <main className="page page--no-tabs xr-page cv">
      <header className="cv__top">
        <button type="button" className="icon-btn" aria-label="Leave the interview" onClick={() => setLeaving(true)}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" strokeLinecap="square" />
          </svg>
        </button>
        <div className="cv__heading">
          <h1 className="cv__title">{node.title}</h1>
          <p className="label" data-testid="turn-count">
            Turn {turnShown} of {CONVERSATION_TURNS}
          </p>
        </div>
      </header>

      <ol className="cv__transcript plain-list" ref={transcriptRef} aria-label="Conversation">
        {messages.map((m) =>
          m.role === 'partner' ? (
            <PartnerBubble key={m.id} message={m} voice={voice} />
          ) : (
            <li key={m.id} className="cv__msg cv__msg--learner">
              <p lang="fr" className="cv__bubble cv__bubble--learner">
                {m.text}
              </p>
            </li>
          ),
        )}
        {waiting ? (
          <li className="cv__msg cv__msg--partner">
            <p className="paper cv__bubble cv__wait" role="status" aria-label="Waiting for a reply">
              …
            </p>
          </li>
        ) : null}
        {replyProblem ? (
          <li className="cv__problem" role="alert">
            <p className="small">
              {replyProblem.message}
              {replyProblem.settings ? <SettingsLink /> : null}
            </p>
            <button type="button" className="btn" onClick={() => void requestReply(messages)}>
              Retry
            </button>
          </li>
        ) : null}
        {finishProblem ? (
          <li className="cv__problem" role="alert">
            <p className="small">
              {finishProblem.message}
              {finishProblem.settings ? <SettingsLink /> : null}
            </p>
          </li>
        ) : null}
      </ol>

      <div className="cv__composer">
        {closed ? (
          <button
            type="button"
            className="btn btn--primary btn--big btn--block"
            disabled={finishing}
            onClick={() => void seeDebrief()}
          >
            {finishing ? 'Writing up the report…' : finishProblem ? 'Retry' : 'See the debrief'}
          </button>
        ) : (
          <>
            <div className="cv__input-row">
              <textarea
                ref={textRef}
                className="textarea cv__field"
                lang="fr"
                autoCapitalize="sentences"
                autoCorrect="on"
                spellCheck={false}
                enterKeyHint="send"
                aria-label="Your reply in French"
                placeholder="Answer in French"
                value={draft}
                readOnly={!typing}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
              />
              <button type="button" className="btn btn--primary cv__send" disabled={!typing || !draft.trim()} onClick={send}>
                Send
              </button>
            </div>
            <AccentRow onInsert={insertAccent} />
          </>
        )}
      </div>

      {leaving && (
        <Sheet label="Leave the interview?" onClose={() => setLeaving(false)}>
          <p>Leave the interview? Nothing from it will be saved.</p>
          <button type="button" className="btn btn--primary btn--block" onClick={() => setLeaving(false)}>
            Stay
          </button>
          <button type="button" className="btn btn--block" onClick={() => navigate('/')}>
            Leave
          </button>
        </Sheet>
      )}
    </main>
  );
}
