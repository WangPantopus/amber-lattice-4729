import { fetchAuthHeaders } from '@pantopus/api';
import { API_BASE_URL } from '@pantopus/utils';

/**
 * How a tab's live connection (contexts/SocketContext.tsx) reaches the server.
 *  - direct: straight to the API's own address, as the phone apps do, with a one-time pass in place of the sign-in
 *    this page can't read (backend/services/livePass.js). An open connection, so nothing is asked again and again.
 *  - site: through this site's address, which passes requests on but refuses an open connection. The sign-in cookie
 *    goes along by itself. The way in when the direct one is closed: a network that blocks it, no pass, a preview.
 */
export type LiveRoute = 'direct' | 'site';

/** After the direct way failed, how long new connections go through the site at once instead of trying it first. */
const DIRECT_FAILED_MS = 10 * 60_000;
const DIRECT_FAILED_KEY = 'pantopus:live-direct-failed';

/** The API's own address, or null when the page can't go there by itself. */
export function directAddress(): string | null {
  try {
    const { origin } = new URL(API_BASE_URL, window.location.origin);
    return origin === window.location.origin ? null : origin;
  } catch {
    return null;
  }
}

export function firstRoute(): LiveRoute {
  if (!directAddress()) return 'site';
  let failedAt = 0;
  try { failedAt = Number(window.sessionStorage.getItem(DIRECT_FAILED_KEY)); } catch { /* try it */ }
  return Date.now() - failedAt < DIRECT_FAILED_MS ? 'site' : 'direct';
}

/** Kept for this tab, over reloads. Cleared when the browser is on a network again: it may be another one. */
export function noteDirectFailed(failed: boolean): void {
  try {
    if (failed) window.sessionStorage.setItem(DIRECT_FAILED_KEY, String(Date.now()));
    else window.sessionStorage.removeItem(DIRECT_FAILED_KEY);
  } catch { /* the direct way is tried each time */ }
}

/**
 * A pass for one connection, good for 30 seconds. It goes into the connection's sign-in data, never into an address or
 * a log. `signin`: the server doesn't accept this browser's sign-in as it is. `none`: no pass to be had right now.
 * A plain request: what a refused sign-in means for the page is the connection's to handle, as it always was.
 */
export async function requestLivePass(): Promise<{ pass: string } | 'signin' | 'none'> {
  try {
    const response = await fetch('/api/auth/live-pass', {
      method: 'POST',
      headers: fetchAuthHeaders('POST'),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 401) return 'signin';
    const pass: unknown = response.ok ? (await response.json())?.pass : null;
    return typeof pass === 'string' && pass ? { pass } : 'none';
  } catch {
    return 'none';
  }
}
