'use strict';

/**
 * The chained pickup (Real-World Dispatch, Stage 2, Sub-Wave 2C; spec §4 "Chained Local Pickup", `parent_dispatch_id`):
 * the person who is getting an item may ask someone nearby to collect it for them. The run is an ordinary `service`
 * dispatch of the engine's free-favor pool (people who opted in to bringing in a package; first accept wins, the
 * engine's own router, caps and private declines), linked to the item by `parent_dispatch_id`.
 *
 *   start       the accepted person asks, once the pickup is booked and only if the owner allows a runner
 *   pickupFor   what the runner reads of the item: its name, the pickup window, and the street address and access
 *               note under the item's own unlock rule AND only while their run is booked or under way. Never the
 *               price, an offer, or either person's name.
 *   collected   the runner has it: noted on the item (the address locks for everyone), the run is on its way
 *
 * Who may carry it: never the item's owner, and never anyone with a block either way with the owner (the engine's
 * router only knows the asker's blocks). Checked when people are asked (a run that would ask such a person is not
 * sent at all) and again on every read a runner makes: the owner's street and porch note are served on neither.
 *
 * The runner marks the run done and the asker confirms it on the engine's own routes; the asker's "Picked up" on the
 * item confirms both. A run never carries money here (the paid pool is not used for it).
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const store = require('../store');
const { fail, notFound, unavailable, invalidState, isUuid, same } = require('../errors');
const { comesBack, isPaid } = require('./policy');
const scope = require('./scope');
const people = require('./people');
const notices = require('./notices');

const RUN_CATEGORY = 'package_pickup';
const LIVE = ['drafting', 'routing', 'scheduled', 'in_motion', 'reported_done'];
const UNDER_WAY = ['scheduled', 'in_motion'];

/**
 * Whether this person may carry the item for someone else: not its owner, and no block either way between them and
 * its owner. A block that can't be read throws (503): never a pass.
 */
async function mayCarry(item, userId) {
  if (same(item.origin_user_id, userId)) return false;
  return !(await people.blocked(userId, item.origin_user_id));
}

/** The item's runs that are still live, newest first. */
async function runsOf(itemId, statuses = LIVE) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('parent_dispatch_id', itemId).eq('dispatch_kind', 'service')
    .in('status', statuses).order('created_at', { ascending: false }).limit(5);
  if (error) throw unavailable();
  return data || [];
}

/** The run this person is carrying out for this item right now, or null. */
async function runBy(itemRow, userId) {
  const { data, error } = await supabaseAdmin.from('Dispatch').select('*').eq('parent_dispatch_id', itemRow.id).eq('accepted_fulfiller_id', userId)
    .in('status', UNDER_WAY).limit(1);
  if (error) throw unavailable();
  return data?.[0] || null;
}

/**
 * POST /goods/:id/pickup-run. The accepted person asks for a runner. Answers the run's dispatch (theirs: the engine's
 * own requester view) once people were privately asked; when nobody can be, the engine's own calm refusal, and they
 * collect it themselves.
 * @returns {Promise<{ made: boolean, run: object }>}
 */
async function start({ user, dispatchId, clientRequestId }) {
  if (!isUuid(clientRequestId)) throw fail(400, 'VALIDATION', 'This needs an id.', { field: 'client_request_id' });
  const row = await store.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row) || !same(row.accepted_fulfiller_id, user.id)) throw notFound();
  if (comesBack(row.route_mode)) throw fail(409, 'RUNNER_NOT_ALLOWED', 'Something lent or rented is collected by the person who will use it.', { dispatchId: row.id });
  if (row.scope_packet.terms?.allow_runner !== true) throw fail(409, 'RUNNER_NOT_ALLOWED', "The owner asked that you collect this one yourself.", { dispatchId: row.id });
  if (row.status !== 'scheduled' || row.completion_proof?.handoff) throw invalidState(row.id);
  if (Date.parse(row.scheduled_end_at) <= Date.now() + 30 * 60 * 1000) throw invalidState(row.id, 'The pickup time is nearly over. Collect it yourself, or ask the owner for another time.');
  // A paid item is collected only while its card hold stands (the address opens on nothing less).
  // eslint-disable-next-line global-require
  if (isPaid(row.route_mode) && !(await require('./money').holdsAuthorized(row))) {
    throw fail(409, 'PAYMENT_NOT_READY', "The card payment hasn't gone through, so nobody can collect it yet.", { dispatchId: row.id });
  }
  // The same id asked again: the run it made, or (when nobody could be asked then) the same answer as then.
  const { data: earlier, error: earlierError } = await supabaseAdmin.from('Dispatch').select('id, status, parent_dispatch_id')
    .eq('origin_user_id', user.id).eq('client_request_id', clientRequestId).maybeSingle();
  if (earlierError) throw unavailable();
  if (earlier) {
    if (!same(earlier.parent_dispatch_id, row.id)) throw fail(409, 'REQUEST_REUSED', 'That id was already used for something else.');
    if (LIVE.includes(earlier.status)) {
      const { v1 } = require('..');
      return { made: false, run: (await v1.readForRole({ user, dispatchId: earlier.id })).dispatch };
    }
    throw fail(409, 'NOBODY_AVAILABLE', 'Nobody nearby can collect it right now. You can still collect it yourself.', { dispatchId: row.id });
  }
  const live = await runsOf(row.id);
  if (live.length) {
    // The same ask again answers the run that is under way; one run an item.
    const { v1 } = require('..');
    return { made: false, run: (await v1.readForRole({ user, dispatchId: live[0].id })).dispatch };
  }
  const { data: home, error: homeError } = await supabaseAdmin.from('Home').select('id, city, state, home_type, year_built, sq_ft, niche_data')
    .eq('id', (await people.homeOf(user.id)).id).maybeSingle();
  if (homeError || !home) throw unavailable();
  // A fixed request, written by the server: nothing of the item's price, its owner or either address is in it.
  const coreScope = require('../scope');
  const trades = require('../trades');
  const trade = trades.tradeOf(RUN_CATEGORY);
  const words = `Bring in a package: collect one item for me from a porch in ${String(row.area_label || 'my area').split(',')[0]} and bring it to my door.`;
  const window = { start_at: new Date(Math.max(Date.parse(row.scheduled_start_at), Date.now() + 5 * 60 * 1000)).toISOString(), end_at: new Date(row.scheduled_end_at).toISOString() };
  const packet = coreScope.build({
    prompt: words, classification: { category: trade.key, categoryLabel: trade.label, source: 'rules' }, home: null, photoIds: [],
    preferredWindow: coreScope.windowFrom(window),
  });
  const { data: draft, error } = await supabaseAdmin.from('Dispatch').insert({
    dispatch_kind: 'service', route_mode: 'favor', origin_type: 'user', origin_user_id: user.id, home_id: home.id,
    area_label: [home.city, home.state].filter(Boolean).join(', ') || null, license_required: false, scope_packet: packet,
    parent_dispatch_id: row.id, client_request_id: clientRequestId,
  }).select('*').maybeSingle();
  if (error || !draft) {
    logger.error('dispatch.goods.run_not_saved', { dispatchId: row.id, error: error?.message, code: error?.code });
    throw unavailable();
  }
  try {
    const sent = await require('../people').route({ user, row: draft, routeMode: 'favor', packet, window: packet.preferred_window });
    // The engine left out people with a block against the asker. The owner's own blocks, and the owner, it cannot
    // know of: a run that asked any such person is taken back at once, with the same calm answer as "nobody".
    const { data: asked, error: askedError } = await supabaseAdmin.from('DispatchInvite').select('candidate_id').eq('dispatch_id', sent.row.id);
    if (askedError) throw unavailable();
    for (const invite of asked || []) {
      if (!(await mayCarry(row, invite.candidate_id))) throw fail(409, 'NOBODY_AVAILABLE', 'Nobody can be asked.');
    }
    const { v1 } = require('..');
    return { made: true, run: (await v1.readForRole({ user, dispatchId: sent.row.id })).dispatch };
  } catch (err) {
    // Nobody can be asked (or anything else went wrong): the run is not left behind, sent or not.
    await store.transition(draft.id, ['drafting', 'routing', 'scheduled'], 'cancelled', { actor: 'system' })
      .catch((cancelErr) => logger.error('dispatch.goods.run_not_taken_back', { dispatchId: row.id, runId: draft.id, error: cancelErr.message }));
    if (err?.code === 'NOBODY_AVAILABLE') {
      throw fail(409, 'NOBODY_AVAILABLE', 'Nobody nearby can collect it right now. You can still collect it yourself.', { dispatchId: row.id });
    }
    throw err;
  }
}

/** The run a runner names, with its item; the 404 for anyone who is not carrying that run out right now. */
async function runOfRunner(user, runId) {
  const run = await store.readDispatch(runId);
  if (!run || run.dispatch_kind !== 'service' || !run.parent_dispatch_id || !same(run.accepted_fulfiller_id, user.id) || !UNDER_WAY.includes(run.status)) throw notFound();
  const item = await store.readDispatch(run.parent_dispatch_id);
  if (!item || !scope.isOffer(item)) throw notFound();
  if (!(await mayCarry(item, user.id))) {
    // The owner, or someone the owner has a block with: nothing of the pickup is theirs to read. The run ends, and
    // the person who asked is told to collect it themselves (never why).
    await standDown(run, item);
    throw notFound();
  }
  return { run, item };
}

/** Ends a run whose runner may not carry the item, and tells its asker once. Never throws. */
async function standDown(run, item) {
  try {
    const moved = await store.transition(run.id, LIVE, 'cancelled', { actor: 'system' });
    if (moved.replayed) return;
    await notices.send(run.origin_user_id, item, { type: 'dispatch_item_update', title: 'Collect it yourself after all',
      body: `Nobody can collect the ${notices.titleOf(item)} for you this time. The pickup time is the same.`, idempotencyKey: `dispatch-item-run-stood-down:${run.id}` });
  } catch (err) {
    logger.error('dispatch.goods.run_not_stood_down', { runId: run.id, dispatchId: item.id, error: err.message });
  }
}

/** GET /goods/pickup-run/:runId. What the runner reads of the item they are collecting. */
async function pickupFor({ user, runId }) {
  const { run, item } = await runOfRunner(user, runId);
  // eslint-disable-next-line global-require
  return { pickup: await require('./views').runnerView(item, run) };
}

/**
 * POST /goods/pickup-run/:runId/collected. The runner has the item: noted on the item (its address locks for
 * everyone) and the run is on its way. The asker and the owner are told.
 */
async function collected({ user, runId }) {
  const { run, item } = await runOfRunner(user, runId);
  if (item.status !== 'scheduled') throw invalidState(item.id);
  if (!item.completion_proof?.handoff) {
    // Only inside the pickup's own unlock, the one the address opens on: the access window open and, for a paid item,
    // every card hold standing. Before it, "Collected" would lock the porch and start the buyer's day early.
    // eslint-disable-next-line global-require
    const holdsOk = !isPaid(item.route_mode) || await require('./money').holdsAuthorized(item);
    // eslint-disable-next-line global-require
    if (!require('./views').unlockedFor(item, { holdsOk })) {
      const notYet = item.access_valid_from && Date.now() < Date.parse(item.access_valid_from);
      throw invalidState(item.id, !holdsOk ? "The card payment hasn't gone through, so this can't be collected yet."
        : notYet ? 'The pickup time has not started yet.' : 'The pickup time is over. Ask the person who is getting it what to do.');
    }
    // eslint-disable-next-line global-require
    const handoff = require('./handoff');
    const saved = await handoff.saveProof(item, handoff.proofWith(item, 'handoff', { by: 'runner', at: new Date().toISOString(), media_file_ids: [] }));
    await Promise.all([
      notices.update(saved, 'owner', { key: 'runner-collected', title: 'Collected', body: `The ${notices.titleOf(item)} was collected for the person who is getting it.` }),
      notices.update(saved, 'other', { key: 'runner-collected-other', title: 'On its way', body: `Your ${notices.titleOf(item)} was collected and is on its way. Confirm when you have it.` }),
    ]);
  }
  if (run.status === 'scheduled') await store.transition(run.id, ['scheduled'], 'in_motion', { actor: 'fulfiller', actor_id: user.id });
  return pickupFor({ user, runId: run.id }).catch(() => ({ pickup: null }));
}

/** The item was called off or reopened: its live runs end with it, and whoever took one is told. Never throws. */
async function endRuns(itemRow) {
  try {
    for (const run of await runsOf(itemRow.id)) {
      const moved = await store.transition(run.id, LIVE, 'cancelled', { actor: 'system' }).catch(() => null);
      if (moved && !moved.replayed && run.accepted_fulfiller_id) {
        await notices.send(run.accepted_fulfiller_id, run, { type: 'dispatch_item_update', title: 'No pickup needed after all',
          body: 'The pickup you offered to do was called off. Thank you for offering.', idempotencyKey: `dispatch-item-run-ended:${run.id}` });
      }
    }
  } catch (err) {
    logger.warn('dispatch.goods.runs_not_ended', { dispatchId: itemRow.id, error: err.message });
  }
}

/** The asker confirmed they have the item: a run that brought it is confirmed with it (the engine's own confirm). Never throws. */
async function confirmRuns(itemRow, user) {
  try {
    for (const run of await runsOf(itemRow.id, ['scheduled', 'in_motion', 'reported_done'])) {
      if (!same(run.origin_user_id, user.id) || !run.accepted_fulfiller_id) continue;
      await require('../lifecycle').complete({ user, dispatchId: run.id });
    }
  } catch (err) {
    logger.warn('dispatch.goods.run_not_confirmed', { dispatchId: itemRow.id, error: err.message });
  }
}

/**
 * The item was marked done by the clock: its run is closed with it. One its runner reported done goes through the
 * engine's own confirm by the clock; one still on its way (collected, never marked done) is closed the same way the
 * engine closes a free favor nobody confirmed (a run never carries money). Never throws.
 */
async function confirmRunsBySystem(itemRow) {
  try {
    // eslint-disable-next-line global-require
    const lifecycle = require('../lifecycle');
    for (const run of await runsOf(itemRow.id, ['in_motion', 'reported_done'])) {
      if (run.status === 'reported_done') {
        await lifecycle.completeBySystem(run);
      } else if (run.route_mode === 'favor' && !run.payment_id && !run.linked_quote_id) {
        const done = await store.transition(run.id, ['in_motion'], 'confirmed', { actor: 'system' });
        await lifecycle.record(done.dispatch);
      }
    }
  } catch (err) {
    logger.warn('dispatch.goods.run_not_confirmed', { dispatchId: itemRow.id, error: err.message });
  }
}

module.exports = { RUN_CATEGORY, start, pickupFor, collected, runBy, runsOf, endRuns, confirmRuns, confirmRunsBySystem, mayCarry };
