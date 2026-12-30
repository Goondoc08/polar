// The real client: calls the Anthropic API straight from the browser with the user's own key.

import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { buildConversePrompt } from './prompts/converse';
import { buildDebriefPrompt } from './prompts/debrief';
import { buildGeneratePrompt } from './prompts/generate';
import { buildGradePrompt } from './prompts/grade';
import { buildPlacementPrompt } from './prompts/placement';
import {
  ConverseSchema,
  DebriefSchema,
  GenerationSchema,
  GradingSchema,
  PlacementSchema,
} from './schemas';
import { runStructured } from './structured';
import { LlmError, MODEL_REJECTED_MESSAGE, type LlmClient } from './types';

export interface AnthropicClientConfig {
  apiKey: string;
  models: { generation: string; grading: string };
}

const MAX_TOKENS = 16000;

/** The SDK waits ten minutes and retries twice by default, which reads as a hang on a phone. */
const GRADE_TIMEOUT_MS = 30_000;
const WRITE_TIMEOUT_MS = 120_000;
/** The whole wait, counting every retry and any pause the service asks for. */
export const GRADE_DEADLINE_MS = 45_000;
export const WRITE_DEADLINE_MS = 150_000;

const TOO_SLOW_MESSAGE = 'The service took too long to answer. Try again in a moment.';
const NO_CREDIT_MESSAGE =
  'Your Anthropic account is out of credit. Add some at platform.claude.com, then try again.';

/** These model ids reject the `effort` parameter. */
function supportsEffort(model: string): boolean {
  return !(model.includes('haiku-4-5') || model.includes('sonnet-4-5'));
}

/** Turn whatever the SDK threw into the one error type the app handles. */
export function mapSdkError(err: unknown): LlmError {
  if (err instanceof LlmError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new LlmError('auth', 'Your API key was rejected. Check it in Settings.');
  }
  // Slow is not offline: the answer waits like any other, but the advice differs.
  if (err instanceof Anthropic.APIConnectionTimeoutError || err instanceof Anthropic.APIUserAbortError) {
    return new LlmError('busy', TOO_SLOW_MESSAGE);
  }
  if (
    err instanceof Anthropic.APIError &&
    (err.status === 402 || (err.status === 400 && /credit balance/i.test(err.message)))
  ) {
    return new LlmError('other', NO_CREDIT_MESSAGE);
  }
  // Everything on the service's side passes in time: rate limits, conflicts, timeouts, server errors.
  if (err instanceof Anthropic.APIError && err.status !== undefined && ([408, 409, 429].includes(err.status) || err.status >= 500)) {
    return new LlmError('busy', 'The service is busy right now. Try again in a moment.');
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new LlmError('offline', "Couldn't reach the service. Check your connection.");
  }
  if (err instanceof Anthropic.NotFoundError || err instanceof Anthropic.BadRequestError) {
    return new LlmError('other', MODEL_REJECTED_MESSAGE);
  }
  if (err instanceof Anthropic.APIError) {
    return new LlmError('other', 'Something went wrong talking to the model. Try again.');
  }
  // The connection dropped while the reply was coming in.
  if (err instanceof TypeError) return new LlmError('offline', "Couldn't reach the service. Check your connection.");
  return new LlmError('other', 'Something went wrong. Try again.');
}

/** The reply's text as JSON, or null when it is not JSON. */
function readJson(content: Anthropic.ContentBlock[]): unknown {
  const text = content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function createAnthropicClient(cfg: AnthropicClientConfig): LlmClient {
  const client = new Anthropic({ apiKey: cfg.apiKey, dangerouslyAllowBrowser: true });

  async function ask<T>(
    model: string,
    schema: z.ZodType<T>,
    prompt: { system: string; user: string },
    timeoutMs: number = WRITE_TIMEOUT_MS,
    deadlineMs: number = WRITE_DEADLINE_MS,
  ): Promise<T> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new LlmError('offline', "You're offline. Check your connection.");
    }
    const stop = new AbortController();
    const deadline = setTimeout(() => stop.abort(), deadlineMs);
    const send = async (): Promise<unknown> => {
      try {
        const response = await client.messages.create({
          model,
          max_tokens: MAX_TOKENS,
          system: prompt.system,
          messages: [{ role: 'user', content: prompt.user }],
          output_config: {
            format: zodOutputFormat(schema),
            ...(supportsEffort(model) ? { effort: 'low' as const } : {}),
          },
        }, { timeout: timeoutMs, maxRetries: 1, signal: stop.signal });
        // Why it stopped comes first: a refusal or a cut-off reply is not valid JSON either.
        if (response.stop_reason === 'refusal') {
          throw new LlmError('refused', 'The model declined this request. Try again or pick another item.');
        }
        if (response.stop_reason === 'max_tokens') {
          throw new LlmError('bad_output', "The model's reply was cut off. Try again.");
        }
        // Newer models can stop with `schema_enforcement_failed`: the text is unusable, asking again can work.
        if ((response.stop_reason as string) === 'schema_enforcement_failed') return null;
        return readJson(response.content);
      } catch (err) {
        // A garbled body is a format problem, so let runStructured retry it.
        if (err instanceof SyntaxError) return null;
        throw mapSdkError(err);
      }
    };
    return runStructured(send, schema).finally(() => clearTimeout(deadline));
  }

  return {
    async generateExercises(req) {
      const out = await ask(cfg.models.generation, GenerationSchema, buildGeneratePrompt(req));
      return out.exercises.map((e) => ({
        shape: e.shape,
        prompt: e.prompt,
        reference: e.reference,
        ...(e.passage ? { passage: e.passage } : {}),
      }));
    },
    async gradeAnswer(req) {
      return ask(cfg.models.grading, GradingSchema, buildGradePrompt(req), GRADE_TIMEOUT_MS, GRADE_DEADLINE_MS);
    },
    async generatePlacement(req) {
      const out = await ask(cfg.models.generation, PlacementSchema, buildPlacementPrompt(req));
      return out.items;
    },
    async converse(req) {
      return ask(cfg.models.generation, ConverseSchema, buildConversePrompt(req));
    },
    async debrief(req) {
      return ask(cfg.models.generation, DebriefSchema, buildDebriefPrompt(req));
    },
  };
}
