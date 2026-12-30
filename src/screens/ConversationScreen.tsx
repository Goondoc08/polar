import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { getLlmClient } from '../api';
import { needsSettings } from '../api/types';
import type { ChatTurn } from '../api/types';
import { AccentRow } from '../components/AccentRow';
import { Sheet } from '../components/Sheet';
import { stopSpeaking } from '../audio/speak';
import { SpeakButton } from '../components/SpeakButton';
import { ErrorState, Loading } from '../components/States';
import { db } from '../db/db';
import { getSettings } from '../db/seed';
import { CONVERSATION_TURNS } from '../domain/constants';
import type { SkillNode } from '../domain/types';
import { loadCase, openConversation, replyInConversation, requestDebrief, saveConversation } from '../services/conversation';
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
    settings: needsSettings(e),
  };
}

function SettingsLink({ onOpen }: { onOpen: () => void }) {
  return (
    <>
      {' '}
      <a
        href="#/settings"
        onClick={(e) => {
          // Leaving drops the interview, so this asks first like every other way out.
          e.preventDefault();
          onOpen();
        }}
      >
        Open Settings
      </a>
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
  /** Where Leave goes while the leave sheet is up. */
  const [leaving, setLeaving] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const startedAt = useRef(0);
  const nextId = useRef(1);
  const openedFor = useRef('');
  const transcriptRef = useRef<HTMLOListElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<number | null>(null);
  /** False once the screen is gone: a debrief that comes back after that is dropped, never saved. */
  const here = useRef(true);
  /** The hash this screen sits at, and whether a spare history entry is already pushed for the back guard. */
  const guardHash = useRef('');
  const guardPushed = useRef(false);
  const goingOut = useRef(false);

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

  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      stopSpeaking();
    };
  }, []);

  // While there is an unsaved interview, closing the tab asks first, and the back button opens the
  // leave sheet instead of leaving. HashRouter has no navigation blocker, so a spare history entry
  // with the same address absorbs the back press (the address does not change, so nothing re-renders
  // away); popstate then puts the entry back and opens the sheet.
  const guarded = learnerTurns > 0 && !saved;
  useEffect(() => {
    if (!guarded) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const onPop = () => {
      if (goingOut.current || window.location.hash !== guardHash.current) return;
      window.history.pushState(window.history.state, '', window.location.href);
      setLeaving('/');
    };
    guardHash.current = window.location.hash;
    if (!guardPushed.current) {
      window.history.pushState(window.history.state, '', window.location.href);
      guardPushed.current = true;
    }
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('popstate', onPop);
    };
  }, [guarded]);

  // The newest message scrolls into view.
  // A partner line is shown from its first word, even when only part of it fits above the keyboard.
  const showNewest = useCallback(() => {
    const el = transcriptRef.current;
    if (!el) return;
    const last = el.lastElementChild as HTMLElement | null;
    const fromTop = last?.classList.contains('cv__msg--partner') ? last.offsetTop - el.offsetTop : el.scrollHeight;
    el.scrollTop = Math.min(fromTop, el.scrollHeight);
  }, []);
  useEffect(showNewest, [showNewest, messages.length, waiting, replyProblem, finishProblem, closed, node]);
  // The keyboard opening or closing changes how much fits.
  useEffect(() => {
    const el = transcriptRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(showNewest);
    watch.observe(el);
    return () => watch.disconnect();
  }, [showNewest, node]);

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

  /**
   * Leaves for good. The guard's spare history entry goes first: left behind, the phone's Back
   * button would land on this interview again and start a new, paid one.
   */
  async function goOut(to: string) {
    if (goingOut.current) return;
    goingOut.current = true;
    if (guardPushed.current && window.location.hash === guardHash.current) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 500);
        window.addEventListener(
          'popstate',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        window.history.back();
      });
    }
    navigate(to, { replace: true });
  }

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
      const history = messages.map(({ role, text }) => ({ role, text }));
      const debrief = await requestDebrief(getLlmClient(settings), node, history);
      // The learner left while the report was being written: save nothing, pay nothing.
      if (!here.current) return;
      setSaving(true);
      const id = await saveConversation(db, { node, history, debrief, startedAt: startedAt.current, now: Date.now() });
      if (!here.current) return;
      setSaved(true);
      await goOut(`/summary/${id}`);
    } catch (e) {
      if (!here.current) return;
      setFinishProblem(problemOf(e, 'Could not write up the report. Try again.'));
      setFinishing(false);
      setSaving(false);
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
        <button type="button" className="icon-btn" aria-label="Leave the interview" disabled={saving} onClick={() => setLeaving('/')}>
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
              {replyProblem.settings ? <SettingsLink onOpen={() => setLeaving('/settings')} /> : null}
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
              {finishProblem.settings ? <SettingsLink onOpen={() => setLeaving('/settings')} /> : null}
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
              <button
                type="button"
                className="btn btn--primary cv__send"
                disabled={!typing || !draft.trim()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={send}
              >
                Send
              </button>
            </div>
            <AccentRow onInsert={insertAccent} />
          </>
        )}
      </div>

      {leaving && (
        <Sheet label="Leave the interview?" onClose={() => setLeaving(null)}>
          <p>Leave the interview? Nothing from it will be saved.</p>
          <button type="button" className="btn btn--primary btn--block" onClick={() => setLeaving(null)}>
            Stay
          </button>
          <button type="button" className="btn btn--block" disabled={saving} onClick={() => {
              // From here on a debrief still being written is dropped.
              here.current = false;
              void goOut(leaving);
            }}>
            Leave
          </button>
        </Sheet>
      )}
    </main>
  );
}
