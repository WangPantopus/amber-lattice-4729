'use strict';

/**
 * "Watch for this" (a saved search with `filters.shops`, savedSearchService.js): tells its owner when something that
 * answers it can be had at a shop near them. What people list is told as it is posted (savedSearchService.matchNewListing).
 *
 * The answer is item search's own (businessDiscovery/publicItemSearch.js), so a watch never tells of what that search
 * wouldn't show this person: a business they blocked, one too far, unpublished or their own, or something sold out.
 * What could be had when the watch began, and what was told since, is kept with it (`filters.seen`), so an item is told once,
 * whatever becomes of the notice, and one that was sold out or a draft then is news when it can be had. Nobody is told in
 * their quiet hours: the first look after them tells of what can still be had. No notice says what it is about.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const storefrontItems = require('../storefrontItems');
const { haversineMiles } = require('../../utils/geo');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { createBulkNotifications } = require('../notificationService');
const { quietHoursOf, inQuietHours } = require('../plans/planNotifications');
const { timezoneFromCoordinates } = require('../../utils/timezone');
const { readByIds } = require('../businessMoney/shared');
const { WATCH_DAYS, QUIET_MINUTES } = require('./savedSearchService');

const TYPE = 'saved_search_match';
const JOB = 'shop-watches';
const DAY = 24 * 60 * 60 * 1000;
const READ_SIZE = 1000;
// The newest changed items read for the same words, wherever they are.
const MOST_NEW = 500;
const MOST_SEEN = 300;
const AT_ONCE = 5;
// The job's lock is held for ten minutes: a run stops before that, and the next one goes on where it stopped.
const RUN_MS = 8 * 60 * 1000;
// A shop that keeps its address private is shown up to 6 km from where it is (find_businesses_nearby).
const SHOWN_WITHIN_MILES = 4;
const COLUMNS = 'id, user_id, query, filters, latitude, longitude, radius_miles, last_matched_at, created_at';

/** The next running watches after `after`, by id. */
async function runningWatches(now, after) {
  let query = supabaseAdmin.from('SavedSearch').select(COLUMNS).eq('filters->>shops', 'true').eq('notify_new_matches', true)
    .gt('created_at', new Date(now - WATCH_DAYS * DAY).toISOString()).not('latitude', 'is', null);
  if (after) query = query.gt('id', after);
  const { data, error } = await query.order('id').limit(READ_SIZE);
  if (error) throw new Error(`Failed to read the shop watches: ${error.message}`);
  return data || [];
}

/** Items put up, published or back in stock in the last day. */
const changedItems = (columns, now) => supabaseAdmin.from('BusinessCatalogItem').select(columns).eq('status', 'active')
  .gt('updated_at', new Date(now - DAY).toISOString());

/**
 * What changed, asked once a run for the same words however many watch for them, with where each shop is: a watch is only
 * looked at closer when something near it changed.
 */
function changesReader(now) {
  const byWords = new Map();
  const points = new Map();
  const readPoints = async (businessIds) => {
    const rows = await readByIds(businessIds.filter((id) => !points.has(id)), (ids) => supabaseAdmin.from('BusinessLocation')
      .select('business_user_id, location').in('business_user_id', ids).eq('is_primary', true).eq('is_active', true));
    for (const row of rows) points.set(row.business_user_id, parsePostGISPoint(row.location));
  };
  const read = async (words) => {
    const { data, error } = await changedItems('id, business_user_id, created_at', now)
      .textSearch('search_tsv', words, { type: 'websearch', config: 'english' }).order('updated_at', { ascending: false }).limit(MOST_NEW);
    if (error) throw new Error(`Failed to read new items: ${error.message}`);
    await readPoints((data || []).map((row) => row.business_user_id));
    return (data || []).map((row) => ({ ...row, point: points.get(row.business_user_id) })).filter((item) => item.point);
  };
  return (query) => {
    const words = storefrontItems.lookFor(String(query).toLowerCase());
    if (!byWords.has(words)) byWords.set(words, read(words));
    return byWords.get(words);
  };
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

/**
 * Changes a watch, only while it is still the one that was read: the same person, words, place and distance, started at the
 * same time and still running, its alerts on, and nothing told or kept since (`filters.rev` is new at every change). One that
 * was stopped, moved or started again meanwhile is left alone.
 * @returns {Promise<object|null>} the watch as it is now; null when it wasn't the same any more
 */
async function changeIfSame(watch, { filters = {}, ...values }, now = Date.now()) {
  let query = supabaseAdmin.from('SavedSearch')
    .update({ ...values, filters: { ...watch.filters, ...filters, rev: crypto.randomBytes(6).toString('hex') } })
    .eq('id', watch.id).eq('user_id', watch.user_id).eq('notify_new_matches', true).eq('filters->>shops', 'true')
    .eq('query', watch.query).eq('latitude', watch.latitude).eq('longitude', watch.longitude).eq('radius_miles', watch.radius_miles)
    .eq('created_at', watch.created_at).gt('created_at', new Date(now - WATCH_DAYS * DAY).toISOString());
  query = watch.last_matched_at ? query.eq('last_matched_at', watch.last_matched_at) : query.is('last_matched_at', null);
  query = watch.filters?.rev ? query.eq('filters->>rev', watch.filters.rev) : query.is('filters->>rev', null);
  const { data, error } = await query.select().maybeSingle();
  if (error) throw new Error(`Failed to change the watch: ${error.message}`);
  return data;
}

const withSeen = (watch, ids) => ({ seen: [...new Set([...(watch.filters?.seen || []), ...ids].map(String))].slice(-MOST_SEEN) });

/** Is it the owner's quiet hours now: their own, else the app's, by the clock where the watch looks? */
async function isQuietFor(watch, now) {
  const zone = timezoneFromCoordinates(watch.latitude, watch.longitude, 'America/Los_Angeles');
  return inQuietHours(await quietHoursOf(watch.user_id, zone), new Date(now));
}

/**
 * The last look before a notice of a watch goes out, and the claim on it: false when the watch isn't the one that was read
 * any more. Whoever claims it first tells; it is kept before the notice is made, so a notice that goes missing is better than
 * one that comes again and again.
 */
const claim = async (watch, now, ids = []) => Boolean(await changeIfSame(watch, {
  last_matched_at: new Date(now).toISOString(), ...(ids.length ? { filters: withSeen(watch, ids) } : {}),
}, now));

/** What a notice of a watch says. It may show on a locked phone, so it names neither what is watched for nor what was found. */
const NOTICE = Object.freeze({ title: 'A watch of yours has a match', body: 'Open Pantopus to see it.' });

/**
 * A watch was started, or moved to another place: what can be had there already is no news. Never throws: without it only
 * items put up after the watch began are.
 * @returns {Promise<object>} the watch as it is kept
 */
async function begin(watch) {
  try {
    return await changeIfSame(watch, { filters: withSeen(watch, (await answersTo(watch)).map((item) => item.id)) }) || watch;
  } catch (err) {
    logger.warn('shopWatches.start_unread', { error: err.message });
    return watch;
  }
}

/** @returns {Promise<boolean>} whether the owner was told of something */
async function tellOne(watch, changes, clock) {
  if (Date.parse(watch.last_matched_at) > clock() - QUIET_MINUTES * 60 * 1000) return false;
  const seen = new Set((watch.filters?.seen || []).map(String));
  const reach = Number(watch.radius_miles) + SHOWN_WITHIN_MILES;
  const fresh = new Set((await changes(watch.query))
    .filter((item) => !seen.has(String(item.id)) && (watch.filters?.seen || Date.parse(item.created_at) > Date.parse(watch.created_at))
      && haversineMiles(watch.latitude, watch.longitude, item.point.latitude, item.point.longitude) <= reach)
    .map((item) => String(item.id)));
  if (!fresh.size) return false;
  if (await isQuietFor(watch, clock())) return false;
  const found = (await answersTo(watch)).filter((item) => fresh.has(String(item.id)));
  if (!found.length) return false;

  // Looked at again at the last moment: the search takes a while, and a long run may reach the evening.
  const now = clock();
  if (await isQuietFor(watch, now) || !await claim(watch, now, found.map((item) => item.id))) return false;
  const [first] = found;
  const sent = await createBulkNotifications([{
    userId: watch.user_id, type: TYPE, ...NOTICE,
    link: `/b/${encodeURIComponent(first.business.username)}?item=${first.id}&source=search`,
    metadata: { searchId: watch.id, itemId: first.id, businessId: first.business.id },
  }]);
  return sent.length > 0;
}

/**
 * The job (jobs/index.js), a thousand watches at a time. One that can't be looked at never stops the others; it is looked at
 * again next time. Out of time, it stops between watches and keeps where it was, so the next run goes on from there. Stopped
 * in the middle, nothing is told twice: what a watch was told of is kept before the notice is made.
 */
async function tellOfNewItems(now = Date.now(), { runMs = RUN_MS } = {}) {
  const { readState, writeState } = require('../../jobs/jobLock');
  const began = Date.now();
  const until = began + runMs;
  const clock = () => now + (Date.now() - began);
  const answer = { watches: 0, told: 0, failed: 0, stopped: false };
  const { data: any, error } = await changedItems('id', now).limit(1);
  if (error) throw new Error(`Failed to read new items: ${error.message}`);
  if (!any?.length) return answer;

  const changes = changesReader(now);
  const start = (await readState(JOB))?.after || null;
  let after = start;
  let why = null;
  for (;;) {
    const page = await runningWatches(now, after);
    for (let i = 0; i < page.length && !answer.stopped; i += AT_ONCE) {
      const some = page.slice(i, i + AT_ONCE);
      const done = await Promise.allSettled(some.map((watch) => tellOne(watch, changes, clock)));
      answer.watches += some.length;
      answer.told += done.filter((one) => one.value === true).length;
      const failed = done.filter((one) => one.status === 'rejected');
      answer.failed += failed.length;
      why = why || failed[0]?.reason?.message || null;
      after = some[some.length - 1].id;
      answer.stopped = Date.now() >= until;
    }
    if (answer.stopped || page.length < READ_SIZE) break;
  }
  // The ones before where this run began were looked at by the one that was cut short.
  if (answer.stopped || start) await writeState(JOB, { after: answer.stopped ? after : null });
  if (answer.failed) logger.warn('shopWatches.watches_unread', { failed: answer.failed, of: answer.watches, error: why });
  return answer;
}

module.exports = { NOTICE, begin, claim, isQuietFor, tellOfNewItems };
