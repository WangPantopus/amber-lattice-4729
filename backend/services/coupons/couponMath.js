'use strict';

/**
 * What a mail coupon takes off a sale (Wave E, spec section 4B). Whole cents in, whole cents out; nothing here reads
 * or writes anything.
 *
 *   discount   percentage: floor(subtotal × value ÷ 100), never over max_discount_cents
 *              fixed:      the amount, never over the subtotal
 *              free_item:  the price of the item named (the cheapest line when none is), never over the subtotal
 *              bogo:       the cheapest line bought at least twice (the cheapest line otherwise)
 *   net sale   subtotal − discount. A net sale of 1¢ to 99¢ can't be charged to a card, so the discount is cut back
 *              until $1.00 is left; a discount of the whole sale leaves nothing to pay here.
 *   tax        the business's own tax line, in proportion to what is left of the sale: round(tax × net ÷ subtotal).
 *   Pantopus's fee is taken on the net sale only (stripeService.priceSale is given the net sale): never on the
 *   discount, the tax or the tip.
 */

const MIN_NET_CENTS = 100;
const TYPES = new Set(['percentage', 'fixed', 'free_item', 'bogo']);

const whole = (value) => (Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null);

/** The price of each unit sold, one entry per unit, cheapest first. */
function unitPrices(lineItems) {
  const units = [];
  for (const item of Array.isArray(lineItems) ? lineItems : []) {
    const price = whole(item?.amount_cents);
    const quantity = Math.min(Math.max(1, Math.trunc(Number(item?.quantity || 1)) || 1), 500);
    if (price === null || price === 0) continue;
    for (let n = 0; n < quantity; n++) units.push(price);
  }
  return units.sort((a, b) => a - b);
}

/**
 * @param {{ discount_type: string, discount_value?: number|null, discount_value_cents?: number|null,
 *   max_discount_cents?: number|null, min_purchase_cents?: number|null, eligible_item_cents?: number|null }} terms
 * @param {{ subtotalCents: number, taxCents?: number, lineItems?: Array<{ amount_cents: number, quantity?: number }> }} sale
 * @returns {{ ok: true, discountCents: number, netSaleCents: number, taxCents: number }
 *   | { ok: false, code: 'COUPON_MIN_PURCHASE'|'COUPON_NOT_APPLICABLE'|'COUPON_COVERS_SALE', minPurchaseCents?: number }}
 */
function applyCoupon(terms, { subtotalCents, taxCents = 0, lineItems = [] }) {
  const subtotal = whole(subtotalCents);
  const tax = whole(taxCents) || 0;
  if (subtotal === null || subtotal <= 0 || !terms || !TYPES.has(terms.discount_type)) return { ok: false, code: 'COUPON_NOT_APPLICABLE' };
  const min = whole(terms.min_purchase_cents) || 0;
  if (subtotal < min) return { ok: false, code: 'COUPON_MIN_PURCHASE', minPurchaseCents: min };

  const units = unitPrices(lineItems);
  let discount;
  if (terms.discount_type === 'percentage') {
    const pct = Number(terms.discount_value);
    if (!(pct > 0) || pct > 100) return { ok: false, code: 'COUPON_NOT_APPLICABLE' };
    // In whole numbers (the percent as basis points), as the sale's fee is priced.
    discount = Math.floor((subtotal * Math.round(pct * 100)) / 10000);
    const cap = whole(terms.max_discount_cents);
    if (cap !== null && cap > 0) discount = Math.min(discount, cap);
  } else if (terms.discount_type === 'fixed') {
    const cents = whole(terms.discount_value_cents) ?? Math.round(Number(terms.discount_value) * 100);
    if (!(cents > 0)) return { ok: false, code: 'COUPON_NOT_APPLICABLE' };
    discount = cents;
  } else if (terms.discount_type === 'free_item') {
    discount = whole(terms.eligible_item_cents) || units[0] || 0;
  } else {
    // Buy one, get one: the cheaper of a pair is free. A pair is two of anything on the bill.
    discount = units.length >= 2 ? units[0] : 0;
  }
  discount = Math.min(discount, subtotal);
  if (!(discount > 0)) return { ok: false, code: 'COUPON_NOT_APPLICABLE' };

  let net = subtotal - discount;
  // Nothing left to pay: a card can't be charged nothing, so this sale isn't one to pay here.
  if (net === 0 && tax === 0) return { ok: false, code: 'COUPON_COVERS_SALE' };
  if (net > 0 && net < MIN_NET_CENTS) {
    if (subtotal < MIN_NET_CENTS) return { ok: false, code: 'COUPON_NOT_APPLICABLE' };
    net = MIN_NET_CENTS;
    discount = subtotal - net;
  }
  return { ok: true, discountCents: discount, netSaleCents: net, taxCents: Math.round((tax * net) / subtotal) };
}

/** "25% OFF", "$5 OFF", "FREE ITEM", "BUY 1 GET 1": the pill on the ticket. */
function discountLabel(terms) {
  if (!terms) return null;
  if (terms.discount_type === 'percentage' && Number(terms.discount_value) > 0) return `${Number(terms.discount_value)}% OFF`;
  if (terms.discount_type === 'fixed') {
    const cents = whole(terms.discount_value_cents) ?? Math.round(Number(terms.discount_value) * 100);
    if (cents > 0) return `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)} OFF`;
  }
  if (terms.discount_type === 'free_item') return 'FREE ITEM';
  if (terms.discount_type === 'bogo') return 'BUY 1 GET 1';
  return null;
}

module.exports = { applyCoupon, discountLabel, MIN_NET_CENTS };
