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
 * Nobody is told of anything while they have paused everything ("Pause all", ai/pauses.js), nor afterwards of what came meanwhile.
 *
 * The same job looks after the watches on one exact item (exactWatches.js), which are claimed, told and settled here too.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const storefrontItems = require('../storefrontItems');
const byChoice = require('../businessDiscovery/byChoice');
const { haversineMiles } = require('../../utils/geo');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { createBulkNotifications } = require('../notificationService');
const { quietHoursOf, inQuietHours } = require('../plans/planNotifications');
const { timezoneFromCoordinates } = require('../../utils/timezone');
const { readByIds } = require('../businessMoney/shared');
const { MOST_WATCH_DAYS, hasEnded } = require('./savedSearchWords');
const { changeExactly } = require('./watchPlaces');
const { markOf, marksOf, hasLooked, knownTo, remembering } = require('./watchMemory');
const pauses = require('../ai/pauses');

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
const OWNERS_AT_ONCE = 100;
// The job's lock is held for ten minutes: a run stops before that, and the next one goes on where it stopped.
const RUN_MS = 8 * 60 * 1000;
// A shop that keeps its address private is shown up to 6 km from where it is (find_businesses_nearby).
const SHOWN_WITHIN_MILES = 4;
const COLUMNS = 'id, user_id, query, filters, latitude, longitude, radius_miles, last_matched_at, created_at';

/** The next running watches after `after`, by id: { page, last }. `last`: whether these are the end of them. */
async function runningWatches(now, after, exact) {
  let query = supabaseAdmin.from('SavedSearch').select(COLUMNS).eq('filters->>shops', 'true').is('filters->>held', null)
    .eq('notify_new_matches', true).gt('created_at', new Date(now - MOST_WATCH_DAYS * DAY).toISOString());
  query = exact ? query.not('filters->>exact', 'is', null).is('filters->>told', null) : query.not('latitude', 'is', null);
  if (after) query = query.gt('id', after);
  const { data, error } = await query.order('id').limit(READ_SIZE);
  if (error) throw new Error(`Failed to read the shop watches: ${error.message}`);
  return { page: (data || []).filter((watch) => !hasEnded(watch, now)), last: (data || []).length < READ_SIZE, end: data?.[data.length - 1]?.id };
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
  const pages = async (columns, words, withChoices = false) => {
    const rows = [];
    // Every one of them, page after page: the one near somebody may be the oldest.
    for (let after = null; ;) {
      let query = changedItems(columns, now).textSearch('search_tsv', words, { type: 'websearch', config: 'english' });
      if (withChoices) query = query.neq('modifiers', '[]');
      if (after) query = query.gt('id', after);
      const { data, error } = await query.order('id').limit(READ_SIZE);
      if (error) throw new Error(`Failed to read new items: ${error.message}`);
      rows.push(...(data || []));
      if ((data || []).length < READ_SIZE) break;
      after = data[data.length - 1].id;
    }
    return rows;
  };
  const read = async (words, thing) => {
    // "Red shirt medium": a shirt that comes in Medium has the size among its choices, which the index doesn't have.
    const any = byChoice.wordsFor(thing);
    const [named, chosen] = await Promise.all([
      pages('id, business_user_id, created_at', words),
      any ? pages('id, business_user_id, created_at, name, description, tags, modifiers', any, true) : [],
    ]);
    const have = new Set(named.map((row) => row.id));
    const rows = [...named, ...chosen.filter((item) => !have.has(item.id) && byChoice.answers(item, thing))
      .map(({ id, business_user_id, created_at }) => ({ id, business_user_id, created_at }))];
    await readPoints(rows.map((row) => row.business_user_id));
    return rows.map((row) => ({ ...row, point: points.get(row.business_user_id) })).filter((item) => item.point);
  };
  return (query) => {
    const said = String(query).toLowerCase();
    const words = storefrontItems.lookFor(said);
    if (!byWords.has(words)) byWords.set(words, read(words, storefrontItems.soughtIn(said)));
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
const changeIfSame = async (watch, change, now = Date.now()) => (hasEnded(watch, now) ? null : changeExactly(watch, change, (query) => {
  let same = query.eq('notify_new_matches', true).eq('filters->>shops', 'true').is('filters->>held', null).eq('query', watch.query);
  // One on an exact item has no point.
  if (!watch.filters.exact) same = same.eq('latitude', watch.latitude).eq('longitude', watch.longitude).eq('radius_miles', watch.radius_miles);
  return watch.last_matched_at ? same.eq('last_matched_at', watch.last_matched_at) : same.is('last_matched_at', null);
}));

/** Is it the owner's quiet hours now: their own, else the app's, by the clock where the watch looks? */
async function isQuietFor(watch, now) {
  const zone = watch.filters.exact?.tz || timezoneFromCoordinates(watch.latitude, watch.longitude, 'America/Los_Angeles');
  return inQuietHours(await quietHoursOf(watch.user_id, zone), new Date(now));
}

/**
 * May its owner be told now: not in their quiet hours, and not while they have paused everything. Asked right before a notice.
 * Throws when that can't be read: then it is looked at next time.
 */
const mayTell = async (watch, now) => !(await pauses.isPaused(watch.user_id)) && !(await isQuietFor(watch, now));

/** Who of the owners of these watches has paused everything. */
async function pausedOwners(watches) {
  const ids = [...new Set(watches.map((watch) => String(watch.user_id)))];
  const paused = new Set();
  for (let i = 0; i < ids.length; i += OWNERS_AT_ONCE) for (const id of await pauses.pausedAmong(ids.slice(i, i + OWNERS_AT_ONCE))) paused.add(id);
  return paused;
}

/**
 * The owner has paused everything: the watch rests. `look` keeps that and since when, so once they go on, what can be had by then
 * is no news (tellOne and exactWatches.tell). Its days go on, as with a pause of its own.
 */
async function rest(read) {
  const watch = await settled(read);
  if (watch && !watch.filters.look?.paused) await changeExactly(watch, { filters: { look: { paused: new Date().toISOString() } } });
  return false;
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
  // One on an exact item was for this alone.
  if (watch.filters.exact) return changeExactly(watch, { filters: { told: new Date().toISOString(), telling: undefined } });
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

/** Tells the owner of a claimed watch, and ends the claim. Throws when it couldn't be told: then it is told of next time. */
async function send(claimed, { link, metadata }, items = []) {
  const sent = await createBulkNotifications([{ userId: claimed.user_id, type: TYPE, ...NOTICE, link, metadata: { searchId: claimed.id, ...metadata } }]);
  // Can't be looked up or kept now: the claim stands, and the next run finds out what came of it.
  const made = sent.length > 0 || await noticeMade(claimed);
  await settle(claimed, made, items);
  if (!made) throw new Error('The notice could not be made');
}

/** Ends the claim of a run that stopped in the middle. Null when another run is at it now, or somebody changed the watch. */
async function settled(watch) {
  if (!watch.filters?.telling) return watch;
  if (Date.now() - Date.parse(watch.filters.telling.at) < TELLING_MS) return null;
  return settle(watch, await noticeMade(watch));
}

/**
 * A watch was started, moved to another place or went on after a pause: what can be had there already is no news, but for `except`. Never throws:
 * without it the job looks the next time (tellOne).
 * @returns {Promise<object>} the watch as it is kept
 */
async function begin(watch, except = new Set()) {
  try {
    const there = (await answersTo(watch)).map((item) => String(item.id)).filter((id) => !except.has(id));
    return await changeIfSame(watch, { filters: { ...remembering(watch.filters, there.map(markOf)), look: undefined } }) || watch;
  } catch (err) {
    logger.warn('shopWatches.start_unread', { error: err.message });
    return watch;
  }
}

/** @returns {Promise<boolean>} whether the owner was told of something */
async function tellOne(read, changes, clock) {
  const watch = await settled(read);
  if (!watch) return false;
  if (Date.parse(watch.last_matched_at) > clock() - QUIET_MINUTES * 60 * 1000) return false;
  const reach = Number(watch.radius_miles) + SHOWN_WITHIN_MILES;
  const changed = (await changes(watch.query)).filter(({ point }) => (
    haversineMiles(watch.latitude, watch.longitude, point.latitude, point.longitude) <= reach));
  if (!hasLooked(watch.filters) || watch.filters.look) {
    // What was there when it began, or went on, couldn't be read then: all but what was put up since.
    // After a rest nothing is excepted: what was put up while everything was paused isn't told of.
    const since = watch.filters.look?.paused ? Infinity : Date.parse(watch.filters.since || watch.created_at);
    await begin(watch, new Set(changed.filter((item) => Date.parse(item.created_at) > since).map((item) => String(item.id))));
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
  if (!await mayTell(watch, now)) return false;
  const items = found.map((item) => item.id);
  const claimed = await claim(watch, now, items);
  if (!claimed) return false;
  const [first] = found;
  await send(claimed, {
    link: `/b/${encodeURIComponent(first.business.username)}?item=${first.id}&source=search`,
    metadata: { itemId: first.id, businessId: first.business.id },
  }, items);
  return true;
}

/** Looks at one for words, and keeps with it since when it couldn't be looked at (watchDesk.js says so to its owner). */
async function lookAfter(watch, changes, clock) {
  try {
    const told = await tellOne(watch, changes, clock);
    if (watch.filters.failed) {
      const { data: now } = await supabaseAdmin.from('SavedSearch').select(COLUMNS).eq('id', watch.id).maybeSingle();
      if (now) await changeExactly(now, { filters: { failed: undefined } });
    }
    return told;
  } catch (err) {
    if (!watch.filters.failed) await changeExactly(watch, { filters: { failed: new Date().toISOString() } }).catch(() => {});
    throw err;
  }
}

/** The same for the ones on an exact item: a page of them, whose items and shops are read together. */
async function pageOfExact(page) {
  const exactWatches = require('./exactWatches');
  const facts = await exactWatches.factsOf(page);
  return async (read, clock) => {
    const watch = await settled(read);
    if (!watch || hasEnded(watch, clock())) return false;
    return exactWatches.tell(watch, facts(watch), clock);
  };
}

/**
 * Looks at every running watch of one kind after `from`, a thousand at a time, until `until`. One that can't be looked at never
 * stops the others; it is looked at again next time. `ofPage(page)`: answers how to look at one of that page.
 * @returns {Promise<{ watches: number, told: number, failed: number, stoppedAt: string|null, why: string|null }>}
 */
async function lookAtAll({ now, clock, until, from, exact, ofPage }) {
  const answer = { watches: 0, told: 0, failed: 0, stoppedAt: null, why: null };
  for (let after = from; ;) {
    const { page, last, end } = await runningWatches(now, after, exact);
    let look;
    let paused = new Set();
    try {
      paused = await pausedOwners(page);
      look = page.length ? await ofPage(page) : null;
    } catch (err) {
      look = () => Promise.reject(err);
    }
    for (let i = 0; i < page.length; i += AT_ONCE) {
      const some = page.slice(i, i + AT_ONCE);
      const done = await Promise.allSettled(some.map((watch) => (paused.has(String(watch.user_id)) ? rest(watch) : look(watch, clock))));
      answer.watches += some.length;
      answer.told += done.filter((one) => one.value === true).length;
      const failed = done.filter((one) => one.status === 'rejected');
      answer.failed += failed.length;
      answer.why = answer.why || failed[0]?.reason?.message || null;
      if (Date.now() >= until) return { ...answer, stoppedAt: some[some.length - 1].id };
    }
    if (last) return answer;
    after = end;
  }
}

/** When the job last began a round that looked at every watch for words (watchDesk.js), as ISO text; null when it can't be read. */
async function lastLooked() {
  return (await require('../../jobs/jobLock').readState(JOB))?.looked || null;
}

/**
 * The job (jobs/index.js): first the watches on an exact item, for half of the time at most, then the ones for words. Out of
 * time, it stops between watches and keeps where it was, so the next run goes on from there. Stopped in the middle, nothing is
 * told twice or lost: the next run looks whether the notice of a claimed watch is there.
 */
async function tellOfNewItems(now = Date.now(), { runMs = RUN_MS } = {}) {
  const { readState, writeState } = require('../../jobs/jobLock');
  const began = Date.now();
  const clock = () => now + (Date.now() - began);
  const state = (await readState(JOB)) || {};
  const exact = await lookAtAll({ now, clock, until: began + runMs / 2, from: state.exact_after || null, exact: true, ofPage: pageOfExact })
    .catch((err) => ({ watches: 0, told: 0, failed: 1, stoppedAt: state.exact_after || null, why: err.message }));

  // A round that was cut short goes on: it began when its first run did.
  const round = (state.after && state.round) || new Date(began).toISOString();
  const { data: any, error } = await changedItems('id', now).limit(1);
  let words = { watches: 0, told: 0, failed: 0, stoppedAt: null, why: error ? `Failed to read new items: ${error.message}` : null };
  // Nothing at all changed: no need to look at each, but for those that couldn't be looked at before.
  if (!error && (any?.length || state.failed)) {
    const changes = changesReader(now);
    words = await lookAtAll({ now, clock, until: began + runMs, from: state.after || null, exact: false, ofPage: () => (watch) => lookAfter(watch, changes, clock) });
  }
  const kept = {
    exact_after: exact.stoppedAt, after: error ? state.after || null : words.stoppedAt, round,
    looked: error || words.stoppedAt ? state.looked || null : round, failed: Boolean(words.failed) || (Boolean(error) && Boolean(state.failed)),
  };
  await writeState(JOB, kept);
  const answer = {
    watches: exact.watches + words.watches, told: exact.told + words.told, failed: exact.failed + words.failed, stopped: Boolean(exact.stoppedAt || words.stoppedAt),
  };
  if (answer.failed) logger.warn('shopWatches.watches_unread', { failed: answer.failed, of: answer.watches, error: exact.why || words.why });
  if (error) throw new Error(words.why);
  return answer;
}

module.exports = { NOTICE, begin, claim, settle, send, isQuietFor, mayTell, lastLooked, tellOfNewItems };
