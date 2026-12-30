// The real client and SDK against a stand-in for the network: what each failure turns into, and how long it takes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnthropicClient, GRADE_DEADLINE_MS } from './anthropicClient';
import type { LlmError } from './types';

const GRADE = { verdict: 'correct', corrected: 'Salut', errorTags: [], explanation: 'Good.' };

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const failure = (status: number, message = 'm', headers = {}) =>
  json(status, { type: 'error', error: { type: 'x', message } }, headers);
const message = (text: string | null, stop = 'end_turn') =>
  json(200, { id: 'm', type: 'message', role: 'assistant', content: text === null ? [] : [{ type: 'text', text }], stop_reason: stop, usage: {} });
const never = () => new Promise<Response>(() => {});

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Grades one answer; `answer(n)` is the network's reply to call n. Times are in fake milliseconds. */
async function grade(answer: (n: number) => Response | Promise<Response>) {
  let calls = 0;
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
    Promise.race([
      Promise.resolve().then(() => answer(++calls)),
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    ]),
  );
  const client = createAnthropicClient({ apiKey: 'k', models: { generation: 'g', grading: 'h' } });
  const t0 = Date.now();
  let out: { verdict?: string; kind?: string; message?: string; ms: number } | null = null;
  client.gradeAnswer({ shape: 'translate', prompt: 'Hi', reference: 'Salut', answer: 'Salut', nodeTitle: 'x' }).then(
    (r) => (out = { verdict: r.verdict, ms: Date.now() - t0 }),
    (e: LlmError) => (out = { kind: e.kind, message: e.message, ms: Date.now() - t0 }),
  );
  for (let t = 0; t < 400 && !out; t++) await vi.advanceTimersByTimeAsync(500);
  return { calls, ...(out ?? { ms: Infinity }) } as { calls: number; verdict?: string; kind?: string; message?: string; ms: number };
}

describe('failures of the service', () => {
  it.each([408, 409, 429, 500, 502, 503, 504, 529])('HTTP %i keeps the answer waiting', async (status) => {
    expect(await grade(() => failure(status))).toMatchObject({ kind: 'busy', calls: 2 });
  });

  it('gives up in good time when nothing answers, and does not blame the connection', async () => {
    const r = await grade(never);
    expect(r.kind).toBe('busy');
    expect(r.message).toMatch(/too long/);
    expect(r.ms).toBeLessThanOrEqual(GRADE_DEADLINE_MS + 500);
  });

  it('does not sit out a long pause the service asks for', async () => {
    const r = await grade(() => failure(429, 'm', { 'retry-after': '3600' }));
    expect(r.kind).toBe('busy');
    expect(r.ms).toBeLessThanOrEqual(GRADE_DEADLINE_MS + 500);
  });

  it('counts the second try of a garbled reply in the same deadline', async () => {
    const r = await grade((n) => (n === 1 ? message('nope') : never()));
    expect(r.kind).toBe('busy');
    expect(r.ms).toBeLessThanOrEqual(GRADE_DEADLINE_MS + 500);
  });

  it('says when the account is out of credit', async () => {
    expect((await grade(() => failure(400, 'Your credit balance is too low to access the Anthropic API.'))).message).toMatch(/out of credit/);
    expect((await grade(() => failure(402))).message).toMatch(/out of credit/);
  });

  it('a dropped connection is offline', async () => {
    expect(await grade(() => Promise.reject(new TypeError('Failed to fetch')))).toMatchObject({ kind: 'offline' });
  });
});

describe('replies that cannot be used', () => {
  it('says so when the reply was refused or cut off, even with broken JSON in it', async () => {
    expect(await grade(() => message('I cannot', 'refusal'))).toMatchObject({ kind: 'refused', calls: 1 });
    expect(await grade(() => message('{"verdict":"corr', 'max_tokens'))).toMatchObject({ kind: 'bad_output', message: expect.stringMatching(/cut off/) });
  });

  it.each([
    ['is not JSON', () => message('nope')],
    ['breaks the schema', () => message('{"verdict":"maybe"}')],
    ['stopped on schema enforcement', () => message('{"verdict":', 'schema_enforcement_failed')],
  ])('asks once more when the reply %s', async (_name, bad) => {
    expect(await grade((n) => (n === 1 ? bad() : message(JSON.stringify(GRADE))))).toMatchObject({ verdict: 'correct', calls: 2 });
    expect(await grade(bad)).toMatchObject({ kind: 'bad_output', calls: 2 });
  });
});
