// All French audio goes through speakFrench(). To move to a paid voice service later,
// replace the body of this one function; nothing else in the app touches speechSynthesis.

export interface SpeakOptions {
  /** speechSynthesis voice name; '' or undefined picks the first French voice. */
  voice?: string;
  /** 1 is normal speed. */
  rate?: number;
}

function synth(): SpeechSynthesis | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
}

export function isSpeechAvailable(): boolean {
  return synth() !== null;
}

/** French voices the browser offers. May be empty until the browser has loaded its voice list. */
export function listFrenchVoices(): SpeechSynthesisVoice[] {
  const s = synth();
  if (!s) return [];
  // France first: Android lists "French Canada" (fr_CA) ahead of "French France" (fr_FR),
  // and the first entry is the default voice. Android writes the tag with an underscore.
  const isFrance = (v: SpeechSynthesisVoice) => /^fr[-_]fr/i.test(v.lang);
  return s
    .getVoices()
    .filter((v) => v.lang.toLowerCase().startsWith('fr'))
    .sort((a, b) => Number(isFrance(b)) - Number(isFrance(a)));
}

/** True when the device has at least one French voice. Having speech synthesis alone is not enough to answer a dictation. */
export function hasFrenchVoice(): boolean {
  return listFrenchVoices().length > 0;
}

/** How long after the app opens a missing French voice may still be on its way. */
export const VOICES_LATE_MS = 2500;
let voicesAskedAt: number | null = null;

/** Asks the browser for its voices, which is what makes Android start loading them. Called at launch. */
export function warmUpVoices(): void {
  voicesAskedAt ??= Date.now();
  synth()?.getVoices();
}

/** For tests: forget when the voices were first asked for. */
export function resetVoiceWait(): void {
  voicesAskedAt = null;
}

/** Milliseconds the browser may still need before "no French voice" can be believed. 0 when it is settled. */
export function voiceWaitLeft(): number {
  const s = synth();
  if (!s || hasFrenchVoice()) return 0;
  // A list with other languages in it has loaded; this device has no French.
  if (s.getVoices().length > 0) return 0;
  voicesAskedAt ??= Date.now();
  return Math.max(0, voicesAskedAt + VOICES_LATE_MS - Date.now());
}

/** Calls back whenever the browser's voice list changes (it loads asynchronously on Android). */
export function onVoicesChanged(cb: () => void): () => void {
  const s = synth();
  if (!s || typeof s.addEventListener !== 'function') return () => {};
  s.addEventListener('voiceschanged', cb);
  return () => s.removeEventListener('voiceschanged', cb);
}

/** Speak French text. Resolves when speech ends, is cancelled, or is unavailable. Never throws. */
export function speakFrench(text: string, options: SpeakOptions = {}): Promise<void> {
  const s = synth();
  if (!s || !text.trim()) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      s.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'fr-FR';
      u.rate = options.rate ?? 0.95;
      const voices = listFrenchVoices();
      const chosen = (options.voice && voices.find((v) => v.name === options.voice)) || voices[0];
      if (chosen) {
        u.voice = chosen;
        u.lang = chosen.lang;
      }
      u.onend = () => resolve();
      u.onerror = () => resolve();
      s.speak(u);
    } catch {
      resolve();
    }
  });
}

export function stopSpeaking(): void {
  synth()?.cancel();
}

/**
 * Resolves true as soon as a French voice is listed, false after `timeoutMs`. Android loads its
 * voices late, so a session that starts on a cold load waits briefly before it plans dictation.
 */
export function whenVoicesReady(timeoutMs = 2000): Promise<boolean> {
  if (hasFrenchVoice()) return Promise.resolve(true);
  if (!synth() || synth()!.getVoices().length > 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    let off: () => void = () => {};
    const finish = (found: boolean) => {
      clearTimeout(timer);
      off();
      resolve(found);
    };
    const timer = setTimeout(() => finish(hasFrenchVoice()), timeoutMs);
    off = onVoicesChanged(() => {
      if (hasFrenchVoice()) finish(true);
    });
  });
}
