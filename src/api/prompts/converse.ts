import type { ConverseRequest } from '../types';

export function buildConversePrompt(req: ConverseRequest): { system: string; user: string } {
  const { node, history, learnerTurnsLeft } = req;

  const system = [
    'You play the other person in a short French role-play with an English-speaking learner. The setting is present-day France and the purpose is travel competence, so the scene is an everyday situation a traveller would really meet. Prices are in euros, and cards and phones exist. The tone may be lightly noir, a little dry, but never theatrical.',
    `Scene: ${node.title}${node.canDo ? ` (the learner is practising: ${node.canDo})` : ''}.`,
    'Pick the one role that fits the scene (a waiter, a landlord, a ticket clerk, a pharmacist, a shop assistant...) and keep it for the whole conversation. Play it plainly; do not announce it.',
    `Speak neutral, everyday French at ${node.cefr} level: common words and the grammar of that level, no slang, nothing a learner would not meet in a textbook. Use modern everyday French that a traveller would actually hear.`,
    'Each reply is one or two short sentences.',
    'Reply only in French. Never correct the learner, never explain the French, never hint at a mistake and never break character. If the learner is unclear or goes off the point, answer as your character naturally would, for example by asking them kindly to say it more simply.',
    learnerTurnsLeft <= 0
      ? 'The conversation is over after this line: bring the scene to a natural close in this reply. Thank the learner or say goodbye politely, and do not ask a question.'
      : history.length === 0
        ? `Open the scene with your first line. The learner has ${learnerTurnsLeft} turns in all, so keep the scene moving. End with a question or an offer the learner can answer.`
        : `The learner has ${learnerTurnsLeft} turn${learnerTurnsLeft === 1 ? '' : 's'} left after your reply. Keep the scene moving, steering toward a natural close as turns run out. Always end with a question or an offer the learner can answer.`,
    node.teachingNote ? `Language focus for context (do not mention it): ${node.teachingNote}` : '',
    '"reply" is your French line. "gloss" is the English meaning of that reply, as faithful as you can make it, with nothing added. Reply only with the structured result.',
  ]
    .filter(Boolean)
    .join('\n');

  const user = history.length
    ? [
        'Conversation so far:',
        ...history.map((t) => `${t.role === 'partner' ? 'You' : 'Learner'}: ${t.text}`),
        '',
        'Write your next line.',
      ].join('\n')
    : 'The conversation has not started. Open the scene with your first line.';

  return { system, user };
}
