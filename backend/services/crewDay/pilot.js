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
 * Which days and which hours stands in RULES. The last hour goes by the visit's own date. Every paid day needs two people at Pantopus who
 * accepted to be on duty, one first and one as backup (./duty.js).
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
  until: [{ since: '2000-01-01', to: '15:00' }, { since: '2027-02-15', to: '16:00' }], duty_days: [3, 4, 5, 6], first_weekday: 3 };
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
const needsDuty = (date) => RULES.duty_days.includes(DateTime.fromISO(String(date)).weekday);
const weekday = (date) => DateTime.fromISO(String(date)).toFormat('cccc');
/** By when it is known whether a day takes place: noon on the day before. "Friday noon" */
const noonBefore = (date) => `${DateTime.fromISO(String(date)).minus({ days: 1 }).toFormat('cccc')} noon`;
const unsureTitle = (date) => `This ${weekday(date)} isn't sure yet`;
const unsureText = (date) => `${unsureTitle(date)}. You hear by ${noonBefore(date)}.`;
const DUTY_TEXT = {
  day: () => 'Pantopus needs somebody on duty that day. Save it and open it: we hear that you want it, and tell you once somebody is there.',
  looking: () => 'Pantopus is looking for somebody to be on duty that day. We tell you once somebody is there. Until then the day stays a draft.',
  open: () => 'Pantopus needs somebody on duty that day. We heard that you want it, and tell you once somebody is there. The day stays a draft.',
  opened: (date) => `${unsureText(date)} Until then it takes no new homes.`,
  one: () => 'This day takes no new homes right now. The ones that reserved carry on.',
  off: (date) => `This ${weekday(date)} can't take place, so it takes no new homes.`,
  guest: () => 'This day takes no new reservations right now. You can check your price and ask questions. No card is needed.',
  rain: () => 'Rain can move a day to this date only once somebody at Pantopus is on duty then. We are asked when it rains.',
  visit: () => 'Pantopus needs somebody on duty that day. We heard that you want it, and tell you once somebody is there. Or offer another day.',
  offer: () => 'Pantopus needs somebody on duty that day. We heard that this street chose you, and tell you once somebody is there. Then say yes here.',
  home: (date) => `That ${weekday(date)} isn't sure yet, so nothing changed. Try again later, or pick another day.`,
};
const dutyText = (kind, date) => DUTY_TEXT[kind](date);
const accepted = (one) => Boolean(one?.accepted_at) && !one.withdrawn_at;
const dutyOn = (day, date) => day?.pilot?.duty?.[date] || null;
/** Whether something new may be taken for this date as far as duty goes: both people have accepted. */
const dutyStands = (day, date) => !needsDuty(date) || (accepted(dutyOn(day, date)) && accepted(dutyOn(day, date).backup));
/** Noon of the day before, where the day is: then it is decided whether the date goes ahead. */
const decidedAt = (date, timezone) => DateTime.fromISO(String(date), { zone: timezone }).minus({ days: 1 }).set({ hour: 12 });
/**
 * Whether a visit that is reserved already may move to this date. To a Saturday, or once it was decided, only when both people have accepted.
 * To another day at once: staff hear that somebody is wanted, and noon of the day before decides like for any other (./duty.js).
 */
const mayMoveTo = (day, date) => (DateTime.fromISO(String(date)).weekday !== 6 && DateTime.now() < decidedAt(date, day.timezone)) || dutyStands(day, date);
/** Whether anybody at all is there. Without it no visit that hasn't begun may begin. */
const somebodyThere = (day, date) => !needsDuty(date) || accepted(dutyOn(day, date)) || accepted(dutyOn(day, date)?.backup);
/** Whether Pantopus called this date of the day off, since nobody was on duty. That is final: the day doesn't run then any more, and takes no week (./pilotWeek.js). */
const calledOff = (day, date = day?.service_date) => Boolean(dutyOn(day, date)?.off_at);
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
function whyNot(day, { duty = true } = {}) {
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
  if (duty && !dutyStands(day, day.service_date)) {
    const has = dutyOn(day, day.service_date);
    if (!OPENED.includes(day.status)) return no('NEEDS_DUTY', dutyText(has ? 'looking' : 'day', day.service_date), 'service_date');
    return no('NEEDS_DUTY', dutyText(has?.off_at ? 'off' : has?.decided_at ? 'one' : 'opened', day.service_date));
  }
  return null;
}
const forHome = (why) => (why.code === 'NEEDS_DUTY' ? dutyText('guest') : NOT_THIS_CREW);
/** Which of the three gates a refusal belongs to (./gates.js). Everything of the pilot's own limits is none of them. */
const gated = (error, code) => Object.assign(error, code === 'NEEDS_DUTY' ? { gate: 'people' } : {});
const refusal = ({ code, message, field }) => gated(new CrewDayError(field ? 422 : 409, code, message, field ? { field } : undefined), code);

/** Refuses a new paid commitment outside the pilot. The crew reads which rule; a home reads that this crew doesn't take any yet. */
function mustTake(reader, day, home = null, asked = {}) {
  const why = whyNot(day, asked);
  if (why) throw reader === 'crew' ? refusal(why) : gated(new CrewDayError(409, 'PAID_ROUTES_PAUSED', forHome(why)), why.code);
  if (home?.address_state && !inState(home.address_state)) throw new CrewDayError(409, 'PAID_ROUTES_PAUSED', NOT_THERE);
}
/** What a page says about this day: paidRoutes.view as it is, or closed for this one alone. */
function within(paid, reader, day, home = null, asked = {}) {
  if (!paid.open) return paid;
  const why = whyNot(day, asked);
  if (why) return { open: false, text: reader === 'crew' ? why.message : forHome(why) };
  return home?.address_state && !inState(home.address_state) ? { open: false, text: NOT_THERE } : paid;
}
/** Whether a draft may be opened, or only waits for somebody on duty: opening it is how Pantopus hears that a crew wants that Saturday (./duty.js). */
const mayOpen = (paid, day) => paid.open && !whyNot(day, { duty: false });
/** Only somebody on duty is missing for this day. */
const onlyDuty = (day) => whyNot(day)?.code === 'NEEDS_DUTY';
/** The same before there is a day: only whether this crew takes part. */
const takesPart = (businessUserId) => setting.crews().has(String(businessUserId || '').toLowerCase());
const forCrew = (paid, businessUserId) => (!paid.open || takesPart(businessUserId) ? paid : { open: false, text: whyNot({ business_user_id: businessUserId }).message });

/** A date that homes have and that isn't decided: not both have accepted yet. At noon the day before it is (./duty.js). */
const unsure = (day, date) => binds(day) && !dutyStands(day, date) && !dutyOn(day, date)?.decided_at;
/** Whether a visit of this date that hasn't begun may begin. */
const mayBegin = (day, date) => !binds(day) || somebodyThere(day, date);

/** Refuses another date for a visit. That somebody is on duty then is asked apart (./duty.js). */
function mustFit(day, to, { field = 'service_date' } = {}) {
  if (binds(day) && !fits(to)) throw new CrewDayError(422, 'PILOT_HOURS', whenText(to.date), { field });
}
/** Refuses a day a home would like, before anybody asks the crew. */
function mayBeOn(day, date, field) {
  if (binds(day) && !isDay(date)) throw new CrewDayError(422, 'PILOT_HOURS', `For now, visits are ${DAYS_TEXT}, ${hoursText(date)}. Name one of those days.`, { field });
}
function mustAllowExtras(day, reader = 'crew') {
  if (!setting.extras() || !binds(day) || !require('./trials').mayAddExtras(day)) throw new CrewDayError(409, 'PILOT_EXTRAS', reader === 'crew' ? 'Extra work isn\'t part of the pilot. Finish what was agreed, or offer another visit.' : 'Extra work can\'t be added right now. Nothing was added, and your original agreement stands.');
}

/** The hours for every date there is, for forms: [{ first, last, from, to, text }], `first` null for "until now", `last` null for "from then on". They hold for rain dates too. */
const hours = () => RULES.until.map((one, i) => ({ first: i ? one.since : null, last: RULES.until[i + 1] ? DateTime.fromISO(RULES.until[i + 1].since).minus({ days: 1 }).toISODate() : null, from: RULES.from, to: one.to, text: `${clock(RULES.from)} to ${clock(one.to)}` }));
/** For the crew's form and its day, so that it can say the limits before anybody taps. `binds_day`: whether they hold for this day's dates; null without one. */
const view = (businessUserId, day = null) => ({ on: true, binds_day: day ? !OPENED.includes(day.status) || binds(day) : null, takes_part: takesPart(businessUserId), services: [...setting.services()], days: RULES.days, days_text: DAYS_TEXT, from: RULES.from, to: lastHour(rules.todayIn()), hours_text: hoursText(rules.todayIn()), hours: hours(),
  rain_days: RULES.days, rain_text: RAIN_TEXT, max_radius_m: RULES.radius_m, extras: setting.extras() && require('./trials').mayAddExtras(day) });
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

module.exports = { RULES, setting, binds, withinHours, dayEnds, whyNot, mustTake, within, mayOpen, takesPart, forCrew, stillWorking, returnHours, lastHour, hours, hoursText, whenText, isDay, needsDuty, dutyStands, mayMoveTo, decidedAt, mayBegin, somebodyThere, calledOff, onlyDuty, unsure, unsureTitle, unsureText, noonBefore, weekday, dutyText, needsCover, mustFit, mayBeOn, mustAllowExtras, view, configured, TAKES_NONE, takesNone };
