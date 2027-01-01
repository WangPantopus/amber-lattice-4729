'use strict';

/**
 * A home's bank account at the payment company: saving it, one debit of it, and what became of that (./debits.js).
 *
 *  - Apart from the cards on purpose. A debit can't be held first, takes days and can fail after days, so none of the code for holds touches it.
 *  - Before anything is asked a second time the bank is asked what it has: a lost answer, a repeated run and two servers never take money twice.
 *  - Only a debit that arrived becomes a payment of the visit, priced by the same code as a card's (record).
 *
 * The shared invoice rail must own both the initial request and its settlement. No adapter is configured.
 */

const cards = require('./cards');
const store = require('./store');

const RULES = { agreed: false };
const PURPOSE = 'crew_day_debit';

const bank = () => {
  if (!RULES.agreed) throw Object.assign(new Error('Bank debits are not agreed with payments yet'), { code: 'DEBITS_NOT_READY' });
  return require('../../stripe/getStripeClient').getStripeClient();
};
const stripeService = () => require('../../stripe/stripeService');
const rail = () => require('../businessMoney/invoicePayments');
// Nobody can choose this, and no bank is asked, before all three are there. The shared rail makes the request and the payment, both from the
// visit's own verified terms (money.invoiceTerms, which comes with the invoices' terms).
const ready = () => RULES.agreed && typeof rail().crewVisitDebit?.start === 'function' && typeof rail().crewVisitDebit?.record === 'function' &&
  typeof require('./money').invoiceTerms === 'function';
const uncertain = () => Object.assign(new Error('The bank payment needs to be checked first.'), { code: 'DEBIT_UNCERTAIN' });
const idOf = (one) => (typeof one === 'string' ? one : one?.id || null);
function verified(intent, debit) {
  if (!intent?.id || (debit.intent_id && intent.id !== debit.intent_id) || intent.metadata?.purpose !== PURPOSE ||
      intent.metadata.debit_id !== debit.id || (debit.booking_id && intent.metadata.crew_day_booking_id !== debit.booking_id) ||
      (debit.household_user_id && intent.metadata.payer_id !== debit.household_user_id) ||
      idOf(intent.customer) !== debit.customer_id || idOf(intent.payment_method) !== debit.payment_method_id ||
      intent.amount !== debit.cents || intent.currency !== 'usd' || (intent.status === 'succeeded' && intent.amount_received !== debit.cents)) throw uncertain();
  return intent;
}

/** What the bank's own form opens with. The app takes the mandate there, in the words of `text`. */
async function setup(booking, { cents, text }) {
  const customer = await stripeService().getOrCreateCustomer(booking.household_user_id);
  const intent = await bank().setupIntents.create({ customer, usage: 'off_session', payment_method_types: ['us_bank_account'], payment_method_options: { us_bank_account: { verification_method: 'instant' } },
    metadata: { type: PURPOSE, crew_day_booking_id: booking.id, cents: String(cents), words: require('crypto').createHash('sha256').update(text).digest('hex').slice(0, 32) } });
  return { setup_intent_id: intent.id, client_secret: intent.client_secret, publishable_key: process.env.STRIPE_PUBLISHABLE_KEY || null };
}
/** What was saved there, or null when it isn't this visit's, isn't finished, or has no mandate: { customer_id, payment_method_id, mandate_id, bank_name, bank_last4, cents, words }. */
async function saved(booking, setupId) {
  const intent = await bank().setupIntents.retrieve(setupId, { expand: ['payment_method'] });
  const account = intent.payment_method?.us_bank_account;
  const customer = idOf(intent.customer);
  if (intent.metadata?.type !== PURPOSE || intent.metadata.crew_day_booking_id !== booking.id || customer !== await stripeService().getOrCreateCustomer(booking.household_user_id)) return null;
  if (intent.status !== 'succeeded' || !account?.last4 || !idOf(intent.mandate)) return { waits: intent.status === 'requires_action' };
  return { customer_id: customer, payment_method_id: intent.payment_method.id, mandate_id: idOf(intent.mandate), bank_name: String(account.bank_name || 'Your bank').slice(0, 60), bank_last4: account.last4, cents: Number(intent.metadata.cents), words: intent.metadata.words };
}

/** Why this account may not be debited any more, or null while it may. Asked right before the debit. */
async function lost(debit) {
  const [mandate, method] = await Promise.all([bank().mandates.retrieve(debit.mandate_id), bank().paymentMethods.retrieve(debit.payment_method_id)]);
  if (mandate.status !== 'active') return 'mandate_ended';
  return idOf(method.customer) === debit.customer_id ? null : 'account_removed';
}

// Missing and ambiguous histories never establish that the card can be charged.
function matchingId(page, debit) {
  if (page?.has_more !== false || !Array.isArray(page.data)) throw uncertain();
  const found = page.data.filter(one => one.metadata?.debit_id === debit.id);
  if (found.length > 1) throw uncertain();
  return found.length ? verified(found[0], debit).id : null;
}
async function find(debit) {
  const provider = bank();
  const id = debit.intent_id || matchingId(await provider.paymentIntents.list({ customer: debit.customer_id,
    created: { gte: Math.floor(Date.parse(debit.asked_at) / 1000) - 60 }, limit: 100 }), debit);
  return id ? verified(await provider.paymentIntents.retrieve(id, { expand: ['latest_charge'] }), debit) : null;
}

// The same immutable debit id is used for the request and its payment. Only
// the shared adapter may create either. Never make a legacy debit directly.
async function ask(debit) {
  if (!ready() || debit.state !== 'asked' || !debit.booking_id) throw uncertain();
  const there = await find(debit);
  if (there) return there;
  const money = require('./money');
  const booking = await money.readBooking(debit.booking_id);
  if (!booking || booking.household_user_id !== debit.household_user_id || booking.price_cents !== debit.cents ||
      booking.status !== 'done' || booking.problem_status === 'open' || !money.claimLive(booking.charge_claimed_at) ||
      !require('./debits').mayChoose() || debit.cents > require('./debits').most() ||
      debit.agreed_text !== require('./debits').words(booking) || !require('./again').held(booking)) throw uncertain();
  const day = await store.getDay(booking.crew_day_id);
  if (!day || day.commitment !== 'guaranteed' || await lost(debit)) throw uncertain();
  const { terms } = await money.invoiceTerms(day, booking);
  return verified(await rail().crewVisitDebit.start({ debit, terms, attemptKey: `${PURPOSE}_${debit.id}` }), debit);
}

/**
 * A debit the bank turned down, for example for want of money: Stripe keeps its request open and could take it again. It is canceled first, and only the
 * bank's own word that it is canceled ends it. Anything else stays as it is. When canceling fails nothing changes, and the next run reads it anew.
 */
async function closed(intent, debit) {
  if (intent?.status !== 'requires_payment_method' || !intent.last_payment_error) return intent;
  return verified(await bank().paymentIntents.cancel(intent.id, { expand: ['latest_charge'] }), debit);
}

// Neither a missing reply nor a request for action is proof of cancellation.
const meaning = intent => ({ processing: 'pending', succeeded: 'settled', canceled: 'failed' }[intent?.status] || null);

async function record(day, booking, debit) {
  const id = rail().uuidFrom(`crew-day-debit:${debit.id}`);
  const there = await rail().readInvoice(id);
  if (debit.booking_id !== booking.id || debit.household_user_id !== booking.household_user_id ||
      debit.cents !== booking.price_cents || !debit.intent_id) throw uncertain();
  if (there && (there.recipient_user_id !== booking.household_user_id || there.crew_day_booking_id !== booking.id || there.business_user_id !== day.business_user_id ||
      there.total_cents !== debit.cents || (there.stripe_payment_intent_id && there.stripe_payment_intent_id !== debit.intent_id))) throw uncertain();
  if (there?.status === 'paid') {
    if (!there.payment_id || there.stripe_payment_intent_id !== debit.intent_id) throw uncertain();
    const payment = await rail().readPayment(there.payment_id);
    if (!payment || payment.sold_type !== 'invoice' || payment.sold_id !== id || payment.stripe_payment_intent_id !== debit.intent_id ||
        payment.payer_id !== booking.household_user_id || payment.amount_total !== debit.cents || payment.currency !== 'USD' ||
        payment.payment_method_type !== 'us_bank_account' || payment.metadata?.crew_day_debit_id !== debit.id) throw uncertain();
    return there;
  }
  const intent = await find(debit);
  if (intent?.status !== 'succeeded' || !intent.latest_charge || typeof intent.latest_charge !== 'object' ||
      intent.metadata.payee_id !== day.business_user_id) throw uncertain();
  if (intent.latest_charge.disputed) throw Object.assign(uncertain(), { code: 'TAKEN_BACK' });
  if (!ready()) throw uncertain();
  const { terms } = await require('./money').invoiceTerms(day, booking);
  const invoice = await rail().crewVisitDebit.record({ debit, intent, terms, invoiceId: id });
  if (invoice?.id !== id || invoice.status !== 'paid' || invoice.stripe_payment_intent_id !== debit.intent_id ||
      invoice.business_user_id !== day.business_user_id || invoice.recipient_user_id !== booking.household_user_id ||
      !invoice.payment_id || invoice.crew_day_booking_id !== booking.id || invoice.total_cents !== debit.cents) throw uncertain();
  return invoice;
}

module.exports = { RULES, PURPOSE, ready, verified, matchingId, setup, saved, lost, find, ask, closed, meaning, record,
  label: (debit) => cards.label({ card_brand: debit.bank_name, card_last4: debit.bank_last4 }) };
