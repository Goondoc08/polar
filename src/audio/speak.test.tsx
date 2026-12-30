import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import { ExerciseRunner } from '../components/ExerciseRunner';
import { useFrenchVoice } from '../hooks/useFrenchVoice';
import { makeCard } from '../test/factories';
import { hasFrenchVoice, isSpeechAvailable, resetVoiceWait, VOICES_LATE_MS, whenVoicesReady } from './speak';

interface FakeVoice {
  name: string;
  lang: string;
}

/** A stand-in for window.speechSynthesis whose voice list can change, like Android's. */
function installSynth(initial: FakeVoice[]) {
  const listeners = new Set<() => void>();
  const synth = {
    voices: initial,
    getVoices: () => synth.voices,
    addEventListener: (_type: string, cb: () => void) => void listeners.add(cb),
    removeEventListener: (_type: string, cb: () => void) => void listeners.delete(cb),
    speak: vi.fn(),
    cancel: vi.fn(),
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
  return {
    setVoices(v: FakeVoice[]) {
      synth.voices = v;
      listeners.forEach((cb) => cb());
    },
    listenerCount: () => listeners.size,
    speak: synth.speak,
  };
}

const EN = { name: 'Samantha', lang: 'en-US' };
const FR = { name: 'Thomas', lang: 'fr-FR' };

beforeEach(() => {
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(t: string) { this.text = t; } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  // @ts-expect-error removing the stand-in
  delete window.speechSynthesis;
  resetVoiceWait();
  vi.useRealTimers();
});

describe('hasFrenchVoice', () => {
  it('is false with no speech, false with only other languages, true with a French voice', () => {
    expect(isSpeechAvailable()).toBe(false);
    expect(hasFrenchVoice()).toBe(false);
    const s = installSynth([EN]);
    expect(isSpeechAvailable()).toBe(true);
    expect(hasFrenchVoice()).toBe(false);
    s.setVoices([EN, { name: 'Amélie', lang: 'fr-CA' }]);
    expect(hasFrenchVoice()).toBe(true);
  });
});

describe('whenVoicesReady', () => {
  it('resolves true at once when a French voice is already listed', async () => {
    installSynth([FR]);
    await expect(whenVoicesReady()).resolves.toBe(true);
  });

  it('resolves true as soon as a French voice arrives, and stops listening', async () => {
    const s = installSynth([]);
    const p = whenVoicesReady(5000);
    expect(s.listenerCount()).toBe(1);
    s.setVoices([FR]);
    await expect(p).resolves.toBe(true);
    expect(s.listenerCount()).toBe(0);
  });

  it('ignores a voice list change that adds no French voice and times out false', async () => {
    const s = installSynth([]);
    const p = whenVoicesReady(30);
    s.setVoices([EN]);
    await expect(p).resolves.toBe(false);
    expect(s.listenerCount()).toBe(0);
  });

  it('resolves false at once when the list has loaded without French', async () => {
    const s = installSynth([EN]);
    await expect(whenVoicesReady(5000)).resolves.toBe(false);
    expect(s.listenerCount()).toBe(0);
  });

  it('resolves false at once with no speech synthesis', async () => {
    await expect(whenVoicesReady()).resolves.toBe(false);
  });
});

describe('useFrenchVoice', () => {
  it('follows the voice list as the browser loads it', () => {
    const s = installSynth([]);
    const { result } = renderHook(() => useFrenchVoice());
    expect(result.current).toBe(false);
    act(() => s.setVoices([EN]));
    expect(result.current).toBe(false);
    act(() => s.setVoices([EN, FR]));
    expect(result.current).toBe(true);
  });
});

describe('dictation card against real voice detection', () => {
  const dictation = () =>
    makeCard({ shape: 'dictation', prompt: 'Listen and type what you hear.', reference: 'Je suis fatigué ce soir.' });
  const runner = () =>
    render(
      <ExerciseRunner cards={[dictation()]} attempts={[]} voice="" onSubmit={async () => { throw new Error('unused'); }} onDone={() => {}} />,
    );

  it('shows the text fallback on a device with speech but no French voice', () => {
    installSynth([EN]);
    runner();
    expect(screen.getByText('No French voice on this device. Read it, then type it from memory.')).toBeInTheDocument();
    expect(screen.getByText('Je suis fatigué ce soir.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play the sentence' })).not.toBeInTheDocument();
  });

  it('keeps the sentence hidden while the voice loads late, then plays it once', () => {
    const s = installSynth([]);
    runner();
    expect(screen.getByText('Loading the French voice…')).toBeInTheDocument();
    expect(screen.queryByText('Je suis fatigué ce soir.')).not.toBeInTheDocument();
    expect(s.speak).not.toHaveBeenCalled();
    act(() => s.setVoices([FR]));
    expect(s.speak).toHaveBeenCalledTimes(1);
    act(() => s.setVoices([FR, EN]));
    expect(s.speak).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Play the sentence' })).toBeInTheDocument();
    expect(screen.queryByText('Je suis fatigué ce soir.')).not.toBeInTheDocument();
  });

  it('shows the sentence as text once the voices have had their time and none is French', () => {
    vi.useFakeTimers();
    installSynth([]);
    runner();
    expect(screen.queryByText('Je suis fatigué ce soir.')).not.toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(VOICES_LATE_MS + 50));
    expect(screen.getByText('Je suis fatigué ce soir.')).toBeInTheDocument();
  });
});
