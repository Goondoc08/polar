import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { needsSettings } from '../api/types';
import { speakFrench, stopSpeaking } from '../audio/speak';
import { useFrenchVoiceStatus, type VoiceStatus } from '../hooks/useFrenchVoice';
import { DICTATION_SLOW_RATE } from '../domain/constants';
import { SHAPE_LABEL } from '../domain/format';
import type { Attempt, Card } from '../domain/types';
import { AccentRow } from './AccentRow';
import { Sheet } from './Sheet';
import { SpeakButton } from './SpeakButton';
import './../styles/session.css';

export interface ExerciseRunnerProps {
  cards: Card[];
  /** Attempts already made in this session. Read once, to find where to resume. */
  attempts: Attempt[];
  voice: string;
  onSubmit: (card: Card, answer: string) => Promise<Attempt>;
  /** If this fails, Finish can be tapped again. */
  onDone: () => void | Promise<void>;
  /** Checked after each answer; true ends the run early. May be async. */
  shouldStopEarly?: (attemptsSoFar: Attempt[]) => boolean | Promise<boolean>;
  /** Rendered at the top, left of the progress bar (the close button). */
  header?: ReactNode;
}

const VERDICT_WORD: Record<Attempt['verdict'], string> = {
  correct: 'Correct',
  minor: 'Almost',
  wrong: 'Not quite',
  pending: 'Saved',
};

function VerdictGlyph({ verdict }: { verdict: Attempt['verdict'] }) {
  const common = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, 'aria-hidden': true } as const;
  if (verdict === 'correct') {
    return (
      <svg {...common}>
        <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="square" />
      </svg>
    );
  }
  if (verdict === 'minor') {
    return (
      <svg {...common}>
        <path d="M5 12c2-3 4-3 7 0s5 3 7 0" strokeLinecap="round" />
      </svg>
    );
  }
  if (verdict === 'wrong') {
    return (
      <svg {...common}>
        <path d="M6 6l12 12M18 6L6 18" strokeLinecap="square" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5V12l3 2" strokeLinecap="round" />
    </svg>
  );
}

function PlayIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" strokeLinejoin="round" />
      <path d="M15.5 9a4 4 0 0 1 0 6" strokeLinecap="round" />
      <path d="M18 6.5a7.5 7.5 0 0 1 0 11" strokeLinecap="round" />
    </svg>
  );
}

/** What the learner is asked. One branch per exercise kind; all sit in the same fixed-height box. */
function PromptBody({
  card,
  voice,
  voiceStatus,
  onOpenPassage,
}: {
  card: Card;
  voice: string;
  voiceStatus: VoiceStatus;
  onOpenPassage: () => void;
}) {
  switch (card.shape) {
    case 'dictation': {
      // The sentence stays hidden until grading, unless there is no voice to hear it with.
      // While the voices are still loading it stays hidden too.
      const canSpeak = voiceStatus === 'yes';
      return (
        <div className="xr__prompt-body">
          <p className="label xr__shape">{SHAPE_LABEL.dictation}</p>
          {canSpeak ? (
            <>
              <div className="xr__listen">
                <button
                  type="button"
                  className="xr__play"
                  aria-label="Play the sentence"
                  onClick={() => void speakFrench(card.reference, { voice })}
                >
                  <PlayIcon size={32} />
                </button>
                <button
                  type="button"
                  className="btn xr__slow"
                  aria-label="Play the sentence slowly"
                  onClick={() => void speakFrench(card.reference, { voice, rate: DICTATION_SLOW_RATE })}
                >
                  Slow
                </button>
              </div>
              <p className="xr__prompt-text">{card.prompt}</p>
            </>
          ) : voiceStatus === 'waiting' ? (
            <p className="small muted" role="status">
              Loading the French voice…
            </p>
          ) : (
            <>
              <p className="small muted">No French voice on this device. Read it, then type it from memory.</p>
              <p lang="fr" className="xr__prompt-text">
                {card.reference}
              </p>
            </>
          )}
        </div>
      );
    }
    case 'reading':
      return (
        <div className="xr__reading">
          <div className="xr__reading-head">
            <p className="label xr__shape">{SHAPE_LABEL.reading}</p>
            <div className="xr__reading-actions">
              <button type="button" className="btn xr__open" onClick={onOpenPassage}>
                Open passage
              </button>
              <SpeakButton text={card.passage ?? ''} voice={voice} label="Read the passage aloud" />
            </div>
          </div>
          <div className="xr__passage-wrap">
            <div className="xr__passage" lang="fr" tabIndex={0} role="region" aria-label="Passage">
              {card.passage}
            </div>
          </div>
          <p className="xr__question">{card.prompt}</p>
        </div>
      );
    default:
      return (
        <div className="xr__prompt-body">
          <p className="label xr__shape">{SHAPE_LABEL[card.shape]}</p>
          <p className="xr__prompt-text">{card.prompt}</p>
        </div>
      );
  }
}

type Phase = 'answering' | 'grading' | 'feedback';

export function ExerciseRunner({ cards, attempts, voice, onSubmit, onDone, shouldStopEarly, header }: ExerciseRunnerProps) {
  const [done, setDone] = useState<Attempt[]>(() => attempts.filter((a) => cards.some((c) => c.id === a.cardId)));
  const [idx, setIdx] = useState(() => {
    const answered = new Set(attempts.map((a) => a.cardId));
    const first = cards.findIndex((c) => !answered.has(c.id));
    return first === -1 ? cards.length : first;
  });
  const [answer, setAnswer] = useState('');
  const [phase, setPhase] = useState<Phase>('answering');
  const [result, setResult] = useState<Attempt | null>(null);
  const [error, setError] = useState<{ message: string; settings: boolean } | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const [passageOpen, setPassageOpen] = useState(false);

  const voiceStatus = useFrenchVoiceStatus();
  const hasVoice = voiceStatus === 'yes';
  const textRef = useRef<HTMLTextAreaElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const caretRef = useRef<number | null>(null);
  const finishedRef = useRef(false);

  const card: Card | undefined = cards[idx];
  const isLast = idx >= cards.length - 1;

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    Promise.resolve()
      .then(onDone)
      .catch(() => {
        finishedRef.current = false;
        setAdvancing(false);
      });
  }, [onDone]);

  // Everything was already answered (resumed after the last answer): hand straight back.
  useEffect(() => {
    if (!card) finish();
  }, [card, finish]);

  // Fresh card: focus the field.
  useEffect(() => {
    if (card && phase === 'answering') textRef.current?.focus();
  }, [card, phase]);

  // A dictation card plays once as it appears (the learner's tap on Next or Start allows it), or as
  // soon as the voice has loaded; any speech stops when the card changes or the runner closes.
  const cardId = card?.id;
  const cardShape = card?.shape;
  const cardReference = card?.reference;
  const playedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!cardId || playedFor.current === cardId) return;
    if (cardShape === 'dictation' && hasVoice && cardReference && phase === 'answering') {
      playedFor.current = cardId;
      void speakFrench(cardReference, { voice });
    }
    // Once per card: neither the chosen voice nor the phase may replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardId, hasVoice]);
  useEffect(() => {
    if (!cardId) return;
    return () => stopSpeaking();
  }, [cardId]);

  // Feedback up: focus Next, and read the corrected French aloud once. Dictation already played
  // the sentence and reading answers are English, so only production cards are read here.
  useEffect(() => {
    if (phase !== 'feedback' || !result) return;
    actionRef.current?.focus();
    if (card && (card.shape === 'translate' || card.shape === 'situation') && result.verdict !== 'pending' && result.corrected.trim()) {
      void speakFrench(result.corrected, { voice });
    }
    // Once per result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, result]);

  // Put the caret back after an accent insert re-renders the field.
  useLayoutEffect(() => {
    if (caretRef.current !== null && textRef.current) {
      const pos = caretRef.current;
      caretRef.current = null;
      textRef.current.setSelectionRange(pos, pos);
    }
  }, [answer]);

  function insertAccent(ch: string) {
    const el = textRef.current;
    if (!el) return;
    const start = el.selectionStart ?? answer.length;
    const end = el.selectionEnd ?? start;
    caretRef.current = start + ch.length;
    setAnswer(answer.slice(0, start) + ch + answer.slice(end));
  }

  async function submit() {
    if (!card || phase !== 'answering' || !answer.trim()) return;
    setPhase('grading');
    setError(null);
    try {
      const attempt = await onSubmit(card, answer.trim());
      setResult(attempt);
      setDone((d) => [...d, attempt]);
      setPhase('feedback');
    } catch (e) {
      setError({
        message: e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.',
        settings: needsSettings(e),
      });
      setPhase('answering');
    }
  }

  async function next() {
    if (phase !== 'feedback' || advancing) return;
    let stop = false;
    if (!isLast && shouldStopEarly) {
      setAdvancing(true);
      try {
        stop = await shouldStopEarly(done);
      } catch {
        stop = false;
      }
      setAdvancing(false);
    }
    if (isLast || stop) {
      setAdvancing(true);
      finish();
      return;
    }
    setIdx(idx + 1);
    setPassageOpen(false);
    setAnswer('');
    setResult(null);
    setPhase('answering');
  }

  const total = cards.length;
  const answered = Math.min(done.length, total);

  if (!card) return null;

  const feedbackShown = phase === 'feedback' && result !== null;
  const isReading = card.shape === 'reading';
  const actionLabel =
    phase === 'grading' ? 'Checking…' : phase === 'feedback' ? (isLast ? 'Finish' : 'Next') : 'Submit';
  const actionDisabled =
    phase === 'grading' || advancing || (phase === 'answering' && !answer.trim());

  return (
    <div className="xr">
      <div className="xr__top">
        {header}
        <div className="xr__progress">
          <div
            className="bar"
            role="progressbar"
            aria-label="Progress"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={answered}
          >
            <span style={{ width: `${total ? (answered / total) * 100 : 0}%` }} />
          </div>
          <span className="small muted xr__count">
            {answered} / {total}
          </span>
        </div>
      </div>

      <section className="paper xr__prompt" aria-label="Prompt" key={card.id}>
        <PromptBody card={card} voice={voice} voiceStatus={voiceStatus} onOpenPassage={() => setPassageOpen(true)} />
      </section>

      {/* One grid cell holds both the answer and the feedback, stacked. Only visibility changes
          between them, so nothing above or below ever moves. */}
      <div className="xr__stage" data-phase={phase}>
        <div className="xr__pane xr__answer" aria-hidden={feedbackShown} inert={feedbackShown}>
          <textarea
            ref={textRef}
            className="textarea xr__field"
            lang={isReading ? 'en' : 'fr'}
            autoCapitalize="sentences"
            autoCorrect="on"
            spellCheck={false}
            rows={3}
            enterKeyHint="send"
            aria-label={isReading ? 'Your answer' : 'Your French'}
            placeholder={
              isReading ? 'Answer in English or French' : card.shape === 'dictation' ? 'Type what you hear' : 'Type or dictate in French'
            }
            value={answer}
            readOnly={phase === 'grading'}
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <AccentRow onInsert={insertAccent} />
          <p className="small xr__error" role={error ? 'alert' : undefined}>
            {error?.message ?? ''}
            {error?.settings ? (
              <>
                {' '}
                <a href="#/settings">Open Settings</a>
              </>
            ) : null}
          </p>
        </div>

        <div
          className="xr__pane xr__feedback card"
          aria-hidden={!feedbackShown}
          inert={!feedbackShown}
          data-verdict={result?.verdict}
        >
          {feedbackShown && (
            <div className="stack">
              <p className="xr__verdict" role="status">
                <VerdictGlyph verdict={result.verdict} />
                <span>{VERDICT_WORD[result.verdict]}</span>
              </p>
              {result.verdict === 'pending' ? (
                <p>
                  {result.explanation === 'busy'
                    ? 'Saved — the service is busy; this will be graded shortly.'
                    : "Saved — will be graded when you're back online."}
                </p>
              ) : (
                <>
                  <div>
                    <p className="label">
                      {card.shape === 'dictation' ? 'What was said' : isReading ? 'Expected answer' : 'Correct version'}
                    </p>
                    <div className="row xr__corrected-row">
                      <p lang={isReading ? 'en' : 'fr'} className="xr__corrected" data-testid="corrected">
                        {result.corrected}
                      </p>
                      {!isReading && (
                        <SpeakButton text={result.corrected} voice={voice} label="Play the correct version" />
                      )}
                    </div>
                  </div>
                  {result.explanation && <p className="muted">{result.explanation}</p>}
                  {result.errorTags.length > 0 && (
                    <div className="row xr__tags">
                      {result.errorTags.map((t) => (
                        <span key={t} className="tag">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              )}
              <div>
                <p className="label">Your answer</p>
                <p lang={isReading ? undefined : 'fr'} className="xr__yours">{result.answer}</p>
              </div>
            </div>
          )}
        </div>
      </div>

      <button
        ref={actionRef}
        type="button"
        className="btn btn--primary btn--big btn--block xr__action"
        disabled={actionDisabled}
        // Keep the keyboard as it is while checking: closing it would move the button under the finger.
        onMouseDown={(e) => {
          if (phase === 'answering') e.preventDefault();
        }}
        onClick={() => void (phase === 'feedback' ? next() : submit())}
      >
        {actionLabel}
      </button>

      {passageOpen && isReading && (
        <Sheet label="Passage" onClose={() => setPassageOpen(false)}>
          <div className="row xr__sheet-head">
            <p className="label">{SHAPE_LABEL.reading}</p>
            <SpeakButton text={card.passage ?? ''} voice={voice} label="Play the passage" />
          </div>
          <p lang="fr" className="xr__sheet-passage">
            {card.passage}
          </p>
          <button type="button" className="btn btn--primary btn--block" onClick={() => setPassageOpen(false)}>
            Close
          </button>
        </Sheet>
      )}
    </div>
  );
}
