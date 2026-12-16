import type { z } from 'zod';
import { LlmError } from './types';

/**
 * Calls `send`, validates the result, and tries once more if validation fails.
 * Errors thrown by `send` itself propagate unchanged.
 */
export async function runStructured<T>(send: () => Promise<unknown>, schema: z.ZodType<T>): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await send();
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
  }
  throw new LlmError('bad_output', "The model's reply wasn't in the expected format. Try again.");
}
