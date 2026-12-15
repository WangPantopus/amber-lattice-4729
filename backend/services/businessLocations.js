// ============================================================
// A business's locations: which one is its main one, and what changing one needs. Used by the location routes
// (routes/businesses.js).
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { generateFuzzyCoordinates } = require('../utils/fuzzyCoordinates');
const { INTENT_TO_TYPE } = require('../utils/businessConstants');

const TYPE_TO_INTENT = Object.fromEntries(Object.entries(INTENT_TO_TYPE).map(([intent, type]) => [type, intent]));
const HOME_PRIVATE = INTENT_TO_TYPE.HOME_BASED_PRIVATE;

/** What the owner said a location is for: its intent, or the one its type stands for. Null when neither says. */
function intentOf({ location_intent: intent, location_type: type } = {}) {
  return intent || TYPE_TO_INTENT[type] || null;
}

/**
 * How an edit changes who can see a location. `type` is the new type, or null when it stays. `morePublic` is true when
 * the edit could show an address that was hidden (another type, the exact point, a removed location back), so it takes
 * the whole address check again, household included; hiding one never waits for a check.
 */
function visibilityChange(existing, body) {
  const wanted = INTENT_TO_TYPE[intentOf(body)] || null;
  const type = wanted && wanted !== existing.location_type ? wanted : null;
  return {
    type,
    morePublic: (type !== null && type !== HOME_PRIVATE)
      || (body.show_exact_location === true && existing.show_exact_location !== true)
      || (body.is_active === true && existing.is_active === false),
  };
}

/** The nearby point a private home-based business is shown at, as the database takes it. */
function nearbyPoint(coords) {
  const fuzzy = generateFuzzyCoordinates(coords.latitude, coords.longitude);
  return `POINT(${fuzzy.lng} ${fuzzy.lat})`;
}

/**
 * Keeps one main location: the one just asked for (`preferredId`), else the one marked main, else the one the profile
 * points at, else the first. It is marked, the others aren't, and the profile points at it (at none when no location is
 * left). Called after a location is added, changed or removed; a failure is logged, never thrown, since that write is
 * already saved and the next one repairs it.
 * @returns {Promise<string|null|undefined>} The main location's id; undefined when it couldn't be worked out.
 */
async function settleMainLocation(businessId, preferredId = null) {
  try {
    const [{ data: rows, error }, { data: profile, error: profileError }] = await Promise.all([
      supabaseAdmin.from('BusinessLocation').select('id, is_primary, is_active')
        .eq('business_user_id', businessId)
        .order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
      supabaseAdmin.from('BusinessProfile').select('primary_location_id').eq('business_user_id', businessId).maybeSingle(),
    ]);
    if (error || profileError) throw error || profileError;
    const active = (rows || []).filter((row) => row.is_active);
    const pick = (test) => active.find(test);
    const main = (preferredId && pick((row) => row.id === preferredId)) || pick((row) => row.is_primary)
      || pick((row) => row.id === profile?.primary_location_id) || active[0] || null;

    // Marked before the others are unmarked, so a reader in between never finds a business without a main location.
    if (main && !main.is_primary) {
      const { error: markError } = await supabaseAdmin.from('BusinessLocation').update({ is_primary: true }).eq('id', main.id);
      if (markError) throw markError;
    }
    const others = (rows || []).filter((row) => row.is_primary && row.id !== main?.id).map((row) => row.id);
    if (others.length > 0) {
      const { error: unmarkError } = await supabaseAdmin.from('BusinessLocation').update({ is_primary: false }).in('id', others);
      if (unmarkError) throw unmarkError;
    }
    if (profile && (profile.primary_location_id || null) !== (main?.id || null)) {
      const { error: pointError } = await supabaseAdmin.from('BusinessProfile')
        .update({ primary_location_id: main?.id || null, updated_at: new Date().toISOString() }).eq('business_user_id', businessId);
      if (pointError) throw pointError;
    }
    return main?.id || null;
  } catch (err) {
    logger.error('Business main location not settled', { businessId, error: err.message });
    return undefined;
  }
}

module.exports = { HOME_PRIVATE, intentOf, visibilityChange, nearbyPoint, settleMainLocation };
