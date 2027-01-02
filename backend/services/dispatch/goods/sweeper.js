'use strict';

/**
 * What the clock does to item dispatches (Real-World Dispatch, Stage 2, Sub-Wave 2C; D2-INV-5): every ending of an
 * offer, an approval, a handoff or a watch is reached by a person or, when nobody acts, here. Nothing is left held.
 *
 *   holds       a card hold of an item that is under way and about to lapse at Stripe is taken early and kept
 *               unpaid (given back in full if the deal is then called off); an approval's note whose offer is gone
 *               has its holds let go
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
 *   given back  an item whose refund the bank has answered since ends, or opens again; one given back in part is staff's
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
const PAGES = 10;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const money = () => require('./money');

async function itemsIn(statuses, narrow = (query) => query) {
  // Every page, read before any row is changed: a step keeps only some of what it reads, and the rows it leaves stay
  // in the status, so one page of the oldest would hide every newer row behind them for good.
  const out = [];
  const seen = new Set();
  for (let page = 0; page < PAGES; page += 1) {
    const { data, error } = await narrow(supabaseAdmin.from('Dispatch').select('*').eq('dispatch_kind', 'item').in('status', statuses))
      .order('updated_at', { ascending: true }).order('id', { ascending: true }).range(page * BATCH, (page + 1) * BATCH - 1);
    if (error) throw new Error(`Item dispatches unread: ${error.message}`);
    // A row moved by someone else while the pages are read can come round again on a later page: once is enough.
    for (const row of data || []) if (!seen.has(row.id)) { seen.add(row.id); out.push(row); }
    if (!data || data.length < BATCH) return out;
  }
  logger.warn('dispatchGoodsSweeper: more items than one run reads', { statuses, read: out.length });
  return out;
}

/**
 * Which of these booked items has a card hold that lapses at Stripe within half a day: one read of their payments
 * (a hundred ids at a time), not a read per item on every run. → a Set of dispatch ids
 */
async function holdsEndingSoon(rows) {
  const owner = new Map();
  for (const row of rows) for (const id of [row.payment_id, row.deposit_payment_id].filter(Boolean)) owner.set(String(id).toLowerCase(), row.id);
  const ids = [...owner.keys()];
  const out = new Set();
  const before = new Date(Date.now() + 12 * HOUR).toISOString();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('Payment').select('id').in('id', ids.slice(i, i + 100))
      .eq('payment_status', 'authorized').lt('authorization_expires_at', before);
    if (error) throw new Error(`Item holds unread: ${error.message}`);
    for (const payment of data || []) out.add(owner.get(String(payment.id).toLowerCase()));
  }
  return out;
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
      // The offer ends first (a hold authorized at this moment then finds nothing to book), then its approval's note
      // and holds go.
      const done = await offers.endInvite(invite, 'expired');
      if (!done) continue;
      if (approved) row = await offers.clearDeal((await store.readDispatch(row.id)) || row, 'not_paid');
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

/**
 * An approval's note whose offer no longer stands (it was taken back, passed on or ran out, and the step that lets
 * the holds go did not finish): the holds are let go and the note cleared.
 */
async function sweepDeals() {
  // A hold on an item still on offer with no approval behind it (a pay that raced a withdraw, a pass or a take-down,
  // and wrote its hold after the approval was gone): let go, and the row forgets it. Nothing else reaches it: the
  // rail's orphan sweep passes over a hold its dispatch still names.
  const stray = (await itemsIn(['routing', 'offers_ready'], (query) => query.is('accepted_fulfiller_id', null).is('scope_packet->deal', null)
    .or('payment_id.not.is.null,deposit_payment_id.not.is.null').lt('updated_at', ago(2 * 60 * 1000)))).filter(scope.isOffer);
  await each(stray, 'stray_holds', async (row) => {
    const now = await store.readDispatch(row.id);
    if (!now || now.accepted_fulfiller_id || now.scope_packet?.deal || !['routing', 'offers_ready'].includes(now.status)) return false;
    await money().releaseDeal(now);
    return true;
  });
  const rows = (await itemsIn(['routing', 'offers_ready'], (query) => query.is('accepted_fulfiller_id', null).not('scope_packet->deal', 'is', null).lt('updated_at', ago(2 * 60 * 1000))))
    .filter(scope.isOffer);
  return each(rows, 'deals', async (row) => {
    const invite = await store.readInvite(row.scope_packet.deal.invite_id);
    if (invite && invite.status === 'quoted') return false;
    // Booked by the database a moment ago: the booking step finishes it (sweepBookings).
    if (invite && invite.status === 'accepted') return false;
    await offers.clearDeal(row, 'offer_gone');
    await offers.settle((await store.readDispatch(row.id)) || row);
    return true;
  });
}

/**
 * Card holds of items that are under way (handed off, out, reported back, paused over a problem) and about to lapse
 * at Stripe: taken early and kept unpaid, so the cover never vanishes while the item is still out (money.takeEarly).
 * A booked pickup nobody has touched is the no-show sweep's instead: it is called off and released.
 */
async function sweepHolds() {
  const rows = (await itemsIn(['scheduled', 'in_motion', 'reported_done', 'needs_attention'], (query) => query.in('route_mode', ['item_sale', 'item_rent']).not('payment_id', 'is', null)))
    .filter((row) => scope.isOffer(row) && (row.status !== 'scheduled' || (row.completion_proof?.handoff && !comesBack(row.route_mode))));
  // Only the ones with a hold about to lapse are looked at one by one.
  const soon = await holdsEndingSoon(rows);
  let taken = 0;
  for (const row of rows.filter((item) => soon.has(item.id))) {
    try {
      taken += await money().takeEarly(row);
    } catch (err) {
      logger.warn('dispatchGoodsSweeper: row skipped', { step: 'holds', dispatchId: row.id, error: err.message });
    }
  }
  return taken;
}

/** An approval the database made that never reached `scheduled` (the call stopped between the two). */
async function sweepBookings() {
  const rows = await itemsIn(['offers_ready'], (query) => query.not('accepted_fulfiller_id', 'is', null).lt('updated_at', ago(2 * 60 * 1000)));
  return each(rows.filter(scope.isOffer), 'bookings', async (row) => {
    const invite = await store.inviteFor(row.id, row.accepted_fulfiller_id);
    if (!invite || invite.status !== 'accepted') return false;
    if (isPaid(row.route_mode)) {
      if (await money().finishDeal(row)) return true;
      // Approved in the database, and a hold is no longer there to book it on (it lapsed, or was let go): after ten
      // minutes the approval is undone, whatever is left of the holds is let go, and the item is on offer again.
      if (Date.parse(row.updated_at) > Date.now() - 10 * 60 * 1000 || await money().holdsAuthorized(row)) return false;
      await money().releaseAll(row, 'not_bookable');
      const undone = await store.transition(row.id, ['offers_ready'], 'offers_ready', { actor: 'system', unapprove: 'expired' });
      const { deal: _deal, ...packet } = undone.dispatch.scope_packet || {};
      await offers.rewrite(undone.dispatch, () => packet, { payment_id: null, deposit_payment_id: null, access_kind: null, access_grant_encrypted: null, access_valid_from: null, access_expires_at: null });
      await notices.offerEnded(undone.dispatch, invite, 'not_paid');
      return true;
    }
    // What the row holds of the access is kept; a window is given where the stop left none.
    const access = row.access_expires_at ? null : { access_kind: row.scope_packet.terms?.access_kind || 'porch_pickup', ...offers.accessWindow(row.route_mode, invite.proposed_window) };
    await offers.book(row, invite, access);
    return true;
  });
}

/**
 * A paid item whose card hold is no longer there at a step that would take it: nothing can be taken and nothing is
 * confirmed. It is paused for the Pantopus team, once, rather than tried again on every run. → false
 */
async function pauseHoldGone(row, from, title) {
  const paused = await store.transition(row.id, [from], 'needs_attention', {
    actor: 'system', completion_proof: { ...(row.completion_proof || {}), problem: { by: 'system', kind: 'other', from, at: new Date().toISOString(), media_file_ids: [] } },
  });
  if (!paused.replayed) {
    // eslint-disable-next-line global-require
    void require('../../alertingService').sendAlert({
      severity: 'critical', title, message: 'Nothing can be captured for it. Decide it with the two people.',
      metadata: { dispatch_id: row.id, route_mode: row.route_mode }, dedup_key: `dispatch-attention:${row.id}`,
    }).catch(() => {});
  }
  return false;
}

/**
 * When a handed-off sale's day to confirm started: at the handoff, or again when a problem about it was settled
 * ("Sorted"), so the person always has a whole day after the last thing that happened.
 */
const handoffSince = (row) => Math.max(Date.parse(row.completion_proof?.handoff?.at) || 0, Date.parse(row.completion_proof?.resolved?.at) || 0);
/** Who the handoff was, in the words of a notice to the person getting the item. */
const handedBy = (row) => (row.completion_proof?.handoff?.by === 'runner' ? 'the person collecting it for you says they have it' : 'the owner handed it off');

/** Handoffs and returns nobody confirmed, and things not brought back. */
async function sweepHandoffs() {
  const waited = LIMITS.confirm_hours * HOUR;
  let done = 0;
  // Asked of the database: only a sale or a giveaway with a handoff noted, never every booked item.
  const handedOff = (await itemsIn(['scheduled'], (query) => query.in('route_mode', ['item_sale', 'item_free']).not('completion_proof->handoff', 'is', null)))
    .filter((row) => scope.isOffer(row) && !comesBack(row.route_mode) && row.completion_proof?.handoff?.at);
  // Half way through that day the other person is asked once more (the notice's own key sends it once a handoff).
  for (const row of handedOff.filter((item) => handoffSince(item) < Date.now() - waited / 2 && handoffSince(item) >= Date.now() - waited)) {
    await notices.update(row, 'other', { key: `handed-off-reminder:${handoffSince(row)}`, title: 'Do you have it?',
      body: `For the ${notices.titleOf(row)}, ${handedBy(row)}. Confirm you have it, or tell us about a problem; it is marked done by itself in about 12 hours.` });
  }
  // A sale or a giveaway handed off a day ago (or a day after a problem about it was settled).
  done += await each(handedOff.filter((row) => handoffSince(row) < Date.now() - waited), 'handoff', async (row) => {
    if (isPaid(row.route_mode) && !(await money().holdsAuthorized(row))) return pauseHoldGone(row, 'scheduled', 'An item was handed off and its card hold is gone');
    await money().captureMain(row);
    const proof = { ...row.completion_proof, received: { by: 'system', at: new Date().toISOString() } };
    const moved = await store.transition(row.id, ['scheduled'], 'confirmed', { actor: 'system', completion_proof: proof });
    const recorded = await handoff.record(moved.dispatch);
    // A run that brought it is closed with it (the engine's own confirm by the clock).
    // eslint-disable-next-line global-require
    await require('./runner').confirmRunsBySystem(recorded);
    if (!moved.replayed) {
      await notices.update(moved.dispatch, 'other', { key: 'auto-confirmed', title: 'Marked as picked up',
        body: `A day passed since ${handedBy(row)} for the ${notices.titleOf(row)}, so it is marked done. Tell us if something is wrong.` });
    }
    return true;
  });
  // Something lent or rented that was reported back a day ago.
  done += await each((await itemsIn(['reported_done'], (query) => query.lt('updated_at', ago(waited)))).filter((row) => scope.isOffer(row) && comesBack(row.route_mode)), 'return', async (row) => {
    if (isPaid(row.route_mode) && !(await money().holdsAuthorized(row))) return pauseHoldGone(row, 'reported_done', 'A rental was brought back and its card hold is gone');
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
  // (One the two already settled between them, "sorted", is theirs: it is not flagged a second time.)
  done += await each((await itemsIn(['in_motion'], (query) => query.lt('scheduled_end_at', ago(12 * HOUR))))
    .filter((row) => scope.isOffer(row) && comesBack(row.route_mode) && row.completion_proof?.resolved?.outcome !== 'sorted'), 'overdue', async (row) => {
    if (isPaid(row.route_mode)) await money().freeze(row);
    const proof = { ...(row.completion_proof || {}), problem: { by: 'system', kind: 'not_returned', from: 'in_motion', at: new Date().toISOString(), media_file_ids: [] } };
    let moved;
    try {
      moved = await store.transition(row.id, ['in_motion'], 'needs_attention', { actor: 'system', completion_proof: proof });
    } catch (err) {
      if (isPaid(row.route_mode)) await handoff.unfreezeUnlessPaused(row);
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

/**
 * Bookings of a paid item that a stopped call left in between:
 *   - a sale whose card was charged at "Picked up" and whose confirmation never finished: confirmed and recorded
 *     (the buyer has it and has paid; nobody need tap again);
 *   - a rental's agreed deposit whose confirmation stopped after it was put back where it stood: finished;
 *   - a booked pickup none of whose holds stands any more (the release went through and the move after it did not):
 *     it goes back on offer, as the call that stopped meant it to, and both are told.
 */
async function sweepBrokenBookings() {
  let done = 0;
  const old = (query) => query.in('route_mode', ['item_sale', 'item_rent']).lt('updated_at', ago(2 * 60 * 1000));
  const booked = (await itemsIn(['scheduled', 'changed'], old)).filter((row) => scope.isOffer(row) && row.payment_id);
  done += await each(booked.filter((row) => row.status === 'scheduled' && row.route_mode === 'item_sale' && !row.completion_proof?.handoff), 'stuck_pickup', async (row) => {
    if (!(await money().mainTaken(row))) return false;
    await handoff.finishPickup(row);
    return true;
  });
  done += await each((await itemsIn(['scheduled', 'in_motion', 'reported_done'], old)).filter((row) => scope.isOffer(row) && row.completion_proof?.deposit?.decided_by === 'agreed'), 'agreed_deposit', async (row) => {
    await money().captureMain(row);
    await handoff.record((await store.transition(row.id, [row.status], 'confirmed', { actor: 'system' })).dispatch);
    return true;
  });
  done += await each(booked.filter((row) => !row.completion_proof?.handoff), 'no_hold', async (row) => {
    const now = await store.readDispatch(row.id);
    if (!now || !['scheduled', 'changed'].includes(now.status) || await money().anyStanding(now)) return false;
    const other = now.accepted_fulfiller_id;
    // eslint-disable-next-line global-require
    await require('./runner').endRuns(now);
    const reopened = await handoff.reopen(now, { actor: 'system' });
    await Promise.all([
      notices.toOwner(reopened, { type: 'dispatch_item_update', title: 'The pickup was called off', body: `The pickup of your ${notices.titleOf(now)} did not go ahead. It is back up for others.`, idempotencyKey: `dispatch-item-no-hold:${now.id}:${now.terms_digest || ''}` }),
      notices.send(other, reopened, { type: 'dispatch_item_update', title: 'The pickup was called off', body: `The pickup of the ${notices.titleOf(now)} did not go ahead. Nothing is held on your card.`, idempotencyKey: `dispatch-item-no-hold-other:${now.id}:${now.terms_digest || ''}` }),
    ]);
    return true;
  });
  return done;
}

/**
 * A booked pickup nobody touched for a day after its access window closed, or whose card hold is about to lapse with
 * nothing handed over: called off, every hold released in full. A hold never lapses silently at Stripe.
 */
async function sweepNoShows() {
  // (An owner's handoff note means something only on a sale or a giveaway: a rental with one is still a pickup.)
  const untouched = (row) => !row.completion_proof?.handoff || comesBack(row.route_mode);
  const late = (await itemsIn(['scheduled', 'changed'], (query) => query.lt('access_expires_at', ago(24 * HOUR))))
    .filter((row) => scope.isOffer(row) && untouched(row));
  const seen = new Set(late.map((row) => row.id));
  const paid = (await itemsIn(['scheduled', 'changed'], (query) => query.in('route_mode', ['item_sale', 'item_rent']).not('payment_id', 'is', null)))
    .filter((row) => scope.isOffer(row) && untouched(row) && !seen.has(row.id));
  // Unread is "none ending": the next run asks again.
  const soon = money().rail() ? await holdsEndingSoon(paid).catch(() => new Set()) : new Set();
  const ending = paid.filter((row) => soon.has(row.id));
  const rows = [...late, ...ending];
  return each(rows, 'no_show', async (row) => {
    // A sale whose card was already charged was picked up (its confirmation stopped half way): finished, not called off.
    if (row.route_mode === 'item_sale' && row.status === 'scheduled' && await money().mainTaken(row)) {
      await handoff.finishPickup(row);
      return false;
    }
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

/** What is still booked between two people one of whom blocked the other: ended as with the block itself, where that didn't get through (handoff.endBetween). */
async function sweepBlocked() {
  const booked = (await itemsIn(['scheduled', 'changed'])).filter((row) => scope.isOffer(row) && row.accepted_fulfiller_id && !row.completion_proof?.call_off && !row.completion_proof?.handoff);
  // eslint-disable-next-line global-require
  const { blocked } = require('./people');
  return each(booked, 'blocked', async (row) => {
    if (!(await blocked(row.origin_user_id, row.accepted_fulfiller_id))) return false;
    await handoff.endForBlock(row);
    return true;
  });
}

/** A confirmed item whose money is now settled. */
async function sweepRecording() {
  const rows = (await itemsIn(['confirmed'], (query) => query.lt('updated_at', ago(2 * 60 * 1000)))).filter(scope.isOffer);
  const done = await each(rows, 'recording', async (row) => (await handoff.record(row)).status === 'recorded');
  // A problem reported after the capture and then settled ("sorted"): the payout it held goes on, also where the
  // release did not finish with the tap (the status moved first).
  // The same after a bank's dispute ended without taking the money. What a first confirm left unsettled (a deposit
  // still held) is settled before the payout goes on (handoff.settleRecorded).
  const ENDED = ['sorted', 'dispute_won', 'dispute_lost'];
  const settled = (await itemsIn(['recorded'], (query) => query.in('route_mode', ['item_sale', 'item_rent']).in('completion_proof->resolved->>outcome', ENDED)
    .gt('updated_at', ago(3 * 24 * HOUR))))
    .filter((row) => scope.isOffer(row) && ENDED.includes(row.completion_proof?.resolved?.outcome));
  await each(settled, 'unfreeze', async (row) => { await handoff.settleRecorded(row); return false; });
  return done;
}

/**
 * Items whose owner (or support) gave everything back, where Stripe's answer came and the step after it did not finish: a paused one
 * that waits for its refund, and a confirmed one whose refund went through. Also one that an older server gave back in part, with
 * the rest paid out: staff hear of it (money.afterGiveBack).
 */
async function sweepGivenBack() {
  const rows = await itemsIn(['needs_attention'], (query) => query.not('completion_proof->giving_back', 'is', null).lt('updated_at', ago(2 * 60 * 1000)));
  // eslint-disable-next-line global-require
  const { readAllRows } = require('../../businessMoney/shared');
  // eslint-disable-next-line global-require
  const given = await readAllRows((from, to) => supabaseAdmin.from('PaymentRefundRequest').select('id, payment:payment_id(sold_id)', { count: 'exact' })
    .eq('description', require('../payments').BY_PAYEE).eq('status', 'succeeded').gt('updated_at', ago(90 * 24 * HOUR)).lt('updated_at', ago(2 * 60 * 1000)).order('id').range(from, to));
  const ids = [...new Set(given.map((request) => request.payment?.sold_id).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 100) rows.push(...await itemsIn(['confirmed', 'recorded'], (query) => query.in('id', ids.slice(i, i + 100))));
  return each(rows.filter(scope.isOffer), 'given_back', async (row) => (await money().afterGiveBack(row, { late: true })).status !== row.status);
}

/**
 * Items nobody took in 60 days, and watches that ran their 30 days. An item that something else ended as unfilled
 * first (the engine's own sweep reads every routing row past its time) still has its floor ended here and its owner
 * told in an item's words: a floor is never left standing for an item that is down.
 */
async function sweepLapsed() {
  const closed = (await itemsIn(['unfilled'], (query) => query.eq('route_mode', 'item_sale').gt('updated_at', ago(48 * HOUR)))).filter(scope.isOffer);
  await each(closed, 'lapsed_floor', async (row) => {
    const rule = await floor.readFloor(row.id);
    if (!rule?.enabled) return false;
    await floor.endFloor(row.id);
    await notices.toOwner(row, { type: 'dispatch_item_update', title: 'Taken down after 60 days',
      body: `Nobody took the ${notices.titleOf(row)} in 60 days. Put it back up any time.`, idempotencyKey: `dispatch-item-lapsed:${row.id}`, sendPush: false });
    return true;
  });
  // An item whose approved buyer is still inside their time to pay is left to that (sweepOffers ends it if they don't).
  const paying = (row) => scope.isOffer(row) && row.scope_packet?.deal?.pay_by && Date.parse(row.scope_packet.deal.pay_by) > Date.now();
  const rows = (await itemsIn(['routing', 'offers_ready'], (query) => query.lt('routing_expires_at', new Date().toISOString()).is('accepted_fulfiller_id', null)))
    .filter((row) => scope.isGoods(row) && !paying(row));
  return each(rows, 'lapsed', async (row) => {
    if (scope.isOffer(row) && row.scope_packet?.deal) await offers.clearDeal(row, 'lapsed');
    // Who wanted to know something about it is forgotten with it, as when it is taken down.
    const now = scope.isOffer(row) && row.scope_packet.asks ? (await store.readDispatch(row.id)) || row : row;
    const { asks, ...packet } = now.scope_packet;
    const moved = await store.transition(row.id, ['routing', 'offers_ready'], 'unfilled', { actor: 'system', ...(asks ? { scope_packet: packet } : {}) });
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

/**
 * Items put up, changed or back on offer in the last few minutes: the people watching for one like it are told (once
 * each: the notice's own key), also where the pass that follows the owner's own tap stopped or never ran.
 */
async function sweepWatchers() {
  const now = Date.now();
  const rows = (await itemsIn(['routing', 'offers_ready'], (query) => query.is('accepted_fulfiller_id', null)
    .is('scope_packet->>deal', null).gt('updated_at', ago(11 * 60 * 1000))))
    .filter((row) => scope.isOffer(row) && !row.scope_packet?.deal && (!row.routing_expires_at || Date.parse(row.routing_expires_at) > now));
  // eslint-disable-next-line global-require
  await each(rows, 'watchers', async (row) => { await require('./wants').tellWatchers(row); return false; });
  return 0;
}

const STEPS = [['offers', sweepOffers], ['deals', sweepDeals], ['bookings', sweepBookings], ['broken', sweepBrokenBookings], ['holds', sweepHolds], ['handoffs', sweepHandoffs], ['no_shows', sweepNoShows],
  ['blocked', sweepBlocked], ['recording', sweepRecording], ['given_back', sweepGivenBack], ['lapsed', sweepLapsed], ['watchers', sweepWatchers]];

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

module.exports = { sweep, sweepWatchers, sweepOffers, sweepDeals, sweepHolds, sweepBrokenBookings, sweepBookings, sweepHandoffs, sweepNoShows, sweepBlocked, sweepRecording, sweepGivenBack, sweepLapsed, items };
