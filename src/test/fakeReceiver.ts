import { vi } from 'vitest';

export const TOKEN = 'test-token-0123456789';

/** An in-memory backup-receiver behind a stubbed fetch, following its contract. */
export function fakeReceiver() {
  const server = {
    saved: [] as string[],
    requests: [] as string[],
    /** null = healthy; 'down' = unreachable; a number = that status for authorised calls. */
    fault: null as null | 'down' | number,
  };
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const { pathname } = new URL(String(input));
    server.requests.push(`${init.method} ${pathname}`);
    if (server.fault === 'down') throw new TypeError('Failed to fetch');
    if (pathname === '/health') return Response.json({ ok: true });
    if ((init.headers as Record<string, string>).Authorization !== `Bearer ${TOKEN}`) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }
    if (server.fault) return new Response(null, { status: server.fault });
    if (pathname === '/backup/polar' && init.method === 'POST') {
      server.saved.push(String(init.body));
      return Response.json({ file: 'f.json', savedAt: new Date().toISOString() }, { status: 201 });
    }
    if (pathname === '/backup/polar/latest') {
      const last = server.saved.at(-1);
      if (last === undefined) return new Response(null, { status: 404 });
      return new Response(init.method === 'HEAD' ? null : last, { headers: { 'X-Backup-Saved-At': '2026-12-01T10:00:00.000Z' } });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', fetchStub);
  return server;
}
