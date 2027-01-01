'use strict';

/**
 * The item `ScopePacket` (contract addendum 2C.2): the only keys ever stored in `Dispatch.scope_packet` for an item
 * dispatch, cleaned from what a client or the model sent. Anything else is dropped. Each cleaner answers
 * `{ ok: true, ... }` or `{ ok: false, code, field, message }` (the route's 400), and never throws on bad input.
 */

const { CATEGORIES, CONDITIONS, LIMITS, MODES, notAllowed, hasContactDetails, isPaid, comesBack } = require('./policy');
const { cleanWindows } = require('./slots');

const SCHEMA_VERSION = 1;
const ACCESS_KINDS = ['porch_pickup', 'person_present'];
// The server's own notes on an item: never taken from a client, never serialized here. `item_facts`: what the owner confirmed about it, row by
// row, and `asks`: who wants to know what it doesn't say (both services/deals/items/private, which also says who reads what of them).
// `moved_from` and `moved_to`: the public listing it was, or became, for its owner alone.
const SERVER_KEYS = ['deal', 'owner_declined', 'tz', 'item_facts', 'asks', 'moved_from', 'moved_to'];
// Those that outlive a change of the item: `deal` ends with it.
const keptNotes = (packet) => Object.fromEntries(SERVER_KEYS.filter((key) => key !== 'deal' && packet?.[key] != null).map((key) => [key, packet[key]]));

const refuse = (code, field, message) => ({ ok: false, code, field, message });
const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const block = (value, max) => (typeof value === 'string' ? value.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '');
/** The most letters of an item's texts that are kept. A longer one is cut below without a word: whoever shows a review first asks `overLong`. */
const MOST = { title: 120, description: 1000 };
/** How long a text would be, spaces tidied as they are kept, where it is longer than what is kept: [{ field, length, most }]. */
const overLong = (specs) => [['title', text], ['description', block]].map(([field, tidy]) => ({ field, length: tidy(specs?.[field], Infinity).length, most: MOST[field] })).filter((one) => one.length > one.most);
const cents = (value) => (Number.isSafeInteger(value) ? value : (typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : NaN));
const measure = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 10000 ? Math.round(n * 10) / 10 : null;
};

/**
 * @param {object} input   what was sent: title, category, condition, description, brand, model, dimensions, facts
 * @param {{ photoIds: string[], comps?: object|null }} server  what the server found itself: the owner's own photos
 *   (checked by the caller), and the local comparables
 */
function cleanItemSpecs(input, { photoIds, comps = null } = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const title = text(raw.title, MOST.title);
  if (title.length < 3) return refuse('VALIDATION', 'item_specs.title', 'Give it a name of at least 3 letters.');
  if (!CATEGORIES.includes(raw.category)) return refuse('VALIDATION', 'item_specs.category', 'Choose a category from the list.');
  if (!CONDITIONS.includes(raw.condition)) return refuse('VALIDATION', 'item_specs.condition', 'Say what condition it is in.');
  const description = block(raw.description, MOST.description);
  const brand = text(raw.brand, 80);
  const model = text(raw.model, 80);

  const facts = [];
  for (const fact of Array.isArray(raw.facts) ? raw.facts.slice(0, LIMITS.facts) : []) {
    const label = text(fact?.label, 40);
    const value = text(fact?.value, 120);
    if (label && value) facts.push({ label, value });
  }

  let dimensions = null;
  if (raw.dimensions && typeof raw.dimensions === 'object') {
    const picked = {};
    for (const key of ['w_in', 'd_in', 'h_in', 'weight_lb']) {
      const n = measure(raw.dimensions[key]);
      if (n != null) picked[key] = n;
    }
    if (Object.keys(picked).length) dimensions = picked;
  }

  const words = [title, description, brand, model, ...facts.flatMap((fact) => [fact.label, fact.value])];
  if (notAllowed(...words)) {
    return refuse('ITEM_NOT_ALLOWED', 'item_specs', "This isn't something that can be passed on through Pantopus.");
  }
  if (hasContactDetails(...words)) {
    return refuse('CONTACT_DETAILS_NOT_ALLOWED', 'item_specs.description',
      'Leave out phone numbers, emails, links and addresses. Pantopus shares the pickup details once it is settled.');
  }

  const list = Array.isArray(photoIds) ? photoIds.filter(Boolean).slice(0, LIMITS.photos) : [];
  if (!list.length) return refuse('VALIDATION', 'item_specs.photo_file_ids', 'Add at least one photo.');

  // Photos are kept by id, as every dispatch keeps them: who may see one reads its address at answer time.
  const specs = { title, category: raw.category, condition: raw.condition, description, photo_file_ids: list };
  if (brand) specs.brand = brand;
  if (model) specs.model = model;
  if (dimensions) specs.dimensions = dimensions;
  if (facts.length) specs.facts = facts;
  specs.comps = cleanComps(comps);
  return { ok: true, item_specs: specs };
}

/** Local comparables as priceIntelligenceService gave them, in cents; null when there were too few. */
function cleanComps(suggestion) {
  if (!suggestion || !(suggestion.comparable_count >= 3)) return null;
  const toCents = (dollars) => Math.round(Number(dollars) * 100);
  const out = {
    low_cents: toCents(suggestion.low), median_cents: toCents(suggestion.median), high_cents: toCents(suggestion.high),
    comparable_count: Number(suggestion.comparable_count), radius_miles: Number(suggestion.radius_miles) || null,
    basis: text(suggestion.basis, 300),
  };
  return [out.low_cents, out.median_cents, out.high_cents].every(Number.isSafeInteger) ? out : null;
}

/**
 * The terms an owner sets for one item.
 * @param {object} input     what was sent (any subset)
 * @param {{ mode: string, defaults?: object, previous?: object|null }} ctx
 *   defaults: the owner's selling defaults; previous: the item's stored terms when this is an edit
 */
function cleanTerms(input, { mode, defaults = {}, previous = null } = {}) {
  if (!MODES.includes(mode)) return refuse('VALIDATION', 'route_mode', 'Choose how to pass it on.');
  const raw = input && typeof input === 'object' ? input : {};
  const base = previous || defaults || {};
  const pick = (key) => (raw[key] !== undefined ? raw[key] : base[key]);

  const terms = { ask_cents: 0 };
  if (mode === 'item_sale') {
    const ask = cents(pick('ask_cents'));
    if (!(ask >= LIMITS.min_price_cents && ask <= LIMITS.max_price_cents)) {
      return refuse('VALIDATION', 'terms.ask_cents', 'Set a price between $5 and $5,000.');
    }
    terms.ask_cents = ask;
  }
  if (mode === 'item_rent') {
    const day = cents(pick('rent_day_cents'));
    if (!(day >= LIMITS.min_price_cents && day <= LIMITS.max_price_cents)) {
      return refuse('VALIDATION', 'terms.rent_day_cents', 'Set a daily price between $5 and $5,000.');
    }
    const deposit = pick('deposit_cents') == null ? 0 : cents(pick('deposit_cents'));
    // None, or at least what a card hold can be made for.
    if (!(deposit === 0 || (deposit >= LIMITS.min_price_cents && deposit <= LIMITS.max_deposit_cents))) {
      return refuse('VALIDATION', 'terms.deposit_cents', 'A deposit can be $5 to $500, or none.');
    }
    terms.rent_day_cents = day;
    terms.deposit_cents = deposit;
  }
  if (comesBack(mode)) {
    const days = pick('max_days') == null ? 1 : Number(pick('max_days'));
    if (!Number.isInteger(days) || days < 1 || days > LIMITS.rental_days) {
      return refuse('VALIDATION', 'terms.max_days', `It can be out for 1 to ${LIMITS.rental_days} days.`);
    }
    terms.max_days = days;
  }

  // Always true in this build: every person who can ask or offer has a verified home (the key is the table's own).
  terms.verified_only = true;
  terms.allow_runner = pick('allow_runner') === true;
  terms.access_kind = ACCESS_KINDS.includes(pick('access_kind')) ? pick('access_kind') : 'porch_pickup';
  const windows = cleanWindows(pick('pickup_windows'));
  if (!windows) return refuse('VALIDATION', 'terms.pickup_windows', 'Add at least one time people can come by.');
  terms.pickup_windows = windows;
  terms.version = previous ? (Number(previous.version) || 1) + 1 : 1;
  return { ok: true, terms };
}

/** The owner's selling defaults (HelperPreference.selling_defaults): set once, copied into each new item. */
function cleanSellingDefaults(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const windows = raw.pickup_windows === undefined || (Array.isArray(raw.pickup_windows) && raw.pickup_windows.length === 0) ? [] : cleanWindows(raw.pickup_windows);
  if (!windows) return refuse('VALIDATION', 'pickup_windows', 'One of the pickup times is not a time.');
  return {
    ok: true,
    selling_defaults: {
      verified_only: true,
      allow_runner: raw.allow_runner === true,
      access_kind: ACCESS_KINDS.includes(raw.access_kind) ? raw.access_kind : 'porch_pickup',
      pickup_windows: windows,
    },
  };
}

/** What a person is looking for. */
function cleanWant(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const query = text(raw.query, 80);
  if (query.length < 2) return refuse('VALIDATION', 'item_want.query', 'Say what you are looking for.');
  if (hasContactDetails(query)) return refuse('CONTACT_DETAILS_NOT_ALLOWED', 'item_want.query', 'Leave out phone numbers, emails, links and addresses.');
  const want = { query };
  if (raw.category != null) {
    if (!CATEGORIES.includes(raw.category)) return refuse('VALIDATION', 'item_want.category', 'Choose a category from the list.');
    want.category = raw.category;
  }
  if (raw.max_price_cents != null) {
    const max = cents(raw.max_price_cents);
    if (!(max >= 0 && max <= LIMITS.max_price_cents)) return refuse('VALIDATION', 'item_want.max_price_cents', 'That price is out of range.');
    want.max_price_cents = max;
  }
  const modes = [...new Set((Array.isArray(raw.modes) ? raw.modes : []).filter((mode) => MODES.includes(mode)))];
  want.modes = modes.length ? modes : ['item_sale', 'item_free'];
  const { min, max, default: fallback } = LIMITS.watch_radius_miles;
  const radius = raw.radius_miles == null ? fallback : Number(raw.radius_miles);
  if (!Number.isFinite(radius) || radius < min || radius > max) return refuse('VALIDATION', 'item_want.radius_miles', `Choose ${min} to ${max} miles.`);
  want.radius_miles = Math.round(radius * 10) / 10;
  return { ok: true, item_want: want };
}

const offerPacket = (itemSpecs, terms, server = {}) => {
  const packet = { schema_version: SCHEMA_VERSION, side: 'offer', item_specs: itemSpecs, terms };
  for (const key of SERVER_KEYS) if (server[key] != null) packet[key] = server[key];
  return packet;
};
/** A want's packet. `base`: the packet "What do you need?" already saved for it (its own keys are kept as they are). */
const wantPacket = (itemWant, base = {}) => ({ ...base, schema_version: SCHEMA_VERSION, side: 'want', item_want: itemWant });

const sideOf = (row) => (row?.dispatch_kind === 'item' ? (row.scope_packet?.side || null) : null);
/** An item someone put up. */
const isOffer = (row) => sideOf(row) === 'offer' && Boolean(row.scope_packet?.item_specs);
/** Something a person is looking for (a buy handed to a shop has no `item_want` and is not goods'). */
const isWant = (row) => sideOf(row) === 'want' && Boolean(row.scope_packet?.item_want);
const isGoods = (row) => isOffer(row) || isWant(row);

/**
 * The packet as one person reads it. The owner reads all of it but the server's own notes; anyone else reads the item
 * and the terms that concern them, never the owner's weekly windows (they get real times), the comparables, or the
 * notes. Built key by key: nothing is copied and trimmed.
 * @param {object} packet   Dispatch.scope_packet
 * @param {{ owner: boolean, titleOnly?: boolean }} viewer   titleOnly: a person whose offer ended
 * @param {Array<{id, url}>} [photos]  the item's photos, read by the caller for whoever may see them
 */
function forViewer(packet, { owner, titleOnly = false }, photos = []) {
  if (!packet || typeof packet !== 'object') return { schema_version: SCHEMA_VERSION };
  if (packet.side === 'want') {
    return owner ? { schema_version: SCHEMA_VERSION, side: 'want', item_want: packet.item_want || null } : { schema_version: SCHEMA_VERSION, side: 'want' };
  }
  const specs = packet.item_specs || {};
  const terms = packet.terms || {};
  if (!owner && titleOnly) return { schema_version: SCHEMA_VERSION, side: 'offer', item_specs: { title: specs.title || '' } };
  const shown = {
    title: specs.title || '', category: specs.category || null, condition: specs.condition || null, description: specs.description || '',
    ...(specs.brand ? { brand: specs.brand } : {}),
    ...(specs.model ? { model: specs.model } : {}),
    ...(specs.dimensions ? { dimensions: specs.dimensions } : {}),
    facts: Array.isArray(specs.facts) ? specs.facts : [],
    photos,
  };
  const shownTerms = {
    ask_cents: Number(terms.ask_cents) || 0,
    ...(terms.rent_day_cents != null ? { rent_day_cents: terms.rent_day_cents } : {}),
    ...(terms.deposit_cents != null ? { deposit_cents: terms.deposit_cents } : {}),
    ...(terms.max_days != null ? { max_days: terms.max_days } : {}),
    verified_only: true,
    allow_runner: terms.allow_runner === true,
    access_kind: ACCESS_KINDS.includes(terms.access_kind) ? terms.access_kind : 'porch_pickup',
    version: Number(terms.version) || 1,
  };
  if (!owner) return { schema_version: SCHEMA_VERSION, side: 'offer', item_specs: shown, terms: shownTerms };
  return {
    schema_version: SCHEMA_VERSION, side: 'offer',
    item_specs: { ...shown, comps: specs.comps || null },
    terms: { ...shownTerms, pickup_windows: Array.isArray(terms.pickup_windows) ? terms.pickup_windows : [] },
  };
}

module.exports = {
  SCHEMA_VERSION, ACCESS_KINDS, SERVER_KEYS, keptNotes,
  overLong, cleanItemSpecs, cleanComps, cleanTerms, cleanSellingDefaults, cleanWant,
  offerPacket, wantPacket, sideOf, isOffer, isWant, isGoods, forViewer, isPaid,
};
