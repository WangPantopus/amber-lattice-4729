// ============================================================
// A business's locations: which one is its main one, and what changing one needs. Used by the location routes
// (routes/businesses.js).
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { generateFuzzyCoordinates } = require('../utils/fuzzyCoordinates');
const { INTENT_TO_TYPE, HIDDEN_ADDRESS_TYPES } = require('../utils/businessConstants');

const TYPE_TO_INTENT = Object.fromEntries(Object.entries(INTENT_TO_TYPE).map(([intent, type]) => [type, intent]));

/** What the owner said a location is for: its intent, or the one its type stands for. Null when neither says. */
function intentOf({ location_intent: intent, location_type: type } = {}) {
  return intent || TYPE_TO_INTENT[type] || null;
}

/** Whether a place of this type keeps its street to itself. */
const hidesAddress = (type) => HIDDEN_ADDRESS_TYPES.has(type);

/**
 * How an edit changes who can see a location. `type` is the new type, or null when it stays. `morePublic` is true when
 * the edit could show an address that was hidden (another type, the exact point, a removed location back), so it takes
 * the whole address check again, household included; hiding one (a place nobody comes to) never waits for a check.
 */
function visibilityChange(existing, body) {
  const wanted = INTENT_TO_TYPE[intentOf(body)] || null;
  const type = wanted && wanted !== existing.location_type ? wanted : null;
  return {
    type,
    morePublic: (type !== null && !hidesAddress(type))
      || (body.show_exact_location === true && existing.show_exact_location !== true)
      || (body.is_active === true && existing.is_active === false),
  };
}

/** The nearby point a place with a hidden address is found at, as the database takes it. */
function nearbyPoint(coords) {
  const fuzzy = generateFuzzyCoordinates(coords.latitude, coords.longitude);
  return `POINT(${fuzzy.lng} ${fuzzy.lat})`;
}

/** Marks this location main and unmarks the business's others. The mark goes on first, so it is never without one. */
async function markOnly(businessId, mainId) {
  if (mainId) {
    const { error } = await supabaseAdmin.from('BusinessLocation').update({ is_primary: true }).eq('id', mainId).eq('is_primary', false);
    if (error) throw error;
  }
  let others = supabaseAdmin.from('BusinessLocation').update({ is_primary: false }).eq('business_user_id', businessId).eq('is_primary', true);
  if (mainId) others = others.neq('id', mainId);
  const { error } = await others;
  if (error) throw error;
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

    let mainId = main?.id || null;
    if (!profile) {
      await markOnly(businessId, mainId);
      return mainId;
    }
    if ((profile.primary_location_id || null) !== mainId) {
      const { error: pointError } = await supabaseAdmin.from('BusinessProfile')
        .update({ primary_location_id: mainId, updated_at: new Date().toISOString() }).eq('business_user_id', businessId);
      if (pointError) throw pointError;
    }
    // Two people can choose at the same moment. The profile points at one location, the later choice, so the marks
    // follow it, and are put right again when it moved while they were written.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await markOnly(businessId, mainId);
      const { data: now, error: nowError } = await supabaseAdmin.from('BusinessProfile')
        .select('primary_location_id').eq('business_user_id', businessId).maybeSingle();
      if (nowError) throw nowError;
      const pointed = now?.primary_location_id || null;
      if (pointed === mainId) break;
      mainId = pointed;
    }
    return mainId;
  } catch (err) {
    logger.error('Business main location not settled', { businessId, error: err.message });
    return undefined;
  }
}

module.exports = { hidesAddress, intentOf, visibilityChange, nearbyPoint, settleMainLocation };
