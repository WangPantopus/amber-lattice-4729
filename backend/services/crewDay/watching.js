'use strict';

/**
 * The matcher (./groups.js), watching only: what it would have advised beside what really happened (docs/product/crew-day/README.md). It works on cases that
 * are handed in, made up or replayed from the past with somebody's approval, and never looks one up itself.
 *
 *  - No offer, visit, reservation, notice, calendar, price or payment depends on it, and it touches none. All it may write is its own result.
 *  - The result is sums and reasons: never which home or which crew. Homes and offers have made-up keys, and whatever else a case brings is
 *    refused rather than dropped, so that no address gets here by mistake.
 *  - It says what fits what a home said, and nothing of what a home would have paid or liked. One that said nothing is `not_on_record`.
 *  - CREW_DAY_MATCH_WATCH=on, off by default. In production it refuses whatever the setting says.
 */

const { match } = require('./groups');
const rules = require('./rules');

const { CrewDayError } = rules;
const KEPT = 'match_watch';
const MOST = { cases: 500, homes: 200, offers: 40 };
const REASONS = { same: 'The same crew as in fact', other_crew: 'Another crew than in fact', more: 'It would have found a trip, and in fact there was none', fewer: 'In fact there was a trip, and it would have found none', too_few: 'Neither: too few homes', full: 'Neither: the trips were full', not_on_record: 'Nothing on record that this home said yes to' };
const FIELDS = {
  case: ['source', 'approved', 'homes', 'offers', 'happened'], home: ['key', 'waited', 'visit', 'held', 'proceeds_cents', 'accepts'], yes: ['offer', 'first', 'proceeds_cents', 'price_cents'],
  offer: ['id', 'crew', 'date', 'from', 'to', 'room', 'min_homes', 'min_proceeds_cents', 'confirmed', 'reliability', 'waited'], happened: ['home', 'offer'],
};
// A letter or a short word, and a number: nothing that is an address, an email, a phone number or an id of ours.
const KEY = /^[A-Za-z]{1,12}[-_]?\d{0,3}$/;

const refuse = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
function only(thing, kind, where) {
  if (!thing || typeof thing !== 'object' || Array.isArray(thing)) throw refuse('This case can\'t be read.', where);
  const more = Object.keys(thing).find((key) => !FIELDS[kind].includes(key));
  if (more) throw refuse('A case has more in it than the matching needs. Take it out first.', `${where}.${more}`);
}
const list = (value, most, where) => { if (!Array.isArray(value) || value.length > most) throw refuse('This case can\'t be read.', where); return value; };
function key(value, where) { if (typeof value !== 'string' || !KEY.test(value)) throw refuse('Homes, crews and offers need made-up names, such as "home1".', where); }

/** One case, or a refusal that names what is wrong with it, and never repeats what it was. */
function checked(one, i) {
  const at = `cases.${i}`;
  only(one, 'case', at);
  if (!['made_up', 'replay'].includes(one.source)) throw refuse('Say whether a case is made up or replayed.', `${at}.source`);
  if (one.source === 'replay' && (!/^[0-9a-f-]{36}$/i.test(String(one.approved?.by || '')) || !(Date.parse(one.approved?.at) <= Date.now()))) throw refuse('A case from the past needs who approved it, and when.', `${at}.approved`);
  list(one.homes, MOST.homes, `${at}.homes`).forEach((home, n) => { only(home, 'home', `${at}.homes.${n}`); key(home.key, `${at}.homes.${n}.key`); list(home.accepts || [], MOST.offers, `${at}.homes.${n}.accepts`).forEach((yes) => { only(yes, 'yes', `${at}.homes.${n}.accepts`); key(yes.offer, `${at}.homes.${n}.accepts`); }); });
  list(one.offers, MOST.offers, `${at}.offers`).forEach((offer, n) => { only(offer, 'offer', `${at}.offers.${n}`); key(offer.id, `${at}.offers.${n}.id`); key(offer.crew, `${at}.offers.${n}.crew`); });
  list(one.happened || [], MOST.homes, `${at}.happened`).forEach((was) => { only(was, 'happened', `${at}.happened`); key(was.home, `${at}.happened`); key(was.offer, `${at}.happened`); });
  return one;
}

/** Whether it may run at all here. */
function mustBeAllowed(env = process.env) {
  // Staging runs as production does, and says that it is staging.
  if (env.APP_ENV === 'production' || (env.NODE_ENV === 'production' && env.APP_ENV !== 'staging')) throw new CrewDayError(403, 'NOT_IN_PRODUCTION', 'The matcher doesn\'t watch in production.');
  if (String(env.CREW_DAY_MATCH_WATCH || '').trim() !== 'on') throw new CrewDayError(409, 'WATCH_OFF', 'Watching is switched off.');
}

/** Pure: one case's advice beside what happened. */
function beside({ homes, offers, happened = [] }) {
  // The matcher gets a copy: what was handed in stays as it was.
  const advice = match(structuredClone({ homes, offers }));
  const advised = new Map(advice.trips.flatMap((trip) => trip.homes.map((home) => [home, trip.offer])));
  const was = new Map(happened.map((one) => [one.home, one.offer]));
  const why = new Map(advice.waiting.map((one) => [one.home, one.why]));
  const each = [...new Map(homes.map((home) => [home.key, home])).values()];
  const reasons = each.map((home) => {
    const [ours, theirs] = [advised.get(home.key), was.get(home.key)];
    if (ours && theirs) return ours === theirs ? 'same' : 'other_crew';
    if (ours) return 'more';
    // It went with a trip that it never said yes to here: the record is short, and the matcher isn't wrong.
    const said = new Set([home.visit, home.held, ...(home.accepts || []).map((yes) => yes.offer)].filter(Boolean));
    if (!said.size || (theirs && !said.has(theirs))) return 'not_on_record';
    return theirs ? 'fewer' : why.get(home.key) === 'full' ? 'full' : 'too_few';
  });
  const first = (placed) => each.filter((home) => { const at = placed.get(home.key); return at && (home.accepts || []).some((yes) => yes.offer === at && yes.first); }).length;
  const known = new Map(each.map((home) => [home.key, was.get(home.key)]).filter(([, offer]) => offer));
  return { homes: each.length, reasons, advice: { served: each.filter((home) => advised.has(home.key)).length, first: first(advised), trips: advice.trips.length }, fact: { served: known.size, first: first(known), trips: new Set(known.values()).size }, short: advice.short.length };
}

/** Pure but for the switch: all cases together. Answers sums and reasons alone. */
function watch(cases, { env = process.env } = {}) {
  mustBeAllowed(env);
  const all = list(cases, MOST.cases, 'cases').map(checked).map((one) => ({ source: one.source, ...beside(one) }));
  const add = (of) => all.reduce((total, one) => total + of(one), 0);
  const side = (which) => ({ served: add((one) => one[which].served), first: add((one) => one[which].first), trips: add((one) => one[which].trips) });
  const counts = Object.keys(REASONS).map((why) => ({ why, text: REASONS[why], homes: add((one) => one.reasons.filter((reason) => reason === why).length) })).filter((one) => one.homes);
  const [advice, fact] = [side('advice'), side('fact')];
  return { cases: { made_up: all.filter((one) => one.source === 'made_up').length, replay: all.filter((one) => one.source === 'replay').length }, homes: add((one) => one.homes), advice, fact, difference: { served: advice.served - fact.served, first: advice.first - fact.first, trips: advice.trips - fact.trips },
    better: all.filter((one) => one.advice.served > one.fact.served).length, worse: all.filter((one) => one.advice.served < one.fact.served).length, short: add((one) => one.short), reasons: counts,
    limits: ['It knows only what homes said yes to. What they would have paid or preferred isn\'t in it.', 'For a trip that depends on its proceeds, it can miss a better way to reach them.'], changes_nothing: true };
}

/** `watch`, and its result kept with the newest day, for staff alone. The one thing it writes. */
async function run(cases, { userId = null, env = process.env } = {}) {
  const seen = watch(cases, { env });
  const store = require('./store');
  const supabaseAdmin = require('../../config/supabaseAdmin');
  const { data: day, error } = await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable(KEPT, error);
  if (!day) return { ...seen, kept: false };
  const { cases: number, homes, advice, fact, difference, better, worse, short, reasons } = seen;
  const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, actor_user_id: userId, actor_role: userId ? 'operator' : 'system', kind: KEPT, visible_to: 'operator', data: { cases: number, homes, advice, fact, difference, better, worse, short, reasons: reasons.map((one) => ({ why: one.why, homes: one.homes })) } });
  if (unsaved) throw store.unavailable(KEPT, unsaved);
  return { ...seen, kept: true };
}

module.exports = { REASONS, mustBeAllowed, watch, run };
