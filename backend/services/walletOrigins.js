'use strict';

/**
 * What a wallet entry came from: `origin`, in the words of Payment.sold_type ('task', 'tip', 'invoice', 'catalog_order', …). Every income is typed
 * 'gig_income' (installed phones know that word), so the type doesn't say. Since 20261231130450 an income keeps what its payment says was sold
 * (metadata.sold_type); an older one, and one whose payment doesn't say, is read from its payment here. One whose payment went with a deleted account still
 * says in its description that it was an invoice. What can't be told is 'unknown', never a guess.
 * Null where nothing was sold: a withdrawal, an adjustment or a reward with no payment behind it.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { capturedFeeCents } = require('../stripe/gigPaymentProof');

const UNKNOWN = 'unknown';
const FIELDS = 'id, sold_type, payment_type, gig_id, meta_type:metadata->>type, gig_fee:metadata->gig_fee';
const BY_PAYMENT_TYPE = { tip: 'tip', cancellation_fee: 'cancellation_fee', booking_payment: 'booking', package_payment: 'package' };
const BY_META_TYPE = {
  invoice_payment: 'invoice', catalog_order: 'catalog_order', gift_card: 'gift_card', dispatch: 'dispatch', listing_offer_checkout: 'marketplace_order',
  plan_payment: 'plan_spot', plan_check: 'plan_bill', plan_tip: 'plan_tip', catalog_donation: 'donation', catalog_purchase: 'catalog_item', support_train_gift_fund: 'gift',
};

/** What this payment was for. Pure. `payment`: FIELDS. */
function soldBy(payment) {
  // The fee of a canceled task, or of somebody who wasn't there, comes out of the task's own payment.
  if (capturedFeeCents({ metadata: { gig_fee: payment.gig_fee } }) !== null) return 'cancellation_fee';
  return payment.sold_type || BY_PAYMENT_TYPE[payment.payment_type] || BY_META_TYPE[payment.meta_type]
    || (payment.payment_type === 'gig_payment' && payment.gig_id ? 'task' : UNKNOWN);
}

/** The same entries (type, description, payment_id, metadata), each with its `origin`. A payment that can't be read leaves 'unknown': the history still opens. */
async function withOrigins(entries) {
  const kept = (entry) => (entry.metadata?.sold_type && entry.metadata.sold_type !== UNKNOWN ? entry.metadata.sold_type : null);
  const ids = [...new Set(entries.filter((entry) => entry.payment_id && !kept(entry)).map((entry) => entry.payment_id))];
  const { data, error } = ids.length ? await supabaseAdmin.from('Payment').select(FIELDS).in('id', ids) : { data: [] };
  if (error) logger.warn('wallet.origins_unread', { error: error.message });
  const sold = new Map((data || []).map((payment) => [payment.id, soldBy(payment)]));
  const originOf = (entry) => {
    if (kept(entry)) return kept(entry);
    if (entry.payment_id) return sold.get(entry.payment_id) || UNKNOWN;
    if (entry.type === 'tip_income') return 'tip';
    return entry.type !== 'gig_income' ? null : entry.description?.startsWith('Invoice') ? 'invoice' : UNKNOWN;
  };
  return entries.map((entry) => ({ ...entry, origin: originOf(entry) }));
}

module.exports = { withOrigins, soldBy };
