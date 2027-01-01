/**
 * savedSearchService.js — A person's saved searches for items, and the alert when a new item matches one.
 *
 * A saved search is words and filters, looked for within `radius_miles` of the point it was saved around. Only the owner
 * sees it, in Saved (services/saved/savedList.js).
 *
 * A shop watch ("Watch for this", where an item search found little) is one with `filters.shops`: it tells of what a
 * shop has (shopWatches.js) as well as of what somebody lists, for 30 days, and a person keeps ten at most. One on one exact
 * item of a shop (`filters.exact`, exactWatches.js) takes one of the same ten places and has nothing to do with what people list.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { typedWords, holdsWord } = require('../../utils/typedWords');
const { haversineMiles } = require('../../utils/geo');
const { createBulkNotifications } = require('../notificationService');
const { applyLocationPrivacyWithSearchPoints } = require('./locationPrivacy');
const { applyMuteAndBlockFilters } = require('./marketplaceService');
const { searchWords, watchIsOver } = require('./savedSearchWords');
const { MAX_Q } = require('../storefrontItems');
const { MOST: MAX_SHOP_WATCHES, isWatch, start } = require('./watchPlaces');

const MAX_SAVED_SEARCHES = 20;
const MAX_RADIUS_MILES = 100;
// One search tells of a new item at most this often, as a saved task search does.
const QUIET_MINUTES = 30;
const READ_SIZE = 1000;
const AT_ONCE = 10;

/**
 * Whether browse would show the listing to userId: a block either way, a mute or a
 * hide leaves it out. If those can't be read, no notice goes out.
 */
async function isShownTo(listing, userId) {
  try {
    return (await applyMuteAndBlockFilters([listing], userId)).length > 0;
  } catch (err) {
    logger.warn('savedSearch.match.filter_error', { error: err.message });
    return false;
  }
}

/** The searches with alerts on that were saved near enough to the point to reach it. */
async function searchesAround({ latitude, longitude }) {
  const latitudes = MAX_RADIUS_MILES / 68;
  const longitudes = latitudes / Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);
  const around = [];
  // Page after page from the last one read, however many there are: a limit would leave the same people out every time.
  for (let after = null; ;) {
    let query = supabaseAdmin
      .from('SavedSearch')
      .select('*')
      .eq('notify_new_matches', true)
      .gte('latitude', latitude - latitudes)
      .lte('latitude', latitude + latitudes)
      .gte('longitude', longitude - longitudes)
      .lte('longitude', longitude + longitudes);
    if (after) query = query.gt('id', after);
    const { data, error } = await query.order('id').limit(READ_SIZE);
    if (error) throw new Error(`Failed to read the saved searches: ${error.message}`);
    around.push(...(data || []));
    if ((data || []).length < READ_SIZE) break;
    after = data[data.length - 1].id;
  }
  return around.filter((search) => !watchIsOver(search) && haversineMiles(latitude, longitude, search.latitude, search.longitude) <= Number(search.radius_miles));
}

/**
 * The searches Pantopus is already looking after for their owner ("Find it for me", docs/product/deal-agent/07-items-contract.md, section 7): what
 * fits is told from there, once. What a goal wouldn't tell, because it asks for more, the alert still says. Unread, it goes out as ever.
 * Answers the ids of the searches whose goal tells of this listing.
 */
async function toldByGoals(searches, listing) {
  if (!searches.length) return new Set();
  const { data, error } = await supabaseAdmin.from('AgentRule').select('id, user_id, config, created_at').eq('kind', 'deal').eq('enabled', true).eq('config->>role', 'buyer')
    .not('config->>saved_search_id', 'is', null).in('user_id', [...new Set(searches.map((search) => search.user_id))].slice(0, 200)).gt('ends_at', new Date().toISOString());
  if (error) logger.warn('savedSearch.match.goals_unread', { error: error.message });
  if (!data?.length) return new Set();
  const { wouldTell } = require('../deals/items/find');
  const told = await Promise.all(data.map((row) => wouldTell(row, listing).catch((err) => { logger.warn('savedSearch.match.goal_unread', { error: err.message }); return false; })));
  return new Set(data.filter((_, i) => told[i]).map((row) => row.config.saved_search_id));
}

// ─── Public API ──────────────────────────────────────────────

/**
 * Tells the people whose saved search a newly created listing matches. Non-blocking — never throws.
 *
 * The distance is measured to the point everybody is shown, as in browse, never to the stored one: an alert that came at
 * one distance and not at another would give the address away (locationPrivacy.js). A listing without a point is near
 * nobody, so it tells no one.
 */
async function matchNewListing(listing) {
  try {
    const [{ point }] = await applyLocationPrivacyWithSearchPoints([listing], null);
    if (!point) return { matchedCount: 0 };

    const quietSince = Date.now() - QUIET_MINUTES * 60 * 1000;
    const near = await searchesAround(point);
    const matching = near.filter((search) => String(search.user_id) !== String(listing.user_id) && isMatch(listing, search));
    const byGoal = await toldByGoals(matching, listing);
    const hits = matching.filter((search) => !byGoal.has(search.id) && !(Date.parse(search.last_matched_at) > quietSince));
    // One notice for each person, whichever of their searches it answers.
    const byPerson = new Map();
    for (const search of hits) byPerson.set(search.user_id, [...(byPerson.get(search.user_id) || []), search]);
    const people = [...byPerson.keys()];
    const told = [];
    for (let i = 0; i < people.length; i += AT_ONCE) {
      const some = people.slice(i, i + AT_ONCE);
      const shown = await Promise.all(some.map((userId) => isShownTo(listing, userId)));
      told.push(...some.filter((_, at) => shown[at]));
    }
    // A shop watch is looked at again and claimed first (shopWatches.js), and says nothing of what it is about. While its owner has
    // paused everything it tells of nothing, and not later either. If that can't be read, no watch tells of this listing.
    const { NOTICE, claim, settle, isQuietFor } = require('./shopWatches');
    const watchers = told.filter((userId) => byPerson.get(userId).some(isWatch));
    const paused = await require('../ai/pauses').pausedAmong(watchers).catch((err) => {
      logger.warn('savedSearch.match.pauses_unread', { error: err.message });
      return new Set(watchers.map(String));
    });
    const loud = [];
    const silent = [];
    const matchedBy = new Map();
    const claimedBy = new Map();
    const now = Date.now();
    const tell = async (userId) => {
      const searches = byPerson.get(userId).filter((search) => !isWatch(search));
      const watches = [];
      for (const watch of paused.has(String(userId)) ? [] : byPerson.get(userId).filter(isWatch)) {
        const claimed = await claim(watch, now).catch(() => null);
        if (claimed) watches.push(claimed);
      }
      claimedBy.set(userId, watches);
      const [search = watches[0]] = searches;
      if (!search) return;
      matchedBy.set(userId, searches.map((one) => one.id));
      const notice = {
        userId,
        type: 'saved_search_match',
        ...(isWatch(search) ? NOTICE : {
          title: `New match: ${listing.title}`,
          body: `It matches your saved search "${searchWords(search).name}", within ${Number(search.radius_miles)} mi.`,
        }),
        link: `/listing/${listing.id}`,
        metadata: { listingId: listing.id, searchId: search.id },
      };
      // In quiet hours a watch's notice waits in the app, without a push: nothing looks at this listing again later.
      (isWatch(search) && await isQuietFor(search, now) ? silent : loud).push(notice);
    };
    for (let i = 0; i < told.length; i += AT_ONCE) await Promise.all(told.slice(i, i + AT_ONCE).map(tell));
    const sent = [
      ...(loud.length ? await createBulkNotifications(loud) : []),
      ...(silent.length ? await createBulkNotifications(silent, { sendPush: false }) : []),
    ];
    // Only who was told counts as told: for the others the next one may come at once.
    const reached = new Set(sent.map((notice) => String(notice.user_id)));
    await Promise.all([...claimedBy].flatMap(([userId, watches]) => watches.map((watch) => settle(watch, reached.has(String(userId)))
      .catch((err) => logger.warn('savedSearch.match.settle_error', { error: err.message })))));
    const matched = [...matchedBy].filter(([userId]) => reached.has(String(userId))).flatMap(([, ids]) => ids);
    if (!matched.length) return { matchedCount: reached.size };

    const { error } = await supabaseAdmin
      .from('SavedSearch')
      .update({ last_matched_at: new Date().toISOString() })
      .in('id', matched);
    if (error) logger.warn('savedSearch.match.update_error', { error: error.message });

    return { matchedCount: reached.size };
  } catch (err) {
    logger.error('savedSearch.matchNewListing.error', { error: err.message });
    return { matchedCount: 0 };
  }
}

/**
 * Check if a listing matches a saved search's criteria.
 */
function isMatch(listing, search) {
  // As the listing search finds it: every word, in any order.
  const texts = [listing.title, listing.description];
  if (search.query && !typedWords(search.query).every((word) => holdsWord(texts, word))) return false;

  const filters = search.filters || {};

  if (filters.category && listing.category !== filters.category) return false;
  if (filters.layer && listing.layer !== filters.layer) return false;
  if (filters.is_free === true && !listing.is_free) return false;
  if (filters.is_wanted === true && !listing.is_wanted) return false;
  if (filters.exact) return false;
  // Somebody else looking for the thing is no answer to a person who wants one.
  if (filters.shops === true && listing.is_wanted) return false;
  // As browse: a listing without a price is in no price range.
  const price = listing.price == null ? null : Number(listing.price);
  if (filters.min_price != null && (price == null || price < filters.min_price)) return false;
  if (filters.max_price != null && (price == null || price > filters.max_price)) return false;

  return true;
}

const refused = (message, code) => Object.assign(new Error(message), { status: 400, code });

/** Only what is set, always in one order, so the same filters are the same search. */
const FILTER_KEYS = ['category', 'layer', 'is_free', 'is_wanted', 'min_price', 'max_price', 'shops'];
const plainFilters = (filters) => Object.fromEntries(FILTER_KEYS
  .filter((key) => filters?.[key] != null && filters[key] !== false && filters[key] !== '')
  .map((key) => [key, filters[key]]));

const sameSearch = (row, query, filters) => (row.query || '').toLowerCase() === (query || '').toLowerCase()
  && JSON.stringify(plainFilters(row.filters)) === JSON.stringify(filters);

/**
 * Saves a search. The same words and filters again change that search's distance and alerts (`updated`), so a search is
 * in Saved once. A shop watch saved again looks for another 30 days.
 */
async function createSavedSearch({ userId, query, filters: asked, label, latitude, longitude, radiusMiles, notify = true, days }) {
  const words = String(query || '').trim().replace(/\s+/g, ' ') || null;
  const filters = plainFilters(asked);
  if (!words && !Object.keys(filters).length) throw refused('Search for something first, or pick a filter.');

  const place = { latitude, longitude, radius_miles: radiusMiles, notify_new_matches: notify };
  if (filters.shops) {
    if (!words) throw refused('Search for something first.');
    // What a shop sells isn't looked at by price, category or "Free" here, so a watch with one would tell of the wrong things.
    if (Object.keys(filters).length > 1) throw refused('A watch looks for words only. Take the price and the other filters off first.', 'WATCH_FILTERS');
    // As long as item search takes.
    if (words.length > MAX_Q) throw refused(`Watch for something in ${MAX_Q} letters or fewer.`);
    const { watch, updated, full, gone } = await start({ user_id: userId, query: words, filters: { ...filters, days }, label }, place);
    if (full) throw refused(`You can watch for up to ${MAX_SHOP_WATCHES} things at a time. Take one off in Saved first.`, 'WATCH_LIMIT');
    if (gone) throw refused('This watch was taken off in the meantime.', 'WATCH_GONE');
    return { search: await require('./shopWatches').begin(watch), updated };
  }
  const update = async (row) => {
    const { data, error } = await supabaseAdmin.from('SavedSearch')
      .update({ ...place, ...(label ? { label } : {}) }).eq('id', row.id).eq('user_id', userId).select().single();
    if (error) throw new Error(`Failed to update saved search: ${error.message}`);
    return { search: data, updated: true };
  };

  const searches = (await getSavedSearches(userId)).searches.filter((row) => !isWatch(row));
  const same = searches.find((row) => sameSearch(row, words, filters));
  if (same) return update(same);
  if (searches.length >= MAX_SAVED_SEARCHES) {
    throw refused(`You can keep up to ${MAX_SAVED_SEARCHES} searches for items. Take one off in Saved first.`);
  }

  const { data: search, error } = await supabaseAdmin
    .from('SavedSearch')
    .insert({ user_id: userId, query: words, filters, label: label || null, ...place })
    .select()
    .single();

  if (error?.code === '23505') {
    // Saved by another tap in the meantime.
    const row = (await getSavedSearches(userId)).searches.find((one) => sameSearch(one, words, filters));
    if (row) return update(row);
  }
  if (error) {
    logger.error('savedSearch.create.error', { error: error.message });
    throw new Error(`Failed to create saved search: ${error.message}`);
  }

  return { search, updated: false };
}

async function getSavedSearches(userId) {
  const { data: searches, error } = await supabaseAdmin
    .from('SavedSearch')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    logger.error('savedSearch.get.error', { error: error.message });
    throw new Error(`Failed to fetch saved searches: ${error.message}`);
  }

  return { searches: searches || [] };
}

async function deleteSavedSearch({ searchId, userId }) {
  const { error } = await supabaseAdmin
    .from('SavedSearch')
    .delete()
    .eq('id', searchId)
    .eq('user_id', userId);

  if (error) {
    logger.error('savedSearch.delete.error', { error: error.message });
    throw new Error(`Failed to delete saved search: ${error.message}`);
  }

  return { deleted: true };
}

module.exports = {
  MAX_RADIUS_MILES,
  matchNewListing,
  createSavedSearch,
  getSavedSearches,
  deleteSavedSearch,
};
