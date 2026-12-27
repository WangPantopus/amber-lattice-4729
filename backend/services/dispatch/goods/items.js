'use strict';

/**
 * The owner's side of an item dispatch (Real-World Dispatch, Stage 2, Sub-Wave 2C): putting an item up to sell, rent
 * out, lend or give away ("Snap & Forget"), changing it, setting the lowest price they would take, taking it down.
 *
 *   createItem     a `drafting` item dispatch: the item's facts and photos, the terms, the local comparables
 *   editItem       change the facts or the terms while it is a draft or on offer. A change to an item on offer ends
 *                  every offer made on the old terms (D2-INV-5: a change needs fresh approval, from both sides).
 *   publish        `drafting` → `routing`: the item is up, matched privately, and the people watching for one are told
 *   setFloor       the one standing price floor of an item for sale (an `AgentRule` row, floor.js)
 *   takeDown       the owner takes it down before any deal: `cancelled`, every open offer released with a kind word
 *   sellingDefaults / saveSellingDefaults   the pickup times and choices set once and copied into each new item
 *
 * No list of items is ever shown to anyone but their owner: an item reaches another person only through a private
 * match (wants.js). Every status move is the database's (`transition_dispatch`).
 */

const { isDeepStrictEqual } = require('node:util');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const coreScope = require('../scope');
const store = require('../store');
const flag = require('../flag');
const { fail, notFound, unavailable, invalidState, isUuid, same } = require('../errors');
const { LIMITS, isMode, isPaid } = require('./policy');
const scope = require('./scope');
const matching = require('./matching');
const floor = require('./floor');
const people = require('./people');
const notices = require('./notices');

const DAY = 24 * 60 * 60 * 1000;
const OPEN = ['routing', 'offers_ready'];
const COUNTED = ['drafting', 'routing', 'offers_ready', 'scheduled', 'changed', 'in_motion', 'reported_done', 'needs_attention'];

/** A cleaner's refusal (scope.js) as the route answers it. */
const refusal = (answer) => fail(400, answer.code, answer.message, { field: answer.field });

/** A paid mode needs paid goods on for the person: off, the mode does not exist for them (the engine's one 404). */
async function assertModeFor(user, mode) {
  if (!isMode(mode)) throw fail(400, 'VALIDATION', 'Choose how to pass it on.', { field: 'route_mode' });
  if (isPaid(mode) && !(await flag.paidGoodsFor(user))) throw notFound();
}

/** The owner's own item dispatch, or the 404. */
async function own(dispatchId, userId) {
  const row = await store.readDispatch(dispatchId);
  if (!row || !same(row.origin_user_id, userId) || !scope.isOffer(row)) throw notFound();
  return row;
}

async function byRequestId(userId, clientRequestId) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('origin_user_id', userId).eq('client_request_id', clientRequestId).maybeSingle();
  if (error) throw unavailable();
  return data || null;
}

/** Local comparables for an item (the marketplace's own price reading, called as it is), or null. Never throws. */
async function compsFor({ category, condition, place }) {
  // Asked from the home's coarse cell, never its own point.
  const point = matching.coarse(place?.point);
  if (!point) return null;
  try {
    // eslint-disable-next-line global-require
    const suggestion = await require('../../marketplace/priceIntelligenceService').getPriceSuggestion({
      category, condition, latitude: point.latitude, longitude: point.longitude, radiusMiles: 10,
    });
    return scope.cleanComps(suggestion);
  } catch (err) {
    logger.warn('dispatch.goods.comps_unread', { error: err.message });
    return null;
  }
}

// ── Selling defaults ─────────────────────────────────────────

const NO_DEFAULTS = Object.freeze({ verified_only: true, allow_runner: false, access_kind: 'porch_pickup', pickup_windows: [] });

/** What the person set once for everything they put up; the plain defaults when they never did. */
async function sellingDefaults(userId) {
  const { data, error } = await supabaseAdmin.from('HelperPreference').select('selling_defaults').eq('user_id', userId).maybeSingle();
  if (error) throw unavailable();
  const cleaned = scope.cleanSellingDefaults(data?.selling_defaults || {});
  return cleaned.ok ? cleaned.selling_defaults : { ...NO_DEFAULTS };
}

/**
 * PUT /goods/selling-defaults. Writes that one column of the person's `HelperPreference` row and nothing else: a row
 * made here has every opt-in at the table's default, off.
 */
async function saveSellingDefaults({ user, body }) {
  await people.assertAdult(user.id);
  await people.homeOf(user.id);
  const cleaned = scope.cleanSellingDefaults(body);
  if (!cleaned.ok) throw refusal(cleaned);
  const { error } = await supabaseAdmin.from('HelperPreference')
    .upsert({ user_id: user.id, selling_defaults: cleaned.selling_defaults, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) {
    logger.error('dispatch.goods.defaults_not_saved', { error: error.message, code: error.code });
    throw unavailable();
  }
  return cleaned.selling_defaults;
}

// ── Putting an item up ───────────────────────────────────────

async function openCount(userId) {
  const { count, error } = await supabaseAdmin.from('Dispatch').select('id', { count: 'exact', head: true })
    .eq('origin_user_id', userId).eq('dispatch_kind', 'item').eq('scope_packet->>side', 'offer').in('status', COUNTED);
  if (error || !Number.isInteger(count)) throw unavailable();
  return count;
}

const amounts = (mode, terms) => ({ price_cents: matching.priceOf(mode, terms), deposit_cents: mode === 'item_rent' ? Number(terms.deposit_cents) || 0 : 0 });

/**
 * POST /goods/items. A `drafting` item dispatch; the same `clientRequestId` again answers the same one.
 * @returns {Promise<{ made: boolean, row: object }>}
 */
async function createItem({ user, routeMode, homeId = null, itemSpecs, terms = null, photoFileIds = [], clientRequestId, itemFacts = null }) {
  if (!isUuid(clientRequestId)) throw fail(400, 'VALIDATION', 'This needs an id.', { field: 'client_request_id' });
  await assertModeFor(user, routeMode);
  const earlier = await byRequestId(user.id, clientRequestId);
  if (earlier) {
    if (!scope.isOffer(earlier)) throw fail(409, 'REQUEST_REUSED', 'That id was already used for something else.');
    return { made: false, row: earlier };
  }
  await people.assertAdult(user.id);
  const home = await people.homeOf(user.id, homeId);
  if ((await openCount(user.id)) >= LIMITS.open_items) {
    throw fail(409, 'ITEM_LIMIT', `You can have ${LIMITS.open_items} things up at a time. Take one down first.`);
  }
  const photos = await coreScope.ownPhotos(photoFileIds, user.id, 'item_specs.photo_file_ids');
  const comps = isPaid(routeMode) && itemSpecs?.category ? await compsFor({ category: itemSpecs.category, condition: itemSpecs.condition, place: home }) : null;
  const specs = scope.cleanItemSpecs(itemSpecs, { photoIds: photos.map((photo) => photo.id), comps });
  if (!specs.ok) throw refusal(specs);
  const cleaned = scope.cleanTerms(terms, { mode: routeMode, defaults: await sellingDefaults(user.id) });
  if (!cleaned.ok) throw refusal(cleaned);

  const { data, error } = await supabaseAdmin.from('Dispatch').insert({
    dispatch_kind: 'item',
    route_mode: routeMode,
    origin_type: 'user',
    origin_user_id: user.id,
    home_id: home.id,
    area_label: home.areaLabel,
    license_required: false,
    // The home's time zone rides along (never answered): the days written about this item are the home's own.
    scope_packet: scope.offerPacket(specs.item_specs, cleaned.terms, { tz: home.zone, item_facts: itemFacts }),
    ...amounts(routeMode, cleaned.terms),
    client_request_id: clientRequestId,
  }).select('*').maybeSingle();
  if (error) {
    if (error.code === '23505') {
      const row = await byRequestId(user.id, clientRequestId);
      if (row) return { made: false, row };
    }
    logger.error('dispatch.goods.item_not_saved', { error: error.message, code: error.code });
    throw unavailable("We couldn't save that. Please try again.");
  }
  return { made: true, row: data };
}

/**
 * PATCH /goods/:id. The facts (`itemSpecs`, the whole object), the photos (`photoFileIds`) and any of the terms may
 * change while it is a draft or on offer. On offer, every offer made on the old terms ends: each person is told, and
 * may offer again on the new ones. `itemFacts`: { before, after }, what the owner confirmed, already checked
 * (services/deals/items/private/facts.js), which asks for this only when a correction or a drawback is in it.
 *
 * Written only over what it has just read (offers.rewrite): the server's own notes, another device's change and a
 * question that came meanwhile stay, and the version is always one more than the one that stands.
 * @returns {Promise<object>} the Dispatch row
 */
async function editItem({ user, dispatchId, itemSpecs = undefined, terms = undefined, photoFileIds = undefined, itemFacts = undefined }) {
  const row = await own(dispatchId, user.id);
  if (!['drafting', ...OPEN].includes(row.status) || row.accepted_fulfiller_id) {
    throw invalidState(row.id, "This can't be changed once a pickup is booked.");
  }
  // eslint-disable-next-line global-require
  const offers = require('./offers');
  const packet = row.scope_packet;
  const home = (await people.placesOf([row.home_id])).get(people.key(row.home_id)) || null;

  let specs = null;
  if (itemSpecs !== undefined || photoFileIds !== undefined) {
    const photoIds = photoFileIds !== undefined
      ? (await coreScope.ownPhotos(photoFileIds, user.id, 'item_specs.photo_file_ids')).map((photo) => photo.id)
      : packet.item_specs.photo_file_ids;
    const wanted = itemSpecs !== undefined ? itemSpecs : packet.item_specs;
    const comps = isPaid(row.route_mode) && wanted?.category ? await compsFor({ category: wanted.category, condition: wanted.condition, place: home }) : null;
    const cleaned = scope.cleanItemSpecs(wanted, { photoIds, comps });
    if (!cleaned.ok) throw refusal(cleaned);
    specs = cleaned.item_specs;
  }
  // The version goes up with any change, so every digest made before it is stale.
  const termsOver = (previous) => {
    const cleaned = scope.cleanTerms(terms || {}, { mode: row.route_mode, previous });
    if (!cleaned.ok) throw refusal(cleaned);
    return cleaned.terms;
  };
  termsOver(packet.terms);
  const draft = row.status === 'drafting';
  /** Writes the change over the row as it stands, or answers null when it can't be changed any more. */
  const write = async (from) => {
    let written = false;
    const saved = await offers.rewrite(from, (now, current) => {
      // A publish or an approval at the same moment keeps what it did.
      written = draft ? current.status === 'drafting' : OPEN.includes(current.status) && !current.accepted_fulfiller_id;
      if (!written) return null;
      if (itemFacts && !isDeepStrictEqual(now.item_facts || null, itemFacts.before)) throw fail(409, 'ITEM_CHANGED', 'This changed on another device. Look at it again.');
      const next = scope.offerPacket(specs || now.item_specs, termsOver(now.terms), { ...scope.keptNotes(now), deal: now.deal, ...(itemFacts ? { item_facts: itemFacts.after } : {}) });
      // Filed under something else: what was confirmed about a sofa says nothing about a lamp.
      if (!itemFacts && next.item_specs.category !== now.item_specs.category) delete next.item_facts;
      return next;
    }, (current) => (draft ? amounts(row.route_mode, termsOver(current.scope_packet.terms)) : {}));
    return written ? saved : null;
  };

  if (draft) {
    const saved = await write(row);
    if (!saved) throw invalidState(row.id);
    return saved;
  }

  // On offer. The offers first (each is ended only from the status read, so one approved meanwhile is not touched),
  // then the packet, then whatever offer came in between: it was made on the old terms too, and nobody could accept it.
  const ended = await offers.endOpenOffers(row, 'changed');
  // (The change is the row's last move: the sweeper's pass for watchers reads items by it.)
  const data = await write((await store.readDispatch(row.id)) || row);
  if (!data) throw invalidState(row.id);
  ended.push(...await offers.endStaleOffers(data, 'changed'));
  let saved = (await store.readDispatch(row.id)) || data;
  if (saved.status === 'offers_ready') saved = await backToRouting(saved);
  if (row.route_mode === 'item_sale') {
    const rule = await floor.readFloor(row.id);
    const ask = Number(saved.scope_packet.terms.ask_cents);
    const kept = rule?.config?.floor_cents != null && Number(rule.config.floor_cents) <= ask ? Number(rule.config.floor_cents) : null;
    await floor.setFloor({ dispatchId: row.id, ownerId: user.id, homeId: row.home_id, title: saved.scope_packet.item_specs.title, askCents: ask, floorCentsWanted: kept });
  }
  await Promise.all(ended.map((invite) => notices.offerEnded(saved, invite, 'changed')));
  // On its new terms it may answer a watch it did not before (a lower price): the watchers are told, as at a publish.
  tellWatchersLater(saved);
  return saved;
}

/** Tells the people watching for an item like this one, without being waited for. Never throws. */
function tellWatchersLater(row) {
  // eslint-disable-next-line global-require
  void Promise.resolve().then(() => require('./wants').tellWatchers(row))
    .catch((err) => logger.warn('dispatch.goods.watchers_untold', { dispatchId: row.id, error: err.message }));
}

/** `offers_ready` → `routing` once no offer waits (the database refuses while one does). Answers the row either way. */
async function backToRouting(row) {
  try {
    return (await store.transition(row.id, ['offers_ready'], 'routing', { actor: 'system' })).dispatch;
  } catch (err) {
    // An offer arrived meanwhile, or one was approved: it stays as it is.
    if (['QUOTED_INVITES_REMAIN', 'ALREADY_APPROVED', 'STATUS_MISMATCH'].includes(err?.refusal?.error)) return (await store.readDispatch(row.id)) || row;
    throw err;
  }
}

/**
 * POST /goods/:id/publish. `drafting` → `routing`: the item is up for 60 days, its floor is set (a sale), and the
 * people watching for one like it are told, quietly. Asked again once it is up: the same answer. `beforeUp(row)`: what has to end first, called
 * once nothing else can refuse it (a public listing it takes the place of, services/deals/items/private/audience.js). → the row then
 * @returns {Promise<object>} the Dispatch row
 */
async function publish({ user, dispatchId, floorCents = undefined, beforeUp = null }) {
  let row = await own(dispatchId, user.id);
  await assertModeFor(user, row.route_mode);
  const terms = row.scope_packet.terms || {};
  const ask = Number(terms.ask_cents) || 0;
  if (row.status !== 'drafting') {
    if (!OPEN.includes(row.status)) throw invalidState(row.id);
    if (floorCents !== undefined && row.route_mode === 'item_sale') await setFloor({ user, dispatchId, floorCents });
    return row;
  }
  await people.assertAdult(user.id);
  await people.homeOf(user.id, row.home_id);
  if (!(terms.pickup_windows || []).length) throw fail(400, 'VALIDATION', 'Add at least one time people can come by.', { field: 'terms.pickup_windows' });
  if (isPaid(row.route_mode)) {
    // eslint-disable-next-line global-require
    await require('./money').assertPayeeReady(user.id);
  }
  // The floor before the item is up: an offer can then never arrive at an item whose floor is not set yet.
  if (row.route_mode === 'item_sale') {
    await floor.setFloor({
      dispatchId: row.id, ownerId: user.id, homeId: row.home_id, title: row.scope_packet.item_specs.title, askCents: ask,
      floorCentsWanted: floorCents === undefined ? null : floorCents,
    });
  }
  if (beforeUp) row = await beforeUp(row);
  const moved = await store.transition(row.id, ['drafting'], 'routing', {
    actor: 'origin',
    actor_id: user.id,
    routing_expires_at: new Date(Date.now() + LIMITS.open_item_days * DAY).toISOString(),
    ...amounts(row.route_mode, terms),
  });
  row = moved.dispatch;
  // Never fails or holds up the publish: the watchers are told by the next sweep if this stops (sweeper.sweepWatchers).
  if (!moved.replayed) tellWatchersLater(row);
  return row;
}

/** PUT /goods/:id/floor. `floorCents` null: the asking price. → { floor_cents } */
async function setFloor({ user, dispatchId, floorCents }) {
  const row = await own(dispatchId, user.id);
  if (row.route_mode !== 'item_sale') throw notFound();
  if (!['drafting', ...OPEN].includes(row.status)) throw invalidState(row.id);
  const ask = Number(row.scope_packet.terms?.ask_cents) || 0;
  const rule = await floor.setFloor({
    dispatchId: row.id, ownerId: user.id, homeId: row.home_id, title: row.scope_packet.item_specs.title, askCents: ask,
    floorCentsWanted: floorCents == null ? null : floorCents,
  });
  return { floor_cents: floor.floorCents(rule, ask) };
}

/**
 * POST /goods/:id/unpublish. The owner takes it down before any pickup is booked: `cancelled`. Every open offer is
 * released (the database does it with the move) and each person is told, kindly.
 * @returns {Promise<object>} the Dispatch row
 */
async function takeDown({ user, dispatchId }) {
  const row = await own(dispatchId, user.id);
  if (row.status === 'cancelled') return row;
  if (!['drafting', ...OPEN].includes(row.status)) throw invalidState(row.id, 'A pickup is booked for this. Call that off instead.');
  // A hold being made for an approved offer is let go before the item comes down.
  // eslint-disable-next-line global-require
  if (row.scope_packet?.deal) await require('./offers').clearDeal(row, 'owner_cancelled');
  // Who wanted to know something about it is forgotten with it.
  const { asks: _asks, ...packet } = row.scope_packet;
  const moved = await store.transition(row.id, ['drafting', ...OPEN], 'cancelled', { actor: 'origin', actor_id: user.id, ...(_asks ? { scope_packet: { ...packet, deal: undefined } } : {}) });
  await floor.endFloor(row.id);
  if (!moved.replayed) await Promise.all((moved.invites_closed || []).map((closed) => notices.offerEnded(moved.dispatch, { id: closed.invite_id, candidate_id: closed.candidate_id }, 'taken_down')));
  return moved.dispatch;
}

/** The owner's items, newest first (GET /goods/mine?side=offer). */
async function listMine({ user, status = 'active', cursor = null, limit = 20 }) {
  if (!['active', 'closed', 'drafts'].includes(status)) throw fail(400, 'VALIDATION', 'Choose active, closed or drafts.', { field: 'status' });
  const statuses = status === 'closed' ? store.CLOSED : status === 'drafts' ? ['drafting'] : store.ACTIVE;
  return store.page('Dispatch', 'created_at',
    (query) => query.eq('origin_user_id', user.id).eq('dispatch_kind', 'item').eq('scope_packet->>side', 'offer').in('status', statuses), { cursor, limit });
}

module.exports = {
  OPEN, own, assertModeFor, compsFor, sellingDefaults, saveSellingDefaults, createItem, editItem, publish, setFloor, takeDown, listMine,
  backToRouting, amounts,
};
