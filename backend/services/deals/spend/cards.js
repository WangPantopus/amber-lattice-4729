'use strict';

/** The cards that Pantopus may be allowed to hold by itself, and how long a bank keeps such a hold (docs/product/deal-agent/13-spending-rules.md, section 4). */

const supabaseAdmin = require('../../../config/supabaseAdmin');

const HOUR = 60 * 60 * 1000;
const LONG = new Set(['mastercard', 'amex', 'american_express', 'discover']);
// As item_hold_length in the database: how long the bank keeps a hold that was placed with nobody there. A day of it stays free.
const lengthOf = (brand) => (LONG.has(String(brand).toLowerCase()) ? 7 * 24 : 4 * 24 + 18) * HOUR;
const BRANDS = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', american_express: 'American Express', discover: 'Discover' };
const cardName = (card) => `${BRANDS[String(card.card_brand).toLowerCase()] || 'card'} ending in ${card.card_last4}`;
async function cardsOf(userId) {
  const { data, error } = await supabaseAdmin.from('PaymentMethod').select('id, stripe_payment_method_id, card_brand, card_last4, card_funding, is_default').eq('user_id', userId).eq('payment_method_type', 'card').order('is_default', { ascending: false }).order('created_at', { ascending: false }).limit(20);
  if (error) throw new Error(`Cards read failed: ${error.message}`);
  return data || [];
}
/** Whether the card it is for is still there as they allowed it. */
async function hasCard({ card }, userId) {
  if (!card) return true;
  const now = (await cardsOf(userId)).find((one) => one.id === card.id);
  return Boolean(now) && now.stripe_payment_method_id === card.stripe_id && now.card_brand === card.brand && now.card_last4 === card.last4 && now.card_funding === 'credit';
}

module.exports = { HOUR, BRANDS, lengthOf, cardName, cardsOf, hasCard };
