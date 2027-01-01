'use strict';

/**
 * What makes a trip worthwhile for its crew (docs/product/crew-day/README.md): what it may say of an offer, whether that is reached, and whether a trip may be
 * accepted by itself. Pure: it reads nothing and writes nothing.
 *
 *  - What is left for the crew is after Pantopus's commission and the card's fee where the crew bears it, and without the sales tax, whoever hands that on.
 *  - The cents of one home come from ./reconcile.js, which holds the payments against the same rules. Where that can't say, nothing is made up here.
 *  - `reached` tells beforehand. Whether a trip goes is decided once, by the database and only from cards that hold (crew_day_decide_held), which adds up
 *    the same cents.
 *  - What isn't known is never taken for a yes: a trip is then not accepted by itself, and the crew is asked as usual.
 *  - A home never reads a sum, and what Pantopus gets is no reason for or against a trip.
 */

const { share } = require('./reconcile');
const rules = require('./rules');

const { CrewDayError } = rules;
const FIELDS = ['min_proceeds_cents', 'max_stops', 'minutes', 'travel_minutes', 'stories', 'packages', 'accepts_itself'];
const MOST = { proceeds_cents: 10000000, stories: [1, 2, 3] };
// As the database takes it, a number or its digits.
const LEAST = /^[1-9][0-9]{0,7}$/;
const HOME_TEXT = 'Goes ahead once enough work is booked on this street.';

const invalid = (field, message) => new CrewDayError(422, 'VALIDATION', message, { field: `worth.${field}` });
const m = (cents) => rules.formatReceipt(cents);
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const whole = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const given = (value) => value !== null && value !== undefined && value !== '';

const specified = (row) => Boolean(row?.worth && Object.keys(row.worth).length);
const byProceeds = (row) => Object.hasOwn(row?.worth || {}, 'min_proceeds_cents');

// A closed day is not evidence that each visit and card hold has ended.
const closedShort = (day) => byProceeds(day) && day.status === 'cancelled' &&
  day.cancelled_by === 'system' && day.cancel_reason === 'minimum_not_met';
const closingVisit = (b, day) => closedShort(day) && rules.LEAVABLE.includes(b.status) && !b.started_at;

// No server-only evidence is copied into a day, template or client field.
const fieldsOf = (row) => Object.fromEntries(FIELDS.filter((k) => Object.hasOwn(row?.worth || {}, k)).map((k) => [k, row.worth[k]]));
const forDay = (offer) => {
  const fields = fieldsOf(offer);
  delete fields.accepts_itself;
  return fields;
};

// A price without the requested evidence cannot establish that a home fits.
function fitsHome(row, id, stories) {
  if (!specified(row)) return true;
  const option = row.price_options?.find((one) => one.id === id);
  const w = row.worth;
  return Boolean(option && !option.needs_look && option.price_cents > 0 &&
    (!w.packages || w.packages.includes(id)) && (!w.stories || w.stories.includes(stories)));
}

// New options get server ids. Match a temporary id in this very submission
// once, by package name for packages (the parser orders them by tier).
function fromForm(input, { raw, options, capacity, minutes, offer = false }) {
  const fixed = options.filter((o) => !o.needs_look && o.price_cents > 0);
  let value = input;
  if (Array.isArray(input?.packages) && raw) {
    const ids = input.packages.map((id) => {
      if (typeof id !== 'string' || !id || raw.filter((o) => o.id === id).length !== 1) throw invalid('packages', 'Pick each price from this list.');
      const index = raw.findIndex((o) => o.id === id);
      const row = raw[index];
      return (row.package ? options.find((o) => o.package === row.package) : options[index])?.id;
    });
    value = { ...input, packages: ids };
  }
  const worth = parse(value, { max_stops: Math.min(capacity ?? rules.CAPACITY.max, rules.CAPACITY.max),
    minutes, packages: fixed.map((o) => o.id) });
  if (worth.accepts_itself && !offer) throw invalid('accepts_itself', 'Choose this separately for one offer.');
  return worth;
}

// ── What a crew may say ────────────────────────────────────────

function number(input, field, { least, most, words }) {
  if (!Number.isInteger(input[field]) || input[field] < least || input[field] > most) throw invalid(field, words);
  return input[field];
}
function choice(input, field, known, words) {
  const list = input[field];
  if (!Array.isArray(list) || !list.length || list.some((one) => !known.includes(one)) || new Set(list).size !== list.length) throw invalid(field, words);
  return known.filter((one) => list.includes(one));
}

/**
 * The crew's own words for one offer, checked: only what was said, {} for nothing. `limits`, each the smaller of the pilot's and the crew's own:
 * { max_stops, minutes, packages: [id of a price option of this offer] }. Refuses with `field`, "worth.max_stops" for one.
 */
function parse(input, limits) {
  if (input === null || input === undefined) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new CrewDayError(422, 'VALIDATION', 'Say what makes the trip worthwhile.', { field: 'worth' });
  const other = Object.keys(input).find((key) => !FIELDS.includes(key));
  if (other) throw invalid(other, 'This can\'t be asked of a trip.');
  const out = {};
  if (given(input.min_proceeds_cents)) out.min_proceeds_cents = number(input, 'min_proceeds_cents', { least: 1, most: MOST.proceeds_cents, words: `Enter what should be left for you, up to ${m(MOST.proceeds_cents)}.` });
  if (given(input.max_stops)) out.max_stops = number(input, 'max_stops', { least: 1, most: limits.max_stops, words: `Enter 1 to ${count(limits.max_stops, 'home')}.` });
  if (given(input.minutes)) out.minutes = number(input, 'minutes', { least: 15, most: limits.minutes, words: `Enter 15 to ${limits.minutes} minutes for the whole route.` });
  if (given(input.travel_minutes)) out.travel_minutes = number(input, 'travel_minutes', { least: 0, most: out.minutes ?? limits.minutes, words: `Enter 0 to ${out.minutes ?? limits.minutes} minutes between the homes.` });
  if (given(input.stories)) out.stories = choice(input, 'stories', MOST.stories, 'Pick from one, two or three stories.');
  if (given(input.packages)) out.packages = choice(input, 'packages', limits.packages, 'Pick from the prices of this offer.');
  if (given(input.accepts_itself)) {
    if (typeof input.accepts_itself !== 'boolean') throw invalid('accepts_itself', 'Say yes or no.');
    if (input.accepts_itself) out.accepts_itself = true;
  }
  return out;
}

// ── Whether it is reached ──────────────────────────────────────

/**
 * What one home leaves the crew, in cents, or null where nobody can say. `home`: { total_cents, tax_cents, tax_rate_bp, tax_collected_by (null for terms of before),
 * fee_pct, card_by: crew | pantopus, card_fee_cents }. The last one is what was agreed for the charge, an estimate until the bank has said it.
 */
function leaves(home) {
  const [total, tax] = [whole(home.total_cents), whole(home.tax_cents ?? 0)];
  const pct = given(home.fee_pct) ? Number(home.fee_pct) : NaN;
  const card = home.card_by === 'crew' ? whole(home.card_fee_cents) : 0;
  const collector = home.tax_collected_by ?? null;
  if (!total || tax === null || tax > total || !(pct >= 0 && pct <= 100) || card === null || !['crew', 'pantopus'].includes(home.card_by) || !['crew', 'pantopus', null].includes(collector)) return null;
  const agreed = share({ total, base: total - tax, tax, tip: 0, rate_bp: home.tax_rate_bp || null, collector, pct, card, card_by: home.card_by, tip_card: false }, 0);
  // Tax that Pantopus collects is off it already.
  return agreed && agreed.crew - (agreed.tax_all - agreed.tax);
}

/**
 * Whether these homes are enough: { enough, homes, cents, missing: { homes, cents }, why, text }. With a number of homes and a least sum, both. `cents` is null when one
 * home's part isn't known, and so is `missing.cents` then. `why`, when it isn't enough: `homes`, `proceeds` or `unknown`. `text` is for the crew alone. Each home once: the caller
 * hands in one line for an address.
 */
function reached({ worth = {}, min_homes: minHomes = null, homes }) {
  const each = homes.map(leaves);
  const cents = each.includes(null) ? null : each.reduce((sum, one) => sum + one, 0);
  const said = Object.hasOwn(worth || {}, 'min_proceeds_cents');
  const least = !said ? 0 : LEAST.test(String(worth.min_proceeds_cents)) ? Number(worth.min_proceeds_cents) : null;
  // A trip by its proceeds needs one home at least, as in the database.
  const missing = { homes: Math.max(0, (minHomes ?? (said ? 1 : 0)) - homes.length), cents: !said ? 0 : cents === null || least === null ? null : Math.max(0, least - cents) };
  const why = missing.homes ? 'homes' : missing.cents === null ? 'unknown' : missing.cents ? 'proceeds' : null;
  const parts = [missing.homes ? `${count(missing.homes, 'more home')}` : null, missing.cents ? `${m(missing.cents)} more for you` : null].filter(Boolean);
  return { enough: why === null, homes: homes.length, cents, missing, why, text: why === null ? null : why === 'unknown' ? 'What one of these homes leaves you isn\'t known yet.' : `Needs ${parts.join(' and ')}.` };
}

// ── Whether it is accepted by itself ───────────────────────────

const WHY = {
  off: 'You decide about this trip yourself.', homes: 'Not enough homes yet.', proceeds: 'Not enough is left for you yet.', unknown: 'What one of these homes leaves you isn\'t known yet.',
  stops: 'More homes than you take by itself.', stories: 'One home has more stories than you take by itself.', packages: 'One home wants work that you don\'t take by itself.',
  minutes: 'The route takes longer than you said.', travel: 'The way between the homes is longer than you said.', payouts: 'Your payouts aren\'t ready.', documents: 'Your documents aren\'t complete.',
  calendar: 'You have something else at that time.', calendar_unknown: 'We can\'t tell whether you are free then.',
};
const no = (why) => ({ ok: false, why, text: WHY[why] });

/**
 * Whether the crew's yes, given beforehand, covers this very trip: { ok, why, text }, `why` the first reason against it.
 * `trip`: { min_homes, homes: [{ ...a home as for `leaves`, option_id, stories }], minutes, travel_minutes }. `crew`: { payouts, documents, free }, each true only when it is so at this moment.
 * Anything that isn't known counts against it.
 */
function accepts({ worth = {}, trip, crew }) {
  if (worth?.accepts_itself !== true) return no('off');
  if (!trip.homes.length) return no('homes');
  const seen = reached({ worth, min_homes: trip.min_homes ?? null, homes: trip.homes });
  if (!seen.enough) return no(seen.why);
  // Its sum is told to nobody and asked by nobody, but a home whose terms can't be read is no home to say yes to.
  if (seen.cents === null) return no('unknown');
  if (given(worth.max_stops) && !(trip.homes.length <= worth.max_stops)) return no('stops');
  if (worth.stories && trip.homes.some((home) => !worth.stories.includes(home.stories))) return no('stories');
  if (worth.packages && trip.homes.some((home) => !worth.packages.includes(home.option_id))) return no('packages');
  if (given(worth.minutes) && !(whole(trip.minutes) !== null && trip.minutes <= worth.minutes)) return no('minutes');
  if (given(worth.travel_minutes) && !(whole(trip.travel_minutes) !== null && trip.travel_minutes <= worth.travel_minutes)) return no('travel');
  if (crew.payouts !== true) return no('payouts');
  if (crew.documents !== true) return no('documents');
  if (crew.free !== true) return no(crew.free === false ? 'calendar' : 'calendar_unknown');
  return { ok: true, why: null, text: null };
}

// ── Words ──────────────────────────────────────────────────────

const STORIES = { 1: 'one', 2: 'two', 3: 'three' };
/** What the crew said, for the crew alone, a sentence each. `labels`: the names of the offer's prices, by id. */
function forCrew(worth, labels = {}) {
  const w = worth || {};
  return [
    given(w.min_proceeds_cents) ? `Goes ahead once ${m(Number(w.min_proceeds_cents))} is left for you, after Pantopus's and the card's fee and without sales tax.` : null,
    given(w.max_stops) ? `At most ${count(w.max_stops, 'home')}.` : null,
    given(w.minutes) ? `At most ${count(w.minutes, 'minute')} for the whole route.` : null,
    given(w.travel_minutes) ? `At most ${count(w.travel_minutes, 'minute')} between the homes.` : null,
    w.stories ? `Only homes with ${w.stories.map((n) => STORIES[n]).join(' or ')} ${w.stories.length === 1 && w.stories[0] === 1 ? 'story' : 'stories'}.` : null,
    w.packages ? `Only ${w.packages.map((id) => labels[id] || 'a price that is gone').join(', ')}.` : null,
    w.accepts_itself ? 'A trip that fits all of this is accepted by itself. You hear it at once.' : null,
  ].filter(Boolean);
}
/** The one sentence a home reads of it, never with a sum: null when the trip depends on nothing. */
function forHome(worth, minHomes = null) {
  if (Object.hasOwn(worth || {}, 'min_proceeds_cents')) return HOME_TEXT;
  return minHomes ? `Goes ahead with ${count(minHomes, 'home')}.` : null;
}

module.exports = { closedShort, closingVisit, fieldsOf, forDay, fitsHome, specified, byProceeds, fromForm, FIELDS, WHY, parse, leaves, reached, accepts, forCrew, forHome };
