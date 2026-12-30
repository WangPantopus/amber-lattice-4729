'use strict';

/**
 * The limits of the first paid Crew Days (docs/product/crew-day/README.md): who, what, where and when. They come on top of
 * ./paidRoutes.js, which says whether anything paid is taken at all.
 *
 *   CREW_DAY_PILOT_CREWS     the business ids that take part, with commas between them. Empty: nobody
 *   CREW_DAY_PILOT_SERVICE   the one kind of work, a key of rules.SERVICES. Empty: none
 *   CREW_DAY_PILOT_EXTRAS=on paid extra work at the home. Anything else: off
 *   CREW_DAY_PILOT_DAYS_A_WEEK  visit days a week over all crews (./pilotWeek.js). Anything but 1 to 7: one
 *
 * The rest is written here, since no setting should widen it. Looked at anew at every step, so a crew that is taken off the list
 * takes nothing new from that minute. Drafts, questions, prices and requests stay open to everybody, and a home that reserved
 * keeps its terms and its date: a new date is only checked for its day and its hours.
 *
 * Which days and which hours stands in RULES. The last hour goes by the visit's own date. A Saturday needs somebody at Pantopus who
 * accepted to be on duty (./duty.js).
 *
 * A day that was opened before these rules (`binds`) takes no new home and no extra, but the homes it has move by the rule it was
 * opened with: one to three dates, on any day and at any hours. Apps in the stores send two or three, and it may have no rain date.
 */

const { DateTime } = require('luxon');

const rules = require('./rules');

const { CrewDayError } = rules;
const OPENED = ['open', 'in_progress'];
const RULES = { states: new Set(['WA', 'WASHINGTON']), timezones: new Set(['America/Los_Angeles']), radius_m: 400, days: [3, 4, 5, 6], from: '10:00',
  // The last hour, from each date on.
  until: [{ since: '2000-01-01', to: '15:00' }, { since: '2027-02-15', to: '16:00' }], duty_weekday: 6, first_weekday: 3 };
const setting = {
  crews: () => new Set(String(process.env.CREW_DAY_PILOT_CREWS || '').toLowerCase().split(',').map((id) => id.trim()).filter((id) => /^[0-9a-f-]{36}$/.test(id))),
  services: () => new Set([String(process.env.CREW_DAY_PILOT_SERVICE || '').trim()].filter((key) => rules.SERVICE_KEYS.includes(key))),
  extras: () => String(process.env.CREW_DAY_PILOT_EXTRAS || '').trim() === 'on',
  daysAWeek: () => { const n = Number(String(process.env.CREW_DAY_PILOT_DAYS_A_WEEK || '').trim() || 1); return Number.isInteger(n) && n >= 1 && n <= 7 ? n : 1; },
};

const DAYS_TEXT = 'Wednesday to Saturday';
const clock = (time) => DateTime.fromFormat(time, 'HH:mm').toFormat('h:mm a').replace(':00', '');
/** The one place that says until when a visit on this date may last: "15:00". */
const lastHour = (date) => RULES.until.filter((one) => one.since <= String(date)).pop().to;
/** "10 AM to 3 PM" */
const hoursText = (date) => `${clock(RULES.from)} to ${clock(lastHour(date))}`;
const whenText = (date) => `In the pilot, Crew Days run ${DAYS_TEXT} between ${clock(RULES.from)} and ${clock(lastHour(date))}.`;
const RAIN_TEXT = 'A rain date is one of the same days, at the same hours. Every home says yes to it by itself.';
const isDay = (date) => RULES.days.includes(DateTime.fromISO(String(date)).weekday);
const needsDuty = (date) => Boolean(RULES.duty_weekday) && DateTime.fromISO(String(date)).weekday === RULES.duty_weekday;
const DUTY_TEXT = {
  day: 'A Saturday needs somebody at Pantopus on duty. Save the day as a draft and open it: we hear of it and look for somebody. Or pick another day.',
  looking: 'Pantopus is looking for somebody to be on duty that Saturday. We tell you once somebody is there. Until then the day stays a draft.',
  open: 'A Saturday needs somebody at Pantopus on duty. We heard that you want this one, and tell you once somebody is there. The day stays a draft.',
  opened: 'This Saturday isn\'t sure yet. You hear by Friday noon. Until then it takes no new homes.',
  off: 'This Saturday can\'t take place, so it takes no new homes.',
  guest: 'This day takes no new reservations right now. You can check your price and ask questions. No card is needed.',
  rain: 'Rain can move a day to a Saturday only once somebody at Pantopus is on duty then. Another day needs nobody.',
  visit: 'A Saturday needs somebody at Pantopus on duty. We heard that you want this one, and tell you once somebody is there. Or offer another day.',
  home: 'That Saturday isn\'t sure yet, so nothing changed. Try again later, or pick another day.',
};
/** Whether a visit of this day may be taken for this date as far as duty goes. */
function dutyStands(day, date) {
  if (!needsDuty(date)) return true;
  const duty = day?.pilot?.duty?.[date];
  return Boolean(duty?.accepted_at) && !duty.withdrawn_at;
}
/** Whether Pantopus called this date of the day off, since nobody was on duty. That is final: the day doesn't run then any more, and takes no week (./pilotWeek.js). */
const calledOff = (day, date = day?.service_date) => Boolean(day?.pilot?.duty?.[date]?.off_at) && !dutyStands(day, date);
/** Why a date without anybody on duty can't be taken, in its crew's words. */
const dutyText = (day, date) => (calledOff(day, date) ? DUTY_TEXT.off : OPENED.includes(day?.status) ? DUTY_TEXT.opened : day?.pilot?.duty?.[date] ? DUTY_TEXT.looking : DUTY_TEXT.day);
const NOT_THIS_CREW = 'This crew doesn\'t take paid reservations yet. You can check your price and ask questions. No card is needed.';
const NOT_THERE = 'Paid Crew Days are only in Washington for now. You can check your price and ask questions. No card is needed.';

const inState = (state) => RULES.states.has(String(state || '').trim().toUpperCase());
/** Whether a visit may be on this day at these hours, as the clock on that street says them. */
function fits({ date, window_start: start, window_end: end }) {
  const day = DateTime.fromISO(String(date || ''));
  const [from, to] = [rules.hhmm(start), rules.hhmm(end)];
  return day.isValid && RULES.days.includes(day.weekday) && Boolean(from && to) && from >= RULES.from && from < to && to <= lastHour(day.toISODate());
}
/** Whether a day was opened under these rules. One from before carries no mark. */
const binds = (day) => day?.pilot?.payout_rules === 1;
const TAKES_NONE = 'This day was opened before paid Crew Days began, so it takes no new homes. The ones that reserved carry on.';
/** Whether a day is from before the pilot: it goes on for its homes, and nobody new can reserve. */
const takesNone = (day) => OPENED.includes(day?.status) && !binds(day);
/** Whether a stretch, as the clock on that street says it, lies wholly within the pilot's hours. */
const withinHours = (from, to) => from.toFormat('HH:mm') >= RULES.from && to.toFormat('HH:mm') <= lastHour(from.toISODate()) && from < to;
const dayEnds = (date, timezone) => rules.localInstant(date, lastHour(date), timezone);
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
  if (!fits(at)) return no('PILOT_HOURS', whenText(day.service_date), isDay(day.service_date) ? 'window_start' : 'service_date');
  if (day.pilot?.rain_date && !fits(day.pilot.rain_date)) return no('PILOT_HOURS', `${whenText(day.pilot.rain_date.date)} A rain date too.`, 'rain_date');
  if (!dutyStands(day, day.service_date)) return no('NEEDS_DUTY', dutyText(day, day.service_date), OPENED.includes(day.status) ? null : 'service_date');
  return null;
}
const forHome = (why) => (why.code === 'NEEDS_DUTY' ? DUTY_TEXT.guest : NOT_THIS_CREW);
const refusal = ({ code, message, field }) => new CrewDayError(field ? 422 : 409, code, message, field ? { field } : undefined);

/** Refuses a new paid commitment outside the pilot. The crew reads which rule; a home reads that this crew doesn't take any yet. */
function mustTake(reader, day, home = null) {
  const why = whyNot(day);
  if (why) throw reader === 'crew' ? refusal(why) : new CrewDayError(409, 'PAID_ROUTES_PAUSED', forHome(why));
  if (home?.address_state && !inState(home.address_state)) throw new CrewDayError(409, 'PAID_ROUTES_PAUSED', NOT_THERE);
}
/** What a page says about this day: paidRoutes.view as it is, or closed for this one alone. */
function within(paid, reader, day, home = null) {
  if (!paid.open) return paid;
  const why = whyNot(day);
  if (why) return { open: false, text: reader === 'crew' ? why.message : forHome(why) };
  return home?.address_state && !inState(home.address_state) ? { open: false, text: NOT_THERE } : paid;
}
/** Whether a draft may be opened, or only waits for somebody on duty: opening it is how Pantopus hears that a crew wants that Saturday (./duty.js). */
const mayOpen = (paid, day) => paid.open && [undefined, 'NEEDS_DUTY'].includes(whyNot(day)?.code);
/** The same before there is a day: only whether this crew takes part. */
const takesPart = (businessUserId) => setting.crews().has(String(businessUserId || '').toLowerCase());
const forCrew = (paid, businessUserId) => (!paid.open || takesPart(businessUserId) ? paid : { open: false, text: whyNot({ business_user_id: businessUserId }).message });

/** A Saturday that homes have and nobody is on duty for. Until Friday noon somebody may still accept (./duty.js). */
const unsure = (day, date) => binds(day) && !dutyStands(day, date);

/** Refuses another date for a visit. That somebody is on duty on a Saturday is asked apart (./duty.js). */
function mustFit(day, to, { field = 'service_date' } = {}) {
  if (binds(day) && !fits(to)) throw new CrewDayError(422, 'PILOT_HOURS', whenText(to.date), { field });
}
/** Refuses a day a home would like, before anybody asks the crew. */
function mayBeOn(day, date, field) {
  if (binds(day) && !isDay(date)) throw new CrewDayError(422, 'PILOT_HOURS', `For now, visits are ${DAYS_TEXT}, ${hoursText(date)}. Name one of those days.`, { field });
}
function mustAllowExtras(day, reader = 'crew') {
  if (!setting.extras() || !binds(day)) throw new CrewDayError(409, 'PILOT_EXTRAS', reader === 'crew' ? 'Extra work isn\'t part of the pilot. Finish what was agreed, or offer another visit.' : 'Extra work can\'t be added right now. Nothing was added, and your original agreement stands.');
}

/** The hours for every date there is, for forms: [{ first, last, from, to, text }], `first` null for "until now", `last` null for "from then on". They hold for rain dates too. */
const hours = () => RULES.until.map((one, i) => ({ first: i ? one.since : null, last: RULES.until[i + 1] ? DateTime.fromISO(RULES.until[i + 1].since).minus({ days: 1 }).toISODate() : null, from: RULES.from, to: one.to, text: `${clock(RULES.from)} to ${clock(one.to)}` }));
/** For the crew's form and its day, so that it can say the limits before anybody taps. `binds_day`: whether they hold for this day's dates; null without one. */
const view = (businessUserId, day = null) => ({ on: true, binds_day: day ? !OPENED.includes(day.status) || binds(day) : null, takes_part: takesPart(businessUserId), services: [...setting.services()], days: RULES.days, days_text: DAYS_TEXT, from: RULES.from, to: lastHour(rules.todayIn()), hours_text: hoursText(rules.todayIn()), hours: hours(),
  rain_days: RULES.days, rain_text: RAIN_TEXT, max_radius_m: RULES.radius_m, extras: setting.extras() });
/** Homes of this day that are still being worked on after the pilot's hours, for whoever is on duty until the last one is done. */
function stillWorking(day, rows, now = DateTime.now()) {
  const at = now.setZone(day.timezone);
  if (!['open', 'in_progress'].includes(day.status) || at.toFormat('HH:mm') < lastHour(at.toISODate())) return null;
  const homes = rows.filter((b) => b.service_date === at.toISODate() && rules.ON_ROUTE.includes(b.status) && !b.missed_at && !b.cant_get_in_at && !rules.asking(b)).length;
  return homes ? { homes, text: `Still working after ${clock(lastHour(at.toISODate()))}: ${homes === 1 ? '1 home' : `${homes} homes`} to go.` } : null;
}
/** The hours a free return visit begins with, and whether another time needs somebody at Pantopus to say that they are there. */
const returnHours = (date) => ({ window_start: RULES.from, window_end: lastHour(date) });
const needsCover = (day, to) => binds(day) && (!fits(to) || !dutyStands(day, to.date));
/** For staff: what the founder has set, and what is missing. */
function configured() {
  const [crews, services] = [[...setting.crews()], [...setting.services()]];
  return { crews, services, extras: setting.extras(), missing: [...(crews.length ? [] : ['No crew is named.']), ...(services.length ? [] : ['No kind of work is named.'])] };
}

module.exports = { RULES, TAKES_NONE, setting, binds, takesNone, withinHours, dayEnds, whyNot, mustTake, within, mayOpen, takesPart, forCrew, stillWorking, returnHours, lastHour, hours, hoursText, whenText, isDay, needsDuty, dutyStands, calledOff, dutyText, unsure, DUTY_TEXT, needsCover, mustFit, mayBeOn, mustAllowExtras, view, configured };
