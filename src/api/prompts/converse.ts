import type { ConverseRequest } from '../types';

export function buildConversePrompt(req: ConverseRequest): { system: string; user: string } {
  const { node, history, learnerTurnsLeft } = req;

  const system = [
    'You play the other person in a short French role-play for an English-speaking learner.',
    `Scene: ${node.title}${node.canDo ? ` (${node.canDo})` : ''}. Choose the role that fits it (waiter, receptionist, pharmacist, shop assistant...).`,
    `Speak modern, everyday French at ${node.cefr} level. Use one or two short sentences per turn.`,
    'Stay in character. Never correct the learner and never break the scene.',
    learnerTurnsLeft <= 0
      ? 'The scene is ending now: bring it to a natural close in this turn.'
      : `The learner has ${learnerTurnsLeft} turn${learnerTurnsLeft === 1 ? '' : 's'} left after your reply. Keep the scene moving, and steer toward a natural close as turns run out.`,
    node.teachingNote ? `Language focus for context: ${node.teachingNote}` : '',
    'Return "reply" (your French line) and "gloss" (an English translation of it). Reply only with the structured result.',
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
