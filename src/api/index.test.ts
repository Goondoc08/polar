import { afterEach, describe, expect, it } from 'vitest';
import { getLlmClient, LlmError, setLlmClientOverride, type LlmClient } from './index';
import { createFixtureClient } from './fixtureClient';
import { defaultSettings } from '../domain/constants';

const settings = (patch: Partial<ReturnType<typeof defaultSettings>> = {}) => ({ ...defaultSettings('2026-01-01'), ...patch });
const node = { id: 'n', type: 'grammar' as const, title: 'T', cefr: 'A1' as const, teachingNote: '' };

afterEach(() => setLlmClientOverride(null));

describe('getLlmClient', () => {
  it('importing with no key does not throw, and the no-key client rejects with no_key', async () => {
    const c = getLlmClient(settings());
    const calls = [
      c.generateExercises({ node, counts: { translate: 1 }, masteredBands: [], topErrorTags: [] }),
      c.gradeAnswer({ shape: 'translate', prompt: 'p', reference: 'r', answer: 'a', nodeTitle: 'T' }),
      c.generatePlacement({ nodes: [], itemsPerBand: 1, bands: ['A1'] }),
      c.converse({ node, history: [], learnerTurnsLeft: 1 }),
      c.debrief({ node, history: [] }),
    ];
    for (const p of calls) {
      const err = await p.catch((e) => e);
      expect(err).toBeInstanceOf(LlmError);
      expect(err.kind).toBe('no_key');
    }
  });

  it('demo mode uses the fixture client even with a key', async () => {
    const c = getLlmClient(settings({ demoMode: true, apiKey: 'sk-test' }));
    const out = await c.generateExercises({ node, counts: { translate: 2 }, masteredBands: [], topErrorTags: [] });
    expect(out).toHaveLength(2);
  });

  it('a key builds the real client, memoised by key and models', () => {
    const a = getLlmClient(settings({ apiKey: 'sk-test' }));
    expect(getLlmClient(settings({ apiKey: 'sk-test' }))).toBe(a);
    expect(getLlmClient(settings({ apiKey: 'sk-other' }))).not.toBe(a);
    const s = settings({ apiKey: 'sk-test' });
    expect(getLlmClient({ ...s, models: { ...s.models, grading: 'claude-haiku-4-5' } })).not.toBe(a);
  });

  it('the override wins over everything', () => {
    const fake: LlmClient = createFixtureClient();
    setLlmClientOverride(fake);
    expect(getLlmClient(settings({ apiKey: 'sk-test' }))).toBe(fake);
    expect(getLlmClient(settings({ demoMode: true }))).toBe(fake);
  });
});
