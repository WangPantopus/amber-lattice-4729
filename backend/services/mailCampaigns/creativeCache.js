'use strict';

/**
 * A campaign's creative, kept in memory (Wave E, E-PR2).
 *
 * A campaign's creative is locked once it is funded, and it is stored once (AdCampaign.creative_payload), never per
 * home. The shelf reads a home's compact delivery rows and takes the creative from here, so the morning's reads cost
 * no join for the creative: a campaign is read from the database once per process every 15 minutes, however many
 * homes open their mailbox. Keyed by campaign id; an entry carries its creative_version.
 *
 * What is kept is what a resident may see: the creative, the business's public name, picture and verified state, and
 * (server-side only, for the distance on the shelf row) the business location's coordinates.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { PANTOPUS_VERIFIED_STATUSES } = require('../../utils/businessConstants');

const TTL_MS = 15 * 60 * 1000;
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
    .select('id, business_user_id, business_location_id, format, audience_mode, creative_payload, creative_version, ends_at')
    .in('id', ids);
  if (error) throw new Error(error.message);
  const businessIds = [...new Set((campaigns || []).map((c) => c.business_user_id))];
  const locationIds = [...new Set((campaigns || []).map((c) => c.business_location_id).filter(Boolean))];
  if (businessIds.length === 0) return [];
  const [users, profiles, locations] = await Promise.all([
    supabaseAdmin.from('User').select('id, name, username, profile_picture_url').in('id', businessIds),
    supabaseAdmin.from('BusinessProfile').select('business_user_id, verification_status, categories').in('business_user_id', businessIds),
    locationIds.length
      ? supabaseAdmin.from('BusinessLocation').select('id, location, city').in('id', locationIds)
      : Promise.resolve({ data: [] }),
  ]);
  for (const read of [users, profiles, locations]) if (read.error) throw new Error(read.error.message);
  const userById = new Map((users.data || []).map((u) => [u.id, u]));
  const profileById = new Map((profiles.data || []).map((b) => [b.business_user_id, b]));
  const locationById = new Map((locations.data || []).map((l) => [l.id, l]));
  return (campaigns || []).map((c) => {
    const user = userById.get(c.business_user_id) || {};
    const profile = profileById.get(c.business_user_id) || {};
    const location = locationById.get(c.business_location_id) || null;
    const point = location ? parsePostGISPoint(location.location) : null;
    const payload = c.creative_payload || {};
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
        city: location?.city || null,
      }),
      headline: payload.headline || null,
      subline: payload.subline || null,
      body: payload.body || null,
      hero_image_url: payload.hero_image_url || null,
      cta: payload.cta || null,
      fine_print: payload.fine_print || null,
      offer: payload.offer ? Object.freeze({ ...payload.offer }) : null,
      // Never sent to a resident as coordinates: only used to work out the distance from their own home.
      location: point && Number.isFinite(point.latitude) ? Object.freeze({ lat: point.latitude, lng: point.longitude }) : null,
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
      cache.set(creative.campaign_id, { until: now + TTL_MS, creative });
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
