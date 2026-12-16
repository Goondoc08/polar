import { describe, expect, it } from 'vitest';
import { buildConversePrompt } from './prompts/converse';
import { buildDebriefPrompt } from './prompts/debrief';
import { buildGeneratePrompt } from './prompts/generate';
import { buildGradePrompt } from './prompts/grade';
import { buildPlacementPrompt } from './prompts/placement';
import type { NodeBrief } from './types';

const node: NodeBrief = {
  id: 'n1', type: 'grammar', title: 'Passé composé', cefr: 'A2', teachingNote: 'Use avoir for most verbs.', canDo: 'I can order a meal',
};

describe('prompt builders', () => {
  it('generate carries note, bands, error tags, focus tag, counts and avoid list', () => {
    const { system, user } = buildGeneratePrompt({
      node, counts: { translate: 3, reading: 1 }, masteredBands: ['A1'], topErrorTags: ['word order', 'negation'],
      focusTag: 'prepositions', avoidPrompts: ['Old prompt one.'],
    });
    expect(system.length).toBeGreaterThan(0);
    for (const s of ['Passé composé', 'A2', 'Use avoir for most verbs.', 'A1', 'word order', 'negation', 'prepositions', '3 x translate', '1 x reading', 'Old prompt one.']) {
      expect(user).toContain(s);
    }
    expect(user).not.toContain('x dictation');
  });

  it('generate omits the focus line when unset', () => {
    const { user } = buildGeneratePrompt({ node, counts: { translate: 1 }, masteredBands: [], topErrorTags: [], focusTag: null });
    expect(user).not.toContain('Focus:');
  });

  it('grade includes reference, answer and passage for reading', () => {
    const { user } = buildGradePrompt({ shape: 'reading', prompt: 'Q', reference: 'Ref', passage: 'Un passage.', answer: 'Mine', nodeTitle: 'T' });
    for (const s of ['Ref', 'Mine', 'Un passage.', 'Q']) expect(user).toContain(s);
  });

  it('placement lists nodes and the per-band count', () => {
    const { user } = buildPlacementPrompt({
      nodes: [{ id: 'a-1', title: 'Greetings', cefr: 'A1', type: 'situation' }], itemsPerBand: 7, bands: ['A1', 'A2'],
    });
    expect(user).toContain('a-1');
    expect(user).toContain('Greetings');
    expect(user).toContain('7');
  });

  it('converse opens the scene on empty history and winds down at zero', () => {
    const open = buildConversePrompt({ node, history: [], learnerTurnsLeft: 5 });
    expect(open.user).toContain('Open the scene');
    expect(open.system).toContain('Passé composé');
    const end = buildConversePrompt({ node, history: [{ role: 'learner', text: 'Merci' }], learnerTurnsLeft: 0 });
    expect(end.system).toContain('natural close');
    expect(end.user).toContain('Learner: Merci');
  });

  it('converse keeps the partner in character, in French, and never correcting', () => {
    const mid = buildConversePrompt({ node, history: [{ role: 'learner', text: 'Un café' }], learnerTurnsLeft: 3 });
    for (const s of ['Reply only in French', 'Never correct the learner', 'one or two short sentences', 'ends with a question', 'English meaning', node.cefr]) {
      expect(mid.system.toLowerCase()).toContain(s.toLowerCase().replace('ends with', 'end with'));
    }
    expect(mid.system).toContain('3 turns left');
    const end = buildConversePrompt({ node, history: [{ role: 'learner', text: 'Merci' }], learnerTurnsLeft: 0 });
    expect(end.system).toContain('do not ask a question');
  });

  it('converse is set in present-day France, not the 1940s', () => {
    const { system } = buildConversePrompt({ node, history: [], learnerTurnsLeft: 5 });
    expect(system).not.toContain('1940');
    expect(system).toContain('present-day France');
    expect(system).toContain('euros');
    expect(system).toContain('cards and phones exist');
    expect(system).toContain('travel');
  });

  it('debrief asks for numbered learner turns, the fixed tags, and no invented errors', () => {
    const { system, user } = buildDebriefPrompt({
      node,
      history: [
        { role: 'partner', text: 'Bonjour !' },
        { role: 'learner', text: 'Je suis allé' },
        { role: 'partner', text: 'Et ensuite ?' },
        { role: 'learner', text: 'Merci' },
      ],
    });
    expect(user).toContain('Learner (turn 1): Je suis allé');
    expect(user).toContain('Learner (turn 2): Merci');
    expect(user).toContain('Partner: Et ensuite ?');
    for (const s of ['"turn"', 'Do not invent errors', 'exactly two sentences', '"minor"', '"wrong"', 'spelling and accents', 'register (tu/vous)']) {
      expect(system).toContain(s);
    }
  });

  it('debrief includes the conversation and the teaching note', () => {
    const { user } = buildDebriefPrompt({ node, history: [{ role: 'learner', text: 'Je suis allé' }] });
    expect(user).toContain('Use avoir for most verbs.');
    expect(user).toContain('Je suis allé');
  });
});

describe('grade prompt rules', () => {
  it('asks for a tag on minor and wrong, and relaxes tu/vous when "you" is ambiguous', () => {
    const { system } = buildGradePrompt({ shape: 'translate', prompt: 'P', reference: 'R', answer: 'A', nodeTitle: 'T' });
    expect(system).toMatch(/at least one tag when the verdict is minor or wrong/);
    expect(system).toMatch(/accept both tu and vous/);
  });

  it('generate words the avoid list as sentences and questions, and holds dictation to what can be heard', () => {
    const { user } = buildGeneratePrompt({
      node, counts: { dictation: 1 }, masteredBands: [], topErrorTags: [], avoidPrompts: ['Je suis fatigué ce soir.'],
    });
    expect(user).toContain('Do not reuse or closely paraphrase these existing sentences and questions:');
    expect(user).toContain('- Je suis fatigué ce soir.');
    expect(user).not.toContain('existing prompts');
    for (const s of ['numbers out as words', 'clock times in digits', 'proper nouns that are hard to spell', 'ils mangent', 'by ear']) {
      expect(user).toContain(s);
    }
  });

  it('grade tells the model that reading answers carry no error tags', () => {
    const { system } = buildGradePrompt({ shape: 'reading', prompt: 'Q', reference: 'R', answer: 'A', nodeTitle: 'T' });
    expect(system).toContain('except for reading exercises');
    expect(system).toContain('always empty');
  });
});
