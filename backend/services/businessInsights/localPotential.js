'use strict';

/**
 * Local verified-home potential for a business (spec 4.3; F-INV-3, F-INV-5): its location's banded verified-home
 * reach from services/place/densityReader.js (the one audited place a verified-home count is read) and the local
 * requests in its categories, cached 5 minutes a business (for an hour after that, served while a fresh one is
 * computed in the background). The Digital Mailbox card it previews is labeled as such and
 * never promises organic Pulse or map rank.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { localPotentialForBusiness, POTENTIAL_RADII_MILES } = require('../place/densityReader');
const { potentialCache, POTENTIAL_STALE_MS } = require('./cache');

// A location people walk into. Every other kind (a home, a service area, a mailing address, one not yet known) is
// treated as a private address: measured from its geohash-5 cell, with no 1-mile radius.
const STOREFRONT_TYPES = new Set(['storefront', 'office', 'warehouse']);

async function readPlace(businessId) {
  const [locations, profile] = await Promise.all([
    supabaseAdmin.from('BusinessLocation').select('location, location_type, service_area, is_primary, sort_order')
      .eq('business_user_id', businessId).eq('is_active', true)
      .order('is_primary', { ascending: false }).order('sort_order', { ascending: true }).limit(10),
    supabaseAdmin.from('BusinessProfile').select('categories, service_area').eq('business_user_id', businessId).maybeSingle(),
  ]);
  if (locations.error) throw new Error(locations.error.message);
  if (profile.error) throw new Error(profile.error.message);
  for (const loc of locations.data || []) {
    const point = loc.location ? parsePostGISPoint(loc.location) : null;
    if (point) return { loc, point, profile: profile.data || {} };
  }
  return { loc: null, point: null, profile: profile.data || {} };
}

async function computePotential(businessId) {
  const { loc, point, profile } = await readPlace(businessId);
  if (!point) {
    // No place on the map yet: nothing to measure around.
    return { is_home_based: false, default_radius_miles: 3, radii: [], category_demand_30d: null };
  }
  const isHomeBased = !STOREFRONT_TYPES.has(String(loc.location_type || ''));
  const radius = Number(profile.service_area?.radius_miles ?? loc.service_area?.radius_miles);
  const potential = await localPotentialForBusiness({
    latitude: point.latitude,
    longitude: point.longitude,
    isHomeBased,
    radiiMiles: POTENTIAL_RADII_MILES,
    categories: Array.isArray(profile.categories) ? profile.categories : [],
    serviceRadiusMiles: Number.isFinite(radius) ? radius : null,
  });
  // Fails closed: no numbers rather than a guess, and nothing cached.
  if (!potential) throw new Error('Local potential unavailable');
  return potential;
}

function mailCta(businessId, potential, mailOn) {
  return {
    available: Boolean(mailOn),
    // The web's Mail & Offers tab; the phone apps open their own screen.
    href: `/app/businesses/${businessId}/dashboard?tab=mail`,
    headline: potential?.is_home_based ? 'Reach verified homes in your area' : 'Reach verified homes near your storefront',
    subcopy: "Digital Mailbox postcards and coupons arrive directly in verified residents' Mail — no printing or postage waste.",
  };
}

/** The business's local potential (cached 5 minutes), with the Digital Mailbox card for this caller. */
async function localPotentialSection(businessId, { mailOn = false, fresh = false } = {}) {
  const { value } = await potentialCache.getOrCompute(businessId, () => computePotential(businessId), {
    fresh, minAgeMs: 60_000, staleOf: () => POTENTIAL_STALE_MS,
  });
  return { ...value, mail_cta: mailCta(businessId, value, mailOn) };
}

module.exports = { localPotentialSection, STOREFRONT_TYPES };
