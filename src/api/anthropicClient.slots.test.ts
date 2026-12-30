import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnthropicClient } from './anthropicClient';
import { buildConversePrompt } from './prompts/converse';
import { buildDebriefPrompt } from './prompts/debrief';
import { buildGradePrompt } from './prompts/grade';
import { ConverseSchema, DebriefSchema, GradingSchema } from './schemas';
import type { NodeBrief } from './types';

const sdk = vi.hoisted(() => ({ create: vi.fn() }));

// The real SDK with only `messages.create` replaced, so the error classes still work.
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  const Real = mod.default;
  class Stubbed extends Real {
    constructor(opts: ConstructorParameters<typeof Real>[0]) {
      super(opts);
      Object.defineProperty(this, 'messages', { value: { create: sdk.create } });
    }
  }
  return { ...mod, default: Stubbed };
});

const node: NodeBrief = { id: 'n', type: 'situation', title: 'Ordering', cefr: 'A1', teachingNote: 'Note.' };
const models = { generation: 'gen-model', grading: 'grade-model' };

function reply(parsed: unknown) {
  sdk.create.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(parsed) }] });
}
const schemaOf = (call: number) => JSON.stringify(sdk.create.mock.calls[call][0].output_config.format.schema);

beforeEach(() => sdk.create.mockReset());

describe('createAnthropicClient model slots', () => {
  it('converse uses the generation model with the converse schema and prompt', async () => {
    reply({ reply: 'Bonjour', gloss: 'Hello' });
    const req = { node, history: [], learnerTurnsLeft: 5 };
    const out = await createAnthropicClient({ apiKey: 'k', models }).converse(req);
    expect(out).toEqual({ reply: 'Bonjour', gloss: 'Hello' });
    const args = sdk.create.mock.calls[0][0];
    const prompt = buildConversePrompt(req);
    expect(args.model).toBe('gen-model');
    expect(args.system).toBe(prompt.system);
    expect(args.messages).toEqual([{ role: 'user', content: prompt.user }]);
    expect(schemaOf(0)).toBe(JSON.stringify(zodOutputFormat(ConverseSchema).schema));
  });

  it('debrief uses the generation model with the debrief schema and prompt', async () => {
    reply({ summary: 'Fine.', errors: [] });
    const req = { node, history: [{ role: 'learner' as const, text: 'Un café' }] };
    await createAnthropicClient({ apiKey: 'k', models }).debrief(req);
    const args = sdk.create.mock.calls[0][0];
    const prompt = buildDebriefPrompt(req);
    expect(args.model).toBe('gen-model');
    expect(args.system).toBe(prompt.system);
    expect(args.messages).toEqual([{ role: 'user', content: prompt.user }]);
    expect(schemaOf(0)).toBe(JSON.stringify(zodOutputFormat(DebriefSchema).schema));
  });

  it('gradeAnswer uses the grading model with the grading schema and prompt', async () => {
    reply({ verdict: 'correct', corrected: 'Bonjour', errorTags: [], explanation: 'Good.' });
    const req = { shape: 'translate' as const, prompt: 'Hello', reference: 'Bonjour', answer: 'Bonjour', nodeTitle: 'T' };
    await createAnthropicClient({ apiKey: 'k', models }).gradeAnswer(req);
    const args = sdk.create.mock.calls[0][0];
    const prompt = buildGradePrompt(req);
    expect(args.model).toBe('grade-model');
    expect(args.system).toBe(prompt.system);
    expect(args.messages).toEqual([{ role: 'user', content: prompt.user }]);
    expect(schemaOf(0)).toBe(JSON.stringify(zodOutputFormat(GradingSchema).schema));
  });

  it('a blank reply is retried once, then accepted when the second is good', async () => {
    reply({ reply: ' ', gloss: 'x' });
    reply({ reply: 'Bonjour', gloss: 'Hello' });
    const out = await createAnthropicClient({ apiKey: 'k', models }).converse({ node, history: [], learnerTurnsLeft: 5 });
    expect(out.reply).toBe('Bonjour');
    expect(sdk.create).toHaveBeenCalledTimes(2);
  });
});
