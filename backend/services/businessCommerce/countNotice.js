'use strict';

/**
 * Asks a shop, in one notice, about the counts that are too old to go by (storefront.oldCount): "Do you still have these?" Its catalog has the list, with
 * "Still right" for each (the web's OldCounts). A register that stopped sending has its own sentence, since that is put right at the register.
 *
 * At most once a week for each person who may change the catalog, only while the shop takes orders and is open, never where it was switched off
 * (`old_count_notice`), and nothing once every count is fresh. Nothing is changed here: no count, no order, no register.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { DateTime } = require('luxon');
const { readAllRows } = require('../businessMoney/shared');
const storefront = require('./storefront');
const settingsOf = require('./settings');

const TYPE = 'business_old_counts';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const COLUMNS = 'id, business_user_id, name, in_stock, track_inventory, stock_quantity, external_provider, last_synced_at, updated_at, modifiers, details';
const NAMED = 2;
// A shop without opening hours is asked in the daytime.
const DAY = { from: 9, until: 18 };
const REGISTER = { square: 'Square', shopify: 'Shopify' };

const isAre = (n) => (n === 1 ? '1 count is' : `${n} counts are`);

/** "Duck eggs, Winter squash and 2 more". */
const namesOf = (items) => {
  const some = items.slice(0, NAMED).map((item) => item.name);
  const more = items.length - some.length;
  return more ? `${some.join(', ')} and ${more} more` : some.join(' and ');
};

/**
 * What the notice says of these items, or null for nothing to ask: { title, body }. `byItself`: the shop accepts card orders by itself, and none with a count
 * that nobody has dated either.
 */
function wordsFor(items, { nowMs = Date.now(), byItself = false } = {}) {
  const undated = (item) => byItself && storefront.inStock(item) && storefront.countIsUndated(item) && !storefront.oldCount(item, nowMs);
  const old = items.filter((item) => storefront.oldCount(item, nowMs) || undated(item));
  const byHand = old.filter((item) => !REGISTER[item.external_provider]);
  const silent = [...new Set(old.map((item) => REGISTER[item.external_provider]).filter(Boolean))].sort();
  const register = silent.length ? `${silent.join(' and ')} ${silent.length > 1 ? "haven't" : "hasn't"} sent your stock for over two days. Check the connection.` : null;
  if (byHand.length) {
    return { title: 'Do you still have these?', body: [`${isAre(byHand.length)} ${byHand.some(undated) ? 'old or never confirmed' : 'over a week old'}: ${namesOf(byHand)}. Say if ${byHand.length === 1 ? "it's" : "they're"} still right.`, register].filter(Boolean).join(' ') };
  }
  return register ? { title: 'Your stock may be out of date', body: register } : null;
}

/** Whether to ask at this hour: the shop's place is open, or it is daytime there where it keeps no hours. */
async function goodHour(profile, nowMs) {
  const { publicHours, locationZone } = require('../scheduling/businessHours');
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, timezone, is_primary, location').eq('business_user_id', profile.business_user_id).eq('is_active', true).limit(50);
  if (error) throw error;
  const place = require('./soldAt').pickupAt(data || [], profile.primary_location_id);
  if (!place) return false;
  const zone = locationZone(place);
  const open = (await publicHours([{ id: place.id, timezone: zone }])).locations[0]?.is_open_now ?? null;
  if (open !== null) return open;
  const { hour } = DateTime.fromMillis(nowMs, { zone });
  return hour >= DAY.from && hour < DAY.until;
}

const PROFILE = 'business_user_id, is_published, primary_location_id, commerce_settings';

/** Whether a shop is asked at all: published, takes orders, isn't paused, and hasn't switched this off. */
function mayAsk(profile, nowMs) {
  const settings = settingsOf.resolve(profile?.commerce_settings);
  return Boolean(profile?.is_published && settings.ordering_enabled && settings.old_count_notice && !settingsOf.pausedUntil(settings, nowMs));
}

/** The shop as it is this moment, with what it has to be asked: { profile, words }, or null for nothing (any more). */
async function askNow(shopId, nowMs) {
  const { data: profile, error } = await supabaseAdmin.from('BusinessProfile').select(PROFILE).eq('business_user_id', shopId).maybeSingle();
  if (error) throw error;
  if (!mayAsk(profile, nowMs)) return null;
  const items = await readAllRows((from, to) => supabaseAdmin.from('BusinessCatalogItem').select(COLUMNS).eq('business_user_id', shopId)
    .eq('status', 'active').eq('is_orderable', true).eq('track_inventory', true).gt('stock_quantity', 0).order('sort_order').order('id').range(from, to));
  const { auto_accept_prepaid: auto, prepaid_enabled: cards } = settingsOf.resolve(profile.commerce_settings);
  const words = wordsFor(items, { nowMs, byItself: auto && cards });
  return words ? { profile, words } : null;
}

/** Asks one shop, if there is something to ask and nobody was asked for a week. Answers how many people were told. */
async function askShop(shopId, clock) {
  const nowMs = clock();
  const first = await askNow(shopId, nowMs);
  if (!first) return 0;
  const { getTeamMembersWithPermissions, onSeveralTeams } = require('../../utils/businessPermissions');
  const staff = await getTeamMembersWithPermissions(shopId, ['catalog.edit']);
  if (!staff.length || !await goodHour(first.profile, nowMs)) return 0;
  const { data: told, error } = await supabaseAdmin.from('Notification').select('user_id').eq('type', TYPE).in('user_id', staff)
    .eq('metadata->>business_id', shopId).gt('created_at', new Date(nowMs - WEEK_MS).toISOString());
  if (error) throw error;
  const asked = new Set((told || []).map((row) => row.user_id));
  const several = await onSeveralTeams(staff);
  const { data: shop } = several.size ? await supabaseAdmin.from('User').select('name').eq('id', shopId).maybeSingle() : { data: null };
  const { createNotification } = require('../notificationService');
  let sent = 0;
  for (const userId of staff.filter((id) => !asked.has(id))) {
    // Right before each one, everything once more: the shop may have answered, closed, paused or switched it off meanwhile, and this person may have left.
    /* eslint-disable no-await-in-loop */
    const now = await askNow(shopId, clock());
    if (!now || !await goodHour(now.profile, clock())) return sent;
    if (!(await getTeamMembersWithPermissions(shopId, ['catalog.edit'])).includes(userId)) continue;
    const { words } = now;
    const made = await createNotification({
      userId, type: TYPE, title: words.title, body: several.has(String(userId)) && shop?.name ? `${shop.name}. ${words.body}` : words.body, icon: '📦',
      link: `/app/businesses/${shopId}/dashboard?tab=catalog`, metadata: { business_id: shopId },
      // Two servers at the same moment, or one that starts again: the same day is the same notice.
      idempotencyKey: `${TYPE}:${shopId}:${userId}:${new Date(nowMs).toISOString().slice(0, 10)}`,
    });
    /* eslint-enable no-await-in-loop */
    if (made) sent += 1;
  }
  return sent;
}

/** Every shop that takes orders, once an hour. A shop that can't be read is left for the next hour. `clock`: the time, asked anew for each. */
async function askAll({ clock = Date.now, only = null } = {}) {
  let sent = 0;
  const profiles = await readAllRows((from, to) => {
    const query = supabaseAdmin.from('BusinessProfile').select(PROFILE).eq('is_published', true).eq('commerce_settings->>ordering_enabled', 'true');
    return (only ? query.eq('business_user_id', only) : query).order('business_user_id').range(from, to);
  });
  for (const { business_user_id: shopId } of profiles.filter((profile) => mayAsk(profile, clock()))) {
    try {
      // eslint-disable-next-line no-await-in-loop -- one shop at a time: nobody waits for this
      sent += await askShop(shopId, clock);
    } catch (err) {
      logger.warn('businessCommerce.old_counts_unasked', { businessId: shopId, error: err.message });
    }
  }
  if (sent) logger.info('businessCommerce.old_counts_asked', { sent });
  return sent;
}

module.exports = { askAll, wordsFor, TYPE };
