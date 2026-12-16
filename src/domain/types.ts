// Shared data contracts. Every module builds on these; change them only with care.

export type NodeType = 'grammar' | 'vocabulary' | 'situation';
export type Cefr = 'A1' | 'A2' | 'B1';
export type NodeStatus = 'locked' | 'available' | 'practicing' | 'mastered';

/** A Métro line on the map. Ships in the seed file beside the nodes. */
export interface MapLine {
  id: string;
  name: string;
  type: NodeType;
}

/** One skill map node. Row of the `nodes` table. */
export interface SkillNode {
  id: string;
  type: NodeType;
  title: string;
  cefr: Cefr;
  /** Id of the MapLine this node sits on. */
  line: string;
  /** Position in the seed file; gives a stable order within a band and a line. */
  order: number;
  prereqIds: string[];
  teachingNote: string;
  /** Situations only: "I can order a meal and ask for the check". */
  canDo?: string;
  /** 'mastered' when set by placement or by hand; null otherwise. */
  manualStatus: 'mastered' | null;
  /** When manualStatus was last set (ms epoch). Drives the fade of manual mastery. */
  manualAt: number | null;
}

export interface SkillMapSeed {
  version: number;
  lines: MapLine[];
  nodes: Array<Omit<SkillNode, 'order' | 'manualStatus' | 'manualAt'>>;
}

/**
 * Exercise shapes.
 * translate / situation: production (English or a situation in, French out).
 * dictation: hear French, type it.
 * reading: short French passage plus an English question.
 */
export type ExerciseShape = 'translate' | 'situation' | 'dictation' | 'reading';

/** FSRS card state, stored as plain JSON (ms epochs, no Date objects) so export/import is lossless. */
export interface FsrsState {
  due: number;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  /** ts-fsrs State enum value: 0 New, 1 Learning, 2 Review, 3 Relearning. */
  state: number;
  last_review: number | null;
}

/** One exercise kept for review. Row of the `cards` table. */
export interface Card {
  id: string;
  nodeId: string;
  shape: ExerciseShape;
  /**
   * What the learner is asked.
   * translate: the English sentence. situation: the situation prompt.
   * dictation: a short English instruction (the French to type is `reference`).
   * reading: the question about the passage.
   */
  prompt: string;
  /** Target French rendering (translate, situation, dictation) or the expected answer (reading). */
  reference: string;
  /** Reading only: the French passage. */
  passage?: string;
  fsrs: FsrsState;
  /** Copy of fsrs.due, indexed. */
  due: number;
  createdAt: number;
}

export type Verdict = 'correct' | 'minor' | 'wrong';
/** 'pending' = answered while offline (or grading failed); graded on reconnect. */
export type AttemptVerdict = Verdict | 'pending';

export type AttemptSource = 'session' | 'placement' | 'conversation';

/** One graded (or queued) answer. Row of the `attempts` table. */
export interface Attempt {
  id: string;
  /** Null for conversation errors, which have no card. */
  cardId: string | null;
  nodeId: string;
  sessionId: string;
  source: AttemptSource;
  shape: ExerciseShape;
  answer: string;
  verdict: AttemptVerdict;
  corrected: string;
  errorTags: ErrorTag[];
  explanation: string;
  createdAt: number;
}

export type SessionKind = 'lesson' | 'placement' | 'conversation';

/**
 * One session. Row of the `sessions` table.
 * A row with finishedAt === null is the in-progress session: its cards are already cached
 * in `cards`, so a dropped connection or a closed tab does not lose it.
 */
export interface Session {
  id: string;
  kind: SessionKind;
  startedAt: number;
  finishedAt: number | null;
  /** Ordered card ids for this session. Empty for conversations. */
  cardIds: string[];
  /** Node the new items came from (lesson), or the case being played (conversation). */
  nodeId: string | null;
  /** Error tag this session was aimed at, if started from Stats. */
  focusTag: ErrorTag | null;
  /** Count of Correct verdicts. */
  score: number;
  xpEarned: number;
  francsEarned: number;
  /** Conversations only: the model's two-sentence summary, kept so the debrief survives a reload. */
  note?: string;
}

export type Currency = 'xp' | 'francs' | 'parcel';

export type RewardReason =
  | 'answer_correct'
  | 'answer_minor'
  | 'answer_wrong'
  | 'session_complete'
  | 'node_mastered'
  | 'cycle_target'
  | 'perfect_cycle'
  | 'rank_up'
  | 'case_closed'
  | 'perk_bonus'
  | 'clean_sweep'
  | 'purchase'
  | 'parcel_opened'
  | 'parcel_duplicate';

/**
 * One XP, franc or parcel change. Row of the `rewards` table.
 * Purchases are negative francs. Opening a parcel is a -1 parcel row.
 */
export interface Reward {
  id: string;
  sessionId: string | null;
  currency: Currency;
  reason: RewardReason;
  amount: number;
  /**
   * What the reward refers to, so one-time rewards stay one-time:
   * node id (node_mastered, case_closed), the cycle's start date, YYYY-MM-DD (cycle_target, perfect_cycle),
   * rank as a string (rank_up), item id (purchase, parcel_opened).
   */
  refId: string | null;
  createdAt: number;
}

export type GearSlot = 'hat' | 'coat' | 'weapon' | 'tool' | 'curio';
export type Rarity = 'common' | 'uncommon' | 'rare' | 'legendary';
export type TraitId = 'lexicon' | 'ear' | 'grit' | 'logic' | 'insight' | 'charm';

export type Perk =
  /** percent more XP or francs on exercises tied to one trait. */
  | { kind: 'trait'; trait: TraitId; currency: 'xp' | 'francs'; percent: number }
  /** Forgives one missed cycle, then recharges after three met cycles. */
  | { kind: 'streakWard' }
  /** Bonus XP for clearing every due review in a session. */
  | { kind: 'cleanSweep'; bonusXp: number }
  /** Better odds of rare and legendary items from parcels. */
  | { kind: 'lucky'; percent: number };

/** One catalog item. Ships as seed JSON; never stored in Dexie. */
export interface CatalogItem {
  id: string;
  name: string;
  slot: GearSlot;
  rarity: Rarity;
  rankRequired: number;
  price: number;
  perk: Perk;
  /** One-line flavour text shown in the shop and inventory. */
  description: string;
  /** File name inside src/assets/gear/, e.g. "felt-fedora.svg". */
  svg: string;
}

export interface ItemCatalogSeed {
  version: number;
  items: CatalogItem[];
}

/** One owned item. Row of the `inventory` table. */
export interface InventoryRow {
  id: string;
  itemId: string;
  source: 'shop' | 'parcel';
  acquiredAt: number;
  equippedSlot: GearSlot | null;
}

/** Single-row config. Row of the `settings` table, id is always 'settings'. */
export interface Settings {
  id: 'settings';
  apiKey: string;
  models: { generation: string; grading: string };
  /** Canned exercises and local grading, no API calls. For trying the app without a key. */
  demoMode: boolean;
  sessionLength: number;
  cycleLength: number;
  /** Day one of cycle zero, as a local date "YYYY-MM-DD". */
  cycleAnchor: string;
  cycleTarget: number;
  /** speechSynthesis voice name; '' means the browser's default French voice. */
  voice: string;
  detectiveName: string;
  /** False until the placement run is finished or skipped. */
  placementDone: boolean;
}

export const ERROR_TAGS = [
  'gender and agreement',
  'verb conjugation',
  'tense choice',
  'word order',
  'prepositions',
  'articles and partitives',
  'pronouns',
  'negation',
  'vocabulary',
  'spelling and accents',
  'register (tu/vous)',
] as const;
export type ErrorTag = (typeof ERROR_TAGS)[number];

export const CEFR_ORDER: Cefr[] = ['A1', 'A2', 'B1'];
export const GEAR_SLOTS: GearSlot[] = ['hat', 'coat', 'weapon', 'tool', 'curio'];
export const TRAIT_IDS: TraitId[] = ['lexicon', 'ear', 'grit', 'logic', 'insight', 'charm'];
