'use strict';

/**
 * Looking for a thing (Real-World Dispatch, Stage 2, Sub-Wave 2C; D2-INV-4): a person's "I'm looking for a jogging
 * stroller under $120" is matched privately to the items people nearby have put up, and never shown a board.
 *
 *   createWant     a `drafting` item dispatch on the asker's side (`scope_packet.side = 'want'`)
 *   matchesFor     the items that answer it, as cards that say what and about how far, never who or where. With
 *                  nothing to show the answer is NOT an empty list on its own: it carries `watch_offer`, one calm
 *                  sentence and one button ("Demand Watch").
 *   watch/unwatch  `drafting` → `routing`: Pantopus keeps an eye out for 30 days and tells them, quietly, when one
 *                  comes up. The owner of an item never learns who is watching, or how many.
 *   tellWatchers   an item was put up: the people watching for one like it are told once each
 *   found          a watcher's pickup is booked: that watch ends
 *   met            what they looked for was bought another way, or the goal it was linked to is met: it ends too
 *   seenNear       every check of a match but the words, for the one other reader of these items (a buyer's goal,
 *                  services/deals/items/private/find.js)
 *
 * A match is measured between the two homes' coarse cells (matching.js), needs a verified home on both sides, and
 * never crosses a block either way.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const store = require('../store');
const flag = require('../flag');
const { fail, notFound, unavailable, invalidState, isUuid, same } = require('../errors');
const { LIMITS, MODES, PAID_MODES } = require('./policy');
const scope = require('./scope');
const matching = require('./matching');
const people = require('./people');
const notices = require('./notices');
const views = require('./views');

const DAY = 24 * 60 * 60 * 1000;
const OPEN = ['routing', 'offers_ready'];
const SHOWN = 12;
const READ = 300;
// Distances are measured between coarse one-mile cells, so the square read from the database is a little wider.
const CELL_SLACK_MILES = 1.5;

/**
 * The square around a point that holds everything within `miles` (with the cells' slack): what the database is asked
 * for, so a read limit applies among nearby rows, never among every city's. → { latMin, latMax, lngMin, lngMax }
 */
function squareAround(point, miles) {
  const reach = miles + CELL_SLACK_MILES;
  const dLat = reach / 69;
  const dLng = reach / (69 * Math.max(0.2, Math.cos((point.latitude * Math.PI) / 180)));
  return { latMin: point.latitude - dLat, latMax: point.latitude + dLat, lngMin: point.longitude - dLng, lngMax: point.longitude + dLng };
}
/** Dispatch rows whose home is inside the square (an inner join on the home's map point). */
const inSquare = (query, square) => query.gte('home.map_center_lat', square.latMin).lte('home.map_center_lat', square.latMax)
  .gte('home.map_center_lng', square.lngMin).lte('home.map_center_lng', square.lngMax);
const WITH_HOME = '*, home:Home!inner(map_center_lat, map_center_lng)';
const withoutHome = (rows) => (rows || []).map(({ home: _home, ...row }) => row);
const WATCH_OFFER = Object.freeze({ can_watch: true, sentence: 'Nothing like that nearby right now. Want a quiet heads-up when one comes up?' });

// ── From words ───────────────────────────────────────────────

const OFFERING = /\b(?:sell(?:ing)?|for sale|giv(?:e|ing) (?:it |this |them )?away|get(?:ting)? rid of|rent(?:ing)? (?:it |this |my \w+ )?out|lend(?:ing)? (?:it |this |my \w+ )?out|free to (?:a )?good home)\b/i;

// A price in a person's words: "under 70", "under $70", "up to 70 dollars", "$65 at most", "70 bucks max". A number with
// a unit after it is not a price ("up to 3 days", "max 5 miles away").
const UNIT = '(?:days?|nights?|hours?|hrs?|weeks?|wks?|months?|years?|yrs?|miles?|mi|blocks?|minutes?|mins?|feet|foot|ft|inch(?:es)?|lbs?|pounds?|kg|gallons?|gal|people|persons?|kids?|seats?|percent|volts?|v|watts?|amps?|gb|tb|mm|cm|oz|ounces?|quarts?|liters?)';
const CURRENCY = '(?:dollars?|bucks?|usd)';
const PRICE_AFTER_WORD = new RegExp(`\\b(?:under|below|less than|up to|max(?:imum)?|at most|no more than)\\s*(?:\\$\\s*(\\d{1,5})(?:\\.\\d{2})?|(\\d{1,5})(?:\\.\\d{2})?(?![\\d.%]|\\s*${UNIT}\\b))(?:\\s*${CURRENCY}\\b)?`, 'i');
const PRICE_AFTER_NUMBER = new RegExp(`(?:\\$\\s*(\\d{1,5})(?:\\.\\d{2})?|\\b(\\d{1,5})(?:\\.\\d{2})?\\s*${CURRENCY})\\s*(?:or less|max|tops|at most)\\b`, 'i');
// A limit that is not a price, cut out of the words with the price: "for up to 3 days", "max 5 miles away", "within 2 miles".
const LIMIT = new RegExp(`\\b(?:up to|max(?:imum)?|at most|no more than|under|below|less than|within)\\s*\\d{1,5}(?:\\.\\d+)?\\s*${UNIT}\\b(?:\\s+away)?`, 'i');
// Money with no "under" or "max" around it ("a bike for 70 bucks"): not a cap, and not words of the thing either.
const AMOUNT = new RegExp(`\\b\\d{1,5}(?:\\.\\d{2})?\\s*${CURRENCY}\\b`, 'i');
const everywhere = (pattern) => new RegExp(pattern.source, 'gi');

/**
 * What a person's words ask of goods, with no model: `offer` (they have a thing to pass on) or `want` (they are
 * looking for one), and how: to buy, rent, borrow or take for free.
 * @returns {{ side: 'offer'|'want', mode: string, modes: string[], max_price_cents: number|null }}
 */
function readAsk(prompt) {
  const text = String(prompt || '');
  const free = /\bfree\b|\bgive(?:n)? away\b|\bgiving away\b/i.test(text);
  const borrow = /\bborrow|\blend me\b|\bloan(?: me)?\b/i.test(text);
  const rent = /\brent\b|\brental\b|\bhire\b/i.test(text);
  if (OFFERING.test(text)) {
    const mode = /\bgiv(?:e|ing) (?:it |this |them )?away|\bfree\b/i.test(text) ? 'item_free'
      : /\blend/i.test(text) ? 'item_borrow' : /\brent/i.test(text) ? 'item_rent' : 'item_sale';
    return { side: 'offer', mode, modes: [mode], max_price_cents: null };
  }
  const priced = text.match(PRICE_AFTER_WORD) || text.match(PRICE_AFTER_NUMBER);
  const max = priced ? Number(priced[1] ?? priced[2]) * 100 : null;
  const modes = borrow ? ['item_borrow', 'item_rent', 'item_free'] : rent ? ['item_rent', 'item_borrow'] : free ? ['item_free'] : ['item_sale', 'item_free'];
  return { side: 'want', mode: modes[0], modes, max_price_cents: Number.isSafeInteger(max) && max > 0 ? max : null };
}

/** The words that name the thing, for a want's `query`: what was typed, without the price, a limit or the asking around it. */
function queryOf(prompt) {
  const asked = matching.splitWant([PRICE_AFTER_WORD, PRICE_AFTER_NUMBER, LIMIT, AMOUNT].reduce((text, pattern) => text.replace(everywhere(pattern), ' '), String(prompt || '')));
  // What it is for is kept after its own word ("tile saw for bathroom"), so the match can tell it from the name.
  const words = asked.extra.length ? `${asked.named.join(' ')} ${asked.word} ${asked.extra.join(' ')}` : asked.named.join(' ');
  return (asked.named.length ? words : String(prompt || '').replace(/\s+/g, ' ').trim()).slice(0, 80);
}

// ── A want ───────────────────────────────────────────────────

async function ownWant(dispatchId, userId) {
  const row = await store.readDispatch(dispatchId);
  if (!row || !same(row.origin_user_id, userId) || !scope.isWant(row)) throw notFound();
  return row;
}

async function byRequestId(userId, clientRequestId) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('origin_user_id', userId).eq('client_request_id', clientRequestId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/**
 * POST /goods/wants. A `drafting` want: what the person is looking for, from fields or from their own words
 * (`prompt`). The same `clientRequestId` again answers the same one.
 * @returns {Promise<{ made: boolean, row: object }>}
 */
async function createWant({ user, prompt = null, query = null, category = null, maxPriceCents = null, modes = null, radiusMiles = null, homeId = null, clientRequestId }) {
  if (!isUuid(clientRequestId)) throw fail(400, 'VALIDATION', 'This needs an id.', { field: 'client_request_id' });
  const earlier = await byRequestId(user.id, clientRequestId);
  if (earlier) {
    if (!scope.isWant(earlier)) throw fail(409, 'REQUEST_REUSED', 'That id was already used for something else.');
    return { made: false, row: earlier };
  }
  await people.assertAdult(user.id);
  const home = await people.homeOf(user.id, homeId);
  const read = readAsk(prompt || query);
  // Only the ways this person may take an item part in a want (buying and renting while paid goods are on for them):
  // a watch for nothing they could ever be matched to is refused, never kept silently.
  const asked = Array.isArray(modes) && modes.length ? modes : read.modes;
  const allowed = (await modesFor(user, asked.filter((mode) => MODES.includes(mode))));
  if (!allowed.length) {
    throw fail(400, 'VALIDATION', 'That way of getting something is not available to you yet.', { field: 'item_want.modes' });
  }
  const cleaned = scope.cleanWant({
    query: query || queryOf(prompt),
    category: category || undefined,
    max_price_cents: maxPriceCents ?? read.max_price_cents ?? undefined,
    modes: allowed.length ? allowed : asked,
    radius_miles: radiusMiles ?? undefined,
  });
  if (!cleaned.ok) throw fail(400, cleaned.code, cleaned.message, { field: cleaned.field });
  const { data, error } = await supabaseAdmin.from('Dispatch').insert({
    dispatch_kind: 'item',
    route_mode: cleaned.item_want.modes[0],
    origin_type: 'user',
    origin_user_id: user.id,
    home_id: home.id,
    area_label: home.areaLabel,
    license_required: false,
    scope_packet: scope.wantPacket(cleaned.item_want),
    client_request_id: clientRequestId,
  }).select('*').maybeSingle();
  if (error) {
    if (error.code === '23505') {
      const row = await byRequestId(user.id, clientRequestId);
      if (row) return { made: false, row };
    }
    logger.error('dispatch.goods.want_not_saved', { error: error.message, code: error.code });
    throw unavailable("We couldn't save that. Please try again.");
  }
  return { made: true, row: data };
}

/**
 * What an ask would find, with NOTHING saved (the assistant shows it before a tap): for someone looking, the matches
 * or the offer to watch; for someone with a thing to pass on, how they said they would.
 * @returns {Promise<{ side: 'offer'|'want', suggested_route: string, goods_next: 'create_item'|'matches'|'watch', matches?: object[], watch_offer?: object }>}
 */
async function previewAsk({ user, prompt, homeId = null }) {
  const read = readAsk(prompt);
  if (read.side === 'offer') return { side: 'offer', suggested_route: read.mode, goods_next: 'create_item' };
  await people.assertAdult(user.id);
  const home = await people.homeOf(user.id, homeId);
  const allowed = await modesFor(user, read.modes);
  const cleaned = scope.cleanWant({ query: queryOf(prompt), max_price_cents: read.max_price_cents ?? undefined, modes: allowed.length ? allowed : read.modes });
  if (!cleaned.ok) throw fail(400, cleaned.code, cleaned.message, { field: cleaned.field });
  const found = await matchesOf(user, { status: 'drafting', home_id: home.id, scope_packet: scope.wantPacket(cleaned.item_want) });
  return { side: 'want', suggested_route: cleaned.item_want.modes[0], goods_next: found.matches.length ? 'matches' : 'watch', ...found };
}

/** The modes a person may be matched to: the paid ones only while paid goods are on for them. */
async function modesFor(user, wanted) {
  const paidOn = await flag.paidGoodsFor(user);
  return (wanted || MODES).filter((mode) => paidOn || !PAID_MODES.has(mode));
}

/** Open items of these modes near a point, newest first: the pool a want is matched against. */
async function openItems(modes, exceptOwnerId, point, miles) {
  if (!modes.length || !point) return [];
  const query = supabaseAdmin.from('Dispatch').select(WITH_HOME)
    .eq('dispatch_kind', 'item').eq('scope_packet->>side', 'offer').in('route_mode', modes).in('status', OPEN)
    .is('accepted_fulfiller_id', null).neq('origin_user_id', exceptOwnerId).gt('routing_expires_at', new Date().toISOString());
  const { data, error } = await inSquare(query, squareAround(point, miles)).order('created_at', { ascending: false }).limit(READ);
  if (error) throw unavailable();
  return withoutHome(data);
}

/**
 * The open items near a home that this person may see: in the modes open to them, near enough by the two homes' cells, and never
 * across a block either way (a block that can't be read throws). Who reads must be an adult with a verified home there: the caller
 * asks that first. `fits(item, miles)`: which of them are meant. → [{ item, miles, place }], in no order
 */
async function seenNear(user, { home, modes, miles, fits }) {
  const pool = await openItems(await modesFor(user, modes), user.id, home.point, miles);
  // Their own home is among them, so that this is read also when nothing is near: the time it takes says nothing about what they can't see.
  const places = await people.placesOf([home.id, ...pool.map((row) => row.home_id)]);
  const near = [];
  for (const item of pool) {
    const place = places.get(people.key(item.home_id));
    const away = matching.coarseMiles(home.point, place?.point);
    if (fits(item, away)) near.push({ item, miles: away, place });
  }
  if (!near.length) return near;
  const blocked = await people.blockedAmong(user.id, near.map(({ item }) => item.origin_user_id));
  return near.filter(({ item }) => !blocked.has(people.key(item.origin_user_id)));
}

/**
 * GET /goods/matches?want_id=. The items that answer a want, nearest first: `{ matches, watch_offer? }`. With none,
 * `watch_offer` is always there: a client draws that sentence and its button, never an empty list.
 */
async function matchesFor({ user, dispatchId }) {
  const want = await ownWant(dispatchId, user.id);
  return matchesOf(user, want);
}

async function matchesOf(user, want) {
  const asked = want.scope_packet.item_want;
  const watching = want.status === 'routing';
  const answer = (matches) => ({
    matches,
    ...(matches.length ? {} : { watch_offer: watching ? { can_watch: false, watching: true, sentence: "Nothing yet. Pantopus is keeping an eye out and will tell you." } : { ...WATCH_OFFER } }),
  });
  if (!['drafting', 'routing'].includes(want.status)) return answer([]);
  const home = (await people.placesOf([want.home_id])).get(people.key(want.home_id));
  if (!home?.point) return answer([]);
  const none = async () => {
    const out = answer([]);
    const people_ = asked.modes.includes('item_borrow') ? await askPeople(user, want, asked) : null;
    return people_ ? { ...out, ask_people: people_ } : out;
  };
  const near = await seenNear(user, {
    home, modes: asked.modes, miles: Number(asked.radius_miles) || LIMITS.watch_radius_miles.default,
    fits: (item, miles) => matching.fits(asked, { mode: item.route_mode, specs: item.scope_packet.item_specs, terms: item.scope_packet.terms }, miles),
  });
  // What the thing is for is never required, but an item that also says it ("a cover for my grill": a grill cover) comes first.
  const forWords = matching.splitWant(asked.query).extra;
  const alsoSays = ({ item }) => { const words = matching.itemWords(item.scope_packet.item_specs); return forWords.filter((word) => words.has(word)).length; };
  for (const entry of near) entry.also = forWords.length ? alsoSays(entry) : 0;
  const shown = near.sort((a, b) => b.also - a.also || a.miles - b.miles || Date.parse(b.item.created_at) - Date.parse(a.item.created_at)).slice(0, SHOWN);
  if (!shown.length) return none();
  const files = await views.filesFor(shown.flatMap(({ item }) => (item.scope_packet.item_specs.photo_file_ids || []).slice(0, 3)));
  return answer(shown.map(({ item, miles }) => views.card(item, {
    photos: (item.scope_packet.item_specs.photo_file_ids || []).map((id) => files.get(people.key(id))).filter(Boolean),
    distance: matching.distanceShown(miles),
  })));
}

/**
 * Nothing to borrow is up: where enough people nearby opted in to lending (the engine's free-favor pool, its own
 * count floor), the answer also says they can be asked, with the words to ask with. Asking is the engine's own
 * "What do you need?" (POST /draft, then POST /:id/route as a favor). Only a count, never who. Null otherwise.
 */
async function askPeople(user, want, asked) {
  try {
    const prompt = `Could I borrow a ${asked.query}?`;
    // The engine's own count for its free-favor pool (borrowing is its `lend_tool` category), with nothing asked of the
    // model: a search that found nothing is not worth a model call.
    // eslint-disable-next-line global-require
    const count = await require('../people').eligibleCount({
      user, home: { id: want.home_id }, pool: 'favor', packet: { category: 'lend_tool', category_source: 'rules', prompt, summary: prompt },
    });
    return count ? { prompt, eligible_count: count, route_mode: 'favor' } : null;
  } catch (err) {
    logger.warn('dispatch.goods.ask_people_unread', { error: err.message });
    return null;
  }
}

async function watchCount(userId) {
  const { count, error } = await supabaseAdmin.from('Dispatch').select('id', { count: 'exact', head: true })
    .eq('origin_user_id', userId).eq('dispatch_kind', 'item').eq('scope_packet->>side', 'want').eq('status', 'routing');
  if (error || !Number.isInteger(count)) throw unavailable();
  return count;
}

/**
 * POST /goods/wants/:id/watch. Demand Watch on: `drafting` → `routing` for 30 days, with no invite (nobody is asked;
 * Pantopus watches). The radius and the top price may be set with it.
 * @returns {Promise<object>} the Dispatch row
 */
async function watch({ user, dispatchId, radiusMiles = undefined, maxPriceCents = undefined }) {
  const want = await ownWant(dispatchId, user.id);
  if (want.status === 'routing') return want;
  if (want.status !== 'drafting') throw invalidState(want.id);
  let packet = want.scope_packet;
  if (radiusMiles !== undefined || maxPriceCents !== undefined) {
    const cleaned = scope.cleanWant({
      ...packet.item_want,
      ...(radiusMiles !== undefined ? { radius_miles: radiusMiles } : {}),
      ...(maxPriceCents !== undefined ? { max_price_cents: maxPriceCents } : {}),
    });
    if (!cleaned.ok) throw fail(400, cleaned.code, cleaned.message, { field: cleaned.field });
    packet = scope.wantPacket(cleaned.item_want, packet);
  }
  if ((await watchCount(user.id)) >= LIMITS.watches) {
    throw fail(409, 'WATCH_LIMIT', `Pantopus can watch for ${LIMITS.watches} things at a time. Stop one first.`, { dispatchId: want.id });
  }
  const moved = await store.transition(want.id, ['drafting'], 'routing', {
    actor: 'origin', actor_id: user.id, scope_packet: packet, routing_expires_at: new Date(Date.now() + LIMITS.watch_days * DAY).toISOString(),
  });
  return moved.dispatch;
}

/** DELETE /goods/wants/:id/watch. The person stops watching (or drops a want they never watched). → the row */
async function unwatch({ user, dispatchId }) {
  const want = await ownWant(dispatchId, user.id);
  if (want.status === 'cancelled') return want;
  if (!['drafting', 'routing'].includes(want.status)) throw invalidState(want.id);
  return (await store.transition(want.id, ['drafting', 'routing'], 'cancelled', { actor: 'origin', actor_id: user.id })).dispatch;
}

/** The wants watching near a point (within the widest radius a watch may have), oldest first. */
async function watching(exceptUserId, point) {
  if (!point) return [];
  let query = supabaseAdmin.from('Dispatch').select(WITH_HOME).eq('dispatch_kind', 'item').eq('scope_packet->>side', 'want').eq('status', 'routing')
    .gt('routing_expires_at', new Date().toISOString());
  if (exceptUserId) query = query.neq('origin_user_id', exceptUserId);
  const { data, error } = await inSquare(query, squareAround(point, LIMITS.watch_radius_miles.max)).order('created_at', { ascending: true }).limit(500);
  if (error) throw unavailable();
  return withoutHome(data).filter(scope.isWant);
}

/** Whether this watch is answered by this item, for this watcher (their mode gate, the distance, no block). */
async function answers(want, item, places) {
  const asked = want.scope_packet.item_want;
  const watcher = { id: want.origin_user_id };
  // Dispatch still on for them, and still a verified resident of the home the watch is for.
  if (!(await flag.enabledFor(watcher))) return false;
  try {
    await people.homeOf(watcher.id, want.home_id);
  } catch (err) {
    if (err?.code === 'VERIFIED_HOME_REQUIRED') return false;
    throw err;
  }
  const allowed = await modesFor(watcher, asked.modes);
  if (!allowed.includes(item.route_mode)) return false;
  const miles = matching.coarseMiles(places.get(people.key(want.home_id))?.point, places.get(people.key(item.home_id))?.point);
  if (!matching.fits({ ...asked, modes: allowed }, { mode: item.route_mode, specs: item.scope_packet.item_specs, terms: item.scope_packet.terms }, miles)) return false;
  return !(await people.blocked(want.origin_user_id, item.origin_user_id));
}

/** An item was put up: each person watching for one like it is told once, quietly. → how many were told */
async function tellWatchers(item) {
  if (!scope.isOffer(item) || !OPEN.includes(item.status) || item.accepted_fulfiller_id || item.scope_packet?.deal) return 0;
  if (item.routing_expires_at && Date.parse(item.routing_expires_at) <= Date.now()) return 0;
  const itemPlace = (await people.placesOf([item.home_id])).get(people.key(item.home_id));
  const wants = await watching(item.origin_user_id, itemPlace?.point);
  if (!wants.length) return 0;
  const places = await people.placesOf([item.home_id, ...wants.map((want) => want.home_id)]);
  // What a goal ("Find it for me") tells of isn't told again by the watch it was given.
  // eslint-disable-next-line global-require
  const looked = await require('../../deals/items/private/watches').lookedAfter(wants, item, places);
  let told = 0;
  for (const want of wants) {
    if (looked.has(want.id)) continue;
    try {
      if (await answers(want, item, places)) {
        await notices.watchMatch(want, item);
        told += 1;
      }
    } catch (err) {
      // A block or a flag that couldn't be read: that person is not told (fail closed), the rest are.
      logger.warn('dispatch.goods.watcher_skipped', { wantId: want.id, error: err.message });
    }
  }
  return told;
}

/** Ends these watches, noted as found. A failure is logged: the watch then ends by its time. */
async function endAsFound(wants, note) {
  for (const want of wants) {
    await store.transition(want.id, ['drafting', 'routing'], 'cancelled', {
      actor: 'system', scope_packet: { ...want.scope_packet, watch_found: { ...note, at: new Date().toISOString() } },
    }).catch((err) => logger.warn('dispatch.goods.watch_not_closed', { wantId: want.id, error: err.message }));
  }
}

async function openWants(userId) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('origin_user_id', userId).eq('dispatch_kind', 'item')
    .eq('scope_packet->>side', 'want').in('status', ['drafting', 'routing']).limit(20);
  if (error) throw unavailable();
  return (data || []).filter(scope.isWant);
}

/** This person's pickup of this item is booked: any watch of theirs that it answers ends, noted as found. */
async function found(userId, item) {
  const answered = (await openWants(userId)).filter(({ scope_packet: { item_want: asked } }) => matching.modeFits(asked, item.route_mode) && matching.wordsFit(asked, item.scope_packet.item_specs));
  await endAsFound(answered, { item_id: item.id });
}

/**
 * What they looked for was bought another way: the watch their goal was linked to (`wantId`) ends, if the goal still looked for the same words
 * (`query`), and any other that this thing answers, by the same rule as `found`. `thing`: { title, category } of what was bought, or null.
 */
async function met(userId, { wantId = null, query = null, thing = null }) {
  const answered = (await openWants(userId)).filter((want) => (same(want.id, wantId) && String(query || '').toLowerCase() === want.scope_packet.item_want.query.toLowerCase())
    || (thing && matching.modeFits(want.scope_packet.item_want, 'item_sale') && matching.wordsFit(want.scope_packet.item_want, thing)));
  await endAsFound(answered, { elsewhere: true });
}

/** The person's wants, newest first (GET /goods/mine?side=want). */
async function listMine({ user, status = 'active', cursor = null, limit = 20 }) {
  const statuses = status === 'closed' ? store.CLOSED : status === 'drafts' ? ['drafting'] : ['routing'];
  return store.page('Dispatch', 'created_at',
    (query) => query.eq('origin_user_id', user.id).eq('dispatch_kind', 'item').eq('scope_packet->>side', 'want').not('scope_packet->item_want', 'is', null).in('status', statuses),
    { cursor, limit });
}

module.exports = { WATCH_OFFER, readAsk, queryOf, previewAsk, ownWant, createWant, matchesFor, matchesOf, seenNear, watch, unwatch, tellWatchers, found, met, listMine, watching };
