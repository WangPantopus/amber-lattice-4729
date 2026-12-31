'use strict';

/**
 * How many homes really fit one offer or one day (docs/product/crew-day/README.md). The one count behind a crew's offer, the page of
 * its coming days and the forecast of a trip with a minimum.
 *
 * A home counts once, by its address, when all of it is true: it wants this work, in a month and on a kind of day that suit; it lies
 * in the area; it has no visit for that work already; and one of the listed prices is for a home like it. "Not sure" means a
 * private price, and that counts only once it was approved. Never more homes than still fit in places and in minutes.
 *
 * What a price is for: `takes` on a price option, { stories: [1, 2], guards: [false], … }, with the questions and answers of that work
 * (./scopes.js). An older option has none. Then "One story" and the like are read from its label, and any other label says nothing:
 * such a price is for every home whose own answers aren't "not sure".
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const interest = require('./interest');
const rules = require('./rules');
const scopes = require('./scopes');
const store = require('./store');

const { CrewDayError } = rules;
const KEYS = (service) => scopes.questions(service).map((one) => one.key);
const NUMBERS = [[/\b(one|1|single)[\s-]*(stor(y|ey|ies)|floor)/i, 1], [/\b(two|2)[\s-]*(stor|floor)/i, 2], [/\b(three|3)[\s-]*(stor|floor)/i, 3]];

/** `takes` as a form sends it, or null. Only questions and answers this work knows. */
function takesFrom(raw, service, field) {
  if (raw === undefined || raw === null) return null;
  const wrong = () => new CrewDayError(422, 'VALIDATION', 'Say which homes this price is for.', { field });
  if (typeof raw !== 'object' || Array.isArray(raw)) throw wrong();
  const known = KEYS(service);
  const out = {};
  for (const [key, values] of Object.entries(raw)) {
    if (!known.includes(key) || !Array.isArray(values) || !values.length || values.length > 5 || values.some((value) => value === null || !scopes.isAnswer(service, key, value))) throw wrong();
    out[key] = [...new Set(values)];
  }
  return Object.keys(out).length ? out : null;
}

/** What a price is for, or null when nothing says it. */
function takesOf(option, service) {
  if (option.takes) return option.takes;
  if (!interest.asks(service, 'stories')) return null;
  const words = String(option.label || '').replace(/\b(one|1)\s*(or|and|&|-|to)\s*(two|2)\s*(stor|floor)/i, 'one story two stor').replace(/\b(two|2)\s*(or|and|&|-|to)\s*(three|3)\s*(stor|floor)/i, 'two stories three stor');
  const stories = NUMBERS.filter(([pattern]) => pattern.test(words)).map(([, n]) => n);
  return stories.length ? { stories } : null;
}

/** Whether a listed price is for a home with these answers. */
function priced(fit, options, service) {
  const said = fit || {};
  // "Not sure" of anything goes to a private price.
  if (Object.entries(said).some(([key, value]) => value === null && KEYS(service).includes(key))) return false;
  return options.filter((option) => !option.needs_look && option.price_cents).some((option) => {
    const takes = takesOf(option, service);
    return !takes || Object.entries(takes).every(([key, values]) => values.includes(said[key]));
  });
}
/** Whether a home's own answers speak against this price, "not sure" too. What it never said is its own to know. */
const against = (fit, option, service) => Object.entries(takesOf(option, service) || {}).some(([key, values]) => fit?.[key] !== undefined && !values.includes(fit[key]));
/** Whether the date is a kind of day this home named. */
const dayFits = (days, date) => !days || days === 'any' || (DateTime.fromISO(date).weekday > 5 ? days === 'weekend' : days === 'weekday');

/** Pure: whether one home, { months, days, fit, point }, fits this offer or day. */
function fits(home, place) {
  return interest.wants(home.months, place.service_date) && dayFits(home.fit?.days, place.service_date) && rules.inArea(place, home) && priced(home.fit, place.price_options || [], place.service);
}

/** The visits these addresses have for this work, with any crew: Map of address → [{ status, service_date }]. */
async function visitsAt(keys, service) {
  const { data, error } = await store.inParts(keys, 50, (some) => supabaseAdmin.from('CrewDayBooking').select('address_key, status, service_date, day:crew_day_id!inner(service)').eq('day.service', service).in('address_key', some).in('status', rules.COMMITTED).limit(1000));
  if (error) throw store.unavailable('fits_visits', error);
  const map = new Map();
  for (const b of data || []) map.set(b.address_key, [...(map.get(b.address_key) || []), b]);
  return map;
}
/** Its wish is answered: a visit is on its way, or was made since it said so. Last year's isn't an answer to this year's wish. */
const answered = (visits, since) => (visits || []).some((b) => !['done', 'paid', 'payment_failed'].includes(b.status) || b.service_date >= String(since || '').slice(0, 10));

/**
 * How many homes behind these requests fit. `rows`, `keys`: as ./interest.js reads them. `room`: how many more can be taken; null when
 * nothing limits it. Answers { homes, text } with the text as a band, null for one or none.
 */
async function count(place, { requests, rows, keys, room = null }) {
  if (place.service === 'other') return { homes: 0, text: null };
  const homes = requests.flatMap((r) => [{ key: keys.get(String(r.id)), months: r.request_months, fit: r.pilot?.fit, since: r.created_at, latitude: r.center_latitude, longitude: r.center_longitude },
    ...(rows.get(String(r.id)) || []).map((row) => ({ key: row.address_key, months: row.months, fit: row.fit, since: row.created_at, latitude: row.latitude, longitude: row.longitude }))]);
  const suit = homes.filter((home) => home.key && fits(home, place));
  const visits = suit.length ? await visitsAt([...new Set(suit.map((home) => home.key))], place.service) : new Map();
  const all = new Set(suit.filter((home) => !answered(visits.get(home.key), home.since)).map((home) => home.key)).size;
  const n = room === null ? all : Math.min(all, Math.max(0, room));
  return { homes: n, text: interest.bandText(n) };
}
/** How many more homes places and minutes leave. `free`: minutes nobody has booked; null when the crew never said how long a home takes. */
const roomFor = (places, free, minutes) => (minutes && free !== null ? Math.min(places, Math.floor(free / minutes)) : places);

module.exports = { takesFrom, takesOf, against, priced, fits, count, roomFor };
