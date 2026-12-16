import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { describe, expect, it } from 'vitest';
import { runStructured } from './structured';
import { ConverseSchema, DebriefSchema, GenerationSchema, GradingSchema, PlacementSchema } from './schemas';

describe('schemas', () => {
  it('accepts a good generation reply, with and without a passage', () => {
    const ok = GenerationSchema.safeParse({
      exercises: [
        { shape: 'translate', prompt: 'Hello.', reference: 'Bonjour.', passage: null },
        { shape: 'reading', prompt: 'Q?', reference: 'A', passage: 'Un texte.' },
      ],
    });
    expect(ok.success).toBe(true);
  });

  it('rejects an unknown shape and a missing passage field', () => {
    expect(GenerationSchema.safeParse({ exercises: [{ shape: 'quiz', prompt: 'a', reference: 'b', passage: null }] }).success).toBe(false);
    expect(GenerationSchema.safeParse({ exercises: [{ shape: 'translate', prompt: 'a', reference: 'b' }] }).success).toBe(false);
  });

  it('accepts a good grading reply', () => {
    expect(
      GradingSchema.safeParse({ verdict: 'minor', corrected: 'Où est la gare ?', errorTags: ['spelling and accents'], explanation: 'Accent.' }).success,
    ).toBe(true);
  });

  it('rejects an error tag outside the fixed list', () => {
    expect(
      GradingSchema.safeParse({ verdict: 'wrong', corrected: 'x', errorTags: ['made-up tag'], explanation: 'y' }).success,
    ).toBe(false);
    expect(
      DebriefSchema.safeParse({
        summary: 's',
        errors: [{ turn: 1, original: 'a', corrected: 'b', errorTags: ['nope'], explanation: 'c', severity: 'minor' }],
      }).success,
    ).toBe(false);
  });

  it('requires the learner turn on every debrief error', () => {
    const error = { original: 'a', corrected: 'b', errorTags: ['word order'], explanation: 'c', severity: 'wrong' };
    expect(DebriefSchema.safeParse({ summary: 's', errors: [{ turn: 2, ...error }] }).success).toBe(true);
    expect(DebriefSchema.safeParse({ summary: 's', errors: [error] }).success).toBe(false);
    expect(DebriefSchema.safeParse({ summary: 's', errors: [{ turn: '2', ...error }] }).success).toBe(false);
  });

  it('rejects a bad verdict and a bad severity', () => {
    expect(GradingSchema.safeParse({ verdict: 'great', corrected: 'x', errorTags: [], explanation: 'y' }).success).toBe(false);
    expect(
      DebriefSchema.safeParse({
        summary: 's',
        errors: [{ turn: 1, original: 'a', corrected: 'b', errorTags: [], explanation: 'c', severity: 'bad' }],
      }).success,
    ).toBe(false);
  });

  it('accepts placement, converse and an empty debrief', () => {
    expect(
      PlacementSchema.safeParse({ items: [{ nodeId: 'n1', cefr: 'A1', shape: 'translate', prompt: 'a', reference: 'b' }] }).success,
    ).toBe(true);
    expect(PlacementSchema.safeParse({ items: [{ nodeId: 'n1', cefr: 'C2', shape: 'translate', prompt: 'a', reference: 'b' }] }).success).toBe(false);
    expect(ConverseSchema.safeParse({ reply: 'Bonjour', gloss: 'Hello' }).success).toBe(true);
    expect(ConverseSchema.safeParse({ reply: 'Bonjour' }).success).toBe(false);
    expect(DebriefSchema.safeParse({ summary: 'Fine.', errors: [] }).success).toBe(true);
  });

  it('treats a blank reply or summary as bad output, and the retry applies', async () => {
    expect(ConverseSchema.safeParse({ reply: '  ', gloss: 'Hello' }).success).toBe(false);
    expect(DebriefSchema.safeParse({ summary: ' ', errors: [] }).success).toBe(false);
    const replies = [{ reply: '', gloss: 'x' }, { reply: 'Bonjour', gloss: 'Hello' }];
    let n = 0;
    await expect(runStructured(async () => replies[n++], ConverseSchema)).resolves.toEqual({ reply: 'Bonjour', gloss: 'Hello' });
    expect(n).toBe(2);
  });

  it('the blank check adds no constraint to the structured-output schema', () => {
    for (const schema of [ConverseSchema, DebriefSchema]) {
      const json = JSON.stringify(zodOutputFormat(schema).schema);
      expect(json).not.toContain('minLength');
    }
  });
});
