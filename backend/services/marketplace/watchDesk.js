'use strict';

/**
 * A person's shop watches as they manage them: the list, a pause, and starting one again. Both kinds are here, for words
 * (shopWatches.js) and for one exact item (exactWatches.js), and share the same ten places (watchPlaces.js).
 *
 * A pause is the watch's own alerts being off (`notify_new_matches`). Its days go on and it keeps its place. When it goes on
 * again, what came in the meantime isn't told of. "Pause all" (ai/pauses.js) rests all of them the same way without changing any: a
 * running one then says that it rests (`resting`), and goes on with everything else.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { readByIds } = require('../businessMoney/shared');
const { pickupNames } = require('../businessCommerce/soldAt');
const { searchWords, wishWords, watchEnds, hasEnded, WATCH_DAYS } = require('./savedSearchWords');
const { MOST, isHeld, takesPlace, watchesOf, pause: wait, changeExactly, start } = require('./watchPlaces');
const shopWatches = require('./shopWatches');
const exactWatches = require('./exactWatches');
const pauses = require('../ai/pauses');

const TRIES = 6;
// The job looks every ten minutes: one that wasn't looked at for this long couldn't be.
const LATE_MS = 60 * 60 * 1000;

const refused = (message, code, status = 400) => Object.assign(new Error(message), { status, code });
const notThere = () => refused("This watch isn't there any more.", 'WATCH_GONE', 404);

function stateOf(watch) {
  if (watch.filters.told) return 'told';
  if (hasEnded(watch)) return 'ended';
  return watch.notify_new_matches ? 'running' : 'paused';
}

/** The last check of a watch that worked, as ISO text; null when there was none yet. */
function checkedAt(watch, looked) {
  if (watch.filters.exact) return watch.filters.checked || null;
  // One job looks for all of them. One it couldn't look at keeps the time from before that (`filters.failed`).
  // Nor was it looked at since everything was paused.
  const last = [looked, watch.filters.failed, watch.filters.look?.paused].filter(Boolean).sort()[0] || null;
  const began = watch.filters.since || watch.created_at;
  if (last && Date.parse(last) > Date.parse(began)) return last;
  return typeof watch.filters.seen === 'string' && !watch.filters.look ? new Date(began).toISOString() : null;
}

/** A watch as its owner sees it. `shop`: the shop as it is named now; `placeName`: which of its places, where it has several. */
function viewOf(watch, looked, shop, placeName, paused) {
  const { exact, days, told, wait: isSo } = watch.filters;
  const state = stateOf(watch);
  const checked = checkedAt(watch, looked);
  return {
    id: watch.id,
    kind: exact ? 'item' : 'words',
    title: searchWords(watch).name,
    state,
    resting: state === 'running' && paused,
    days: Number(days) || WATCH_DAYS,
    started_at: watch.created_at,
    ends_at: watchEnds(watch).toISOString(),
    checked_at: checked,
    check_late: state === 'running' && !paused && Date.now() - Date.parse(checked || watch.created_at) > LATE_MS,
    ...(exact ? {
      wish: exact.wish, wish_text: wishWords(exact), max_total_cents: exact.cents ?? null, pickup_day: exact.day || null,
      item_id: exact.item, option_ids: exact.options, options_text: exact.picked || null, location_id: exact.at, location_name: placeName || null,
      business_id: exact.shop, business_name: shop?.name || shop?.username || exact.shop_name || null, told_at: told || null,
      link: exactWatches.itemLink(shop?.username, exact.item),
      // It was so already when it went on: only the next time is told of.
      so_already: isSo === true,
    } : {
      radius_miles: watch.radius_miles == null ? null : Number(watch.radius_miles),
      link: `/app/discover?${new URLSearchParams({ scope: 'items', q: watch.query })}`,
    }),
  };
}

async function viewsOf(watches, paused = false) {
  const [looked, shops] = await Promise.all([
    shopWatches.lastLooked(),
    readByIds(watches.map((watch) => watch.filters.exact?.shop), (ids) => supabaseAdmin.from('User').select('id, name, username').in('id', ids)),
  ]);
  const shopOf = new Map(shops.map((shop) => [shop.id, shop]));
  const placesOf = new Map(await Promise.all(shops.map(async (shop) => [shop.id, await pickupNames(shop.id)])));
  return watches.map((watch) => {
    const { shop, at } = watch.filters.exact || {};
    return viewOf(watch, looked, shopOf.get(shop), placesOf.get(shop)?.get(at), paused);
  });
}
const viewNow = async (watch) => (await viewsOf([watch], await pauses.isPaused(watch.user_id)))[0];

/** { watches, places, places_taken }, newest first. One that never got its place isn't there. */
async function list(userId) {
  const [all, paused] = await Promise.all([watchesOf(userId), pauses.isPaused(userId)]);
  return {
    watches: await viewsOf(all.filter((watch) => !isHeld(watch)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)), paused),
    places: MOST,
    places_taken: all.filter((watch) => takesPlace(watch)).length,
  };
}

async function changePause(read, paused) {
  let watch = read;
  for (let attempt = 1; ; attempt += 1) {
    if (hasEnded(watch)) throw refused('This watch is over. Start it again.', 'WATCH_ENDED');
    if (Boolean(watch.notify_new_matches) === !paused) return watch;
    const now = new Date().toISOString();
    const changed = await changeExactly(watch, { notify_new_matches: !paused, filters: paused ? {} : { look: true, since: now } });
    if (changed) {
      if (paused) return changed;
      // Unread now, the job does it before it tells of anything.
      return watch.filters.exact ? exactWatches.goOn(changed).catch(() => changed) : shopWatches.begin(changed);
    }
    if (attempt === TRIES) throw new Error('The watch kept changing');
    await wait(40, 200);
    watch = (await watchesOf(read.user_id)).find((one) => one.id === read.id && !isHeld(one));
    if (!watch) throw notThere();
  }
}

/** Pauses one watch, or lets it go on. */
async function setPaused(userId, id, paused) {
  const watch = (await watchesOf(userId)).find((one) => one.id === id && !isHeld(one));
  if (!watch) throw notThere();
  return viewNow(await changePause(watch, paused));
}

/** The same for all that aren't over. One that is taken off or ends in the meantime is no fault. */
async function setAllPaused(userId, paused) {
  const mine = (await watchesOf(userId)).filter((watch) => !isHeld(watch) && !hasEnded(watch));
  const done = await Promise.allSettled(mine.map((watch) => changePause(watch, paused)));
  const failed = done.find((one) => one.status === 'rejected' && !['WATCH_GONE', 'WATCH_ENDED'].includes(one.reason?.code));
  if (failed) throw failed.reason;
  return list(userId);
}

/** Starts a watch again, for `days` from now: one that runs goes on longer, one that is over or paused runs again if there is a place. */
async function renew(userId, id, days) {
  const watch = (await watchesOf(userId)).find((one) => one.id === id && !isHeld(one));
  if (!watch) throw notThere();
  const { exact } = watch.filters;
  if (exact) {
    const again = await exactWatches.startItem({
      userId, itemId: exact.item, optionIds: exact.options, locationId: exact.at, wish: exact.wish, cents: exact.cents, day: exact.day, days,
    });
    return viewNow(again.watch);
  }
  const { watch: started, full, gone } = await start({ user_id: userId, query: watch.query, filters: { shops: true, days } }, {
    latitude: watch.latitude, longitude: watch.longitude, radius_miles: watch.radius_miles, notify_new_matches: true,
  });
  if (full) throw refused(`You can watch for up to ${MOST} things at a time. Stop one of your watches first.`, 'WATCH_LIMIT');
  if (gone) throw notThere();
  return viewNow(await shopWatches.begin(started));
}

/** Starts a watch on one exact item (exactWatches.startItem). */
async function startItem(asked) {
  const { watch, updated } = await exactWatches.startItem(asked);
  return { watch: await viewNow(watch), updated };
}

module.exports = { list, setPaused, setAllPaused, renew, startItem };
