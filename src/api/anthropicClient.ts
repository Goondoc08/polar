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
  if (
    err instanceof Anthropic.RateLimitError ||
    err instanceof Anthropic.OverloadedError ||
    (err instanceof Anthropic.APIError && err.status === 529)
  ) {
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
  return new LlmError('other', 'Something went wrong. Try again.');
}

export function createAnthropicClient(cfg: AnthropicClientConfig): LlmClient {
  const client = new Anthropic({ apiKey: cfg.apiKey, dangerouslyAllowBrowser: true });

  async function ask<T>(
    model: string,
    schema: z.ZodType<T>,
    prompt: { system: string; user: string },
    timeoutMs: number = WRITE_TIMEOUT_MS,
  ): Promise<T> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new LlmError('offline', "You're offline. Check your connection.");
    }
    const send = async (): Promise<unknown> => {
      try {
        const response = await client.messages.parse({
          model,
          max_tokens: MAX_TOKENS,
          system: prompt.system,
          messages: [{ role: 'user', content: prompt.user }],
          output_config: {
            format: zodOutputFormat(schema),
            ...(supportsEffort(model) ? { effort: 'low' as const } : {}),
          },
        }, { timeout: timeoutMs, maxRetries: 1 });
        if (response.stop_reason === 'refusal') {
          throw new LlmError('refused', 'The model declined this request. Try again or pick another item.');
        }
        if (response.stop_reason === 'max_tokens') {
          throw new LlmError('bad_output', "The model's reply was cut off. Try again.");
        }
        return response.parsed_output;
      } catch (err) {
        if (err instanceof LlmError) throw err;
        // A reply the SDK could not parse is a format problem, so let runStructured retry it.
        if (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError)) return null;
        throw mapSdkError(err);
      }
    };
    return runStructured(send, schema);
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
      return ask(cfg.models.grading, GradingSchema, buildGradePrompt(req), GRADE_TIMEOUT_MS);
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
