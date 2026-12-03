/**
 * robots.txt for the website reader (RFC 9309), read through the guarded fetch and kept 24 hours per origin.
 *
 * The groups for our product token (PantopusBot) apply; with none, the groups for "*". Within them the longest
 * matching Allow or Disallow pattern wins, Allow on a tie; "*" and a final "$" work as the RFC says. A robots.txt
 * that is missing or refused (any 4xx) allows everything. One that can't be reached (5xx, a timeout, a failed
 * connection) is "unreachable", and the reader then reads nothing from that origin, as the RFC asks.
 */

const { fetchFollowing, parsePublicUrl } = require('../../utils/safeFetch');

const PRODUCT_TOKEN = 'pantopusbot';
const MAX_ROBOTS_BYTES = 512 * 1024;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// An unreachable robots.txt is tried again sooner than a good one.
const UNREACHABLE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 2000;
const cache = new Map();

/** The rules for our crawler from a robots.txt body: [{ allow: boolean, pattern: string }]. */
function parseRobots(text) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of String(text || '').split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (key === 'allow' || key === 'disallow') {
      lastWasAgent = false;
      // A rule before any user-agent line belongs to no group.
      if (!current) continue;
      // An empty Disallow allows everything; it adds no rule.
      if (!value) continue;
      current.rules.push({ allow: key === 'allow', pattern: value });
    } else {
      // Sitemap, Crawl-delay and the rest don't end a run of user-agent lines' group.
      lastWasAgent = false;
    }
  }
  const ours = groups.filter((group) => group.agents.some((agent) => agent === PRODUCT_TOKEN
    || agent.startsWith(`${PRODUCT_TOKEN}/`) || agent.startsWith(`${PRODUCT_TOKEN} `)));
  const chosen = ours.length ? ours : groups.filter((group) => group.agents.includes('*'));
  return chosen.flatMap((group) => group.rules);
}

function patternRegex(pattern) {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

// Percent-encoding is compared in one form: upper-case escapes, and unreserved characters decoded.
function normalizePath(value) {
  return value.replace(/%([0-9a-f]{2})/gi, (match, hex) => {
    const char = String.fromCharCode(parseInt(hex, 16));
    return /[A-Za-z0-9\-._~]/.test(char) ? char : `%${hex.toUpperCase()}`;
  });
}

/** Whether `rules` allow the path (with its query) `pathAndQuery`. */
function allowedBy(rules, pathAndQuery) {
  const path = normalizePath(pathAndQuery || '/');
  if (path === '/robots.txt') return true;
  let best = null;
  for (const rule of rules) {
    let matches;
    try { matches = patternRegex(normalizePath(rule.pattern)).test(path); } catch { matches = false; }
    if (!matches) continue;
    const length = rule.pattern.length;
    if (!best || length > best.length || (length === best.length && rule.allow && !best.allow)) {
      best = { length, allow: rule.allow };
    }
  }
  return best ? best.allow : true;
}

function remember(origin, entry) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(origin, { ...entry, at: Date.now() });
}

function textReader(limit) {
  let text = '';
  return { write: (chunk) => { if (text.length < limit) text += chunk.slice(0, limit - text.length); },
    done: () => text.length >= limit, text: () => text };
}

/**
 * The robots rules for an origin: { state: 'rules', rules } or { state: 'unreachable', error }. Cached 24 hours
 * (unreachable: 10 minutes). Never throws; `signal` is the reader's deadline.
 */
async function robotsFor(origin, { signal }) {
  const cached = cache.get(origin);
  if (cached && Date.now() - cached.at < (cached.state === 'rules' ? CACHE_TTL_MS : UNREACHABLE_TTL_MS)) return cached;
  let entry;
  try {
    const result = await fetchFollowing(parsePublicUrl(`${origin}/robots.txt`), {
      signal,
      makeReader: () => textReader(MAX_ROBOTS_BYTES),
      accept: 'text/plain,*/*;q=0.5',
      contentType: null,
      maxBytes: MAX_ROBOTS_BYTES,
    });
    const body = result.reader.text();
    // A site that answers every path with its home page has no robots.txt.
    const isHtml = /html/i.test(result.contentType) && /^\s*</.test(body);
    entry = { state: 'rules', rules: isHtml ? [] : parseRobots(body) };
  } catch (err) {
    if (err.code === 'bad_status' && err.httpStatus >= 400 && err.httpStatus < 500) {
      entry = { state: 'rules', rules: [] };
    } else if (err.name === 'AbortError') {
      // Our own deadline says nothing about the site; don't remember it.
      return { state: 'unreachable', error: err };
    } else {
      entry = { state: 'unreachable', error: err };
    }
  }
  remember(origin, entry);
  return entry;
}

/** Whether our crawler may read `url` (a URL object): { allowed, unreachable?, error? }. Never throws. */
async function mayRead(url, { signal }) {
  const robots = await robotsFor(url.origin, { signal });
  if (robots.state !== 'rules') return { allowed: false, unreachable: true, error: robots.error };
  return { allowed: allowedBy(robots.rules, `${url.pathname}${url.search}`) };
}

module.exports = { mayRead, parseRobots, allowedBy, PRODUCT_TOKEN };
