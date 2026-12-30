import { API_BASE_URL } from '@pantopus/utils';

// Whether a business's page may be shown right now, asked at each view (the founder, December 29, 2026): one that its owner took down is gone at
// once, and in an outage no old page stands in for it.
//
// src/proxy.ts asks before a page that is opened, since only it can answer 503, and hands the answer on in a header. The page itself, and the
// share picture, are read anew each time (fetchPublicBusiness in ./business).

export type ShopState = 'public' | 'gone' | 'unknown';

export const SHOP_STATE_HEADER = 'x-pantopus-shop';
const PAGE = /^\/(?:app\/)?b\/([^/]+)(?:\/[^/]+)?\/?$/;
const USERNAME = /^[a-z0-9_.-]{1,64}$/i;
/** An ordinary answer takes a few milliseconds and the way there. After this the page says that it can't be shown right now. */
export const SHOP_WAIT_MS = 2_000;

/** The business whose page this address is, or null. */
export function shopOf(pathname: string): string | null {
  const name = PAGE.exec(pathname)?.[1];
  return name && USERNAME.test(name) ? name : null;
}

export async function shopState(username: string): Promise<ShopState> {
  const edgeSecret = process.env.EDGE_PROXY_SECRET;
  try {
    // Its catalog, asked for one item that isn't there: the API's smallest answer that only a public business gets. A new id each time, so
    // that nothing on the way answers from a copy.
    const res = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/b/${encodeURIComponent(username)}/catalog/items?ids=${crypto.randomUUID()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(SHOP_WAIT_MS),
      headers: { Accept: 'application/json', 'x-pantopus-ssr': '1', ...(edgeSecret ? { 'x-pantopus-edge': edgeSecret } : {}) },
    });
    void res.body?.cancel();
    if (res.ok) return 'public';
    return [403, 404, 410].includes(res.status) ? 'gone' : 'unknown';
  } catch {
    return 'unknown';
  }
}
