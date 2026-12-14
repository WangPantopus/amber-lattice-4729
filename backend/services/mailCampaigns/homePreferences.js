'use strict';

/**
 * A household's say over local offers (Wave E, E-PR2): HomeMailPreferences, one row per Home, made on first write.
 *
 *   allow_local_offers     the master switch. Off: no new offers, and the ones nobody opened leave at once.
 *   max_offers_per_week    0 to 10 from the app (the column allows 20); 5 until the household chooses.
 *   preferred_categories   when any are chosen, only businesses of one of those kinds. The kinds are a fixed, listed
 *                          set of keys (categories.js); anything else is dropped when read or written.
 *   blocked_business_ids   businesses the household stopped. Their unopened offers leave at once.
 *
 * Any proven resident may read them. The owner or an admin of the Home changes them; any proven resident may stop
 * one business from the offer itself (the one-tap "Stop offers from …").
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const C = require('./constants');
const categories = require('./categories');

const DEFAULTS = Object.freeze({
  allow_local_offers: true,
  max_offers_per_week: C.DEFAULT_MAX_OFFERS_PER_WEEK,
  preferred_categories: [],
  blocked_business_ids: [],
});

function view(homeId, row) {
  return {
    home_id: homeId,
    allow_local_offers: row ? row.allow_local_offers !== false : DEFAULTS.allow_local_offers,
    max_offers_per_week: row?.max_offers_per_week ?? DEFAULTS.max_offers_per_week,
    preferred_categories: categories.validKeys(row?.preferred_categories),
    blocked_business_ids: row?.blocked_business_ids || [],
    updated_at: row?.updated_at || null,
  };
}

async function readRow(homeId) {
  const { data, error } = await supabaseAdmin.from('HomeMailPreferences').select('*').eq('home_id', homeId).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/** Several Homes' preferences: Map<homeId, view>, defaults where a Home has no row. Throws on a read failure. */
async function forHomes(homeIds) {
  const out = new Map();
  if (!homeIds?.length) return out;
  const { data, error } = await supabaseAdmin.from('HomeMailPreferences').select('*').in('home_id', homeIds);
  if (error) throw new Error(error.message);
  const byId = new Map((data || []).map((row) => [row.home_id, row]));
  for (const id of homeIds) out.set(id, view(id, byId.get(id)));
  return out;
}

/** The businesses blocked for this Home, with their names, for the settings sheet's list: never a person's account. */
async function blockedBusinesses(ids) {
  if (!ids?.length) return [];
  const { data, error } = await supabaseAdmin.from('User').select('id, name, username, profile_picture_url')
    .eq('account_type', 'business').in('id', ids);
  if (error) throw new Error(error.message);
  const byId = new Map((data || []).map((u) => [u.id, u]));
  return ids.map((id) => ({ id, name: byId.get(id)?.name || 'A business', username: byId.get(id)?.username || null,
    logo_url: byId.get(id)?.profile_picture_url || null }));
}

async function get(homeId) {
  const prefs = view(homeId, await readRow(homeId));
  return { ...prefs, blocked_businesses: await blockedBusinesses(prefs.blocked_business_ids) };
}

/**
 * Take a Home's unopened pieces off its shelf: all of them (`businessIds` null) or those from some businesses.
 * Answers how many left. A piece someone opened or clipped stays: it is theirs to finish or dismiss.
 */
async function suppressUnopened(homeId, businessIds = null) {
  if (businessIds && businessIds.length === 0) return 0;
  let query = supabaseAdmin.from('CampaignDelivery')
    .update({ status: 'suppressed', dismissed_at: new Date().toISOString() })
    .eq('home_id', homeId).in('status', C.UNOPENED_STATUSES).is('opened_at', null).is('dismissed_at', null);
  if (businessIds) query = query.in('business_user_id', businessIds);
  const { data, error } = await query.select('id, campaign_id');
  if (error) throw new Error(error.message);
  await markDirty([...new Set((data || []).map((row) => row.campaign_id))]);
  return (data || []).length;
}

/** The campaigns' numbers changed: the rollup reads them again. Never fails the caller. */
async function markDirty(campaignIds) {
  if (!campaignIds.length) return;
  const { error } = await supabaseAdmin.from('AdCampaign').update({ metrics_dirty: true })
    .in('id', campaignIds).eq('metrics_dirty', false);
  if (error) logger.warn('mailCampaigns.metrics_dirty_failed', { error: error.message });
}

/** Change a Home's preferences (any subset). The change applies to unopened pieces at once. */
async function update(homeId, actorUserId, changes) {
  const before = view(homeId, await readRow(homeId));
  const next = { ...before, ...changes };
  const row = {
    home_id: homeId,
    allow_local_offers: next.allow_local_offers,
    max_offers_per_week: next.max_offers_per_week,
    preferred_categories: categories.validKeys(next.preferred_categories),
    blocked_business_ids: [...new Set(next.blocked_business_ids)],
    updated_by: actorUserId,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabaseAdmin.from('HomeMailPreferences').upsert(row, { onConflict: 'home_id' }).select('*').single();
  if (error) throw new Error(error.message);
  let removed = 0;
  if (row.allow_local_offers === false) {
    removed = await suppressUnopened(homeId);
  } else {
    const newlyBlocked = row.blocked_business_ids.filter((id) => !before.blocked_business_ids.includes(id));
    removed = await suppressUnopened(homeId, newlyBlocked);
  }
  const prefs = view(homeId, data);
  return { preferences: { ...prefs, blocked_businesses: await blockedBusinesses(prefs.blocked_business_ids) }, removed_unopened: removed };
}

/** The one tap: stop this business for the Home. Idempotent. Answers how many unopened pieces left. */
async function blockBusiness(homeId, actorUserId, businessUserId) {
  const before = view(homeId, await readRow(homeId));
  if (!before.blocked_business_ids.includes(businessUserId)) {
    const { error } = await supabaseAdmin.from('HomeMailPreferences').upsert({
      home_id: homeId,
      allow_local_offers: before.allow_local_offers,
      max_offers_per_week: before.max_offers_per_week,
      preferred_categories: before.preferred_categories,
      blocked_business_ids: [...before.blocked_business_ids, businessUserId],
      updated_by: actorUserId,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'home_id' });
    if (error) throw new Error(error.message);
  }
  return suppressUnopened(homeId, [businessUserId]);
}

/**
 * Whether this Home refuses a business's advertising mail (for writers of ordinary Mail rows of type 'ad').
 * A Home with no preferences refuses nothing, and a read that fails refuses nothing: an ad letter is never lost to
 * a preferences read.
 */
async function homeRefusesBusiness(homeId, businessUserId) {
  if (!homeId) return false;
  try {
    const row = await readRow(homeId);
    if (!row) return false;
    return row.allow_local_offers === false
      || (Boolean(businessUserId) && (row.blocked_business_ids || []).includes(businessUserId));
  } catch (err) {
    logger.warn('mailCampaigns.home_preferences_unreadable', { error: err.message });
    return false;
  }
}

module.exports = { DEFAULTS, CATEGORY_OPTIONS: categories.OPTIONS, get, forHomes, update, blockBusiness, suppressUnopened, markDirty, homeRefusesBusiness };
