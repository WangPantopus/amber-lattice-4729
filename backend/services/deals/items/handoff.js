'use strict';

/**
 * How an item changes hands (docs/product/deal-agent/07-items-contract.md, section 4): when it can be picked up, whether and where the seller
 * brings it and for how much, and who loads. Hours are the seller's, by the clock where the item is. The exact address is never here: it
 * stays with the step that shows it today.
 */

const Joi = require('joi');
const { timezoneFromCoordinates } = require('../../../utils/timezone');
const { applyLocationPrivacy, listingSearchPoint } = require('../../marketplace/locationPrivacy');
const words = require('../words');
const terms = require('../terms');
const places = require('../places');
const facts = require('./facts');
const { DealError } = require('../switches');

const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LOADS = ['buyer', 'seller'];
const MINUTE = 60 * 1000;
const HOUR_MS = 60 * MINUTE;
const DAYS_AHEAD = 14;
// Nobody can be ready sooner than this after a yes, and an hour is what is agreed on inside a longer window.
const LEAD_MS = 60 * MINUTE;
const SLOT_MS = HOUR_MS;

const windows = Joi.array().min(1).max(7).items(Joi.object({
  days: Joi.array().items(Joi.number().integer().min(1).max(7)).min(1).max(7).unique().required(), from: Joi.string().pattern(HHMM).required(), to: Joi.string().pattern(HHMM).required(),
}));
const schema = Joi.object({
  pickup: Joi.object({ windows: windows.required() }).allow(null).default(null),
  delivery: Joi.object({ miles: Joi.number().integer().min(1).max(50).required(), price_cents: Joi.number().integer().min(0).max(100000).required(), windows: windows.required() }).allow(null).default(null),
  loading: Joi.string().valid(...LOADS).allow(null).default(null),
}).allow(null);

/** What a seller offers, checked: { pickup, delivery, loading, zone }, or null for nothing said. */
function clean(given, { listing, zone, free = false }) {
  if (given === null) return null;
  const { value, error } = schema.validate(given, { abortEarly: true, stripUnknown: true });
  if (error) throw new DealError(400, 'HANDOFF_INVALID', 'Check the pickup and delivery times.', { field: error.details[0]?.path?.join('.') || null });
  if (!value.pickup && !value.delivery) throw new DealError(400, 'HANDOFF_EMPTY', 'Choose pickup, delivery or both.');
  // The checkout never charges for something free, so a price for bringing it could only be a surprise.
  if (free && value.delivery?.price_cents) throw new DealError(400, 'FREE_DELIVERY', 'Something free can’t have a price for delivery.', { field: 'delivery.price_cents' });
  const tidy = (list) => list.map(({ days, from, to }) => {
    if (from >= to) throw new DealError(400, 'HANDOFF_INVALID', 'A time has to end after it starts.', { field: 'windows' });
    return { days: [...days].sort((a, b) => a - b), from, to };
  });
  return {
    pickup: value.pickup && { windows: tidy(value.pickup.windows) },
    delivery: value.delivery && { ...value.delivery, windows: tidy(value.delivery.windows) },
    loading: value.loading, zone: timezoneFromCoordinates(listing.latitude, listing.longitude, zone || null) || zone || 'America/Los_Angeles',
  };
}

const zoneOf = (listing) => listing.handoff?.zone || timezoneFromCoordinates(listing.latitude, listing.longitude, 'America/Los_Angeles');

/** The point a stranger is shown, or the nearest to it that searches use: never the stored one. */
const shownPoint = (listing) => listingSearchPoint(listing, applyLocationPrivacy(listing, null));
/** Miles from a person's home to the item, as browse measures them. Null when either has no place. */
const milesTo = (listing, home) => places.milesBetween(home, shownPoint(listing));
/** Whether the seller brings it to this person: true, false, or null when it can't be known. */
function reaches(listing, home) {
  const delivery = listing.handoff?.delivery;
  if (!delivery) return false;
  const miles = milesTo(listing, home);
  return miles == null ? null : miles <= delivery.miles;
}

/**
 * The hours one way of handing over leaves open, soonest first: [{ start, end }] in ms. A long window gives its first free hour; `longest` its
 * whole length instead, for a form to choose from. `by`: over before then.
 */
function slots(part, zone, { now = Date.now(), by = Infinity, longest = false } = {}) {
  const out = [];
  const today = words.at(now, zone).startOf('day');
  const soonest = Math.ceil((now + LEAD_MS) / (30 * MINUTE)) * 30 * MINUTE;
  for (let day = 0; day <= DAYS_AHEAD; day += 1) {
    const at = today.plus({ days: day });
    for (const window of (part?.windows || []).filter((one) => one.days.includes(at.weekday))) {
      const clock = (time) => { const [hour, minute] = time.split(':').map(Number); return at.set({ hour, minute }).toMillis(); };
      const [opens, closes] = [clock(window.from), Math.min(clock(window.to), by)];
      const start = Math.max(opens, soonest);
      // Half an hour is enough to hand something over; less is as good as gone.
      if (closes - start < 30 * MINUTE) continue;
      out.push({ start, end: longest ? closes : Math.min(start + SLOT_MS, closes) });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Whether these hours lie in one of the seller's windows. */
function inWindows(part, zone, window) {
  if (!part || !window) return false;
  const [from, to] = [words.at(window.start, zone), words.at(window.end, zone)];
  const [a, b] = [from.toFormat('HH:mm'), to.toFormat('HH:mm')];
  return from.hasSame(to, 'day') && part.windows.some((one) => one.days.includes(from.weekday) && one.from <= a && b <= one.to);
}

/** "Mon–Fri · 4–6 PM; Sat · 9 AM–noon" */
const windowsText = (part) => part.windows.map(terms.windowText).join('; ');
const priceText = (cents) => (cents ? words.dollars(cents) : 'free');
const loadingText = (loading, reader) => ({ buyer: reader === 'buyer' ? 'You handle it' : 'Buyer handles it', seller: reader === 'seller' ? 'You handle it' : 'The seller helps load' }[loading] || 'Left open');

/** What the listing says about it, for everyone: null when the seller hasn't said. `home`: the reader's, to say whether delivery reaches them. */
function view(listing, { home = null, hours = true } = {}) {
  const handoff = listing.handoff;
  if (!handoff) return null;
  const { pickup, delivery, loading } = handoff;
  const reach = delivery && home ? reaches(listing, home) : null;
  return {
    pickup: pickup && { line: hours ? `Pickup · ${windowsText(pickup)}` : 'Pickup', windows: hours ? pickup.windows : [] },
    delivery: delivery && {
      line: `Delivery within ${delivery.miles} ${words.plural(delivery.miles, 'mile')} · ${delivery.price_cents ? words.dollars(delivery.price_cents) : 'Free'}`, when: hours ? windowsText(delivery) : null, miles: delivery.miles, price_cents: delivery.price_cents, windows: hours ? delivery.windows : [],
      reaches_you: reach, reach_line: reach === true ? 'They bring it to you.' : reach === false ? 'Your home is farther than they deliver.' : null,
    },
    loading, loading_line: pickup ? (loading === 'buyer' ? 'You load it yourself.' : loading === 'seller' ? 'The seller helps load.' : facts.KINDS[facts.kindOf(listing)]?.big ? 'Who loads isn’t said.' : null) : null,
    zone: handoff.zone,
  };
}

module.exports = { schema, LOADS, HOUR_MS, LEAD_MS, clean, zoneOf, shownPoint, milesTo, reaches, slots, inWindows, windowsText, priceText, loadingText, view };
