'use strict';

/**
 * The money of an item dispatch (Real-World Dispatch, Stage 2, Sub-Wave 2C; D2-INV-2, D2-INV-5): the price of a sale,
 * or a rental's rent and its refundable deposit. Every card hold, capture, release, refund and freeze goes through
 * the engine's ONE payment rail (`services/dispatch/payments`, `sold_type = 'dispatch'`); nothing here talks to
 * Stripe or writes a "Payment" row itself.
 *
 * Until that rail is on this server every paid step is refused (`422 NOT_AVAILABLE`) and no hold is ever taken for
 * authorized: a paid item's address cannot unlock without it (fail closed).
 */

const { notAvailable } = require('../errors');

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
const held = (row) => Boolean(row.payment_id || row.deposit_payment_id || row.scope_packet?.deal?.payments);

/** Whether every card hold the item's mode needs is authorized. Never true without the rail. */
async function holdsAuthorized(row) {
  if (!rail()) return false;
  throw notYet();
}

/** Throws unless the owner can be paid (payouts ready). */
async function assertPayeeReady() {
  if (!rail()) throw notYet();
  throw notYet();
}

/** Lets go of every hold made for an approval that fell through. Nothing to do where none was made. */
async function releaseDeal(row) {
  if (!held(row)) return;
  throw notYet();
}

/** Lets go of every hold of a booked item, in full. Nothing to do where none was made. */
async function releaseAll(row) {
  if (!held(row)) return;
  throw notYet();
}

/** Captures what a confirmed item owes and releases its deposit; true once all of it is settled. */
async function settleConfirmed(row) {
  if (!held(row)) return true;
  throw notYet();
}

/** Books an approved paid offer once every hold is authorized; false while one is not. */
async function finishDeal() { return false; }

async function assertHoldsCover() { throw notYet(); }
async function canFreezeAfterCapture() { return false; }
async function freeze() { throw notYet(); }
async function unfreeze() { /* nothing was frozen */ }

module.exports = { rail, finishDeal, holdsAuthorized, assertPayeeReady, releaseDeal, releaseAll, settleConfirmed, assertHoldsCover, canFreezeAfterCapture, freeze, unfreeze };
