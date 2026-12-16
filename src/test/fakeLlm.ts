import { LlmError } from '../api/types';
import type {
  ConverseRequest,
  Debrief,
  DebriefError,
  DebriefRequest,
  GeneratedExercise,
  GradeResult,
  LlmClient,
  LlmErrorKind,
  PlacementItem,
} from '../api/types';
import type { ExerciseShape } from '../domain/types';

export interface FakeLlm extends LlmClient {
  /** Make every call reject with an LlmError of this kind; null restores normal behaviour. */
  failWith(kind: LlmErrorKind | null): void;
  calls: {
    generateExercises: number;
    gradeAnswer: number;
    generatePlacement: number;
    converse: number;
    debrief: number;
  };
  /** Every generateExercises request, in order. */
  generateRequests: Array<Parameters<LlmClient['generateExercises']>[0]>;
  /** Every converse and debrief request, in order. */
  converseRequests: ConverseRequest[];
  debriefRequests: DebriefRequest[];
}

export interface FakeLlmOptions {
  /** Replace the generated placement items (e.g. to test unknown node ids). */
  placementItems?: PlacementItem[];
  /** Replace the generated lesson exercises (e.g. to test a stray shape). */
  generated?: (req: Parameters<LlmClient['generateExercises']>[0]) => GeneratedExercise[];
  /** Replace the debrief (e.g. to test a turn number the model got wrong). */
  debrief?: (req: DebriefRequest) => Debrief;
}

/**
 * The fake debrief reads the learner's text: a turn ending in "~" has one minor spelling error
 * (corrected = the text without the "~"), a turn containing "zzz" has a wrong verb error and a
 * wrong word-order error (corrected = "Correct N."), and anything else is clean.
 */
function fakeDebrief(req: DebriefRequest): Debrief {
  const errors: DebriefError[] = [];
  req.history
    .filter((t) => t.role === 'learner')
    .forEach((t, i) => {
      const turn = i + 1;
      if (t.text.endsWith('~')) {
        errors.push({
          turn,
          original: t.text,
          corrected: t.text.slice(0, -1),
          errorTags: ['spelling and accents'],
          explanation: `Slip in turn ${turn}.`,
          severity: 'minor',
        });
      } else if (t.text.includes('zzz')) {
        const corrected = `Correct ${turn}.`;
        errors.push({
          turn,
          original: t.text,
          corrected,
          errorTags: ['verb conjugation'],
          explanation: `Wrong verb in turn ${turn}.`,
          severity: 'wrong',
        });
        errors.push({
          turn,
          original: t.text,
          corrected,
          errorTags: ['word order'],
          explanation: `Wrong order in turn ${turn}.`,
          severity: 'minor',
        });
      }
    });
  return { summary: 'It went fine. Work on verbs.', errors };
}

const SHAPE_ORDER: ExerciseShape[] = ['translate', 'situation', 'dictation', 'reading'];

export function createFakeLlm(opts: FakeLlmOptions = {}): FakeLlm {
  let failure: LlmErrorKind | null = null;
  let n = 0;
  const generateRequests: FakeLlm['generateRequests'] = [];
  const converseRequests: ConverseRequest[] = [];
  const debriefRequests: DebriefRequest[] = [];
  const calls = { generateExercises: 0, gradeAnswer: 0, generatePlacement: 0, converse: 0, debrief: 0 };

  const guard = () => {
    if (failure) throw new LlmError(failure, `fake failure: ${failure}`);
  };

  return {
    calls,
    generateRequests,
    converseRequests,
    debriefRequests,
    failWith(kind) {
      failure = kind;
    },
    async generateExercises(req) {
      calls.generateExercises++;
      generateRequests.push(req);
      guard();
      if (opts.generated) return opts.generated(req);
      const out: GeneratedExercise[] = [];
      for (const shape of SHAPE_ORDER) {
        for (let i = 0; i < (req.counts[shape] ?? 0); i++) {
          n++;
          out.push({
            shape,
            prompt: shape === 'dictation' ? 'Listen and type what you hear.' : `EN ${n}`,
            reference: `FR ${n}`,
            ...(shape === 'reading' ? { passage: `PASSAGE ${n}` } : {}),
          });
        }
      }
      return out;
    },
    async gradeAnswer(req): Promise<GradeResult> {
      calls.gradeAnswer++;
      guard();
      if (req.answer === req.reference) {
        return { verdict: 'correct', corrected: req.reference, errorTags: [], explanation: 'Good.' };
      }
      if (req.answer === req.reference + '~') {
        return {
          verdict: 'minor',
          corrected: req.reference,
          errorTags: ['spelling and accents'],
          explanation: 'Nearly.',
        };
      }
      return {
        verdict: 'wrong',
        corrected: req.reference,
        errorTags: ['vocabulary'],
        explanation: 'Not quite.',
      };
    },
    async generatePlacement(req) {
      calls.generatePlacement++;
      guard();
      if (opts.placementItems) return opts.placementItems;
      const out: PlacementItem[] = [];
      for (const band of req.bands) {
        const pool = req.nodes.filter((nd) => nd.cefr === band);
        if (!pool.length) continue;
        for (let i = 0; i < req.itemsPerBand; i++) {
          n++;
          out.push({
            nodeId: pool[i % pool.length].id,
            cefr: band,
            shape: 'translate',
            prompt: `EN ${n}`,
            reference: `FR ${n}`,
          });
        }
      }
      return out;
    },
    async converse(req) {
      calls.converse++;
      converseRequests.push(req);
      guard();
      const learnerTurns = req.history.filter((t) => t.role === 'learner').length;
      if (req.history.length === 0) return { reply: 'Bonjour, que désirez-vous ?', gloss: 'Hello, what would you like?' };
      if (req.learnerTurnsLeft <= 0) return { reply: 'Merci, au revoir.', gloss: 'Thank you, goodbye.' };
      return { reply: `Réponse ${learnerTurns} ?`, gloss: `Reply ${learnerTurns}?` };
    },
    async debrief(req): Promise<Debrief> {
      calls.debrief++;
      debriefRequests.push(req);
      guard();
      return (opts.debrief ?? fakeDebrief)(req);
    },
  };
}
