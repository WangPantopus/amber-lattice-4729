'use strict';

/**
 * The hours in which Pantopus may hold somebody's card by itself (docs/product/deal-agent/20-hold-hours-contract.md): 8 AM to 9 PM unless they change that, apart for the week and
 * the weekend. A range, also past midnight, or "Any time", which is a value of its own: hours that are missing are no permission. By the clock at their home. The database asks them
 * at each hold (item_hold_window); here is what may be chosen, and how it is said. The rules are the same whatever the card is held for: only the words differ (`what`: a thing, or a helper for a task).
 */

const Joi = require('joi');
const words = require('../words');

const DEFAULT = Object.freeze({ from: '08:00', to: '21:00' });
// What 3.0.0 offers: two ranges, each on one day. Anything newer offers every quarter of an hour.
const WIDEST = Object.freeze({ from: '00:00', to: '23:45' });
const DAYS = ['week', 'weekend'];
const LEAST = 60;
const DAY = 24 * 60;

const time = Joi.string().pattern(/^([01]\d|2[0-3]):(00|15|30|45)$/);
// Both at once says neither: a route drops what it doesn't know, and would leave "any time" of it.
const day = Joi.alternatives().try(Joi.object({ any: Joi.boolean().strict().valid(true).required(), from: Joi.forbidden(), to: Joi.forbidden() }), Joi.object({ from: time.required(), to: time.required(), any: Joi.forbidden() })).required();
const schema = Joi.object({ week: day, weekend: day });

const minutes = (text) => { const [hour, minute] = text.split(':').map(Number); return hour * 60 + minute; };
const lengthOf = ({ from, to }) => (minutes(to) - minutes(from) + DAY) % DAY;
const isPast = (one) => !one.any && minutes(one.to) <= minutes(one.from);
const isSame = (a, b) => (a.any || b.any ? Boolean(a.any && b.any) : a.from === b.from && a.to === b.to);
const isAny = (hours) => DAYS.some((key) => hours[key].any);
/** Whether any of them lie between 9 PM and 8 AM: a booking then is free to cancel until the morning (21-hiring-hold-contract.md, section 9.1). */
const isNight = (hours) => DAYS.some((key) => hours[key].any || isPast(hours[key]) || minutes(hours[key].from) < 8 * 60 || minutes(hours[key].to) > 21 * 60);

/** What is wrong with them: { day, line }, or null. */
function problem(hours) {
  for (const key of DAYS) {
    const one = hours[key];
    if (one.any) continue;
    if (one.from === one.to) return { day: key, line: 'Choose two different times, or “Any time”.' };
    if (lengthOf(one) < LEAST) return { day: key, line: 'Leave at least an hour.' };
  }
  return null;
}

const hourText = (text, now) => words.hour(now.set({ hour: Number(text.slice(0, 2)), minute: Number(text.slice(3)) }));
/** "8 AM to 9 PM", "6 PM to 2 AM", "Any time" */
const rangeText = (one, now) => (one.any ? 'Any time' : `${hourText(one.from, now)} to ${hourText(one.to, now)}`);
/** Both in one line: "8 AM to 9 PM", "8 AM to 9 PM, weekends any time" */
const text = (hours, now) => (isSame(hours.week, hours.weekend) ? rangeText(hours.week, now) : `${rangeText(hours.week, now)}, weekends ${hours.weekend.any ? 'any time' : rangeText(hours.weekend, now)}`);

const SAID = Object.freeze({
  item: {
    title: 'When Pantopus can purchase for me', goes: 'Looking, negotiating and sending an offer in your name.', waits: 'Every hold, with all of its 30 minutes.', does: 'reserves',
    any: { title: 'Any time', line: 'A hold can come while you sleep, and the 30 minutes to cancel without a reason may pass. You can still cancel until the handover, with a reason.' },
  },
  task: {
    title: 'When Pantopus can book for me', goes: 'Comparing, and negotiating where you let me.', waits: 'Every booking, with its first 30 minutes.', does: 'books',
    any: { title: 'Any time', line: 'A booking can come while you sleep. You can still cancel it for free until 8:30 AM, or until two hours before the work if that comes first.' },
  },
});
/** Read above the button when they chose it for any of the days, else null. For a task under a range in the night too: it has a fee, and until when it is free is said there. */
const warning = (hours, what = 'item') => ((what === 'task' ? isNight(hours) : isAny(hours)) ? SAID[what].any.line : null);

/** What the page of the hours draws. `sheet`: before they agree, with what is so unless they change it, and with what only 3.0.0 reads. */
function view(hours, now, { sheet = false, what = 'item' } = {}) {
  const said = SAID[what];
  const range = hours.week.any ? hours.weekend : hours.week;
  const last = range.any ? null : now.set({ hour: Number(range.to.slice(0, 2)), minute: Number(range.to.slice(3)) }).minus({ minutes: 30 });
  const usual = rangeText(DEFAULT, now);
  return {
    ...Object.fromEntries(DAYS.map((key) => [key, { ...hours[key], text: rangeText(hours[key], now) }])),
    title: said.title, any_hour: { title: 'Goes on at any hour', line: said.goes },
    // By itself: an app that moves the clocks says the rest anew, and with "Any time" on both days there is no `waits`.
    waits_first: said.waits, waits: last && { title: 'Waits for your hours', line: `${said.waits} With “until ${hourText(range.to, now)}” the last one is at ${words.hour(last)}.` },
    any: said.any, ...(what === 'task' ? { night: { from: DEFAULT.to, to: DEFAULT.from, line: said.any.line } } : {}), past_midnight: 'The hours belong to the day on which they begin.', step_minutes: 15, least_minutes: LEAST,
    ...(sheet ? { about: `Pantopus ${said.does} only from ${usual} unless you change this. You can choose other hours, or turn them off.`, widest: WIDEST, line: `Pantopus ${said.does} only in these hours. They’re yours to change.` } : {}),
  };
}

/** As a part of a sentence: { when: "only from 8 AM to 9 PM", begins } */
function saidOf(hours, now) {
  const same = isSame(hours.week, hours.weekend);
  const said = (one) => {
    if (one.any) return 'at any time of day or night';
    const past = !isPast(one) || one.to === '00:00' ? '' : minutes(one.to) < DAY / 2 ? ' the next morning' : ' the next day';
    return `only from ${rangeText(one, now)}${past}`;
  };
  return {
    when: same ? said(hours.week) : `${said(hours.week)} on weekdays, and ${said(hours.weekend)} on weekends`,
    begins: !same && DAYS.some((key) => isPast(hours[key]) && hours[key].to !== '00:00') ? ' The day on which the hours begin counts.' : '',
  };
}
/** How the permission says them, in the person's own words, as a sentence or two. */
function sentences(hours, now) {
  const asleep = 'also while I sleep. The 30 minutes in which I can cancel without a reason may then pass before I see it.';
  if (isSame(hours.week, hours.weekend) && hours.week.any) return `I chose no hours. Pantopus may hold the card at any time of day or night, ${asleep}`;
  const { when, begins } = saidOf(hours, now);
  return `Pantopus holds the card ${when}, by the clock at my home.${begins}${isAny(hours) ? ` At any time means ${asleep}` : ''}`;
}
/** The same for a task, whose sentence goes on with the month (`never`). */
function taskSentences(hours, now, never) {
  if (isSame(hours.week, hours.weekend) && hours.week.any) return `I chose no hours. Pantopus may hold the card at any time of day or night, also while I sleep, and ${never}`;
  const { when, begins } = saidOf(hours, now);
  return `Pantopus holds the card ${when} by the clock at my home, and ${never}${begins}${isAny(hours) ? ' At any time means also while I sleep.' : ''}`;
}

module.exports = { DEFAULT, WIDEST, schema, problem, isSame, isAny, isNight, text, rangeText, view, warning, sentences, taskSentences };
