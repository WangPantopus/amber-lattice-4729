'use strict';

// Somebody on Pantopus lives here, so no business is shown here: which storefronts pinned from public permits, and which
// approved suggestions and corrections, are at the address of a Pantopus home (business-catalog-v2 Step 5, check 5; the
// build's other checks are in scripts/business-catalog/lib/storefronts.cjs). A suggestion or correction is checked when
// it is made and approved; this catches the home added afterwards.
//
// The homes are read whole the first time, when the catalog file changes and once an hour (a home that moved or was
// deleted), and between those only the ones added or changed since. Addresses are compared here and never kept: only
// the ids they hide are.

const addressKey = require('../propertyRecords/addressKey');
const { keyOf, compactKey, sameHouse, unitKey } = require('../propertyRecords/compactKey');
const catalog = require('../businessCatalog');

const PAGE = 1000;
const WHOLE_EVERY_MS = 60 * 60 * 1000;
// Read again a little before the last change seen: a change saved at the same moment may show up later.
const OVERLAP_MS = 2 * 60 * 1000;

let state = null; // { builtAt, wholeAt, since, hidden: Map(home id -> [listing id]) }

/** Homes in id order, the ones changed at or after `since` or all of them. */
async function* readHomes(since) {
  const supabaseAdmin = require('../../config/supabaseAdmin');
  for (let after = null; ;) {
    let query = supabaseAdmin.from('Home').select('id, address, address2, state, zipcode, updated_at');
    if (since) query = query.gte('updated_at', since);
    if (after) query = query.gt('id', after);
    const { data, error } = await query.order('id').limit(PAGE);
    if (error) throw error;
    yield* data || [];
    if (!data || data.length < PAGE) return;
    after = data[data.length - 1].id;
  }
}

/** Where a home is: { key, unit }, or null for an address that isn't a house on a street. */
function placeOf(home) {
  const zip = addressKey.zip5(home.zipcode);
  const lives = zip ? addressKey.parse(home.address, home.address2 || '', { state: home.state, zip }) : null;
  return lives?.form === 'street' ? { key: { zip5: zip, ...keyOf(lives, home.state) }, unit: unitKey(lives.unit) } : null;
}

/** The people's own listings (suggestions, corrections) by house number and ZIP: Map('zip|number' -> [{ id, key, unit }]). */
function byHouse(listings) {
  const out = new Map();
  for (const { pantopus_id: id, street, state: st, zipcode } of listings) {
    const key = compactKey(street, zipcode, st);
    if (!key) continue;
    const house = `${key.zip5}|${key.house_num}`;
    if (!out.has(house)) out.set(house, []);
    out.get(house).push({ pantopus_id: id, ...key, unit: unitKey(addressKey.parse(street, '', { state: st, zip: key.zip5 })?.unit) });
  }
  return out;
}

/**
 * The ids of the listings at a Pantopus home's address, whichever way each side writes it. A home in a unit hides only
 * what is in that unit: the shop on the ground floor stays.
 * @param {object[]} listings  approved suggestions and corrections: { pantopus_id, street, state, zipcode }
 * @returns {Promise<Set<string>>} rejects when the homes can't be read, so nothing unchecked is shown
 */
async function listingsAtHomes(listings) {
  const { built_at: builtAt } = catalog.status();
  const whole = !state || state.builtAt !== builtAt || Date.now() - state.wholeAt > WHOLE_EVERY_MS;
  const next = whole ? { builtAt, wholeAt: Date.now(), since: null, hidden: new Map() } : { ...state, hidden: new Map(state.hidden) };
  const suggested = byHouse(listings);
  let newest = next.since ? Date.parse(next.since) + OVERLAP_MS : 0;
  for await (const home of readHomes(next.since)) {
    newest = Math.max(newest, Date.parse(home.updated_at) || 0);
    next.hidden.delete(home.id);
    const at = placeOf(home);
    if (!at) continue;
    const there = [
      ...catalog.storefrontsAt(at.key),
      ...(suggested.get(`${at.key.zip5}|${at.key.house_num}`) || []).filter((listing) => sameHouse(listing, at.key)),
    ].filter((listing) => !at.unit || at.unit === listing.unit);
    if (there.length) next.hidden.set(home.id, there.map((listing) => listing.pantopus_id));
  }
  next.since = newest ? new Date(newest - OVERLAP_MS).toISOString() : null;
  state = next;
  return new Set([...next.hidden.values()].flat());
}

module.exports = { listingsAtHomes };
