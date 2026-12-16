// The one seam between the app and the model. The real client calls the Anthropic API;
// the fixture client returns canned data. Everything else depends only on this interface.

import type { Cefr, ErrorTag, ExerciseShape, NodeType, Verdict } from '../domain/types';

/** Just enough of a node for a prompt. */
export interface NodeBrief {
  id: string;
  type: NodeType;
  title: string;
  cefr: Cefr;
  teachingNote: string;
  canDo?: string;
}

export interface GenerateRequest {
  node: NodeBrief;
  /** How many exercises of each shape to write. Shapes with 0 or missing are skipped. */
  counts: Partial<Record<ExerciseShape, number>>;
  /** CEFR bands the learner has fully mastered. */
  masteredBands: Cefr[];
  /** Most frequent recent error tags, most frequent first (up to five). */
  topErrorTags: ErrorTag[];
  /** Set when the session targets one error tag (started from Stats). */
  focusTag?: ErrorTag | null;
  /**
   * What the learner already has for this node, so the model does not repeat it: the prompt of a
   * translate or situation card, the sentence of a dictation card, the question of a reading card.
   */
  avoidPrompts?: string[];
}

export interface GeneratedExercise {
  shape: ExerciseShape;
  prompt: string;
  reference: string;
  /** Reading only. */
  passage?: string;
}

export interface GradeRequest {
  shape: ExerciseShape;
  prompt: string;
  reference: string;
  passage?: string;
  answer: string;
  /** Title of the node, for context. */
  nodeTitle: string;
}

export interface GradeResult {
  verdict: Verdict;
  /** A natural corrected French version (for reading: the correct answer). */
  corrected: string;
  errorTags: ErrorTag[];
  /** One sentence, in English. */
  explanation: string;
}

export interface PlacementRequest {
  /** Nodes to draw from, in map order. */
  nodes: Array<Pick<NodeBrief, 'id' | 'title' | 'cefr' | 'type'>>;
  itemsPerBand: number;
  bands: Cefr[];
}

export interface PlacementItem {
  nodeId: string;
  cefr: Cefr;
  shape: 'translate' | 'situation';
  prompt: string;
  reference: string;
}

export interface ChatTurn {
  role: 'partner' | 'learner';
  text: string;
}

export interface ConverseRequest {
  node: NodeBrief;
  /** Conversation so far; empty to get the partner's opening line. */
  history: ChatTurn[];
  /** Learner turns still to come after this reply, so the partner can wind the scene down. */
  learnerTurnsLeft: number;
}

export interface ConverseReply {
  /** The partner's next line, in French. */
  reply: string;
  /** English gloss of the reply, shown on demand. */
  gloss: string;
}

export interface DebriefRequest {
  node: NodeBrief;
  history: ChatTurn[];
}

export interface DebriefError {
  /** 1-based index of the learner turn the error is in (the learner's first message is turn 1). */
  turn: number;
  /** What the learner wrote in that turn. */
  original: string;
  /** That whole turn with every error in it fixed, minimally. */
  corrected: string;
  errorTags: ErrorTag[];
  explanation: string;
  severity: 'minor' | 'wrong';
}

export interface Debrief {
  /** Two sentences in English: how the exchange went, and what to work on. */
  summary: string;
  errors: DebriefError[];
}

export interface LlmClient {
  generateExercises(req: GenerateRequest): Promise<GeneratedExercise[]>;
  gradeAnswer(req: GradeRequest): Promise<GradeResult>;
  generatePlacement(req: PlacementRequest): Promise<PlacementItem[]>;
  converse(req: ConverseRequest): Promise<ConverseReply>;
  debrief(req: DebriefRequest): Promise<Debrief>;
}

export type LlmErrorKind =
  /** No API key saved. */
  | 'no_key'
  /** The key was rejected. */
  | 'auth'
  /** No connection or the request never arrived. Answers queue on this. */
  | 'offline'
  /** Rate limited or the service is overloaded. */
  | 'busy'
  /** The reply did not match the schema, even after one retry. */
  | 'bad_output'
  /** The model declined the request. */
  | 'refused'
  | 'other';

/** Shown when the API turns a request down (a mistyped model id is the usual cause). */
export const MODEL_REJECTED_MESSAGE = 'The model rejected the request. Check the model names in Settings.';

/** The only error the API layer throws. `message` is plain English, safe to show as is. */
export class LlmError extends Error {
  kind: LlmErrorKind;
  constructor(kind: LlmErrorKind, message: string) {
    super(message);
    this.name = 'LlmError';
    this.kind = kind;
  }
}

/** Whether an error is one the learner fixes in Settings: no key, a rejected key, or a rejected model name. */
export function needsSettings(e: unknown): boolean {
  return (
    e instanceof LlmError &&
    (e.kind === 'no_key' || e.kind === 'auth' || (e.kind === 'other' && e.message === MODEL_REJECTED_MESSAGE))
  );
}
