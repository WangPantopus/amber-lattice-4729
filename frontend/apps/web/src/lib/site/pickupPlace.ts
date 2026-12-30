// What somebody typed as their place on /pickup, as the page's address may carry it: the server knows the towns and the ZIP codes, and answers with the
// name of one ("Camas, WA", "98607") or with none (backend businessDiscovery/townOrZip.js). It goes there in the request's body, never in an address, and
// nobody else is asked.

import { API_BASE_URL } from '@pantopus/utils';

const WAIT_MS = 5000;

/** `near` when it is a town or a ZIP, 'unknown' when it is none, 'later' when the server couldn't say. */
export async function pickupPlace(typed: string): Promise<{ near: string } | 'unknown' | 'later'> {
  const edgeSecret = process.env.EDGE_PROXY_SECRET;
  try {
    const res = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/businesses/items/pickup-place`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-pantopus-ssr': '1', ...(edgeSecret ? { 'x-pantopus-edge': edgeSecret } : {}) },
      body: JSON.stringify({ near: typed.slice(0, 160) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(WAIT_MS),
    });
    if (res.status === 404) return 'unknown';
    const near = res.ok ? ((await res.json()) as { near?: unknown }).near : null;
    return typeof near === 'string' ? { near } : 'later';
  } catch {
    return 'later';
  }
}
