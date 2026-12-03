/**
 * Lighter copies of outlets' pictures (CONTRACT §7b follow-up; coordinator, 2026-12-03). A story's picture is shown
 * from the outlet's own address, never copied, resized or re-hosted (founder, 2026-11-15). Some outlets' feeds give only
 * the full original (OPB's 5,618 px, Willamette Week's 6,000 px, a city's 1.2 MB PNG), and a phone then waits 11–16 s
 * for the public page's photo. The outlet's own article page usually declares a smaller copy of the same photo for
 * link previews (og:image: OPB's is 1,200 × 675). When it does, that copy becomes the source's picture.
 *
 * Guardrails (coordinator, 2026-12-03; also in docs/product/around-you-magazine/README.md, rights):
 * 1. Only the page's <head> metadata is read: og:image (and its width), twitter:image, and an image preload's srcset
 *    when it sits in the head. Reading stops at </head> or 128 KB, whichever comes first. No page text is ever stored
 *    or used.
 * 2. robots.txt first, through pacedFetch (one request per host per second), at most once per story source per
 *    process, never on a site whose terms forbid our use (TERMS_FORBID). A 401/403, a non-200, or a redirect to a
 *    sign-in or subscription page is skipped; no cookie is ever sent and nothing signs in.
 * 3. Only for a feed picture that is big (its address says 1,600 px or more on a side) or of unknown size.
 * 4. The page's copy is kept only when it is the same photo (the same file id or stem, or the same image resizer
 *    source id) and its address says it is smaller; otherwise the feed's picture stays.
 * 5. It is stored as the source's thumbnail_url, so the hero, the tiles, the public page and its JSON-LD use it; the
 *    credit stays "Photo: <Outlet>" and the link stays the outlet's article.
 *
 * Listings, road projects and forecasts (official feeds' rows) are left alone: their pictures follow their rows.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { pacedFetch } = require('./guardedFetch');
const { termsForbid } = require('./stateOutlets');
const { securePicture, forbiddenPicture } = require('./storyDto');

const BIG_PX = 1600;
const TARGET_PX = 1200;
const SMALLEST_PX = 600;
const HEAD_BYTES = 128 * 1024;
const READ_TIMEOUT_MS = 10_000;
// The sources whose rows are official feeds' records (their pictures follow their rows: clusterer.refreshOfficial).
const ROW_KINDS = new Set(['ical', 'legistar', 'roadwork', 'forecast', 'rivers', 'wildfire', 'fema', 'recalls',
  'usgs_earthquakes', 'civicplus']);
// A redirect to a sign-in or subscription page is a paywall, not the article.
const PAYWALL = /\/(log-?in|sign-?in|subscribe|subscription|account|paywall|register)(\/|$|\?)/i;

// The story sources looked at by this process (at most once each; guardrail 2).
const looked = new Set();

/** What a picture's address says of its size: { width, height } (either may be null). */
function sizeOf(link) {
  let width = null;
  let height = null;
  const named = /[-_](\d{2,5})x(\d{2,5})\.(?:jpe?g|png|webp|gif|avif)(?:$|[?#])/i.exec(link);
  if (named) { width = Number(named[1]); height = Number(named[2]); }
  const w = /[?&](?:w|width)=(\d{2,5})(?=&|#|$)/i.exec(link);
  const h = /[?&](?:h|height)=(\d{2,5})(?=&|#|$)/i.exec(link);
  if (w) width = Number(w[1]);
  if (h) height = Number(h[1]);
  const fit = /[?&](?:fit|resize)=(\d{2,5})(?:%2C|,)(\d{2,5})/i.exec(link);
  if (fit) { width = Number(fit[1]); height = Number(fit[2]); }
  return { width, height };
}

/** Whether a feed picture is worth a lighter copy: big by its address, or of unknown width (guardrail 3). */
function bigOrUnknown(link) {
  const { width, height } = sizeOf(link);
  if (width === null) return height === null || height >= 1000;
  return Math.max(width, height || 0) >= BIG_PX;
}

/**
 * The photo an address shows, as a key two copies of it share: an image resizer's source id (Arc's
 * "/resizer/v2/<ID>.jpg", a thumbor path's last segment), a CivicPlus document id, else the file's stem without its
 * size ("…/Public_Service_Center-1024x725.jpg" → "public_service_center"). Null when too short to tell photos apart.
 */
function photoKey(link) {
  let url;
  try { url = new URL(link); } catch { return null; }
  let path;
  try { path = decodeURIComponent(url.pathname); } catch { path = url.pathname; }
  const arc = /\/resizer\/v2\/([A-Za-z0-9]{12,})\.[A-Za-z0-9]{2,5}$/.exec(path);
  if (arc) return arc[1].toLowerCase();
  const doc = /imagerepository\/document/i.test(path)
    ? (url.searchParams.get('documentID') || url.searchParams.get('documentId') || url.searchParams.get('documentid'))
    : null;
  if (doc) return `doc:${doc}`;
  const last = path.split('/').filter(Boolean).pop() || '';
  const stem = last.replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/[-_]\d{2,5}x\d{2,5}$/, '').replace(/-(scaled|rotated)$/i, '')
    .toLowerCase();
  return stem.length >= 6 ? stem : null;
}

const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', '#38': '&', '#x26': '&', '#039': "'" };
function unescapeAttr(value) {
  return String(value || '').replace(/&(amp|quot|apos|lt|gt|#38|#x26|#039);/gi, (_, name) => ENTITIES[name.toLowerCase()]);
}

function attr(tag, name) {
  const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return match ? unescapeAttr(match[2] ?? match[3] ?? match[4] ?? '') : null;
}

/**
 * The copies of pictures a page's head declares (guardrail 1): [{ url, width }] from og:image (with og:image:width when
 * it follows), og:image:secure_url, twitter:image and an image preload's imagesrcset. Addresses are made absolute
 * against `base`; width is null when nothing says it.
 */
function headPictures(head, base) {
  const found = [];
  const absolute = (value) => {
    try { return new URL(value, base).href; } catch { return null; }
  };
  let lastOg = null;
  for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
    const key = String(attr(tag, 'property') || attr(tag, 'name') || '').toLowerCase();
    const content = attr(tag, 'content');
    if (!content) continue;
    if (['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'].includes(key)) {
      const url = absolute(content);
      if (!url) continue;
      const entry = { url, width: null };
      found.push(entry);
      if (key.startsWith('og:image')) lastOg = entry;
    } else if (key === 'og:image:width' && lastOg && /^\d{2,5}$/.test(content.trim())) {
      lastOg.width = Number(content.trim());
    }
  }
  for (const tag of head.match(/<link\b[^>]*>/gi) || []) {
    if (!/\brel\s*=\s*["']?preload/i.test(tag) || !/\bas\s*=\s*["']?image/i.test(tag)) continue;
    for (const part of String(attr(tag, 'imagesrcset') || '').split(/,\s+(?=\S)/)) {
      const [address, descriptor] = part.trim().split(/\s+/);
      const url = address && absolute(address);
      const width = /^(\d{2,5})w$/.exec(descriptor || '')?.[1];
      if (url) found.push({ url, width: width ? Number(width) : null });
    }
  }
  return found;
}

/**
 * A lighter copy of `picture` (a source's feed picture) that the outlet's own page `page` declares, or null
 * (guardrails 1, 2 and 4). Never throws.
 */
async function lighterCopy(picture, page, { robotsLets }) {
  try {
    if (!page || termsForbid(page) || forbiddenPicture(page) || !(await robotsLets(page, { paced: true }))) return null;
    const key = photoKey(picture);
    if (!key) return null;
    const answer = await pacedFetch(page, { accept: 'text/html', maxBytes: HEAD_BYTES, truncate: true, timeoutMs: READ_TIMEOUT_MS });
    if (answer.status !== 200 || PAYWALL.test(new URL(answer.url).pathname)) return null;
    const text = answer.body.toString('utf8');
    const end = text.search(/<\/head\s*>/i);
    const head = end >= 0 ? text.slice(0, end) : text;
    const original = sizeOf(picture);
    const originalPx = original.width ?? null;
    const choices = headPictures(head, answer.url)
      .map((entry) => ({ ...entry, url: securePicture(entry.url) }))
      .filter((entry) => entry.url && entry.url !== picture && photoKey(entry.url) === key)
      .map((entry) => ({ url: entry.url, width: entry.width ?? sizeOf(entry.url).width }))
      // Smaller than the feed's copy by what both addresses say (an original of unknown width: any copy up to BIG_PX).
      .filter((entry) => entry.width && entry.width >= SMALLEST_PX && entry.width < BIG_PX
        && (originalPx === null || entry.width < originalPx));
    if (!choices.length) return null;
    choices.sort((a, b) => Math.abs(a.width - TARGET_PX) - Math.abs(b.width - TARGET_PX));
    return choices[0].url;
  } catch {
    return null;
  }
}

/**
 * Gives story sources added since `sinceMs` ago whose feed picture is big or of unknown size the outlet's own lighter
 * copy, when its page declares one (the hourly job; a one-off backfill passes a longer window). At most `limit` pages a
 * run. Answers { looked, lighter }.
 */
async function lightenPictures({ sinceMs = 2 * 3_600_000, limit = 300, now = Date.now() } = {}) {
  // The brief generator's robots.txt reader (six hours per site, one read in flight per site).
  const { robotsLets } = require('./briefGenerator');
  const { data, error } = await supabaseAdmin.from('around_you_story_sources')
    .select('id, source_id, original_url, thumbnail_url, added_at')
    .gte('added_at', new Date(now - sinceMs).toISOString())
    .like('thumbnail_url', 'https://%')
    .order('added_at', { ascending: false })
    .limit(2000);
  if (error) throw error;
  const due = (data || []).filter((row) => !looked.has(row.id)
    && !ROW_KINDS.has(String(row.source_id || '').split(':')[0])
    && bigOrUnknown(row.thumbnail_url))
    .slice(0, limit);
  let lighter = 0;
  // One outlet's pages queue behind each other (pacedFetch); different outlets are read side by side.
  const byHost = new Map();
  for (const row of due) {
    let host = '';
    try { host = new URL(row.original_url).host; } catch { /* no page to read */ }
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(row);
  }
  await Promise.all([...byHost.values()].map(async (rows) => {
    for (const row of rows) {
      looked.add(row.id);
      const copy = await lighterCopy(row.thumbnail_url, row.original_url, { robotsLets });
      if (!copy) continue;
      const { error: saveError } = await supabaseAdmin.from('around_you_story_sources').update({ thumbnail_url: copy })
        .eq('id', row.id).eq('thumbnail_url', row.thumbnail_url);
      if (saveError) logger.warn('Around you: a lighter picture could not be kept', { error: saveError.message });
      else lighter += 1;
    }
  }));
  if (looked.size > 50_000) looked.clear();
  return { looked: due.length, lighter };
}

module.exports = { lightenPictures, lighterCopy, headPictures, photoKey, sizeOf, bigOrUnknown };
