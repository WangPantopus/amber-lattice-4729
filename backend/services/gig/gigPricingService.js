/** Local price suggestions from comparable public records. No national fallback. */
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { haversineMiles } = require('../../utils/geo');
const { applyLocationPrivacy, widenRadiusMeters } = require('../marketplace/locationPrivacy');
const { HOURS, lengthFor, startingPrice } = require('../../config/gigStartingPrices');

function percentile(sortedArr, p) {
  if (sortedArr.length === 0) return 0;
  if (sortedArr.length === 1) return sortedArr[0];

  const index = (p / 100) * (sortedArr.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);

  if (lower === upper) return sortedArr[lower];

  const fraction = index - lower;
  return sortedArr[lower] + fraction * (sortedArr[upper] - sortedArr[lower]);
}

const LENGTH_WORDS = { 0.5: 'about 30 minutes', 1: 'about an hour', 2: 'about 2 hours', 4: 'about half a day' };

/** Up to three whole-dollar amounts the apps show as buttons: the low end, a round one between, and the high end. */
function suggestedPrices({ low, high }) {
  const [least, most] = [Math.round(low), Math.round(high)];
  const middle = Math.sqrt(low * high);
  const step = middle < 100 ? 5 : 10;
  const round = Math.round(middle / step) * step;
  return [...new Set([least, ...(round > least && round < most ? [round] : []), most])].filter((amount) => amount > 0);
}

/**
 * The typical price for a job of this kind and length: what neighbors paid nearby once three such jobs are finished
 * (`source: 'local'`), else our own starting estimate (`source: 'estimate'`), else null.
 */
async function typicalPrice({ category, latitude, longitude, radiusMiles, durationHours }) {
  const length = lengthFor(durationHours);
  if (!category || !length) return null;
  const at = HOURS.indexOf(length);
  const local = await getGigPriceBenchmark({ category, latitude, longitude, radiusMiles,
    hours: { min: at ? (HOURS[at - 1] + length) / 2 : 0, max: at < HOURS.length - 1 ? (length + HOURS[at + 1]) / 2 : 6 } });
  if (local) return { ...local, source: 'local', duration_hours: length, suggested: suggestedPrices(local) };
  const range = startingPrice(category, length);
  return range && { ...range, median: Math.round((range.low + range.high) / 2), comparable_count: 0, category,
    source: 'estimate', duration_hours: length, suggested: suggestedPrices(range),
    basis: `Our estimate for ${LENGTH_WORDS[length]}, not prices from your area` };
}

async function getGigPriceBenchmark({ category, latitude, longitude, radiusMiles = 15, durationHours, hours = null }) {
  if (durationHours !== undefined) return typicalPrice({ category, latitude, longitude, radiusMiles, durationHours });
  // Missing/invalid geography is not permission to query a national sample.
  if (!category || !Number.isFinite(latitude) || !Number.isFinite(longitude)
    || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
    || !Number.isFinite(radiusMiles) || radiusMiles <= 0 || radiusMiles > 100) return null;
  try {
    const near = { p_category: category, p_lat: latitude, p_lng: longitude, p_radius_meters: widenRadiusMeters(radiusMiles * 1609.344) };
    const { data, error } = hours
      ? await supabaseAdmin.rpc('local_gig_price_comparables', { ...near, p_min_hours: hours.min, p_max_hours: hours.max })
      : await supabaseAdmin.rpc('local_price_comparables', { ...near, p_kind: 'gig', p_condition: null });
    if (error) throw error;
    // Use the public point even for owners. Changing the query radius must
    // never turn aggregate counts into a probe for someone's hidden address.
    const comparable = (data || []).filter((row) => {
      const shown = applyLocationPrivacy(row, null);
      if (!Number.isFinite(shown.latitude) || !Number.isFinite(shown.longitude)) return false;
      const distance = haversineMiles(latitude, longitude, shown.latitude, shown.longitude);
      return distance <= radiusMiles && (row.visibility_scope !== 'radius'
        || (Number.isFinite(Number(row.radius_miles)) && distance <= Number(row.radius_miles)));
    });
    if (comparable.length < 3) return null;
    const prices = comparable.map(row => Number(row.price)).filter(p => Number.isFinite(p) && p > 0).sort((a, b) => a - b);
    if (prices.length < 3) return null;
    return {
      low: Math.round(percentile(prices, 25) * 100) / 100,
      median: Math.round(percentile(prices, 50) * 100) / 100,
      high: Math.round(percentile(prices, 75) * 100) / 100,
      basis: `${prices.length} completed fixed-price ${category} tasks within ${radiusMiles} ${radiusMiles === 1 ? 'mile' : 'miles'}`,
      comparable_count: prices.length,
      category,
      radius_miles: radiusMiles,
      geographic_scope: 'requested_radius',
    };
  } catch (err) {
    logger.warn('[getGigPriceBenchmark] Local comparisons unavailable', { error: err.message });
    return null;
  }
}

module.exports = { getGigPriceBenchmark };
