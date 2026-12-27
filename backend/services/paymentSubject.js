'use strict';

/**
 * What a payment was for, as a notice about it says: the words that follow "for", where its payer sees it, and the ids
 * the notice carries. Only a task's payment has a gig; every other kind is named and opened as what it is. Pure.
 *
 * @param {object} payment - the "Payment" row (payment_type, gig_id, booking_id, metadata)
 * @param {{gigTitle?: string|null, listingTitle?: string|null}} [titles] - read by the caller when it has them
 * @returns {{ words: string, link: string, ids: object }}
 */
function paymentSubject(payment, { gigTitle = null, listingTitle = null } = {}) {
  const meta = payment.metadata || {};
  if (payment.gig_id) return { words: `"${gigTitle || 'a gig'}"`, link: `/gigs/${payment.gig_id}`, ids: { gig_id: payment.gig_id } };
  if (meta.type === 'invoice_payment' && meta.invoice_id) {
    return { words: 'an invoice', link: `/app/invoice/${meta.invoice_id}`, ids: { invoice_id: meta.invoice_id } };
  }
  if (meta.type === 'catalog_order' && meta.order_id) {
    return { words: meta.order_number ? `order ${meta.order_number}` : 'an order', link: `/order/${meta.order_id}`, ids: { order_id: meta.order_id } };
  }
  if (meta.type === 'gift_card' && meta.gift_card_id) {
    return { words: 'a gift card', link: '/app/wallet', ids: { gift_card_id: meta.gift_card_id } };
  }
  if (payment.payment_type === 'booking_payment') {
    return { words: 'a booking', link: '/app/scheduling/my-bookings', ids: { booking_id: payment.booking_id || meta.booking_id || null } };
  }
  if (payment.payment_type === 'package_payment' || meta.kind === 'package') {
    return { words: 'a session package', link: '/app/scheduling/my-packages', ids: { package_id: meta.package_id || null } };
  }
  if (payment.payment_type === 'plan_payment' && meta.plan_id) {
    const words = { plan_check: 'a plan bill', plan_tip: 'a plan tip' }[meta.type] || 'a plan spot';
    return { words, link: `/plans/${meta.plan_id}`, ids: { plan_id: meta.plan_id } };
  }
  if (meta.type === 'listing_offer_checkout' && meta.listing_id) {
    return { words: listingTitle ? `"${listingTitle}"` : 'a marketplace listing', link: `/listing/${meta.listing_id}`, ids: { listing_id: meta.listing_id } };
  }
  if (meta.type === 'dispatch' && meta.dispatch_id) {
    return { words: 'a request', link: `/app/dispatch/${meta.dispatch_id}`, ids: { dispatch_id: meta.dispatch_id } };
  }
  if (meta.type === 'support_train_gift_fund' && meta.support_train_id) {
    return { words: 'a Support Train gift', link: `/support-trains/${meta.support_train_id}`, ids: { support_train_id: meta.support_train_id } };
  }
  return { words: meta.catalog_item_name ? `"${meta.catalog_item_name}"` : 'a payment', link: '/app/wallet', ids: {} };
}

module.exports = { paymentSubject };
