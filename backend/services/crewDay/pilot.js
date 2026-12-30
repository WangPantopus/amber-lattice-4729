'use strict';

/**
 * The limits of the first paid Crew Days (docs/product/crew-day/README.md): who, what, where and when. They come on top of
 * ./paidRoutes.js, which says whether anything paid is taken at all.
 *
 *   CREW_DAY_PILOT_CREWS     the business ids that take part, with commas between them. Empty: nobody
 *   CREW_DAY_PILOT_SERVICE   the one kind of work, a key of rules.SERVICES. Empty: none
 *   CREW_DAY_PILOT_EXTRAS=on paid extra work at the home. Anything else: off
 *
 * The rest is written here, since no setting should widen it. Looked at anew at every step, so a crew that is taken off the list
 * takes nothing new from that minute. Drafts, questions, prices and requests stay open to everybody, and a home that reserved
 * keeps its terms and its date: a new date is only checked for its day and its hours.
 *
 * A day that was opened before these rules (`binds`) takes no new home and no extra, but the homes it has move by the rule it was
 * opened with: one to three dates, on any day and at any hours. Apps in the stores send two or three, and it may have no rain date.
 */

const { DateTime } = require('luxon');

const rules = require('./rules');

const { CrewDayError } = rules;
const RULES = { states: new Set(['WA', 'WASHINGTON']), timezones: new Set(['America/Los_Angeles']), radius_m: 400, days: [2, 3, 4], rain_days: [2, 3, 4, 5], from: '10:00', to: '14:00' };
const setting = {
  crews: () => new Set(String(process.env.CREW_DAY_PILOT_CREWS || '').toLowerCase().split(',').map((id) => id.trim()).filter((id) => /^[0-9a-f-]{36}$/.test(id))),
  services: () => new Set([String(process.env.CREW_DAY_PILOT_SERVICE || '').trim()].filter((key) => rules.SERVICE_KEYS.includes(key))),
  extras: () => String(process.env.CREW_DAY_PILOT_EXTRAS || '').trim() === 'on',
};

const DAYS_TEXT = 'Tuesday to Thursday';
const HOURS_TEXT = '10 AM to 2 PM';
const WHEN_TEXT = 'In the pilot, Crew Days run Tuesday to Thursday between 10 AM and 2 PM.';
const RAIN_TEXT = 'A rain date can also be a Friday, at the same hours. Every home says yes to it by itself.';
const NOT_THIS_CREW = 'This crew doesn\'t take paid reservations yet. You can check your price and ask questions. No card is needed.';
const NOT_THERE = 'Paid Crew Days are only in Washington for now. You can check your price and ask questions. No card is needed.';

const inState = (state) => RULES.states.has(String(state || '').trim().toUpperCase());
/** Whether a visit may be on this day at these hours, as the clock on that street says them. */
function fits({ date, window_start: start, window_end: end }, { rain = false } = {}) {
  const day = DateTime.fromISO(String(date || ''));
  const [from, to] = [rules.hhmm(start), rules.hhmm(end)];
  return day.isValid && (rain ? RULES.rain_days : RULES.days).includes(day.weekday) && Boolean(from && to) && from >= RULES.from && from < to && to <= RULES.to;
}
/** Whether a day was opened under these rules. One from before carries no mark. */
const binds = (day) => day?.pilot?.payout_rules === 1;
const OPENED = ['open', 'in_progress'];
const TAKES_NONE = 'This day was opened before paid Crew Days began, so it takes no new homes. The ones that reserved carry on.';
/** Whether a day is from before the pilot: it goes on for its homes, and nobody new can reserve. */
const takesNone = (day) => OPENED.includes(day?.status) && !binds(day);
/** Whether a stretch, as the clock on that street says it, lies wholly within the pilot's hours. */
const withinHours = (from, to) => from.toFormat('HH:mm') >= RULES.from && to.toFormat('HH:mm') <= RULES.to && from < to;
const dayEnds = (date, timezone) => rules.localInstant(date, RULES.to, timezone);
const no = (code, message, field = null) => ({ code, message, field });

/** The first rule a day doesn't keep, { code, message, field } in its crew's words, or null. `day`: a day, a form or an offer as one. */
function whyNot(day) {
  if (!setting.crews().has(String(day.business_user_id || '').toLowerCase())) return no('PILOT_CREW', 'Paid Crew Days start with a few crews in Washington. You can save a draft, answer questions and send prices.');
  if (takesNone(day)) return no('PILOT_DAY', TAKES_NONE);
  const services = setting.services();
  if (!services.has(day.service)) {
    const [only] = [...services];
    return no('PILOT_SERVICE', only ? `In the pilot, Crew Days are for ${rules.SERVICES[only].label.toLowerCase()} only.` : 'The pilot\'s kind of work isn\'t set yet.', 'service');
  }
  if (!inState(day.state) || !RULES.timezones.has(day.timezone)) return no('PILOT_AREA', 'In the pilot, Crew Days are in Washington only.', 'state');
  if (!(Number(day.radius_m) > 0 && Number(day.radius_m) <= RULES.radius_m)) return no('PILOT_AREA', `In the pilot, a Crew Day reaches ${RULES.radius_m} meters at most, about a quarter mile.`, 'radius_m');
  const at = { date: day.service_date, window_start: day.window_start, window_end: day.window_end };
  if (!fits(at)) return no('PILOT_HOURS', WHEN_TEXT, fits({ ...at, window_start: RULES.from, window_end: RULES.to }) ? 'window_start' : 'service_date');
  if (day.pilot?.rain_date && !fits(day.pilot.rain_date, { rain: true })) return no('PILOT_HOURS', 'In the pilot, a rain date is a Tuesday to Friday between 10 AM and 2 PM.', 'rain_date');
  return null;
}
const refusal = ({ code, message, field }) => new CrewDayError(field ? 422 : 409, code, message, field ? { field } : undefined);

/** Refuses a new paid commitment outside the pilot. The crew reads which rule; a home reads that this crew doesn't take any yet. */
function mustTake(reader, day, home = null) {
  const why = whyNot(day);
  if (why) throw reader === 'crew' ? refusal(why) : new CrewDayError(409, 'PAID_ROUTES_PAUSED', NOT_THIS_CREW);
  if (home?.address_state && !inState(home.address_state)) throw new CrewDayError(409, 'PAID_ROUTES_PAUSED', NOT_THERE);
}
/** What a page says about this day: paidRoutes.view as it is, or closed for this one alone. */
function within(paid, reader, day, home = null) {
  if (!paid.open) return paid;
  const why = whyNot(day);
  if (why) return { open: false, text: reader === 'crew' ? why.message : NOT_THIS_CREW };
  return home?.address_state && !inState(home.address_state) ? { open: false, text: NOT_THERE } : paid;
}
/** The same before there is a day: only whether this crew takes part. */
const takesPart = (businessUserId) => setting.crews().has(String(businessUserId || '').toLowerCase());
const forCrew = (paid, businessUserId) => (!paid.open || takesPart(businessUserId) ? paid : { open: false, text: whyNot({ business_user_id: businessUserId }).message });

/** Refuses another date for a visit. `rain`: the date is the day's own rain date, the only one that may be a Friday. */
function mustFit(day, to, { rain = false, field = 'service_date' } = {}) {
  if (binds(day) && !fits(to, { rain })) throw new CrewDayError(422, 'PILOT_HOURS', rain ? 'In the pilot, a rain date is a Tuesday to Friday between 10 AM and 2 PM.' : WHEN_TEXT, { field });
}
/** Refuses a day a home would like, before anybody asks the crew. */
function mayBeOn(day, date, field) {
  if (binds(day) && !RULES.days.includes(DateTime.fromISO(date).weekday)) throw new CrewDayError(422, 'PILOT_HOURS', `For now, visits are ${DAYS_TEXT}, ${HOURS_TEXT}. Name one of those days.`, { field });
}
function mustAllowExtras(day, reader = 'crew') {
  if (!setting.extras() || !binds(day)) throw new CrewDayError(409, 'PILOT_EXTRAS', reader === 'crew' ? 'Extra work isn\'t part of the pilot. Finish what was agreed, or offer another visit.' : 'Extra work can\'t be added right now. Nothing was added, and your original agreement stands.');
}

/** For the crew's form and its day, so that it can say the limits before anybody taps. `binds_day`: whether they hold for this day's dates; null without one. */
const view = (businessUserId, day = null) => ({ on: true, binds_day: day ? !OPENED.includes(day.status) || binds(day) : null, takes_part: takesPart(businessUserId), services: [...setting.services()], days: RULES.days, days_text: DAYS_TEXT, from: RULES.from, to: RULES.to, hours_text: HOURS_TEXT,
  rain_days: RULES.rain_days, rain_text: RAIN_TEXT, max_radius_m: RULES.radius_m, extras: setting.extras() });
/** Homes of this day that are still being worked on after the pilot's hours, for whoever is on duty until the last one is done. */
function stillWorking(day, rows, now = DateTime.now()) {
  const at = now.setZone(day.timezone);
  if (!['open', 'in_progress'].includes(day.status) || at.toFormat('HH:mm') < RULES.to) return null;
  const homes = rows.filter((b) => b.service_date === at.toISODate() && rules.ON_ROUTE.includes(b.status) && !b.missed_at && !b.cant_get_in_at && !rules.asking(b)).length;
  return homes ? { homes, text: `Still working after ${DateTime.fromFormat(RULES.to, 'HH:mm').toFormat('h a')}: ${homes === 1 ? '1 home' : `${homes} homes`} to go.` } : null;
}
/** The hours a free return visit begins with, and whether another time needs somebody at Pantopus to say that they are there. */
const RETURN_HOURS = { window_start: RULES.from, window_end: RULES.to };
const needsCover = (day, to) => binds(day) && !fits(to);
/** For staff: what the founder has set, and what is missing. */
function configured() {
  const [crews, services] = [[...setting.crews()], [...setting.services()]];
  return { crews, services, extras: setting.extras(), missing: [...(crews.length ? [] : ['No crew is named.']), ...(services.length ? [] : ['No kind of work is named.'])] };
}

module.exports = { RULES, TAKES_NONE, setting, binds, takesNone, withinHours, dayEnds, whyNot, mustTake, within, takesPart, forCrew, stillWorking, RETURN_HOURS, needsCover, mustFit, mayBeOn, mustAllowExtras, view, configured };
