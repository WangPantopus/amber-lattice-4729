'use strict';

// ============================================================
// What a customer can do with a service beside booking it: walk in, ask for an estimate, call, or use the business's own
// website. The business chooses them for each service in the "Book online" sheet. The choice is kept in the service's own
// private details; what customers see is worked out each time from what the business's page already shows to anyone, so a way
// goes the moment its phone, address, hours or website is taken off the page, and nothing becomes public by being chosen.
// Like booking itself, all of it waits for public_scheduling.
// ============================================================

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { clinicalDirectoryOnly } = require('../../utils/clinicalDirectory');
const { isUnpublishedBusiness } = require('../../utils/visibilityPolicy');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
const { audit } = require('../businessActing');
const { askable, canAskQuote } = require('../quotes/askForQuote');
const { soldAt } = require('../businessCommerce/soldAt');
const { saveUnchanged } = require('../businessCommerce/itemSaves');
const { hasOpenTimes, publicHours } = require('./businessHours');
const { schedulingOn } = require('./schedulingShared');

/** The kinds that are booked, and so have these ways. */
const KINDS = new Set(['service', 'class', 'rental']);
/** Where the choice is kept in the service's details. Only setServiceWays writes it (businessCommerce/batch.js ownDetails). */
const DETAIL = 'service_ways';
const LABELS = { walk_in: 'Walk in', estimate: 'Get an estimate', call: 'Call', provider_page: 'Use their website' };
/** In the order customers see them, after booking. */
const WAYS = Object.keys(LABELS);
const IN_SHEET = {
  walk_in: 'Shows your address and opening hours',
  estimate: 'Starts a message they send you',
  call: 'Shows your phone number',
  provider_page: 'Opens your website',
};

const fail = (statusCode, code, error, extra = {}) => Object.assign(new Error(error), { statusCode, code, safe: true, ...extra });
const inOrder = (keys) => WAYS.filter((key) => keys.includes(key));

/** The ways the business chose for an item, in order. */
function chosenOf(item) {
  const kept = item?.details?.[DETAIL];
  return KINDS.has(item?.kind) && Array.isArray(kept) ? inOrder(kept) : [];
}

/** The website as the page shows it: an http or https address, or null. */
function shownUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return ['https:', 'http:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

const shownPhone = (value) => (/\d{3}/.test(String(value || '')) ? String(value).trim() : null);

const isClinical = ({ name, description }) => clinicalDirectoryOnly(name, description) || clinicalDirectoryOnly(name) || clinicalDirectoryOnly(description);

/**
 * Each extra way of a service, whether or not it was chosen: what customers get of it, or why they can't have it.
 * @param {object} item  the service, with kind, name, description and available_at_location_ids
 * @param {object} page  what the business's page shows anyone: { profile, locations, hours, canAsk } (readPage)
 * @returns {Record<string, { way?: object, why_not?: string, fix?: string|null }>}
 */
function offered(item, { profile, locations, hours, canAsk }) {
  const at = soldAt(item, new Set(locations.map((place) => place.id)));
  const places = at ? locations.filter((place) => at.includes(place.id)) : locations;
  const shown = places.filter((place) => String(place.address || '').trim());
  const open = shown.filter((place) => hasOpenTimes({ hours: hours.filter((row) => row.location_id === place.id) }));
  const phone = shownPhone(profile.public_phone) || shown.map((place) => shownPhone(place.phone)).find(Boolean);
  const url = shownUrl(profile.website);
  const way = (key, detail, rest) => ({ way: { key, label: LABELS[key], detail, needs_sign_in: false, ...rest } });
  const without = (why, fix) => ({ why_not: why, fix });
  const now = open.some((place) => place.is_open_now === true) ? 'Open now'
    : open.every((place) => place.is_open_now === false) ? 'Closed now' : 'See the opening hours';
  return {
    walk_in: open.length ? way('walk_in', now, { location_ids: open.map((place) => place.id) })
      : shown.length ? without('Add your opening hours first.', 'hours')
        : without('Your page shows no address for this service.', 'location'),
    estimate: isClinical(item) ? without('Medical, dental and eye care offices are contacted directly.', null)
      : canAsk && askable(item) ? way('estimate', 'Starts a message you can edit before sending', { needs_sign_in: true })
        : without("Customers can't ask for a quote on your page.", null),
    call: phone ? way('call', phone, { phone }) : without('Add a public phone number first.', 'phone'),
    provider_page: url ? way('provider_page', url.hostname.replace(/^www\./, ''), { url: url.href })
      : without('Add your website to your page first.', 'website'),
  };
}

/** What customers see of the chosen ways. */
const shownWays = (item, chosen, page) => {
  const all = offered(item, page);
  return chosen.map((key) => all[key].way).filter(Boolean);
};

/**
 * What the business's page shows anyone of where it is, when it is open and how it is reached. `items`: the services it is read
 * for; a draft counts, as it will once it is published. Throws when it can't be read.
 */
async function readPage(businessId, { items, viewerId = null }) {
  const [{ data: profile, error }, { data: rows, error: placesError }] = await Promise.all([
    supabaseAdmin.from('BusinessProfile').select('business_type, public_phone, website').eq('business_user_id', businessId).maybeSingle(),
    supabaseAdmin.from('BusinessLocation').select(PUBLIC_LOCATION_COLUMNS).eq('business_user_id', businessId).eq('is_active', true).order('sort_order'),
  ]);
  if (error || placesError) throw error || placesError;
  const [times, canAsk] = await Promise.all([
    publicHours((rows || []).map(toPublicBusinessLocation)),
    canAskQuote({ businessId, businessType: profile?.business_type, items, viewerId }),
  ]);
  return { profile: profile || {}, ...times, canAsk };
}

/**
 * The old link of a service that can't be booked now, switched off or paused: what else its customer can do, or null. Null
 * too for a link that was never a public service of a published business, across a block, and when it can't be read: the link
 * then answers as it always has.
 */
async function otherWays({ slug, eventTypeSlug, viewerId = null }) {
  if (!schedulingOn()) return null;
  try {
    const { data: page, error } = await supabaseAdmin.from('BookingPage').select('id, owner_type, owner_id').ilike('slug', slug).maybeSingle();
    if (error) throw error;
    if (page?.owner_type !== 'business') return null;
    const businessId = page.owner_id;
    const { data: link, error: linkError } = await supabaseAdmin.from('EventType').select('catalog_item_id')
      .eq('page_id', page.id).eq('owner_type', 'business').eq('owner_id', businessId).eq('visibility', 'public')
      .ilike('slug', eventTypeSlug).not('catalog_item_id', 'is', null).maybeSingle();
    if (linkError) throw linkError;
    if (!link) return null;
    const { data: item, error: itemError } = await supabaseAdmin.from('BusinessCatalogItem')
      .select('id, name, description, kind, details, available_at_location_ids')
      .eq('id', link.catalog_item_id).eq('business_user_id', businessId).eq('status', 'active').maybeSingle();
    if (itemError) throw itemError;
    const chosen = chosenOf(item);
    if (!chosen.length) return null;
    const [unpublished, blocked] = await Promise.all([
      isUnpublishedBusiness(businessId),
      viewerId ? require('../blockService').isBlockedWithBusiness(viewerId, businessId) : false,
    ]);
    if (unpublished || blocked) return null;
    const [shown, { data: business, error: businessError }] = await Promise.all([
      readPage(businessId, { items: [item], viewerId }),
      supabaseAdmin.from('User').select('name, username').eq('id', businessId).maybeSingle(),
    ]);
    if (businessError) throw businessError;
    const ways = shownWays(item, chosen, shown);
    if (!ways.length || !business) return null;
    const places = new Set(ways.flatMap((way) => way.location_ids || []));
    const there = (rows, key) => rows.filter((row) => places.has(row[key]));
    return {
      service: item.name,
      item_id: item.id,
      business: { id: businessId, name: business.name, username: business.username },
      ways,
      locations: there(shown.locations, 'id'),
      hours: there(shown.hours, 'location_id'),
      special_hours: there(shown.special_hours, 'location_id'),
    };
  } catch (err) {
    logger.warn('serviceWays.other_ways_unread', { error: err.message });
    return null;
  }
}

/** The switches of the "Book online" sheet, for someone who may edit. */
function choicesFor(item, page) {
  const chosen = chosenOf(item);
  const all = offered(item, page);
  return WAYS.map((key) => ({
    key, label: LABELS[key], detail: IN_SHEET[key], on: chosen.includes(key),
    shown: chosen.includes(key) && Boolean(all[key].way), why_not: all[key].why_not || null, fix: all[key].fix || null,
  }));
}

const sameKeys = (one, other) => one.join() === other.join();

/**
 * Chooses a service's extra ways: `ways` are all that are wanted, `seen` those the sheet opened with. It switches no
 * booking on or off and tells nobody. Doing it twice changes nothing. Throws errors that carry { statusCode, code, safe }.
 */
async function setServiceWays({ businessId, itemId, actorUserId, ways, seen }) {
  const asked = inOrder(ways);
  const { data, error, unchanged } = await saveUnchanged({
    businessUserId: businessId, itemId, select: 'id', columns: 'name, description, kind, details, available_at_location_ids',
    write: async (item) => {
      if (!KINDS.has(item.kind)) throw fail(422, 'NOT_BOOKABLE', 'Only a service, class or rental has these choices.');
      const now = chosenOf(item);
      if (sameKeys(asked, now)) return null;
      if (!sameKeys(inOrder(seen), now)) throw fail(409, 'WAYS_CHANGED', 'Somebody else changed this. Look again before you save.');
      // One that was on may stay without what it needs: customers don't see it until that is back.
      const added = asked.filter((key) => !now.includes(key));
      const all = added.length ? offered(item, await readPage(businessId, { items: [item] })) : {};
      const lacking = added.find((key) => !all[key].way);
      if (lacking) throw fail(422, 'WAY_UNAVAILABLE', all[lacking].why_not, { way: lacking, fix: all[lacking].fix });
      const { [DETAIL]: _before, ...rest } = item.details || {};
      return { details: asked.length ? { ...rest, [DETAIL]: asked } : rest };
    },
  });
  if (error?.code === 'ITEM_BUSY') throw fail(409, 'ITEM_BUSY', 'Somebody else is changing this service. Please try again.');
  if (error) throw error;
  if (!data) throw fail(404, 'ITEM_NOT_FOUND', "That service isn't in this business's catalog.");
  if (!unchanged) {
    void audit({ businessUserId: businessId, actorUserId, action: 'catalog.ways_changed', targetType: 'BusinessCatalogItem', targetId: itemId, metadata: { ways: asked } });
  }
}

module.exports = { WAYS, DETAIL, chosenOf, shownWays, readPage, otherWays, choicesFor, setServiceWays };
