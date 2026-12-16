import { LlmError } from '../api/types';
import type {
  Debrief,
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
}

export interface FakeLlmOptions {
  /** Replace the generated placement items (e.g. to test unknown node ids). */
  placementItems?: PlacementItem[];
  /** Replace the generated lesson exercises (e.g. to test a stray shape). */
  generated?: (req: Parameters<LlmClient['generateExercises']>[0]) => GeneratedExercise[];
}

const SHAPE_ORDER: ExerciseShape[] = ['translate', 'situation', 'dictation', 'reading'];

export function createFakeLlm(opts: FakeLlmOptions = {}): FakeLlm {
  let failure: LlmErrorKind | null = null;
  let n = 0;
  const generateRequests: FakeLlm['generateRequests'] = [];
  const calls = { generateExercises: 0, gradeAnswer: 0, generatePlacement: 0, converse: 0, debrief: 0 };

  const guard = () => {
    if (failure) throw new LlmError(failure, `fake failure: ${failure}`);
  };

  return {
    calls,
    generateRequests,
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
    async converse() {
      calls.converse++;
      guard();
      return { reply: 'Bonjour.', gloss: 'Hello.' };
    },
    async debrief(): Promise<Debrief> {
      calls.debrief++;
      guard();
      return { summary: 'Fine.', errors: [] };
    },
  };
}
