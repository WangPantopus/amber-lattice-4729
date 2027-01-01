import { API_BASE_URL } from '@pantopus/utils';

// Whether a public listing or task is over (sold, taken down, done), for the 410 the proxy answers. Only the server knows,
// so it is asked at each visit; when it can't say in time, the page opens as usual and says what it can.
const PAGE = /^\/(listing|gigs)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

export async function isGone(pathname: string): Promise<boolean> {
  const match = PAGE.exec(pathname);
  if (!match) return false;
  const kind = match[1].toLowerCase() === 'listing' ? 'listings' : 'gigs';
  const edgeSecret = process.env.EDGE_PROXY_SECRET;
  try {
    const res = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/api/public/${kind}/${match[2]}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
      headers: { Accept: 'application/json', ...(edgeSecret ? { 'x-pantopus-edge': edgeSecret } : {}) },
    });
    return res.status === 410;
  } catch {
    return false;
  }
}
