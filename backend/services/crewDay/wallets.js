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

const logger = require('../../utils/logger');
const rules = require('./rules');
const switches = require('./switches');

const { CrewDayError } = rules;
const NAMES = { apple_pay: 'Apple Pay', google_pay: 'Google Pay' };
const USES = ['now', 'later'];

/** What was seen working: [[wallet, use], ...]. A list with anything unknown in it counts as none. */
function proven(env = process.env) {
  const parts = String(env.CREW_DAY_WALLETS || '').split(',').map((one) => one.trim()).filter(Boolean).map((one) => one.split(':'));
  return parts.every(([name, use, ...rest]) => Object.hasOwn(NAMES, name) && USES.includes(use) && !rest.length) ? parts : [];
}
/** Pure: which wallets this device may show for a visit that needs `use`. */
const fitting = (device, use, list) => Object.keys(NAMES).filter((name) => (device?.[name] === use || device?.[name] === 'later' || device?.[name] === 'both') && list.some(([one, does]) => one === name && does === use));

/** A card that is held right away, with the home there, or one that is kept for later. */
const useFor = (booking, day) => (booking.status === 'payment_failed' || rules.asking(booking) || booking.status === 'on_the_way' || booking.started_at
  || (rules.holdsCards(day) && rules.hoursUntil(booking.service_date || day.service_date, booking.window_start || day.window_start, day.timezone) <= rules.holdHours(day)) ? 'now' : 'later');

/** For the card form: { use, wallets, text }. Null while the switch is off: then the form is as it always was. */
function offered(booking, day, body = {}) {
  if (!switches.on('pay_wallets')) return null;
  const use = useFor(booking, day);
  const wallets = fitting(body.device, use, proven());
  return { use, wallets, text: wallets.length ? null : 'Type in your card. Apple Pay and Google Pay can\'t be used for this visit on this device.' };
}

/** A card as it is kept on the visit. One from a wallet says so: its last digits are not those on the card in the home's hand. */
function named(card, allowed) {
  const wallet = card?.wallet?.type;
  if (!switches.on('pay_wallets') || !Object.hasOwn(NAMES, wallet || '')) return card?.brand || 'card';
  if (!String(allowed || '').split(',').includes(wallet)) throw new CrewDayError(422, 'WALLET_NOT_HERE', `${NAMES[wallet]} can't be used for this visit. Type in your card instead.`);
  return `${NAMES[wallet]} (${String(card.brand || 'card').replace(/^\w/, (c) => c.toUpperCase())})`.slice(0, 40);
}

/** POST /visits/:id/card-setup: the card form as ever, and which wallets may be in it. What was offered stands at the payment company, so nothing else can be saved with this form. */
async function setup(booking, day, body = {}) {
  const form = await require('./cards').setup(booking);
  const pay = offered(booking, day, body);
  if (!pay) return form;
  if (!pay.wallets.length) return { ...form, pay_with: pay };
  try {
    await require('../../stripe/getStripeClient').getStripeClient().setupIntents.update(form.setup_intent_id, { metadata: { wallets: pay.wallets.join(',') } });
    return { ...form, pay_with: pay };
  } catch (err) {
    // The card form stands. A wallet that isn't on record there would only be refused afterwards.
    logger.warn('crewDay.wallets_not_offered', { bookingId: booking.id, error: err.message });
    return { ...form, pay_with: offered(booking, day, {}) };
  }
}

module.exports = { NAMES, proven, fitting, useFor, offered, setup, named };
