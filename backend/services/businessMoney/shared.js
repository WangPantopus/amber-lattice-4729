'use strict';

/**
 * Wave A, unified business money: the small rules every business rail asks the same way (invoices, pay-links, the
 * counter QR, bookings, packages).
 *
 *  - isBusinessInsider: nobody pays their own business (money invariant 6). The business itself, and anyone on its
 *    active team or holding one of its active seats, is refused as a payer. A failed check refuses too.
 *  - feeBasisFor: who brought the customer, which sets the rate (spec section 3A; founder decision W1). Pantopus
 *    brought them for a verified first Task assignment or when the customer's record says
 *    Pantopus brought them and this is their first paid purchase (how a Crew Day arranged by hand counts: its households
 *    are marked on that record, crewDayHouseholds); a customer Pantopus surfaced with no record yet (`discovered`) counts
 *    too. Everything else is the business's own. A failed read answers 'own', so nobody is charged a newcomer's rate on a
 *    guess (as isNewToBusiness).
 *  - payoutAccountReady: a business takes card payments only into its own Stripe payout account, once Stripe has
 *    enabled both its charges and its payouts (founder decision W4): money never lands in a business wallet nobody
 *    can open.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { validTimezone } = require('../../utils/timezone');
const { FALLBACK_TIME_ZONE } = require('../mailDelivery');

/**
 * The card's delivery or shipping charge includes its share of large-item fees.
 * Only a catalog order can exclude these amounts from the sale. Reject a
 * broken split before it can change the price, a refund or a statement.
 * Nothing charged is right for every order, a pickup too.
 */
function orderFulfillment(payment) {
  const meta = payment.metadata || {};
  if (payment.sold_type !== 'catalog_order'
    || (meta.fulfillment_cents === undefined && meta.item_charges_cents === undefined)) {
    return { total: 0, itemCharges: 0 };
  }
  const { fulfillment_cents: total, item_charges_cents: itemCharges = 0 } = meta;
  const { amount_total: paid, tip_cents: tip = 0 } = payment;
  const tax = meta.tax_cents ?? 0;
  if (meta.type !== 'catalog_order' || (total !== 0 && !['local_delivery', 'shipping'].includes(meta.fulfillment_mode))
    || ![paid, total, itemCharges, tax, tip ?? 0].every(n => Number.isSafeInteger(n) && n >= 0)
    || itemCharges > total || total > paid - (tip ?? 0) - tax) {
    throw new Error('Inconsistent order fulfillment amounts');
  }
  return { total, itemCharges };
}

/**
 * Where Pantopus collects an order's sales tax and sends it in (the order's own tax_terms said so when it was paid, orderPayments.start), the tax is
 * nobody's income: it is held back from the shop's share. Money that goes back takes its tax along, out of what is held: first the goods
 * the card paid for, each cent with its part of the goods' tax, then the tax of goods a gift card paid for, then what bringing or sending
 * cost the same way, and the tip last. The database has the same steps (payment_held_tax).
 * Answers what went back of each part and the tax still held, in cents: { goodsBack, sentBack, taxBack, tipBack, heldCents }. Null for every
 * other payment, also one from before this: its tax goes through to the shop and stays whole in a part refund.
 */
function heldOrderTax(payment, refundedCents = payment.refunded_amount || 0) {
  const meta = payment.metadata || {};
  if (payment.sold_type !== 'catalog_order' || meta.tax_collected_by === undefined) return null;
  const { total: sent } = orderFulfillment(payment);
  const tip = payment.tip_cents || 0;
  const tax = meta.tax_cents;
  const sale = payment.amount_total - tip - tax - sent;
  const { taxed_goods_cents: goods, goods_tax_cents: goodsTax, taxed_fulfillment_cents: brought, fulfillment_tax_cents: broughtTax } = meta;
  if (meta.tax_collected_by !== 'pantopus' || ![tip, tax, sale, goods, goodsTax, brought, broughtTax, refundedCents].every((n) => Number.isSafeInteger(n) && n >= 0)
    || sale > goods || sent > brought || tax > goodsTax + broughtTax || refundedCents > payment.amount_total) throw new Error('Inconsistent order tax amounts');
  let [left, taxLeft] = [refundedCents, tax];
  const take = (paid, whole, wholeTax) => {
    const most = paid + Math.min(taxLeft, whole > 0 ? Math.round((paid * wholeTax) / whole) : 0);
    const back = Math.min(left, most);
    const part = back === most ? paid : Math.min(paid, Math.round((back * whole) / (whole + wholeTax)));
    left -= back;
    taxLeft -= back - part;
    return part;
  };
  const goodsBack = take(sale, goods, goodsTax);
  const forGift = Math.min(left, taxLeft, Math.max(0, goodsTax - (goods > 0 ? Math.round((sale * goodsTax) / goods) : 0)));
  left -= forGift;
  taxLeft -= forGift;
  const sentBack = take(sent, brought, broughtTax);
  const rest = Math.min(left, taxLeft);
  return { goodsBack, sentBack, taxBack: tax - taxLeft + rest, tipBack: left - rest, heldCents: taxLeft - rest };
}

/** heldOrderTax for a screen or a sum: null too where the stored amounts don't fit together, so that one such payment never takes a whole page down. */
function heldOrderParts(payment) {
  try {
    return heldOrderTax(payment);
  } catch (err) {
    logger.error('businessMoney.held_tax_unclear', { paymentId: payment.id, error: err.message });
    return null;
  }
}

/**
 * A payment as its sale stands now, for a statement, Insights and the payment's page. Its share was worked out again for what a bank had taken
 * (refunds.repriceAfterPartialRefund), and that came back since: the sale has its first fees and share again. The row itself keeps those of its
 * payout: what is owed is worked out by them (settle_payment_refund_wallet). Every other payment is answered as it is. Pure.
 */
function feesNow(payment) {
  const { repriced_refunded_amount: then, original_platform_fee_cents: fee, original_to_payee_cents: share, business_card_fee_cents: card, ...rest } = payment.metadata || {};
  if (!Number.isInteger(then) || !Number.isInteger(fee) || (payment.refunded_amount || 0) >= then) return payment;
  return { ...payment, amount_platform_fee: fee, ...(Number.isInteger(share) ? { amount_to_payee: share } : {}), metadata: rest };
}

/** What the payer of a payment got back of it in all: what was refunded or taken by their bank, and what staff wrote down as given to them another way (dispatch/payments.js settleOutside). Pure. */
function backInAll(payment) {
  const back = Number(payment.refunded_amount) || 0;
  const outside = payment.metadata?.paid_outside;
  return outside ? Math.min(payment.amount_total, Math.max(back, outside.refunded_before + outside.cents)) : back;
}

/**
 * The sales tax Pantopus holds of any payment, in cents: what it collects and sends in, and so in nobody's share. One rule for every reader (the
 * payment page, the statement and its file, and Insights, by payment_held_tax in the database). Only where the sale's own stored terms say that Pantopus
 * collects: a shop order (heldOrderTax) or a Crew Day visit, whose tax is what its price that is left holds (refunds.visitShare). Zero for every other
 * payment, and once all of it went back. Where the stored amounts don't fit together all of the tax counts as held, never as the seller's; the payout
 * itself stops there (refunds.repricedShare).
 */
function taxHeld(payment) {
  const meta = payment.metadata || {};
  if (meta.tax_collected_by !== 'pantopus' || payment.payment_status === 'refunded_full') return 0;
  const left = Math.max(0, payment.amount_total - (payment.refunded_amount || 0));
  const whole = Math.min(Number.isSafeInteger(meta.tax_cents) && meta.tax_cents > 0 ? meta.tax_cents : 0, left);
  if (payment.sold_type === 'catalog_order') return heldOrderParts(payment)?.heldCents ?? whole;
  if (!meta.crew_day_booking_id) return 0;
  const rate = meta.tax_rate_bp;
  if (left === payment.amount_total || !Number.isInteger(rate) || rate < 0) return whole;
  return left - Math.round((left * 10000) / (10000 + rate));
}

function money(cents) {
  const n = Number(cents || 0);
  const sign = n < 0 ? '−' : '';
  return `${sign}$${(Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "Dec 5" for a time, in `timeZone` (the business's own; UTC when it has none). Null for no or a bad time. */
function dayText(at, timeZone = 'UTC') {
  const t = at ? new Date(at) : null;
  if (!t || Number.isNaN(t.getTime())) return null;
  try {
    return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone });
  } catch (_) {
    return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
}

/** The business's own time zone (its primary location's), or UTC. Never throws. */
async function businessTimeZone(businessUserId) {
  try {
    const { data } = await supabaseAdmin.from('BusinessLocation').select('timezone')
      .eq('business_user_id', businessUserId).eq('is_active', true).order('is_primary', { ascending: false }).limit(1).maybeSingle();
    return data?.timezone || 'UTC';
  } catch (_) {
    return 'UTC';
  }
}

/**
 * The clock a business's visits are written in: its own, or Pacific time for one that hasn't said where it is (a cleaner
 * who only goes to customers). A quote's card, its visit and the notices of both read the same.
 */
async function businessClock(businessUserId) {
  const zone = await businessTimeZone(businessUserId);
  return (zone !== 'UTC' && validTimezone(zone)) || FALLBACK_TIME_ZONE;
}

/**
 * Stripe's own errors carry a statusCode as ours do, but their words are for us (and a 401 would sign the person out).
 * Only a card's refusal is written for the person paying.
 */
function isStripeFault(err) {
  return /^Stripe/.test(err?.type || '') && err.type !== 'StripeCardError';
}

/**
 * True when the person is the business, or on its active team or seats. Throws (503) when it can't be checked, so a
 * caller never lets a payment through on a guess.
 */
async function isBusinessInsider(businessUserId, userId) {
  if (!businessUserId || !userId) return false;
  if (String(businessUserId).toLowerCase() === String(userId).toLowerCase()) return true;
  const { data, error } = await supabaseAdmin.rpc('business_insider', { p_business_user_id: businessUserId, p_user_id: userId });
  if (error) {
    logger.warn('businessMoney.insider_check_failed', { businessUserId, error: error.message });
    throw Object.assign(new Error("We couldn't check this payment right now. Please try again."), { statusCode: 503, code: 'INSIDER_CHECK_UNAVAILABLE' });
  }
  return data === true;
}

const OWN_BUSINESS = { status: 400, code: 'OWN_BUSINESS', error: "You can't pay your own business." };

/**
 * 'pantopus' or 'own' for a sale to `customerUserId` (see the file's notes).
 * @param {{ businessUserId: string, customerUserId: string|null, gigId?: string|null, discovered?: boolean }} opts
 */
async function feeBasisFor({ businessUserId, customerUserId, gigId = null, discovered = false }) {
  if (!businessUserId || !customerUserId) return discovered ? 'pantopus' : 'own';
  const { data, error } = await supabaseAdmin.from('BusinessCustomer').select('first_basis, paid_count')
    .eq('business_user_id', businessUserId).eq('user_id', customerUserId).maybeSingle();
  if (error) {
    logger.warn('businessMoney.fee_basis_read_failed', { businessUserId, error: error.message });
    return 'own';
  }
  // The existing relationship wins over a Task reference, including when previewing a bill.
  // Deposits and balances already carry their original sale basis in the callers.
  if (data) return data.first_basis === 'pantopus' && data.paid_count === 0 ? 'pantopus' : 'own';
  if (!gigId) return discovered ? 'pantopus' : 'own';

  // A reference in an invoice draft is not evidence of an introduction. The customer
  // must have actually hired this business for the referenced Task.
  const { data: task, error: taskError } = await supabaseAdmin.from('Gig').select('id')
    .eq('id', gigId).eq('user_id', customerUserId).eq('accepted_by', businessUserId)
    .not('accepted_at', 'is', null).in('status', ['assigned', 'in_progress', 'completed']).maybeSingle();
  if (taskError) {
    logger.warn('businessMoney.fee_basis_task_read_failed', { businessUserId, gigId, error: taskError.message });
    return 'own';
  }
  return task ? 'pantopus' : 'own';
}

// A deposit and its balance are one sale. Only scheduling can identify that
// deposit. A missing piece of its price must never turn into a fresh sale.
function paymentCheckFailed() {
  return Object.assign(new Error("We couldn't check this payment. Please try again in a moment."), {
    statusCode: 503, code: 'PAYMENT_CHECK_FAILED',
  });
}

function bookingBasis(soldType, basis) {
  if (soldType == null && basis == null) return null;
  if (soldType !== 'booking' || !['own', 'pantopus'].includes(basis)) throw paymentCheckFailed();
  return basis;
}

// Scheduling checks the first line against the remaining price. A caller on
// the old contract cannot confirm that price or the source of the deposit.
function bookingBillBasis(bill) {
  if (!Number.isSafeInteger(bill?.balanceCents) || bill.balanceCents <= 0) throw paymentCheckFailed();
  return bookingBasis(bill.soldType, bill.basis);
}

// The attachment may have committed even when its reply never arrived.
// Let the same booking lock decide. A missing booking id (old caller), a
// failed read or a lost cleanup reply must not broaden the void or resend.
async function voidUnlinkedBookingBill(bookingId, businessId, invoiceId) {
  if (!bookingId || !businessId || !invoiceId) return false;
  try {
    const { data, error } = await supabaseAdmin.rpc('void_unlinked_booking_bill', {
      p_booking_id: bookingId, p_business_id: businessId, p_invoice_id: invoiceId,
    });
    if (!error) return data === true;
  } catch {
    // Keep the original attachment failure for the caller.
  }
  logger.warn('booking_bill.cleanup_unknown', { invoiceId });
  return false;
}

/** The business's Stripe payout account when Stripe has enabled its charges and payouts; null otherwise. */
async function payoutAccountReady(businessUserId) {
  const { data, error } = await supabaseAdmin.from('StripeAccount')
    .select('stripe_account_id, charges_enabled, payouts_enabled').eq('user_id', businessUserId).maybeSingle();
  if (error) throw Object.assign(new Error("We couldn't check this business's payout account. Please try again."), { statusCode: 503, code: 'PAYOUT_CHECK_UNAVAILABLE' });
  return data && data.stripe_account_id && data.charges_enabled === true && data.payouts_enabled === true ? data : null;
}

const CANNOT_RECEIVE = {
  status: 409, code: 'BUSINESS_CANNOT_RECEIVE',
  error: "This business can't take card payments yet. Its owner needs to finish setting up payouts.",
};

/** True when the user row is a business account. Null when it can't be read. */
async function isBusinessAccount(userId) {
  if (!userId) return false;
  const { data, error } = await supabaseAdmin.from('User').select('account_type').eq('id', userId).maybeSingle();
  if (error) return null;
  return data?.account_type === 'business';
}

/**
 * How a business sees its customers (money invariant 8): a first name ("Priya") and, on a live alert, a last initial
 * ("Dana L."). Someone with a Local Profile goes by its name, never the private account's; a business by its name.
 * Never a last name, address, phone or email. Map of user id → { first, short }; people it can't read are left out.
 */
async function personNames(userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  const out = new Map();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    const [{ data: users, error: e1 }, { data: profiles, error: e2 }] = await Promise.all([
      supabaseAdmin.from('User').select('id, first_name, last_name, name, account_type').in('id', batch),
      supabaseAdmin.from('LocalProfile').select('user_id, display_name').in('user_id', batch),
    ]);
    if (e1 || e2) {
      logger.warn('businessMoney.names_unread', { error: (e1 || e2).message });
      continue;
    }
    const local = new Map((profiles || []).map((p) => [String(p.user_id), p.display_name]));
    for (const u of users || []) {
      let first;
      let initial = '';
      const display = u.account_type === 'business' ? null : local.get(String(u.id));
      if (u.account_type === 'business') {
        first = (u.name || '').trim();
      } else if (display) {
        const words = String(display).trim().split(/\s+/);
        first = words[0];
        initial = words.length > 1 ? words[words.length - 1].charAt(0) : '';
      } else {
        first = (u.first_name || u.name || '').trim().split(/\s+/)[0];
        initial = (u.last_name || '').trim().charAt(0);
      }
      first = first || 'Customer';
      out.set(String(u.id), { first, short: initial ? `${first} ${initial.toUpperCase()}.` : first });
    }
  }
  return out;
}

/** "Dana L." (first name and last initial) for the business's live alerts; "A customer" when unknown. */
async function payerShortName(userId) {
  if (!userId) return 'A customer';
  return (await personNames([userId])).get(String(userId))?.short || 'A customer';
}

/**
 * Who paid, as the business reads them: on a Crew Day's link (crewDayLinks) the house they gave comes first, "House 1412 ·
 * Ana R.", so a crew can tell the street's payments apart. `name` is how they are named anywhere else.
 */
function withHouse(invoice, name) {
  const house = invoice.crew_day_link_id ? invoice.customer_label : null;
  if (!house) return name;
  return invoice.recipient_user_id || invoice.guest_name ? `${house} · ${name}` : house;
}

/**
 * The same row for somebody of the business who opens no homes: with its street the house is the address, so the name alone stays. The house also
 * stands first in the row's memo (crewDayLinks.start). A link belongs to a street and to no day, so who may edit the days may read it (opensHouses).
 */
function withoutHouse(invoice) {
  const house = invoice?.crew_day_link_id ? invoice.customer_label : null;
  if (!house) return invoice;
  const memo = invoice.memo === house ? null : invoice.memo;
  return { ...invoice, customer_label: null, ...(memo === undefined ? {} : { memo: memo?.startsWith(`${house} · `) ? memo.slice(house.length + 3) : memo }) };
}

/** Whether this person may read which house paid. Not when it can't be read. */
const opensHouses = (businessId, userId) => require('../../utils/businessPermissions').hasPermission(businessId, userId, 'profile.edit').catch(() => false);

/**
 * Every row of a read. The database's API answers at most its row cap at a time (1,000 here), whatever `limit` asks
 * for, so a read that may be longer is taken in ranges until the count it reports is reached. `page(from, to)` builds
 * the query for one range: ordered by a unique key, selected with `{ count: 'exact' }`. Throws on a read error, and
 * past `maxRows` rather than answering part of the rows as if they were all.
 */
async function readAllRows(page, { size = 1000, maxRows = 200000 } = {}) {
  const out = [];
  for (;;) {
    const { data, error, count } = await page(out.length, out.length + size - 1);
    if (error) throw new Error(error.message);
    const rows = data || [];
    out.push(...rows);
    if (rows.length === 0) return out;
    if (typeof count === 'number' ? out.length >= count : rows.length < size) return out;
    if (out.length >= maxRows) throw new Error('Too many rows to read at once');
  }
}

/** Rows for a long list of ids, read a hundred ids at a time (a longer `in` list overruns the request's URL). */
async function readByIds(ids, read, size = 100) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  const chunks = [];
  for (let i = 0; i < unique.length; i += size) chunks.push(unique.slice(i, i + size));
  const answers = await Promise.all(chunks.map((chunk) => read(chunk)));
  const failed = answers.find((a) => a.error);
  if (failed) throw new Error(failed.error.message);
  return answers.flatMap((a) => a.data || []);
}

/**
 * Validate a shop order against an independent server determination, without
 * choosing a collector, inferring a rate or changing today's checkout.
 *
 * The caller supplies the priced order and an opaque server quote_id covering
 * the exact items, discounts, tender, destination and terms. Change any of them
 * and the caller must request a new decision. Never accept either input from
 * the client. A null result stops a new checkout that requires a determination.
 * Existing receipts and retries use their original snapshot, never today's rules.
 */
function orderTaxTerms(order, decision) {
  const { isUuid, isIsoTime } = require('../../utils/pagingValues');
  const { DateTime } = require('luxon');
  const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && DateTime.fromISO(value, { zone: 'utc' }).isValid;
  const cents = value => Number.isSafeInteger(value) && value >= 0 && value <= 2147483647;
  const code = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(value);
  if (!order || !decision || decision.exact !== true || !isUuid(order.quote_id)
    || !isUuid(order.business_user_id) || !isUuid(order.location_id) || !day(order.order_day)
    || !['pickup', 'curbside', 'local_delivery', 'shipping'].includes(order.fulfillment_mode)
    || !['prepaid', 'pay_at_pickup'].includes(order.payment_mode)) return null;

  const { subtotal_cents: subtotal, discount_cents: discount, fulfillment_fee_cents: fee,
    item_charges_cents: charges, tip_cents: tip, tax_cents: tax, total_cents: total } = order;
  if (![subtotal, discount, fee, charges, tip, tax, total].every(cents)
    || subtotal === 0 || discount > subtotal || total !== subtotal - discount + fee + charges + tip + tax) return null;
  const pickup = ['pickup', 'curbside'].includes(order.fulfillment_mode);
  if (pickup && (fee !== 0 || charges !== 0)) return null;
  if (order.payment_mode === 'pay_at_pickup' && (!pickup || tip !== 0)) return null;

  const fields = ['quote_id', 'business_user_id', 'location_id', 'order_day', 'payment_mode', 'fulfillment_mode',
    'subtotal_cents', 'discount_cents', 'fulfillment_fee_cents', 'item_charges_cents', 'tip_cents', 'tax_cents', 'total_cents'];
  if (!fields.every(field => decision[field] === order[field])) return null;
  const { version, jurisdiction_code, tax_collected_by, checked_at, effective_from, effective_through } = decision;
  if (!['pantopus', 'shop'].includes(tax_collected_by) || !code(version) || !code(jurisdiction_code)
    || !day(effective_from) || !day(effective_through) || effective_from > order.order_day || effective_through < order.order_day
    || !isIsoTime(checked_at) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(checked_at)
    || !DateTime.fromISO(checked_at, { setZone: true }).isValid || Date.parse(checked_at) > Date.now()) return null;

  // A zero rate in a shop's settings is not a determination. Neither a tip
  // nor an unallocated cent can silently become tax on a delivery charge.
  const { goods_tax_cents, fulfillment_fee_tax_cents, item_charges_tax_cents } = decision;
  if (![goods_tax_cents, fulfillment_fee_tax_cents, item_charges_tax_cents].every(cents)
    || goods_tax_cents + fulfillment_fee_tax_cents + item_charges_tax_cents !== tax
    || (fee === 0 && fulfillment_fee_tax_cents !== 0) || (charges === 0 && item_charges_tax_cents !== 0)
    || (tax === 0 ? decision.zero_tax_confirmed !== true : ![undefined, false].includes(decision.zero_tax_confirmed))) return null;

  // Order identity, amounts and tender already live on the order. Do not copy
  // a destination, buyer, item description or raw provider result into this record.
  return Object.freeze({
    quote_id: order.quote_id.toLowerCase(), version, jurisdiction_code, tax_collected_by, checked_at, effective_from, effective_through,
    goods_tax_cents, fulfillment_fee_tax_cents, item_charges_tax_cents, zero_tax_confirmed: tax === 0,
  });
}

module.exports = {
  feesNow, backInAll,
  orderTaxTerms,
  money, dayText, businessTimeZone, businessClock, isBusinessInsider, OWN_BUSINESS, feeBasisFor, payoutAccountReady, CANNOT_RECEIVE, isBusinessAccount, payerShortName,
  personNames, withHouse, withoutHouse, opensHouses, readAllRows, readByIds, isStripeFault, orderFulfillment, heldOrderTax, heldOrderParts, taxHeld, paymentCheckFailed, bookingBasis, bookingBillBasis, voidUnlinkedBookingBill,
};
