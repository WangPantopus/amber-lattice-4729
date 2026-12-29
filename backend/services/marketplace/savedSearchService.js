/**
 * savedSearchService.js — A person's saved searches for items, and the alert when a new item matches one.
 *
 * A saved search is words and filters, looked for within `radius_miles` of the point it was saved around. Only the owner
 * sees it, in Saved (services/saved/savedList.js).
 *
 * A shop watch ("Watch for this", where an item search found little) is one with `filters.shops`: it tells of what a
 * shop has (shopWatches.js) as well as of what somebody lists, for 30 days, and a person keeps ten at most.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { typedWords, holdsWord } = require('../../utils/typedWords');
const { haversineMiles } = require('../../utils/geo');
const { createBulkNotifications } = require('../notificationService');
const { applyLocationPrivacyWithSearchPoints } = require('./locationPrivacy');
const { applyMuteAndBlockFilters } = require('./marketplaceService');
const { searchWords, watchIsOver, WATCH_DAYS } = require('./savedSearchWords');

const MAX_SAVED_SEARCHES = 20;
// Beside those, and counted apart: a watch that has ended doesn't count.
const MAX_SHOP_WATCHES = 10;
const MOST_TRIES = 4;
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
    // A shop watch is looked at again and claimed first (shopWatches.js), and says nothing of what it is about.
    const { NOTICE, claim, isQuietFor } = require('./shopWatches');
    const loud = [];
    const silent = [];
    const matched = [];
    const now = Date.now();
    const tell = async (userId) => {
      const searches = byPerson.get(userId).filter((search) => !isWatch(search));
      const watches = [];
      for (const watch of byPerson.get(userId).filter(isWatch)) if (await claim(watch, now).catch(() => false)) watches.push(watch);
      const [search = watches[0]] = searches;
      if (!search) return;
      matched.push(...searches.map((one) => one.id));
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
    if (loud.length) await createBulkNotifications(loud);
    if (silent.length) await createBulkNotifications(silent, { sendPush: false });
    if (!matched.length) return { matchedCount: loud.length + silent.length };

    const { error } = await supabaseAdmin
      .from('SavedSearch')
      .update({ last_matched_at: new Date().toISOString() })
      .in('id', matched);
    if (error) logger.warn('savedSearch.match.update_error', { error: error.message });

    return { matchedCount: loud.length + silent.length };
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

const isWatch = (search) => search.filters?.shops === true;
const watchesOf = (searches) => searches.filter((search) => isWatch(search) && !watchIsOver(search));
const tooManyWatches = () => refused(`You can watch for up to ${MAX_SHOP_WATCHES} things at a time. Take one off in Saved first.`, 'WATCH_LIMIT');

/** Whether this person has all the shop watches they may have, for putting one back (services/saved/savedUndo.js). */
async function watchesAreFull(userId) {
  return watchesOf((await getSavedSearches(userId)).searches).length >= MAX_SHOP_WATCHES;
}

/**
 * Two watches that take the last place at the same moment both see eleven, and both step back. After a moment, not the same
 * for the two, whether there is a place: then one of them has it.
 */
async function placeAfterAll(userId) {
  await new Promise((resolve) => { setTimeout(resolve, 40 + Math.random() * 260); });
  return !await watchesAreFull(userId);
}

/**
 * Saves a search. The same words and filters again change that search's distance and alerts (`updated`), so a search is
 * in Saved once. A shop watch saved again looks for another 30 days.
 */
async function createSavedSearch(ask, attempt = 1) {
  const { userId, query, filters: asked, label, latitude, longitude, radiusMiles, notify = true } = ask;
  const words = String(query || '').trim().replace(/\s+/g, ' ') || null;
  const filters = plainFilters(asked);
  if (!words && !Object.keys(filters).length) throw refused('Search for something first, or pick a filter.');

  const watch = filters.shops === true;
  if (watch && !words) throw refused('Search for something first.');
  const place = { latitude, longitude, radius_miles: radiusMiles, notify_new_matches: notify, ...(watch ? { created_at: new Date().toISOString() } : {}) };
  const update = async (row) => {
    const { data, error } = await supabaseAdmin.from('SavedSearch')
      .update({ ...place, ...(label ? { label } : {}) }).eq('id', row.id).eq('user_id', userId).select().single();
    if (error) throw new Error(`Failed to update saved search: ${error.message}`);
    // One that had ended counts again. Two at the same moment both see eleven, so it can never stay eleven.
    if (watch && await overWatchLimit(userId)) {
      await supabaseAdmin.from('SavedSearch').update({ created_at: row.created_at }).eq('id', row.id).eq('user_id', userId);
      throw tooManyWatches();
    }
    return { search: watch ? await require('./shopWatches').begin(data) : data, updated: true };
  };

  const { searches } = await getSavedSearches(userId);
  const same = searches.find((row) => sameSearch(row, words, filters));
  if (watch && watchesOf(searches).filter((row) => row !== same).length >= MAX_SHOP_WATCHES) throw tooManyWatches();
  if (same) return update(same);
  if (!watch && searches.filter((row) => !isWatch(row)).length >= MAX_SAVED_SEARCHES) {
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
  if (watch && await overWatchLimit(userId)) {
    await deleteSavedSearch({ searchId: search.id, userId });
    if (attempt < MOST_TRIES && await placeAfterAll(userId)) return createSavedSearch(ask, attempt + 1);
    throw tooManyWatches();
  }

  return { search: watch ? await require('./shopWatches').begin(search) : search, updated: false };
}

/** Read once a watch is saved: whoever saves last sees every other one, also from another device at that moment. */
const overWatchLimit = async (userId) => watchesOf((await getSavedSearches(userId)).searches).length > MAX_SHOP_WATCHES;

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
  MAX_SHOP_WATCHES,
  WATCH_DAYS,
  QUIET_MINUTES,
  isWatch,
  watchesAreFull,
  overWatchLimit,
  placeAfterAll,
  MOST_TRIES,
  matchNewListing,
  createSavedSearch,
  getSavedSearches,
  deleteSavedSearch,
};
