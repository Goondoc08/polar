import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runStructured } from './structured';
import { LlmError } from './types';

const schema = z.object({ n: z.number() });

describe('runStructured', () => {
  it('returns on first success without retrying', async () => {
    const send = vi.fn().mockResolvedValue({ n: 1 });
    await expect(runStructured(send, schema)).resolves.toEqual({ n: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('retries once and returns the second reply', async () => {
    const send = vi.fn().mockResolvedValueOnce({ n: 'x' }).mockResolvedValueOnce({ n: 2 });
    await expect(runStructured(send, schema)).resolves.toEqual({ n: 2 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('throws bad_output after exactly two bad replies', async () => {
    const send = vi.fn().mockResolvedValue(null);
    const err = await runStructured(send, schema).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err.kind).toBe('bad_output');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('lets errors from send propagate without a retry', async () => {
    const boom = new LlmError('offline', 'down');
    const send = vi.fn().mockRejectedValue(boom);
    await expect(runStructured(send, schema)).rejects.toBe(boom);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
