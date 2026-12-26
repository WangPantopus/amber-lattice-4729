'use strict';

/**
 * Days, times and money as the deal agent's screens say them: "Sat · 9 AM–noon", "Fri at 4 PM", "$72.25"
 * (docs/product/deal-agent/design-revision-2.html). Written here once, so three apps say the same thing.
 */

const { DateTime } = require('luxon');
const { zoneOr } = require('../ai/assistantKit');

const at = (value, zone) => DateTime.fromMillis(value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value), { zone: zoneOr(zone) });
const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const numberWord = (count) => NUMBERS[count] || String(count);
const plural = (count, one, many = `${one}s`) => (count === 1 ? one : many);
const listed = (words, last = 'and') => (words.length <= 1 ? words[0] || '' : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`);
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/** For the middle of a sentence. "TV stand" and "IKEA shelf" stay as they are. */
const lower = (text) => (/^[A-Z][A-Z0-9]/.test(text) ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`);

/** "$85", "$72.25"; a minus is the real one: "−$12.75". */
function dollars(cents, { always = false } = {}) {
  const whole = Math.abs(Math.round(cents));
  const text = !always && whole % 100 === 0 ? (whole / 100).toLocaleString('en-US') : (whole / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${cents < 0 ? '−' : ''}$${text}`;
}

/** "9 AM", "9:30 AM", "noon", "midnight". */
function hour(time) {
  if (time.minute === 0 && time.hour === 12) return 'noon';
  if (time.minute === 0 && time.hour === 0) return 'midnight';
  return time.toFormat(time.minute ? 'h:mm a' : 'h a');
}

/** "10–11 AM", "9 AM–noon", "11 AM–1 PM". */
function range(from, to) {
  const sameHalf = from.toFormat('a') === to.toFormat('a') && from.hasSame(to, 'day') && !(from.hour % 12 === 0 && from.minute === 0) && !(to.hour % 12 === 0 && to.minute === 0);
  return `${sameHalf ? from.toFormat(from.minute ? 'h:mm' : 'h') : hour(from)}–${hour(to)}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** "Sat"; more than six days away "Sat, Jan 9". */
const shortDay = (time, now) => (Math.abs(time.startOf('day').diff(now.startOf('day'), 'days').days) <= 6 ? time.toFormat('ccc') : time.toFormat('ccc, LLL d'));
/** "Saturday"; more than six days away "Saturday, January 9". */
const longDay = (time, now) => (Math.abs(time.startOf('day').diff(now.startOf('day'), 'days').days) <= 6 ? time.toFormat('cccc') : time.toFormat('cccc, LLLL d'));
/** "Today", "Tomorrow", else "Sat" or "Sat, Jan 9" */
const nearDay = (time, now) => { const days = Math.round(time.startOf('day').diff(now.startOf('day'), 'days').days); return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : shortDay(time, now); };
/** "Today · 4–5 PM" */
const nearHours = (from, to, now) => `${nearDay(from, now)} · ${range(from, to)}`;
/** "2 PM" today, "tomorrow at 2 PM", "Friday at 2 PM" */
const near = (time, now) => (time.hasSame(now, 'day') ? hour(time) : nearDay(time, now) === 'Tomorrow' ? `tomorrow at ${hour(time)}` : longWhen(time, now));
/** "from 4 to 5 PM", "from 11 AM to 1 PM" */
const fromTo = (from, to) => `from ${range(from, to).replace('–', ' to ')}`;
/** "Fri at 4 PM" */
const shortWhen = (time, now) => `${shortDay(time, now)} at ${hour(time)}`;
/** An end that falls on midnight, by the day it ends: "Thu at 11:59 PM", never "Fri at midnight", which can be read either way. */
const endWhen = (time, now) => shortWhen(time.hour === 0 && time.minute === 0 ? time.minus({ minutes: 1 }) : time, now);
/** "Friday at 4 PM" */
const longWhen = (time, now) => `${longDay(time, now)} at ${hour(time)}`;

/** For something that is due: "Friday at 4 PM", and on the day itself "4 PM today". */
const dueWhen = (time, now) => (time.hasSame(now, 'day') ? `${hour(time)} today` : longWhen(time, now));

/** "30 min", "1 hour", "1 hour 30 min" */
function minutesText(minutes) {
  const whole = Math.round(minutes);
  if (whole < 60) return `${whole} min`;
  const hours = Math.floor(whole / 60);
  return `${hours} ${plural(hours, 'hour')}${whole % 60 ? ` ${whole % 60} min` : ''}`;
}
/** "about 1 hour", "about 30 minutes", "about half a day": as the composers offer it. */
function lengthText(hours) {
  if (!(Number(hours) > 0)) return null;
  const minutes = Math.round(Number(hours) * 60);
  if (minutes < 60) return `about ${minutes} minutes`;
  if (minutes === 240) return 'about half a day';
  return `about ${minutesText(minutes)}`;
}

/** When a task is: its window, or only its start: { from, to, day } as local times, each null when it isn't said. */
function taskTimes(gig, zone) {
  const first = gig.time_window_start || gig.scheduled_start || null;
  const from = first ? at(first, zone) : null;
  const last = gig.time_window_end && from && Date.parse(gig.time_window_end) > from.toMillis() ? at(gig.time_window_end, zone) : null;
  return { from, to: last };
}
/** "Sat · 9 AM–noon", "Sat · 9 AM", "Any day" */
function taskWhen(gig, zone, now) {
  const { from, to } = taskTimes(gig, zone);
  if (!from) return gig.schedule_type === 'asap' ? 'As soon as possible' : gig.schedule_type === 'today' ? 'Today' : 'Any day';
  return `${shortDay(from, now)} · ${to && to.diff(from).toMillis() < DAY_MS ? range(from, to) : hour(from)}`;
}

module.exports = { at, numberWord, plural, listed, capital, lower, dollars, hour, range, shortDay, longDay, nearDay, nearHours, near, fromTo, shortWhen, endWhen, longWhen, dueWhen, minutesText, lengthText, taskTimes, taskWhen, DAY_MS };
