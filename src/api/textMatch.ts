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

const UNITS = [
  'zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize',
  'quatorze', 'quinze', 'seize', 'dix sept', 'dix huit', 'dix neuf',
];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre vingt', 'quatre vingt'];

/** A whole number below a million in French words, hyphens as spaces: 80 is "quatre vingts", 71 "soixante et onze". */
export function numberInWords(n: number): string {
  if (n < 20) return UNITS[n];
  if (n < 100) {
    const ten = Math.floor(n / 10);
    const rest = n - (ten === 7 || ten === 9 ? (ten - 1) * 10 : ten * 10);
    if (rest === 0) return ten === 8 ? 'quatre vingts' : TENS[ten];
    const and = (rest === 1 || rest === 11) && ten < 8 ? ' et ' : ' ';
    return TENS[ten] + and + UNITS[rest];
  }
  const size = n < 1000 ? 100 : 1000;
  const name = size === 100 ? 'cent' : 'mille';
  const count = Math.floor(n / size);
  const rest = n % size;
  // "quatre vingt mille", not "vingts": only a final vingt or cent takes the s.
  const head = count === 1 ? name : `${numberInWords(count).replace(/(vingt|cent)s$/, size === 1000 ? '$1' : '$1s')} ${name}`;
  if (rest === 0) return size === 100 && count > 1 ? `${head}s` : head;
  return `${head} ${numberInWords(rest)}`;
}

/** Digits, clock times and the euro sign as they are said: "15h30" becomes "quinze heures trente". */
function digitsInWords(s: string, feminine: boolean): string {
  const say = (d: string) => {
    const w = numberInWords(Number(d));
    return feminine ? w.replace(/\bun$/, 'une') : w;
  };
  return s
    .replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, '$1')
    .replace(/(\d+),(\d{2})\s*(?:€|euros?(?!\p{L}))/giu, '$1 euros $2 ')
    .replace(/€/g, ' euros ')
    .replace(/(?<!\d)1(er|re|ère)(?!\p{L})/giu, (_m, end: string) => (/er/i.test(end) ? 'premier' : 'première'))
    .replace(/(?<!\d)1(?=\s+heure(?!\p{L}))/giu, 'une')
    .replace(/(?<!\d)(\d{1,2})\s*(?:h(?!\p{L})|:(?=\d{2}))\s*(\d{2}(?!\d))?/giu, (_m, h: string, m?: string) => {
      const hours = Number(h) === 1 ? 'une heure' : `${numberInWords(Number(h)).replace(/\bun$/, 'une')} heures`;
      return ` ${hours} ${m && Number(m) > 0 ? numberInWords(Number(m)) : ''} `;
    })
    .replace(/\d{1,6}(?!\d)/g, (d) => ` ${say(d)} `);
}

/** Words the 1990 spelling reform leaves with their circumflex, because it tells two words apart. */
const KEEPS_CIRCUMFLEX = /^(dû|mûr(e|s|es)?|sûr(e|s|es)?|jeûnes?|croît|crût|fût|eût)$/;
/** Two correct spellings of one word that sound the same. */
const SAME_WORD: Record<string, string> = {
  clef: 'clé',
  clefs: 'clés',
  paye: 'paie',
  payes: 'paies',
  payent: 'paient',
  évènement: 'événement',
  évènements: 'événements',
  ognon: 'oignon',
  ognons: 'oignons',
};

/** Rewrites correct spelling variants to one form, so either is accepted. */
function sameSpelling(words: string[]): string[] {
  const out: string[] = [];
  for (const w of words) {
    if ((w === 'end' && out.at(-1) === 'week') || (w === 'ends' && out.at(-1) === 'week') || (w === 'monnaie' && out.at(-1) === 'porte')) {
      out[out.length - 1] += w;
      continue;
    }
    const plain = KEEPS_CIRCUMFLEX.test(w) ? w : w.replace(/î/g, 'i').replace(/û/g, 'u');
    out.push(SAME_WORD[plain] ?? plain);
  }
  return out;
}

const dropApostrophes = (s: string) => s.replace(/'/g, '');
/** A word without its accents and apostrophes. */
const bare = (s: string) => dropApostrophes(stripAccents(s));

/** The first place two word lists part (accents aside), put as one English sentence. */
function firstDifference(a: string[], r: string[]): string {
  const same = (x: string | undefined, y: string | undefined) => x !== undefined && y !== undefined && bare(x) === bare(y);
  let p = 0;
  while (p < a.length && p < r.length && same(a[p], r[p])) p++;
  if (p >= a.length) return `You left out "${r[p]}".`;
  if (p >= r.length) return `You added "${a[p]}", which is not in the sentence.`;
  if (a.length < r.length && same(a[p], r[p + 1])) return `You left out "${r[p]}".`;
  if (a.length > r.length && same(a[p + 1], r[p])) return `You added "${a[p]}", which is not in the sentence.`;
  return `You wrote "${a[p]}" where the sentence has "${r[p]}".`;
}

/** Only accents, apostrophes or spaces are off: names the first word concerned. */
function slipSentence(a: string[], r: string[]): string {
  for (let i = 0; i < Math.min(a.length, r.length); i++) {
    if (a[i] === r[i]) continue;
    if (bare(a[i]) !== bare(r[i])) return `Check the spaces around "${r[i]}".`;
    if (dropApostrophes(a[i]) === dropApostrophes(r[i])) {
      return r[i].includes("'") ? `The word "${r[i]}" needs its apostrophe.` : `The word "${r[i]}" has no apostrophe.`;
    }
    if (stripAccents(a[i]) === a[i]) return `The word "${r[i]}" needs its accent.`;
    if (stripAccents(r[i]) === r[i]) return `The word "${r[i]}" has no accent here.`;
    return `The accent is different: it is "${r[i]}".`;
  }
  return 'Check the accents and spelling.';
}

/** How many letters may be off in a word this long and still be a typing slip. In a short word one letter makes another word. */
function slipsAllowed(word: string): number {
  return word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
}

/** The two differ only by an ending nobody can hear: né and née, mange and mangent, chat and chats. */
function soundsSame(a: string, b: string): boolean {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (!long.startsWith(short)) return false;
  const end = long.slice(short.length);
  return /[éiu]$/.test(short) ? /^(e|s|es)$/.test(end) : short.length >= 3 && /^(s|nt)$/.test(end);
}

/** Total letters off when every word is there and none is off by more than a slip; Infinity otherwise. */
function typingSlips(a: string[], r: string[]): number {
  if (a.length !== r.length) return Infinity;
  let total = 0;
  for (let i = 0; i < r.length; i++) {
    if (soundsSame(a[i], r[i])) {
      total += 1;
      continue;
    }
    const off = levenshtein(bare(a[i]), bare(r[i]));
    if (off > slipsAllowed(bare(r[i]))) return Infinity;
    total += off;
  }
  return total;
}

/**
 * Dictation, graded on what can be heard: capitals, punctuation and hyphens are ignored, numbers may
 * be digits, and either correct spelling of a word will do. Equal is Correct. Accents, apostrophes
 * or spaces off, or up to two letters in longer words, is Minor. A word that is missing, added or
 * another word is Wrong, and carries no error tag: a missed word is not a spelling error.
 */
export function gradeDictation(answer: string, reference: string): GradeResult {
  // The digit 1 can stand for un or une: take whichever fits.
  const [un, une] = [false, true].map((feminine) => gradeAs(answer, reference, feminine));
  const order = ['correct', 'minor', 'wrong'];
  return order.indexOf(une.verdict) < order.indexOf(un.verdict) ? une : un;
}

function gradeAs(answer: string, reference: string, feminine: boolean): GradeResult {
  const literal = [dictationWords(answer).join(' '), dictationWords(reference).join(' ')];
  const a = sameSpelling(dictationWords(digitsInWords(answer, feminine)));
  const r = sameSpelling(dictationWords(digitsInWords(reference, feminine)));
  if (a.join(' ') === r.join(' ')) {
    return {
      verdict: 'correct',
      corrected: reference,
      errorTags: [],
      explanation: literal[0] === literal[1] ? 'That matches exactly.' : 'That matches: your way of writing it is fine too.',
    };
  }
  const slip = bare(a.join('')) === bare(r.join(''));
  if (slip || typingSlips(a, r) <= 2) {
    return {
      verdict: 'minor',
      corrected: reference,
      errorTags: ['spelling and accents'],
      explanation: slip ? slipSentence(a, r) : firstDifference(a, r),
    };
  }
  return { verdict: 'wrong', corrected: reference, errorTags: [], explanation: firstDifference(a, r) };
}
