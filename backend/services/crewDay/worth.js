'use strict';

/**
 * What a finished day was worth beyond its statement (docs/product/crew-day/README.md): the tries that came to nothing, the time
 * between homes, what was taken off or went back, and the day beside one stop and beside staying home. For ./results.js and
 * ./grow.js, which say who may read it.
 *
 * Pure: it works on rows and records that were read already. What nobody said or measured is named or left out, never counted as
 * zero. Nothing Pantopus reckons for itself is in it.
 */

const { DateTime } = require('luxon');

const rules = require('./rules');

const m = rules.formatReceipt;
const signed = (cents) => (cents < 0 ? `-${m(-cents)}` : m(cents));
const homesText = (n) => `${n} ${n === 1 ? 'home' : 'homes'}`;
const minutesText = (n) => (n < 60 ? `${n} minutes` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`);
const span = (from, to) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000));
// What a crew was at a home for and what became of it. In the records, whoever tapped.
const THERE = ['crew_here', 'visit_skipped', 'cant_get_in'];
const RETURNED = 'problem_return_done';
const KINDS = [...THERE, RETURNED];

const worked = (rows) => rows.filter((b) => b.done_at);
/**
 * Whether the time between start and report can be the work. Without a tap on Start it isn't known (before December 30, 2026 the report's own time was
 * written for it, which reads the same here), and who taps both one after the other says nothing either: less than five minutes, or than a third of what the crew set for such a home, isn't a time.
 */
const LEAST_MINUTES = 5;
const timed = (b, day) => Boolean(b.started_at) && span(b.started_at, b.done_at) >= Math.max(LEAST_MINUTES, (require('./dayTime').ownMinutes(b, day) || 0) / 3);

/** Minutes at the homes, together. Null unless each of them was started and reported in the app: a part would make an hour look better than it was. */
function atHomes(rows, day) {
  const done = worked(rows);
  return done.length && done.every((b) => timed(b, day)) ? done.reduce((sum, b) => sum + span(b.started_at, b.done_at), 0) : null;
}
/** Minutes from one home's report to the next one's start on the same date, and over how many ways. Null when it can't be told. */
function between(rows, day) {
  const done = worked(rows);
  if (done.length < 2 || !done.every((b) => timed(b, day))) return null;
  const { timezone } = day;
  const dates = new Map();
  for (const b of done) {
    const date = DateTime.fromISO(b.started_at, { zone: timezone }).toISODate();
    dates.set(date, [...(dates.get(date) || []), b]);
  }
  let minutes = 0;
  let ways = 0;
  for (const stops of dates.values()) {
    let free = null;
    for (const b of stops.sort((x, y) => Date.parse(x.started_at) - Date.parse(y.started_at))) {
      // Two at once: nobody was on the way.
      if (free && Date.parse(b.started_at) >= Date.parse(free)) { minutes += span(free, b.started_at); ways += 1; }
      if (!free || Date.parse(b.done_at) > Date.parse(free)) free = b.done_at;
    }
  }
  return ways ? { minutes, ways } : null;
}

/** Homes the crew was at and couldn't work at that day, and return visits it made for free. */
function tries(rows, events, timezone) {
  const on = (at) => (at ? DateTime.fromISO(at, { zone: timezone }).toISODate() : null);
  const byId = new Map(rows.map((b) => [String(b.id), b]));
  const failed = new Set();
  for (const e of events.filter((one) => THERE.includes(one.kind))) {
    const b = byId.get(String(e.booking_id));
    if (b && ![on(b.started_at), on(b.done_at)].includes(on(e.created_at))) failed.add(String(b.id));
  }
  return { homes: failed.size, returns: events.filter((e) => e.kind === RETURNED).length };
}

/** What was taken off a price, and what went back after it was paid: [{ key, cents, homes }]. */
function given(rows) {
  const off = (b) => (b.line_items || []).filter((item) => item.kind === 'credit').reduce((sum, item) => sum - item.price_cents, 0);
  const lowered = worked(rows).filter((b) => off(b) > 0);
  // What had gone back before the visit was paid is the price that was taken off, above.
  const went = (b) => (b.refunded_cents || 0) - rules.givenBackBefore(b);
  const back = rows.filter((b) => went(b) > 0);
  return [{ key: 'discount', cents: lowered.reduce((sum, b) => sum + off(b), 0), homes: lowered.length }, { key: 'refund', cents: back.reduce((sum, b) => sum + went(b), 0), homes: back.length }].filter((one) => one.cents > 0);
}

/**
 * For one day's result: { tries, between, given, fees, compare, compare_text, assumed }. `money`: { statement, estimate, before, homes, left,
 * costs, minutes, opens } as ./results.js has them; `homes` are the ones whose money is in `before`. Without `opens` nothing says how a visit went
 * or how long it took: no tries, no measured time and no word about it.
 */
function ofDay(day, rows, events, money) {
  const { statement, estimate, before, homes, left, costs, minutes, opens } = money;
  const way = opens ? between(rows, day) : null;
  const tried = opens ? tries(rows, events, day.timezone) : { homes: 0, returns: 0 };
  const back = { discount: (one) => `${m(one.cents)} taken off for ${homesText(one.homes)}`, refund: (one) => `${m(one.cents)} went back to ${homesText(one.homes)}` };
  const fees = new Map();
  for (const h of require('./statement').inSums(statement.homes, estimate).filter((one) => one.basis_text)) fees.set(h.basis_text, (fees.get(h.basis_text) || 0) + 1);
  const said = left !== null;
  const spent = said ? before - left : null;
  const each = said && homes ? Math.round((before - (costs.work_cents || 0)) / homes) : null;
  const perHour = (cents, time) => (time ? Math.round((cents * 60) / time) : null);
  const compare = estimate || !said ? null : [
    { key: 'route', cents: left, per_hour_cents: perHour(left, minutes), text: `The whole day: ${signed(left)}` },
    // Nothing to say of one home when all of it went back.
    homes ? { key: 'one_stop', cents: each, per_hour_cents: perHour(each, minutes && minutes / homes), text: `Each home added about ${signed(each)}. The trip isn't taken off again.` } : null,
    { key: 'stay_home', cents: 0, per_hour_cents: null, text: spent ? `Staying home: $0.00, and the ${m(spent)} the day cost you would have stayed` : 'Staying home: $0.00' },
  ].filter(Boolean);
  return {
    tries: tried.homes || tried.returns ? { ...tried, text: [tried.homes ? `${homesText(tried.homes)} you were at and couldn't work` : null, tried.returns ? `${tried.returns} free return ${tried.returns === 1 ? 'visit' : 'visits'}` : null].filter(Boolean).join('. ') } : null,
    between: way ? { minutes: way.minutes, text: `${minutesText(way.minutes)} between homes: driving, waiting and breaks` } : null,
    given: given(rows).map((one) => ({ ...one, text: back[one.key](one) })),
    // In a list of homes, so nobody reads that Pantopus paid the crew before.
    fees: [...fees].map(([text, count]) => ({ text: text.replace(/^Paid you before/, 'Homes that paid you before').replace(/^New to you/, 'Homes new to you'), homes: count })),
    compare, compare_text: compare || estimate ? null : 'Add what the day cost you to compare it with staying home.',
    assumed: [
      costs?.minutes == null ? (!opens ? 'Your hours aren\'t in it: you didn\'t say them.' : minutes === null ? 'There are no hours for this day: not every home was started and reported in the app as it happened, and you didn\'t say them.' : `Your hours aren't in it: you didn't say them. The time is ${way ? 'at the homes and between them' : 'at the homes'}, as the app measured it.`) : null,
      costs?.minutes == null && minutes !== null && !way && worked(rows).length > 1 ? 'The time between homes isn\'t in it.' : null,
      statement.working && costs ? 'Your own costs aren\'t taken off yet: a part of this day\'s money is still missing.' : !said ? 'Your own costs aren\'t in it: you didn\'t say them.' : costs.work_cents === null ? 'What the work cost you isn\'t in it: you didn\'t say it.' : costs.trip_cents === null ? 'What the trip cost you isn\'t in it: you didn\'t say it.' : null,
    ].filter(Boolean),
  };
}

/** Minutes for a day the crew said no hours for: at the homes, and between them where that is known. */
function measured(rows, day) {
  const at = atHomes(rows, day);
  return at === null ? null : at + (between(rows, day)?.minutes || 0);
}

module.exports = { KINDS, atHomes, between, tries, given, measured, ofDay, worked };
