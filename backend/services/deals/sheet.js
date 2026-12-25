'use strict';

/**
 * What fills the short sheet of an instruction (docs/product/deal-agent/17-founder-review.md, 2.1): where a value could come from that the person hasn't
 * typed (`suggested`), what the closed row "Adjust negotiation preferences" has in it (`adjust_line`), and three check marks for what they get
 * (`get`). Only words and numbers beside the terms: nothing here is a term, and the permission is still `allowed`, whole.
 *
 * In this order: what they said in their request, a preference they approved, the typical price where there is enough to work it out. Never from their
 * limit or their minimum: a first offer worked out from it would tell the other side the limit. One that wouldn't fit inside it isn't cut to fit, it is
 * left out, and the sheet asks.
 */

const compare = require('./compare');
const words = require('./words');
const evidence = require('./items/evidence');
const facts = require('./items/facts');
const handoff = require('./items/handoff');

const LABEL = { said: 'You said so', preference: 'You prefer it', typical: 'Typical here' };
const from = (source, value, line = null) => ({ value, from: source, label: LABEL[source], line });

// ─── Where a value could come from ─────────────────────────────────────────

/** A first offer from what such a thing or such work costs here, or null. */
async function typicalFor(read) {
  const { terms } = read;
  // Pantopus says yes to posted prices there, and negotiates only once its owner names a first offer.
  if (terms.auto) return null;
  if (terms.role === 'poster') {
    if (!read.gig || !(Number(read.gig.estimated_duration) > 0)) return null;
    const typical = await compare.typicalPrice(read.gig);
    return typical && !(terms.limit_cents && typical.low_cents > terms.limit_cents) ? from('typical', typical.low_cents, typical.line) : null;
  }
  // Only what such things were sold for: what others ask isn't what they are worth.
  if (terms.role === 'buyer') {
    const prices = terms.kind && read.home ? await evidence.about({ kind: terms.kind, condition: terms.condition, point: read.home }) : null;
    return prices?.basis === 'sales' && !(terms.limit_cents && prices.median_cents > terms.limit_cents) ? from('typical', prices.median_cents, prices.line) : null;
  }
  if (terms.role === 'seller' && read.listing && !('private_id' in terms)) {
    const { listing } = read;
    const prices = await evidence.about({ kind: facts.kindOf(listing), condition: listing.condition, point: handoff.shownPoint(listing), except: { listingId: listing.id, sellerId: listing.user_id } });
    return prices.basis === 'sales' && prices.median_cents < terms.ask_cents && !(read.gross_cents && prices.median_cents < read.gross_cents) ? from('typical', prices.median_cents, prices.line) : null;
  }
  // A helper's is what they are left with by the hour, after their own travel: nobody else's price says that.
  return null;
}

/**
 * { field: { value, from, label, line } }, or null for a field nothing is known for that the sheet has to ask. `said`: the fields a request in words filled
 * in. `uses`: what a preference filled in or decides (learn/use.js).
 */
async function suggested(read, { said = [], uses = [] } = {}) {
  const { terms } = read;
  const out = {};
  if (terms.role === 'poster' && terms.must?.length && (read.gig?.requirements || []).length) out.must = from('said', terms.must, 'From your task.');
  uses.forEach((one) => { if (terms[one.field] != null) out[one.field] = from('preference', terms[one.field], one.line); });
  said.forEach((field) => { if (field in terms && terms[field] != null) out[field] = from('said', terms[field]); });
  const first = terms.role === 'helper' ? 'target_cents_per_hour' : 'target_cents';
  if (terms.level === 'negotiate' && !out[first]) out[first] = await typicalFor(read);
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
function get(terms, { times = null } = {}) {
  const negotiates = terms.level === 'negotiate';
  const { auto } = terms;
  return {
    poster: () => ['Every bid compared by the same list', negotiates ? 'Questions and offers written for you' : 'Changes drafted for you to send', auto ? 'One helper reserved for you to book' : negotiates ? 'The best one, ready for you to approve' : 'The one I’d pick, and why'],
    helper: () => (auto
      ? [`Up to ${words.numberWord(auto.most_jobs).toLowerCase()} ${words.plural(auto.most_jobs, 'job')}${times ? ` ${times}` : ''}, asked for you`, `At least ${words.dollars(terms.min_net_cents_per_hour)} an hour after the fee and your travel`, 'A notice for each, and time to withdraw']
      : negotiates ? ['Jobs that fit your hours and distance', 'Terms suggested and offers answered for you', 'Settled ones, ready for you to send'] : ['Jobs that fit your hours and distance', 'What each leaves you by the hour', 'Quiet until something fits']),
    buyer: () => ['The ones that fit, best first', negotiates ? 'Offers made and answered inside your total' : terms.ask ? 'Answers a listing doesn’t give' : 'What a listing leaves open, for you to ask', negotiates ? 'The best terms, ready for you to confirm' : 'Quiet until something fits'],
    seller: () => ['Every offer compared by what you receive', auto ? 'One offer inside your rules, accepted for you' : negotiates ? 'Offers answered inside your minimum' : 'The one I’d accept, and why', 'Buyers’ questions answered from what you confirmed'],
  }[terms.role]();
}

/** All of it for a preview. A price that can't be read leaves the field to be asked, never the sheet unread. */
async function of(read, given = {}) {
  const found = await suggested(read, given).catch((err) => { require('../../utils/logger').warn('deals.suggested_unread', { role: read.terms.role, error: err.message }); return {}; });
  return { suggested: found, adjust_line: adjustLine(read.terms), get: get(read.terms) };
}

module.exports = { of, adjustLine, get };
