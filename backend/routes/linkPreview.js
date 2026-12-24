/**
 * Link Preview endpoint — fetches a URL and extracts Open Graph metadata.
 *
 * GET /api/link-preview?url=https://example.com/article
 *
 * Returns: { title, description, siteName, url }
 *
 * Previews are text only in every feed. A page's og:image is chosen by whoever
 * controls the link: loading it in viewers' apps would show that host every
 * viewer's IP address, and proxying it would have this server fetch and serve
 * unreviewed images into every feed. So no image is offered there.
 *
 * In a chat (`&chat=1`) the answer also carries `imageUrl`, a Pantopus address
 * (services/linkPictures.js): the server fetched the picture itself, re-encoded
 * it small, and serves that. Neither app nor browser ever contacts the site.
 *
 * Requires authentication (verifyToken) to prevent abuse.
 * Results are cached in-memory for 1 hour.
 */

const express = require('express');
const router = express.Router();
const { Parser } = require('htmlparser2');
const rateLimit = require('express-rate-limit');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const safeFetch = require('../utils/safeFetch');
const linkPictures = require('../services/linkPictures');

// ── In-memory cache (1h TTL, max 500 entries) ────────────────
const CACHE_TTL = 60 * 60 * 1000; // 1 hour
const CACHE_MAX = 500;
const cache = new Map();

// A failed URL is remembered briefly, so a slow or broken link in a busy feed
// costs one fetch a minute instead of one per viewer.
const FAILURE_TTL = 60 * 1000;

/** @returns {{data:object}|{failure:{status:number, error:string}}|null} */
function getCached(url) {
  const entry = cache.get(url);
  if (!entry) return null;
  if (Date.now() - entry.ts > entry.ttl) {
    cache.delete(url);
    return null;
  }
  return entry;
}

function setCache(url, entry, ttl = CACHE_TTL) {
  if (cache.size >= CACHE_MAX) {
    // Evict oldest entry
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(url, { ...entry, ts: Date.now(), ttl });
}

const { FETCH_DEADLINE_MS, acquireSlot, releaseSlot, fetchFollowing } = safeFetch;
const previewLimiter = rateLimit({
  windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: req => req.user.id,
  message: { error: 'Too many preview requests. Please try again shortly.' },
});

// The fetch itself, its address checks and its slots live in utils/safeFetch.js.
const BUSY_MESSAGE = 'Preview service is busy. Please try again shortly.';
// Concurrent requests for one URL share a single fetch, as the cache does.
const inflight = new Map();

function previewError(message, status = 502) {
  return Object.assign(new Error(message), { status });
}

// safeFetch's refusals in this route's own words (the answers and log codes it has always given).
function asPreviewError(err, encodingMessage = 'Unsupported preview encoding') {
  if (!(err instanceof safeFetch.SafeFetchError)) return err;
  if (err.code === 'busy') return previewError(BUSY_MESSAGE, err.status);
  if (err.code === 'bad_encoding') return previewError(encodingMessage, err.status);
  return previewError(err.message, err.status);
}

function parsePublicUrl(value) {
  try { return safeFetch.parsePublicUrl(value); } catch (err) { throw asPreviewError(err); }
}

// The <meta> tags a preview reads, best first; <title> is the title's fallback.
const PREVIEW_TAGS = {
  title: ['og:title', 'twitter:title'],
  description: ['og:description', 'twitter:description', 'description'],
  siteName: ['og:site_name'],
  picture: ['og:image', 'og:image:secure_url', 'og:image:url', 'twitter:image', 'twitter:image:src'],
};
const PREVIEW_TAG_NAMES = new Set(Object.values(PREVIEW_TAGS).flat());

// Reads preview tags as the page streams and keeps nothing else. Script and
// style text passes through unstored, so a head that is mostly script
// (YouTube's carries ~760 KB of it before its <title>) still previews.
function previewReader() {
  const tags = new Map();
  const pick = names => names.map(name => tags.get(name)).find(Boolean) || null;
  let pageTitle = null;
  let titleText = null; // while inside the page's <title>
  let svgDepth = 0; // an <svg> <title> names an icon, not the page
  // Preview tags belong in <head>, but some pages (YouTube channels) put them
  // in <body>. A head that ends without a title doesn't end the reading.
  let headEnded = false;
  let headHadTitle = false;
  const endHead = () => {
    if (headEnded) return;
    headEnded = true;
    headHadTitle = Boolean(pick(PREVIEW_TAGS.title) || pageTitle);
  };
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === 'svg') svgDepth += 1;
      else if (name === 'body') endHead();
      else if (name === 'title' && pageTitle === null && titleText === null && !svgDepth) titleText = '';
      else if (name === 'meta') {
        const content = (attrs.content || attrs.value || '').trim();
        for (const key of [attrs.property, attrs.name]) {
          const tag = key?.trim().toLowerCase();
          if (content && PREVIEW_TAG_NAMES.has(tag) && !tags.has(tag)) tags.set(tag, content);
        }
      }
    },
    ontext(text) {
      if (titleText !== null && titleText.length < 1000) titleText += text;
    },
    onclosetag(name) {
      if (name === 'svg' && svgDepth) svgDepth -= 1;
      else if (name === 'head') endHead();
      else if (name === 'title' && titleText !== null) {
        pageTitle = titleText.trim();
        titleText = null;
      }
    },
  }, { decodeEntities: true });
  const fields = () => ({
    title: (pick(PREVIEW_TAGS.title) || pageTitle || titleText?.trim() || null)?.slice(0, 300) ?? null,
    description: pick(PREVIEW_TAGS.description)?.slice(0, 500) ?? null,
    siteName: pick(PREVIEW_TAGS.siteName)?.slice(0, 200) ?? null,
  });
  /** The page's picture as it names it, for a chat only; never part of `fields`, which every feed reads. */
  const picture = () => pick(PREVIEW_TAGS.picture);
  return {
    write: text => parser.write(text),
    fields,
    picture,
    // Done when the head has ended with a title, or every field has its
    // first-choice tag (YouTube lists og:site_name before og:title).
    done: () => headHadTitle || Object.values(PREVIEW_TAGS).every(([best]) => tags.has(best)),
  };
}

async function loadPreview(url, target, userId) {
  const controller = new AbortController();
  // One deadline covers the wait for a slot, DNS, redirects, headers and the
  // entire streamed body.
  const timeout = setTimeout(() => controller.abort(), FETCH_DEADLINE_MS);
  const queuedAt = Date.now();
  try {
    await acquireSlot(userId, controller.signal).catch((err) => { throw asPreviewError(err); });
    // A timeout after a long wait for a slot says nothing about the link.
    const fullWindow = Date.now() - queuedAt < 1000;
    try {
      // Read until the preview tags are in or the byte ceiling, whichever
      // comes first, and cancel the rest. Big pages (video, news, code hosts)
      // still preview; the page itself is never buffered.
      const { reader, url: page } = await fetchFollowing(target, { signal: controller.signal, makeReader: previewReader });
      const metadata = { ...reader.fields(), url };
      setCache(url, { data: metadata, imageUrl: linkPictures.addressOf(reader.picture(), page) });
      return metadata;
    } catch (caught) {
      const err = asPreviewError(caught);
      const failure = err.name === 'AbortError'
        ? { status: 504, error: 'Timeout fetching URL' }
        : { status: err.status || 502, error: err.status ? err.message : 'Failed to fetch URL' };
      if (failure.status !== 504 || fullWindow) setCache(url, { failure }, FAILURE_TTL);
      throw Object.assign(previewError(failure.error, failure.status), { code: err.code });
    } finally {
      releaseSlot(userId);
    }
  } finally {
    clearTimeout(timeout);
  }
}

// ── Route ────────────────────────────────────────────────────
// A chat's preview adds the picture's address, kept beside the words in the cache; every other reader gets the words.
const answerFor = (req, data) => (req.query.chat === '1' ? { ...data, imageUrl: getCached(data.url)?.imageUrl || null } : data);

// GET /api/link-preview/picture/:signature/:page — the re-encoded picture itself. Only an address this server signed is
// fetched, so it can't be used to fetch anything else; it needs no sign-in, as an <img> sends none.
router.get('/picture/:signature/:page', linkPictures.limiter, linkPictures.serve);

router.get('/', verifyToken, previewLimiter, async (req, res) => {
  const { url } = req.query;

  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  let target;
  try { target = parsePublicUrl(url); } catch {
    return res.status(400).json({ error: 'Invalid or blocked URL' });
  }

  // Check cache
  const cached = getCached(url);
  if (cached?.failure) return res.status(cached.failure.status).json({ error: cached.failure.error });
  if (cached) return res.json(answerFor(req, cached.data));

  try {
    let pending = inflight.get(url);
    if (!pending) {
      pending = loadPreview(url, target, req.user.id).finally(() => inflight.delete(url));
      inflight.set(url, pending);
    }
    return res.json(answerFor(req, await pending));
  } catch (err) {
    // URLs can contain private query strings; never put them in operator logs.
    logger.warn('link-preview fetch failed', { errorCode: err.code || 'PREVIEW_FAILED', status: err.status || 502 });
    return res.status(err.status || 502).json({ error: err.status ? err.message : 'Failed to fetch URL' });
  }
});

// ── For the profile's link cards (services/profilePage/links on pieces) ──
// The same guarded fetch, words only: a card's preview on paste, and whether a page carries a person's proof line on
// "Check now". Nothing else ever fetches a linked page; viewing a card never does.

/** The preview words for a pasted link, through the cache and the guarded fetch. Throws previewError. */
async function previewFor(url, userId) {
  const target = parsePublicUrl(url);
  const cached = getCached(url);
  if (cached?.failure) throw previewError(cached.failure.error, cached.failure.status);
  if (cached) return cached.data;
  let pending = inflight.get(url);
  if (!pending) {
    pending = loadPreview(url, target, userId).finally(() => inflight.delete(url));
    inflight.set(url, pending);
  }
  return pending;
}

// The proof line counts only in the page's head, which its author controls: the <title>, or the content of a
// description, og:description, twitter:description or pantopus-proof meta tag. Reading stops at </head> or the first
// <body>; nothing in the body ever counts, so a line left in someone else's comments proves nothing.
const PROOF_META = new Set(['description', 'og:description', 'twitter:description', 'pantopus-proof']);

function headReader(token) {
  let found = false;
  let ended = false;
  let titleText = null;
  let svgDepth = 0;
  const check = (text) => { if (!found && text && text.includes(token)) found = true; };
  const parser = new Parser({
    onopentag(name, attrs) {
      if (ended) return;
      if (name === 'svg') svgDepth += 1;
      else if (name === 'body') ended = true;
      else if (name === 'title' && !svgDepth && titleText === null) titleText = '';
      else if (name === 'meta') {
        const key = String(attrs.property || attrs.name || '').trim().toLowerCase();
        if (PROOF_META.has(key)) check(String(attrs.content || ''));
      }
    },
    ontext(text) {
      if (!ended && titleText !== null && titleText.length < 1000) titleText += text;
    },
    onclosetag(name) {
      if (ended) return;
      if (name === 'svg' && svgDepth) svgDepth -= 1;
      else if (name === 'title' && titleText !== null) { check(titleText); titleText = null; }
      else if (name === 'head') ended = true;
    },
  }, { decodeEntities: true });
  return { write: (text) => { if (!ended && !found) parser.write(text); }, done: () => ended || found, found: () => found };
}

/** Whether the page's head carries `token` (title or a proof meta tag), read through the same guarded fetch. */
async function headCarries(url, token, userId) {
  const target = parsePublicUrl(url);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_DEADLINE_MS);
  try {
    await acquireSlot(userId, controller.signal).catch((err) => { throw asPreviewError(err); });
    try {
      // The same agent, lookup, headers and ceilings as a preview, reading only the page's head.
      const { reader } = await fetchFollowing(target, { signal: controller.signal, makeReader: () => headReader(token) });
      return reader.found();
    } catch (err) {
      throw asPreviewError(err, 'Unsupported encoding');
    } finally {
      releaseSlot(userId);
    }
  } finally {
    clearTimeout(timeout);
  }
}

router.linkCards = { previewFor, headCarries, parsePublicUrl, previewLimiter };

module.exports = router;
