'use strict';

/**
 * Days and times as Today and Taken care of say them (docs/product/autopilot-v2/10-first-part-contract.md), always in the
 * person's own time zone: "7:40", "tomorrow", "Monday", "Thursday, December 31".
 */

const { DateTime } = require('luxon');
const { validTimezone } = require('../../utils/timezone');
const { zoneOr } = require('./assistantKit');
const { readTimeZone } = require('./chatContext');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The person's own time zone: where they live or look from. When Pantopus knows no place of theirs, or couldn't read it just
 * now, the zone their device says it is in (`device_time_zone`), so nobody's morning is somebody else's.
 */
const zoneFor = async (userId, deviceZone = null) => zoneOr(await knownZoneFor(userId, deviceZone));

/** The same, or null when neither Pantopus nor their device knows it: for words that compare two clocks. */
async function knownZoneFor(userId, deviceZone = null) {
  const { timeZone, sure } = await readTimeZone(userId).catch(() => ({ timeZone: null, sure: false }));
  const known = timeZone && timeZone !== 'UTC' ? timeZone : null;
  if (known && sure) return known;
  return validTimezone(typeof deviceZone === 'string' ? deviceZone : null) || known;
}

const inZone = (value, zone) => {
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? DateTime.fromMillis(ms, { zone: zoneOr(zone) }) : null;
};
const iso = (value) => (value ? new Date(value).toISOString() : null);

/** Whole local days from `now` to `at`: 0 today, 1 tomorrow, -1 yesterday. */
const daysFrom = (at, now) => Math.round(at.startOf('day').diff(now.startOf('day'), 'days').days);

const fullClock = (at) => at.toFormat('h:mm a');

/** "7:40" in the same half of the same day; "7:40 PM" otherwise, so nobody has to guess. */
function clock(at, now) {
  return at.hasSame(now, 'day') && at.toFormat('a') === now.toFormat('a') ? at.toFormat('h:mm') : fullClock(at);
}

/** "January 7", with its year when that isn't clear from now. */
function monthDay(at, now) {
  return Math.abs(at.toMillis() - now.toMillis()) > 300 * DAY_MS ? at.toFormat('LLLL d, yyyy') : at.toFormat('LLLL d');
}

/** "today", "tomorrow", "yesterday", the weekday for the six days either side, else "Thursday, December 31". */
function dayWords(at, now) {
  const days = daysFrom(at, now);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return Math.abs(days) <= 6 ? at.toFormat('cccc') : `${at.toFormat('cccc')}, ${monthDay(at, now)}`;
}

/** A heading for a day that has passed: "Today", "Yesterday", "Monday, December 21". */
function pastDay(at, now) {
  const days = daysFrom(at, now);
  if (days === 0) return 'Today';
  return days === -1 ? 'Yesterday' : `${at.toFormat('cccc')}, ${monthDay(at, now)}`;
}

const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const dayAndTime = (at, now) => `${dayWords(at, now)} at ${fullClock(at)}`;

module.exports = { zoneFor, knownZoneFor, inZone, iso, daysFrom, clock, fullClock, monthDay, dayWords, pastDay, capital, dayAndTime };
