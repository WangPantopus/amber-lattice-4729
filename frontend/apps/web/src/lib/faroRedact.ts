// What Grafana Faro may send about a page (src/lib/faro.ts). A page's address can be its own key (a guest pass, a
// share, an invitation, a letter or card link, a booking's manage link) or name someone (/<username>, a chat or a
// home by id), and a query string or #part can hold sign-in tokens, invite codes or search words. So an address keeps
// only its origin and the fixed words of the route (/app/homes/:id/members); every other segment becomes ":id", and
// the query and #part are dropped. The same rule runs over every string Faro sends (error messages, stack frames,
// measurement details), which also loses email addresses, UUIDs and long token-like strings.

// The fixed folder names under src/app, put in at build time (next.config.js).
const ROUTE_WORDS = new Set((process.env.NEXT_PUBLIC_ROUTE_WORDS || '').split(' ').filter(Boolean));

/** "/app/homes/3f0c…/members" → "/app/homes/:id/members"; "/janedoe" → "/:id"; "/" stays "/". */
export function redactPath(pathname: string): string {
  const path = pathname
    .split('/')
    .map((segment, index) => (index === 0 || segment === '' || ROUTE_WORDS.has(segment) ? segment : ':id'))
    .join('/');
  return path || '/';
}

function ownOrigin(): string {
  return typeof window === 'undefined' ? '' : window.location.origin;
}

/**
 * An address Faro may send. This site's own pages keep their redacted path; its build files (/_next/static/…, named
 * by the build, needed to read a stack trace) keep theirs. Any other site's address keeps its origin only.
 */
export function redactUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw, ownOrigin() || undefined);
  } catch {
    return '[url]';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `${url.protocol}…`;
  if (url.origin !== ownOrigin()) return url.origin;
  if (url.pathname.startsWith('/_next/static/')) return url.origin + url.pathname;
  return url.origin + redactPath(url.pathname);
}

// One pass over a string: an absolute address, an email address, a UUID, a long run of letters and digits (a
// token, a code, a key) that has at least one digit, or seven or more digits in a row (a phone number).
const SENSITIVE =
  /\bhttps?:\/\/[^\s"'<>()[\]{}`]+|[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}\b|\+?\(?\d(?:[\s()-]{0,2}\d){6,}/gi;

export function redactText(text: string): string {
  return text.replace(SENSITIVE, (match) => {
    if (/^https?:\/\//i.test(match)) return redactUrl(match);
    if (match.includes('@')) return '[email]';
    if (/^\+?[\d\s()-]+$/.test(match)) return ':num';
    return ':id';
  });
}

// Faro's own fields, sent as they are: when an item happened, and a web vital's own id ("v5-1764656422291-12345").
function keptAsIs(key: string, value: unknown): boolean {
  return key === 'timestamp' || (key === 'id' && typeof value === 'string' && /^v\d+-\d+-\d+$/.test(value));
}

const MAX_DEPTH = 8;

/** A copy of `value` with every string passed through redactText. */
export function redactDeep<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return redactText(value) as T;
  if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = keptAsIs(key, item) ? item : redactDeep(item, depth + 1);
  }
  return out as T;
}
