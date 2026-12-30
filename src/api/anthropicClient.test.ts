import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { mapSdkError } from './anthropicClient';
import { LlmError, MODEL_REJECTED_MESSAGE, needsSettings } from './types';

const h = new Headers();

describe('mapSdkError', () => {
  it('maps typed SDK errors, most specific first', () => {
    expect(mapSdkError(new Anthropic.AuthenticationError(401, {}, 'x', h)).kind).toBe('auth');
    expect(mapSdkError(new Anthropic.PermissionDeniedError(403, {}, 'x', h)).kind).toBe('auth');
    expect(mapSdkError(new Anthropic.RateLimitError(429, {}, 'x', h)).kind).toBe('busy');
    expect(mapSdkError(new Anthropic.InternalServerError(529, {}, 'x', h)).kind).toBe('busy');
    expect(mapSdkError(new Anthropic.InternalServerError(500, {}, 'x', h)).kind).toBe('busy');
    expect(mapSdkError(new Anthropic.APIConnectionError({ message: 'down' })).kind).toBe('offline');
    // Slow is not offline: saying "check your connection" would be wrong.
    expect(mapSdkError(new Anthropic.APIConnectionTimeoutError()).kind).toBe('busy');
    expect(mapSdkError(new Anthropic.BadRequestError(400, {}, 'x', h)).kind).toBe('other');
  });
  it('names the model when the API rejects the request (404 or 400)', () => {
    for (const err of [new Anthropic.NotFoundError(404, {}, 'x', h), new Anthropic.BadRequestError(400, {}, 'x', h)]) {
      const e = mapSdkError(err);
      expect(e.kind).toBe('other');
      expect(e.message).toBe(MODEL_REJECTED_MESSAGE);
      expect(needsSettings(e)).toBe(true);
    }
    expect(needsSettings(mapSdkError(new Anthropic.InternalServerError(500, {}, 'x', h)))).toBe(false);
    expect(needsSettings(new LlmError('no_key', 'k'))).toBe(true);
  });
  it('passes LlmError through and wraps unknown errors', () => {
    const e = new LlmError('refused', 'no');
    expect(mapSdkError(e)).toBe(e);
    expect(mapSdkError(new Error('?')).kind).toBe('other');
  });
});
