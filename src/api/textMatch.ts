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

/** Dictation: exact = correct; accents only or a couple of typos = minor; else wrong. */
export function gradeDictation(answer: string, reference: string): GradeResult {
  const a = normaliseAnswer(answer);
  const r = normaliseAnswer(reference);
  if (a === r) {
    return { verdict: 'correct', corrected: reference, errorTags: [], explanation: 'That matches exactly.' };
  }
  if (stripAccents(a) === stripAccents(r) || levenshtein(a, r) <= 2) {
    return {
      verdict: 'minor',
      corrected: reference,
      errorTags: ['spelling and accents'],
      explanation: 'Close: check the accents and spelling.',
    };
  }
  return {
    verdict: 'wrong',
    corrected: reference,
    errorTags: ['spelling and accents'],
    explanation: 'What you typed differs from what was said; listen again for the exact words.',
  };
}
