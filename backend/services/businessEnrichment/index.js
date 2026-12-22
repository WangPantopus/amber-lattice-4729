/**
 * The website reader (fast business onboarding, Layer C): what a business's own website says about it, read once
 * when its owner picks the business or pastes its address, never in bulk.
 *
 *   enrichFromWebsite({ url, userId, signal, ai = true, known = {} }) → {
 *     website: { url, final_url, fetched, pages, reason, fetched_at, canonical_url, ai },
 *     fields, suggested_hours, suggested_catalog_items, suggested_categories, suggested_entity_type }
 *
 * - Every request goes through utils/safeFetch.js (public addresses only, checked at connect time; 3 redirects,
 *   each checked again; 2 MB a page) under one of the person's fetch slots.
 * - robots.txt first, for every origin read (24-hour cache, user agent PantopusBot/1.0). A Disallow for us, or for
 *   "*" when nothing names us, means reason 'robots_disallowed' and nothing else is read from it.
 * - Stage 1, deterministic: the home page's JSON-LD (LocalBusiness and its subtypes, Organization), Open Graph,
 *   meta description, canonical URL, tel:/mailto: links, social profiles, icons, microdata hours. When the home page
 *   lacks hours or services, at most one same-site /menu, /services or /about page: 2 pages and 6 seconds in all.
 * - Stage 2, optional (aiDraft.js): a Claude draft from the pages' text when the JSON-LD is missing or sparse.
 *   Its lines are source 'website_ai_draft' ("Suggested from your website").
 *
 * Never throws: a failure is `website.reason` and whatever was read before it. Logs counts and reasons only,
 * never an address or the page's content.
 *
 * `known` (optional, never sent anywhere) helps pick the right location on a multi-location site and skip work
 * already done: { phone_e164, city, has_hours, has_description }.
 */

const logger = require('../../utils/logger');
const {
  parsePublicUrl, fetchFollowing, acquireSlot, releaseSlot, SafeFetchError, MAX_BODY_BYTES,
} = require('../../utils/safeFetch');
const { normalizeUsNumber } = require('../fastCheck/phoneProvider');
const { mayRead } = require('./robots');
const { pageReader } = require('./pageReader');
const { readJsonLd, plain } = require('./jsonLd');
const { fromStrings, fromTextLines } = require('./hours');
const { socialLinks, contactLinks, secondPage } = require('./links');
const { draftFromWebsite } = require('./aiDraft');

const TOTAL_DEADLINE_MS = 6000;
const PAGE_DEADLINE_MS = 5000;
// A second page is worth starting only with this much of the deadline left.
const SECOND_PAGE_MIN_MS = 1200;
const MAX_ITEMS = 6;
const WEBSITE = { source: 'website', source_label: 'Your website' };
const AI_DRAFT = { source: 'website_ai_draft', source_label: 'Suggested from your website' };

class RobotsRefusal extends Error {
  constructor(unreachable, cause) {
    super(unreachable ? 'robots.txt could not be read' : 'robots.txt disallows this page');
    this.unreachable = unreachable;
    this.cause = cause;
  }
}

/** The reason the contract names for a failed read. */
function reasonFor(err) {
  if (err instanceof RobotsRefusal) return err.unreachable ? reasonFor(err.cause) : 'robots_disallowed';
  if (!err) return 'fetch_failed';
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return 'timeout';
  if (err instanceof SafeFetchError) {
    if (err.code === 'invalid_url') return 'no_website';
    if (err.code === 'blocked_address') return 'blocked_address';
    if (err.code === 'not_html') return 'not_html';
    // A wait for a fetch slot that ran out of time.
    if (err.code === 'busy' && err.status === 503) return 'timeout';
  }
  return 'fetch_failed';
}

/** The address as typed ("joescafe.com", "https://joescafe.com/#top") made into a URL, or null. */
function websiteUrl(value) {
  let text = String(value || '').trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text.replace(/^\/+/, '')}`;
  try {
    const url = parsePublicUrl(text);
    url.hash = '';
    // A bare name ("localhost", "intranet") is no business's website.
    if (!url.hostname.includes('.') && !url.hostname.includes(':')) return { error: 'no_website' };
    return { url };
  } catch (err) {
    return { error: reasonFor(err) };
  }
}

function anySignal(signals) {
  const live = signals.filter(Boolean);
  return live.length === 1 ? live[0] : AbortSignal.any(live);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** Pages read with a reader that knows each hop's own URL (relative links resolve against the page they're on). */
async function fetchPage(url, { signal, headers = {}, deadlineMs = PAGE_DEADLINE_MS }) {
  let hopUrl = url;
  const result = await fetchFollowing(url, {
    signal: anySignal([signal, AbortSignal.timeout(deadlineMs)]),
    makeReader: () => pageReader(hopUrl),
    beforeHop: async (target) => {
      hopUrl = target;
      const verdict = await mayRead(target, { signal });
      if (!verdict.allowed) throw new RobotsRefusal(Boolean(verdict.unreachable), verdict.error);
    },
    headers: { 'Accept-Language': 'en-US,en;q=0.8', ...headers },
  });
  return { ...result, page: result.reader.result() };
}

const NONPROFIT_WORDS = /\b501\s*\(?\s*c\s*\)?\s*\(?\s*3\s*\)?|\b(?:is a|are a|registered)\s+non-?profit\b|\bnon-?profit organi[sz]ation\b/i;

/** A name from a page title: "Vintage Books | Vancouver, WA" → "Vintage Books"; "Home - Salon 904" → "Salon 904". */
function titleName(title) {
  const text = plain(title, 200);
  if (!text || text.length > 120) return null;
  const parts = text.split(/\s+[|–—·:-]\s+|\s*[|–—·]\s*/).map((part) => part.trim()).filter(Boolean);
  const name = parts.find((part) => !/^(home|homepage|home page|welcome|official site|official website)$/i.test(part));
  return name && name.length >= 2 ? name.slice(0, 100) : null;
}

/** The week the pages state without a model: JSON-LD, then microdata, then strict text lines. */
function pageHours(ld, pages) {
  if (ld.hours.length) return ld.hours;
  const micro = fromStrings(pages.flatMap((page) => page.microHours));
  if (micro.length) return micro;
  for (const page of pages) {
    const rows = fromTextLines(page.text);
    if (rows.length) return rows;
  }
  return [];
}

function bestIcon(icons) {
  if (!icons.length) return null;
  const sorted = [...icons].sort((a, b) => (b.apple - a.apple) || (b.size - a.size));
  return sorted[0].url;
}

function isHttpUrl(value) {
  try { return /^https?:$/.test(new URL(value).protocol); } catch { return false; }
}

/**
 * Everything the reader found, as the contract's answer. `pages` are pageReader results (home first), `ld` the home
 * page's JSON-LD reading (plus the second page's, merged), `draft` the Claude draft or null.
 */
function compose({ pages, ld, draft, checkedOn }) {
  const home = pages[0];
  const fields = [];
  const add = (key, value, origin = WEBSITE) => {
    if (value === null || value === undefined || value === '') return;
    if (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length) return;
    fields.push({ key, value, ...origin, checked_on: checkedOn });
  };
  const meta = home?.meta || {};

  // Name: what the business calls itself in its JSON-LD, else its site name, else its home page's title.
  add('name', ld.name || titleName(meta['og:site_name']) || titleName(home?.title));

  // Description: JSON-LD, then Open Graph, then the meta description.
  add('description', ld.description || plain(meta['og:description'], 2000) || plain(meta.description, 2000));
  add('tagline', ld.tagline);

  // Phone: JSON-LD's, else the number its tel: links use most. US numbers become +1…; another is kept as written.
  const links = pages.flatMap((page) => page.links);
  const contact = contactLinks(links);
  const ldPhone = ld.telephone ? (normalizeUsNumber(ld.telephone) || (ld.telephone.length <= 20 ? ld.telephone : null)) : null;
  add('public_phone', ldPhone || contact.phone);
  const ldEmail = ld.email ? ld.email.replace(/^mailto:/i, '').trim().toLowerCase() : null;
  add('public_email', ldEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ldEmail) ? ldEmail : contact.email);

  // Social profiles: JSON-LD sameAs first, then the links on the pages.
  const socials = { ...socialLinks(links.map((link) => link.url).filter(Boolean)), ...socialLinks(ld.sameAs || []) };
  add('social_links', socials);

  // Logo: JSON-LD's, else the touch icon or favicon. Banner: JSON-LD image, else og:image.
  add('logo_url', ld.logo || bestIcon(home?.icons || []));
  const ogImage = [meta['og:image:secure_url'], meta['og:image'], meta['og:image:url'], meta['twitter:image']]
    .map((value) => { try { return value ? new URL(value, home.url).href : null; } catch { return null; } })
    .find((value) => value && isHttpUrl(value));
  add('banner_url', ld.image || ogImage || null);
  add('price_range', ld.priceRange);
  add('cuisine', ld.cuisine);
  add('address', ld.address);

  // Hours: JSON-LD, microdata, or lines of the pages' text that are only days and times; else the Claude draft.
  let suggestedHours = pageHours(ld, pages).map((row) => ({ ...row, ...WEBSITE }));
  if (!suggestedHours.length && draft?.hours?.length) suggestedHours = draft.hours.map((row) => ({ ...row, ...AI_DRAFT }));

  // Catalog lines the site declares, then the draft's, six at most.
  const items = ld.items.slice(0, MAX_ITEMS).map((item) => ({ ...item, ...WEBSITE }));
  for (const item of draft?.items || []) {
    if (items.length >= MAX_ITEMS) break;
    if (items.some((i) => i.name.toLowerCase() === item.name.toLowerCase())) continue;
    items.push({ ...item, ...AI_DRAFT });
  }

  if (draft) {
    if (draft.description) add('description', draft.description, AI_DRAFT);
    if (draft.tagline) add('tagline', draft.tagline, AI_DRAFT);
  }
  const categories = [...new Set([...(ld.categories || []), ...(draft?.categories || [])])].slice(0, 5);
  // A site that says it is a 501(c)(3) or a nonprofit organization suggests that type (still only a suggestion:
  // the nonprofit rate needs Pantopus's own check).
  const saysNonprofit = !ld.entityType && pages.some((page) => NONPROFIT_WORDS.test(page.text))
    ? 'nonprofit_501c3' : null;
  return {
    fields,
    suggested_hours: suggestedHours,
    suggested_catalog_items: items,
    suggested_categories: categories,
    suggested_entity_type: ld.entityType || saysNonprofit || draft?.entityType || null,
  };
}

function emptyAnswer(website) {
  return { website, fields: [], suggested_hours: [], suggested_catalog_items: [], suggested_categories: [], suggested_entity_type: null };
}

/**
 * Read a business's own website. See the file comment for the answer's shape. Never throws.
 * @param {object} p
 * @param {string} p.url        The website as the owner or a listing gave it.
 * @param {string} p.userId     The person asking (fetch slots and the draft's limit are per person).
 * @param {AbortSignal} [p.signal]
 * @param {boolean} [p.ai=true] Allow the Claude draft.
 * @param {object} [p.known]    { phone_e164, city, has_hours, has_description }, used only here.
 */
async function enrichFromWebsite({ url, userId, signal, ai = true, known = {} } = {}) {
  const started = Date.now();
  const fetchedAt = new Date().toISOString();
  const checkedOn = today();
  const parsed = websiteUrl(url);
  const website = { url: parsed?.url?.href || (typeof url === 'string' ? url.trim() || null : null), final_url: null,
    fetched: false, pages: 0, reason: null, fetched_at: fetchedAt, canonical_url: null, ai: 'not_needed' };
  const stats = { pages: 0, jsonld_blocks: 0, jsonld_invalid: 0, business_nodes: 0, second_page: 'none' };
  try {
    if (!parsed) return emptyAnswer({ ...website, reason: 'no_website', ai: 'off' });
    if (parsed.error) return emptyAnswer({ ...website, reason: parsed.error, ai: 'off' });

    // One deadline for robots, both pages and every redirect; the caller's signal ends it too.
    const deadline = AbortSignal.timeout(TOTAL_DEADLINE_MS);
    const fetchSignal = anySignal([signal, deadline]);
    const pages = [];
    let ld = { found: false, sparse: true, sameAs: [], hours: [], items: [], categories: [], entityType: null };
    let slot = false;
    let homeBytes = 0;
    try {
      await acquireSlot(userId || 'anonymous', fetchSignal);
      slot = true;
      const home = await fetchPage(parsed.url, { signal: fetchSignal });
      pages.push(home.page);
      homeBytes = home.bytes;
      website.fetched = true;
      website.final_url = home.url.href;
      website.canonical_url = home.page.canonical && isHttpUrl(home.page.canonical) ? home.page.canonical : null;
      ld = readJsonLd(home.page.jsonLd, { base: home.url.href, known, today: checkedOn });
      stats.jsonld_blocks = ld.blocks;
      stats.jsonld_invalid = ld.invalid;
      stats.business_nodes = ld.businessNodes;
      const hasHours = pageHours(ld, pages).length > 0 || known.has_hours === true;
      const needs = { hours: !hasHours, items: ld.items.length === 0 };
      const next = (needs.hours || needs.items) ? secondPage(home.page.links, home.url.href, { needs, menuUrl: ld.menuUrl }) : null;
      const left = TOTAL_DEADLINE_MS - (Date.now() - started);
      if (next && left >= SECOND_PAGE_MIN_MS && !fetchSignal.aborted) {
        stats.second_page = next.family;
        try {
          const second = await fetchPage(parsePublicUrl(next.url), { signal: fetchSignal });
          pages.push(second.page);
          const ld2 = readJsonLd(second.page.jsonLd, { base: second.url.href, known, today: checkedOn });
          stats.jsonld_blocks += ld2.blocks;
          if (!ld.hours.length && ld2.hours.length) ld.hours = ld2.hours;
          if (!ld.items.length && ld2.items.length) ld.items = ld2.items;
          if (!ld.found && ld2.found) ld = { ...ld2, hours: ld.hours.length ? ld.hours : ld2.hours, items: ld.items.length ? ld.items : ld2.items };
        } catch (err) {
          stats.second_page = `${next.family}:${reasonFor(err)}`;
        }
      }
    } catch (err) {
      website.reason = reasonFor(err);
    } finally {
      if (slot) releaseSlot(userId || 'anonymous');
    }
    website.pages = pages.length;
    stats.pages = pages.length;
    stats.fetch_ms = Date.now() - started;
    if (!pages.length) {
      website.ai = 'off';
      return emptyAnswer(website);
    }

    // Stage 2: only when the JSON-LD is missing or sparse and something the owner needs is still missing.
    let draft = null;
    const missing = !ld.description || !(pageHours(ld, pages).length || known.has_hours === true) || !ld.items.length;
    if (!ai) website.ai = 'off';
    else if ((ld.found && !ld.sparse) || !missing) website.ai = 'not_needed';
    else if (signal?.aborted) website.ai = 'timeout';
    else {
      const result = await draftFromWebsite({ pages, userId, signal });
      website.ai = result.status;
      stats.ai_ms = result.ms;
      stats.ai_input_tokens = result.inputTokens;
      stats.ai_output_tokens = result.outputTokens;
      stats.ai_cost_usd = result.costUsd !== undefined ? Number(result.costUsd.toFixed(5)) : undefined;
      if (result.status === 'used') draft = result.draft;
    }

    const answer = compose({ pages, ld, draft, checkedOn });
    // A home page cut at the 2 MB ceiling that gave nothing is "too large" rather than empty.
    if (!answer.fields.length && !answer.suggested_hours.length && !answer.suggested_catalog_items.length
        && homeBytes >= MAX_BODY_BYTES) {
      website.reason = 'too_large';
    }
    logger.info('Business website read', {
      ...stats,
      reason: website.reason,
      ai: website.ai,
      fields: answer.fields.length,
      hours_rows: answer.suggested_hours.length,
      items: answer.suggested_catalog_items.length,
      ms: Date.now() - started,
    });
    return { website, ...answer };
  } catch (err) {
    // Nothing above should throw; if it does, the answer is still an answer.
    logger.warn('Business website read failed', { error: err.message?.slice(0, 200), ms: Date.now() - started });
    return emptyAnswer({ ...website, reason: website.reason || 'fetch_failed' });
  }
}

// fetchPage, websiteUrl and reasonFor are also the nightly listing check's (jobs/verifyFlaggedListings.js).
module.exports = { enrichFromWebsite, fetchPage, websiteUrl, reasonFor };
