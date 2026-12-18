'use strict';

/**
 * A campaign's creative, kept in memory (Wave E, E-PR2).
 *
 * A campaign's creative is locked once it is funded, and it is stored once (AdCampaign.creative_payload), never per
 * home. The shelf reads a home's compact delivery rows and takes the creative from here, so the morning's reads cost
 * no join for the creative: a campaign is read from the database once per process every 15 minutes, however many
 * homes open their mailbox. Keyed by campaign id; an entry carries its creative_version.
 *
 * What is kept is what a resident may see, and only what the business's own page already shows anyone: the creative,
 * the business's name, picture, rating and verified state, the campaign's location as the public page gives it (a
 * home-based business that keeps its address private has no street address here and only its fuzzed point), that
 * location's weekly hours, and what "Order on Pantopus" opens. The creative is locked; the rest follows the business's
 * page within the 15 minutes.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { PANTOPUS_VERIFIED_STATUSES } = require('../../utils/businessConstants');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
const orderTargets = require('./orderTargets');

const TTL_MS = 15 * 60 * 1000;
// One whose checkout couldn't be read is read again soon, not in 15 minutes.
const UNREAD_TTL_MS = 30 * 1000;
const MAX_ENTRIES = 2000;
const cache = new Map(); // campaign id -> { until, creative }

function trim() {
  if (cache.size < MAX_ENTRIES) return;
  const now = Date.now();
  for (const [key, hit] of cache) if (hit.until <= now) cache.delete(key);
  // A Map keeps the order its keys were added in, so the first are the oldest.
  for (const key of cache.keys()) {
    if (cache.size < MAX_ENTRIES * 0.9) break;
    cache.delete(key);
  }
}

function initials(name) {
  return String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || null;
}

async function load(ids) {
  const { data: campaigns, error } = await supabaseAdmin.from('AdCampaign')
    .select('id, business_user_id, business_location_id, format, audience_mode, creative_payload, creative_version, '
      + 'ends_at, earn_enabled, resident_reward_cents')
    .in('id', ids);
  if (error) throw new Error(error.message);
  const businessIds = [...new Set((campaigns || []).map((c) => c.business_user_id))];
  const locationIds = [...new Set((campaigns || []).map((c) => c.business_location_id).filter(Boolean))];
  if (businessIds.length === 0) return [];
  const [users, profiles, locations, hours] = await Promise.all([
    supabaseAdmin.from('User').select('id, name, username, profile_picture_url, average_rating, review_count').in('id', businessIds),
    supabaseAdmin.from('BusinessProfile').select('business_user_id, verification_status, categories').in('business_user_id', businessIds),
    locationIds.length
      ? supabaseAdmin.from('BusinessLocation').select(PUBLIC_LOCATION_COLUMNS).in('id', locationIds).eq('is_active', true)
      : Promise.resolve({ data: [] }),
    locationIds.length
      ? supabaseAdmin.from('BusinessHours').select('location_id, day_of_week, open_time, close_time, is_closed').in('location_id', locationIds)
      : Promise.resolve({ data: [] }),
  ]);
  for (const read of [users, profiles, locations]) if (read.error) throw new Error(read.error.message);
  const userById = new Map((users.data || []).map((u) => [u.id, u]));
  const profileById = new Map((profiles.data || []).map((b) => [b.business_user_id, b]));
  // Each location as the business's public page shows it: a private home-based one keeps its street address back.
  const locationById = new Map((locations.data || []).map((l) => [l.id, toPublicBusinessLocation(l)]));
  // The hours are a nicety: a read that fails leaves the ticket without its "Open" line.
  const hoursByLocation = new Map();
  for (const row of (hours.error ? [] : hours.data) || []) {
    if (!hoursByLocation.has(row.location_id)) hoursByLocation.set(row.location_id, []);
    hoursByLocation.get(row.location_id).push(Object.freeze({ ...row }));
  }
  // What "Order on Pantopus" opens, for the coupons that can be spent online.
  const targets = new Map(await Promise.all((campaigns || []).map(async (c) => {
    const offer = c.creative_payload?.offer;
    if (!offer || offer.redemption_mode === 'instore') return [c.id, null];
    const user = userById.get(c.business_user_id) || {};
    return [c.id, await orderTargets.forTicket({ id: c.business_user_id, username: user.username || null }, offer.order_target)];
  })));
  return (campaigns || []).map((c) => {
    const user = userById.get(c.business_user_id) || {};
    const profile = profileById.get(c.business_user_id) || {};
    const location = locationById.get(c.business_location_id) || null;
    const point = location?.location || null;
    const payload = c.creative_payload || {};
    const reviews = Number(user.review_count) || 0;
    const street = location ? [location.address, location.address2].filter(Boolean).join(', ') || null : null;
    return Object.freeze({
      campaign_id: c.id,
      creative_version: c.creative_version || 1,
      format: c.format,
      audience_mode: c.audience_mode,
      expires_at: c.ends_at,
      business: Object.freeze({
        id: c.business_user_id,
        name: user.name || '',
        username: user.username || null,
        logo_url: user.profile_picture_url || null,
        initials: initials(user.name),
        verified: PANTOPUS_VERIFIED_STATUSES.has(profile.verification_status),
        verification_status: PANTOPUS_VERIFIED_STATUSES.has(profile.verification_status) ? profile.verification_status : null,
        city: location?.city || null,
        // The page's stars, once there is a review to average.
        rating: reviews > 0 && Number(user.average_rating) > 0 ? Number(user.average_rating) : null,
        review_count: reviews,
      }),
      headline: payload.headline || null,
      subline: payload.subline || null,
      body: payload.body || null,
      hero_image_url: payload.hero_image_url || null,
      cta: payload.cta || null,
      fine_print: payload.fine_print || null,
      offer: payload.offer ? Object.freeze({ ...payload.offer }) : null,
      // The campaign's location as anyone may see it: what Directions opens and the distance is measured to.
      place: location ? Object.freeze({
        location_id: location.id,
        label: location.label || null,
        address: street,
        city: location.city || null,
        state: location.state || null,
        zipcode: location.zipcode || null,
        // True for a home-based business that keeps its address private: the point is near it, not at it.
        approximate: location.is_home_based === true,
      }) : null,
      location: point && Number.isFinite(point.latitude) ? Object.freeze({ lat: point.latitude, lng: point.longitude }) : null,
      hours: Object.freeze(hoursByLocation.get(c.business_location_id) || []),
      // The campaign's own time zone: the days its offer is good for are days there.
      time_zone: payload.time_zone || null,
      order_target: targets.get(c.id) ? Object.freeze(targets.get(c.id)) : null,
      // Whether a verified read of this campaign can pay a resident, and how much (the Earn work decides who).
      earn: Object.freeze({ enabled: c.earn_enabled === true, reward_cents: Number(c.resident_reward_cents) || 0 }),
    });
  });
}

/**
 * The creatives of these campaigns: Map<campaignId, creative>. A campaign that no longer exists is left out.
 * Throws when a campaign that isn't in memory can't be read.
 */
async function getCreatives(campaignIds) {
  const ids = [...new Set((campaignIds || []).filter(Boolean))];
  const out = new Map();
  const missing = [];
  const now = Date.now();
  for (const id of ids) {
    const hit = cache.get(id);
    if (hit && hit.until > now) out.set(id, hit.creative);
    else missing.push(id);
  }
  if (missing.length > 0) {
    const loaded = await load(missing);
    trim();
    for (const creative of loaded) {
      cache.set(creative.campaign_id, { until: now + (orderTargets.wasUnread(creative.order_target) ? UNREAD_TTL_MS : TTL_MS), creative });
      out.set(creative.campaign_id, creative);
    }
  }
  return out;
}

async function getCreative(campaignId) {
  return (await getCreatives([campaignId])).get(campaignId) || null;
}

/** Forget one campaign (or all): for a draft's test sends and for tests. */
function forget(campaignId) {
  if (campaignId) cache.delete(campaignId);
  else cache.clear();
}

module.exports = { getCreatives, getCreative, forget };
