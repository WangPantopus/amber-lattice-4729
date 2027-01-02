'use strict';

/**
 * Apple Pay and Google Pay on a Crew Day's card form (docs/product/crew-day/credits-and-ways-to-pay.md).
 *
 *  - A wallet is a card with another way in: held, charged, refused and refunded like one, by the code that does it for every card.
 *  - What a wallet may be used for differs. `now`: its card is held while the home looks on. `later`: it is saved and held days afterwards, without the home.
 *    CREW_DAY_WALLETS lists only what was seen working on real devices (apple_pay:now,apple_pay:later,...). While it is empty no wallet is offered.
 *  - The app says what its device can do, this says what the visit needs, and only a wallet that is in both is shown. A card typed in is always there.
 *  - What was offered is kept with the bank's own form, so a wallet that wasn't offered can't be saved, whatever an app sends.
 */

const { createHash } = require('crypto');
const logger = require('../../utils/logger');
const rules = require('./rules');
const switches = require('./switches');

const { CrewDayError } = rules;
const NAMES = { apple_pay: 'Apple Pay', google_pay: 'Google Pay' };
const USES = ['now', 'later'];
const FORM_MS = 5 * 60 * 1000;

/** What was seen working: [[wallet, use], ...]. A list with anything unknown in it counts as none. */
function proven(env = process.env) {
  const parts = String(env.CREW_DAY_WALLETS || '').split(',').map((one) => one.trim()).filter(Boolean).map((one) => one.split(':'));
  return parts.every(([name, use, ...rest]) => Object.hasOwn(NAMES, name) && USES.includes(use) && !rest.length) ? parts : [];
}
/** Pure: which wallets this device may show for a visit that needs `use`. */
const fitting = (device, use, list) => Object.keys(NAMES).filter((name) =>
  USES.includes(use) && Object.hasOwn(device || {}, name) && (device[name] === use || device[name] === 'both') &&
  list.some(([one, does]) => one === name && does === use));

// A close date alone cannot promise a hold. An ordinary card update can
// also be a save only, even when the day already has enough homes.
async function useFor(booking, day) {
  if (!day || day.id !== booking.crew_day_id || !rules.LIVE_DAY_STATUSES.includes(day.status) ||
      !['price_offered', 'booked', 'on_the_way', 'new_dates', 'payment_failed'].includes(booking.status) ||
      !Number.isFinite(rules.hoursUntil(booking.service_date, booking.window_start, day.timezone))) return null;
  if (booking.status === 'price_offered' && !(Date.parse(booking.quote_expires_at) > Date.now())) return null;
  const pilot = require('./pilot');
  const money = require('./money');
  if (booking.status === 'new_dates' || booking.proposal?.letting_go || booking.proposal?.late_holds ||
      (booking.status === 'booked' && !booking.hold_state && !rules.asking(booking) && !rules.extraOpen(booking)) ||
      (pilot.binds(day) && !pilot.dutyStands(day, booking.service_date))) return 'later';
  if (!await money.holdsNow(booking, day)) return 'later';
  // holdsNow skips the count for work already under way.
  if ((booking.started_at || booking.status === 'on_the_way') && !await money.enoughHomes(day)) return 'later';
  return 'now';
}

const cardOnly = (use) => ({ use, wallets: [], text: 'Type in your card. Apple Pay and Google Pay can\'t be used for this visit on this device.' });

async function offered(booking, day, body = {}) {
  if (!switches.on('pay_wallets')) return null;
  const use = await useFor(booking, day).catch(() => null);
  if (!use) return cardOnly('later');
  const wallets = fitting(body.device, use, proven());
  return wallets.length ? { use, wallets, text: null } : cardOnly(use);
}

// The form keeps only a digest of the visit terms. Its own tax check and
// claim change the booking timestamp but must not change this agreement.
function terms(booking, day, use, wallets) {
  return createHash('sha256').update(JSON.stringify([
    // Earlier offers could count later-only device readiness as immediate.
    'wallet-use-v2',
    require('./packages').agreement(booking, day), day.updated_at, day.status, day.confirmed_at, use, wallets,
    booking.status, booking.card_customer_id, booking.payment_method_id, booking.hold_state,
    booking.hold_attempts, booking.invoice_id, booking.consent_at, booking.started_at, booking.extra,
  ])).digest('hex');
}

function matches(wallet, intent, booking, day, use, list) {
  const meta = intent.metadata;
  return Number.isSafeInteger(intent.created) && Date.now() >= intent.created * 1000 &&
    meta?.type === 'crew_day_card' && meta.crew_day_booking_id === booking.id &&
    typeof meta.wallets === 'string' && meta.wallets.split(',').includes(wallet) &&
    list.some(([name, when]) => name === wallet && when === use) &&
    meta.wallet_use === use && meta.wallet_terms === terms(booking, day, use, meta.wallets);
}

/** Everything still fits and only the form is too old: a fresh one helps, so that has words of its own. */
const tooOld = (intent) => Date.now() - intent.created * 1000 >= FORM_MS;

// Only the expanded payment method identifies a wallet. With the switch on,
// older setups and reservations never authorize one. With it off nothing
// changes: the website's form and Apple's sheet show wallets by themselves.
async function named(card, intent, booking) {
  if (card.wallet == null || !switches.on('pay_wallets')) return card.brand || 'card';
  const wallet = card.wallet.type;
  const known = typeof wallet === 'string' && Object.hasOwn(NAMES, wallet);
  const refused = () => new CrewDayError(422, 'WALLET_NOT_HERE', `${known ? NAMES[wallet] : 'This wallet'} can't be used for this visit. Type in your card instead.`);
  if (!known || !booking) throw refused();
  const [current, day] = await Promise.all([
    require('./money').readBooking(booking.id), require('./store').getDay(booking.crew_day_id),
  ]).catch(() => []);
  if (!current || current.updated_at !== booking.updated_at) throw refused();
  const use = await useFor(current, day).catch(() => null);
  if (!use || !matches(wallet, intent, current, day, use, proven()) ||
      terms(booking, day, use, intent.metadata.wallets) !== intent.metadata.wallet_terms) throw refused();
  if (tooOld(intent)) throw new CrewDayError(422, 'WALLET_FORM_OLD', 'This form was open too long. Open it again. Nothing was asked of your card this time.');
  return `${NAMES[wallet]} (${String(card.brand || 'card').replace(/^\w/, (c) => c.toUpperCase())})`.slice(0, 40);
}

// Opening a guest's first form assigns its customer without changing the
// object we read. Verify the stored assignment and no other terms changed.
async function formMetadata(booking, day, pay, customer) {
  const wallets = pay.wallets.join(',');
  const digest = (visit) => terms(visit, day, pay.use, wallets);
  let visit = booking;
  if (!booking.household_user_id && !booking.card_customer_id) {
    visit = await require('./money').readBooking(booking.id);
    if (!customer || visit?.card_customer_id !== customer ||
        digest(visit) !== digest({ ...booking, card_customer_id: customer })) return null;
  }
  return { wallets, wallet_use: pay.use, wallet_terms: digest(visit) };
}

/** POST /visits/:id/card-setup: the card form as ever, and which wallets may be in it. What was offered stands at the payment company, so nothing else can be saved with this form. */
async function setup(booking, day, body = {}) {
  require('./taxAdded').mayOpenCard(day, booking, body);
  const form = await require('./cards').setup(booking);
  const pay = await offered(booking, day, body);
  if (!pay) return form;
  if (!pay.wallets.length) return { ...form, pay_with: pay };
  try {
    const metadata = await formMetadata(booking, day, pay, form.customer_id);
    if (!metadata) return { ...form, pay_with: cardOnly(pay.use) };
    await require('../../stripe/getStripeClient').getStripeClient().setupIntents.update(form.setup_intent_id, { metadata });
    return { ...form, pay_with: pay };
  } catch {
    // The card form stands. A wallet that isn't on record there would only be refused afterwards.
    logger.warn('crewDay.wallets_not_offered');
    return { ...form, pay_with: cardOnly(pay.use) };
  }
}

/** POST /requests/:id/reservation/card-setup: a card kept for a day that isn't open. No wallet is taken for that (cards.js, chosenFor), and with the switch on the form says so. */
const withoutVisit = (form) => (switches.on('pay_wallets') ? { ...form, pay_with: cardOnly('later') } : form);

module.exports = { withoutVisit, NAMES, proven, fitting, useFor, offered, setup, named };
