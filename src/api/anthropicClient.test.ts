import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { mapSdkError } from './anthropicClient';
import { LlmError } from './types';

const h = new Headers();

describe('mapSdkError', () => {
  it('maps typed SDK errors, most specific first', () => {
    expect(mapSdkError(new Anthropic.AuthenticationError(401, {}, 'x', h)).kind).toBe('auth');
    expect(mapSdkError(new Anthropic.PermissionDeniedError(403, {}, 'x', h)).kind).toBe('auth');
    expect(mapSdkError(new Anthropic.RateLimitError(429, {}, 'x', h)).kind).toBe('busy');
    expect(mapSdkError(new Anthropic.InternalServerError(529, {}, 'x', h)).kind).toBe('busy');
    expect(mapSdkError(new Anthropic.InternalServerError(500, {}, 'x', h)).kind).toBe('other');
    expect(mapSdkError(new Anthropic.APIConnectionError({ message: 'down' })).kind).toBe('offline');
    expect(mapSdkError(new Anthropic.APIConnectionTimeoutError()).kind).toBe('offline');
    expect(mapSdkError(new Anthropic.BadRequestError(400, {}, 'x', h)).kind).toBe('other');
  });
  it('passes LlmError through and wraps unknown errors', () => {
    const e = new LlmError('refused', 'no');
    expect(mapSdkError(e)).toBe(e);
    expect(mapSdkError(new Error('?')).kind).toBe('other');
  });
});
