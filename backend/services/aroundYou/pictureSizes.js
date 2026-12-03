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
 *
 * Dead pictures (coordinator, 2026-12-03, from a KXAN photo that answered 404 on every view): each new story source's
 * picture is asked for once (its first byte only, robots.txt first, pacedFetch, never a TERMS_FORBID site). Only a 404
 * or 410 drops it (never a 403, a 5xx or a timeout), so the story falls to its next source's picture or its usual hero.
 * Once a day (the run in RECHECK_HOUR_UTC) a dropped picture is asked for again from its item's own feed row, and comes
 * back when it answers.
 *
 * The first run of each process (a deploy) looks at the sources of the stories still on a front page (the last 72 hours),
 * so the stories already up get their lighter copies at once; later runs look at the last two hours.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { pacedFetch } = require('./guardedFetch');
const { termsForbid } = require('./stateOutlets');
const { securePicture, forbiddenPicture, rowPictures } = require('./storyDto');

const HOUR_MS = 3_600_000;
// Later runs look at the sources added since the last one (with an hour to spare); a process's first run at the stories
// still on a front page.
const RECENT_MS = 2 * HOUR_MS;
const FIRST_RUN_MS = 72 * HOUR_MS;
const RECENT_LIMIT = 300;
const FIRST_RUN_LIMIT = 1500;
// The hourly run that asks for the dropped pictures again (once a day).
const RECHECK_HOUR_UTC = 11;
// A dropped picture is asked for again while its story can still be on a page (Earlier lists go back 30 days).
const RECHECK_MS = 30 * 24 * HOUR_MS;
// Gone for good, by the outlet's own answer; anything else (403, 5xx, a timeout) keeps the picture.
const GONE = new Set([404, 410]);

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

// The story sources looked at by this process (at most once each; guardrail 2), and the pictures asked for.
const looked = new Set();
const asked = new Set();
let firstRunDone = false;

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
 * How a picture's own host answers for it (its first byte only; dead pictures above): its HTTP status, or null when it
 * wasn't asked (robots.txt says no, a forbidden site) or the read failed (a timeout, a refusal). Never throws.
 */
async function pictureStatus(link, { robotsLets }) {
  try {
    if (!securePicture(link) || termsForbid(link) || !(await robotsLets(link, { paced: true }))) return null;
    const answer = await pacedFetch(link, { accept: 'image/*', maxBytes: 1, truncate: true, timeoutMs: READ_TIMEOUT_MS });
    return answer.status;
  } catch {
    return null;
  }
}

// A news source (not an official feed's record, whose picture follows its row).
const newsSource = (row) => !ROW_KINDS.has(String(row.source_id || '').split(':')[0]);

/** Runs `work(row)` for each row, one outlet's rows after each other (pacedFetch), outlets side by side. */
async function byOutlet(rows, linkOf, work) {
  const groups = new Map();
  for (const row of rows) {
    let host = '';
    try { host = new URL(linkOf(row)).host; } catch { /* the work skips it */ }
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push(row);
  }
  await Promise.all([...groups.values()].map(async (list) => {
    for (const row of list) await work(row);
  }));
}

async function saveThumbnail(id, from, to) {
  let query = supabaseAdmin.from('around_you_story_sources').update({ thumbnail_url: to }).eq('id', id);
  query = from === null ? query.is('thumbnail_url', null) : query.eq('thumbnail_url', from);
  const { error } = await query;
  if (error) {
    logger.warn('Around you: a story picture could not be saved', { error: error.message });
    return false;
  }
  return true;
}

/**
 * The hourly picture step: for the story sources added since `sinceMs` ago (a process's first run: the last 72 hours),
 * the outlet's own lighter copy of a big or unknown-size feed picture (guardrails above), then the dead-picture check of
 * each new picture; in the daily run, dropped pictures are asked for again. At most `limit` page reads a run. Answers
 * { looked, lighter, asked, dropped, restored }.
 */
async function lightenPictures({ sinceMs = null, limit = null, recheck = null, now = Date.now() } = {}) {
  // The brief generator's robots.txt reader (six hours per site, one read in flight per site).
  const { robotsLets } = require('./briefGenerator');
  const first = !firstRunDone;
  firstRunDone = true;
  const since = new Date(now - (sinceMs ?? (first ? FIRST_RUN_MS : RECENT_MS))).toISOString();
  const { data, error } = await supabaseAdmin.from('around_you_story_sources')
    .select('id, source_id, original_url, thumbnail_url, added_at')
    .gte('added_at', since)
    .like('thumbnail_url', 'https://%')
    .order('added_at', { ascending: false })
    .limit(5000);
  if (error) throw error;
  const news = (data || []).filter(newsSource);
  const cap = limit ?? (first ? FIRST_RUN_LIMIT : RECENT_LIMIT);
  const due = news.filter((row) => !looked.has(row.id) && bigOrUnknown(row.thumbnail_url)).slice(0, cap);
  let lighter = 0;
  const pictureOf = new Map(news.map((row) => [row.id, row.thumbnail_url]));
  await byOutlet(due, (row) => row.original_url, async (row) => {
    looked.add(row.id);
    const copy = await lighterCopy(row.thumbnail_url, row.original_url, { robotsLets });
    if (copy && await saveThumbnail(row.id, row.thumbnail_url, copy)) {
      pictureOf.set(row.id, copy);
      lighter += 1;
    }
  });
  // Dead pictures: each new picture is asked for once (as kept now, its lighter copy included).
  const unasked = news.filter((row) => !asked.has(`${row.id}|${pictureOf.get(row.id)}`)).slice(0, cap * 2);
  let dropped = 0;
  await byOutlet(unasked, (row) => pictureOf.get(row.id), async (row) => {
    const link = pictureOf.get(row.id);
    asked.add(`${row.id}|${link}`);
    if (GONE.has(await pictureStatus(link, { robotsLets })) && await saveThumbnail(row.id, link, null)) dropped += 1;
  });
  const restored = (recheck ?? new Date(now).getUTCHours() === RECHECK_HOUR_UTC)
    ? await recheckDropped({ now, robotsLets }) : 0;
  if (looked.size > 50_000) looked.clear();
  if (asked.size > 100_000) asked.clear();
  return { looked: due.length, lighter, asked: unasked.length, dropped, restored };
}

/**
 * The daily second ask: a news source with no picture whose item's own feed row has one (a picture dropped as dead; a
 * source whose row never had one is not asked) gets it back when it answers again. Answers how many came back.
 */
async function recheckDropped({ now = Date.now(), robotsLets }) {
  const { data, error } = await supabaseAdmin.from('around_you_story_sources')
    .select('id, source_id, queue_row_id')
    .gte('added_at', new Date(now - RECHECK_MS).toISOString())
    .is('thumbnail_url', null)
    .not('queue_row_id', 'is', null)
    .limit(5000);
  if (error) throw error;
  const rows = (data || []).filter(newsSource);
  const pictureOf = new Map();
  for (let index = 0; index < rows.length; index += 100) {
    const batch = rows.slice(index, index + 100);
    const answer = await supabaseAdmin.from('seeder_content_queue').select('id, media_urls, media_types')
      .in('id', batch.map((row) => row.queue_row_id));
    if (answer.error) throw answer.error;
    for (const queued of answer.data || []) {
      const [picture] = rowPictures(queued);
      if (picture) pictureOf.set(queued.id, picture);
    }
  }
  const dropped = rows.filter((row) => pictureOf.has(row.queue_row_id));
  let restored = 0;
  await byOutlet(dropped, (row) => pictureOf.get(row.queue_row_id), async (row) => {
    const link = pictureOf.get(row.queue_row_id);
    const status = await pictureStatus(link, { robotsLets });
    if (status >= 200 && status < 300 && await saveThumbnail(row.id, null, link)) restored += 1;
  });
  return restored;
}

module.exports = { lightenPictures, recheckDropped, lighterCopy, pictureStatus, headPictures, photoKey, sizeOf, bigOrUnknown };
