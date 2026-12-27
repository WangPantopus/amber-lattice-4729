'use strict';

/**
 * What fills the short sheet of an instruction (docs/product/deal-agent/17-founder-review.md, 2.1): where a value could come from that the person hasn't
 * typed (`suggested`), what the closed row "Adjust negotiation preferences" has in it (`adjust_line`), and three check marks for what they get
 * (`get`). Only words and numbers beside the terms: nothing here is a term, and the permission is still `allowed`, whole.
 *
 * In this order: what they said in their request; for what isn't an amount, a preference they approved; for a first offer, the typical price where there is
 * enough to work it out. No amount comes from memory, and none from their limit or their minimum: a first offer worked out from it would tell the other
 * side the limit. One that wouldn't fit inside it isn't moved to fit, it is left out, and the sheet asks.
 */

const gigPricing = require('../gig/gigPricingService');
const stripeService = require('../../stripe/stripeService');
const compare = require('./compare');
const takeHome = require('./takeHome');
const words = require('./words');
const { HANDLE } = require('./levels');
const evidence = require('./items/evidence');
const facts = require('./items/facts');
const handoff = require('./items/handoff');

const LABEL = { said: 'You said so', preference: 'You prefer it', typical: 'Typical here' };
const from = (source, value, line = null) => ({ value, from: source, label: LABEL[source], line });

/** Whether "Handle everything" is the level that is chosen, also while something it needs is still missing (levels.js). */
const handles = (read) => Boolean(read.terms.auto) || (read.levels || []).some((one) => one.id === HANDLE && one.chosen);

// ─── Where a value could come from ─────────────────────────────────────────

/**
 * A first offer from what such a thing or such work costs here: the low end for whoever pays, the high end for whoever is paid. Null when it isn't inside
 * their own limit, or is worse for them than the price that was asked: the field stays empty, and the sheet asks.
 */
async function typicalFor(read, userId) {
  const { terms } = read;
  if (terms.role === 'poster') {
    if (!read.gig || !(Number(read.gig.estimated_duration) > 0)) return null;
    const typical = await compare.typicalPrice(read.gig);
    return typical && !(terms.limit_cents && typical.low_cents > terms.limit_cents) ? from('typical', typical.low_cents, typical.line) : null;
  }
  // Only what such things were sold for: what others ask isn't what they are worth.
  if (terms.role === 'buyer') {
    const range = read.home && await evidence.typicalRange({ kind: terms.kind, condition: terms.condition, point: read.home });
    return range && !(terms.limit_cents && range.low_cents > terms.limit_cents) ? from('typical', range.low_cents, range.line) : null;
  }
  if (terms.role === 'seller') {
    // A private match has no prices of others beside it (contract 08, section 8).
    if (!read.listing || 'private_id' in terms) return null;
    const range = await evidence.typicalRange({ kind: facts.kindOf(read.listing), condition: read.listing.condition, point: handoff.shownPoint(read.listing) });
    return range && range.high_cents < terms.ask_cents && !(read.gross_cents && range.high_cents < read.gross_cents) ? from('typical', range.high_cents, range.line) : null;
  }
  return helperTypical(read, userId);
}
/**
 * A helper's first offer is what they are left with by the hour. So the high end for an hour of their work, less the fee and their own travel numbers:
 * nothing of it comes from their minimum. Only for one kind of work, whose price can be said.
 */
async function helperTypical({ terms, home }, userId) {
  if (terms.categories.length !== 1 || !home) return null;
  const typical = await gigPricing.getGigPriceBenchmark({ category: terms.categories[0], latitude: home.latitude, longitude: home.longitude, durationHours: 1 });
  if (!typical) return null;
  const high = Math.round(typical.high) * 100;
  const trip = { minutes: terms.trip_minutes || 0, miles: 0, cents_per_mile: 0, other_minutes: terms.other_minutes || 0 };
  const beside = trip.minutes + trip.other_minutes;
  // In whole dollars, down: a guess that promises too much would only be passed on.
  const perHour = Math.floor((takeHome.sums({ totalCents: high, workMinutes: 60, trip, feePct: await stripeService.getEffectiveFeeRate(userId) }).perHour || 0) / 100) * 100;
  if (perHour < 100 || (terms.min_net_cents_per_hour && perHour < terms.min_net_cents_per_hour)) return null;
  return from('typical', perHour, `Typical here: up to ${words.dollars(high)} for an hour of this work. That leaves about this after the fee${beside ? ` and ${words.minutesText(beside)} beside the work` : ''}.`);
}

/**
 * { field: { value, from, label, line } }, or null for a field nothing is known for that the sheet has to ask. `said`: the fields a request in words filled
 * in. `uses`: what a preference filled in or decides (learn/use.js).
 */
async function suggested(read, { said = [], uses = [], userId = null } = {}) {
  const { terms } = read;
  const out = {};
  if (terms.role === 'poster' && terms.must?.length && (read.gig?.requirements || []).length) out.must = from('said', terms.must, 'From your task.');
  uses.forEach((one) => { if (terms[one.field] != null) out[one.field] = from('preference', terms[one.field], one.line); });
  said.forEach((field) => { if (field in terms && terms[field] != null) out[field] = from('said', terms[field]); });
  const first = terms.role === 'helper' ? 'target_cents_per_hour' : 'target_cents';
  // "Handle everything" negotiates only once its owner names a first offer, so none is put to them there.
  if (terms.level === 'negotiate' && !handles(read) && !out[first]) out[first] = await typicalFor(read, userId);
  return out;
}

// ─── The closed row ────────────────────────────────────────────────────────

const LOADING = { buyer: 'Buyer handles all loading', seller: 'I help load' };
const WAY = { delivery: 'Delivery', pickup: 'Pickup', either: 'Pickup or delivery' };
/** "Starts at $70 · asks about four things". Null where the level has nothing in it to adjust. */
function adjustLine(terms) {
  const negotiates = terms.level === 'negotiate';
  const starts = !negotiates ? null : (cents, more = '') => (cents ? `Starts at ${words.dollars(cents)}${more}` : 'No first offer yet');
  const parts = {
    poster: () => (negotiates ? [starts(terms.target_cents), terms.questions?.length ? `asks about ${words.numberWord(terms.questions.length).toLowerCase()} ${words.plural(terms.questions.length, 'thing')}` : 'asks nothing'] : []),
    helper: () => [negotiates ? starts(terms.target_cents_per_hour, ' an hour') : terms.auto ? 'Posted prices only' : null, terms.trip_minutes ? `${words.minutesText(terms.trip_minutes)} travel` : null, terms.buffer_minutes ? `${words.minutesText(terms.buffer_minutes)} between jobs` : null],
    buyer: () => [negotiates ? starts(terms.target_cents) : null, WAY[terms.handoff], terms.condition ? `${facts.CONDITIONS[terms.condition]}${['good', 'fair'].includes(terms.condition) ? ' condition' : ''} or better` : null],
    seller: () => [negotiates ? starts(terms.target_cents) : null, LOADING[terms.loading] || null],
  }[terms.role]().filter(Boolean);
  if (!parts.length) return null;
  return words.capital(parts.map((part, i) => (i ? words.lower(part) : part)).join(' · '));
}

// ─── What they get ─────────────────────────────────────────────────────────

/** Three check marks: a summary, never the permission. They change with the level. */
function get(terms, { handle = Boolean(terms.auto) } = {}) {
  const negotiates = terms.level === 'negotiate';
  const { auto } = terms;
  return {
    poster: () => ['Every bid compared by the same list', negotiates ? 'Questions and offers written for you' : 'Changes drafted for you to send', handle ? 'One helper reserved for you to book' : negotiates ? 'The best one, ready for you to approve' : 'The one I’d pick, and why'],
    helper: () => (auto
      ? [`Up to ${words.numberWord(auto.most_jobs).toLowerCase()} ${words.plural(auto.most_jobs, 'job')}, asked for you`, terms.min_net_cents_per_hour ? `At least ${words.dollars(terms.min_net_cents_per_hour)} an hour after the fee and your travel` : 'Only posted prices that reach your minimum, once you’ve named it', 'A notice for each, and time to withdraw']
      : negotiates ? ['Jobs that fit your hours and distance', 'Terms suggested and offers answered for you', 'Settled ones, ready for you to send'] : ['Jobs that fit your hours and distance', 'What each leaves you by the hour', 'Quiet until something fits']),
    buyer: () => ['The ones that fit, best first', negotiates ? 'Offers made and answered inside your total' : terms.ask ? 'Answers a listing doesn’t give' : 'What a listing leaves open, for you to ask', negotiates ? 'The best terms, ready for you to confirm' : 'Quiet until something fits'],
    seller: () => ['Every offer compared by what you receive', handle ? 'One offer inside your rules, accepted for you' : negotiates ? 'Offers answered inside your minimum' : 'The one I’d accept, and why', 'Buyers’ questions answered from what you confirmed'],
  }[terms.role]();
}

/** All of it for a preview. A price that can't be read leaves the field to be asked, never the sheet unread. */
async function of(read, given = {}) {
  const found = await suggested(read, given).catch((err) => { require('../../utils/logger').warn('deals.suggested_unread', { role: read.terms.role, error: err.message }); return {}; });
  return { suggested: found, adjust_line: adjustLine(read.terms), get: get(read.terms, { handle: handles(read) }) };
}

module.exports = { of, adjustLine, get };
