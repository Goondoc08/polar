import { newFsrsState } from '../domain/fsrs';
import type { Attempt, Card, Reward, SkillNode } from '../domain/types';

let seq = 0;
const next = () => ++seq;

export function makeNode(partial: Partial<SkillNode> = {}): SkillNode {
  const n = next();
  return {
    id: `n${n}`,
    type: 'grammar',
    title: `Node ${n}`,
    cefr: 'A1',
    line: 'line-1',
    order: n,
    prereqIds: [],
    teachingNote: '',
    manualStatus: null,
    manualAt: null,
    ...partial,
  };
}

export function makeCard(partial: Partial<Card> = {}): Card {
  const n = next();
  const fsrs = partial.fsrs ?? newFsrsState(0);
  return {
    id: `c${n}`,
    nodeId: 'n1',
    shape: 'translate',
    prompt: 'prompt',
    reference: 'reference',
    due: fsrs.due,
    createdAt: 0,
    ...partial,
    fsrs,
  };
}

export function makeAttempt(partial: Partial<Attempt> = {}): Attempt {
  const n = next();
  return {
    id: `a${n}`,
    cardId: null,
    nodeId: 'n1',
    sessionId: 's1',
    source: 'session',
    shape: 'translate',
    answer: '',
    verdict: 'correct',
    corrected: '',
    errorTags: [],
    explanation: '',
    createdAt: n,
    ...partial,
  };
}

export function makeReward(partial: Partial<Reward> = {}): Reward {
  const n = next();
  return {
    id: `r${n}`,
    sessionId: null,
    currency: 'xp',
    reason: 'answer_correct',
    amount: 10,
    refId: null,
    createdAt: n,
    ...partial,
  };
}
