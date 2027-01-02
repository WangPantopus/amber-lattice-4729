'use strict';

/**
 * What somebody signed out, and a search engine, may read of one listing or one task (GET /api/public/listings/:id and
 * /gigs/:id), and the one list of both for the web's sitemap (GET /api/public/search-pages). docs/seo/README.md.
 *
 * Never in an answer: who posted it, a street or a house number, a point on the map, a question, an offer or a bid, and a
 * private match or a draft at all. Those read like something that never was: 404. Something that was public and is over
 * (sold, taken down, past its end, done, called off) is `gone`: 410.
 *
 * `indexable` is stricter than "anyone with the link may read it". A search engine's copy outlives the page, so one whose
 * words carry an address, a phone number or an email address, or say that nobody is home, is left out, and so are homes
 * for rent, care for children, anything asked of one helper and anything meant for the closest homes only.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { openToAll } = require('./gigSides');
const { isLaunchFeatureEnabled } = require('../utils/featureFlags');
const { budgetOf } = require('../utils/wantedBudget');
const { areaName } = require('./marketplace/locationPrivacy');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FOR_SALE = ['active', 'pending_pickup', 'reserved'];
const SOLD = ['sold', 'traded'];
const TAKEN = ['assigned', 'in_progress'];
const OVER = ['completed', 'cancelled'];
const PHOTOS = 10;

const LISTING_COLUMNS = 'id, title, description, price, is_free, is_wanted, budget_max, category, condition, quantity, layer, location_name, location_address, '
  + 'location_precision, visibility_scope, status, media_urls, media_types, expires_at, created_at';
const GIG_COLUMNS = 'id, title, description, category, price, pay_type, deadline, attachments, exact_city, exact_state, location_precision, visibility_scope, '
  + 'preferred_helper_id, status, created_at';

// ── Words that must not be found by a search ─────────────────

const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const PHONE = /(?<!\d)(?:\+?1[\s.-]*)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}(?!\d)/;
const STREET = new RegExp(String.raw`\b\d{1,6}[a-z]?\s+(?:[\w'.-]+\s+){1,4}(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct|circle|cir|boulevard|blvd|place|pl|terrace|ter|parkway|pkwy|highway|hwy|trail|trl|loop|way)\b`, 'i');
const WAY_IN = /\b(?:apt|apartment|unit|suite)\.?\s*#?\s*\w*\d|\b(?:gate|door|garage|alarm|entry|lock ?box)\s+code\b|\block ?box\b|\bkeys?\s+(?:is|are)?\s*(?:under|in|behind|at)\b/i;
const NOBODY_HOME = /\b(?:away|out of town|out of the country|(?:on|for our|for my|during our|during my) (?:vacation|holiday|trip)|house[ -]?sit\w*|no ?(?:one|body)(?: is|’s|'s| will be)? (?:home|there))\b/i;

/** Whether these words give away where somebody lives, how to reach them or how to get in. Meant to say yes too often: it only costs a place in a search. */
const tellsTooMuch = (text) => [EMAIL, PHONE, STREET, WAY_IN].some((pattern) => pattern.test(text));

const wordsOf = (row) => `${row.title || ''}\n${row.description || ''}`;
const past = (at) => Boolean(at) && Date.parse(at) <= Date.now();

const listingIndexable = (row) => FOR_SALE.includes(row.status) && row.layer !== 'rentals' && row.visibility_scope !== 'neighborhood' && !tellsTooMuch(wordsOf(row));

const PRIVATE_WORK = /child|baby|elder|senior|care ?giv|medical/i;
const gigIndexable = (row) => row.status === 'open' && !past(row.deadline) && row.visibility_scope !== 'neighborhood' && !row.preferred_helper_id
  && !PRIVATE_WORK.test(row.category || '') && !tellsTooMuch(wordsOf(row)) && !NOBODY_HOME.test(wordsOf(row));

// ── One of them ──────────────────────────────────────────────

const photosOf = (urls, types) => (urls || []).filter((url, i) => url && (types?.[i] || 'image') !== 'video').slice(0, PHOTOS);

/** A row by its id: null when there is none. A failed read throws, so that it is never taken for "gone". */
async function rowOf(table, columns, id, shown = (query) => query) {
  if (!UUID.test(String(id))) return null;
  const { data, error } = await shown(supabaseAdmin.from(table).select(columns)).eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** { listing }, { gone } with what may still be said of it, or null. */
async function listing(id) {
  if (!isLaunchFeatureEnabled('marketplace')) return null;
  const row = await rowOf('Listing', LISTING_COLUMNS, id);
  if (!row) return null;
  if (SOLD.includes(row.status)) return { gone: { reason: 'sold', ...(tellsTooMuch(row.title) ? {} : { title: row.title }) } };
  if (row.status === 'archived' || (row.status === 'active' && past(row.expires_at))) return { gone: { reason: 'removed' } };
  if (!FOR_SALE.includes(row.status)) return null;
  return {
    listing: {
      id: row.id,
      title: row.title,
      description: row.description,
      price: row.is_wanted || row.is_free || row.price === null ? null : Number(row.price),
      currency: 'USD',
      is_free: Boolean(row.is_free),
      is_wanted: Boolean(row.is_wanted),
      budget_max: row.is_wanted ? budgetOf(row) : null,
      category: row.category,
      condition: row.condition,
      quantity: row.quantity,
      // A place's name only, also for a seller who shows the exact place on Pantopus: that can be a home.
      location_name: row.location_precision === 'none' ? null : areaName(row.location_name, row.location_address),
      status: row.status,
      is_reserved: row.status !== 'active',
      photos: photosOf(row.media_urls, row.media_types),
      created_at: row.created_at,
      indexable: listingIndexable(row),
    },
  };
}

/** { gig }, { gone }, or null. One that somebody took is still there, and not for a search. */
async function gig(id) {
  if (!isLaunchFeatureEnabled('open_gigs')) return null;
  const row = await rowOf('Gig', GIG_COLUMNS, id, openToAll);
  if (!row) return null;
  if (OVER.includes(row.status)) return { gone: { reason: row.status === 'completed' ? 'done' : 'removed' } };
  if (row.status !== 'open' && !TAKEN.includes(row.status)) return null;
  if (row.status === 'open' && past(row.deadline)) return { gone: { reason: 'removed' } };
  return {
    gig: {
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      price: row.price === null ? null : Number(row.price),
      currency: 'USD',
      pay_type: row.pay_type || 'fixed',
      deadline: row.deadline,
      city: row.location_precision === 'none' ? null : row.exact_city,
      state: row.location_precision === 'none' ? null : row.exact_state,
      status: row.status,
      is_taken: row.status !== 'open',
      photos: photosOf(row.attachments).filter((url) => /\.(?:jpe?g|png|webp|gif|heic|avif)(?:[?#]|$)/i.test(url)),
      created_at: row.created_at,
      indexable: gigIndexable(row),
    },
  };
}

// ── All of them, for the sitemap ─────────────────────────────

const READ = 1000;
const MOST = 5000;
const KEEP_MS = 10 * 60 * 1000;

async function newest(table, columns, statuses, keep, shown = (query) => query) {
  const rows = [];
  for (let from = 0; from < MOST; from += READ) {
    const { data, error } = await shown(supabaseAdmin.from(table).select(columns)).in('status', statuses)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + READ - 1);
    if (error) throw new Error(error.message);
    rows.push(...data.filter(keep));
    if (data.length < READ) break;
  }
  return rows;
}

async function read() {
  const [listings, gigs] = await Promise.all([
    isLaunchFeatureEnabled('marketplace')
      ? newest('Listing', LISTING_COLUMNS, FOR_SALE, (row) => listingIndexable(row) && !(row.status === 'active' && past(row.expires_at))) : [],
    isLaunchFeatureEnabled('open_gigs') ? newest('Gig', GIG_COLUMNS, ['open'], gigIndexable, openToAll) : [],
  ]);
  return {
    listings: listings.map((row) => ({ path: `/listing/${row.id}`, photo: photosOf(row.media_urls, row.media_types)[0] || null })),
    gigs: gigs.map((row) => ({ path: `/gigs/${row.id}` })),
  };
}

let kept = null;
/** The newest pages a search engine may hold. One read answers everybody for ten minutes; a failed one isn't kept. */
function pages() {
  if (kept && kept.until > Date.now()) return kept.answer;
  const mine = { until: Date.now() + KEEP_MS, answer: read() };
  kept = mine;
  mine.answer.catch(() => { if (kept === mine) kept = null; });
  return mine.answer;
}

module.exports = { listing, gig, pages, tellsTooMuch };
