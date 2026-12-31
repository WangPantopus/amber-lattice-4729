'use strict';

/**
 * Why an offer fits a home, and orders the home can choose (docs/product/crew-day/README.md). Beside ./beside.js, which says what differs.
 *
 *  - "What fits you" goes by what this home said of itself and by where it is, and by nothing else: its months, its kind of day, its
 *    area and whether a price is listed for a home like it. Never by the price, a rating, what neighbors say or what a crew pays.
 *  - Its reason stands beside every offer. Equal ones stay in the order they came, and the home reads that too.
 *  - A person with more than one home on the street gets no such order and no reason: "your home" would leave open which one, and the
 *    price beside it could be the other's.
 *  - It is one order of three. The page's own stays what it is, and nothing here is a recommendation.
 *  - Insurance is only ever said when the state's record shows it for that very day. Anything else is "not shown here": a home never
 *    reads that a day didn't open because of it (./insured.js).
 *  - Off until CREW_DAY_OFFER_REASONS is on (./switches.js). Then nothing here is asked and no field is there.
 */

const { DateTime } = require('luxon');

const { stillOpen } = require('./beside');
const fits = require('./fits');
const interest = require('./interest');
const rules = require('./rules');
const scopes = require('./scopes');

const on = () => require('./switches').on('offer_reasons');
const LIVE = ['pending', 'chosen'];
const INSURED = 'The state\'s record shows it for this day';
const NOT_SHOWN = 'Not shown here. Ask the crew';
const EQUAL = 'Offers that fit equally stand in the order they came.';

/** Each reason a sentence of its own. */
const sentence = (parts) => parts.map((text) => `${text[0].toUpperCase()}${text.slice(1)}.`).join(' ');
const monthOf = (date) => DateTime.fromISO(date).toFormat('LLLL');

/** What this home said that an offer can be held against. "Not sure" and no answer are kept alike (./interest.js), so neither counts as said. */
function said(home, service) {
  const months = home?.months?.length && !home.months.includes('any') ? home.months : null;
  const days = ['weekday', 'weekend'].includes(home?.fit?.days) ? home.fit.days : null;
  const kind = scopes.questions(service).some(({ key }) => (home?.fit?.[key] ?? null) !== null);
  return { months, days, kind };
}

/** What the listed prices say to a home that said something of itself: [place, words]. The same rules as the price beside it (./beside.js). */
function priceOf(options, fit, service) {
  if (fits.priced(fit, options, service)) return [0, 'it lists a price for a home like yours'];
  if (scopes.questions(service).some(({ key }) => fit[key] === null)) return [1, 'the crew sets your price itself, since not everything about your home is known yet'];
  if (options.some((option) => stillOpen(option, fit, service))) return [1, 'its price depends on something about your home that you haven\'t said yet'];
  return options.some((option) => option.needs_look) ? [1, 'the crew sets the price for a home like yours itself'] : [2, 'it lists no price for a home like yours'];
}

/** One offer: { place, fits, text }. The smaller `place`, the better it fits; `fits`: nothing the home said speaks against it. */
function reasonOf(offer, request, home) {
  const { months, days, kind } = said(home, request.service);
  const day = { service_date: offer.service_date, center_latitude: request.center_latitude, center_longitude: request.center_longitude, radius_m: offer.radius_m };
  const isWeekend = DateTime.fromISO(offer.service_date).weekday > 5;
  const against = [];
  const speaksFor = [];
  if (!rules.inArea(day, home)) against.push('your home is outside its area');
  if (months) (interest.wants(months, offer.service_date) ? speaksFor.push(`you named ${monthOf(offer.service_date)}`) : against.push(`you didn't name ${monthOf(offer.service_date)}`));
  if (days) (days === 'weekend') === isWeekend ? speaksFor.push(`it falls on a ${days}, as you asked`) : against.push(`it falls on a ${isWeekend ? 'weekend' : 'weekday'} and you asked for a ${days}`); // eslint-disable-line no-unused-expressions
  if (against.length) return { place: 2 + against.length, fits: false, text: sentence(against) };
  const [place, price] = kind ? priceOf(offer.price_options, home.fit, request.service) : [0, null];
  const all = [...speaksFor, ...(price ? [price] : [])];
  return { place, fits: place < 2, text: all.length ? sentence(all) : null };
}

/**
 * `offers`: the running ones of this street as the crews sent them, in the order they came. `home`: this person's own, { months, fit,
 * latitude, longitude }. `several`: this person has more than one home here. Null while it is off, and with fewer than two offers. `orders[].ids` holds every running offer once.
 */
function of(request, shown, offers, home, { several = false } = {}) {
  if (!on() || !home) return null;
  const running = new Set(shown.filter((offer) => LIVE.includes(offer.status) && !offer.open_day).map((offer) => String(offer.id)));
  const came = offers.filter((offer) => running.has(String(offer.id))).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  if (came.length < 2) return null;
  const suits = new Map(shown.map((offer) => [String(offer.id), Boolean(offer.fits_my_home)]));
  const reasons = new Map(came.map((offer) => [offer.id, several ? { place: 0, fits: suits.get(String(offer.id)), text: null } : reasonOf(offer, request, home)]));
  const ids = (list) => list.map((offer) => offer.id);
  const { months, days, kind } = said(home, request.service);
  const told = !several && (months || days || kind);
  return {
    reasons: came.map((offer) => ({ offer_id: offer.id, fits: reasons.get(offer.id).fits, text: reasons.get(offer.id).text })),
    orders: [
      // A home that said nothing gets no such order: there would be nothing behind it.
      ...(told ? [{ key: 'fit', label: 'What fits you', text: `By what you said about your home and when it suits you. ${EQUAL}`, ids: ids([...came].sort((a, b) => reasons.get(a.id).place - reasons.get(b.id).place)) }] : []),
      { key: 'day', label: 'Earliest day', text: 'The earliest day first.', ids: ids([...came].sort((a, b) => a.service_date.localeCompare(b.service_date) || rules.hhmm(a.window_start).localeCompare(rules.hhmm(b.window_start)))) },
      { key: 'came', label: 'As they came', text: 'The offer that came first is first.', ids: ids(came) },
    ],
    text: `${several ? 'You have more than one home here, so nothing is sorted by what fits you. ' : told ? '' : 'Say which months and days suit you, and what your home is like, to see what fits you. '}No crew can pay for a place, and Pantopus recommends none.`,
  };
}

/** These shown offers with `insurance_text`, read from the state's record for each one's own day. Unchanged while it is off, or with fewer than two running. */
async function withInsurance(shown) {
  const running = shown.filter((offer) => LIVE.includes(offer.status) && !offer.open_day);
  if (!on() || running.length < 2) return shown;
  const { covers } = require('./insured');
  const yes = new Map(await Promise.all(running.map(async (offer) => [offer.id, Boolean(offer.crew) && await covers(offer.crew.business_user_id, offer.service_date)])));
  // Where no record says anything, there is nothing to compare.
  if (![...yes.values()].some(Boolean)) return shown;
  return shown.map((offer) => (yes.has(offer.id) ? { ...offer, insurance_text: yes.get(offer.id) ? INSURED : NOT_SHOWN } : offer));
}

module.exports = { on, of, withInsurance, reasonOf };
