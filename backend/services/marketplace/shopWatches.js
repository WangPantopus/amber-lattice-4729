'use strict';

/**
 * "Watch for this" (a saved search with `filters.shops`, savedSearchService.js): tells its owner when something that
 * answers it can be had at a shop near them. What people list is told as it is posted (savedSearchService.matchNewListing).
 *
 * The answer is item search's own (businessDiscovery/publicItemSearch.js), so a watch never tells of what that search
 * wouldn't show this person: a business they blocked, one too far, unpublished or their own, or something sold out.
 * What could be had when the watch began, and what was told since, is kept with it (watchMemory.js), so an item is told once,
 * whatever becomes of the notice, and one that was sold out or a draft then is news when it can be had. Nobody is told in
 * their quiet hours: the first look after them tells of what can still be had. No notice says what it is about.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const storefrontItems = require('../storefrontItems');
const { haversineMiles } = require('../../utils/geo');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { createBulkNotifications } = require('../notificationService');
const { quietHoursOf, inQuietHours } = require('../plans/planNotifications');
const { timezoneFromCoordinates } = require('../../utils/timezone');
const { readByIds } = require('../businessMoney/shared');
const { WATCH_DAYS } = require('./savedSearchWords');
const { changeExactly } = require('./watchPlaces');
const { markOf, marksOf, hasLooked, knownTo, remembering } = require('./watchMemory');

const TYPE = 'saved_search_match';
// One watch tells of something new at most this often, as a saved search does.
const QUIET_MINUTES = 30;
const JOB = 'shop-watches';
const DAY = 24 * 60 * 60 * 1000;
const READ_SIZE = 1000;
// Of the items a claim tells of, so many are kept beside it, for a run that stops in the middle: the row must stay small.
const MOST_TELLING = 50;
const MOST_ANSWERS = 2000;
// A notice being made this long ago isn't being made any more.
const TELLING_MS = 2 * 60 * 1000;
const AT_ONCE = 5;
// The job's lock is held for ten minutes: a run stops before that, and the next one goes on where it stopped.
const RUN_MS = 8 * 60 * 1000;
// A shop that keeps its address private is shown up to 6 km from where it is (find_businesses_nearby).
const SHOWN_WITHIN_MILES = 4;
const COLUMNS = 'id, user_id, query, filters, latitude, longitude, radius_miles, last_matched_at, created_at';

/** The next running watches after `after`, by id. */
async function runningWatches(now, after) {
  let query = supabaseAdmin.from('SavedSearch').select(COLUMNS).eq('filters->>shops', 'true').is('filters->>held', null)
    .eq('notify_new_matches', true).gt('created_at', new Date(now - WATCH_DAYS * DAY).toISOString()).not('latitude', 'is', null);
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
    const rows = [];
    // Every one of them, page after page: the one near somebody may be the oldest.
    for (let after = null; ;) {
      let query = changedItems('id, business_user_id, created_at', now).textSearch('search_tsv', words, { type: 'websearch', config: 'english' });
      if (after) query = query.gt('id', after);
      const { data, error } = await query.order('id').limit(READ_SIZE);
      if (error) throw new Error(`Failed to read new items: ${error.message}`);
      rows.push(...(data || []));
      if ((data || []).length < READ_SIZE) break;
      after = data[data.length - 1].id;
    }
    await readPoints(rows.map((row) => row.business_user_id));
    return rows.map((row) => ({ ...row, point: points.get(row.business_user_id) })).filter((item) => item.point);
  };
  return (query) => {
    const words = storefrontItems.lookFor(String(query).toLowerCase());
    if (!byWords.has(words)) byWords.set(words, read(words));
    return byWords.get(words);
  };
}

/** What answers a watch and can be had now, as item search has it for its owner: all of it, or all of these items. */
async function answersTo(watch, itemIds = null) {
  const search = require('../businessDiscovery/publicItemSearch');
  const { items } = await search.searchItems({
    lat: watch.latitude, lon: watch.longitude, text: watch.query, radiusMiles: Math.min(Number(watch.radius_miles), search.MAX_RADIUS_MILES),
    inStockOnly: true, itemIds, most: MOST_ANSWERS, pageSize: MOST_ANSWERS, exclude: search.viewerExclusions(watch.user_id),
  });
  return items;
}

/**
 * Changes a watch, only while it is still the one that was read (watchPlaces.js) and still to be told: the same person, words,
 * place and distance, running, its alerts on, and nothing told since.
 */
const changeIfSame = (watch, change, now = Date.now()) => changeExactly(watch, change, (query) => {
  const same = query.eq('notify_new_matches', true).eq('filters->>shops', 'true').is('filters->>held', null)
    .eq('query', watch.query).eq('latitude', watch.latitude).eq('longitude', watch.longitude).eq('radius_miles', watch.radius_miles)
    .gt('created_at', new Date(now - WATCH_DAYS * DAY).toISOString());
  return watch.last_matched_at ? same.eq('last_matched_at', watch.last_matched_at) : same.is('last_matched_at', null);
});

/** Is it the owner's quiet hours now: their own, else the app's, by the clock where the watch looks? */
async function isQuietFor(watch, now) {
  const zone = timezoneFromCoordinates(watch.latitude, watch.longitude, 'America/Los_Angeles');
  return inQuietHours(await quietHoursOf(watch.user_id, zone), new Date(now));
}

/**
 * The last look before a notice of a watch goes out, and the claim on it: whoever claims first tells. What is told of is kept
 * beside it as being told (`filters.telling`) and counts as seen only once the notice is there (`settle`).
 * @returns {Promise<object|null>} the claimed watch; null when it isn't the one that was read any more
 */
const claim = (watch, now, items = []) => changeIfSame(watch, {
  last_matched_at: new Date(now).toISOString(),
  filters: { telling: { at: new Date().toISOString(), before: watch.last_matched_at || null, items: items.slice(0, MOST_TELLING).map(markOf).join('') } },
}, now);

/**
 * Ends a claim: its items are known when the notice was made; when it wasn't, all is as before and they are told of next time.
 * `items`: all of them, from whoever made the claim.
 */
const settle = (watch, made, items = []) => {
  const { telling } = watch.filters;
  if (!made) return changeExactly(watch, { filters: { telling: undefined }, last_matched_at: telling.before });
  const marks = [...marksOf(telling.items), ...items.map(markOf)];
  // Of a person's listing there is nothing to remember.
  return changeExactly(watch, { filters: { ...(marks.length ? remembering(watch.filters, marks) : {}), telling: undefined } });
};

/** Is there a notice of this watch since it was claimed? For when the answer to making one never came, or said none. */
async function noticeMade(watch) {
  const since = new Date(Date.parse(watch.filters.telling.at) - 60 * 1000).toISOString();
  const { data, error } = await supabaseAdmin.from('Notification').select('id').eq('user_id', watch.user_id).eq('type', TYPE)
    .eq('metadata->>searchId', watch.id).gte('created_at', since).limit(1);
  if (error) throw new Error(`Failed to look for the notice: ${error.message}`);
  return Boolean(data?.length);
}

/** What a notice of a watch says. It may show on a locked phone, so it names neither what is watched for nor what was found. */
const NOTICE = Object.freeze({ title: 'A watch of yours has a match', body: 'Open Pantopus to see it.' });

/**
 * A watch was started, or moved to another place: what can be had there already is no news, but for `except`. Never throws:
 * without it the job looks the next time (tellOne).
 * @returns {Promise<object>} the watch as it is kept
 */
async function begin(watch, except = new Set()) {
  try {
    const there = (await answersTo(watch)).map((item) => String(item.id)).filter((id) => !except.has(id));
    return await changeIfSame(watch, { filters: remembering(watch.filters, there.map(markOf)) }) || watch;
  } catch (err) {
    logger.warn('shopWatches.start_unread', { error: err.message });
    return watch;
  }
}

/** @returns {Promise<boolean>} whether the owner was told of something */
async function tellOne(read, changes, clock) {
  let watch = read;
  if (watch.filters?.telling) {
    // A run that stopped in the middle, or one that is at it now.
    if (Date.now() - Date.parse(watch.filters.telling.at) < TELLING_MS) return false;
    watch = await settle(watch, await noticeMade(watch));
    if (!watch) return false;
  }
  if (Date.parse(watch.last_matched_at) > clock() - QUIET_MINUTES * 60 * 1000) return false;
  const reach = Number(watch.radius_miles) + SHOWN_WITHIN_MILES;
  const changed = (await changes(watch.query)).filter(({ point }) => (
    haversineMiles(watch.latitude, watch.longitude, point.latitude, point.longitude) <= reach));
  if (!hasLooked(watch.filters)) {
    // What was there when it began couldn't be read then: all but what was put up since.
    await begin(watch, new Set(changed.filter((item) => Date.parse(item.created_at) > Date.parse(watch.created_at)).map((item) => String(item.id))));
    return false;
  }
  const known = knownTo(watch.filters);
  const fresh = changed.map((item) => String(item.id)).filter((id) => !known(id));
  if (!fresh.length) return false;
  if (await isQuietFor(watch, clock())) return false;
  const found = await answersTo(watch, fresh);
  if (!found.length) return false;

  // Looked at again at the last moment: the search takes a while, and a long run may reach the evening.
  const now = clock();
  if (await isQuietFor(watch, now)) return false;
  const items = found.map((item) => item.id);
  const claimed = await claim(watch, now, items);
  if (!claimed) return false;
  const [first] = found;
  const sent = await createBulkNotifications([{
    userId: watch.user_id, type: TYPE, ...NOTICE,
    link: `/b/${encodeURIComponent(first.business.username)}?item=${first.id}&source=search`,
    metadata: { searchId: watch.id, itemId: first.id, businessId: first.business.id },
  }]);
  // Can't be looked up or kept now: the claim stands, and the next run finds out what came of it.
  const made = sent.length > 0 || await noticeMade(claimed);
  await settle(claimed, made, items);
  if (!made) throw new Error('The notice could not be made');
  return true;
}

/**
 * The job (jobs/index.js), a thousand watches at a time. One that can't be looked at never stops the others; it is looked at
 * again next time. Out of time, it stops between watches and keeps where it was, so the next run goes on from there. Stopped
 * in the middle, nothing is told twice or lost: the next run looks whether the notice of a claimed watch is there.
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

module.exports = { NOTICE, begin, claim, settle, isQuietFor, tellOfNewItems };
