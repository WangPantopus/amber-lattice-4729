'use strict';

/**
 * "Watch for this" (a saved search with `filters.shops`, savedSearchService.js): tells its owner when a shop near them
 * puts up a new item that answers it. What people list is told as it is posted (savedSearchService.matchNewListing).
 *
 * The answer is item search's own (businessDiscovery/publicItemSearch.js), so a watch never tells of what that search
 * wouldn't show this person: a business they blocked, one too far, unpublished or their own, or something sold out.
 * An item is told once. Only one put up after the watch began is news: something that was sold out then and is back now is
 * not told of here.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const storefrontItems = require('../storefrontItems');
const { createBulkNotifications } = require('../notificationService');
const { WATCH_DAYS, QUIET_MINUTES } = require('./savedSearchService');

const TYPE = 'saved_search_match';
const DAY = 24 * 60 * 60 * 1000;
const READ_SIZE = 1000;
const MOST_READ = 10000;
const MOST_NEW = 50;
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

/** Items put up since the watch began that hold its words, and were changed in the last day (put up, published, restocked). */
async function newItems(watch, now) {
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem').select('id').eq('status', 'active')
    .gt('created_at', watch.created_at).gt('updated_at', new Date(now - DAY).toISOString())
    .textSearch('search_tsv', storefrontItems.lookFor(watch.query), { type: 'websearch', config: 'english' })
    .order('created_at', { ascending: false }).limit(MOST_NEW);
  if (error) throw new Error(`Failed to read new items: ${error.message}`);
  return (data || []).map((row) => String(row.id));
}

async function toldBefore(watch) {
  const { data, error } = await supabaseAdmin.from('Notification').select('metadata').eq('user_id', watch.user_id).eq('type', TYPE)
    .eq('metadata->>searchId', watch.id).order('created_at', { ascending: false }).limit(READ_SIZE);
  if (error) throw new Error(`Failed to read what was told: ${error.message}`);
  return new Set((data || []).flatMap((row) => row.metadata?.itemIds || []).map(String));
}

/** @returns {Promise<boolean>} whether the owner was told of something */
async function tellOne(watch, now) {
  if (Date.parse(watch.last_matched_at) > now - QUIET_MINUTES * 60 * 1000) return false;
  const added = await newItems(watch, now);
  if (!added.length) return false;
  const told = await toldBefore(watch);
  const fresh = new Set(added.filter((id) => !told.has(id)));
  if (!fresh.size) return false;

  const search = require('../businessDiscovery/publicItemSearch');
  const { items } = await search.searchItems({
    lat: watch.latitude, lon: watch.longitude, text: watch.query, radiusMiles: Math.min(Number(watch.radius_miles), search.MAX_RADIUS_MILES),
    inStockOnly: true, pageSize: search.MAX_PAGE_SIZE, exclude: search.viewerExclusions(watch.user_id),
  });
  const found = items.filter((item) => fresh.has(String(item.id)));
  if (!found.length) return false;

  const [first] = found;
  const others = found.length - 1;
  const sent = await createBulkNotifications([{
    userId: watch.user_id,
    type: TYPE,
    title: `${first.business.name} has ${first.name}`,
    body: `${first.price_text ? `${first.price_text}. ` : ''}You asked us to watch for “${watch.query}”${others ? `, and ${others} more like it ${others === 1 ? 'is' : 'are'} new near you` : ''}.`,
    link: `/b/${encodeURIComponent(first.business.username)}?item=${first.id}&source=search`,
    metadata: { searchId: watch.id, itemIds: found.map((item) => item.id), businessId: first.business.id },
  }]);
  if (!sent.length) return false;
  const { error } = await supabaseAdmin.from('SavedSearch').update({ last_matched_at: new Date(now).toISOString() }).eq('id', watch.id);
  if (error) logger.warn('shopWatches.quiet_not_kept', { error: error.message });
  return true;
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

module.exports = { tellOfNewItems };
