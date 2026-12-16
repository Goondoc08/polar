import { describe, expect, it } from 'vitest';
import { createFixtureClient } from './fixtureClient';
import type { ChatTurn, NodeBrief } from './types';

const client = createFixtureClient();
const node = (cefr: 'A1' | 'A2' | 'B1', type: NodeBrief['type'] = 'grammar'): NodeBrief => ({
  id: 'n', type, title: 'T', cefr, teachingNote: 'note',
});
const base = { masteredBands: [], topErrorTags: [] };

describe('fixture generateExercises', () => {
  it('returns the requested count per shape with unique prompts', async () => {
    const out = await client.generateExercises({
      ...base, node: node('A2'), counts: { translate: 4, situation: 3, reading: 2 },
    });
    const by = (s: string) => out.filter((e) => e.shape === s);
    expect(by('translate')).toHaveLength(4);
    expect(by('situation')).toHaveLength(3);
    expect(by('reading')).toHaveLength(2);
    expect(by('reading').every((e) => !!e.passage)).toBe(true);
    const prompts = out.map((e) => e.prompt);
    expect(new Set(prompts).size).toBe(prompts.length);
  });

  it('dictation items have distinct references', async () => {
    const out = await client.generateExercises({ ...base, node: node('A1'), counts: { dictation: 5 } });
    expect(new Set(out.map((e) => e.reference)).size).toBe(5);
  });

  it('skips avoidPrompts', async () => {
    const first = await client.generateExercises({ ...base, node: node('A1'), counts: { translate: 3 } });
    const second = await client.generateExercises({
      ...base, node: node('A1'), counts: { translate: 3 }, avoidPrompts: first.map((e) => e.prompt),
    });
    const a = new Set(first.map((e) => e.prompt));
    expect(second.every((e) => !a.has(e.prompt))).toBe(true);
  });

  it('does not serve a dictation sentence, or a reading question, the node already has while unused ones remain', async () => {
    const first = await client.generateExercises({ ...base, node: node('A1'), counts: { dictation: 3, reading: 2 } });
    const avoid = first.map((e) => (e.shape === 'dictation' ? e.reference : e.prompt));
    const second = await client.generateExercises({
      ...base, node: node('A1'), counts: { dictation: 3, reading: 2 }, avoidPrompts: avoid,
    });
    const taken = new Set(avoid);
    for (const e of second) expect(taken.has(e.shape === 'dictation' ? e.reference : e.prompt)).toBe(false);
    expect(second.filter((e) => e.shape === 'dictation')).toHaveLength(3);
    // The fixed instruction in the list means nothing: it must not block every dictation.
    const withInstruction = await client.generateExercises({
      ...base, node: node('A1'), counts: { dictation: 2 }, avoidPrompts: ['Listen and type what you hear.'],
    });
    expect(withInstruction).toHaveLength(2);
  });

  it('never fails when the pool runs out: reuses with a numeric suffix, still unique', async () => {
    const out = await client.generateExercises({ ...base, node: node('B1', 'situation'), counts: { reading: 15, translate: 80 } });
    expect(out.filter((e) => e.shape === 'reading')).toHaveLength(15);
    expect(out.filter((e) => e.shape === 'translate')).toHaveLength(80);
    const prompts = out.map((e) => e.prompt);
    expect(new Set(prompts).size).toBe(prompts.length);
    expect(prompts.some((p) => /\(\d+\)$/.test(p))).toBe(true);
  });
});

describe('fixture gradeAnswer', () => {
  const req = (answer: string, shape: 'translate' | 'reading' = 'translate', reference = 'Je voudrais un café, s’il vous plaît.') =>
    ({ shape, prompt: 'p', reference, answer, nodeTitle: 'T' });

  it('correct on match after normalising', async () => {
    const r = await client.gradeAnswer(req("je voudrais un café, s'il vous plaît"));
    expect(r.verdict).toBe('correct');
    expect(r.errorTags).toEqual([]);
  });
  it('minor on missing accents or a small typo', async () => {
    const a = await client.gradeAnswer(req('Je voudrais un cafe, s’il vous plait.'));
    expect(a.verdict).toBe('minor');
    expect(a.errorTags).toEqual(['spelling and accents']);
    const b = await client.gradeAnswer(req('Je voudrais un café, s’il vous plaît'.replace('voudrais', 'voudrai')));
    expect(b.verdict).toBe('minor');
  });
  it('wrong otherwise, with the reference as the correction', async () => {
    const r = await client.gradeAnswer(req('Bonjour monsieur'));
    expect(r.verdict).toBe('wrong');
    expect(r.errorTags).toEqual(['vocabulary']);
    expect(r.corrected).toBe('Je voudrais un café, s’il vous plaît.');
  });
  it('reading: correct when half the content words are shared', async () => {
    const ref = 'She works in a bakery and then goes for a walk by the river.';
    expect((await client.gradeAnswer(req('In a bakery, then a walk by the river', 'reading', ref))).verdict).toBe('correct');
    expect((await client.gradeAnswer(req('She sleeps all day', 'reading', ref))).verdict).toBe('wrong');
  });
});

describe('fixture placement, converse, debrief', () => {
  it('picks itemsPerBand nodes per band in order', async () => {
    const nodes = ['A1', 'A2', 'B1'].flatMap((b) =>
      [1, 2, 3, 4].map((i) => ({ id: `${b}-${i}`, title: 't', cefr: b as 'A1', type: 'grammar' as const })),
    );
    const items = await client.generatePlacement({ nodes, itemsPerBand: 3, bands: ['A1', 'A2', 'B1'] });
    expect(items.map((i) => i.nodeId)).toEqual(['A1-1', 'A1-2', 'A1-3', 'A2-1', 'A2-2', 'A2-3', 'B1-1', 'B1-2', 'B1-3']);
    expect(new Set(items.map((i) => i.prompt)).size).toBe(9);
  });

  it('converse is scripted by turn and closes at zero turns left', async () => {
    const n = node('A1', 'situation');
    const open = await client.converse({ node: n, history: [], learnerTurnsLeft: 5 });
    expect(open.reply).toBeTruthy();
    const mid = await client.converse({
      node: n, history: [{ role: 'partner', text: open.reply }, { role: 'learner', text: 'Un café.' }], learnerTurnsLeft: 3,
    });
    expect(mid.reply).not.toBe(open.reply);
    const end = await client.converse({ node: n, history: [{ role: 'learner', text: 'Merci' }], learnerTurnsLeft: 0 });
    expect(end.gloss).toBeTruthy();
  });

  it('debrief is empty or flags short learner turns', async () => {
    const n = node('A1', 'situation');
    const clean = await client.debrief({
      node: n, history: [{ role: 'partner', text: 'Bonjour !' }, { role: 'learner', text: 'Je voudrais un café, merci.' }],
    });
    expect(clean.errors).toEqual([]);
    expect(clean.summary).toBeTruthy();
    const dirty = await client.debrief({
      node: n, history: [{ role: 'partner', text: 'Bonjour !' }, { role: 'learner', text: 'Café' }],
    });
    expect(dirty.errors).toHaveLength(1);
    expect(dirty.errors[0]).toMatchObject({ turn: 1, original: 'Café', severity: 'minor', errorTags: ['vocabulary'] });
  });

  it('debrief restores missing accents on common words, per learner turn', async () => {
    const n = node('A1', 'situation');
    const d = await client.debrief({
      node: n,
      history: [
        { role: 'partner', text: 'Bonjour !' },
        { role: 'learner', text: 'Je voudrais un cafe, s’il vous plait.' },
        { role: 'partner', text: 'Très bien.' },
        { role: 'learner', text: 'Je voudrais aussi de l’eau, merci.' },
        { role: 'partner', text: 'Voilà.' },
        { role: 'learner', text: 'Voila, merci beaucoup.' },
      ],
    });
    expect(d.errors).toEqual([
      expect.objectContaining({ turn: 1, corrected: 'Je voudrais un café, s’il vous plaît.', errorTags: ['spelling and accents'], severity: 'minor' }),
      expect.objectContaining({ turn: 3, corrected: 'Voilà, merci beaucoup.', errorTags: ['spelling and accents'] }),
    ]);
  });

  it('plays a plausible five-turn scene for any case and closes politely', async () => {
    const n = node('A2', 'situation');
    const history: ChatTurn[] = [];
    const seen = new Set<string>();
    const open = await client.converse({ node: n, history, learnerTurnsLeft: 5 });
    seen.add(open.reply);
    for (let i = 1; i <= 5; i++) {
      history.push({ role: 'partner', text: 'x' }, { role: 'learner', text: 'Je voudrais un café.' });
      const r = await client.converse({ node: n, history, learnerTurnsLeft: 5 - i });
      expect(r.reply && r.gloss).toBeTruthy();
      if (i < 5) expect(r.reply).toContain('?');
      else expect(r.reply).not.toContain('?');
      seen.add(r.reply);
    }
    expect(seen.size).toBe(6);
  });
});
