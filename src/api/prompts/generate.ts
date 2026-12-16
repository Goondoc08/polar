import type { GenerateRequest } from '../types';
import { ERROR_TAGS, type ExerciseShape } from '../../domain/types';

const SHAPE_RULES: Record<ExerciseShape, string> = {
  translate:
    'translate: "prompt" is one natural English sentence; "reference" is one natural French rendering of it. "passage" is null.',
  situation:
    'situation: "prompt" is a short English situation (for example "You\'re at a bakery. Ask for two croissants and whether they take cards."); "reference" is one natural French answer the learner could say. "passage" is null.',
  dictation:
    'dictation: "prompt" is exactly this fixed instruction: "Listen and type what you hear."; "reference" is one French sentence of 6 to 14 words that will be read aloud by text-to-speech and typed from what is heard. Write numbers out as words (never digits, abbreviations or clock times in digits), avoid proper nouns that are hard to spell, and use only sentences whose spelling can be determined by ear: avoid forms like "ils mangent" versus "il mange" where the difference is silent, unless a liaison or another word disambiguates. "passage" is null.',
  reading:
    'reading: "passage" is 50 to 90 words of French at the node\'s level; "prompt" is one comprehension question in English about the passage; "reference" is the expected answer in English.',
};

export function buildGeneratePrompt(req: GenerateRequest): { system: string; user: string } {
  const { node, counts, masteredBands, topErrorTags, focusTag, avoidPrompts } = req;
  const shapes = (Object.keys(counts) as ExerciseShape[]).filter((s) => (counts[s] ?? 0) > 0);

  const system = [
    'You write practice exercises for an adult English speaker learning to produce French, mainly for travel and everyday life.',
    'Write correct, natural, modern French. Keep content adult, practical and travel-relevant.',
    "Use vocabulary at or below the node's CEFR band, except for the specific point being taught.",
    `Error tags available to the learner's profile: ${ERROR_TAGS.join('; ')}.`,
    'Reply only with the structured result. Every exercise has shape, prompt, reference and passage (null unless shape is reading).',
  ].join('\n');

  const lines: string[] = [];
  lines.push(`Node: ${node.title} (${node.type}, band ${node.cefr})`);
  lines.push(`Teaching note: ${node.teachingNote}`);
  if (node.canDo) lines.push(`Can-do goal: ${node.canDo}`);
  lines.push(`Bands the learner has mastered: ${masteredBands.length ? masteredBands.join(', ') : 'none yet'}`);
  lines.push(
    `Learner's most frequent recent error tags: ${topErrorTags.length ? topErrorTags.join(', ') : 'none yet'}. Lean on these weak spots where it fits the node.`,
  );
  if (focusTag) {
    lines.push(`Focus: every item must exercise this error type: ${focusTag}.`);
  }
  lines.push('');
  lines.push('Write exactly these exercises:');
  for (const s of shapes) lines.push(`- ${counts[s]} x ${s}`);
  lines.push('');
  lines.push('Shape rules:');
  for (const s of shapes) lines.push(`- ${SHAPE_RULES[s]}`);
  if (avoidPrompts && avoidPrompts.length) {
    lines.push('');
    lines.push('Do not reuse or closely paraphrase these existing sentences and questions:');
    for (const p of avoidPrompts) lines.push(`- ${p}`);
  }
  lines.push('');
  lines.push('All prompts must be different from each other.');

  return { system, user: lines.join('\n') };
}
