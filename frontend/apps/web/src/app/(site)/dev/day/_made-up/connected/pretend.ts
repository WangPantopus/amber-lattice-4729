// A made-up server inside the page: it answers the addresses it is given and leaves every other request alone.

export interface Asked { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> }
/** What it answers, with a status when it isn't 200; undefined: not its address. "lost": the connection broke. */
export type Answer = { status?: number; json: unknown } | 'lost' | undefined;
export type Pretend = (asked: Asked) => Answer;

const WAIT_MS = 500;

/** Answers from now on; the way back is what it returns. */
export function pretend(server: Pretend): () => void {
  const real = window.fetch;
  window.fetch = async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(request?.url ?? String(input), window.location.href);
    const raw = init?.body ?? (request && request.method !== 'GET' ? await request.clone().text() : undefined);
    const answer = server({ method: (init?.method ?? request?.method ?? 'GET').toUpperCase(), path: url.pathname, query: url.searchParams, body: typeof raw === 'string' && raw ? JSON.parse(raw) : {} });
    if (answer === undefined) return real(input, init);
    await new Promise((resolve) => { setTimeout(resolve, WAIT_MS); });
    if (answer === 'lost') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(answer.json), { status: answer.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  };
  return () => { window.fetch = real; };
}
