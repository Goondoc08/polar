import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ExerciseRunner } from '../components/ExerciseRunner';
import { DICTATION_SLOW_RATE } from '../domain/constants';
import type { Attempt, Card } from '../domain/types';
import { makeAttempt, makeCard } from '../test/factories';

const speech = vi.hoisted(() => ({
  available: true,
  speakFrench: vi.fn(async () => {}),
  stopSpeaking: vi.fn(),
}));

vi.mock('../audio/speak', () => ({
  isSpeechAvailable: () => speech.available,
  hasFrenchVoice: () => speech.available,
  speakFrench: speech.speakFrench,
  stopSpeaking: speech.stopSpeaking,
  listFrenchVoices: () => [],
  onVoicesChanged: () => () => {},
}));

/** The stylesheet text. The test setup turns CSS off, so it is read from disk (no node types here). */
async function readSessionCss(): Promise<string> {
  // @ts-expect-error node:fs has no type declarations in this project
  const fs = (await import('node:fs')) as { readFileSync: (p: string, enc: string) => string };
  return fs.readFileSync('src/styles/session.css', 'utf8');
}

const SENTENCE = 'Je suis fatigué ce soir.';
const PASSAGE = 'Marie habite à Lyon avec son chat. Elle travaille dans une boulangerie.';

const dictation = (): Card =>
  makeCard({ shape: 'dictation', prompt: 'Listen and type what you hear.', reference: SENTENCE });
const reading = (): Card =>
  makeCard({
    shape: 'reading',
    prompt: 'Where does Marie work?',
    reference: 'She works in a bakery.',
    passage: PASSAGE,
  });
const translate = (): Card => makeCard({ shape: 'translate', prompt: 'I am tired.', reference: SENTENCE });

function runner(card: Card, verdict: Attempt['verdict'] = 'correct') {
  return render(
    <ExerciseRunner
      cards={[card]}
      attempts={[]}
      voice="Thomas"
      onSubmit={async (c, answer) =>
        makeAttempt({
          cardId: c.id,
          shape: c.shape,
          answer,
          verdict,
          corrected: c.reference,
          explanation: 'Because.',
        })
      }
      onDone={() => {}}
    />,
  );
}

beforeEach(() => {
  speech.available = true;
  speech.speakFrench.mockClear();
  speech.stopSpeaking.mockClear();
});

describe('dictation card', () => {
  it('shows a play button, plays once on arrival and never shows the sentence before grading', async () => {
    const user = userEvent.setup();
    runner(dictation());
    expect(screen.getByText('Dictation')).toBeInTheDocument();
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
    expect(speech.speakFrench).toHaveBeenCalledTimes(1);
    expect(speech.speakFrench).toHaveBeenLastCalledWith(SENTENCE, { voice: 'Thomas' });

    const play = screen.getByRole('button', { name: 'Play the sentence' });
    await user.click(play);
    expect(speech.speakFrench).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Play the sentence slowly' }));
    expect(speech.speakFrench).toHaveBeenLastCalledWith(SENTENCE, { voice: 'Thomas', rate: DICTATION_SLOW_RATE });
    expect(DICTATION_SLOW_RATE).toBeLessThan(1);
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
  });

  it('reveals the sentence with its play button after grading, without reading it a second time', async () => {
    const user = userEvent.setup();
    runner(dictation());
    const field = screen.getByLabelText('Your French');
    await user.click(field);
    await user.paste('je suis fatigue ce soir');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    const corrected = await screen.findByTestId('corrected');
    expect(corrected).toHaveTextContent(SENTENCE);
    expect(screen.getByText('What was said')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play the correct version' })).toBeInTheDocument();
    expect(screen.getByText('Because.')).toBeInTheDocument();
    expect(speech.speakFrench).toHaveBeenCalledTimes(1); // only the arrival play
  });

  it('stops speech when the runner closes', () => {
    const { unmount } = runner(dictation());
    speech.stopSpeaking.mockClear();
    unmount();
    expect(speech.stopSpeaking).toHaveBeenCalled();
  });

  it('without a French voice, shows the sentence as text with a note and plays nothing', () => {
    speech.available = false;
    runner(dictation());
    expect(screen.getByText('No French voice on this device. Read it, then type it from memory.')).toBeInTheDocument();
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play the sentence' })).not.toBeInTheDocument();
    expect(speech.speakFrench).not.toHaveBeenCalled();
  });

  it('has a play button of at least 56px in the stylesheet', async () => {
    const css = await readSessionCss();
    const play = css.match(/\.xr__play \{[^}]*\}/)![0];
    expect(Number(/min-width: (\d+)px/.exec(play)![1])).toBeGreaterThanOrEqual(56);
    expect(Number(/min-height: (\d+)px/.exec(play)![1])).toBeGreaterThanOrEqual(56);
  });
});

describe('reading card', () => {
  it('shows the French passage, then the English question, and an answer field for either language', async () => {
    runner(reading());
    expect(screen.getByText('Reading')).toBeInTheDocument();
    const passage = screen.getByRole('region', { name: 'Passage' });
    expect(passage).toHaveTextContent(PASSAGE);
    expect(passage).toHaveAttribute('lang', 'fr');
    expect(screen.getByText('Where does Marie work?')).toBeInTheDocument();
    const field = screen.getByLabelText('Your answer');
    expect(field).toHaveAttribute('lang', 'en');
    expect(field).toHaveAttribute('placeholder', 'Answer in English or French');
    expect(screen.getByRole('group', { name: 'French letters' })).toBeInTheDocument();
  });

  it('reads the passage only on request and never speaks the English feedback', async () => {
    const user = userEvent.setup();
    runner(reading());
    expect(speech.speakFrench).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Read the passage aloud' }));
    expect(speech.speakFrench).toHaveBeenCalledWith(PASSAGE, { voice: 'Thomas' });
    speech.speakFrench.mockClear();

    await user.click(screen.getByLabelText('Your answer'));
    await user.paste('In a bakery');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByTestId('corrected')).toHaveTextContent('She works in a bakery.');
    expect(screen.getByText('Expected answer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play the correct version' })).not.toBeInTheDocument();
    expect(speech.speakFrench).not.toHaveBeenCalled();
  });
});

describe('layout is the same for every kind', () => {
  const structure = (container: HTMLElement) => {
    const xr = container.querySelector('.xr')!;
    return {
      children: Array.from(xr.children).map((c) => c.className.split(' ')[0]),
      prompt: xr.querySelector('.xr__prompt')!.tagName,
      stage: Array.from(xr.querySelector('.xr__stage')!.children).map((c) => c.className.split(' ')[1]),
      action: xr.lastElementChild!.className.includes('xr__action'),
    };
  };

  it('has the same prompt, stage and action structure for translate, dictation and reading', () => {
    const shapes = [translate(), dictation(), reading()].map((card) => {
      const { container, unmount } = runner(card);
      const s = structure(container);
      unmount();
      return s;
    });
    expect(shapes[1]).toEqual(shapes[0]);
    expect(shapes[2]).toEqual(shapes[0]);
    expect(shapes[0].children).toEqual(['xr__top', 'paper', 'xr__stage', 'btn']);
    expect(shapes[0].stage).toEqual(['xr__answer', 'xr__feedback']);
    expect(shapes[0].action).toBe(true);
  });

  it('keeps the same stage and action nodes through feedback on a dictation and a reading card', async () => {
    const user = userEvent.setup();
    for (const card of [dictation(), reading()]) {
      const { container, unmount } = runner(card);
      const stage = container.querySelector('.xr__stage')!;
      const action = container.querySelector('.xr__action')!;
      const prompt = screen.getByRole('region', { name: 'Prompt' });
      await user.click(screen.getByLabelText(/^Your (French|answer)$/));
      await user.paste('x');
      await user.click(screen.getByRole('button', { name: 'Submit' }));
      await screen.findByTestId('corrected');
      expect(container.querySelector('.xr__stage')).toBe(stage);
      expect(container.querySelector('.xr__action')).toBe(action);
      expect(screen.getByRole('region', { name: 'Prompt' })).toBe(prompt);
      expect(within(stage as HTMLElement).getAllByText(/./).length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('gives the prompt box one definite height and lets the passage scroll inside it', async () => {
    const css = await readSessionCss();
    const prompt = css.match(/\.xr__prompt \{[^}]*\}/)![0];
    expect(prompt).toMatch(/height: clamp\(/);
    expect(prompt).toMatch(/overflow: hidden/);
    expect(prompt).not.toMatch(/max-height/);
    expect(css.match(/\.xr__passage \{[^}]*\}/)![0]).toMatch(/overflow-y: auto/);
    expect(css).toMatch(/\.xr__passage-wrap::after/);
  });
});

describe('reading passage sheet', () => {
  it('opens the whole passage in a sheet with its own play button and a Close button', async () => {
    const user = userEvent.setup();
    runner(reading());
    await user.click(screen.getByRole('button', { name: 'Open passage' }));
    const sheet = screen.getByRole('dialog', { name: 'Passage' });
    expect(within(sheet).getByText(PASSAGE)).toHaveAttribute('lang', 'fr');
    await user.click(within(sheet).getByRole('button', { name: 'Play the passage' }));
    expect(speech.speakFrench).toHaveBeenCalledWith(PASSAGE, { voice: 'Thomas' });
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The in-box preview is still there and scrollable.
    expect(screen.getByRole('region', { name: 'Passage' })).toHaveTextContent(PASSAGE);
  });

  it('has no Open passage button on other kinds', () => {
    runner(translate());
    expect(screen.queryByRole('button', { name: 'Open passage' })).not.toBeInTheDocument();
  });

  it('keeps the control, the prompt height and the accent row within a 360px screen', async () => {
    const css = await readSessionCss();
    expect(css.match(/\.xr__open \{[^}]*\}/)![0]).toMatch(/min-height: var\(--tap\)/);
    const prompt = css.match(/\.xr__prompt \{[^}]*\}/)![0];
    expect(prompt).toContain('height: clamp(110px, calc(var(--vvh, 100dvh) * 0.31), 300px);');
    const key = css.match(/\.accent-row__key \{[^}]*\}/)![0];
    expect(key).toMatch(/min-width: 0;/);
    expect(key).toMatch(/flex: 1 1 0;/);
    expect(key).toMatch(/min-height: var\(--tap\)/);
  });
});

describe('feedback order', () => {
  it('shows verdict, corrected version, explanation, tags, then your answer', async () => {
    const user = userEvent.setup();
    render(
      <ExerciseRunner
        cards={[translate()]}
        attempts={[]}
        voice="Thomas"
        onSubmit={async (c, answer) =>
          makeAttempt({
            cardId: c.id,
            shape: c.shape,
            answer,
            verdict: 'minor',
            corrected: SENTENCE,
            explanation: 'Mind the accent.',
            errorTags: ['spelling and accents'],
          })
        }
        onDone={() => {}}
      />,
    );
    await user.click(screen.getByLabelText('Your French'));
    await user.paste('Je suis fatigue ce soir');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByTestId('corrected');
    const text = document.querySelector('.xr__feedback')!.textContent!;
    const order = ['Almost', 'Correct version', SENTENCE, 'Mind the accent.', 'spelling and accents', 'Your answer', 'Je suis fatigue ce soir'];
    const at = order.map((s) => text.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});
