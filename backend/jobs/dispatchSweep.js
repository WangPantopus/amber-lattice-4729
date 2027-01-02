'use strict';

/**
 * Real-World Dispatch, Stage 2: what the clock does (every five minutes; a few indexed reads while nothing waits).
 *
 *   1. Invite pushes held through a person's quiet hours that are due now (only while the switch is on for someone).
 *   2. Requests nobody answered in time: unfilled, any card hold let go, the requester told (quoteLink.reconcile).
 *   3. A card hold that was authorized and whose dispatch never heard (the app closed, a webhook stopped halfway): the
 *      paid request is sent, the approved Crew Day home booked.
 *   4. On the dispatch rail, for work that is booked, under way, reported done or paused for a problem:
 *      a card hold about to lapse at Stripe is taken and kept back until the dispatch is confirmed (given back in
 *      full if it is called off), the first to end first; money a confirm took before it stopped is marked confirmed.
 *   5. Work reported done and neither confirmed nor questioned: its requester is reminded, and once the last reminder's
 *      time has passed the money is taken and the dispatch confirmed (services/dispatch/afterDone.js: a day for a Crew
 *      Day, three for paid help); a free favor is closed after three days (no money). Never for a dispatch that needs
 *      attention, and never for a 2A quote (its money is Wave C's). One whose hold is gone waits until the amount is held
 *      again, and both are told; one whose last reminder can't be sent goes to support.
 *      What support decided and only half got done (a business's deposit and bill) is finished.
 *      What is booked between two people one of whom blocked the other ends too, where the block itself didn't get through.
 *   6. A confirmed dispatch whose hold was never taken (a stop between the two): taken. One whose refund Stripe has answered
 *      since: ended, or held when the refund was refused (payments.finishRefunds).
 *   7. A Crew Day whose day was moved and that a home has not approved again in time (a day before the new start,
 *      and never less than twelve hours after the move): called off for that home, its hold let go.
 *      A card hold on a paid request that could not be sent for a day, or on a Crew Day home with nobody chosen: let go.
 *   8. Anything left on a dispatch that is cancelled or unfilled: a hold let go, money taken given back in full.
 *   9. A card hold of the dispatch rail that no dispatch names any more (an undo detached it and its release failed
 *      or never ran): found from the payment's side and let go once it has stood a day.
 *  10. An access note whose time is over: emptied, also while the request still stands.
 *
 * Every step is the same function a person's own tap or read runs, and safe to run again. The money steps run
 * whatever the switch says: turning the feature off must never strand a card hold or a payment.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

const HOUR = 60 * 60 * 1000;
// A free favor nobody confirmed is closed after this; work that is paid from a card hold: services/dispatch/afterDone.js.
const FAVOR_MS = 72 * HOUR;
// A card hold on a paid request that could not be sent (or on a Crew Day home nobody is chosen for) is let go after this.
const STRAY_HOLD_MS = 24 * HOUR;
const RAIL_MODES = ['individual_paid', 'crew_day'];
// A card hold lives seven days: nothing on the rail older than this still has one to look after.
const RAIL_WINDOW_MS = 10 * 24 * HOUR;

/** Every row a step looks at (page by page: store.everyRow), the last changed first; `oldestFirst`: the longest waiting first. */
async function rows(build, { oldestFirst = false } = {}) {
  const list = await require('../services/dispatch/store').everyRow(() => build(supabaseAdmin.from('Dispatch').select('*')));
  return list.sort((a, b) => (Date.parse(a.updated_at) - Date.parse(b.updated_at)) * (oldestFirst ? 1 : -1));
}

async function each(list, step, name) {
  let done = 0;
  for (const row of list) {
    try {
      if (await step(row)) done += 1;
    } catch (err) {
      logger.warn('dispatchSweep.step_failed', { step: name, dispatchId: row.id, error: err.message, code: err.code });
    }
  }
  return done;
}

async function runDispatchSweep({ now = Date.now() } = {}) {
  const { getFlag } = require('../services/featureFlagService');
  const flag = await getFlag('real_world_dispatch').catch(() => null);
  const on = Boolean(flag && (flag.enabled_globally || flag.enabled_for_internal_team || (flag.beta_user_ids || []).length));

  const quoteLink = require('../services/dispatch/quoteLink');
  const lifecycle = require('../services/dispatch/lifecycle');
  const payments = require('../services/dispatch/payments');
  const store = require('../services/dispatch/store');
  const nowIso = new Date(now).toISOString();
  const recent = new Date(now - RAIL_WINDOW_MS).toISOString();
  const onRail = (query) => query.in('route_mode', RAIL_MODES).is('linked_quote_id', null).not('payment_id', 'is', null).gte('updated_at', recent);
  const result = {};

  // How to get in is for its time alone. The database empties a note when its request moves on; one that doesn't move loses it here.
  // Not while another day waits for the home's yes: with that, the note's time moves too.
  result.notes_gone = await supabaseAdmin.from('Dispatch').update({ access_grant_encrypted: null }).not('access_grant_encrypted', 'is', null)
    .lte('access_expires_at', nowIso).neq('status', 'changed').select('id').then(({ data, error }) => {
      if (error) logger.error('dispatchSweep.notes_not_gone', { error: error.message });
      return data?.length || 0;
    });

  result.pushes = on ? await require('../services/dispatch/people').releaseHeld().then((sent) => sent.sent, () => 0) : 0;

  // Requests for work only: an item put up or a Demand Watch that ran its time is ended by the goods sweeper, with
  // its own steps and its own words to the owner or the watcher (never "No quotes came in").
  result.unfilled = await each(
    await rows((query) => query.eq('dispatch_kind', 'service').eq('status', 'routing').lte('routing_expires_at', nowIso)),
    async (row) => (await quoteLink.reconcile(row)).status === 'unfilled', 'unfilled');

  // A Crew Day home that was priced (or approved and never paid for) and whose day has come with nothing booked: its
  // price is on the invite, with no Wave C quote whose close would end it, so the clock does (quoteLink.reconcile).
  result.crew_closed = await each(
    await rows((query) => query.eq('status', 'offers_ready').eq('route_mode', 'crew_day').lte('routing_expires_at', nowIso), { oldestFirst: true }),
    async (row) => (await quoteLink.reconcile(row)).status !== 'offers_ready', 'crew_day_unbooked');

  // A hold that stands and a dispatch that never heard: the same call the webhook and the payer's own confirm make.
  result.let_go = 0;
  result.moved_on = await each(
    await rows((query) => onRail(query).in('status', ['drafting', 'offers_ready', 'changed'])),
    async (row) => {
      const payment = await payments.readPayment(row.payment_id);
      if (await payments.holdCovers(row)) {
        await payments.onPaymentEvent(payment, 'authorized');
        const after = await store.readDispatch(row.id);
        if (after && after.status !== row.status) return true;
      }
      // Still not sent or booked a day after its card was held (nobody could be asked after all, or the approval
      // it was made for was undone): the hold is let go rather than left on the card for a week.
      // When the hold was made: seven days before it lapses (the row keeps no time of its own for it).
      const since = payment?.authorization_expires_at ? Date.parse(payment.authorization_expires_at) - 7 * 24 * HOUR : Date.parse(payment?.updated_at || 0);
      const stray = payment?.payment_status === 'authorized' && now - since >= STRAY_HOLD_MS
        && (row.status === 'drafting' || (row.status === 'offers_ready' && !row.accepted_fulfiller_id));
      if (stray) {
        const after = await payments.dropHolds(row, ['drafting', 'offers_ready']);
        if (!after.payment_id) {
          result.let_go += 1;
          await require('../services/dispatch/notices').toRequester(row, {
            type: 'dispatch_status', title: 'Your card hold was released',
            body: "This request wasn't sent, so the hold on your card was let go. You can send it again any time.",
            metadata: { dispatch_id: row.id, status: row.status }, idempotencyKey: `dispatch-stray-hold:${row.id}:${row.payment_id}`,
          });
        }
      }
      return false;
    }, 'hold_authorized');

  // First what became of charges whose end this server didn't hear.
  result.learned = await payments.learnStalled(now);
  result.kept = await each(await payments.endingSoon(now), async (row) => {
    if (!(await payments.keepBeforeLapse(row, now))) return false;
    await require('../services/dispatch/notices').toRequester(row, {
      type: 'dispatch_payment', title: 'Your card was charged, and we keep the money back',
      body: `The ${require('../services/businessMoney/shared').money(row.price_cents)} hold for ${require('../services/dispatch/notices').what(row)} was about to end. ${row.status === 'needs_attention' ? 'Nobody is paid before support has decided about the problem.'
        : 'Nobody is paid before the work is confirmed, and it goes back to you if this is called off.'}`, idempotencyKey: `dispatch-kept:${row.id}`,
    });
    return true;
  }, 'keep_before_lapse');
  result.landed = await each(
    await rows((query) => onRail(query).in('status', ['scheduled', 'in_motion', 'reported_done'])),
    (row) => lifecycle.landConfirm(row), 'rail_watch');

  // What support decided about a business's job and only half of the money followed: the rest follows now.
  const problems = require('../services/dispatch/problems');
  result.decided = await each(
    await rows((query) => query.eq('status', 'needs_attention').eq('completion_proof->decision->>begun', 'true'), { oldestFirst: true }),
    async (row) => { await problems.finishBegun(row); return true; }, 'begun_decision');

  // Booked work on the rail that nobody started: a day after its time ended it is called off and its card hold let
  // go in full. It is never charged for (payments.keepBeforeLapse leaves such a hold alone). After the step above, so
  // money a confirm took is marked confirmed first; a capture still going through or a dispute is left alone.
  // Read without the 10-day updated_at window: a multi-week window booked earlier still needs its no-show ending.
  result.no_shows = await each(
    await rows((query) => query.in('route_mode', RAIL_MODES).is('linked_quote_id', null).not('payment_id', 'is', null)
      .eq('status', 'scheduled').lte('scheduled_end_at', new Date(now - 24 * HOUR).toISOString()), { oldestFirst: true }),
    async (row) => {
      const taken = (await payments.paymentsOf(row)).some((payment) => ['capture_pending', 'disputed'].includes(payment.payment_status)
        || (payments.CAPTURED_STATES.includes(payment.payment_status) && !payment.metadata?.captured_to_hold));
      if (taken) return false;
      const moved = await store.transition(row.id, ['scheduled'], 'cancelled', { actor: 'system' });
      await lifecycle.releaseHolds(moved.dispatch);
      if (moved.replayed) return false;
      const notices = require('../services/dispatch/notices');
      const text = { type: 'dispatch_cancelled', title: 'Request called off' };
      await notices.toRequester(moved.dispatch, { ...text,
        body: `${notices.what(row)} was never started, so it was called off. Any hold on your card was released.`, idempotencyKey: `dispatch-no-show:${row.id}` });
      if (row.accepted_fulfiller_type === 'person') {
        await notices.toPerson(row.accepted_fulfiller_id, row, { ...text, body: `${notices.what(row)} was never marked as started, so it was called off.`, idempotencyKey: `dispatch-no-show-helper:${row.id}` });
      } else if (row.accepted_fulfiller_id) {
        await notices.toTeam(row.accepted_fulfiller_id, { ...text, body: `${notices.what(row)}${notices.where(row)} was never marked as started, so it was called off.`,
          link: notices.businessLink(row.accepted_fulfiller_id, row.id), metadata: { dispatch_id: row.id, business_id: row.accepted_fulfiller_id },
          idempotencyKeyPrefix: `dispatch-no-show:${row.id}` });
      }
      return true;
    }, 'no_show');

  // Work reported done that nobody answered: the reminder that is due, each once (afterDone.js). Then, once the last one
  // went out and its time has passed, it counts as confirmed.
  const afterDone = require('../services/dispatch/afterDone');
  const untold = (query) => query.eq('status', 'reported_done').in('route_mode', Object.keys(afterDone.WAIT_MS)).is('linked_quote_id', null)
    .not('payment_id', 'is', null).is('completion_proof->>last_told_at', null).is('completion_proof->>hold_gone', null);
  // Its card hold is gone (the bank took it back, or it lapsed while the sweep was down): nobody is told that they pay.
  // Both hear that the amount has to be held again, and nothing counts before it is.
  const isGone = async (row) => {
    if (!(await payments.goneAtStripe(row.payment_id))) return false;
    await afterDone.holdGone(row, await payments.readPayment(row.payment_id));
    return true;
  };
  // Held again since, and the news of it never got here (the app was closed, a message of Stripe's was lost): its days begin now.
  result.held_again = await each(
    await rows((query) => query.eq('status', 'reported_done').in('route_mode', Object.keys(afterDone.WAIT_MS)).is('linked_quote_id', null)
      .not('payment_id', 'is', null).not('completion_proof->>hold_gone', 'is', null), { oldestFirst: true }),
    async (row) => {
      if (row.payment_id === row.completion_proof.hold_gone) return false;
      const payment = await payments.sync(row.payment_id).catch(() => payments.readPayment(row.payment_id));
      return ['authorized', ...payments.CAPTURED_STATES].includes(payment?.payment_status) && afterDone.heldAgain(row, payment);
    }, 'held_again');
  result.reminded = await each(await rows(untold, { oldestFirst: true }),
    async (row) => (afterDone.stageOf(row, now) && !(await isGone(row)) ? afterDone.remind(row, now) : false), 'remind');
  // Still not told, two days after its time: the reminder can't be sent. Never charged, and never forgotten either.
  result.untold = await each(await rows(untold, { oldestFirst: true }), async (row) => {
    if (!afterDone.isUntold(row, now)) return false;
    await lifecycle.pauseForSupport(row, 'no_reminder', 'The work is marked done, and the last reminder could not be sent to whoever asked for it.');
    return true;
  }, 'untold');
  result.confirmed = await each(
    await rows((query) => query.eq('status', 'reported_done').in('route_mode', Object.keys(afterDone.WAIT_MS)).is('linked_quote_id', null)
      .lte('completion_proof->>confirm_at', nowIso).not('completion_proof->>last_told_at', 'is', null).is('completion_proof->>hold_gone', null), { oldestFirst: true }),
    async (row) => {
      if (!afterDone.isDue(row, now)) return false;
      // Nothing is confirmed without the money, and the team hears once.
      if (await isGone(row)) {
        void require('../services/alertingService').sendAlert({
          severity: 'warning', title: 'Work is reported done and its card hold is gone',
          message: 'A dispatch on the dispatch rail was reported done and its card hold is no longer there. The requester is asked to pay again.',
          metadata: { dispatch_id: row.id }, dedup_key: `dispatch-hold-gone:${row.id}`,
        }).catch(() => {});
        return false;
      }
      // A charge Stripe didn't answer is tried again after a while, not at every run.
      if (!payments.mayTryAgain(await payments.readPayment(row.payment_id), now)) return false;
      await lifecycle.completeBySystem(row);
      return true;
    }, 'auto_confirm');
  result.confirmed += await each(
    await rows((query) => query.eq('status', 'reported_done').eq('route_mode', 'favor').is('linked_quote_id', null)
      .lte('updated_at', new Date(now - FAVOR_MS).toISOString()), { oldestFirst: true }),
    async (row) => { await lifecycle.completeBySystem(row); return true; }, 'auto_confirm_favor');

  // Booked between two people one of whom has blocked the other since: ended as with the block itself (lifecycle.endBetween).
  const { blocked } = require('../services/dispatch/goods/people');
  result.blocked = await each(
    await rows((query) => query.eq('dispatch_kind', 'service').eq('accepted_fulfiller_type', 'person').in('status', ['scheduled', 'changed', 'in_motion'])),
    async (row) => { if (!(await blocked(row.origin_user_id, row.accepted_fulfiller_id))) return false; await lifecycle.endForBlock(row); return true; }, 'blocked');

  result.taken = await each(
    await rows((query) => onRail(query).in('status', ['confirmed', 'recorded'])),
    (row) => lifecycle.captureConfirmed(row), 'capture_confirmed');

  // A refund that Stripe answered while the step after it did not finish: the request ends, or what was refused is held.
  result.refunds = await payments.finishRefunds(now).catch((err) => {
    logger.warn('dispatchSweep.step_failed', { step: 'refunds', error: err.message });
    return 0;
  });

  result.called_off = await each(
    await rows((query) => query.eq('status', 'changed').eq('route_mode', 'crew_day')),
    async (row) => {
      // Each home has until the time kept at the move (crewDays.lapseAt): never called off the moment the day moves.
      if (Date.parse(require('../services/dispatch/crewDays').lapseAt(row)) > now) return false;
      const moved = await store.transition(row.id, ['changed'], 'cancelled', { actor: 'system' });
      await lifecycle.releaseHolds(moved.dispatch);
      if (!moved.replayed) {
        await require('../services/dispatch/notices').toRequester(moved.dispatch, {
          type: 'dispatch_cancelled', title: 'Crew day called off for your home',
          body: "The new day wasn't approved in time, so your spot was let go. Your card hold was released.", idempotencyKey: `dispatch-crew-lapsed:${row.id}`,
        });
      }
      return true;
    }, 'crew_day_lapsed');

  result.released = await each(
    await rows((query) => query.in('status', ['cancelled', 'unfilled']).not('payment_id', 'is', null).is('linked_quote_id', null).gte('updated_at', recent)),
    async (row) => {
      const left = (await payments.paymentsOf(row)).filter((payment) => !['canceled', 'refunded_full'].includes(payment.payment_status)
        && !payment.transfer_completed_at);
      if (!left.length) return false;
      await payments.voidAll(row);
      return true;
    }, 'void_closed');

  result.orphans = await payments.releaseOrphans(now).catch((err) => {
    logger.warn('dispatchSweep.step_failed', { step: 'orphan_holds', error: err.message });
    return 0;
  });

  if (Object.values(result).some((count) => count > 0)) logger.info('dispatchSweep', result);
  return result;
}

module.exports = { runDispatchSweep };
