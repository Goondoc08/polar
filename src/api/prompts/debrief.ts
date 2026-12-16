import type { DebriefRequest } from '../types';
import { ERROR_TAGS } from '../../domain/types';

export function buildDebriefPrompt(req: DebriefRequest): { system: string; user: string } {
  const system = [
    "You review an English-speaking learner's turns in a French role-play and list their errors.",
    'Look only at the learner turns; the partner is the other speaker and is never wrong. Learner turns are numbered from 1 in the order they appear.',
    'List every real error in the learner turns, and nothing else. Do not invent errors, do not flag a correct sentence because another phrasing is more natural, and do not flag capitalisation or final punctuation. If there were no errors, return an empty errors list.',
    'Each error has: "turn" (the number of the learner turn it is in), "original" (that learner turn, exactly as written), "corrected" (that same turn with every error in it fixed, changing as little as possible and keeping the learner\'s own words), "errorTags", "explanation" (one sentence in English) and "severity".',
    'If a turn has more than one error, give one entry per error; "original" and "corrected" are the same, whole-turn text in each of them, and "explanation" and "errorTags" are about that one error.',
    `errorTags use only these tags: ${ERROR_TAGS.join('; ')}. Pick the closest one or two for each error.`,
    'severity is "minor" for an understandable slip (a missing or wrong accent, a spelling slip, a small agreement slip) or "wrong" when the meaning is lost or the sentence is structurally wrong (wrong verb form or tense, missing word that changes the meaning, English word order, a word that does not exist).',
    'A reply that is understandable in context but in the wrong register (tu where vous is called for) counts as an error tagged "register (tu/vous)".',
    '"summary" is exactly two sentences in English: how the conversation went, then the one or two things to work on next.',
    'Reply only with the structured result.',
  ].join('\n');

  let learnerTurn = 0;
  const user = [
    `Scene: ${req.node.title} (${req.node.cefr})`,
    `Language focus: ${req.node.teachingNote}`,
    '',
    'Conversation:',
    ...req.history.map((t) => (t.role === 'partner' ? `Partner: ${t.text}` : `Learner (turn ${++learnerTurn}): ${t.text}`)),
  ].join('\n');

  return { system, user };
}
