'use strict';

/**
 * Pantopus brings somebody to a shop once. Until their first purchase is taken the shop has no record of them (businessMoney/shared.feeBasisFor), so two
 * purchases begun at the same time would both count as that one. Asked for a purchase on the Pantopus terms after it was stored, and right before a card is
 * asked for anything: whether another one has that place already.
 *
 *  - Between two orders the lower number has it: a shop's numbers are given out one after another, each when the last order is stored
 *    (place_business_order), so both see the same first one, however long either was held up.
 *  - Of anything else (a gift card, a booking, an invoice) that is on its way or paid, the order gives way; and a gift card gives way to all,
 *    another gift card too.
 *  - One that came to nothing has no place: it ended, and it is known that no money is held or kept for it. While that isn't known, it keeps it.
 *  - What can't be read counts as taken: nobody pays a newcomer's rate on a guess.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const ENDED = new Set(['declined', 'cancelled', 'expired']);
/** Nothing is held, nothing was kept, and nothing can come of it any more. */
const OVER = new Set(['canceled', 'refunded_full', 'refunded']);
/** Nothing is held, but the same card sheet may still be tried again: over only once its order is. */
const NOT_HELD = new Set(['none', 'authorization_failed', 'failed']);

const cameToNothing = ({ status, payment }) => (!payment || NOT_HELD.has(payment.payment_status) ? ENDED.has(status) : OVER.has(payment.payment_status));
const numberOf = (order) => [order.order_day || '', Number(String(order.order_number).replace(/\D/g, '')) || 0];
// Numbers say who was first only within one day. A shop with places in two time zones can have two days at once: there each gives way to the other.
const isBefore = (one, other) => { const [a, b] = [numberOf(one), numberOf(other)]; return a[0] !== b[0] || a[1] < b[1]; };

const read = async (query) => {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
};

/**
 * @param {{ businessUserId: string, userId: string, order?: { id: string, order_day: string|null, order_number: string }|null, giftCardId?: string|null }} sale
 *   the stored order, or the stored gift card
 * @returns {Promise<boolean>} never throws
 */
async function isTaken({ businessUserId, userId, order = null, giftCardId = null }) {
  try {
    // `starting`: a gift card's purchase is stored before its payment is. One nobody finished stays there for good, but its code is erased
    // (giftCards.sweepAbandoned), and without a code it is never paid for. If it has a payment after all, that one is among the payments.
    const [orders, payments, starting] = await Promise.all([
      read(supabaseAdmin.from('BusinessOrder').select('id, order_day, order_number, status, payment:payment_id(payment_status)')
        .eq('business_user_id', businessUserId).eq('customer_user_id', userId).eq('fee_basis', 'pantopus')),
      read(supabaseAdmin.from('Payment').select('payment_status, sold_type, sold_id').eq('payee_id', businessUserId).eq('payer_id', userId).eq('fee_basis', 'pantopus')
        .neq('sold_type', 'catalog_order')),
      read(supabaseAdmin.from('BusinessGiftCard').select('id').eq('business_user_id', businessUserId).eq('purchaser_user_id', userId).eq('status', 'pending_payment')
        .is('purchase_payment_id', null).not('code_sealed', 'is', null)),
    ]);
    return orders.some((other) => other.id !== order?.id && !cameToNothing(other) && (!order || isBefore(other, order)))
      || payments.some((payment) => !OVER.has(payment.payment_status) && !(giftCardId && payment.sold_id === giftCardId)) || starting.some((card) => card.id !== giftCardId);
  } catch (err) {
    logger.warn('firstSale.unread', { businessUserId, error: err.message });
    return true;
  }
}

module.exports = { isTaken };
