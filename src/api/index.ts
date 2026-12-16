import type { Settings } from '../domain/types';
import { createAnthropicClient } from './anthropicClient';
import { createFixtureClient } from './fixtureClient';
import { LlmError, type LlmClient } from './types';

export * from './types';

let override: LlmClient | null = null;
let demoClient: LlmClient | null = null;
let cached: { key: string; client: LlmClient } | null = null;

/** For tests: force every caller onto one client. Pass null to clear. */
export function setLlmClientOverride(client: LlmClient | null): void {
  override = client;
}

function createNoKeyClient(): LlmClient {
  const fail = <T>(): Promise<T> =>
    Promise.reject(new LlmError('no_key', 'Add your Anthropic API key in Settings to start.'));
  return {
    generateExercises: () => fail(),
    gradeAnswer: () => fail(),
    generatePlacement: () => fail(),
    converse: () => fail(),
    debrief: () => fail(),
  };
}

export function getLlmClient(settings: Settings): LlmClient {
  if (override) return override;
  if (settings.demoMode) return (demoClient ??= createFixtureClient());
  if (!settings.apiKey) return createNoKeyClient();
  const key = `${settings.apiKey}|${settings.models.generation}|${settings.models.grading}`;
  if (cached?.key !== key) {
    cached = {
      key,
      client: createAnthropicClient({ apiKey: settings.apiKey, models: settings.models }),
    };
  }
  return cached.client;
}
