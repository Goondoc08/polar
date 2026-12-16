import type { GradeRequest } from '../types';
import { ERROR_TAGS } from '../../domain/types';

export function buildGradePrompt(req: GradeRequest): { system: string; user: string } {
  const system = [
    "You grade an English-speaking learner's French production exercise. Be fair and precise.",
    'Verdicts:',
    '- correct: natural and accurate. Other correct phrasings than the reference are accepted. Ignore capitalisation and final punctuation.',
    '- minor: the meaning is intact but there is an accent, spelling or small agreement slip.',
    '- wrong: the meaning is lost or there is a structural error.',
    '"corrected" is a natural corrected version of what the learner tried to say (use the reference when the answer is far off).',
    `"errorTags" uses only these tags: ${ERROR_TAGS.join('; ')}. Use an empty list when the verdict is correct, and give at least one tag when the verdict is minor or wrong, except for reading exercises: there the list is always empty, because a comprehension error is not a grammar error.`,
    "If the English 'you' does not fix the register, accept both tu and vous; use the register tag only when the situation makes one clearly wrong.",
    '"explanation" is one sentence in English.',
    'For reading exercises, judge comprehension only: the answer may be in English or French, and "corrected" is the correct answer.',
    'Reply only with the structured result.',
  ].join('\n');

  const lines: string[] = [];
  lines.push(`Exercise type: ${req.shape}`);
  lines.push(`Skill: ${req.nodeTitle}`);
  if (req.shape === 'reading' && req.passage) {
    lines.push(`Passage: ${req.passage}`);
  }
  lines.push(`Prompt shown to the learner: ${req.prompt}`);
  lines.push(`Reference answer: ${req.reference}`);
  lines.push(`Learner's answer: ${req.answer}`);

  return { system, user: lines.join('\n') };
}
