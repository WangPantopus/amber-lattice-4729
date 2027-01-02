'use strict';

/**
 * The money of an item dispatch (Real-World Dispatch, Stage 2, Sub-Wave 2C; D2-INV-2, D2-INV-5): the price of a sale,
 * or a rental's rent and its refundable deposit. Every card hold, capture, release, refund and freeze goes through
 * the engine's ONE payment rail (`services/dispatch/payments`, `sold_type = 'dispatch'`): nothing here talks to Stripe
 * or writes a "Payment" row itself. On an item the person who comes for it pays and the owner is paid.
 *
 *   pay              the approved person puts the hold(s) on their card: the price; or the rent and, apart from it,
 *                    the deposit. Bound to the digest the owner approved.
 *   finishDeal       once every hold is authorized (the person's own confirm call, the webhook, or the sweeper), the
 *                    database approves the offer and the item is `scheduled`: only then is anyone else released, and
 *                    only then can the address open.
 *   settleConfirmed  the handoff (or the return) is confirmed: the price or the rent is captured; a deposit is
 *                    released, or the part the two agreed on is kept and the rest given back.
 *   releaseDeal / releaseAll   an approval that fell through, or a booked pickup called off: every hold let go in
 *                    full, before the dispatch moves.
 *   refundByOwner    after capture and before payout the owner gives it all back by their own tap.
 *   afterGiveBack    a refund is the money only once Stripe says so: then the item ends, or it opens again when it was refused.
 *   freeze           a problem was reported: nothing is captured, released or paid out by itself until it ends.
 *
 * On a server without the rail every paid step is refused (`422 NOT_AVAILABLE`) and no hold is ever taken for
 * authorized: a paid item's address cannot unlock without it (fail closed).
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const { money: dollars } = require('../../businessMoney/shared');
const store = require('../store');
const flag = require('../flag');
const { fail, notFound, unavailable, invalidState, notAvailable, isUuid, same } = require('../errors');
const { LIMITS, isPaid, feeOf } = require('./policy');
const scope = require('./scope');
const { sameDigest } = require('./digest');

const HOUR = 60 * 60 * 1000;
// What a hold must outlive: the day a handoff or a return may wait to be confirmed.
const AFTER_END_MS = 24 * HOUR;
const HELD = ['authorized'];
// Whether part of a deposit may be kept by agreement. Yes: the whole hold is captured and the rest goes back through
// the one refund path (settleConfirmed), and the rail's payout job then pays the owner exactly what is left, whole
// (a deposit carries no fee). Kept as a switch because that payout lives in the rail, not here.
const KEEPS_PART = true;
const TAKEN = ['captured', 'capture_pending', 'frozen', 'refunded_part', 'refunded', 'disputed'];

/** The engine's payment rail, or null while this server has none. */
function rail() {
  try {
    // eslint-disable-next-line global-require
    return require('../payments');
  } catch (err) {
    if (err?.code === 'MODULE_NOT_FOUND' && /dispatch[\\/]payments/.test(String(err.message))) return null;
    throw err;
  }
}

const notYet = () => notAvailable("Paying for an item isn't available yet.");
const need = () => rail() || (() => { throw notYet(); })();
const hasPayments = (row) => Boolean(row.payment_id || row.deposit_payment_id);
const offerNotOpen = (dispatchId) => fail(409, 'OFFER_NOT_OPEN', "That offer isn't open any more.", { dispatchId });

/** A stable id for a refund request of a dispatch's payment, so a repeat never refunds twice. */
function requestId(...parts) {
  const h = crypto.createHash('sha256').update(['dispatch-goods-refund', ...parts].join(':')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * What a paid item's deal holds on the card: [{ role, column, amountCents }]. `total` and `deposit` are the offer
 * row's (the deposit rides inside the total; see policy.feeOf).
 */
function holdsFor(routeMode, totalCents, depositCents) {
  const fee = feeOf(routeMode, totalCents, depositCents);
  if (routeMode === 'item_sale') return [{ role: 'price', column: 'payment_id', amountCents: fee }];
  if (routeMode !== 'item_rent') return [];
  const out = [{ role: 'rent_fee', column: 'payment_id', amountCents: fee }];
  if (Number(depositCents) > 0) out.push({ role: 'deposit', column: 'deposit_payment_id', amountCents: Number(depositCents) });
  return out;
}

/** What a booked dispatch holds, from its own row. */
const holdsOfRow = (row) => holdsFor(row.route_mode, row.price_cents, row.deposit_cents);

/** Throws unless the owner can be paid by card (payouts ready). */
async function assertPayeeReady(userId) {
  if (!(await need().payeeReady(userId))) {
    throw fail(409, 'PAYEE_NOT_READY', 'Set up payouts first, so you can be paid when it sells.', { needs: ['payouts'] });
  }
}

/** Each hold of the list as the rail has it now: [{ ...hold, paymentId, state }]. `row`: for the frozen reading. */
async function statesOf(row, holds) {
  const payments = need();
  return Promise.all(holds.map(async (hold) => {
    const paymentId = row[hold.column] || null;
    const state = paymentId ? await payments.stateOf(paymentId, row) : { state: 'none' };
    return { ...hold, paymentId, state: state.state, detail: state };
  }));
}

/** Whether a payment is this deal's own: the payer, the payee, the amount and the digest that were approved. */
function isFor(state, hold, { payerId, payeeId, digest, payment }) {
  return same(state.detail.payer_id, payerId) && same(state.detail.payee_id, payeeId) && state.detail.amount_cents === hold.amountCents
    && (!digest || !payment || sameDigest(payment.metadata?.terms_digest, digest));
}

/**
 * Whether every card hold the item's mode needs stands (authorized and not yet lapsed, or already taken; never one a
 * bank disputes). The address opens on nothing less. Never true without the rail, and never throws: unread is no.
 */
async function holdsAuthorized(row) {
  try {
    if (!isPaid(row.route_mode)) return true;
    if (!rail()) return false;
    const holds = holdsOfRow(row);
    if (!holds.length) return false;
    const states = await statesOf(row, holds);
    const now = Date.now();
    return states.every((state) => state.paymentId && [...HELD, ...TAKEN].includes(state.state) && !['refunded', 'disputed'].includes(state.state)
      // A hold the server still reads as authorized counts only until it lapses at Stripe (the webhook may be late).
      && (!state.detail.hold_expires_at || Date.parse(state.detail.hold_expires_at) > now));
  } catch (err) {
    logger.warn('dispatch.goods.holds_unread', { dispatchId: row.id, error: err.message });
    return false;
  }
}

/** The approved offer of an item that waits for its payment, or null. */
async function dealOf(row) {
  const deal = row.scope_packet?.deal;
  if (!deal || !isUuid(deal.invite_id)) return null;
  const invite = await store.readInvite(deal.invite_id);
  if (!invite || !same(invite.dispatch_id, row.id)) return null;
  return { deal, invite, holds: holdsFor(row.route_mode, invite.quote_cents, invite.deposit_cents) };
}

/**
 * POST /goods/:id/pay. The approved person puts the hold(s) on their card. Answers what the payment sheet needs for
 * each hold that still wants its card, in order; when every hold already stands, the item is booked and `pays` is [].
 * Safe to repeat: the same deal answers the same holds.
 * @returns {Promise<{ row: object, pays: Array<{ role, amount_cents, amount_text, state, sheet }>, pay_by: string|null }>}
 */
async function pay({ user, dispatchId, termsDigest }) {
  const payments = need();
  let row = await store.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row) || !isPaid(row.route_mode)) throw notFound();
  // Booked already (a repeat after the last hold went through): nothing is owed.
  if (same(row.accepted_fulfiller_id, user.id) && row.status !== 'offers_ready') return { row, pays: [], pay_by: null };
  const found = await dealOf(row);
  if (!found || !same(found.invite.candidate_id, user.id)) throw notFound();
  const { deal, invite, holds } = found;
  if (!(await flag.paidGoodsFor(user))) throw notFound();
  if (row.accepted_fulfiller_id) return { row: (await finishDeal(row)) || row, pays: [], pay_by: null };
  if (invite.status !== 'quoted' || !['routing', 'offers_ready'].includes(row.status)) throw offerNotOpen(row.id);
  if (Date.parse(deal.pay_by) <= Date.now()) throw offerNotOpen(row.id);
  if (!sameDigest(termsDigest, deal.terms_digest) || !sameDigest(deal.terms_digest, invite.terms_digest)) {
    throw fail(409, 'TERMS_CHANGED', 'The terms changed since you looked. Check them again.', { dispatchId: row.id });
  }
  // A card hold lasts seven days: it must outlive the pickup (or the day it is due back) and the day after.
  // The same limit an offer is held to when it is made (offers.termsOf), so an approved offer can always be paid for.
  if (Date.parse(invite.proposed_window.end_at) + AFTER_END_MS > Date.now() + (LIMITS.paid_back_within_days + 1) * 24 * HOUR) {
    throw fail(409, 'OFFER_NOT_OPEN', 'These dates are now too far off for a card hold. Offer again with nearer dates.', { dispatchId: row.id });
  }
  const pays = [];
  const made = new Set();
  for (const hold of holds) {
    const held = await payments.hold({
      dispatchId: row.id, role: hold.role, payerId: user.id, payeeId: row.origin_user_id, amountCents: hold.amountCents,
      termsDigest: deal.terms_digest, clientRequestId: `${invite.id}:${hold.role}`,
    });
    if (held.payment_id) made.add(String(held.payment_id).toLowerCase());
    pays.push({ role: hold.role, amount_cents: hold.amountCents, amount_text: dollars(hold.amountCents), state: held.state, sheet: held.sheet || null });
  }
  // The approval may have been taken back while the holds were being made (a withdraw, a pass, the item taken down):
  // read again, and a hold with no approval behind it any more is let go at once, never left on the card.
  const after = await store.readDispatch(row.id);
  const still = after && !after.accepted_fulfiller_id && same(after.scope_packet?.deal?.invite_id, invite.id) && ['routing', 'offers_ready'].includes(after.status);
  if (after && !still && !after.accepted_fulfiller_id) {
    // Only the holds this call made: another offer approved meanwhile may have holds of its own on the row.
    for (const hold of holds) {
      const paymentId = after[hold.column];
      if (!paymentId || !made.has(String(paymentId).toLowerCase())) continue;
      try {
        await letGo(after, paymentId);
        await supabaseAdmin.from('Dispatch').update({ [hold.column]: null }).eq('id', after.id).eq(hold.column, paymentId).is('accepted_fulfiller_id', null);
      } catch (err) {
        logger.error('dispatch.goods.raced_hold_not_released', { dispatchId: row.id, paymentId, error: err.message });
      }
    }
    throw offerNotOpen(row.id);
  }
  if (pays.every((entry) => entry.state === 'authorized')) {
    row = (await finishDeal((await store.readDispatch(row.id)) || row)) || row;
    return { row, pays: [], pay_by: null };
  }
  return { row: (await store.readDispatch(row.id)) || row, pays: pays.filter((entry) => entry.sheet), pay_by: deal.pay_by };
}

/** POST /goods/:id/pay/confirm. Asks Stripe now (for when the webhook is late) and books the item if every hold stands. */
async function payConfirm({ user, dispatchId }) {
  const payments = need();
  const row = await store.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row) || !isPaid(row.route_mode)) throw notFound();
  if (same(row.accepted_fulfiller_id, user.id) && row.status !== 'offers_ready') return row;
  const found = await dealOf(row);
  if (!found || !same(found.invite.candidate_id, user.id)) throw notFound();
  for (const hold of found.holds) {
    if (row[hold.column]) await payments.sync(row[hold.column]).catch((err) => logger.warn('dispatch.goods.sync_failed', { dispatchId: row.id, error: err.message }));
  }
  const booked = await finishDeal((await store.readDispatch(row.id)) || row);
  if (booked) return booked;
  throw fail(409, 'PAYMENT_NOT_AUTHORIZED', "The card hold hasn't gone through yet.", { dispatchId: row.id });
}

/**
 * Books an approved paid offer once every hold of it is authorized: the database's approval (everyone else is
 * released only now) and the move to `scheduled`. Answers the booked row, or false while a hold is still missing.
 * A deal that can no longer be booked (its offer ran out, a block) has its holds let go and its note cleared.
 */
async function finishDeal(row) {
  if (!isPaid(row.route_mode) || !rail()) return false;
  if (!['routing', 'offers_ready'].includes(row.status)) return ['scheduled', 'changed', 'in_motion'].includes(row.status) ? row : false;
  const found = await dealOf(row);
  if (!found) return false;
  const { deal, invite, holds } = found;
  const payments = rail();
  const states = await statesOf(row, holds);
  const rows = await Promise.all(states.map((state) => (state.paymentId ? payments.readPayment(state.paymentId) : null)));
  const allHeld = states.every((state, index) => state.paymentId && state.state === 'authorized'
    && isFor(state, state, { payerId: invite.candidate_id, payeeId: row.origin_user_id, digest: deal.terms_digest, payment: rows[index] }));
  if (!allHeld) return false;
  // eslint-disable-next-line global-require
  const offers = require('./offers');
  try {
    return await offers.book(row, invite, null);
  } catch (err) {
    // The offer can't be booked any more: the card is never left held for it.
    if (['OFFER_NOT_OPEN', 'TERMS_CHANGED', 'ALREADY_APPROVED', 'NOT_FOUND'].includes(err?.code)) {
      logger.warn('dispatch.goods.deal_not_bookable', { dispatchId: row.id, code: err.code });
      await offers.clearDeal((await store.readDispatch(row.id)) || row, 'not_bookable').catch((clearErr) => logger.error('dispatch.goods.deal_not_cleared', { dispatchId: row.id, error: clearErr.message }));
      return false;
    }
    throw err;
  }
}

/**
 * A dispatch payment changed at Stripe (the rail calls this for an item): an authorized hold may book the item; a
 * bank's dispute pauses it. Never throws.
 */
async function onPaymentEvent({ payment, event }) {
  try {
    if (!['authorized', 'disputed', 'dispute_won', 'dispute_lost'].includes(event)) return;
    const dispatchId = payment?.sold_id || payment?.metadata?.dispatch_id;
    const row = isUuid(dispatchId) ? await store.readDispatch(dispatchId) : null;
    if (!row || !scope.isOffer(row)) return;
    // eslint-disable-next-line global-require
    if (event === 'disputed') await require('./handoff').disputed(row);
    // eslint-disable-next-line global-require
    else if (event !== 'authorized') await require('./handoff').disputeClosed(row, { payment, won: event === 'dispute_won' });
    else await finishDeal(row);
  } catch (err) {
    logger.warn('dispatch.goods.payment_event_skipped', { paymentId: payment?.id, event, error: err.message });
  }
}

/**
 * Takes the price (or the rent) of an item that is about to be confirmed. Asked BEFORE the status moves, as the
 * engine does: an item is never confirmed over a card that couldn't be charged. Answers at once when it was taken
 * already; throws PAYMENT_PENDING while Stripe can't say (asking again is safe).
 */
async function captureMain(row) {
  if (!isPaid(row.route_mode) || !row.payment_id) return;
  let state;
  try {
    state = await need().capture(row.payment_id);
  } catch (err) {
    // The hold may be gone at Stripe with its webhook not in yet: the row is made to say so, so nothing after this
    // reads it as standing (the address locks, and "booked with no hold" has its ending).
    await gone(row.payment_id);
    throw err;
  }
  if (state === 'disputed') throw invalidState(row.id, "The card's bank is looking at this payment. The Pantopus team will be in touch.");
  if (!['captured', 'refunded_part', 'refunded'].includes(state)) {
    throw fail(409, 'PAYMENT_PENDING', 'The card payment is still going through. Try again in a moment.', { dispatchId: row.id });
  }
}

/** Asks Stripe whether a hold this server reads as standing is gone, and marks the row if so. Never throws. */
async function gone(paymentId) {
  try {
    return Boolean(await rail()?.goneAtStripe?.(paymentId));
  } catch {
    return false;
  }
}

/**
 * Lets one payment go, whatever became of its hold: a hold is released; money that was taken early because its hold
 * was about to lapse (takeEarly: kept unpaid) is given back in full through the one refund path. Safe to repeat.
 * Throws when the rail can't say it is gone, and for money already paid out.
 */
async function letGo(row, paymentId) {
  const payments = need();
  const state = await payments.stateOf(paymentId, row);
  if (['none', 'released', 'refunded', 'refund_pending'].includes(state.state)) return;
  if (!state.captured_cents) {
    const after = await payments.release(paymentId);
    if (!['released', 'none'].includes(after)) throw unavailable("We couldn't release this payment yet. Please try again.");
    return;
  }
  if (state.paid_out) throw fail(409, 'ALREADY_PAID_OUT', 'This was paid out already. Write to the Pantopus team and we will help.', { dispatchId: row.id });
  await payments.refund(paymentId, { actor: 'team', reason: 'requested_by_customer', requestId: requestId(row.id, paymentId, 'let-go') });
}

/** Lets every payment of a row go in full. Throws (and nothing after it runs) when the rail can't say one is gone. */
async function releaseHolds(row) {
  if (!hasPayments(row)) return;
  for (const paymentId of [row.payment_id, row.deposit_payment_id].filter(Boolean)) await letGo(row, paymentId);
}

// A hold this close to lapsing at Stripe is taken before it can.
const TAKE_EARLY_MS = 12 * HOUR;

/**
 * A card hold of an item that is under way (handed off, out, reported back, or paused over a problem) is about to
 * lapse at Stripe: it is taken now and kept unpaid, so the cover does not vanish while the item is still out. The
 * payout job pays nothing out before the item is confirmed (and nothing while a problem is open); if the deal is then
 * called off, or the deposit is due back, the money goes back in full (letGo). Each payer is told once.
 * → how many holds were taken. A hold it could not take is answered to the Pantopus team, once, and counted as 0.
 */
async function takeEarly(row, now = Date.now()) {
  if (!isPaid(row.route_mode) || !hasPayments(row) || !rail()) return 0;
  const payments = rail();
  const frozen = row.status === 'needs_attention';
  let taken = 0;
  for (const paymentId of [row.payment_id, row.deposit_payment_id].filter(Boolean)) {
    const state = await payments.stateOf(paymentId, row);
    const standing = !state.captured_cents && ['authorized', 'frozen'].includes(state.state);
    if (!standing || !state.hold_expires_at || Date.parse(state.hold_expires_at) > now + TAKE_EARLY_MS) continue;
    try {
      // The rail's own "keep": taken, marked as taken only to keep the hold (a calling-off still gives it back in
      // full), and held back from payout until the item is confirmed (record), also while a problem is open.
      const after = await payments.capture(paymentId, { keep: true });
      if (!['captured', 'frozen', 'capture_pending'].includes(after)) throw new Error(`state ${after}`);
      taken += 1;
      // eslint-disable-next-line global-require
      await require('./notices').send(state.payer_id, row, {
        type: 'dispatch_item_update', title: 'Your card hold was about to run out',
        body: 'So it does not lapse while this is still open, the held amount was charged and is being kept safe. Whatever would have been released comes back to your card in full.',
        idempotencyKey: `dispatch-item-taken-early:${paymentId}`,
      });
    } catch (err) {
      logger.error('dispatch.goods.hold_not_taken_early', { dispatchId: row.id, paymentId, status: row.status, error: err.message });
      // eslint-disable-next-line global-require
      void require('../../alertingService').sendAlert({
        severity: 'critical', title: 'A card hold of an item dispatch is about to lapse',
        message: `It could not be taken early (${frozen ? 'a problem is open on it' : 'the capture failed'}). Decide it before the hold runs out.`,
        metadata: { dispatch_id: row.id, payment_id: paymentId, hold_expires_at: state.hold_expires_at, status: row.status },
        dedup_key: `dispatch-hold-lapsing:${paymentId}`,
      }).catch(() => {});
    }
  }
  return taken;
}

/** An approval that fell through: its holds are let go and the row forgets them. */
async function releaseDeal(row) {
  if (!hasPayments(row)) return;
  await releaseHolds(row);
  const { error } = await supabaseAdmin.from('Dispatch').update({ payment_id: null, deposit_payment_id: null })
    .eq('id', row.id).is('accepted_fulfiller_id', null);
  if (error) throw unavailable();
}

/** A booked pickup is called off before the handoff: every hold is let go in full (the row keeps them as its record). */
async function releaseAll(row) {
  await releaseHolds(row);
}

/**
 * The money of a confirmed item: the price or the rent is captured; a deposit is released, or the part that was
 * agreed is kept and the rest given back. True once all of it is settled; false while Stripe can't say yet (asked
 * again by the next call). Every step answers a repeat as done.
 */
async function settleConfirmed(row) {
  if (!hasPayments(row)) return true;
  const payments = need();
  let settled = true;
  if (row.payment_id) {
    const state = await payments.capture(row.payment_id);
    if (!['captured', 'refunded_part', 'refunded'].includes(state)) settled = false;
  }
  if (row.deposit_payment_id) {
    const kept = Math.min(Number(row.completion_proof?.deposit?.kept_cents) || 0, row.deposit_cents || 0);
    if (kept <= 0) {
      // Released; or, where it was taken early, given back in full.
      await letGo(row, row.deposit_payment_id);
    } else {
      // The whole hold is taken, then everything but the agreed part goes back through the one refund path.
      let state;
      try {
        state = await payments.capture(row.deposit_payment_id);
      } catch (err) {
        // The deposit's hold is gone at Stripe (it lapsed or the bank took it back): there is nothing left to keep.
        // The item is not left half done for ever; the Pantopus team is told once.
        if (!(await gone(row.deposit_payment_id))) throw err;
        // eslint-disable-next-line global-require
        void require('../../alertingService').sendAlert({
          severity: 'critical', title: 'A deposit that was to be kept could not be taken',
          message: 'The two agreed the owner keeps the deposit, and its card hold is gone at Stripe. The item is recorded; the deposit needs a person.',
          metadata: { dispatch_id: row.id, payment_id: row.deposit_payment_id }, dedup_key: `dispatch-deposit-gone:${row.deposit_payment_id}`,
        }).catch(() => {});
        state = 'released';
      }
      if (state === 'released') {
        // Nothing to keep and nothing to give back.
      } else if (!['captured', 'refunded_part', 'refunded'].includes(state)) settled = false;
      else if (kept < row.deposit_cents && state === 'captured') {
        const dep = await payments.readPayment(row.deposit_payment_id);
        if (dep && !dep.transfer_completed_at && (dep.refunded_amount || 0) < row.deposit_cents - kept) {
          await payments.refund(row.deposit_payment_id, { amountCents: row.deposit_cents - kept, actor: 'team', reason: 'requested_by_customer', requestId: requestId(row.id, 'deposit-rest', kept) });
        }
      }
    }
  }
  return settled;
}

const paymentIds = (row) => [row.payment_id, row.deposit_payment_id].filter(Boolean);
const isBack = (state) => ['none', 'released', 'refunded'].includes(state.state);
/** Taken, not given back, and with its payee already: nothing here can give it back. */
const isPaidOut = (state) => state.paid_out && state.captured_cents > 0 && state.state !== 'refunded';

/**
 * Everything is given back: holds released, captured money refunded in full. All of it or nothing: where a part was paid out
 * already, nothing is moved.
 * → { refunded, pending } (whether anything had been captured; whether Stripe hasn't confirmed a refund yet). Throws
 * REFUND_REFUSED when Stripe refused one.
 */
async function giveBackAll(row) {
  if (!hasPayments(row)) return { refunded: false, pending: false };
  const payments = need();
  const before = await Promise.all(paymentIds(row).map((id) => payments.stateOf(id, row)));
  if (before.some(isPaidOut)) {
    const all = before.filter((state) => !isBack(state)).every(isPaidOut);
    throw fail(409, 'ALREADY_PAID_OUT', `${all ? 'This was paid out already.' : 'A part of this was paid out already, so nothing was given back.'} Write to the Pantopus team and we will help.`, { dispatchId: row.id });
  }
  if (before.some((state) => state.paid_outside)) {
    throw fail(409, 'PAID_OUTSIDE', 'The Pantopus team settled a part of this already, so nothing was given back. Write to them and we will help.', { dispatchId: row.id });
  }
  let refunded = false;
  let pending = false;
  let refused = false;
  for (const paymentId of paymentIds(row)) {
    const state = await payments.stateOf(paymentId, row);
    // Whether money had been taken is read from the payment, not from what this call did: a second try after a
    // stop ends the item the same way as the first would have.
    if (state.captured_cents > 0) refunded = true;
    if (['pending', 'authorized', 'none', 'released'].includes(state.state) || (state.state === 'frozen' && !state.captured_cents)) {
      await payments.release(paymentId);
    } else if (state.state !== 'refunded') {
      if (state.paid_out) throw fail(409, 'ALREADY_PAID_OUT', 'This was paid out already. Write to the Pantopus team and we will help.', { dispatchId: row.id });
      const back = await payments.giveBack(paymentId, { requestId: requestId(row.id, paymentId, 'all') });
      if (back === 'pending') pending = true;
      if (back === 'refused') refused = true;
    }
  }
  if (refused) throw payments.refundRefused(row.id);
  return { refunded, pending };
}

/**
 * A paused item is called off, by its owner or by support, and Stripe hasn't confirmed the refund yet: what was decided waits on
 * the row, and the item ends with it once the money is back (afterGiveBack). → the Dispatch row
 */
async function awaitRefund(row, { how, keep }) {
  // eslint-disable-next-line global-require
  const saved = await require('./handoff').saveProof(row, { ...(row.completion_proof || {}), giving_back: { how, at: new Date().toISOString(), keep } });
  // Confirmed in the meantime: nothing else would say so.
  return afterGiveBack(saved);
}

/**
 * Where an item stands whose owner (or support) gave everything back: it ends once all of it is back, and whoever it is for hears
 * it then. A refund that was refused opens it again. Asked by every word from Stripe and by the sweep; any number of times.
 * `late`: the sweep, minutes after. Then what nobody asked back is asked back too: the call stopped between two payments.
 * → the Dispatch row
 */
async function afterGiveBack(row, { late = false } = {}) {
  const waiting = row.completion_proof?.giving_back || null;
  if (!waiting && !['confirmed', 'recorded'].includes(row.status)) return row;
  const payments = need();
  const all = await Promise.all(paymentIds(row).map(async (id) => ({ ...await payments.stateOf(id, row), asked: await payments.newestRefund(id) })));
  if (all.every(isBack)) return endGivenBack(row, waiting);
  const byPayee = (state) => state.asked?.description === payments.BY_PAYEE;
  // Given back in part, with the rest paid out: only a person can settle that.
  const partBack = all.some((state) => state.state === 'refunded' && byPayee(state));
  const kept = partBack && all.find(isPaidOut);
  if (kept) {
    await tellHalfBack(row, kept);
    return row;
  }
  const refused = all.find((state) => !isBack(state) && byPayee(state) && payments.REFUSED.includes(state.asked.status));
  if (refused) return openAgain(row, waiting, refused);
  if (partBack && late && all.some((state) => ['captured', 'frozen', 'refunded_part'].includes(state.state) && !byPayee(state))) {
    const { pending } = await giveBackAll(row);
    if (!pending) return endGivenBack(row, waiting);
  }
  return row;
}

async function endGivenBack(row, waiting) {
  // eslint-disable-next-line global-require
  const notices = require('./notices');
  if (!waiting) {
    const { dispatch, replayed } = await store.transition(row.id, ['confirmed', 'recorded'], 'refunded', { actor: 'system' });
    if (!replayed) {
      await notices.update({ ...dispatch, accepted_fulfiller_id: row.accepted_fulfiller_id }, 'other', {
        key: 'refunded', title: 'Refunded in full', body: `The owner gave back what you paid for the ${row.scope_packet?.item_specs?.title || 'item'}. It goes back to your card.`,
      });
    }
    return dispatch;
  }
  const { giving_back: _waiting, call_off: _callOff, ...proof } = row.completion_proof;
  if (waiting.how === 'support') delete proof.deposit_proposal;
  const moved = await store.transition(row.id, ['needs_attention', 'confirmed', 'recorded'], 'refunded', { actor: waiting.how === 'support' && row.status === 'needs_attention' ? 'team' : 'system', completion_proof: { ...proof, ...waiting.keep } });
  const ended = { ...moved.dispatch, accepted_fulfiller_id: row.accepted_fulfiller_id };
  // eslint-disable-next-line global-require
  await require('./floor').endFloor(row.id);
  // eslint-disable-next-line global-require
  if (waiting.how === 'support') await require('../problems').tell(ended, waiting.keep.decision).catch((err) => logger.warn('dispatch.decision_not_told', { dispatchId: row.id, error: err.message }));
  else if (!moved.replayed) await notices.calledOff(ended, 'other', { paid: true });
  return moved.dispatch;
}

async function openAgain(row, waiting, { asked, payment_id: paymentId, amount_text: amount }) {
  // eslint-disable-next-line global-require
  const notices = require('./notices');
  let now = row;
  if (waiting) {
    const { giving_back: _waiting, ...proof } = row.completion_proof;
    // eslint-disable-next-line global-require
    now = await require('./handoff').saveProof(row, proof);
  }
  if (waiting?.how === 'support') {
    // eslint-disable-next-line global-require
    void require('../../alertingService').sendAlert({
      severity: 'critical', title: 'Support gave an item’s money back, and the refund was refused',
      message: 'Nothing has ended: the item waits for a decision again. Give it back once more, or settle it by hand.',
      metadata: { dispatch_id: row.id, payment_id: paymentId }, dedup_key: `dispatch-refund-refused:${asked.id}`,
    }).catch(() => {});
    return now;
  }
  const item = notices.titleOf(row);
  await notices.update(now, 'owner', { key: `refund-refused:${asked.id}`, title: "The refund didn't go through",
    body: `The bank didn't accept the refund for the ${item}, so ${amount} hasn't gone back. It is held and isn't paid out to you. Open it to give it back again, or write to the Pantopus team.` });
  // They could read that it was on its way.
  await notices.update(now, 'other', { key: `refund-refused-payer:${asked.id}`, title: "The refund didn't go through",
    body: `Your bank didn't accept the refund for the ${item}, so ${amount} hasn't come back to your card. The money is held. The owner can send it again, and the Pantopus team knows.` });
  return now;
}

/** Staff read it in their list of unresolved money, and hear it once. */
async function tellHalfBack(row, kept) {
  logger.error('dispatch.goods.half_given_back', { dispatchId: row.id, paymentId: kept.payment_id });
  // eslint-disable-next-line global-require
  const known = await require('../../moneyCases').report(`payment:${kept.payment_id}`, { kind: 'half_back', cents: kept.captured_cents - kept.refunded_cents });
  if (known === false) return;
  // eslint-disable-next-line global-require
  void require('../../alertingService').sendAlert({
    severity: 'critical', title: 'An item was given back in part, and the rest was paid out',
    message: 'Its owner gave everything back. One payment went back to the payer; the other had been paid out. It needs a person.',
    metadata: { dispatch_id: row.id, payment_id: kept.payment_id }, dedup_key: `dispatch-half-given-back:${row.id}`,
  }).catch(() => {});
}

/**
 * Whether the price (or the rent) of a booked item has already been taken for its confirmation and not given back.
 * Money taken only to keep a hold from lapsing (takeEarly) is not that: it confirms nothing. Unread is no.
 */
async function mainTaken(row) {
  try {
    if (!row.payment_id || !rail()) return false;
    const state = await rail().stateOf(row.payment_id, row);
    if (!(state.captured_cents > 0) || ['refunded', 'refund_pending'].includes(state.state)) return false;
    return !(await rail().readPayment(row.payment_id))?.metadata?.captured_to_hold;
  } catch {
    return false;
  }
}

/** Whether any hold or payment of a booked item still stands (held, or taken and not given back). Unread is yes. */
async function anyStanding(row) {
  try {
    if (!hasPayments(row) || !rail()) return false;
    const states = await Promise.all([row.payment_id, row.deposit_payment_id].filter(Boolean).map((id) => rail().stateOf(id, row)));
    return states.some((state) => !['none', 'released', 'refunded'].includes(state.state));
  } catch {
    return true;
  }
}

/**
 * POST /goods/:id/refund. After the capture and before the payout, the owner gives it all back by their own tap:
 * the price (or the rent) in full, and anything kept of a deposit. → the Dispatch row: `refunded`, or as it was while the
 * bank hasn't confirmed the refund yet
 */
async function refundByOwner({ user, dispatchId }) {
  const row = await store.readDispatch(dispatchId);
  if (!row || !scope.isOffer(row) || !same(row.origin_user_id, user.id) || !isPaid(row.route_mode)) throw notFound();
  if (row.status === 'refunded') return row;
  if (!['confirmed', 'recorded'].includes(row.status)) throw invalidState(row.id, "There is nothing to refund yet. Call it off instead.");
  const { pending } = await giveBackAll(row);
  return pending ? row : endGivenBack(row, null);
}

/** Whether a problem can still freeze a captured item: something was taken and has not been paid out. */
async function canFreezeAfterCapture(row) {
  if (!hasPayments(row) || !rail()) return false;
  const states = await Promise.all([row.payment_id, row.deposit_payment_id].filter(Boolean).map((id) => rail().stateOf(id, row)));
  return states.some((state) => state.captured_cents > 0 && !state.paid_out && !['refunded', 'refund_pending'].includes(state.state));
}

/** A problem was reported: captured money not yet paid out is held; uncaptured holds are frozen by the dispatch's own status. */
async function freeze(row) {
  await need().freeze(row.id);
  return true;
}

/**
 * Held money goes out 48 hours from now. Only for an item that is confirmed (or recorded): that is when a payout
 * paused over a problem goes on, and when money taken early to keep a hold starts its two days. For an item that is
 * still open there is nothing to let go (a hold is not held back, and money kept early stays kept until the confirm).
 */
async function unfreeze(row) {
  if (!rail() || !['confirmed', 'recorded'].includes(row.status)) return;
  await rail().unfreeze(row.id);
}

/** Throws unless every hold of a booked item outlives `endAt` and the day after it. */
async function assertHoldsCover(row, endAt) {
  const states = await statesOf(row, holdsOfRow(row));
  const short = states.some((state) => !state.detail.hold_expires_at || Date.parse(state.detail.hold_expires_at) < Date.parse(endAt) + AFTER_END_MS);
  if (short) throw fail(409, 'HOLD_TOO_SHORT', "That time is past what the card hold covers. Call this off and offer again for the new time.", { dispatchId: row.id });
}

/**
 * What the two people read of the money (the serializer's `payments` key): the rail's own view, each payment by its
 * role; the payee's part (what they get, when it is paid out) only for the owner. [] without the rail or a payment.
 */
async function viewFor(row, viewerUserId) {
  if (!hasPayments(row) || !rail()) return [];
  try {
    return await rail().viewFor(row, viewerUserId);
  } catch (err) {
    logger.warn('dispatch.goods.money_unread', { dispatchId: row.id, error: err.message });
    return [];
  }
}

/** What an approved person is asked to hold, before they have: [{ role, amount_cents, amount_text }]. */
function owed(routeMode, invite) {
  return holdsFor(routeMode, invite.quote_cents, invite.deposit_cents).map((hold) => ({ role: hold.role, amount_cents: hold.amountCents, amount_text: dollars(hold.amountCents) }));
}

/** The fee of a thing that this person sells privately, to be noted with their approval. Null for any other item. Throws when nobody can say. */
// eslint-disable-next-line global-require
const rateNow = async (routeMode, ownerId) => (routeMode === 'item_sale' && rail() ? require('../../../stripe/stripeService').itemRate(ownerId).catch(() => { throw unavailable(); }) : null);

/** What the owner would get of an amount (the rail's own fee), or null without the rail. `deal`: the approval, for the offer that was approved: by the fee it was approved with. Never throws. */
async function payeeGets(row, amountCents, { deal = null } = {}) {
  try {
    if (!rail() || !(amountCents > 0)) return null;
    const itemRate = deal ? rail().saleRateOf(row) : await rateNow(row.route_mode, row.origin_user_id);
    const priced = await rail().priceFor({ role: row.route_mode === 'item_rent' ? 'rent_fee' : 'price', amountCents, payeeId: row.origin_user_id, itemRate });
    return { fee_cents: priced.fee_cents, payee_gets_cents: priced.payee_gets_cents, payee_gets_text: dollars(priced.payee_gets_cents) };
  } catch {
    return null;
  }
}

module.exports = {
  KEEPS_PART, rail, holdsFor, holdsOfRow, assertPayeeReady, holdsAuthorized, pay, payConfirm, finishDeal, onPaymentEvent, releaseDeal, releaseAll,
  captureMain, settleConfirmed, giveBackAll, awaitRefund, afterGiveBack, letGo, takeEarly, mainTaken, anyStanding, refundByOwner, canFreezeAfterCapture, freeze, unfreeze, assertHoldsCover, viewFor, owed, payeeGets, rateNow,
};
