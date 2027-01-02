'use strict';

/**
 * Saving a card for one home, with consent, before anything is held or charged. The card form (Stripe's) is opened for a
 * SetupIntent made for that booking; the server then reads from Stripe which card was saved, never from the browser. A
 * guest's card lives on a Stripe customer made for that one booking; an account's, on its own.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const store = require('./store');
const guests = require('./guests');
const rules = require('./rules');

const { CrewDayError } = rules;
const stripe = () => require('../../stripe/getStripeClient').getStripeClient();
const stripeService = () => require('../../stripe/stripeService');

/** Whether this booking pays as a guest: it was started without an account, or its card was saved as one. */
const paysAsGuest = (booking) => Boolean(booking.card_customer_id) || !booking.household_user_id;

async function customerOf(booking) {
  return paysAsGuest(booking) ? guests.customerFor(booking) : stripeService().getOrCreateCustomer(booking.household_user_id);
}

/** POST /bookings/:id/card-setup: what the card form opens with. */
async function setup(booking) {
  const about = { crew_day_booking_id: booking.id };
  return paysAsGuest(booking) ? setupFor({ customer: await customerOf(booking), after: () => guests.customerAfter(booking) }, about) : openFor(booking.household_user_id, about);
}
/** `after`: the customer to go on with when Stripe refuses a guest's. `about`: whom the card is for. Stripe keeps it with the form, and only a card saved for the same is taken. */
async function setupFor({ customer, userId, after = null }, about) {
  let intent;
  const open = (id) => {
    customer = id;
    return stripe().setupIntents.create({ customer, usage: 'off_session', payment_method_types: ['card'], metadata: { type: 'crew_day_card', ...about } });
  };
  try {
    intent = userId ? await stripeService().withCustomer(userId, open) : await open(customer).catch(async (err) => {
      const was = customer;
      const next = after && err?.type === 'StripeInvalidRequestError' ? await after() : null;
      if (!next || next === was) throw err;
      return open(next);
    });
  } catch (err) {
    require('../../utils/logger').error('crewDay.card_setup_failed', { ...about, error: err.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't open the card form. Please try again in a moment.");
  }
  const ephemeral = await stripeService().createEphemeralKey(customer).catch(() => null);
  return { setup_intent_id: intent.id, client_secret: intent.client_secret, customer_id: customer,
    ephemeral_key: ephemeral?.secret || null, publishable_key: process.env.STRIPE_PUBLISHABLE_KEY || null };
}

const notSaved = () => new CrewDayError(422, 'PAYMENT_METHOD_INVALID', "Your card couldn't be saved. Try another card.");
/**
 * The bank's form an app sends, or null where there is none by that number. Not being able to read it says nothing about the card, and nothing was
 * asked of it: a 409 of its own, because the apps take every 5xx of a tap without a number for "nobody knows" and let nobody pay until it is known.
 */
async function formOf(id) {
  if (!/^seti_[A-Za-z0-9_]+$/.test(String(id))) return null;
  try {
    return await stripe().setupIntents.retrieve(String(id), { expand: ['payment_method'] });
  } catch (err) {
    if (err?.code === 'resource_missing' || err?.type === 'StripeInvalidRequestError') return null;
    require('../../utils/logger').error('crewDay.card_form_unread', { error: err?.message });
    throw new CrewDayError(409, 'CARD_UNREAD', "We couldn't check this card just now. Nothing new was held or charged. Try again in a moment.");
  }
}

/** The card the household chose: { payment_method_id, card_brand, card_last4 } to keep on the booking. */
async function chosen(booking, body = {}, { readRepeat = false } = {}) {
  if (body.setup_intent_id) {
    const intent = await formOf(body.setup_intent_id);
    if (!intent) throw notSaved();
    const customer = typeof intent.customer === 'string' ? intent.customer : intent.customer?.id;
    if (intent.metadata?.crew_day_booking_id !== booking.id || customer !== await customerOf(booking)
      || intent.status !== 'succeeded' || !intent.payment_method?.id) throw notSaved();
    const { card } = intent.payment_method;
    if (!card) throw notSaved();
    let walletSetup;
    // Only once wallets are on. Until then a wallet in the form is a card like any other, as it always was.
    if (readRepeat && card.wallet && body.yes && require('./switches').on('pay_wallets')) {
      walletSetup = await require('./paymentYes').walletAttempt(booking, body);
      if (!walletSetup) return { statusOnly: true };
    }
    const brand = await require('./wallets').named(card, intent, booking);
    return { payment_method_id: intent.payment_method.id, card_brand: brand, card_last4: card.last4 || null, ...(walletSetup ? { walletSetup } : {}) };
  }
  if (body.payment_method_id && booking.household_user_id && !booking.card_customer_id) {
    const saved = await store.savedCard(booking.household_user_id, String(body.payment_method_id));
    if (saved) return { payment_method_id: saved.stripe_payment_method_id, card_brand: saved.card_brand || 'card', card_last4: saved.card_last4 || null };
  }
  throw notSaved();
}

/** "Visa ending 4242" */
function label(booking) {
  if (!booking.card_last4) return 'your card';
  return `${String(booking.card_brand || 'card').replace(/^\w/, (c) => c.toUpperCase())} ending ${booking.card_last4}`;
}

/** The card of an account that reserves before its day is open: { payment_method_id, card_customer_id, card_brand, card_last4 }. `about` as when the form was opened. */
async function chosenFor(userId, about, body = {}) {
  if (body.setup_intent_id) {
    const customer = await stripeService().getOrCreateCustomer(userId);
    const intent = await formOf(body.setup_intent_id);
    const theirs = typeof intent?.customer === 'string' ? intent.customer : intent?.customer?.id;
    if (!intent || theirs !== customer || Object.entries(about).some(([key, value]) => intent.metadata?.[key] !== String(value)) || intent.status !== 'succeeded' || !intent.payment_method?.id) throw notSaved();
    // An advance reservation has no visit wallet offer.
    const { card } = intent.payment_method;
    if (!card) throw notSaved();
    const brand = await require('./wallets').named(card, intent);
    return { payment_method_id: intent.payment_method.id, card_customer_id: null, card_brand: brand, card_last4: card.last4 || null };
  }
  const saved = body.payment_method_id ? await store.savedCard(userId, String(body.payment_method_id)) : null;
  if (!saved) throw notSaved();
  return { payment_method_id: saved.stripe_payment_method_id, card_customer_id: null, card_brand: saved.card_brand || 'card', card_last4: saved.card_last4 || null };
}
/** The form for it. */
const openFor = (userId, about) => setupFor({ userId }, about);
/**
 * What a paid visit was charged and to which card, the visit's own payment first: [{ card, label, what, cents }], joined where it was the very same card. Extra work is paid by itself, and after a
 * charge that was refused another card may have paid either: only the payment itself knows its card. `label` is null where that isn't on record; nobody guesses one.
 */
async function paidParts(booking) {
  booking = await require('./debits').payerOf(booking); // eslint-disable-line no-param-reassign -- a bank account that paid stands for the card
  if (!booking) return [];
  const extras = rules.extraHolds(booking);
  const all = [{ id: booking.invoice_id, what: 'the agreed visit', cents: rules.basePart(booking).price_cents }, ...extras.map((hold) => ({ id: hold.invoice_id, what: 'extra work', cents: hold.amount_cents }))].filter((one) => one.cents > 0);
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('id, payment:payment_id(stripe_payment_method_id, payment_method_brand, payment_method_last4)').in('id', all.map((one) => one.id).filter(Boolean));
  if (error) throw store.unavailable('paid_cards', error);
  const known = [booking, ...extras.flatMap((hold) => [hold.on, hold.card])].filter((one) => one?.payment_method_id && one.card_last4);
  // A card that paid and is no longer the visit's: the home said yes with it, or has it among its saved cards. Found by its own number at Stripe, never by what it looks like.
  const others = data.map((one) => one.payment).filter((one) => one?.stripe_payment_method_id && !one.payment_method_last4 && !known.some((card) => card.payment_method_id === one.stripe_payment_method_id)).map((one) => one.stripe_payment_method_id);
  if (others.length) {
    const [yeses, saved] = await Promise.all([supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', booking.id).eq('kind', 'card_yes').in('data->>payment_method_id', others).limit(50),
      booking.household_user_id ? supabaseAdmin.from('PaymentMethod').select('payment_method_id:stripe_payment_method_id, card_brand, card_last4').eq('user_id', booking.household_user_id).in('stripe_payment_method_id', others) : { data: [] }]);
    if (yeses.error || saved.error) throw store.unavailable('paid_cards_said', yeses.error || saved.error);
    known.push(...[...yeses.data.map((one) => one.data), ...saved.data].filter((one) => one.card_last4));
  }
  return all.reduce((list, { id, what, cents }) => {
    const payment = data.find((one) => String(one.id) === String(id))?.payment;
    const card = payment?.stripe_payment_method_id || null;
    const named = (card && known.find((one) => one.payment_method_id === card)) || (payment?.payment_method_last4 ? { card_brand: payment.payment_method_brand, card_last4: payment.payment_method_last4 } : null);
    const same = card && list.find((one) => one.card === card);
    if (!same) return [...list, { card, label: named && label(named), what, cents }];
    return list.map((one) => (one === same ? { ...one, cents: one.cents + cents, what: one.what.includes(what) ? one.what : `${one.what} and ${what}` } : one));
  }, []);
}
/** Beside "Paid with": the card, or each card with its sum, and what it paid for where the card alone doesn't tell them apart. */
async function paidWith(booking) {
  const parts = await paidParts(booking);
  if (!parts.length) return 'Payment method private';
  if (parts.length === 1 && parts[0].label) return parts[0].label;
  const alike = new Set(parts.map((one) => one.label)).size < parts.length;
  return parts.map((one) => `${one.label || 'Card not on record'}: ${rules.formatReceipt(one.cents)}${alike ? ` for ${one.what}` : ''}.`).join(' ');
}
/** Of a visit that was paid in parts, in the words its Pay button had (./again.js, onCards): "$217.60 for the visit with Visa ending 4242, and $54.40 for the extra work with Visa ending 1881." Null for one payment. */
async function partsText(booking) {
  const extras = rules.extraHolds(booking);
  if (!extras.length) return null;
  const parts = await paidParts(booking).catch(() => []);
  // Extra work that stays paid can be all of a lower price: nothing was charged for the visit beside it then.
  const own = rules.basePart(booking).price_cents;
  const visit = own > 0 ? `${rules.formatReceipt(own)} for the visit and ` : '';
  if (parts.length === 1) return `${visit}${rules.formatReceipt(extras.reduce((sum, hold) => sum + hold.amount_cents, 0))} for the extra work${parts[0].label ? ` with ${parts[0].label}` : ''}.`;
  const all = parts.map((one) => `${rules.formatReceipt(one.cents)} for ${one.what.replace('the agreed visit', 'the visit').replace(/^extra work/, 'the extra work')}${one.label ? ` with ${one.label}` : ''}`);
  return all.length > 1 ? `${all.slice(0, -1).join(', ')}, and ${all[all.length - 1]}.` : null;
}
/** Beside what a visit was charged, where a part of it is back already: what its home paid in the end. Null otherwise. */
const wentBack = (b) => (b.refunded_cents > 0 ? `${rules.formatReceipt(b.refunded_cents)} of it went back, so you paid ${rules.formatReceipt(b.price_cents - b.refunded_cents)}.` : null);
/** "We charged $217.60 to Visa ending 4242 and $30.00 to Visa ending 1881.", for whoever reads it after the charge: a card that can't be read never stands in its way. */
async function chargedText(booking) {
  const parts = await paidParts(booking).catch(() => []);
  const sums = parts.map((one) => `${rules.formatReceipt(one.cents)} ${one.label ? `to ${one.label}` : `for ${one.what}`}`);
  const last = sums.pop();
  return `We charged ${last ? [sums.join(', '), last].filter(Boolean).join(' and ') : rules.formatReceipt(booking.price_cents)}.${wentBack(booking) ? ` ${wentBack(booking)}` : ''}`;
}
/** Where a refund goes: to the card, or, of a visit that two cards paid, each part to its own. */
async function refundedText(booking, cents) {
  const parts = await paidParts(booking).catch(() => []);
  return `We refunded ${rules.formatReceipt(cents)}${parts.length === 1 && parts[0].label ? ` to ${parts[0].label}` : ', each part to the card that paid it'}.`;
}

// What a yes to another date does to the card, in the words of the owner of payments (December 30). A visit whose own words lack it is asked anew for every date
// (./paymentYes.js, stillCovers). Change it only together with TERMS there.
const MOVES = 'If I agree to a new date, Pantopus will cancel this hold before requesting the same amount on this card for that date. My bank may still show the old hold for a while.';
/**
 * When a card that isn't asked yet will be held, for the end of "Hold $217.60 ...". Of a trip that needs enough homes every moment it can come: from its hours before the visit on, but not
 * before enough homes are in, however late the last one joins.
 */
const holdFrom = (day) => (rules.byHeldCards(day) && !day.confirmed_at ? `from ${rules.holdWords(day)} before the visit, once enough homes are in,` : `${rules.holdWords(day)} before the visit`);

/** The words the household agrees to when it reserves; kept on the booking as they were shown. */
function consentText(day, totalCents, timezone = day.timezone, visit = day) {
  const total = rules.formatMoney(totalCents);
  const near = rules.hoursUntil(visit.service_date, visit.window_start, timezone) <= rules.holdHours(day);
  const forming = rules.byHeldCards(day) && !day.confirmed_at;
  const when = near ? `${forming ? 'as soon as enough homes are in, which can be now' : 'now'},` : `${holdFrom(day)}${forming ? '' : ','}`;
  return `Save this card for this visit only. Hold ${total} ${when} and charge it `
    + `when I say the work looks good, or 24 hours after the crew reports it done unless I report a problem. ${MOVES}`;
}

// When a hold is charged, in the words every yes uses.
const WHEN = 'when you say it looks good or 24 hours after the crew reports it done unless you report a problem.';

/** The same, said before there is a day: for a home that reserves before its crew has said yes (./reservations.js). By how the offer goes ahead, as the day will carry it once it opens. */
function holdText(totalCents, commitment) {
  const day = { commitment, pilot: rules.holdRule(commitment) };
  return `Hold ${rules.formatMoney(totalCents)} ${holdFrom(day)}${rules.byHeldCards(day) ? '' : ','} and charge it when I say the work looks good, or 24 hours after the crew reports it done unless I report a problem.`;
}

/** The hold of a visit that is booked, told to its household: that it stands, when it comes on this very day, or what is wrong with it, in the words of the visit's own page (./words.js). */
const heldLine = (day, booking) => require('./again').truly(booking, lineOfHold(day, booking));
function lineOfHold(day, booking) {
  const sum = rules.formatMoney(booking.price_cents);
  // Its bank is being asked at this moment: no word about what was before.
  if (require('./again').asking(booking)) return `Your card is being ${booking.hold_state === 'failed' ? 'changed' : 'checked'}. This takes a moment. You don't have to do anything.`;
  if (require('./again').tookEarly(booking)) return require('./again').tookText(booking);
  if (rules.unknownCard(booking)) {
    return `We don't know yet whether ${sum} is held on ${label(booking)}. We're asking your bank what it did. Please don't try again yet. Your spot waits for your bank until ${rules.formatDeadline(rules.bankUntil(booking, day), day.timezone)}.`;
  }
  if (rules.waitsForBank(booking)) {
    return `${rules.betweenCards(booking) ? `We don't know yet whether ${sum} is held on ${label(booking)}, so we're asking your bank.` : `Your bank hasn't confirmed yet that the earlier hold on ${label(booking)} is gone, so no other card is held. We go on asking.`} `
      + `Your spot waits for your bank until ${rules.formatDeadline(rules.bankUntil(booking, day), day.timezone)}. Nothing was charged.`;
  }
  if (booking.hold_state === 'failed') {
    const { LOST, CONFIRM } = require('./again');
    const anew = require('./taxAdded').newTotalText(booking);
    if (require('./taxAdded').hasNoTotal(booking)) return require('./taxAdded').NO_TOTAL.body;
    const by = booking.hold_fix_by ? ` by ${rules.formatDeadline(booking.hold_fix_by, day.timezone)}` : '';
    if (anew) return `${anew.body} Agree${by} to keep your spot.`;
    if (booking.hold_failure === CONFIRM) return `Please confirm your new card${by} to keep your spot. The earlier hold is gone, and nothing was charged.`;
    return booking.hold_failure === LOST ? `Your card needs attention. We couldn't keep the hold of ${sum} on ${label(booking)}. Nothing was charged. Confirm your card${by} to keep your spot.`
      : `Your card needs attention. The ${sum} hold didn't go through. Update your card${by} to keep your spot. Nothing was charged.`;
  }
  if (booking.proposal?.letting_go?.lost) return `We couldn't confirm the hold of ${sum} on ${label(booking)}, so we're asking your bank. You don't have to do anything yet.`;
  if (booking.hold_state === 'placed') return `${sum} is held on ${label(booking)}. Nothing is charged before the work is done. You don't have to do anything.`;
  return `We'll hold ${sum} on ${label(booking)} ${holdFrom(day).replace(/,$/, '')}. You don't have to do anything.`;
}

/** What approving extra work does to the card: shown beside the button, and kept as the new consent. */
function extraConsent(booking, extra, card = null) {
  const m = rules.formatMoney;
  return `We'll hold ${m(extra.amount_cents)} more on ${label(card || booking)}. Your ${m(booking.price_cents)} hold stays as it is, and the new total is ${m(extra.total_cents)}. Both are charged after the work, `
    + WHEN;
}

/**
 * When cards are held on this day, for an invitation and for the crew's form. Only by how the day was opened: whether a trip is decided is told in public at fixed times (./publicly.js),
 * and this has to be true before and after.
 */
function heldWhen(day) {
  // One that hasn't opened yet gets its rule when it does.
  const carries = ['draft', 'declined', 'pending_review', 'awaiting_crew'].includes(day.status) ? { ...day, pilot: rules.holdRule(day.commitment) } : day;
  const hours = carries.pilot?.hold_hours;
  if (rules.byHeldCards(carries)) return `Your card is held ${hours} hours before the visit at the earliest, and not before the trip can go ahead.`;
  return `Your card is held ${hours ? `${hours} hours` : '24 to 48 hours'} before the visit, or right away if you book later.`;
}

/** The same for a crew that sets up a day, by how it lets it go ahead. */
const heldWhenTexts = () => ({ guaranteed: `Homes' cards are held ${rules.holdRule('guaranteed').hold_hours} hours before the visit, or right away if they book later.`,
  conditional: `Homes' cards are held ${rules.holdRule('conditional').hold_hours} hours before the visit at the earliest, and not before enough homes are in. ${rules.DECIDE_HELD_HOURS} hours before, the trip is decided by cards that hold.` });

/** How paying works, said beside the total before a household reserves. */
function payText(day, booking) {
  const total = rules.formatMoney(booking.price_cents);
  const near = rules.holdsCards(day) && rules.hoursUntil(booking.service_date, booking.window_start, day.timezone) <= rules.holdHours(day);
  if (near && !day.confirmed_at) return `We hold ${total} on your card as soon as enough homes are in, which can be now, and charge it after the work.`;
  return near ? `We hold ${total} on your card now and charge it after the work.` : `Nothing right now. We hold ${total} ${holdFrom(day)} and charge it after the work.`;
}

/**
 * Whether a card that is on file already works, asked of its bank without holding anything: before a hold that is good is given up for it. One that was
 * just saved through the card form has been asked there. Nothing is changed by a no.
 */
async function check(booking, card) {
  let intent;
  let customer;
  try {
    customer = await customerOf(booking);
    intent = await stripe().setupIntents.create({ customer, payment_method: card.payment_method_id, payment_method_types: ['card'], usage: 'off_session', confirm: true,
      metadata: { type: 'crew_day_card_check', crew_day_booking_id: booking.id } });
  } catch (err) {
    // Or the card went with a customer that Stripe has deleted.
    const gone = customer && err.type === 'StripeInvalidRequestError'
      && (err.param === 'payment_method' || (paysAsGuest(booking) ? await guests.customerAfter(booking) : await stripeService().replaceGoneCustomer(customer, booking.household_user_id)));
    if (gone || (err.type === 'StripeCardError' && err.code !== 'authentication_required')) throw new CrewDayError(402, 'CARD_DECLINED', `${label(card)} didn't go through, so ${label(booking)} still holds your spot. Try another card.`);
    if (err.code !== 'authentication_required') {
      require('../../utils/logger').warn('crewDay.card_check_failed', { bookingId: booking.id, error: err.message });
      throw new CrewDayError(503, 'UNAVAILABLE', 'We couldn\'t check your card just now, so nothing changed. Please try again.');
    }
  }
  if (intent?.status !== 'succeeded') throw new CrewDayError(409, 'CARD_NEEDS_BANK', `Your bank wants to ask you about ${label(card)} first. Add it once more as a new card. Until then ${label(booking)} still holds your spot.`);
}

module.exports = { MOVES, WHEN, check, paysAsGuest, setup, openFor, chosen, chosenFor, label, paidWith, partsText, chargedText, refundedText, consentText, holdText, heldLine, holdFrom, extraConsent, payText, heldWhen, heldWhenTexts };
