'use strict';

/**
 * What the public MCP server may know about one business (M-INV-1, M-INV-2, M-INV-4): only a published business
 * account, only its active locations, and never the street of a place that keeps its address private.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { hidesAddress } = require('../services/businessLocations');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../services/businessAddressService');
const { PANTOPUS_VERIFIED_STATUSES } = require('../utils/businessConstants');
const { publicHours } = require('../services/scheduling/businessHours');
const { readByIds } = require('../services/businessMoney/shared');
const { pickupAt } = require('../services/businessCommerce/soldAt');
const { trustFor } = require('../services/businessClaim/trust');
const { isInternalBusinessEmail } = require('../services/businessClaim/internalEmail');
const { text, website } = require('./sanitize');
const { toolError } = require('./results');

const USERNAME = /^[a-zA-Z0-9._-]{2,60}$/;
const TRUST_WAIT_MS = 1200;

/**
 * A published business by its username: { user, profile }. An unknown name, a personal account and a business that is
 * not published all answer the same BUSINESS_NOT_FOUND, so nothing tells a draft from a name nobody has.
 */
async function publishedBusiness(username) {
  const missing = () => toolError('BUSINESS_NOT_FOUND', 'No published business on Pantopus has that username.');
  if (typeof username !== 'string' || !USERNAME.test(username)) throw missing();
  const { data: users, error } = await supabaseAdmin.from('User')
    .select('id, username, name, tagline, bio, average_rating, review_count')
    .in('username', [...new Set([username, username.toLowerCase()])]).eq('account_type', 'business').limit(2);
  if (error) throw new Error(error.message);
  const user = (users || []).find((row) => row.username === username) || (users || [])[0];
  if (!user) throw missing();
  const { data: profile, error: profileError } = await supabaseAdmin.from('BusinessProfile')
    .select('business_type, categories, description, website, public_phone, public_email, verification_status, primary_location_id')
    .eq('business_user_id', user.id).eq('is_published', true).maybeSingle();
  if (profileError) throw new Error(profileError.message);
  if (!profile) throw missing();
  return { user, profile };
}

const verified = (status) => PANTOPUS_VERIFIED_STATUSES.has(status);

/**
 * How a person reaches the business, as its public page shows it to anyone: the phone, email and website its owner put there,
 * each null where there is none or the owner took it off. Never the account's own email, an address of ours that stands in
 * for one, or a location's or staff member's number.
 */
function publicContact(profile) {
  const email = text(profile.public_email, 254);
  return {
    call: text(profile.public_phone, 30),
    write: email && !isInternalBusinessEmail(email) ? email : null,
    website: website(profile.website),
  };
}

/** The categories a business chose, as plain words. */
const categoriesOf = (list) => (Array.isArray(list) ? list : []).map((entry) => text(entry, 40)).filter(Boolean).slice(0, 8);

/** "Camas, WA", from a row's city and state. */
function areaLabel(city, state) {
  return [text(city, 60), text(state, 30)].filter(Boolean).join(', ') || null;
}

/**
 * The street address a location shows to anyone, or null. Stricter than the page: a home-based, service-area or
 * mailing-only place never has one here, whatever else its row says, and neither does a row whose type is missing.
 */
function publicAddress(row) {
  if (!row || !row.location_type || hidesAddress(row.location_type)) return null;
  const shown = toPublicBusinessLocation(row);
  if (!shown || !shown.address) return null;
  const line = [shown.address, shown.address2].map((part) => text(part, 80)).filter(Boolean).join(', ');
  const town = [areaLabel(shown.city, shown.state), text(shown.zipcode, 12)].filter(Boolean).join(' ');
  return text([line, town].filter(Boolean).join(', '), 200);
}

/** These locations' rows, by id (active ones only). Throws when they can't be read. */
async function locationRows(locationIds) {
  const rows = await readByIds(locationIds, (ids) => supabaseAdmin.from('BusinessLocation')
    .select(PUBLIC_LOCATION_COLUMNS).in('id', ids).eq('is_active', true));
  return new Map(rows.map((row) => [String(row.id), row]));
}

/**
 * A business's main location, or the one place its orders are picked up at where that is somebody's home (soldAt.pickupAt), with its hours: { row, shown, hours, special } where `shown` carries `is_open_now`.
 * `row` is the stored row (for publicAddress); null when the business has no active location. `itemIds`: a bag's items; where the
 * main location isn't offered by the bag or doesn't sell all of them, the one eligible alternative.
 * `needsChoice`: the shopper must choose on the store page. `several`: the business has more than one location.
 */
async function mainLocation(businessUserId, primaryLocationId = null, itemIds = []) {
  const [{ data, error }, { data: items, error: unread }] = await Promise.all([
    supabaseAdmin.from('BusinessLocation').select(PUBLIC_LOCATION_COLUMNS)
      .eq('business_user_id', businessUserId).eq('is_active', true).order('sort_order'),
    itemIds.length ? supabaseAdmin.from('BusinessCatalogItem').select('id, available_at_location_ids').eq('business_user_id', businessUserId).in('id', itemIds) : { data: [] },
  ]);
  if (error || unread) throw new Error((error || unread).message);
  const rows = data || [];
  const main = pickupAt(rows, primaryLocationId);
  const sellsAll = (row) => (items || []).every(({ available_at_location_ids: at }) => !at?.length || at.includes(row.id));
  let row = main;
  if (main && itemIds.length) {
    // Match the store's pickupPlaces. A hidden primary is only offered when there are no customer-facing locations.
    const places = rows.filter((candidate) => {
      const shown = toPublicBusinessLocation(candidate);
      return shown.address && !shown.is_home_based;
    });
    const eligible = (places.length ? places : [main]).filter(sellsAll);
    if (!eligible.includes(main)) {
      if (eligible.length !== 1) return { needsChoice: true };
      row = eligible[0];
    }
  }
  if (!row) return { row: null, shown: null, hours: [], special: [] };
  const read = await publicHours([toPublicBusinessLocation(row)]);
  return { row, shown: read.locations[0], hours: read.hours || [], special: read.special_hours || [], several: rows.length > 1 };
}

/**
 * The official lines on a business's file (a licence, a registration) that read well, as short texts. Waits a moment
 * at most: a slow records read leaves a result without them, never late.
 */
async function trustLines(businessUserId) {
  let timer;
  const waited = new Promise((resolve) => { timer = setTimeout(() => resolve(null), TRUST_WAIT_MS); });
  try {
    const trust = await Promise.race([trustFor(businessUserId, null).catch(() => null), waited]);
    return (trust?.trust_lines || []).map((line) => ({
      text: text(line.text, 160), state: text(line.state, 20), source: text(line.source_label, 80), checked_on: text(line.checked_on, 10),
    })).filter((line) => line.text);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { USERNAME, publishedBusiness, publicContact, verified, categoriesOf, areaLabel, publicAddress, locationRows, mainLocation, trustLines };
