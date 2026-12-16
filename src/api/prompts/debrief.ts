import type { DebriefRequest } from '../types';
import { ERROR_TAGS } from '../../domain/types';

export function buildDebriefPrompt(req: DebriefRequest): { system: string; user: string } {
  const system = [
    "You review an English-speaking learner's turns in a French role-play and list their errors.",
    'Look only at the learner turns. For each error give: "original" (what they wrote), "corrected" (a natural corrected version), "errorTags", "explanation" (one sentence in English) and "severity".',
    `errorTags use only these tags: ${ERROR_TAGS.join('; ')}.`,
    'severity is "minor" (meaning intact: accent, spelling, small agreement slip) or "wrong" (meaning lost or structural error).',
    'Do not flag capitalisation or final punctuation. If there were no errors, return an empty errors list.',
    '"summary" is 2 to 3 sentences in English on how the exchange went.',
    'Reply only with the structured result.',
  ].join('\n');

  const user = [
    `Scene: ${req.node.title} (${req.node.cefr})`,
    `Language focus: ${req.node.teachingNote}`,
    '',
    'Conversation:',
    ...req.history.map((t) => `${t.role === 'partner' ? 'Partner' : 'Learner'}: ${t.text}`),
  ].join('\n');

  return { system, user };
}
