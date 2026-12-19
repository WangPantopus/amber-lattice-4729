'use strict';

/**
 * What the clock does to item dispatches (Real-World Dispatch, Stage 2, Sub-Wave 2C; D2-INV-5): every ending of an
 * offer, an approval, a handoff or a watch is reached by a person or, when nobody acts, here. Nothing is left held.
 *
 *   offers      an offer the owner did not answer in 48 hours ends (the person is told, without a push); an approval
 *               that was not paid for in 24 hours ends, its card hold let go, and the item is open to others again;
 *               an offer left half made by a call that stopped ends quietly
 *   booking     an approval the database made that never reached `scheduled` is finished (a free or lent item)
 *   handoffs    24 hours after the owner said "handed off" with nothing from the other person: confirmed (and
 *               captured). 24 hours after "returned" with nothing from the owner: confirmed (the rent captured, the
 *               deposit released). Not back 12 hours after it was due: the team is told (`needs_attention`).
 *   no-shows    a booked pickup nobody touched for a day after its access window closed is called off: every card
 *               hold released in full, both told
 *   recording   a confirmed item whose money is settled is recorded
 *   lapsed      an item up for 60 days with no taker, and a watch that ran its 30 days, end (`unfilled`)
 *
 * Each step stands alone and may run twice at once: every move is the database's, under the row's lock, and answers
 * a repeat as done. Each answers how many rows it moved.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const store = require('../store');
const { LIMITS, isPaid, comesBack } = require('./policy');
const scope = require('./scope');
const floor = require('./floor');
const notices = require('./notices');
const offers = require('./offers');
const handoff = require('./handoff');
const items = require('./items');

const HOUR = 60 * 60 * 1000;
const BATCH = 200;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const money = () => require('./money');

async function itemsIn(statuses, narrow = (query) => query) {
  const { data, error } = await narrow(supabaseAdmin.from('Dispatch').select('*').eq('dispatch_kind', 'item').in('status', statuses)).order('updated_at', { ascending: true }).limit(BATCH);
  if (error) throw new Error(`Item dispatches unread: ${error.message}`);
  return data || [];
}

/** One row at a time: a row that fails is logged and the rest go on. → how many succeeded */
async function each(rows, name, step) {
  let done = 0;
  for (const row of rows) {
    try {
      if (await step(row)) done += 1;
    } catch (err) {
      logger.warn('dispatchGoodsSweeper: row skipped', { step: name, dispatchId: row.id, error: err.message, code: err.code });
    }
  }
  return done;
}

/** Offers that ran out, approvals nobody paid for, and offers left half made. */
async function sweepOffers() {
  const now = new Date().toISOString();
  // Only invites of item dispatches: a person asked to help with a job (the engine's own pools) is not an offer.
  const { data, error } = await supabaseAdmin.from('DispatchInvite').select('*, dispatch:Dispatch!inner(dispatch_kind)')
    .eq('dispatch.dispatch_kind', 'item').eq('candidate_type', 'person').in('status', ['sent', 'quoted'])
    .lt('expires_at', now).order('expires_at', { ascending: true }).limit(BATCH);
  if (error) throw new Error(`Offers unread: ${error.message}`);
  let ended = 0;
  for (const { dispatch: _kind, ...invite } of data || []) {
    try {
      let row = await store.readDispatch(invite.dispatch_id);
      if (!row || !scope.isOffer(row)) continue;
      // Approved a moment ago by the database: the booking is finishing, not lapsing.
      if (row.accepted_fulfiller_id) continue;
      const approved = String(row.scope_packet?.deal?.invite_id || '').toLowerCase() === String(invite.id).toLowerCase();
      // A hold that was authorized just in time is booked, not thrown away.
      if (approved && isPaid(row.route_mode) && await money().finishDeal(row).catch(() => false)) continue;
      if (approved) row = await offers.clearDeal(row, 'not_paid');
      const done = await offers.endInvite(invite, 'expired');
      if (!done) continue;
      ended += 1;
      row = await offers.settle((await store.readDispatch(row.id)) || row);
      if (invite.status === 'quoted') await notices.offerEnded(row, invite, approved ? 'not_paid' : 'lapsed');
      if (approved) {
        await notices.update(row, 'owner', { key: `approval-not-paid:${invite.id}`, title: "They didn't finish paying",
          body: `The offer you approved for the ${notices.titleOf(row)} ran out. It is still up for others.`, sendPush: false });
      }
    } catch (err) {
      logger.warn('dispatchGoodsSweeper: offer skipped', { inviteId: invite.id, error: err.message });
    }
  }
  return ended;
}

/** An approval the database made that never reached `scheduled` (the call stopped between the two). */
async function sweepBookings() {
  const rows = await itemsIn(['offers_ready'], (query) => query.not('accepted_fulfiller_id', 'is', null).lt('updated_at', ago(2 * 60 * 1000)));
  return each(rows.filter(scope.isOffer), 'bookings', async (row) => {
    const invite = await store.inviteFor(row.id, row.accepted_fulfiller_id);
    if (!invite || invite.status !== 'accepted') return false;
    if (isPaid(row.route_mode)) return Boolean(await money().finishDeal(row));
    // What the row holds of the access is kept; a window is given where the stop left none.
    const access = row.access_expires_at ? null : { access_kind: row.scope_packet.terms?.access_kind || 'porch_pickup', ...offers.accessWindow(row.route_mode, invite.proposed_window) };
    await offers.book(row, invite, access);
    return true;
  });
}

/** Handoffs and returns nobody confirmed, and things not brought back. */
async function sweepHandoffs() {
  const waited = LIMITS.confirm_hours * HOUR;
  let done = 0;
  // A sale or a giveaway the owner handed off a day ago.
  done += await each((await itemsIn(['scheduled'])).filter((row) => scope.isOffer(row) && !comesBack(row.route_mode)
    && row.completion_proof?.handoff?.at && Date.parse(row.completion_proof.handoff.at) < Date.now() - waited), 'handoff', async (row) => {
    if (isPaid(row.route_mode) && !(await money().holdsAuthorized(row))) return false;
    await money().captureMain(row);
    const proof = { ...row.completion_proof, received: { by: 'system', at: new Date().toISOString() } };
    const moved = await store.transition(row.id, ['scheduled'], 'confirmed', { actor: 'system', completion_proof: proof });
    await handoff.record(moved.dispatch);
    if (!moved.replayed) {
      await notices.update(moved.dispatch, 'other', { key: 'auto-confirmed', title: 'Marked as picked up',
        body: `A day passed since the owner handed off the ${notices.titleOf(row)}, so it is marked done. Tell us if something is wrong.` });
    }
    return true;
  });
  // Something lent or rented that was reported back a day ago.
  done += await each((await itemsIn(['reported_done'], (query) => query.lt('updated_at', ago(waited)))).filter((row) => scope.isOffer(row) && comesBack(row.route_mode)), 'return', async (row) => {
    await money().captureMain(row);
    const proof = { ...(row.completion_proof || {}), return_confirmed: { by: 'system', at: new Date().toISOString() } };
    const moved = await store.transition(row.id, ['reported_done'], 'confirmed', { actor: 'system', completion_proof: proof });
    await handoff.record(moved.dispatch);
    if (!moved.replayed) {
      await notices.update(moved.dispatch, 'owner', { key: 'return-auto-confirmed', title: 'Marked as returned',
        body: `A day passed since the ${notices.titleOf(row)} was reported back, so it is marked done.`, sendPush: false });
    }
    return true;
  });
  // Something that is out and was due back more than 12 hours ago.
  done += await each((await itemsIn(['in_motion'], (query) => query.lt('scheduled_end_at', ago(12 * HOUR)))).filter((row) => scope.isOffer(row) && comesBack(row.route_mode)), 'overdue', async (row) => {
    const frozen = isPaid(row.route_mode) ? await money().freeze(row) : null;
    const proof = { ...(row.completion_proof || {}), problem: { by: 'system', kind: 'not_returned', at: new Date().toISOString(), media_file_ids: [] } };
    let moved;
    try {
      moved = await store.transition(row.id, ['in_motion'], 'needs_attention', { actor: 'system', completion_proof: proof });
    } catch (err) {
      if (frozen) await money().unfreeze(row, frozen).catch(() => {});
      throw err;
    }
    if (moved.replayed) return false;
    // eslint-disable-next-line global-require
    void require('../../alertingService').sendAlert({
      severity: 'warning', title: 'An item was not brought back', message: 'Due back more than 12 hours ago with nothing reported.',
      metadata: { dispatch_id: row.id, route_mode: row.route_mode }, dedup_key: `dispatch-attention:${row.id}`,
    }).catch(() => {});
    await Promise.all(['owner', 'other'].map((to) => notices.update(moved.dispatch, to, { key: `overdue-${to}`, title: 'This is overdue',
      body: `The ${notices.titleOf(row)} was due back and nothing was reported. We've paused this and told the Pantopus team.` })));
    return true;
  });
  return done;
}

/** Whether a card hold of a booked paid item lapses at Stripe within half a day. Unread is no. */
async function holdEnding(row) {
  if (!isPaid(row.route_mode) || !money().rail()) return false;
  try {
    const states = await Promise.all([row.payment_id, row.deposit_payment_id].filter(Boolean).map((id) => money().rail().stateOf(id, row)));
    return states.some((state) => state.hold_expires_at && Date.parse(state.hold_expires_at) < Date.now() + 12 * HOUR);
  } catch {
    return false;
  }
}

/**
 * A booked pickup nobody touched for a day after its access window closed, or whose card hold is about to lapse with
 * nothing handed over: called off, every hold released in full. A hold never lapses silently at Stripe.
 */
async function sweepNoShows() {
  const late = (await itemsIn(['scheduled', 'changed'], (query) => query.lt('access_expires_at', ago(24 * HOUR))))
    .filter((row) => scope.isOffer(row) && !row.completion_proof?.handoff);
  const seen = new Set(late.map((row) => row.id));
  const paid = (await itemsIn(['scheduled', 'changed'], (query) => query.in('route_mode', ['item_sale', 'item_rent']).not('payment_id', 'is', null)))
    .filter((row) => scope.isOffer(row) && !row.completion_proof?.handoff && !seen.has(row.id));
  const ending = [];
  for (const row of paid) if (await holdEnding(row)) ending.push(row);
  const rows = [...late, ...ending];
  return each(rows, 'no_show', async (row) => {
    if (isPaid(row.route_mode)) await money().releaseAll(row, 'nobody_confirmed');
    // eslint-disable-next-line global-require
    await require('./runner').endRuns(row);
    const moved = await store.transition(row.id, ['scheduled', 'changed'], 'cancelled', { actor: 'system' });
    await floor.endFloor(row.id);
    if (moved.replayed) return false;
    const words = `Nobody confirmed the pickup of the ${notices.titleOf(row)}, so it was called off.${isPaid(row.route_mode) ? ' The card hold was released in full.' : ''}`;
    await Promise.all(['owner', 'other'].map((to) => notices.update({ ...moved.dispatch, accepted_fulfiller_id: row.accepted_fulfiller_id }, to,
      { key: `no-show-${to}`, title: 'The pickup was called off', body: to === 'owner' ? `${words} Put it back up any time.` : words })));
    return true;
  });
}

/** A confirmed item whose money is now settled. */
async function sweepRecording() {
  const rows = (await itemsIn(['confirmed'], (query) => query.lt('updated_at', ago(2 * 60 * 1000)))).filter(scope.isOffer);
  return each(rows, 'recording', async (row) => (await handoff.record(row)).status === 'recorded');
}

/** Items nobody took in 60 days, and watches that ran their 30 days. */
async function sweepLapsed() {
  const rows = (await itemsIn(['routing', 'offers_ready'], (query) => query.lt('routing_expires_at', new Date().toISOString()).is('accepted_fulfiller_id', null))).filter(scope.isGoods);
  return each(rows, 'lapsed', async (row) => {
    if (scope.isOffer(row) && row.scope_packet?.deal) await offers.clearDeal(row, 'lapsed');
    const moved = await store.transition(row.id, ['routing', 'offers_ready'], 'unfilled', { actor: 'system' });
    if (moved.replayed) return false;
    if (scope.isWant(row)) {
      await notices.watchEnded(moved.dispatch);
      return true;
    }
    await floor.endFloor(row.id);
    await Promise.all((moved.invites_closed || []).filter((closed) => closed.was === 'quoted')
      .map((closed) => notices.offerEnded(moved.dispatch, { id: closed.invite_id, candidate_id: closed.candidate_id }, 'taken_down')));
    await notices.toOwner(moved.dispatch, { type: 'dispatch_item_update', title: 'Taken down after 60 days',
      body: `Nobody took the ${notices.titleOf(row)} in 60 days. Put it back up any time.`, idempotencyKey: `dispatch-item-lapsed:${row.id}`, sendPush: false });
    return true;
  });
}

const STEPS = [['offers', sweepOffers], ['bookings', sweepBookings], ['handoffs', sweepHandoffs], ['no_shows', sweepNoShows], ['recording', sweepRecording], ['lapsed', sweepLapsed]];

/** Every step once; one that fails is logged and the others still run. → { step: count } */
async function sweep() {
  const done = {};
  for (const [name, step] of STEPS) {
    try {
      done[name] = await step();
    } catch (err) {
      logger.warn('dispatchGoodsSweeper: step failed', { step: name, error: err.message });
    }
  }
  if (Object.values(done).some((count) => count > 0)) logger.info('dispatchGoodsSweeper: done', done);
  return done;
}

module.exports = { sweep, sweepOffers, sweepBookings, sweepHandoffs, sweepNoShows, sweepRecording, sweepLapsed, items };
