'use strict';

/**
 * Storefront orders that need a nudge from the clock (Wave D), every minute:
 *   1. a card checkout nobody finished in 15 minutes ends (after Stripe is asked once more whether the card was
 *      authorized), and its stock goes back;
 *   2. an order nobody answered in two minutes: the team is told again, and texted where the business asked for it;
 *   3. an order nobody accepted by its deadline ends: the card hold is let go, the stock and coupon return, both
 *      sides are told;
 *   4. a card order that ended with its payment still neither let go nor returned is settled; and one whose card is settled gets a
 *      coupon back that its payment still holds or used;
 *   5. an accepted order for a later pickup time: the team is reminded once, 30 minutes before preparing must start;
 *   6. an order accepted a day ago that nobody marked picked up (a day past its pickup time, for one placed for later) is
 *      closed as picked up, so it stops counting against its buyer. Never one that is brought or sent;
 *   7. a delivery that should be there by now: its team is told, once a day (services/businessCommerce/deliverySteps.js).
 * Each step stands alone: one that fails is logged and the others still run. Every step can run twice at once
 * (two servers) and still do each thing once: the moves are the database's, under the order's row lock.
 */

const logger = require('../utils/logger');
const orders = require('../services/businessCommerce/orders');
const deliveries = require('../services/businessCommerce/deliverySteps');

async function businessOrderSweeper() {
  const done = {};
  for (const [name, step] of [['unpaid', orders.sweepUnpaid], ['reminders', orders.sweepReminders], ['expired', orders.sweepExpired],
    ['unsettled', orders.sweepUnsettled], ['coupons', orders.sweepCoupons], ['scheduled_prep', orders.sweepScheduledPrep], ['stale', orders.sweepStale], ['deliveries', deliveries.sweep]]) {
    try {
      done[name] = await step();
    } catch (err) {
      logger.warn('businessOrderSweeper: step failed', { step: name, error: err.message });
    }
  }
  if (Object.values(done).some((n) => n > 0)) logger.info('businessOrderSweeper: done', done);
  return done;
}

module.exports = businessOrderSweeper;
