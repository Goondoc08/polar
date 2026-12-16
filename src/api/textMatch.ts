// Local answer comparison, shared by the fixture client and dictation grading.

import type { GradeResult } from './types';

/** Trim, lowercase, straighten apostrophes, collapse spaces, strip final punctuation. */
export function normaliseAnswer(s: string): string {
  return s
    .replace(/[‘’ʼ`]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?…]+$/u, '')
    .trim();
}

export function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Dictation text as heard: NFC, œ/æ spelled out, lowercase, straight apostrophes, no punctuation of any
 * kind, hyphens as spaces. Apostrophes inside a word stay (s'il, aujourd'hui). Returns the words.
 */
export function dictationWords(s: string): string[] {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[\p{Pd}_]/gu, ' ')
    .replace(/[^\p{L}\p{M}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

const dropApostrophes = (s: string) => s.replace(/'/g, '');

/** The first place two word lists part, put as one English sentence. */
function firstDifference(a: string[], r: string[]): string {
  let p = 0;
  while (p < a.length && p < r.length && a[p] === r[p]) p++;
  if (p >= a.length) return `You left out "${r[p]}".`;
  if (p >= r.length) return `You added "${a[p]}", which is not in the sentence.`;
  if (a.length < r.length && a[p] === r[p + 1]) return `You left out "${r[p]}".`;
  if (a.length > r.length && a[p + 1] === r[p]) return `You added "${a[p]}", which is not in the sentence.`;
  return `You wrote "${a[p]}" where the sentence has "${r[p]}".`;
}

/** Accent or apostrophe slip: names the first word that needs it. */
function slipSentence(a: string[], r: string[]): string {
  for (let i = 0; i < Math.min(a.length, r.length); i++) {
    if (a[i] === r[i]) continue;
    return dropApostrophes(a[i]) === dropApostrophes(r[i])
      ? `The word "${r[i]}" needs its apostrophe.`
      : `The word "${r[i]}" needs its accent.`;
  }
  return 'Check the accents and spelling.';
}

/**
 * Dictation, graded on what can be heard: capitals, punctuation and hyphens are ignored. Equal is
 * Correct; accents or apostrophes missing, or within two edits, is Minor; anything else is Wrong.
 * A Wrong dictation carries no error tag: a missed word is not a spelling error.
 */
export function gradeDictation(answer: string, reference: string): GradeResult {
  const aw = dictationWords(answer);
  const rw = dictationWords(reference);
  const a = aw.join(' ');
  const r = rw.join(' ');
  if (a === r) {
    return { verdict: 'correct', corrected: reference, errorTags: [], explanation: 'That matches exactly.' };
  }
  const aPlain = stripAccents(a);
  const rPlain = stripAccents(r);
  const slip = aPlain === rPlain || dropApostrophes(aPlain) === dropApostrophes(rPlain);
  if (slip || levenshtein(a, r) <= 2 || levenshtein(aPlain, rPlain) <= 2) {
    return {
      verdict: 'minor',
      corrected: reference,
      errorTags: ['spelling and accents'],
      explanation: slip ? slipSentence(aw, rw) : firstDifference(aw, rw),
    };
  }
  return { verdict: 'wrong', corrected: reference, errorTags: [], explanation: firstDifference(aw, rw) };
}
