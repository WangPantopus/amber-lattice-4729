'use strict';

/**
 * "Watch for this" (a saved search with `filters.shops`, savedSearchService.js): tells its owner when something that
 * answers it can be had at a shop near them. What people list is told as it is posted (savedSearchService.matchNewListing).
 *
 * The answer is item search's own (businessDiscovery/publicItemSearch.js), so a watch never tells of what that search
 * wouldn't show this person: a business they blocked, one too far, unpublished or their own, or something sold out.
 * What could be had when the watch began, and what was told since, is kept with it (`filters.seen`), so an item is told once,
 * whatever becomes of the notice, and one that was sold out or a draft then is news when it can be had. Nobody is told in
 * their quiet hours: the first look after them tells of what can still be had.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const storefrontItems = require('../storefrontItems');
const { createBulkNotifications } = require('../notificationService');
const { quietHoursOf, inQuietHours } = require('../plans/planNotifications');
const { timezoneFromCoordinates } = require('../../utils/timezone');
const { WATCH_DAYS, QUIET_MINUTES } = require('./savedSearchService');

const TYPE = 'saved_search_match';
const DAY = 24 * 60 * 60 * 1000;
const READ_SIZE = 1000;
const MOST_READ = 10000;
const MOST_NEW = 50;
const MOST_SEEN = 300;
const AT_ONCE = 5;

async function runningWatches(now) {
  const watches = [];
  for (let from = 0; from < MOST_READ; from += READ_SIZE) {
    const { data, error } = await supabaseAdmin.from('SavedSearch').select('*').eq('filters->>shops', 'true').eq('notify_new_matches', true)
      .gt('created_at', new Date(now - WATCH_DAYS * DAY).toISOString()).not('latitude', 'is', null)
      .order('id').range(from, from + READ_SIZE - 1);
    if (error) throw new Error(`Failed to read the shop watches: ${error.message}`);
    watches.push(...(data || []));
    if ((data || []).length < READ_SIZE) break;
  }
  return watches;
}

/** What answers a watch and can be had now, as item search has it for its owner. */
async function answersTo(watch) {
  const search = require('../businessDiscovery/publicItemSearch');
  const { items } = await search.searchItems({
    lat: watch.latitude, lon: watch.longitude, text: watch.query, radiusMiles: Math.min(Number(watch.radius_miles), search.MAX_RADIUS_MILES),
    inStockOnly: true, pageSize: search.MAX_PAGE_SIZE, exclude: search.viewerExclusions(watch.user_id),
  });
  return items;
}

/** Keeps these items as seen, the newest of them, and `more` with it. */
async function keepSeen(watch, ids, more = {}) {
  const seen = [...new Set([...(watch.filters?.seen || []), ...ids].map(String))].slice(-MOST_SEEN);
  const { data, error } = await supabaseAdmin.from('SavedSearch').update({ filters: { ...watch.filters, seen }, ...more }).eq('id', watch.id)
    .eq('user_id', watch.user_id).select().maybeSingle();
  if (error) throw new Error(`Failed to keep what was seen: ${error.message}`);
  return data;
}

/**
 * A watch was started, or moved to another place: what can be had there already is no news. Never throws: without it only
 * items put up after the watch began are.
 * @returns {Promise<object>} the watch as it is kept
 */
async function begin(watch) {
  try {
    return await keepSeen(watch, (await answersTo(watch)).map((item) => item.id)) || watch;
  } catch (err) {
    logger.warn('shopWatches.start_unread', { error: err.message });
    return watch;
  }
}

/** Whether anything that holds the watch's words changed in the last day (put up, published, back in stock) and is new to it. */
async function anythingNew(watch, seen, now) {
  let query = supabaseAdmin.from('BusinessCatalogItem').select('id').eq('status', 'active').gt('updated_at', new Date(now - DAY).toISOString())
    .textSearch('search_tsv', storefrontItems.lookFor(watch.query), { type: 'websearch', config: 'english' });
  if (!watch.filters?.seen) query = query.gt('created_at', watch.created_at);
  const { data, error } = await query.order('updated_at', { ascending: false }).limit(MOST_NEW);
  if (error) throw new Error(`Failed to read new items: ${error.message}`);
  return new Set((data || []).map((row) => String(row.id)).filter((id) => !seen.has(id)));
}

/** @returns {Promise<boolean>} whether the owner was told of something */
async function tellOne(watch, now) {
  if (Date.parse(watch.last_matched_at) > now - QUIET_MINUTES * 60 * 1000) return false;
  const fresh = await anythingNew(watch, new Set((watch.filters?.seen || []).map(String)), now);
  if (!fresh.size) return false;
  const found = (await answersTo(watch)).filter((item) => fresh.has(String(item.id)));
  if (!found.length) return false;
  const zone = timezoneFromCoordinates(watch.latitude, watch.longitude, 'America/Los_Angeles');
  if (inQuietHours(await quietHoursOf(watch.user_id, zone), new Date(now))) return false;

  const [first] = found;
  const others = found.length - 1;
  // Kept first: a notice that goes missing is better than one that comes again and again.
  if (!await keepSeen(watch, found.map((item) => item.id), { last_matched_at: new Date(now).toISOString() })) return false;
  const sent = await createBulkNotifications([{
    userId: watch.user_id,
    type: TYPE,
    title: `${first.business.name} has ${first.name}`,
    body: `${first.price_text ? `${first.price_text}. ` : ''}You asked us to watch for “${watch.query}”${others ? `, and ${others} more like it ${others === 1 ? 'is' : 'are'} new near you` : ''}.`,
    link: `/b/${encodeURIComponent(first.business.username)}?item=${first.id}&source=search`,
    metadata: { searchId: watch.id, itemId: first.id, businessId: first.business.id },
  }]);
  return sent.length > 0;
}

/** The job (jobs/index.js). One watch that can't be read never stops the others; it is looked at again next time. */
async function tellOfNewItems(now = Date.now()) {
  const watches = await runningWatches(now);
  let told = 0;
  let failed = 0;
  for (let i = 0; i < watches.length; i += AT_ONCE) {
    const some = await Promise.allSettled(watches.slice(i, i + AT_ONCE).map((watch) => tellOne(watch, now)));
    told += some.filter((one) => one.value === true).length;
    failed += some.filter((one) => one.status === 'rejected').length;
    for (const one of some) if (one.status === 'rejected') logger.warn('shopWatches.watch_unread', { error: one.reason?.message });
  }
  return { watches: watches.length, told, failed };
}

module.exports = { begin, tellOfNewItems };
