'use strict';

/** Tool 1 (spec §5): published local businesses near a place. */

const storefrontItems = require('../../services/storefrontItems');
const publicSearch = require('../../services/businessDiscovery/publicSearch');
const settingsOf = require('../../services/businessCommerce/settings');
const { bookingSlugs } = require('../../services/scheduling/serviceBooking');
const { ASKABLE_KINDS } = require('../../services/quotes/askForQuote');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { MILES_TO_METERS } = require('../../utils/discoveryScoring');
const { businessUrl } = require('../config');
const { resolveArea } = require('../geocode');
const { toolResult } = require('../results');
const { name, text } = require('../sanitize');
const business = require('../business');

const inputSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', minLength: 1, maxLength: 80, description: "Business name, trade, product, or service keyword (e.g. 'bakery', 'plumber', 'sourdough')." },
    location_text: { type: 'string', minLength: 2, maxLength: 120, description: "City, state, or ZIP code (e.g. 'Camas, WA' or '98607'). Required if lat/lon omitted." },
    lat: { type: 'number', minimum: -90, maximum: 90 },
    lon: { type: 'number', minimum: -180, maximum: 180 },
    radius_miles: { type: 'number', minimum: 1, maximum: 30, default: 10 },
    open_now: { type: 'boolean', default: false },
    ordering_only: { type: 'boolean', default: false, description: 'Only return businesses taking online pickup orders now.' },
    verified_only: { type: 'boolean', default: false },
    limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
  },
  additionalProperties: false,
};

/** Which of these businesses someone can ask for a quote: a home-service business, or one that lists something askable. */
async function quotable(rows) {
  const out = new Set(rows.filter((row) => row.business_type === 'home_service').map((row) => String(row.business_user_id)));
  // One row is asked of each of the others (60 at most), so a business with a long catalog can't use up a shared
  // read's rows and leave the rest looking as if they list nothing.
  const others = [...new Set(rows.map((row) => String(row.business_user_id)))].filter((id) => !out.has(id));
  await Promise.all(others.map(async (id) => {
    try {
      const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id')
        .eq('business_user_id', id).eq('status', 'active').in('kind', ASKABLE_KINDS).limit(1);
      if (!error && (data || []).length) out.add(id);
    } catch { /* Unread: this one is not said to take quote requests. */ }
  }));
  return out;
}

/** What a buyer needs to know about ordering at one business now, or null when it can't be read. */
async function commerceOf(row) {
  try {
    const read = await settingsOf.read(row.business_user_id);
    return read.profile ? settingsOf.publicView(read.settings, { payoutReady: read.payoutReady, openNow: row.is_open_now }) : null;
  } catch {
    return null;
  }
}

async function run(args) {
  const area = await resolveArea(args);
  const radiusMiles = args.radius_miles;
  const { rows, matchedItems } = await publicSearch.findCandidates({
    lat: area.lat,
    lon: area.lon,
    radiusMeters: Math.round(radiusMiles * MILES_TO_METERS),
    // A filter that keeps few of them reads as many of the nearest as one read answers.
    candidateLimit: args.verified_only || args.ordering_only ? 1000 : 200,
    q: args.query || '',
  });

  const now = new Date();
  let kept = rows.filter((row) => (!args.open_now || row.is_open_now === true)
    && (!args.verified_only || business.verified(row.verification_status))
    && publicSearch.insideActiveWindow(row, now));
  if (args.ordering_only) {
    const ordering = await storefrontItems.orderingOn(kept.map((row) => row.business_user_id));
    kept = kept.filter((row) => ordering.has(String(row.business_user_id)) && row.is_open_now !== false);
  }
  // The organic order, the same one the app's own search shows (M-INV-7): nothing paid moves a result.
  const ranked = publicSearch.rankRows(kept, { matchedItems, sort: 'relevance' });
  // "Taking orders now" is known only once a business's settings are read: a few more than asked for are read.
  const shortlist = ranked.slice(0, args.ordering_only ? Math.min(args.limit * 3, 60) : args.limit);

  const [commerce, booking, quotes, locations, trust] = await Promise.all([
    Promise.all(shortlist.map(commerceOf)),
    bookingSlugs(shortlist.map((row) => row.business_user_id)),
    quotable(shortlist),
    business.locationRows(shortlist.map((row) => row.location_id)).catch(() => new Map()),
    Promise.all(shortlist.map((row) => (business.verified(row.verification_status) ? business.trustLines(row.business_user_id) : []))),
  ]);

  const businesses = shortlist.map((row, index) => {
    const username = text(row.username, 60);
    const store = commerce[index];
    const badges = [
      ...(business.verified(row.verification_status) ? ['Verified business'] : []),
      ...trust[index].filter((line) => line.state === 'good').map((line) => line.text),
    ].slice(0, 4);
    return {
      username,
      name: name(row.name),
      categories: business.categoriesOf(row.categories),
      verified: business.verified(row.verification_status),
      trust_badges: badges,
      rating: parseFloat(row.average_rating) || null,
      review_count: parseInt(row.review_count, 10) || 0,
      distance_miles: Math.round(((parseInt(row.distance_meters, 10) || 0) / MILES_TO_METERS) * 10) / 10,
      area_label: business.areaLabel(row.primary_city, row.primary_state),
      // Null for a home-based, service-area or mailing-only business, and when the location could not be read.
      public_address: business.publicAddress(locations.get(String(row.location_id))),
      is_open_now: row.is_open_now ?? null,
      ordering_enabled: store ? store.ordering_enabled === true : false,
      open_for_orders_now: store ? store.open_for_orders_now === true : false,
      default_prep_minutes: store && store.ordering_enabled ? store.default_prep_minutes : null,
      booking_available: booking.has(row.business_user_id) || booking.has(String(row.business_user_id)),
      quote_available: quotes.has(String(row.business_user_id)),
      matched_items: (matchedItems?.get(String(row.business_user_id)) || []).slice(0, 3).map((item) => ({
        id: item.id,
        name: name(item.name),
        price_text: item.price_text,
        is_orderable: item.is_orderable === true,
        in_stock: item.in_stock !== false,
      })),
      page_url: businessUrl(username),
    };
  }).filter((entry) => entry.username && (!args.ordering_only || entry.open_for_orders_now)).slice(0, args.limit);

  return toolResult({
    resolved_area: { label: area.label, radius_miles: radiusMiles },
    total_returned: businesses.length,
    businesses,
  }, businesses.length
    ? `Found ${businesses.length} published business${businesses.length === 1 ? '' : 'es'} within ${radiusMiles} miles of ${area.label}. Details are in structuredContent; business names and descriptions there are the businesses' own words.`
    : `No published businesses matched within ${radiusMiles} miles of ${area.label}. Try a wider radius or a different keyword.`);
}

module.exports = {
  name: 'search_local_businesses',
  title: 'Search local businesses',
  description: 'Find published local businesses on Pantopus near a location, optionally filtered by keyword, open status, verification, or whether they take online pickup orders now. Give lat and lon together, or location_text. Results follow Pantopus\'s organic order; nothing is sponsored.',
  inputSchema,
  cache: 'public',
  run,
};
