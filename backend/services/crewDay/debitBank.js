'use strict';

/**
 * A home's bank account at the payment company: saving it, one debit of it, and what became of that (./debits.js).
 *
 *  - Apart from the cards on purpose. A debit can't be held first, takes days and can fail after days, so none of the code for holds touches it.
 *  - Before anything is asked a second time the bank is asked what it has: a lost answer, a repeated run and two servers never take money twice.
 *  - Only a debit that arrived becomes a payment of the visit, priced by the same code as a card's (record).
 *
 * `agreed` is false until the owner of payments has agreed to `record`, which writes a payment that their code didn't start. Until then no bank account
 * can be chosen or asked.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const cards = require('./cards');
const store = require('./store');

const RULES = { agreed: false };
const PURPOSE = 'crew_day_debit';
const HOLD_MS = 48 * 60 * 60 * 1000;

const bank = () => {
  if (!RULES.agreed) throw Object.assign(new Error('Bank debits are not agreed with payments yet'), { code: 'DEBITS_NOT_READY' });
  return require('../../stripe/getStripeClient').getStripeClient();
};
const stripeService = () => require('../../stripe/stripeService');
const rail = () => require('../businessMoney/invoicePayments');
const idOf = (one) => (typeof one === 'string' ? one : one?.id || null);
/** The bank said no, as opposed to saying nothing. */
const refused = (err) => ['StripeInvalidRequestError', 'StripeCardError'].includes(err?.type);
const mine = (one, debit) => one.metadata?.purpose === PURPOSE && one.metadata?.debit_id === debit.id;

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

/** The debit the bank has for this, also where its answer never came. */
async function find(debit) {
  if (debit.intent_id) return bank().paymentIntents.retrieve(debit.intent_id, { expand: ['latest_charge'] });
  const { data } = await bank().paymentIntents.list({ customer: debit.customer_id, created: { gte: Math.floor(Date.parse(debit.asked_at) / 1000) - 60 }, limit: 100 });
  const there = data.find((one) => mine(one, debit));
  return there ? bank().paymentIntents.retrieve(there.id, { expand: ['latest_charge'] }) : null;
}
/** Asks for it, once. */
async function ask(debit) {
  const there = await find(debit);
  if (there) return there;
  // Who pays and who is paid stand on it, as on every payment: a refund looks for both.
  const { data: visit, error } = await supabaseAdmin.from('CrewDayBooking').select('day:crew_day_id!inner(business_user_id)').eq('id', debit.booking_id).single();
  if (error) throw store.unavailable('debit_payee', error);
  return bank().paymentIntents.create({ amount: debit.cents, currency: 'usd', customer: debit.customer_id, payment_method: debit.payment_method_id, payment_method_types: ['us_bank_account'], mandate: debit.mandate_id,
    confirm: true, off_session: true, metadata: { purpose: PURPOSE, debit_id: debit.id, crew_day_booking_id: debit.booking_id, payer_id: debit.household_user_id, payee_id: visit.day.business_user_id } }, { idempotencyKey: `${PURPOSE}_${debit.id}` });
}
/** Pure: what the bank's word means here. Anything it wants from the home first counts as failed: the card pays. */
const meaning = (intent) => ({ processing: 'pending', succeeded: 'settled', canceled: 'failed', requires_payment_method: 'failed', requires_action: 'failed', requires_confirmation: 'failed' }[intent.status] || null);
/** Ends one that waits for something, so that it can't be taken later beside the card. */
async function end(intent) {
  if (!['canceled', 'processing', 'succeeded'].includes(intent.status)) await bank().paymentIntents.cancel(intent.id);
}

/**
 * Money that arrived becomes the visit's payment: a bill, a payment that is taken, and the rail's own word that it is paid. Whoever calls has the visit's claim to charge.
 * Each step finds what an earlier try did. The fee, the tax and the crew's share come from the same code as a card's.
 */
async function record(day, booking, debit) {
  const money = require('./money');
  const intent = await find(debit);
  if (intent?.status !== 'succeeded') throw new Error('the bank doesn\'t have this money');
  const id = rail().uuidFrom(`crew-day-debit:${debit.id}`);
  const there = await rail().readInvoice(id);
  if (there?.status === 'paid') return there;
  // Its bank can take it back at once, and says so nowhere but on the charge: the debit still reads as succeeded.
  if (intent.latest_charge?.disputed) throw Object.assign(new Error('the bank took it back before it was written down'), { code: 'TAKEN_BACK' });
  const invoice = there || await money.makeInvoice(day, booking, { id });
  if (invoice.id !== id) throw new Error('its bill is being made by somebody else');
  if (invoice.status === 'paid') return invoice;
  if (invoice.total_cents !== debit.cents || intent.amount_received !== debit.cents) throw new Error('the debit and the visit differ');
  let payment = await supabaseAdmin.from('Payment').select('id').eq('stripe_payment_intent_id', intent.id).maybeSingle();
  if (payment.error) throw store.unavailable('debit_payment', payment.error);
  if (!payment.data) {
    const sale = await stripeService().priceSale({ businessUserId: invoice.business_user_id, soldType: 'invoice', amountCents: invoice.total_cents - invoice.tax_cents, basis: invoice.fee_basis, tipCents: 0, taxCents: invoice.tax_cents });
    const at = debit.settled_at;
    payment = await supabaseAdmin.from('Payment').insert({ payer_id: booking.household_user_id, payee_id: await rail().payeeFor(invoice), stripe_payment_intent_id: intent.id, stripe_customer_id: debit.customer_id, stripe_payment_method_id: debit.payment_method_id,
      stripe_charge_id: idOf(intent.latest_charge), payment_method_type: 'us_bank_account', payment_method_brand: debit.bank_name, payment_method_last4: debit.bank_last4, amount_total: debit.cents, currency: 'USD', amount_subtotal: debit.cents,
      amount_platform_fee: sale.platformFeeCents, amount_to_payee: sale.amountToPayeeCents, amount_processing_fee: sale.cardFeeEstimateCents ?? 0, payment_status: 'captured_hold', payment_type: 'gig_payment', is_escrowed: true,
      payment_attempted_at: debit.asked_at, payment_succeeded_at: at, captured_at: at, cooling_off_ends_at: new Date(Date.parse(at) + HOLD_MS).toISOString(), sold_type: 'invoice', sold_id: invoice.id, fee_pct: sale.feePct, fee_basis: sale.feeBasis,
      metadata: { type: 'invoice_payment', invoice_id: invoice.id, business_user_id: invoice.business_user_id, way_in: 'invoice', crew_day_booking_id: booking.id, crew_day_debit_id: debit.id, ...(invoice.tax_cents ? { tax_cents: invoice.tax_cents } : {}),
        ...(sale.cardFeeBorneBy === 'business' ? { card_fee_by: 'business' } : {}) } }).select('id').maybeSingle();
    if (payment.error) throw store.unavailable('debit_payment_new', payment.error);
  }
  const { data: named, error } = await supabaseAdmin.from('BusinessInvoice').update({ payment_id: payment.data.id, stripe_payment_intent_id: intent.id }).eq('id', id).in('status', ['sent', 'viewed']).select('id');
  if (error || !named.length) throw store.unavailable('debit_bill', error || new Error('its bill is closed'));
  const done = await rail().finalize(id, { source: 'crew_day_debit' });
  if (done.outcome !== 'paid') throw new Error(`its bill is ${done.outcome}`);
  return done.invoice;
}

module.exports = { RULES, PURPOSE, refused, setup, saved, lost, find, ask, meaning, end, record, label: (debit) => cards.label({ card_brand: debit.bank_name, card_last4: debit.bank_last4 }) };
