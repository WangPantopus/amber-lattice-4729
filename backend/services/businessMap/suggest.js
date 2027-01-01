'use strict';

/**
 * Suggestions while somebody types (`GET /api/businesses/suggest`: the Business Map, Discover Businesses, Order, book &
 * shop, Universal Search and Pulse), and every listing that answers what was typed, best first, for Universal Search
 * (`GET /api/businesses/discover`).
 *
 * Asked at the same time, each with its own deadline:
 *   1. Businesses on Pantopus by name, kind, what they sell and description (businessDiscovery/textSearch.js).
 *   2. The nearest listings, however far: the catalog's with what was corrected and added since, and the OpenStreetMap
 *      storefronts it doesn't have (reads.js, listingsMatching).
 *   3. Kinds of business, from memory.
 *   4. Addresses, towns and ZIPs when asked for (`geoProvider.autocomplete`, cached via `geoCache`).
 * With few businesses found, or none by the words as they are, the words are read again as somebody may have mistyped them.
 *
 * Privacy (CONTRACT.md §4): a listing that serves an area from a home and a Pantopus business that keeps its address
 * private come without a street and a point; individuals, closed and hidden listings, registry phones, owners and emails
 * never come at all.
 */

const logger = require('../../utils/logger');
const { geoCache } = require('../../utils/geoCache');
const { PANTOPUS_VERIFIED_STATUSES } = require('../../utils/businessConstants');
const { fold } = require('../businessCatalog/format');
const businessGroups = require('../businessCatalog/groups');
const { AROUND_M } = require('../businessCatalog');
const { businessesByText } = require('../businessDiscovery/textSearch');
const { TERRITORIES } = require('../../utils/usState');
const geoProvider = require('../geo');
const { sameBusiness, besides, shown } = require('./closest');
const reads = require('./reads');
const { headquartersListings } = require('./search');
const searchWords = require('./searchWords');

const MAX_LIMIT = 15;
const DEFAULT_LIMIT = 10;
// Fewer businesses than this, and the words are read again.
const FEW = 4;
// A street further than this is not what somebody typing a business or a town means; a town they typed whole is, this far.
const STREET_FAR_M = 150_000;
const TOWN_FAR_M = 400_000;
const COUNTRIES = ['us', ...TERRITORIES].join(',').toLowerCase();

/** Popular searchable categories surfaced as quick `kind: 'category'` suggestions. */
const CATEGORY_HINTS = [
  { key: 'coffee', label: 'Coffee & Cafés', query: 'coffee', group: 'coffee', keywords: ['coffee', 'cafe', 'espresso', 'latte', 'tea'] },
  { key: 'food_drink', label: 'Food & Drink', query: 'restaurant', group: 'food_drink', keywords: ['food', 'drink', 'restaurant', 'dining', 'eat'] },
  { key: 'bakery', label: 'Bakeries', query: 'bakery', group: 'food_drink', keywords: ['bakery', 'bakeries', 'bread', 'pastry', 'donuts'] },
  { key: 'pizza', label: 'Pizza', query: 'pizza', group: 'food_drink', keywords: ['pizza', 'pizzeria'] },
  { key: 'groceries', label: 'Groceries', query: 'grocery', group: 'groceries', keywords: ['grocery', 'groceries', 'supermarket', 'market'] },
  { key: 'shops', label: 'Shops & Retail', query: 'shop', group: 'shops', keywords: ['shop', 'shops', 'store', 'retail', 'boutique'] },
  { key: 'home_services', label: 'Home Services', query: 'home services', group: 'home_services', keywords: ['home services', 'contractor', 'repair', 'remodel'] },
  { key: 'plumbing', label: 'Plumbing', query: 'plumber', group: 'home_services', keywords: ['plumber', 'plumbing', 'drain', 'pipe'] },
  { key: 'handyman', label: 'Handyman', query: 'handyman', group: 'home_services', keywords: ['handyman', 'home repair', 'fix'] },
  { key: 'cleaning', label: 'Cleaning', query: 'cleaning', group: 'home_services', keywords: ['cleaning', 'cleaner', 'house cleaning', 'maid'] },
  { key: 'electrician', label: 'Electricians', query: 'electrician', group: 'home_services', keywords: ['electrician', 'electrical'] },
  { key: 'health', label: 'Health & Medical', query: 'health', group: 'health', keywords: ['health', 'medical', 'clinic', 'doctor', 'pharmacy'] },
  { key: 'dentist', label: 'Dentists', query: 'dentist', group: 'health', keywords: ['dentist', 'dental', 'orthodontist'] },
  { key: 'beauty', label: 'Beauty & Salons', query: 'salon', group: 'beauty', keywords: ['beauty', 'salon', 'hair', 'haircut', 'barber', 'nails', 'spa'] },
  { key: 'auto', label: 'Auto & Repair', query: 'auto repair', group: 'auto', keywords: ['auto', 'mechanic', 'car repair', 'tires', 'oil change', 'car wash'] },
  { key: 'fitness', label: 'Fitness & Gyms', query: 'gym', group: 'fitness', keywords: ['fitness', 'gym', 'yoga', 'pilates', 'workout'] },
  { key: 'pets', label: 'Pets & Vets', query: 'vet', group: 'pets', keywords: ['pet', 'pets', 'vet', 'veterinarian', 'grooming', 'dog'] },
  { key: 'kids', label: 'Kids & Childcare', query: 'childcare', group: 'kids', keywords: ['kids', 'childcare', 'daycare', 'tutoring', 'preschool'] },
  { key: 'professional', label: 'Professional Services', query: 'professional', group: 'professional', keywords: ['professional', 'accountant', 'lawyer', 'insurance', 'real estate', 'bank'] },
];

function metres(lat1, lng1, lat2, lng2) {
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a))));
}

function inView(lat, lng, view) {
  return Boolean(view) && Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= view.south && lat <= view.north && lng >= view.west && lng <= view.east;
}

/** The typed text as the scoring takes it. */
function readTyped(raw, { typing = false } = {}) {
  const text = searchWords.readQuery(raw);
  return {
    text,
    compact: text.replace(/ /g, ''),
    words: text.split(' ').filter(Boolean),
    terms: searchWords.readTerms(raw, { typing }),
    // "pizza" asks for every pizza place, not for the ones that begin with the word.
    kind: searchWords.namesAKind(raw, { typing }),
  };
}

/** How well a business answers what was typed: 100 when it is its name, 0 when nothing of it is there. */
function textScore({ name, brand = null, kinds = [], town = null }, typed) {
  const said = fold(name);
  if (!said || !typed.text) return 0;
  if (said === typed.text) return 100;
  if (said.startsWith(typed.text)) return typed.kind ? 78 : 88;
  if (typed.compact.length >= 3 && said.replace(/ /g, '').startsWith(typed.compact)) return typed.kind ? 76 : 84;
  const inName = ` ${said} `;
  const own = typed.terms.map((term) => term.own);
  if (searchWords.holds(inName, own)) return 72;
  if (typed.words.every((word) => word.length >= 3 && said.includes(word))) return 58;
  const forms = typed.terms.map((term) => term.forms);
  const about = searchWords.hayOf(name, brand, ...kinds);
  if (searchWords.holds(about, own)) return typed.kind ? 68 : 56;
  if (searchWords.holds(about, forms)) return typed.kind ? 64 : 48;
  const there = `${about}${searchWords.hayOf(town)}`;
  if (searchWords.holds(there, own)) return 56;
  return searchWords.holds(there, forms) ? 46 : 0;
}

/** The words, how near it is, and a little for being in view, on Pantopus and well attested. */
function scoreOf(textPoints, { distanceM, insideView = false, onPantopus = false, verified = false, confidence = 0.5 }) {
  const km = Number.isFinite(distanceM) ? distanceM / 1000 : 120;
  return textPoints + 42 / (1 + km / 5) + (insideView ? 8 : 0) + (onPantopus ? (verified ? 18 : 12) : 0)
    + Math.min(4, Math.max(0, (Number(confidence) || 0.5) * 4));
}

const joined = (parts, by) => parts.filter((part) => typeof part === 'string' && part.trim()).join(by) || null;
const addressLine = (street, city, state) => joined([street, joined([city, state], ', ')], ', ');

/** Match category hints for instant category pills/rows. */
function matchCategoryHints(rawQuery, wantedGroups) {
  const q = fold(rawQuery);
  if (!q || q.length < 2) return [];
  // "pizzas" and "bakeries" are pizza and bakery here.
  const said = searchWords.oneAndMany(q);
  const out = [];
  for (const hint of CATEGORY_HINTS) {
    if (wantedGroups && !wantedGroups.includes(hint.group)) continue;
    const label = fold(hint.label);
    const exact = said.some((one) => hint.keywords.includes(one) || label === one);
    if (!exact && !said.some((one) => [...hint.keywords, label].some((known) => ` ${known}`.includes(` ${one}`)))) continue;
    out.push({
      id: `category:${hint.key}`,
      kind: 'category',
      title: hint.label,
      subtitle: 'Category · Search nearby',
      category: hint.label,
      group: hint.group,
      query_text: hint.query,
      lat: null,
      lng: null,
      distance_m: null,
      serves_area: false,
      open_now: null,
      on_pantopus: false,
      verified: false,
      business_user_id: null,
      username: null,
      listing_id: null,
      place_id: null,
      _score: exact ? 92 : 64,
    });
  }
  out.sort((a, b) => b._score - a._score);
  return out.slice(0, 2);
}

// The least a row counts for by how the database found it, whatever the name says.
const FOUND_BY = { name: 58, item: 50, kind: 46, typo: 38, about: 34, town: 20 };

/** The businesses on Pantopus that hold what was typed. */
async function pantopusSuggestions({ q, typed, center, view, groups, openNow, verified, loose, limit = 8 }) {
  const rows = await businessesByText({ q, center, typing: true, loose, limit: groups || openNow || verified ? 120 : 40 });
  const out = [];
  for (const row of rows) {
    const isVerified = PANTOPUS_VERIFIED_STATUSES.has(row.verification_status);
    if (verified && !isVerified) continue;
    const kinds = row.categories || [];
    const group = businessGroups.groupOf(kinds) || 'other';
    if (groups && !groups.includes(group)) continue;
    if (openNow && row.is_open_now !== true) continue;
    const text = Math.max(textScore({ name: row.name, brand: row.username, kinds, town: row.primary_city }, typed),
      FOUND_BY[row.matched_by] || 0);
    out.push({
      id: `business:${row.business_user_id}`,
      kind: 'business',
      title: row.name || row.username,
      subtitle: addressLine(row.primary_address, row.primary_city, row.primary_state) || joined([kinds[0], 'On Pantopus'], ' · '),
      category: kinds[0] || null,
      group,
      lat: row.shown_lat ?? null,
      lng: row.shown_lng ?? null,
      distance_m: row.distance_meters ?? null,
      serves_area: row.address_private === true,
      open_now: row.is_open_now ?? null,
      on_pantopus: true,
      verified: isVerified,
      business_user_id: row.business_user_id,
      username: row.username || null,
      listing_id: null,
      place_id: null,
      _place: { name: row.name || row.username, lat: row.shown_lat ?? null, lng: row.shown_lng ?? null, city: row.primary_city,
        far: row.distance_meters ?? null, hidden: !row.primary_address },
      _score: scoreOf(text, { distanceM: row.distance_meters, insideView: inView(row.shown_lat, row.shown_lng, view),
        onPantopus: true, verified: isVerified, confidence: 0.95 }),
    });
  }
  return out.sort((a, b) => b._score - a._score).slice(0, limit);
}

// A listing found by what a name may have been meant as ("Barger", barber) comes after the ones that have the name, in
// the catalog or (listingSuggestions' rows, `_respelled`) on Pantopus.
const GUESS_BEHIND = 55;

/**
 * Listings (reads.js, listingsMatching) best first: [{ listing, score }]. `readings`: the words as typed and, when others
 * were read into them, those: a name typed right stays beside what a mistyped one would mean.
 */
function bestFirst(listings, { readings, view = null }) {
  // A home-like listing's distance is from its ZIP's middle: for the order only, and nobody is told.
  return listings.map((l) => ({
    listing: l,
    score: scoreOf(Math.max(...readings.map((typed) => textScore({ name: l.name, brand: l.brand, kinds: [l.category],
      town: l.city }, typed) || 0)) || 38,
    { distanceM: l.rank_m, insideView: inView(l.lat, l.lng, view), confidence: l.confidence }) - (l.guess ? GUESS_BEHIND : 0),
  })).sort((a, b) => b.score - a.score);
}

/** A listing as a suggestion. */
const listingSuggestion = ({ listing: l, score }) => ({
  id: `listing:${l.id}`,
  kind: 'listing',
  title: l.name,
  subtitle: l.serves_area ? `Serves ${joined([l.city, l.state], ', ') || 'this area'}`
    : addressLine(l.street, l.city, l.state) || l.category,
  category: l.category,
  group: l.group,
  lat: l.lat,
  lng: l.lng,
  distance_m: l.distance_m,
  serves_area: l.serves_area,
  open_now: l.open_now,
  on_pantopus: false,
  verified: false,
  business_user_id: null,
  username: null,
  listing_id: l.id,
  place_id: null,
  _place: { name: l.name, lat: l.lat, lng: l.lng, city: l.city, far: l.rank_m, hidden: l.serves_area },
  _respelled: Boolean(l.respelled && !l.guess),
  _score: score,
});

/** The listings, and the words that found them when it wasn't the typed ones. */
async function listingSuggestions({ q, center, view, groups, openNow, patient, now, limit }) {
  const found = await reads.listingsMatching({ q, center, groups, openNow, typing: true, loose: true, want: 30, patient, now });
  const reread = found.q === q ? null : readTyped(found.q, { typing: true });
  const readings = [...new Set([q, found.meant])].map((text) => readTyped(text, { typing: true }));
  const rows = bestFirst(found.listings, { readings, view }).slice(0, limit).map(listingSuggestion);
  return { rows, reread };
}

/**
 * Every listing that answers what was typed, best first, as the search has them (CONTRACT.md §7): Universal Search's
 * (GET /api/businesses/discover). `businesses`: the ones on Pantopus found by the same words (find_businesses_by_text),
 * whose own listing isn't shown beside them. A well-known company leads with its own places around the person, then its
 * headquarters, however far: "google" is Google before Google Fiber's shop.
 */
async function listingsFor({ q, center = null, businesses = [], limit = 20, now = new Date() }) {
  const found = await reads.listingsMatching({ q, center, loose: true, want: Math.max(30, limit), patient: true, now });
  const best = bestFirst(besides(found.listings, businesses), { readings: [...new Set([q, found.meant])].map((text) => readTyped(text)) })
    .map(({ listing }) => listing);
  return (await ledByHeadquarters(best, { q, center, businesses, limit, now })).slice(0, limit).map(shown);
}

/**
 * Listings with a well-known company's own around `center` first, then its headquarters, then the others as they were: the
 * same list when what was typed is no such company. The headquarters are the rows with `headquarters: true`.
 */
async function ledByHeadquarters(best, { q, center = null, businesses = [], limit = 20, now = new Date() }) {
  try {
    const { listings, isOwn } = await headquartersListings({ q, center, now });
    const seats = besides(listings, businesses);
    if (!seats.length) return best;
    const others = best.filter((one) => !seats.some((seat) => seat.id === one.id));
    const around = new Set(center ? others.filter((one) => (one.rank_m ?? one.distance_m ?? Infinity) <= AROUND_M && isOwn(one.name))
      .slice(0, Math.max(0, limit - seats.length)) : []);
    return [...around, ...seats, ...others.filter((one) => !around.has(one))];
  } catch (err) {
    logger.warn('business_map.headquarters_failed', { error: err.message });
    return best;
  }
}

/**
 * Businesses as places to tag, for the place picker (GET /api/geo/places/search): the ones on Pantopus and the listings
 * that hold the words, each with a point of its own, `withinM` at most from the center. The storefronts only
 * OpenStreetMap has are left out: the picker's venues are OpenStreetMap's. `complete` is false when some came too late or
 * couldn't be read.
 */
async function placesToTag({ q, center, withinM, limit = 8, waitMs = 1000, now = new Date() }) {
  const ready = await Promise.all([
    withDeadline(businessesByText({ q, center, radiusMeters: withinM, typing: true, limit }), waitMs, null, 'pantopus'),
    withDeadline(reads.listingsMatching({ q, center, typing: true, loose: true, want: 30, now }), waitMs, null, 'listings'),
  ]);
  const complete = ready.every(Boolean);
  const [businesses, found] = [ready[0] || [], ready[1] || { listings: [], meant: q }];
  const readings = [...new Set([q, found.meant])].map((text) => readTyped(text, { typing: true }));
  const listings = bestFirst(besides(found.listings, businesses), { readings }).map(({ listing }) => listing)
    .filter((l) => Number.isFinite(l.lat) && l.rank_m <= withinM && !l.id.startsWith('osm:')).slice(0, limit);
  const place = ({ id, name, category, group, street, city, state, lat, lng, far }) => ({
    place_id: id,
    name,
    category: category || 'Business',
    icon: { coffee: 'cafe', food_drink: 'restaurant' }[group] || 'shop',
    address: street || city || null,
    full_address: addressLine(street, city, state) || null,
    center: { lat, lng },
    kind: 'poi',
    distance_m: Math.round(far),
  });
  const places = [
    ...businesses.filter((b) => Number.isFinite(b.shown_lat) && b.primary_address).map((b) => place({
      id: `business:${b.business_user_id}`, name: b.name || b.username, category: b.categories?.[0], group: businessGroups.groupOf(b.categories || []),
      street: b.primary_address, city: b.primary_city, state: b.primary_state, lat: b.shown_lat, lng: b.shown_lng, far: b.distance_meters,
    })),
    ...listings.map((l) => place({ ...l, id: `cat:${l.id}`, far: l.rank_m })),
  ];
  return { places, complete };
}

/** How much of what was typed a place's two lines hold. */
const heldOf = (terms, ...lines) => terms.filter((forms) => searchWords.has(searchWords.hayOf(...lines), forms)).length;

/** Places holding the most of what was typed first, a town before a street unless a street was typed, then the nearest. */
const placeOrder = (streets) => (a, b) => b._held - a._held
  || (streets ? 0 : Number(a.kind === 'address') - Number(b.kind === 'address'))
  || (a.distance_m ?? 0) - (b.distance_m ?? 0);

/**
 * A typed street address's rows from the map service, the one around the person first: "2000 SE 8th Ave" typed in Camas
 * is answered with two in Portland before the one down the road. Other words keep the service's order, which knows that
 * "paris" is seldom the nearest one. (GET /api/geo/autocomplete's suggestions and GET /api/geo/places/search's rows.)
 */
function nearestFirst(rows, { q, near }) {
  if (!near || !/^\d+\s/.test(q)) return rows;
  const terms = searchWords.termsOf(q, { typing: true });
  return rows.map((s) => ({ s, kind: s.kind, _held: heldOf(terms, s.primary_text ?? s.name, s.secondary_text ?? s.address),
    distance_m: s.center ? metres(near.lat, near.lng, s.center.lat, s.center.lng) : null })).sort(placeOrder(true)).map(({ s }) => s);
}

/**
 * Cached street address / city / ZIP suggestions via `geoProvider.autocomplete`: the ones that hold the most of what was
 * typed first, then the nearest. `streets`: what was typed reads as an address. Pulse's places are these too.
 */
async function searchAddressSuggestions({ q, center, streets = false, limit = 4 }) {
  const trimmed = String(q || '').trim();
  if (trimmed.length < 3) return [];
  const near = center && Number.isFinite(center.lat) && Number.isFinite(center.lng)
    ? { lat: Number(center.lat.toFixed(2)), lng: Number(center.lng.toFixed(2)) }
    : null;
  const cacheKey = `ac-all:${trimmed.toLowerCase()}${near ? `:${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : ''}`;

  try {
    let suggestions;
    const cached = geoCache.get(cacheKey);
    if (cached && Array.isArray(cached.suggestions)) {
      suggestions = cached.suggestions.map((s) => ({
        suggestion_id: s.suggestion_id || s.place_id,
        primary_text: s.primary_text || s.text || s.label,
        secondary_text: s.secondary_text || '',
        label: s.label || '',
        center: Array.isArray(s.center) ? { lng: s.center[0], lat: s.center[1] } : s.center,
        kind: s.kind || 'place',
      }));
    } else {
      const result = await geoProvider.autocomplete(trimmed, {
        limit: 6,
        country: COUNTRIES,
        ...(near ? { proximity: near } : {}),
      });
      suggestions = nearestFirst(result?.suggestions || [], { q: trimmed, near });
      const legacySuggestions = suggestions.map((s) => ({
        place_id: s.suggestion_id,
        label: s.label,
        center: s.center ? [s.center.lng, s.center.lat] : undefined,
        text: s.primary_text,
        suggestion_id: s.suggestion_id,
        primary_text: s.primary_text,
        secondary_text: s.secondary_text,
        kind: s.kind,
      }));
      geoCache.set(cacheKey, { suggestions: legacySuggestions }, 60_000);
    }

    const out = [];
    const seen = new Set();
    const terms = searchWords.termsOf(trimmed, { typing: true });
    for (const s of suggestions) {
      const lat = s.center?.lat;
      const lng = s.center?.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
      const title = String(s.primary_text || s.label || '').trim();
      if (!title) continue;
      const key = `${title.toLowerCase()}|${String(s.secondary_text || '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const isAddress = s.kind === 'address';
      const dist = center ? metres(center.lat, center.lng, lat, lng) : null;
      const exactTitle = fold(title) === fold(trimmed);
      if (isAddress && !streets && dist != null && dist > STREET_FAR_M) continue;
      const farNoise = !isAddress && !exactTitle && dist != null && dist > STREET_FAR_M;
      const baseScore = isAddress ? 82 : (farNoise ? 32 : 70);
      out.push({
        id: `${isAddress ? 'address' : 'place'}:${s.suggestion_id || key}`,
        kind: isAddress ? 'address' : 'place',
        title,
        subtitle: String(s.secondary_text || s.label || '').trim() || (isAddress ? 'Address' : 'Area'),
        category: isAddress ? 'Address' : 'Place',
        group: null,
        lat,
        lng,
        distance_m: dist,
        serves_area: false,
        open_now: null,
        on_pantopus: false,
        verified: false,
        business_user_id: null,
        username: null,
        listing_id: null,
        place_id: s.suggestion_id || null,
        _score: baseScore,
        _held: heldOf(terms, title, s.secondary_text),
        _town: !isAddress && exactTitle && (dist == null || dist <= TOWN_FAR_M),
      });
    }
    out.sort(placeOrder(streets));
    // The street they mean is around here: the ones like it across the country are not.
    const here = streets && out[0]?.distance_m != null && out[0].distance_m <= STREET_FAR_M && out[0]._held === terms.length;
    return (here ? out.filter((row) => row.distance_m <= TOWN_FAR_M) : out).slice(0, limit);
  } catch (err) {
    logger.warn('business_map.suggest_geo_failed', { error: err.message });
    return [];
  }
}

/** Businesses once each, one on Pantopus before its listings, best first. Two on Pantopus are two, whatever their names. */
function onceEach(items) {
  const kept = [];
  for (const item of [...items].sort((a, b) => Number(b.on_pantopus) - Number(a.on_pantopus) || b._score - a._score)) {
    if (!kept.some((other) => other.id === item.id
      || (!item.on_pantopus && sameBusiness(other._place, item._place)))) kept.push(item);
  }
  return kept.sort((a, b) => b._score - a._score);
}

function stripScore({ _score, _place, _held, _town, _respelled, ...rest }) {
  return rest;
}

/** The same with `rank_m`, how far for the order and for our own words about it; `distance_m` stays null when nobody is told. */
const withRank = (row) => ({ ...stripScore(row), rank_m: row._place?.far ?? row.distance_m ?? null });

function withDeadline(promise, ms, fallback, what) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch((err) => {
      logger.warn('business_map.suggest_part_failed', { part: what, error: err.message });
      return fallback;
    }),
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), Math.max(0, ms)); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Unified instant typeahead suggestions across businesses, catalog listings, categories, and addresses/places.
 * `waitMs`: the answer is what is ready by then. `ranked`: with `rank_m` (withRank), which isn't for sending. `patient`:
 * asked once, not letter by letter (reads.js, listingsNear).
 */
async function suggest({
  q = '',
  center = null,
  view = null,
  groups = null,
  openNow = false,
  onPantopus = false,
  verified = false,
  includeAddresses = false,
  catalogOn = false,
  limit = DEFAULT_LIMIT,
  waitMs = 1400,
  ranked = false,
  patient = false,
  now = new Date(),
} = {}) {
  const until = Date.now() + waitMs;
  const raw = String(q || '').trim().slice(0, 100);
  if (raw.length < 2) return { query: raw, suggestions: [] };

  const want = Math.max(1, Math.min(Number(limit) || DEFAULT_LIMIT, MAX_LIMIT));
  const addressFirst = /^\d{5}(-\d{4})?$/.test(raw) || searchWords.readsAsAddress(raw);
  const typed = readTyped(raw, { typing: true });
  const pantopus = (loose, as = typed) => withDeadline(
    pantopusSuggestions({ q: raw, typed: as, center, view, groups, openNow, verified, loose }),
    Math.min(1200, until - Date.now()), [], 'pantopus');

  // The listings have most of the time, never all of it: a mistyped name is still looked for on Pantopus after them.
  const listingsMs = Math.round(waitMs * 0.7);
  const [onPantopusRows, listings, addressRows] = await Promise.all([
    pantopus(false),
    // The chips (CONTRACT.md §3): a listing is never on Pantopus and never verified.
    catalogOn && !onPantopus && !verified
      ? withDeadline(listingSuggestions({ q: raw, center, view, groups, openNow, patient, now, limit: 15 }), listingsMs,
        { rows: [] }, 'listings')
      : { rows: [] },
    includeAddresses
      ? withDeadline(searchAddressSuggestions({ q: raw, center, streets: addressFirst, limit: addressFirst ? 5 : 3 }),
        Math.min(1200, waitMs), [], 'addresses')
      : [],
  ]);
  const found = onPantopusRows.length
    ? listings.rows.map((row) => (row._respelled ? { ...row, _score: row._score - GUESS_BEHIND } : row))
    : listings.rows;
  let businesses = onceEach([...onPantopusRows, ...found]);
  // A name somebody mistyped is looked for only when little was found by the words as they are: most typed text names
  // nobody on Pantopus.
  if (!onPantopusRows.length && (listings.reread || businesses.length < FEW) && !addressFirst && until - Date.now() > 100) {
    businesses = onceEach([...await pantopus(true, listings.reread || typed), ...businesses]);
  }
  const categories = addressFirst ? [] : matchCategoryHints(raw, groups);

  let merged;
  if (addressFirst) {
    // Street address / ZIP typed: addresses lead, followed by matching businesses.
    merged = [...addressRows.slice(0, 5), ...businesses.slice(0, Math.max(3, want - addressRows.length))];
  } else {
    // Business / category query: top businesses first, then categories, then matching nearby/exact places/addresses.
    const cleanAddresses = businesses.length >= 2
      ? addressRows.filter((a) => (a._score || 0) >= 50)
      : addressRows;
    const addrReserve = cleanAddresses.length ? Math.min(cleanAddresses.length, businesses.length >= 6 ? 2 : 3) : 0;
    const catReserve = categories.length ? Math.min(categories.length, businesses.length >= 6 ? 1 : 2) : 0;
    const bizSlots = Math.max(1, want - addrReserve - catReserve);
    // A town typed whole ("camas") is what they mean before the businesses named after it.
    const areas = cleanAddresses.slice(0, addrReserve);
    merged = [
      ...areas.filter((row) => row._town).slice(0, 1),
      ...businesses.slice(0, bizSlots),
      ...categories.slice(0, catReserve),
      ...areas.filter((row, i) => !row._town || areas.findIndex((other) => other._town) !== i),
    ];
  }

  return {
    query: raw,
    suggestions: merged.slice(0, want).map(ranked ? withRank : stripScore),
  };
}

module.exports = { suggest, listingsFor, ledByHeadquarters, placesToTag, searchAddressSuggestions, nearestFirst };
