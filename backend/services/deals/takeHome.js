'use strict';

/**
 * What a helper takes home (docs/product/deal-agent/02-pilot-contract.md, section 5). Whole cents and whole minutes all the way; only the
 * words are rounded, and an hourly figure is rounded down. Nothing here is stored or shown to anyone else.
 */

const taskFee = require('../taskFee');
const gigPriceRules = require('../gigPriceRules');
const words = require('./words');
const scope = require('./scope');
const places = require('./places');
const { DealError } = require('./switches');

const ZERO_TRIP = { minutes: 0, miles: 0, cents_per_mile: 0, other_minutes: 0 };
const travelCents = (trip) => Math.round(trip.miles * trip.cents_per_mile);

/** The sums of one bid, under the helper's rate for this poster (taskFee.rateFor): { fee, receive, travel, costs, net, minutes, perHour } in cents and minutes; perHour null without a length. */
function sums({ totalCents, costCents = 0, workMinutes, trip, rate }) {
  const { platformFee: fee } = taskFee.priceTask(totalCents, rate);
  const travel = travelCents(trip);
  const net = totalCents - fee - travel - costCents;
  const minutes = workMinutes ? workMinutes + trip.minutes + trip.other_minutes : null;
  return { fee, receive: totalCents - fee, travel, costs: costCents, net, minutes, perHour: minutes ? Math.floor((net * 60) / minutes) : null };
}

/** Whether this pays the minimum, compared before any rounding. */
const reaches = (found, minimum) => !minimum || (found.minutes != null && found.net * 60 >= minimum * found.minutes);

/** The smallest whole-dollar total that pays the minimum, or null. */
function leastFor(minimum, given) {
  if (!minimum || !given.workMinutes) return null;
  const minutes = given.workMinutes + given.trip.minutes + given.trip.other_minutes;
  const needed = Math.ceil((minimum * minutes) / 60) + travelCents(given.trip) + (given.costCents || 0);
  let dollars = Math.max(1, Math.floor(needed / (1 - taskFee.lowestPct(given.rate) / 100) / 100) - 1);
  for (let i = 0; i < 5; i += 1, dollars += 1) if (reaches(sums({ ...given, totalCents: dollars * 100 }), minimum)) return dollars * 100;
  return null;
}

/** The trip a preview starts from: the helper's own numbers and twice the straight line, up to the next half mile. */
async function startingTrip(gig, userId, prefs) {
  const home = await places.homeOf(userId);
  const there = places.milesBetween(home, places.shownPoint(gig));
  return {
    minutes: prefs?.trip_minutes ?? 0, cents_per_mile: prefs?.cents_per_mile ?? 0, other_minutes: prefs?.other_minutes ?? 0,
    miles: there == null ? 0 : Math.ceil(there * 2 * 2) / 2,
  };
}

const nounList = (items) => words.capital(items.map((item) => item.short).join(' + ').toLowerCase());

/** "10–11 AM"; without a time of their own, how long the poster says it takes. */
function workLine(gig, time, zone) {
  if (time.starts_at) return words.range(words.at(time.starts_at, zone), words.at(time.ends_at, zone));
  return gig.estimated_duration ? words.capital(words.lengthText(gig.estimated_duration)) : 'Not said';
}

async function warningsFor({ gig, userId, time, zone, now, given, prefs }) {
  const out = [];
  const mine = places.interval(gig, time);
  if (mine) {
    const buffer = (prefs?.buffer_minutes ?? 0) * 60 * 1000;
    for (const booked of await places.bookedOf(userId, { except: gig.id })) {
      const [from, to] = [words.at(booked.from, zone), words.at(booked.to, zone)];
      if (mine[0] < booked.to && booked.from < mine[1]) out.push({ kind: 'overlap', line: `This overlaps “${booked.title}”, ${words.longDay(from, now)}, ${words.range(from, to)}.` });
      else if (buffer && mine[0] < booked.to + buffer && booked.from < mine[1] + buffer) {
        const gap = Math.round((mine[0] >= booked.to ? mine[0] - booked.to : booked.from - mine[1]) / 60000);
        out.push({ kind: 'short_gap', line: `${gap < 1 ? 'No time left' : `Only ${gap} ${words.plural(gap, 'minute')}`} ${mine[0] >= booked.to ? 'after' : 'before'} “${booked.title}”. You asked for ${prefs.buffer_minutes}.` });
      }
    }
  }
  const left = scope.asked(gig).filter((item) => scope.answerOf({ scope: given }, item.key) === 'excluded');
  if (left.length) out.push({ kind: 'missing', line: `You marked ${words.listed(left.map((item) => item.noun))} as not included. The poster asked for ${left.length === 1 ? 'it' : 'them'}.` });
  return out;
}

/** Whether the trip takes anything off: miles alone cost nothing until they have a price or a time. */
const counted = (trip) => Boolean(trip.minutes || travelCents(trip));
// The search and the private bid review can count travel time and mileage costs independently.
function travelText(minutes, cents) {
  if (minutes) return cents ? 'after travel' : 'including travel time, before travel costs';
  return cents ? 'after travel costs, excluding travel time' : 'before travel';
}

function noteFor(trip, supplied) {
  if (!counted(trip)) return 'Your travel isn’t counted yet. Add your trip to see what’s left after it.';
  if (!trip.minutes) return 'Travel costs are deducted. Travel time isn’t included.';
  if (!travelCents(trip)) return 'Travel time is included. No travel costs are deducted.';
  return supplied ? 'Based on your round-trip estimate.' : 'Based on straight-line distance and your travel allowances.';
}

/** On a set price: a yes to it, or another price; elsewhere a bid. */
function buttonFor(gig, totalCents) {
  if (gigPriceRules.priceStyle(gig) !== 'set_price') return `Send ${words.dollars(totalCents)} bid`;
  return `${totalCents === Math.round(Number(gig.price) * 100) ? 'Say yes to' : 'Suggest'} ${words.dollars(totalCents)}`;
}

/** POST /api/gigs/:id/bid-preview. `prefs`: the helper's own saved numbers, or null. */
async function preview({ gig, userId, body, prefs = null, now: at = new Date() }) {
  const zone = places.gigZone(gig);
  const now = words.at(at, zone);
  const totalCents = Math.round(Number(body.bid_amount ?? body.amount) * 100);
  const time = scope.cleanTime(gig, body.starts_at, body.ends_at);
  const { scope: given } = scope.cleanAnswers(gig, body.scope, totalCents);
  const trip = body.trip ? { ...ZERO_TRIP, ...body.trip } : await startingTrip(gig, userId, prefs);
  const rate = await taskFee.rateFor({ posterId: gig.user_id, helperId: userId, gigId: gig.id });
  const extras = given?.extras || [];
  const offered = new Map(scope.extrasFor(gig.category).map((item) => [item.key, item]));
  const extrasCents = extras.reduce((sum, item) => sum + item.amount_cents, 0);
  const costCents = extras.filter((item) => offered.get(item.key)?.cost).reduce((sum, item) => sum + item.amount_cents, 0);
  const workMinutes = time.starts_at ? Math.round((Date.parse(time.ends_at) - Date.parse(time.starts_at)) / 60000)
    : Number(gig.estimated_duration) > 0 ? Math.round(Number(gig.estimated_duration) * 60) : null;
  const numbers = { totalCents, costCents, workMinutes, trip, rate };
  const found = sums(numbers);
  if (found.receive <= 0) throw new DealError(400, 'BID_TOO_SMALL', 'After the fee nothing would be left. Name a higher price.');
  const minimum = prefs?.min_net_cents_per_hour || null;
  const enough = reaches(found, minimum);
  const included = scope.asked(gig).filter((item) => scope.answerOf({ scope: given }, item.key) === 'included');
  const bring = included.filter((item) => item.kind === 'supply');
  const does = scope.notable(included.filter((item) => item.kind !== 'supply'));
  const { from } = words.taskTimes(gig, zone);
  const day = time.starts_at ? words.at(time.starts_at, zone) : from;
  const exact = (cents) => words.dollars(cents, { always: true });
  return {
    title: day ? `${gig.title} · ${words.longDay(day, now)}` : gig.title,
    work: [
      { label: 'Work', value: workLine(gig, time, zone) },
      ...(trip.minutes ? [{ label: 'Your round-trip estimate', value: words.minutesText(trip.minutes) }] : []),
      ...(trip.other_minutes ? [{ label: 'Setup and disposal time', value: words.minutesText(trip.other_minutes) }] : []),
      ...(bring.length ? [{ label: 'You bring', value: nounList(bring) }] : []),
      ...(does.length ? [{ label: 'Included', value: nounList(does) }] : []),
    ],
    money: [
      // On a set price another amount is the helper's own, not the task's.
      { label: gigPriceRules.priceStyle(gig) === 'set_price' && totalCents !== Math.round(Number(gig.price) * 100) ? 'Your price' : 'Task price', value: exact(totalCents - extrasCents) },
      ...extras.map((item) => ({ label: `${offered.get(item.key).label}${item.quantity > 1 ? ` × ${item.quantity}` : ''}`, value: exact(item.amount_cents) })),
      ...(extras.length ? [{ label: 'Total bid', value: exact(totalCents) }] : []),
      { label: 'Helper fee', value: exact(-found.fee) },
      { label: 'You receive', value: exact(found.receive), strong: true },
      ...(found.travel ? [{ label: 'Estimated travel cost', value: exact(-found.travel) }] : []),
      ...(found.costs ? [{ label: 'What the extras cost you', value: exact(-found.costs) }] : []),
    ],
    rate: found.perHour == null ? null : {
      title: found.perHour < 0 ? 'You’d pay to do this one' : `Estimated $${Math.floor(found.perHour / 100)} per hour${counted(trip) ? '' : ' before travel'}`,
      line: `${words.dollars(found.net)} for ${found.minutes} minutes${counted(trip) ? ` ${travelText(trip.minutes, found.travel)}` : ''}.${!minimum ? '' : enough ? ` Your minimum is ${words.dollars(minimum)} per hour.` : ` That’s under your ${words.dollars(minimum)} minimum.`}`,
      tone: enough && found.perHour >= 0 ? 'info' : 'warn',
    },
    note: noteFor(trip, Boolean(body.trip)),
    trip,
    least_cents: enough ? null : leastFor(minimum, numbers),
    warnings: await warningsFor({ gig, userId, time, zone, now, given, prefs }),
    button: buttonFor(gig, totalCents),
  };
}

module.exports = { preview, sums, reaches, leastFor, startingTrip, travelText, ZERO_TRIP };
