'use strict';

/**
 * What a storefront order carries beside its card (Phase C1): a punch-card reward (loyalty.js) and a gift card
 * (giftCards.js), from checkout to the order's end.
 *
 *   reward   a discount. One discount source an order: a mail coupon or a reward, never both (invariant PC-INV-6).
 *   tender   a gift card pays part or all of the total, after subtotal, discount, tax and tip. It is never a
 *            discount: the tax base and total_cents are what they would be without it. The buyer's card pays the
 *            rest ("due"); an order with nothing due has no PaymentIntent and no Payment row.
 *
 * The order of things, which is what makes each step happen once:
 *   1. the order is placed (pending_payment), then its three columns are written by one conditional update
 *      (loyalty_reward_applied, gift_card_id, gift_card_applied_cents) while it is still pending_payment;
 *   2. only then, and only for what the columns say, the reward is taken (consume_loyalty_reward, keyed by the order)
 *      and the tender is held (apply_gift_card_txn 'hold', key hold:<order id>). The hold takes the money off the
 *      card's balance at once, under the card's row lock: of two orders racing for one balance, one finds it gone;
 *   3. only after both does the order go on to its card, or straight to the business when nothing is due.
 * So an order that stopped anywhere in between holds nothing its columns don't name, and settleClosed (run for every
 * order that ends unfulfilled, any number of times) gives back exactly that: the reward once, the hold once, and a
 * tender already taken (the order was accepted, then cancelled) back onto the gift card.
 * An order that ends while step 2 is still on its way takes nothing afterwards: once settleClosed has run, the reward
 * is refused for that order (REWARD_ALREADY_RESTORED) and so is the hold (ORDER_CLOSED), both by the database.
 *
 * A stamp is credited after the fact (afterAccepted) and can neither fail nor delay an order: credit and reverse
 * never throw, and both are keyed `order:<order id>`. One that failed is made by the capture webhook or the sweeper
 * (sweepAccepted for an order with a gift card, sweepStamps for every other).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');
const loyalty = require('./loyalty');
const giftCards = require('./giftCards');

const MIN_CARD_CENTS = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RELEASED = ['declined', 'cancelled', 'expired'];
const SPENDABLE = ['active', 'depleted'];

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const invalid = (field, error) => fail(400, 'VALIDATION', error, { field });
const money = (cents) => shared.money(cents);

/** What the buyer's own card pays for this order: the total less what a gift card pays. */
const dueOf = (order) => order.total_cents - (order.gift_card_applied_cents || 0);

/** A card order that asks nothing of a card: a gift card (or a reward) covers all of it. */
const nothingDue = (order) => order.payment_mode === 'prepaid' && dueOf(order) === 0;

/**
 * The tax of an order, or of a bag being priced, that only the buyer's own card can pay: where Pantopus collects it and sends it in. A gift card's money
 * is with the shop since the day it was sold, so no tax could be held out of it.
 */
const cardTaxOf = (terms, taxCents) => (terms?.tax_collected_by === 'pantopus' ? taxCents || 0 : 0);

const sentGiftCard = (body) => Boolean(body?.gift_card_id || body?.gift_card_code);

// ── Checkout: pricing ────────────────────────────────────────

const refusedTender = (reason, error, card = null) => ({ applied: false, card, appliedCents: 0, reason, error });

/**
 * The gift card sent with a bag, priced against the order's total. Nothing is written or held. Answers
 *   undefined   gift cards are off for this buyer (the bag is priced as if none was sent, and no key says otherwise)
 *   null        on, and none was sent
 *   { applied: true, card, appliedCents, own } or { applied: false, card, reason, error }
 * `who` counts wrong codes: the account, else the network the request came from. A miss of any kind reads the same.
 * `keepCard`: the order must still be paid in part by card (a mail coupon is held and used up by a card payment), so the
 * gift card leaves the smallest amount a card can be charged. `cardOrders`: false while the business takes no card orders.
 * `cardTaxCents`: tax in the total that a gift card never pays (cardTaxOf).
 */
async function tenderFor({ businessUserId, body, viewer, paymentMode, totalCents, cardTaxCents = 0, network = null, keepCard = false, cardOrders = true }) {
  if (!sentGiftCard(body)) return (await giftCards.enabledFor(viewer)) ? null : undefined;
  if (!(await giftCards.enabledFor(viewer))) return undefined;
  if (body.gift_card_id && body.gift_card_code) throw invalid('gift_card_code', 'Use one gift card on an order.');
  if (!giftCards.configured()) return refusedTender('unavailable', "We couldn't check your gift card. Please try again.");
  if (!cardOrders) return refusedTender('not_taken', giftCards.notTaken('This business'));
  if (paymentMode !== 'prepaid') return refusedTender('prepaid_only', 'Gift cards pay for card orders. Pay by card to use yours.');
  const who = viewer?.id ? `u:${viewer.id}` : network ? `n:${network}` : null;
  const missing = () => refusedTender('not_found', giftCards.NOT_FOUND_HERE);
  let card;
  try {
    if (body.gift_card_code) {
      if (giftCards.tooManyWrong(who)) return refusedTender('rate_limited', 'Too many tries. Please try again in an hour.');
      const code = giftCards.normalizeCode(body.gift_card_code);
      // Not shaped like a code (half typed): nothing was guessed, so it is not counted.
      if (!code) return missing();
      card = await giftCards.cardByCode(code);
      // Another business's card, one somebody else holds, an unpaid or a voided one: all the same as no card at all.
      if (!card || card.business_user_id !== businessUserId || !SPENDABLE.includes(card.status)
        || (card.recipient_user_id && card.recipient_user_id !== (viewer?.id || null))) {
        giftCards.noteWrong(who, code);
        return missing();
      }
    } else {
      card = viewer?.id && UUID.test(String(body.gift_card_id)) ? await giftCards.readCard(body.gift_card_id) : null;
      if (!card || card.recipient_user_id !== viewer.id || card.business_user_id !== businessUserId || !SPENDABLE.includes(card.status)) return missing();
    }
  } catch (err) {
    return refusedTender('unavailable', "We couldn't check your gift card. Please try again.");
  }
  // The payment that bought it is disputed at the buyer's bank: it pays for nothing until the bank decides.
  try {
    if (await giftCards.onHold(card)) return refusedTender('unavailable', "This gift card can't be used right now.");
  } catch (err) {
    return refusedTender('unavailable', "We couldn't check your gift card. Please try again.");
  }
  if (card.balance_cents <= 0) return refusedTender('no_balance', 'This gift card has no balance left.', card);
  let applied = Math.min(card.balance_cents, totalCents - cardTaxCents);
  // A card can't be charged less than fifty cents: the gift card pays a little less, so the rest can be.
  if (totalCents - applied < MIN_CARD_CENTS && (keepCard || totalCents !== applied)) applied = totalCents - MIN_CARD_CENTS;
  if (applied <= 0) return refusedTender('order_too_small', 'This order is too small to pay part of it with a gift card.', card);
  // Said only where the tax is why their own card pays.
  const taxText = cardTaxCents > 0 && applied < Math.min(card.balance_cents, totalCents)
    ? `A gift card can’t pay the sales tax on this order, so ${money(totalCents - applied)} goes on your own card.` : null;
  return { applied: true, card, appliedCents: applied, own: Boolean(viewer?.id) && card.recipient_user_id === viewer.id, reason: null, error: null, taxText };
}

/** The `gift_card` key of an order preview (addendum L7): null when none was sent. Call only when tender is not undefined. */
function tenderPreview(tender) {
  if (!tender) return null;
  const card = tender.card;
  const balance = card ? card.balance_cents : 0;
  return {
    applied: tender.applied,
    gift_card_id: card && tender.own ? card.id : null,
    last4: card ? card.code_last4 : null,
    balance_cents: balance, balance_text: money(balance),
    applied_cents: tender.appliedCents, applied_text: tender.appliedCents > 0 ? `-${money(tender.appliedCents)}` : money(0),
    remaining_balance_cents: balance - tender.appliedCents, remaining_balance_text: money(balance - tender.appliedCents),
    error: tender.applied ? null : tender.error,
    ...(tender.taxText ? { tax_text: tender.taxText } : {}),
    ...(tender.applied ? {} : { reason: tender.reason }),
  };
}

/**
 * How a card charge of an order paid partly by gift card divides: the gift card pays the sale first, then what bringing or sending
 * the order costs (its fee, then the charges of single big items), then the tax, then the tip. Pantopus's percent is taken on the sale
 * the buyer's card pays, and only on that (the business paid its rate on the gift card's money when the gift card was sold, and gets it
 * back for everything but the sale: giftCards.returnFee). Answers { saleCents, feeCents, chargesCents, taxCents, tipCents }, whose sum
 * is what the card is charged. Fee and charges are zero for every pickup.
 * Where Pantopus collects the tax, a gift card never pays it (cardTaxOf), so the tip comes before it.
 */
function cardShare(order) {
  let gift = order.gift_card_applied_cents || 0;
  const take = (cents) => {
    const paid = Math.min(gift, cents);
    gift -= paid;
    return cents - paid;
  };
  const saleCents = take(order.subtotal_cents - (order.discount_cents || 0));
  const feeCents = take(order.fulfillment_fee_cents || 0);
  const chargesCents = take(order.item_charges_cents || 0);
  const tipFirst = cardTaxOf(order.tax_terms, order.tax_cents) > 0 ? take(order.tip_cents || 0) : null;
  const taxCents = take(order.tax_cents || 0);
  const tipCents = tipFirst ?? take(order.tip_cents || 0);
  return { saleCents, feeCents, chargesCents, taxCents, tipCents };
}

/** Whether an order's card payment holds tax for Pantopus beside a gift card: then a part given back goes to the card first (cardPartOf). */
const holdsTaxBesideGift = (order, payment) => Boolean(payment) && order.gift_card_applied_cents > 0 && payment.metadata?.tax_collected_by === 'pantopus';

/**
 * How much of `cents` that go back goes to the buyer's own card, on an order whose tax Pantopus holds beside a gift card (holdsTaxBesideGift).
 * Each part of the order goes back to the card that paid it, and its tax always to the buyer's own card, in the order shared.heldOrderTax
 * reads the card's payment by: the goods the card paid, the goods the gift card paid, what bringing or sending cost the same way, the
 * tip. What went back already counts, so many small parts come to the same as one. `giftLeft`: what the gift card can still take.
 */
function cardPartOf(order, payment, giftBack, giftLeft, cents) {
  const share = cardShare(order);
  const meta = payment.metadata;
  const parts = [];
  const add = (onCard, whole, wholeTax) => {
    const tax = whole > 0 ? Math.round((onCard * wholeTax) / whole) : 0;
    parts.push([0, onCard + tax], [whole - onCard, wholeTax - tax]);
  };
  add(share.saleCents, meta.taxed_goods_cents, meta.goods_tax_cents);
  add(share.feeCents + share.chargesCents, meta.taxed_fulfillment_cents, meta.fulfillment_tax_cents);
  // The tip the gift card paid isn't the one the card paid, which stays with the shop until all of it goes back.
  parts.push([(order.tip_cents || 0) - share.tipCents, 0], [0, share.tipCents]);
  const before = payment.refunded_amount || 0;
  let gone = before + giftBack + cents;
  let onCard = 0;
  for (const [gift, card] of parts) {
    const back = Math.min(gone, gift + card);
    onCard += back - (gift + card > 0 ? Math.round((back * gift) / (gift + card)) : 0);
    gone -= back;
  }
  const part = Math.min(cents, Math.max(0, onCard - before), payment.amount_total - before);
  return Math.max(part, cents - giftLeft);
}

const PARTS = ['sale', 'fee', 'charges', 'tax', 'tip'];

/**
 * What went back of each part of an order, in cents: { sale, fee, charges, tax, tip }. The one rule for it: money back comes off the goods
 * the card or the gift card paid for first, then off the fee and the charges of bringing or sending it, then the tax, and the tip last. Free delivery stays free: what an
 * order was priced with is never priced again. Told apart for the card and the gift card, as each gets back only what it paid.
 */
function backOf(order, payment, giftBack = 0) {
  const share = cardShare(order);
  const cents = { sale: order.subtotal_cents - (order.discount_cents || 0), fee: order.fulfillment_fee_cents || 0, charges: order.item_charges_cents || 0,
    tax: order.tax_cents || 0, tip: order.tip_cents || 0 };
  // Where Pantopus holds the tax, a part takes its own tax along.
  const held = payment ? shared.heldOrderParts(payment) : null;
  if (held) {
    const { goodsBack: sale, sentBack, taxBack: tax, tipBack: tip } = held;
    const fee = Math.min(sentBack, share.feeCents);
    const gift = backOf(order, null, giftBack);
    return { sale: sale + gift.sale, fee: fee + gift.fee, charges: sentBack - fee + gift.charges, tax: tax + gift.tax, tip: tip + gift.tip };
  }
  let onCard = payment?.refunded_amount || 0;
  let onGift = giftBack;
  return Object.fromEntries(PARTS.map((part) => {
    const byCard = share[`${part}Cents`];
    const [card, gift] = [Math.min(onCard, byCard), Math.min(onGift, cents[part] - byCard)];
    onCard -= card;
    onGift -= gift;
    return [part, card + gift];
  }));
}

/**
 * What a card and a gift card paid of an order's goods, and what is left of it: { card, gift }, each { paid, left } in cents.
 * A part given back comes off the goods and never takes the tax, the tip or what it cost to bring or send it back while there are goods
 * left (businessMoney/refunds.repricedShare, statementPart, backOf).
 * `payment` is the order's settled card payment, or null.
 */
function goodsOf(order, payment, giftBack = 0) {
  const { saleCents, feeCents, chargesCents, taxCents, tipCents } = cardShare(order);
  const applied = order.gift_card_applied_cents || 0;
  const giftSale = order.subtotal_cents - (order.discount_cents || 0) - saleCents;
  const held = payment && payment.payment_status !== 'refunded_full' ? shared.heldOrderParts(payment) : null;
  const cardLeft = !payment || payment.payment_status === 'refunded_full' ? 0 : held ? saleCents - held.goodsBack
    : payment.amount_total - (payment.refunded_amount || 0) - feeCents - chargesCents - taxCents - tipCents;
  return {
    card: { paid: payment ? saleCents : 0, left: Math.max(0, Math.min(saleCents, cardLeft)) },
    gift: { paid: giftSale, left: giftBack >= applied ? 0 : Math.max(0, giftSale - giftBack) },
  };
}

/**
 * An amount shared out over parts by their weight, whole cents that add up to exactly that amount: up to each part, what the weights so far come
 * to, rounded, less what the parts before it have. The same parts in the same order always get the same cents. No part gets more
 * than its weight while the amount is no more than all of them. Without any weight the last part has it all.
 */
function shareOut(cents, weights) {
  const whole = weights.reduce((sum, weight) => sum + weight, 0);
  let [upTo, given] = [0, 0];
  return weights.map((weight, i) => {
    upTo += weight;
    const until = i === weights.length - 1 ? cents : whole > 0 ? Math.round((cents * upTo) / whole) : 0;
    const part = until - given;
    given = until;
    return part;
  });
}

// The bank has decided: what it took is in `refunded_amount`.
const DECIDED = new Set(['won', 'lost', 'warning_closed', 'charge_refunded', 'prevented']);
/** Whether nobody can say yet what stays of a payment: a dispute that is open (its status may still say captured or paid out), one the statement holds, or a refund on its way. */
const isUnsettled = (payment) => Boolean(payment) && (['disputed', 'refund_pending'].includes(payment.payment_status) || Boolean(payment.dispute_id && !DECIDED.has(payment.dispute_status))
  || require('../businessStatement').lineOf(payment).bucket === 'disputed_held');

// ── Checkout: placing ────────────────────────────────────────

/** What create refuses before anything is placed: a reward or a gift card the buyer asked for that can't be used. */
function assertUsable(priced) {
  if (priced.loyalty?.asked && !priced.loyalty.applied) {
    throw fail(409, 'LOYALTY_REWARD_UNAVAILABLE', priced.loyalty.error || "You don't have a reward to use yet.", { details: { reason: priced.loyalty.reason } });
  }
  const tender = priced.giftCard;
  if (tender && !tender.applied) {
    if (tender.reason === 'rate_limited') throw fail(429, 'RATE_LIMITED', tender.error);
    throw fail(409, 'GIFT_CARD_INVALID', tender.error, { details: { reason: tender.reason } });
  }
}

/**
 * Whether the same request, sent again, asks for the same reward and gift card as the order it made. An order that
 * stopped before its columns were written carries neither yet and may still be given both (attach): the gift card it
 * names, and a reward only when the order was priced with one (a discount with no coupon behind it), so a reward is
 * never spent on an order at its whole price, nor beside a coupon.
 */
function sameAsk(order, body) {
  const unwritten = order.status === 'pending_payment' && !order.payment_id;
  const rewarded = order.loyalty_reward_applied || (unwritten && order.discount_cents > 0 && !order.coupon_redemption_id);
  if ((body?.apply_loyalty_reward === true) !== rewarded) return false;
  const gift = sentGiftCard(body);
  if (order.gift_card_id ? !gift : gift && !unwritten) return false;
  // Shown another amount to pay than this order's: not the request that made it.
  const seen = body?.expected_amount_due_cents;
  return !(order.gift_card_id && seen !== undefined && seen !== null && Number(seen) !== dueOf(order));
}

/**
 * Refuses a checkout whose card would be charged another amount than the buyer was last shown
 * (`expected_amount_due_cents`, when sent), because the gift card now pays less or more. A total that changed is
 * refused as that (PRICE_CHANGED), not here.
 */
function assertDueSeen(body, { giftCard, totalCents }) {
  const seen = body?.expected_amount_due_cents;
  if (!giftCard?.applied || seen === undefined || seen === null) return;
  const total = body.expected_total_cents;
  if (total !== undefined && total !== null && Number(total) !== totalCents) return;
  const due = totalCents - giftCard.appliedCents;
  if (Number(seen) !== due) throw balanceChanged(giftCard.card.balance_cents, due);
}

/**
 * Whether the gift card a repeated request names is the one its order already carries. A request id sent again with
 * another card is another order, and is refused as one (never held on a second card).
 */
async function sameCard(order, body) {
  if (!order.gift_card_id) return true;
  if (body.gift_card_id) return String(body.gift_card_id).toLowerCase() === String(order.gift_card_id).toLowerCase();
  try {
    const code = giftCards.normalizeCode(body.gift_card_code);
    const card = code ? await giftCards.cardByCode(code) : null;
    return Boolean(card) && card.id === order.gift_card_id;
  } catch (err) {
    return false;
  }
}

const moved = () => fail(409, 'ORDER_ALREADY_CLOSED', 'This order has already moved on.', { keepOrder: true });
const reused = (order) => fail(409, 'ORDER_REQUEST_REUSED', 'This order was already started with a different bag. Start again.',
  { details: { order_id: order.id }, keepOrder: true });

/**
 * Writes an order's reward and gift card on it, while it is still waiting for its card and carries neither yet. When
 * another try of the same request wrote them first, the order is answered as that one left it.
 */
async function writeColumns(order, patch) {
  const unread = () => fail(503, 'UNAVAILABLE', "We couldn't place this order. Please try again.");
  let write = supabaseAdmin.from('BusinessOrder').update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', order.id).eq('status', 'pending_payment').is('payment_id', null);
  if (patch.gift_card_id) write = write.is('gift_card_id', null);
  if (patch.loyalty_reward_applied) write = write.eq('loyalty_reward_applied', false);
  const { data, error } = await write.select('*').maybeSingle();
  if (error) throw unread();
  if (data) return data;
  const { data: now, error: readError } = await supabaseAdmin.from('BusinessOrder').select('*').eq('id', order.id).maybeSingle();
  if (readError) throw unread();
  if (!now || RELEASED.includes(now.status)) throw moved();
  const same = (!patch.loyalty_reward_applied || now.loyalty_reward_applied)
    && (!patch.gift_card_id || (now.gift_card_id === patch.gift_card_id && now.gift_card_applied_cents === patch.gift_card_applied_cents));
  if (!same) throw reused(now);
  // Perhaps already sent to the business by that other try: it is answered as it stands.
  return now;
}

/**
 * Gives a just-placed card order its reward and its gift card (steps 1 and 2 above). `priced` is pricing.price's
 * answer for this same bag. Answers the order as it now stands. Throws when the reward or the balance is no longer
 * there: the caller ends the order, and settleClosed gives back whatever was taken. An error with `keepOrder` says the
 * order is another request's to finish, and is left alone.
 * Safe to run again for the same order: what its columns already say is what is taken, once.
 */
async function attach(order, priced, { viewer }) {
  let now = order;
  if (now.payment_mode !== 'prepaid') return now;
  const wantsReward = Boolean(priced.loyalty?.applied);
  const tender = priced.giftCard?.applied ? priced.giftCard : null;
  // A discount with no coupon behind it is a reward, or nothing an order may carry: one that was priced with a reward
  // but never marked so (it stopped right after it was placed) is not let through on the say-so of a later request.
  if (now.discount_cents > 0 && !now.coupon_redemption_id && !now.loyalty_reward_applied && !wantsReward) throw reused(now);
  const patch = {};
  if (wantsReward && !now.loyalty_reward_applied) patch.loyalty_reward_applied = true;
  if (tender && !now.gift_card_id) Object.assign(patch, { gift_card_id: tender.card.id, gift_card_applied_cents: tender.appliedCents });
  if (Object.keys(patch).length) now = await writeColumns(now, patch);
  if (now.loyalty_reward_applied) {
    const taken = await loyalty.consume({ businessUserId: now.business_user_id, userId: now.customer_user_id || viewer?.id, orderId: now.id });
    if (!taken.ok) {
      if (taken.reason === 'unavailable') throw fail(503, 'UNAVAILABLE', "We couldn't check your reward. Please try again.");
      // The order ended (and gave back what it held) while this checkout was still on its way: nothing is taken for it.
      if (taken.reason === 'order_ended') throw moved();
      throw fail(409, 'LOYALTY_REWARD_UNAVAILABLE', "You don't have a reward to use right now.", { details: { reason: 'no_reward' } });
    }
  }
  if (now.gift_card_id && now.gift_card_applied_cents > 0) {
    // Read again right before the hold: a dispute that came in since the bag was priced stops it here.
    const card = await giftCards.readCard(now.gift_card_id).catch(() => null);
    if (!card) throw fail(503, 'UNAVAILABLE', "We couldn't check your gift card. Please try again.");
    if (await giftCards.onHold(card)) throw fail(409, 'GIFT_CARD_INVALID', "This gift card can't be used right now.", { details: { reason: 'unavailable' } });
    const held = await giftCards.ledger({
      card: { id: now.gift_card_id, business_user_id: now.business_user_id }, kind: 'hold', amountCents: now.gift_card_applied_cents,
      orderId: now.id, actorId: now.customer_user_id || null, key: `hold:${now.id}`,
    });
    if (held.ok !== true) {
      logger.info('orderTender.hold_refused', { orderId: now.id, error: held.error });
      if (held.error === 'INSUFFICIENT_BALANCE') throw balanceChanged(held.balance_cents);
      // As for the reward: an order that already ended holds nothing more (the function refuses the hold).
      if (held.error === 'ORDER_CLOSED') throw moved();
      throw fail(409, 'GIFT_CARD_INVALID', giftCards.NOT_FOUND_HERE, { details: { reason: 'not_found' } });
    }
  }
  return now;
}

/** The gift card pays less than the buyer was shown: nothing is charged in its place without their say. */
function balanceChanged(balanceCents, dueCents = null) {
  const balance = Number.isSafeInteger(balanceCents) ? balanceCents : 0;
  return fail(409, 'GIFT_CARD_BALANCE_CHANGED', "This gift card's balance just changed. Check your bag and order again.", {
    details: { balance_cents: balance, balance_text: money(balance), ...(dueCents === null ? {} : { amount_due_cents: dueCents, amount_due_text: money(dueCents) }) } });
}

// ── The order's life ─────────────────────────────────────────

const cardOf = (order) => ({ id: order.gift_card_id, business_user_id: order.business_user_id });

/** The order was accepted: what it holds on its gift card is spent. Once; safe to repeat. Answers whether it is settled. */
async function capture(order) {
  if (!order.gift_card_id || !(order.gift_card_applied_cents > 0)) return true;
  try {
    const taken = await giftCards.ledger({ card: cardOf(order), kind: 'capture', amountCents: null, orderId: order.id, key: `capture:${order.id}` });
    if (taken.ok === true) {
      await giftCards.returnFee(order.gift_card_id);
      // Not waited for: nobody's Accept is held up by a notice. It never throws; a rejection couldn't escape either.
      void require('./giftCardReminder').afterSpending(order).catch((err) => logger.warn('giftCards.low_not_told', { orderId: order.id, error: err?.message }));
    }
    if (taken.ok === true || taken.error === 'ORDER_ALREADY_CAPTURED') return true;
    logger.error('orderTender.capture_refused', { orderId: order.id, error: taken.error });
    return false;
  } catch (err) {
    logger.warn('orderTender.capture_later', { orderId: order.id, error: err.message });
    return false;
  }
}

/** What each order got back onto its gift card so far: order id → cents. Orders with none are left out. */
async function refundedOf(orders) {
  const ids = orders.filter((o) => o.gift_card_id && o.gift_card_applied_cents > 0).map((o) => o.id);
  const out = new Map();
  if (!ids.length) return out;
  const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('BusinessGiftCardLedger').select('order_id, amount_cents')
    .in('order_id', some).eq('entry_kind', 'refund_credit'));
  for (const row of rows) out.set(row.order_id, (out.get(row.order_id) || 0) + row.amount_cents);
  return out;
}

/**
 * Whether the gift card that paid part of this order was voided since (its own purchase went back to its buyer): nothing
 * can be put back on it, and nothing is owed to it. Never throws: unread is no.
 */
async function cardVoided(order) {
  if (!order.gift_card_id || !(order.gift_card_applied_cents > 0)) return false;
  try {
    return (await giftCards.readCard(order.gift_card_id))?.status === 'voided';
  } catch (err) {
    return false;
  }
}

/**
 * Whether an order can't be paid by its gift card any more: the card ended, or its purchase went back to its buyer or is
 * disputed (giftCards.onHold). Throws when that can't be read.
 */
async function cardEnded(order) {
  if (!order.gift_card_id || !(order.gift_card_applied_cents > 0)) return false;
  const card = await giftCards.readCard(order.gift_card_id);
  return Boolean(card) && (card.status === 'voided' || await giftCards.onHold(card));
}

/**
 * Puts `amountCents` of a captured order's tender back on its gift card (null: all that is left to give back), under
 * `key` (a repeat of the key is the same credit). Answers { ok: true, creditedCents } or { ok: false, reason }.
 */
async function creditBack(order, amountCents, key, { actorId = null } = {}) {
  if (!order.gift_card_id || !(order.gift_card_applied_cents > 0)) return { ok: true, creditedCents: 0 };
  // Money still only held (an accept whose capture step never ran) is taken first: a credit follows a capture.
  if (!(await capture(order))) return { ok: false, reason: 'unavailable' };
  const { data: earlier, error } = await supabaseAdmin.from('BusinessGiftCardLedger').select('amount_cents, entry_kind')
    .eq('gift_card_id', order.gift_card_id).eq('idempotency_key', key).maybeSingle();
  if (error) return { ok: false, reason: 'unavailable' };
  if (earlier) return earlier.entry_kind === 'refund_credit' ? { ok: true, creditedCents: earlier.amount_cents } : { ok: false, reason: 'unavailable' };
  let amount = amountCents;
  if (amount === null) {
    amount = order.gift_card_applied_cents - ((await refundedOf([order])).get(order.id) || 0);
    if (amount <= 0) return { ok: true, creditedCents: 0 };
  }
  const credited = await giftCards.ledger({ card: cardOf(order), kind: 'refund_credit', amountCents: amount, orderId: order.id, actorId, key });
  if (credited.ok === true) return { ok: true, creditedCents: amount };
  logger.warn('orderTender.credit_refused', { orderId: order.id, error: credited.error });
  return { ok: false, reason: credited.error === 'CARD_VOIDED' ? 'card_voided' : 'unavailable' };
}

/**
 * An order that ended unfulfilled (declined, cancelled, expired) gives back what it took: its reward, its gift card's
 * hold, or, when the tender was already taken (accepted, then cancelled), the tender itself; and a stamp it earned.
 * Any number of times, each thing once. Answers true when nothing is left to give back. Never throws.
 */
const settleClosed = async (order) => (await settleClosedParts(order)).done;

/** The same, telling them apart: { done, giftBack: whether its gift card money is back, reward: see closedReward }. Never throws. */
async function settleClosedParts(order) {
  if (!order || !RELEASED.includes(order.status) || order.payment_mode !== 'prepaid') return { done: true, giftBack: true, reward: null };
  const giftBack = await closedGift(order);
  const reward = await closedReward(order);
  return { done: giftBack && [null, 'back', 'ran_out'].includes(reward), giftBack, reward };
}

/** Of these ended orders that were never accepted, those whose gift card still holds its part. Throws when it can't be read. */
async function stillHeld(orders) {
  const mine = orders.filter((order) => !order.accepted_at && order.gift_card_id && order.gift_card_applied_cents > 0);
  if (!mine.length) return new Set();
  const rows = await shared.readByIds(mine.map((order) => order.id), (some) => supabaseAdmin.from('BusinessGiftCardLedger').select('order_id, entry_kind')
    .in('order_id', some).in('entry_kind', ['hold', 'release']));
  const has = (order, kind) => rows.some((row) => row.order_id === order.id && row.entry_kind === kind);
  return new Set(mine.filter((order) => has(order, 'hold') && !has(order, 'release')).map((order) => order.id));
}

/** Its gift card's part. Answers whether nothing of it is left to give back. Never throws. */
async function closedGift(order) {
  let done = true;
  try {
    if (order.accepted_at) {
      // Accepted, so its gift card's part was spent (or is about to be: creditBack takes it first): it is refunded.
      // A voided card's own purchase went back to its buyer: there is nothing left to give back to it.
      const back = await creditBack(order, null, `refund:closed:${order.id}`);
      done = (back.ok || back.reason === 'card_voided') && done;
    } else if (order.gift_card_id && order.gift_card_applied_cents > 0) {
      const freed = await giftCards.ledger({ card: cardOf(order), kind: 'release', amountCents: null, orderId: order.id, key: `release:${order.id}` });
      if (freed.ok !== true && !['NOTHING_HELD', 'CARD_VOIDED'].includes(freed.error)) {
        logger.error('orderTender.release_refused', { orderId: order.id, error: freed.error });
        done = false;
      }
      await giftCards.voidIfRefunded(order.gift_card_id);
    }
  } catch (err) {
    logger.warn('orderTender.closed_order_unsettled', { orderId: order.id, error: err.message });
    return false;
  }
  return done;
}

/**
 * The punch card's part of an order that ended: the stamp it earned goes (accepted, then called off: all of its money went back), then its
 * reward comes back. In that order: a stamp taken afterwards could turn the reward that just came back into progress. Answers what is known of
 * the reward: null (it used none, or was never sent, which nobody is told), "back", "ran_out" (back, and too old to be used), "unknown" (the
 * punch card doesn't show it any more, so nothing was given back) or "later" (it has to be asked again; without a reward: the stamp has).
 * Never throws.
 */
async function closedReward(order) {
  if (!order.customer_user_id) return null;
  const card = { businessUserId: order.business_user_id, userId: order.customer_user_id, orderId: order.id };
  // The card remembers it, so that the order's page can say it too.
  const lost = async () => (await loyalty.note({ businessUserId: card.businessUserId, userId: card.userId, ref: loyalty.lostRef(order.id) }) ? 'unknown' : 'later');
  const takeStamp = async () => !order.accepted_at || loyalty.reverse({ businessUserId: card.businessUserId, userId: card.userId, sourceRef: `order:${order.id}` });
  if (!order.loyalty_reward_applied) return await takeStamp() ? null : 'later';
  // Never sent: its reward may not even have been taken. This also sees to it that none is taken for it from now on.
  if (!order.placed_at) return await loyalty.restore(card) ? null : 'later';
  for (let tries = 0; tries < 3; tries += 1) {
    try {
      const reward = await loyalty.rewardOfOrder(card);
      if (!reward) return await takeStamp() ? await lost() : 'later';
      if (reward.open && !await takeStamp()) continue;
      if (reward.state !== 'back') {
        const done = await loyalty.giveBack(card);
        if (done === 'none') return await lost();
        // Asked again, or given back by somebody else just now: the card is read once more.
        if (done !== 'restored') continue;
      }
      // A stamp that could still come is kept off, unless that entry would push out the reward's own.
      if (!reward.stamped && !(reward.first && reward.full) && !await takeStamp()) return 'later';
      return reward.over ? 'ran_out' : 'back';
    } catch (err) {
      logger.warn('orderTender.closed_reward_later', { orderId: order.id, error: err.message });
    }
  }
  return 'later';
}

/**
 * After an accept: the sale is credited to the buyer's punch card, then the tender is taken. In that order, so the
 * capture is the mark that both are done: an order whose stamp could not be credited keeps its hold, and sweepAccepted
 * finds it and asks for both again (`captureAnyway`: a stamp that can't be credited holds the gift card's part up no
 * longer). Never throws.
 */
async function afterAccepted(order, { captureAnyway = false } = {}) {
  if (order.payment_mode !== 'prepaid') return;
  const credited = !order.customer_user_id || await loyalty.credit({
    businessUserId: order.business_user_id, userId: order.customer_user_id, sourceRef: `order:${order.id}`,
    saleCents: order.subtotal_cents - (order.discount_cents || 0),
  });
  if (credited || captureAnyway) await capture(order);
}

/**
 * All of an order's money went back (its card's part in full, and its gift card's): the stamp it earned is taken back. `payment`: the
 * card's, as it is now. Answers false when it has to be asked again. Never throws.
 */
async function afterFullRefund(order, payment = null) {
  if (!order?.customer_user_id) return true;
  // The bank took the rest: only the refunds that were made count.
  if (payment?.dispute_status === 'lost') return afterSomeRefund(order);
  return loyalty.reverse({ businessUserId: order.business_user_id, userId: order.customer_user_id, sourceRef: `order:${order.id}` });
}

/**
 * Some of an order's money went back, to the card or the gift card. A part: on a punch card that counts dollars, the order counts
 * for what is left of its sale: a part comes off the goods first (backOf). All of it: what the order earned is taken back, on every card. Both totals are read here, after
 * the refund was saved, so of two at once the later sees both. Any number of times. Answers true when it is
 * settled, "open" when the punch card doesn't show the sale (not yet, or no more: it keeps its newest 200 entries), which nothing here
 * takes for settled, and false when it failed. Never throws.
 */
async function afterSomeRefund(order) {
  if (!order?.customer_user_id || !order.accepted_at || order.payment_mode !== 'prepaid') return true;
  try {
    const [payment, gift] = await Promise.all([
      order.payment_id ? supabaseAdmin.from('Payment').select('id, amount_total, refunded_amount, tip_cents, payment_status, sold_type, metadata').eq('id', order.payment_id).maybeSingle() : { data: null },
      refundedOf([order]),
    ]);
    if (payment.error) throw new Error(payment.error.message);
    // Only a payment of this very order: never another one's money.
    const own = require('../businessMoney/refunds').isPaymentOfOrder(payment.data, order) ? payment.data : null;
    const giftPaid = order.gift_card_id ? order.gift_card_applied_cents || 0 : 0;
    const giftBack = gift.get(order.id) || 0;
    if (!((own?.refunded_amount || 0) + giftBack > 0)) return true;
    // What went back before this counted stays earned, also when more goes back now (loyalty.refundsCountFrom).
    const made = await loyalty.refundsMade({ paymentId: own?.id, orderId: order.id });
    if (!(made.since > 0)) return true;
    // A gift card that was voided can take nothing back (as in orders.refundWithGiftCard): then the bank card's part is all of it.
    const cardAll = !order.payment_id || Boolean(own && made.card >= own.amount_total);
    // Not `cardVoided`, which takes a card it can't read for one that stands: here that is asked again.
    const all = cardAll && (giftBack >= giftPaid || (await giftCards.readCard(order.gift_card_id))?.status === 'voided');
    const said = await loyalty.lower({ businessUserId: order.business_user_id, userId: order.customer_user_id, sourceRef: `order:${order.id}`,
      saleCents: all ? 0 : Math.max(0, order.subtotal_cents - (order.discount_cents || 0) - Math.min(made.since, backOf(order, own, giftBack).sale)) });
    // A card that counts orders keeps its stamp until all of the money is back.
    if (all && said?.reason === 'COUNTS_ORDERS') return await afterFullRefund(order);
    return said?.reason === 'NOT_CREDITED' ? 'open' : Boolean(said);
  } catch (err) {
    logger.warn('orderTender.part_refund_later', { orderId: order.id, error: err.message });
    return false;
  }
}

/**
 * Somebody said that this order was picked up: with the customer's code, or, for an order without one, with the shop's own tap, which
 * leaves who it was. One that the clock closed names nobody ("unconfirmed" where it had a code): completed, but not known to be
 * collected, and nothing here calls it picked up.
 */
const wasPickedUp = (order) => order.status === 'completed' && order.pickup_proof !== 'unconfirmed'
  && (order.pickup_proof === 'code' || Boolean(order.handed_over_by_user_id));

/**
 * Whether a refund of all of this order may give back the punch-card reward it used, if the shop chooses so: once the order is over,
 * picked up or closed by the clock with nobody's word. Until then a refund of all of it cancels it, and the reward comes back by itself.
 */
const rewardMayComeBack = (order) => order.loyalty_reward_applied === true && order.status === 'completed' && Boolean(order.customer_user_id);

/**
 * All of an order's money went back after it was over, and the shop chose to give the reward it used back too. Any number of times;
 * it comes back once. Never throws. Answers what is known:
 *   back     it is back on the card: the database said so, for this very order
 *   stays    it stays used: it has run out, or this isn't such an order
 *   unknown  the card doesn't show this order's reward any more (loyalty.knownOf). None is given back, nobody is told that one is,
 *            and it is never settled: it stays open
 *   unsure   the same, and an earlier try, or somebody else's at the same moment, may have given it back
 *   later    it couldn't be read or done, and has to be asked again
 * The order's own stamp is taken back first, as doing that afterwards could take the reward along. Where the card doesn't have it, taking it
 * back leaves an entry that keeps a late one off, and could push the reward's own out: that comes last, and not where it would.
 */
async function giveRewardBack(order) {
  if (!rewardMayComeBack(order)) return 'stays';
  const card = { businessUserId: order.business_user_id, userId: order.customer_user_id, orderId: order.id };
  // Where the bank took part of the money in a dispute, the sale still counts for that part. (Not on the card yet is no reason to wait here.)
  let byDispute = false;
  const takeStamp = async () => {
    if (!byDispute) return loyalty.reverse({ businessUserId: card.businessUserId, userId: card.userId, sourceRef: `order:${order.id}` });
    await afterSomeRefund(order);
    return true;
  };
  // Back, once a stamp that could still come is kept off too.
  const isBack = async (known) => (known.stamped ? !known.open || await takeStamp() : !stampMayCome(order) || (known.first && known.full) || await takeStamp());
  // What an earlier try here did: gave it back (`given`), or may have (`lost`).
  let given = false;
  let lost = false;
  const notThere = () => (given ? 'back' : lost ? 'unsure' : 'unknown');
  for (let tries = 0; tries < 3; tries += 1) {
    try {
      byDispute = await lostInDispute(order);
      const reward = await loyalty.rewardOfOrder(card);
      if (!reward) return notThere();
      if (reward.state === 'ran_out') {
        // For good, also when a later sale gives the card's rewards new time.
        if (reward.kept || await loyalty.note({ businessUserId: card.businessUserId, userId: card.userId, ref: loyalty.keptRef(order.id) })) return 'stays';
        continue;
      }
      if (reward.state === 'back') {
        given = true;
        if (await isBack(reward)) return 'back';
        continue;
      }
      if (reward.stamped && !await takeStamp()) continue;
      const done = await loyalty.giveBack(card);
      // Its entry dropped out just now, before it could be given back.
      if (done === 'none') return notThere();
      if (done === null) {
        lost = true;
        continue;
      }
      if (done === 'restored') given = true;
      // Looked at once more. After "restored" its entry may be gone already: other sales came in between, and the database's word stands. After
      // "already" it may not: that is also what it says of an entry somebody else left because there was none to give back.
      const now = await loyalty.rewardOfOrder(card);
      if (!now) return given ? 'back' : 'unsure';
      if (now.state === 'back') given = true;
      if (now.state === 'back' && await isBack(now)) return 'back';
    } catch (err) {
      logger.warn('orderTender.reward_back_later', { orderId: order.id, error: err.message });
    }
  }
  return 'later';
}

/** Whether the bank took money of this order in a dispute the shop lost. Throws when it can't be read. */
const lostInDispute = async (order) => Boolean(order.payment_id) && (await require('./orderPayments').readPayment(order.payment_id))?.dispute_status === 'lost';

/** Whether a sale could still reach the punch card by itself: sweepStamps credits an order for a day after its accept. */
const stampMayCome = (order) => Date.parse(order.accepted_at) > Date.now() - 2 * DAY_MS;

/**
 * The stamp of an order whose reward isn't known, taken back where it is there or could still come. An entry for each old refund would push
 * out what other orders' rewards are known by. Answers false when it has to be asked again. Never throws.
 */
async function takeKnownStamp(order, { orCome = true, payment = null } = {}) {
  if (!order.customer_user_id) return true;
  try {
    if (!payment && await lostInDispute(order)) return await afterSomeRefund(order);
    if ((orCome && stampMayCome(order)) || await loyalty.isNoted({ businessUserId: order.business_user_id, userId: order.customer_user_id, refs: [`order:${order.id}`] })) return await afterFullRefund(order, payment);
    return true;
  } catch (err) {
    logger.warn('orderTender.stamp_back_later', { orderId: order.id, error: err.message });
    return false;
  }
}

/** The reward and the stamp the order earned, which goes whatever becomes of the reward. Answers as giveRewardBack. */
async function afterRefundWithReward(order) {
  const given = await giveRewardBack(order);
  // While it has to be asked again, nothing is written that could push the reward's entry out.
  if (given === 'back' || given === 'later') return given;
  return await takeKnownStamp(order) ? given : 'later';
}

/** "Your $5 reward is back on your punch card." once it is known to be, else nothing. `given`: what is known already. Never throws. */
async function rewardBackWords(order, given = null) {
  if (!rewardMayComeBack(order) || (given !== null && given !== 'back')) return '';
  const reward = await loyalty.rewardOfOrder({ businessUserId: order.business_user_id, userId: order.customer_user_id, orderId: order.id }).catch(() => null);
  return reward?.state === 'back' ? `Your ${reward.name} reward is back on your punch card.` : '';
}

// What this process knows of ended orders: those with nothing left to give back (never asked about again), how often
// each other one has failed in a row, and those a person was told about.
const settled = new Set();
const failures = new Map();
const told = new Set();
const UNSETTLED_ALERT_MS = 60 * 60 * 1000;
const UNSETTLED_ALERT_TRIES = 3;
// The most one run takes: a gift card whose row can't be had costs each of its orders a long wait, and the sweeper has
// other orders to see to.
const SWEEP_MS = 20 * 1000;

/** An order that ended an hour ago still keeps its buyer's reward or gift-card money: a person is told, once an order. */
async function alertUnsettled(order) {
  if (told.has(order.id)) return;
  if (told.size > 20000) told.clear();
  told.add(order.id);
  const { sendAlert, SEVERITY } = require('../alertingService');
  await sendAlert({
    severity: SEVERITY.CRITICAL, title: 'Storefront order ended without giving back what it took',
    message: `Order ${order.id} ended (${order.status}) over an hour ago and its ${[order.loyalty_reward_applied ? 'punch-card reward' : null, order.gift_card_id ? 'gift card money' : null].filter(Boolean).join(' and ')} could not be given back. Settle it by hand.`,
    metadata: { orderId: order.id, giftCardId: order.gift_card_id || null, status: order.status }, dedup_key: `order-tender-unsettled:${order.id}`,
  }).catch(() => null);
}

/**
 * Orders that ended in the last day with a reward or a gift card: settled again, once each while this process runs (a
 * step that failed the first time is finished; one that went through changes nothing), those that have failed least
 * first. One that still can't be settled an hour after it ended, three runs in a row, is told to a person. Answers how
 * many were looked at.
 */
async function sweepClosed({ limit = 500 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('payment_mode', 'prepaid').in('status', RELEASED)
    .or('loyalty_reward_applied.eq.true,gift_card_id.not.is.null')
    .gte('closed_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).order('closed_at', { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  if (settled.size > 20000) settled.clear();
  if (failures.size > 20000) failures.clear();
  const tries = (order) => failures.get(order.id) || 0;
  const left = (data || []).filter((order) => !settled.has(order.id)).sort((a, b) => tries(a) - tries(b));
  const until = Date.now() + SWEEP_MS;
  let looked = 0;
  for (const order of left) {
    if (Date.now() > until) break;
    looked += 1;
    if (await settleClosed(order)) {
      settled.add(order.id);
      failures.delete(order.id);
      continue;
    }
    failures.set(order.id, tries(order) + 1);
    if (tries(order) >= UNSETTLED_ALERT_TRIES && order.closed_at && Date.parse(order.closed_at) < Date.now() - UNSETTLED_ALERT_MS) await alertUnsettled(order);
  }
  return looked;
}

/**
 * Accepted orders of the last day whose gift card still only holds its part (a step after the accept failed): the stamp
 * and the capture are asked for again, and after an hour the capture is made whatever became of the stamp. A card
 * order's own second try is its capture webhook (orderPayments.onCaptured); an order a gift card paid in full has none,
 * so it is found here. Answers how many were looked at.
 */
async function sweepAccepted({ limit = 100 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('*').eq('payment_mode', 'prepaid').not('gift_card_id', 'is', null)
    .in('status', ['accepted', 'preparing', 'ready', 'completed'])
    .gte('accepted_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).order('accepted_at', { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  if (!data?.length) return 0;
  const taken = await shared.readByIds(data.map((o) => o.id), (some) => supabaseAdmin.from('BusinessGiftCardLedger').select('order_id')
    .in('order_id', some).eq('entry_kind', 'capture'));
  const done = new Set(taken.map((row) => row.order_id));
  const left = data.filter((o) => !done.has(o.id));
  for (const order of left) await afterAccepted(order, { captureAnyway: Date.parse(order.accepted_at) < Date.now() - 60 * 60 * 1000 });
  return left.length;
}

// Orders whose sale this process knows is on the buyer's punch card (or never will be): not asked about again.
const stamped = new Set();

/**
 * Accepted card orders of the last day, of signed-in buyers, at businesses whose punch card is on: the sale is credited
 * to the buyer's card if it is not there yet. An order with no gift card has only the accept and its capture webhook to
 * credit it (sweepAccepted finds the others by their hold), and one whose card pays nothing has only the accept: a
 * credit that failed both times is made here. Asking again changes nothing (a sale is credited once, and one that was
 * taken back stays so), and each order is asked once while this process runs. Answers how many were asked.
 */
async function sweepStamps({ limit = 500 } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessOrder').select('id, business_user_id, customer_user_id, subtotal_cents, discount_cents, accepted_at')
    .eq('payment_mode', 'prepaid').not('customer_user_id', 'is', null).in('status', ['accepted', 'preparing', 'ready', 'completed'])
    .gte('accepted_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).order('accepted_at', { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  if (stamped.size > 20000) stamped.clear();
  const open = (data || []).filter((order) => !stamped.has(order.id));
  if (!open.length) return 0;
  const programs = await shared.readByIds(open.map((o) => o.business_user_id), (some) => supabaseAdmin.from('BusinessLoyaltyProgram')
    .select('business_user_id, min_order_cents, updated_at').in('business_user_id', some).eq('is_active', true));
  const programOf = new Map(programs.map((p) => [p.business_user_id, p]));
  const until = Date.now() + SWEEP_MS;
  let asked = 0;
  for (const order of open) {
    const saleCents = order.subtotal_cents - (order.discount_cents || 0);
    // No punch card that is on, or a sale under its smallest: nothing to credit. Nor when the punch card was turned on
    // or changed after the accept: the order is credited as the card stood then, which only the accept's own try knew.
    const program = programOf.get(order.business_user_id);
    if (!program || saleCents < program.min_order_cents || Date.parse(program.updated_at) > Date.parse(order.accepted_at)) continue;
    if (Date.now() > until) break;
    asked += 1;
    if (await loyalty.credit({ businessUserId: order.business_user_id, userId: order.customer_user_id, sourceRef: `order:${order.id}`, saleCents })) stamped.add(order.id);
  }
  return asked;
}

// How far back finished refunds are looked at again: the last day with every run, and once an hour, and as the process starts, long
// enough for days on which no run came.
const DAY_MS = 24 * 60 * 60 * 1000;
const LONG_LOOK_MS = 35 * DAY_MS;
// Refunds this process knows were followed on the punch card: not asked about again.
const partsSettled = new Set();
// And those to ask again, not before when, each time after twice as long: one that keeps failing, or whose sale the punch card doesn't
// show, stays open and never takes the others' time.
const partsAskAt = new Map();
const ASK_LATER_MS = 10 * 60 * 1000;
const ASK_LATEST_MS = 6 * 60 * 60 * 1000;
let partsLongLookAt = 0;

/**
 * Orders, counter and pay-link payments some money went back on: what they count for is asked for again (a step after the refund
 * failed or never ran, or the refund came before the sale was on the card). One that is right already changes nothing. Never of a
 * refund from before all this (loyalty.refundsCountFrom). `PUNCH_CARD_REFUND_SWEEP=off` stops this look alone. Answers how many
 * were asked.
 */
async function sweepRefundedSales({ now = Date.now() } = {}) {
  // Asked before anything else, so the start is kept from the first server on, also while this look is stopped.
  const from = await loyalty.refundsCountFrom();
  if (process.env.PUNCH_CARD_REFUND_SWEEP === 'off') return 0;
  const long = now - partsLongLookAt >= 60 * 60 * 1000;
  const since = new Date(Math.max(now - (long ? LONG_LOOK_MS : DAY_MS), Date.parse(from))).toISOString();
  // Before it is read: should that fail, the short look of the next minutes still runs, and the long one comes again in an hour.
  if (long) partsLongLookAt = now;
  const [gifts, cards] = await Promise.all([
    shared.readAllRows((a, b) => supabaseAdmin.from('BusinessGiftCardLedger').select('id, order_id', { count: 'exact' }).eq('entry_kind', 'refund_credit')
      .not('order_id', 'is', null).gte('created_at', since).order('id').range(a, b)),
    shared.readAllRows((a, b) => supabaseAdmin.from('Refund').select('id, payment_id', { count: 'exact' }).eq('refund_status', 'succeeded')
      .gte('refund_succeeded_at', since).order('id').range(a, b)),
  ]);
  if (partsSettled.size > 50000) partsSettled.clear();
  if (partsAskAt.size > 50000) partsAskAt.clear();
  const open = [...gifts, ...cards].filter((row) => !partsSettled.has(row.id) && !(partsAskAt.get(row.id)?.at > now));
  const read = (ids, column) => shared.readByIds(ids, (some) => supabaseAdmin.from('BusinessOrder').select('*').in(column, some));
  const found = [...await read(open.map((r) => r.order_id), 'id'), ...await read(open.map((r) => r.payment_id), 'payment_id')];
  const orders = [...new Map(found.map((order) => [order.id, order])).values()];
  const paid = await shared.readByIds(open.map((r) => r.payment_id), (some) => supabaseAdmin.from('Payment').select('*').in('id', some).eq('sold_type', 'pay_link'));
  const until = Date.now() + SWEEP_MS;
  const seen = new Set();
  // Kept at once, so a run that ends early isn't begun again from the start.
  const keep = (done, ...ids) => {
    for (const row of open.filter((r) => ids.includes(r.order_id || r.payment_id))) {
      seen.add(row.id);
      if (done === true) {
        partsSettled.add(row.id);
        partsAskAt.delete(row.id);
      } else {
        const wait = Math.min((partsAskAt.get(row.id)?.wait || ASK_LATER_MS / 2) * 2, ASK_LATEST_MS);
        partsAskAt.set(row.id, { at: now + wait, wait });
      }
    }
  };
  // The rest is asked a minute later, as far back again.
  const cutShort = () => { if (long) partsLongLookAt = 0; return asked; };
  let asked = 0;
  for (const payment of paid) {
    if (Date.now() > until) return cutShort();
    asked += 1;
    keep(await loyalty.afterPaymentRefund(payment, { kind: 'pay_link', businessUserId: payment.metadata?.business_user_id || payment.payee_id, looking: true }), payment.id);
  }
  for (const order of orders) {
    if (Date.now() > until) return cutShort();
    asked += 1;
    keep(await afterSomeRefund(order), order.id, order.payment_id);
  }
  // Every other refund is of something else.
  for (const row of open) if (!seen.has(row.id)) partsSettled.add(row.id);
  return asked;
}

let longLookAt = 0;
// Orders whose reward this process knows is settled: not asked about again.
const rewardsSettled = new Set();
// Those the card says nothing about any more: never settled, and looked at again only now and then, so they take nobody's time.
const rewardsAskAt = new Map();
const REWARD_AGAIN_MS = 60 * 60 * 1000;
// A refund this old isn't news any more: nobody is told of it.
const NEWS_MS = 7 * DAY_MS;
/** The end of the key of a gift card's refund that was all the order had left to give back, made with the choice to give its reward back. */
const WITH_REWARD = ':reward';

/** The refund that went to the gift card alone and was to give the reward back, or null: { cents, key, at }, as its notice names it. */
async function giftRefundWithReward(order) {
  if (!order.gift_card_id) return null;
  const { data, error } = await supabaseAdmin.from('BusinessGiftCardLedger').select('amount_cents, idempotency_key, created_at').eq('order_id', order.id)
    .eq('entry_kind', 'refund_credit').like('idempotency_key', `refund:${order.id}:%${WITH_REWARD}`).limit(1);
  if (error) throw new Error(error.message);
  return data?.[0] ? { cents: data[0].amount_cents, key: data[0].idempotency_key.slice(0, -WITH_REWARD.length), at: data[0].created_at } : null;
}

/**
 * Refunds that were to give a reward back, asked for again when a step after them failed or never ran. One that is back already
 * changes nothing. Answers how many were asked about.
 */
async function sweepRewardsBack({ now = Date.now() } = {}) {
  const long = now - longLookAt >= 60 * 60 * 1000;
  const since = new Date(now - (long ? LONG_LOOK_MS : DAY_MS)).toISOString();
  // Before it is read: should that fail, the short look of the next minutes still runs, and the long one comes again in an hour.
  if (long) longLookAt = now;
  const [paymentIds, gifts] = await Promise.all([
    require('../businessMoney/refunds').rewardRefundsSince(since),
    shared.readAllRows((a, b) => supabaseAdmin.from('BusinessGiftCardLedger').select('id, order_id', { count: 'exact' }).eq('entry_kind', 'refund_credit')
      .like('idempotency_key', `refund:%${WITH_REWARD}`).gte('created_at', since).order('id').range(a, b)),
  ]);
  const read = (ids, column) => shared.readByIds(ids, (some) => supabaseAdmin.from('BusinessOrder').select('*, payment:payment_id(id, payment_status, metadata)').in(column, some));
  const [byCard, byGift] = await Promise.all([read(paymentIds, 'payment_id'), read(gifts.map((row) => row.order_id), 'id')]);
  if (rewardsSettled.size > 20000) rewardsSettled.clear();
  for (const [id, at] of rewardsAskAt) if (at <= now) rewardsAskAt.delete(id);
  const until = Date.now() + SWEEP_MS;
  let asked = 0;
  for (const [order, onGift] of [...byCard.map((o) => [o, false]), ...byGift.map((o) => [o, true])]) {
    if (rewardsSettled.has(order.id) || rewardsAskAt.has(order.id)) continue;
    // The rest is asked with the next run, which looks as far back again.
    if (Date.now() > until) { if (long) longLookAt = 0; return asked; }
    asked += 1;
    // A refund of all of this order's own payment; a gift card's was made only as all of it.
    if (!onGift && !(order.payment?.payment_status === 'refunded_full' && require('../businessMoney/refunds').isPaymentOfOrder(order.payment, order))) continue;
    const given = await afterRefundWithReward(order);
    if (given === 'later') continue;
    // Stopped after the reward and before the notice: the customer is told now. (A card's refund keeps that itself, on its own row.)
    if (onGift && !await tellGiftRefund(order, given)) continue;
    if (given === 'unknown' || given === 'unsure') rewardsAskAt.set(order.id, now + REWARD_AGAIN_MS);
    else rewardsSettled.add(order.id);
  }
  return asked;
}

/**
 * The notice of a refund that went to the gift card alone and was to give the reward back: sent once for that refund, with the reward
 * where it is known to be back (`given`: giveRewardBack's answer). That it was sent is noted on the punch card, by the refund's own key: the notice itself can be deleted, and is not
 * sent again then. Answers false when it has to be asked again. Never throws.
 */
async function tellGiftRefund(order, given = null) {
  const card = { businessUserId: order.business_user_id, userId: order.customer_user_id };
  try {
    const refund = await giftRefundWithReward(order);
    if (!refund || Date.parse(refund.at) < Date.now() - NEWS_MS || await loyalty.isNoted({ ...card, refs: [loyalty.toldRef(refund.key), loyalty.toldRef(refund.key, true)] })) return true;
    const more = await rewardBackWords(order, given);
    await require('./orderEvents').giftRefunded(order, { ...refund, more });
    // Two at once send one notice (its key is unique). One that couldn't be stored isn't noted.
    if (!await require('./orderEvents').giftRefundStored(order, refund.key)) return false;
    return await loyalty.note({ ...card, ref: loyalty.toldRef(refund.key, Boolean(more)) });
  } catch (err) {
    logger.warn('orderTender.gift_refund_untold', { orderId: order.id, error: err.message });
    return false;
  }
}

// ── In words, and on the statement ───────────────────────────

/** An order's money for a notice about it: what the buyer's card pays and what a gift card pays, in cents and words. */
function partsOf(order) {
  const card = order.payment_mode === 'prepaid' ? dueOf(order) : 0;
  const gift = order.gift_card_applied_cents || 0;
  return { card, gift, cardText: money(card), giftText: money(gift), reward: order.loyalty_reward_applied === true };
}

/**
 * What gift cards paid of a business's orders in a month, for its statement: the statement's own lines are card
 * payments, and the sales tax and tips a gift card paid are in none of them. Answers { orders, paid_cents, tax_cents,
 * tips_cents }, less what went back, or null when there were none. `fulfillment_cents` is there only where a gift card paid for bringing or
 * sending an order.
 */
async function statementPart(businessUserId, { from, to }) {
  const rows = await shared.readAllRows((a, b) => supabaseAdmin.from('BusinessOrder')
    .select('id, subtotal_cents, discount_cents, tax_cents, tip_cents, fulfillment_fee_cents, item_charges_cents, tax_terms, gift_card_id, gift_card_applied_cents', { count: 'exact' })
    .eq('business_user_id', businessUserId).gt('gift_card_applied_cents', 0).in('status', ['accepted', 'preparing', 'ready', 'completed'])
    .gte('accepted_at', from).lt('accepted_at', to).order('id').range(a, b));
  if (!rows.length) return null;
  const back = await refundedOf(rows);
  const out = { orders: 0, paid_cents: 0, tax_cents: 0, tips_cents: 0 };
  let fulfillment = 0;
  for (const order of rows) {
    const returned = back.get(order.id) || 0;
    // All of it went back: a gift card paid nothing of this order in the end, so it is not one of these.
    if (returned >= order.gift_card_applied_cents) continue;
    out.orders += 1;
    out.paid_cents += order.gift_card_applied_cents - returned;
    // As for a card: a part given back never takes the tax or the tip back.
    const share = cardShare(order);
    out.tax_cents += (order.tax_cents || 0) - share.taxCents;
    out.tips_cents += (order.tip_cents || 0) - share.tipCents;
    const gone = backOf(order, null, returned);
    fulfillment += (order.fulfillment_fee_cents || 0) - share.feeCents - gone.fee + (order.item_charges_cents || 0) - share.chargesCents - gone.charges;
  }
  return out.orders > 0 ? { ...out, ...(fulfillment > 0 ? { fulfillment_cents: fulfillment } : {}) } : null;
}

module.exports = {
  cardTaxOf, holdsTaxBesideGift, cardPartOf,
  MIN_CARD_CENTS, dueOf, nothingDue, sentGiftCard, tenderFor, tenderPreview, cardShare, backOf, goodsOf, shareOut, isUnsettled, assertUsable, assertDueSeen, sameAsk, sameCard, attach, capture, refundedOf, cardEnded, cardVoided, creditBack,
  settleClosed, settleClosedParts, stillHeld, afterAccepted, afterFullRefund, afterSomeRefund, sweepRefundedSales, wasPickedUp, rewardMayComeBack, WITH_REWARD, tellGiftRefund, giveRewardBack, afterRefundWithReward, takeKnownStamp, rewardBackWords, sweepClosed, sweepAccepted, sweepStamps, sweepRewardsBack, balanceChanged, partsOf, statementPart,
};
