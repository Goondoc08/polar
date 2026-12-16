// Deterministic, offline stand-in for the model. Used by every test and by the app's demo mode.

import data from './fixtures/exercises.json';
import { levenshtein, normaliseAnswer, stripAccents } from './textMatch';
import type {
  ChatTurn,
  Debrief,
  DebriefError,
  GeneratedExercise,
  GradeResult,
  LlmClient,
  PlacementItem,
} from './types';
import { CEFR_ORDER, type Cefr, type ExerciseShape, type NodeType } from '../domain/types';

interface PoolItem {
  shape: ExerciseShape;
  type: NodeType;
  band: Cefr;
  prompt: string;
  reference: string;
  passage?: string;
}

const POOL = data.exercises as PoolItem[];
const SHAPE_ORDER: ExerciseShape[] = ['translate', 'situation', 'dictation', 'reading'];

/** Dictation prompts are all the same fixed instruction, so those are told apart by reference. */
function dedupeKey(shape: ExerciseShape, prompt: string, reference: string): string {
  return shape === 'dictation' ? reference : prompt;
}

/** Pool items for a shape, best fit for the node first (same band, then same type), stable. */
function ranked(shape: ExerciseShape, band: Cefr, type: NodeType): PoolItem[] {
  const score = (p: PoolItem) =>
    Math.abs(CEFR_ORDER.indexOf(p.band) - CEFR_ORDER.indexOf(band)) * 2 + (p.type === type ? 0 : 1);
  return POOL.map((p, i) => ({ p, i, s: score(p) }))
    .filter((x) => x.p.shape === shape)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.p);
}

/**
 * Takes `count` unused exercises of a shape. When the pool runs out it starts again with a
 * numeric suffix on the prompt, so prompts stay unique.
 */
function take(
  shape: ExerciseShape,
  band: Cefr,
  type: NodeType,
  count: number,
  used: Set<string>,
): GeneratedExercise[] {
  const list = ranked(shape, band, type);
  const out: GeneratedExercise[] = [];
  if (!list.length) return out;
  for (let round = 1; out.length < count; round++) {
    for (const p of list) {
      if (out.length >= count) break;
      const prompt = round === 1 ? p.prompt : `${p.prompt} (${round})`;
      const key = dedupeKey(shape, prompt, round === 1 ? p.reference : `${p.reference}#${round}`);
      if (used.has(key)) continue;
      used.add(key);
      out.push({
        shape,
        prompt,
        reference: p.reference,
        ...(p.passage ? { passage: p.passage } : {}),
      });
    }
    if (round > 1000) break;
  }
  return out;
}

const STOP = new Set(['with', 'that', 'this', 'from', 'what', 'were', 'have', 'they', 'then', 'there', 'their', 'when', 'which', 'would']);

function contentWords(s: string): string[] {
  return stripAccents(normaliseAnswer(s))
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3 && !STOP.has(w));
}

const EXPLAIN = {
  correct: 'That is correct.',
  minor: 'Nearly there: check the accents and spelling.',
  wrong: 'This does not match the expected answer; compare it with the correction.',
} as const;

function gradeLocal(shape: ExerciseShape, answer: string, reference: string): GradeResult {
  if (shape === 'reading') {
    const ref = contentWords(reference);
    const got = new Set(contentWords(answer));
    const hits = ref.filter((w) => got.has(w)).length;
    const ok = ref.length === 0 ? normaliseAnswer(answer) === normaliseAnswer(reference) : hits >= ref.length / 2;
    return ok
      ? { verdict: 'correct', corrected: reference, errorTags: [], explanation: EXPLAIN.correct }
      : { verdict: 'wrong', corrected: reference, errorTags: [], explanation: EXPLAIN.wrong };
  }
  const a = normaliseAnswer(answer);
  const r = normaliseAnswer(reference);
  if (a === r) return { verdict: 'correct', corrected: reference, errorTags: [], explanation: EXPLAIN.correct };
  if (stripAccents(a) === stripAccents(r) || levenshtein(a, r) <= 2) {
    return { verdict: 'minor', corrected: reference, errorTags: ['spelling and accents'], explanation: EXPLAIN.minor };
  }
  return { verdict: 'wrong', corrected: reference, errorTags: ['vocabulary'], explanation: EXPLAIN.wrong };
}

// A generic five-turn scene that fits any case: the fixture client only knows the node's title.
const SCRIPT: Array<{ reply: string; gloss: string }> = [
  { reply: 'Bonjour ! Qu’est-ce que je peux faire pour vous ?', gloss: 'Hello! What can I do for you?' },
  { reply: 'Très bien. Et avec ça ?', gloss: 'Very good. Anything else with that?' },
  { reply: 'D’accord. Vous préférez payer par carte ou en espèces ?', gloss: 'Okay. Would you prefer to pay by card or in cash?' },
  { reply: 'Parfait. Avez-vous besoin d’autre chose ?', gloss: 'Perfect. Do you need anything else?' },
  { reply: 'Voilà, c’est prêt. Je peux vous aider pour autre chose ?', gloss: "There you go, it's ready. Can I help you with anything else?" },
];
const CLOSING = { reply: 'Merci beaucoup, au revoir et à bientôt !', gloss: 'Thank you very much, goodbye and see you soon!' };

/** Common words the demo debrief checks for missing accents: unaccented form to the right one. */
const ACCENTED: Record<string, string> = {
  cafe: 'café',
  ete: 'été',
  deja: 'déjà',
  tres: 'très',
  voila: 'voilà',
  francais: 'français',
  plait: 'plaît',
  etre: 'être',
  bientot: 'bientôt',
  apres: 'après',
  pres: 'près',
  hotel: 'hôtel',
  probleme: 'problème',
  numero: 'numéro',
  reserver: 'réserver',
  reservation: 'réservation',
  desole: 'désolé',
  premiere: 'première',
  ecole: 'école',
  telephone: 'téléphone',
  ca: 'ça',
};

/** Fixes the common unaccented words in a turn; returns the fixed text and whether anything changed. */
function restoreAccents(text: string): { text: string; changed: boolean } {
  let changed = false;
  const fixed = text.replace(/[A-Za-z]+/g, (word) => {
    const right = ACCENTED[word.toLowerCase()];
    if (!right) return word;
    changed = true;
    return word[0] === word[0].toUpperCase() ? right[0].toUpperCase() + right.slice(1) : right;
  });
  return { text: fixed, changed };
}

function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export function createFixtureClient(): LlmClient {
  return {
    async generateExercises(req) {
      const used = new Set<string>();
      for (const p of req.avoidPrompts ?? []) used.add(p);
      const out: GeneratedExercise[] = [];
      for (const shape of SHAPE_ORDER) {
        const n = req.counts[shape] ?? 0;
        if (n > 0) out.push(...take(shape, req.node.cefr, req.node.type, n, used));
      }
      return out;
    },

    async gradeAnswer(req) {
      return gradeLocal(req.shape, req.answer, req.reference);
    },

    async generatePlacement(req) {
      const used = new Set<string>();
      const items: PlacementItem[] = [];
      for (const band of req.bands) {
        const nodes = req.nodes.filter((n) => n.cefr === band).slice(0, req.itemsPerBand);
        nodes.forEach((node, i) => {
          const shape = i % 2 === 0 ? 'translate' : 'situation';
          const [ex] = take(shape, band, node.type, 1, used);
          if (ex) items.push({ nodeId: node.id, cefr: band, shape, prompt: ex.prompt, reference: ex.reference });
        });
      }
      return items;
    },

    async converse(req) {
      const learnerTurns = req.history.filter((t) => t.role === 'learner').length;
      if (req.learnerTurnsLeft <= 0 && req.history.length > 0) return { ...CLOSING };
      return { ...SCRIPT[Math.min(learnerTurns, SCRIPT.length - 1)] };
    },

    async debrief(req) {
      const learner: ChatTurn[] = req.history.filter((t) => t.role === 'learner');
      const errors: DebriefError[] = [];
      learner.forEach((t, i) => {
        const turn = i + 1;
        const { text, changed } = restoreAccents(t.text);
        if (changed) {
          errors.push({
            turn,
            original: t.text,
            corrected: text,
            errorTags: ['spelling and accents'],
            explanation: 'Some words are missing their accents.',
            severity: 'minor',
          });
        }
        if (wordCount(t.text) < 3) {
          errors.push({
            turn,
            original: t.text,
            corrected: changed ? text : 'Je voudrais cela, s’il vous plaît.',
            errorTags: ['vocabulary'],
            explanation: 'Try answering in a full sentence.',
            severity: 'minor',
          });
        }
      });
      const result: Debrief = {
        summary: errors.length
          ? 'You kept the scene going. Watch the accents and try full sentences in your replies next time.'
          : 'You held up your side of the scene well and stayed on topic. Keep it up with a different case.',
        errors,
      };
      return result;
    },
  };
}
