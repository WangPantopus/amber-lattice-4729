'use strict';

/**
 * Saving a card for one home, with consent, before anything is held or charged. The card form (Stripe's) is opened for a
 * SetupIntent made for that booking; the server then reads from Stripe which card was saved, never from the browser. A
 * guest's card lives on a Stripe customer made for that one booking; an account's, on its own.
 */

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
  return setupFor(await customerOf(booking), { crew_day_booking_id: booking.id });
}
/** `about`: whom the card is for. Stripe keeps it with the form, and only a card saved for the same is taken. */
async function setupFor(customer, about) {
  let intent;
  try {
    intent = await stripe().setupIntents.create({ customer, usage: 'off_session', payment_method_types: ['card'],
      metadata: { type: 'crew_day_card', ...about } });
  } catch (err) {
    require('../../utils/logger').error('crewDay.card_setup_failed', { ...about, error: err.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't open the card form. Please try again in a moment.");
  }
  const ephemeral = await stripeService().createEphemeralKey(customer).catch(() => null);
  return { setup_intent_id: intent.id, client_secret: intent.client_secret, customer_id: customer,
    ephemeral_key: ephemeral?.secret || null, publishable_key: process.env.STRIPE_PUBLISHABLE_KEY || null };
}

const notSaved = () => new CrewDayError(422, 'PAYMENT_METHOD_INVALID', "Your card couldn't be saved. Try another card.");

/** The card the household chose: { payment_method_id, card_brand, card_last4 } to keep on the booking. */
async function chosen(booking, body = {}) {
  if (body.setup_intent_id) {
    if (!/^seti_[A-Za-z0-9_]+$/.test(String(body.setup_intent_id))) throw notSaved();
    let intent;
    try {
      intent = await stripe().setupIntents.retrieve(String(body.setup_intent_id), { expand: ['payment_method'] });
    } catch (_) {
      throw notSaved();
    }
    const customer = typeof intent.customer === 'string' ? intent.customer : intent.customer?.id;
    if (intent.metadata?.crew_day_booking_id !== booking.id || customer !== await customerOf(booking)
      || intent.status !== 'succeeded' || !intent.payment_method?.id) throw notSaved();
    const { card } = intent.payment_method;
    return { payment_method_id: intent.payment_method.id, card_brand: card?.brand || 'card', card_last4: card?.last4 || null };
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
    const intent = /^seti_[A-Za-z0-9_]+$/.test(String(body.setup_intent_id)) ? await stripe().setupIntents.retrieve(String(body.setup_intent_id), { expand: ['payment_method'] }).catch(() => null) : null;
    const theirs = typeof intent?.customer === 'string' ? intent.customer : intent?.customer?.id;
    if (!intent || theirs !== customer || Object.entries(about).some(([key, value]) => intent.metadata?.[key] !== String(value)) || intent.status !== 'succeeded' || !intent.payment_method?.id) throw notSaved();
    return { payment_method_id: intent.payment_method.id, card_customer_id: null, card_brand: intent.payment_method.card?.brand || 'card', card_last4: intent.payment_method.card?.last4 || null };
  }
  const saved = body.payment_method_id ? await store.savedCard(userId, String(body.payment_method_id)) : null;
  if (!saved) throw notSaved();
  return { payment_method_id: saved.stripe_payment_method_id, card_customer_id: null, card_brand: saved.card_brand || 'card', card_last4: saved.card_last4 || null };
}
/** The form for it. */
const openFor = async (userId, about) => setupFor(await stripeService().getOrCreateCustomer(userId), about);

/** The words the household agrees to when it reserves; kept on the booking as they were shown. */
function consentText(day, totalCents, timezone = day.timezone, visit = day) {
  const total = rules.formatMoney(totalCents);
  const near = rules.hoursUntil(visit.service_date, visit.window_start, timezone) <= rules.HOLD_WITHIN_HOURS;
  return `Save this card for this visit only. ${near ? `Hold ${total} now` : `Hold ${total} 24 to 48 hours before the visit`}, and charge it `
    + 'when I say the work looks good, or 24 hours after the crew reports it done unless I report a problem.';
}

/** The same, said before there is a day: for a home that reserves before its crew has said yes (./reservations.js). */
const holdText = (totalCents) => `Hold ${rules.formatMoney(totalCents)} on this card 24 to 48 hours before the visit, and charge it when I say the work looks good, or 24 hours after the crew reports it done unless I report a problem.`;

/** What approving extra work does to the card: shown beside the button, and kept as the new consent. */
function extraConsent(booking, extra, card = null) {
  const m = rules.formatMoney;
  return `We'll hold ${m(extra.amount_cents)} more on ${label(card || booking)}. Your ${m(booking.price_cents)} hold stays as it is, and the new total is ${m(extra.total_cents)}. Both are charged after the work, `
    + 'when you say it looks good or 24 hours after the crew reports it done unless you report a problem.';
}

/** How paying works, said beside the total before a household reserves. */
function payText(day, booking) {
  const total = rules.formatMoney(booking.price_cents);
  const near = day.confirmed_at && rules.hoursUntil(booking.service_date, booking.window_start, day.timezone) <= rules.HOLD_WITHIN_HOURS;
  return near ? `We hold ${total} on your card now and charge it after the work.` : `Nothing today. We hold ${total} 24 to 48 hours before the visit and charge it after the work.`;
}

module.exports = { paysAsGuest, setup, openFor, chosen, chosenFor, label, consentText, holdText, extraConsent, payText };
