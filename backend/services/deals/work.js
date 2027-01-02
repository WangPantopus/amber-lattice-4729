'use strict';

/**
 * The jobs that fit a helper's search (docs/product/deal-agent/02-pilot-contract.md, section 10). Hard requirements first, then the pay for an hour
 * after travel. A job whose length isn't said can't be judged: it is listed apart, never as a match. Distances are measured to the point
 * everyone sees and said in whole miles.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { releasedGigs } = require('../gigSides');
const taskFee = require('../taskFee');
const gigEligibility = require('../gigEligibility');
const gigPriceRules = require('../gigPriceRules');
const { getUserExclusions, applyUserExclusions, excludeUserOwnedGigs, excludeBlockedPosters } = require('../gig/gigExclusions');
const { onBusinessSide } = require('../chatBusinessAccess');
const words = require('./words');
const places = require('./places');
const { providerBusyIntervals } = require('../scheduling/availabilityService');
const takeHome = require('./takeHome');
const { DateTime } = require('luxon');
const weekend = () => require('./learn/weekend');

const SHOWN = 20;
const PER_CATEGORY = 100;
const METERS = 1609.344;
const GIG_FIELDS = `id, user_id, title, status, price, pay_type, engagement_mode, deadline, schedule_type, scheduled_start, time_window_start, time_window_end, estimated_duration, ${places.POINT_FIELDS}, requirements, scope_version, created_at, ${gigEligibility.LICENCE_COLUMNS}`;
const ACTIVE_BIDS = ['pending', 'countered', 'pending_payment', 'accepted'];

/** The hours this person offers on one local day, as [from, to) in ms. */
function hoursOn(day, windows) {
  return windows.filter((window) => window.days.includes(day.weekday)).map((window) => {
    const at = (time) => { const [hour, minute] = time.split(':').map(Number); return day.set({ hour, minute, second: 0, millisecond: 0 }).toMillis(); };
    return [at(window.from), at(window.to)];
  });
}

/**
 * Whether there is room for `minutes` of work inside the task's time, the person's hours and what they are booked for (with the buffer on
 * both sides): the first start that works, in ms, or null. Half-open, and across midnight by going day by day.
 */
function firstRoom({ opens, closes, minutes, windows, booked, bufferMs, zone, now }) {
  const need = minutes * 60000;
  for (let day = DateTime.fromMillis(Math.max(opens, now), { zone }).startOf('day'); day.toMillis() < closes; day = day.plus({ days: 1 })) {
    for (const [from, to] of hoursOn(day, windows)) {
      let at = Math.max(from, opens, now);
      const end = Math.min(to, closes);
      while (at + need <= end) {
        const start = at;
        const clash = booked.find((item) => start < item.to + bufferMs && item.from < start + need + bufferMs);
        if (!clash) return at;
        at = clash.to + bufferMs;
      }
    }
  }
  return null;
}

/** The open tasks near this home in these categories that this person may see and hasn't answered. Throws when unread. */
async function openNearby(userId, home, terms) {
  const found = await Promise.all(terms.categories.map(async (category) => {
    const { data, error } = await supabaseAdmin.rpc('find_gigs_nearby_v2', {
      user_lat: home.latitude, user_lon: home.longitude, p_radius_meters: Math.round((terms.radius_miles + 1) * METERS), p_category: category, p_min_price: null, p_max_price: null,
      p_search: null, p_sort: 'newest', p_limit: PER_CATEGORY, p_offset: 0, p_include_remote: false, gig_status: 'open',
    });
    if (error) throw new Error(`Nearby tasks read failed: ${error.message}`);
    return data || [];
  }));
  const visible = applyUserExclusions(excludeUserOwnedGigs(await excludeBlockedPosters([...new Map(found.flat().map((gig) => [gig.id, gig])).values()], userId), userId), await getUserExclusions(userId));
  if (!visible.length) return [];
  const ids = visible.map((gig) => gig.id);
  const [{ data: gigs, error }, { data: bids, error: bidsError }] = await Promise.all([
    releasedGigs(GIG_FIELDS).in('id', ids).eq('status', 'open'),
    supabaseAdmin.from('GigBid').select('gig_id').eq('user_id', userId).in('gig_id', ids).in('status', ACTIVE_BIDS),
  ]);
  if (error || bidsError) throw new Error(`Tasks read failed: ${(error || bidsError).message}`);
  const answered = new Set((bids || []).map((bid) => bid.gig_id));
  return (gigs || []).filter((gig) => !answered.has(gig.id));
}

/**
 * When a task can be done, as { opens, closes } in ms. Without an end of its own a task with a start is that start and its length; one without a
 * day is any day of the search.
 */
function spanOf(gig, minutes, terms, now) {
  const from = Date.parse(gig.time_window_start || gig.scheduled_start || '');
  const windowEnd = Date.parse(gig.time_window_end || '');
  const deadline = Date.parse(gig.deadline || '');
  return {
    opens: Number.isFinite(from) ? from : now,
    closes: Number.isFinite(windowEnd) ? windowEnd : Number.isFinite(from) ? from + (minutes || 60) * 60000 : Math.min(Date.parse(terms.until), Number.isFinite(deadline) ? deadline : Infinity),
  };
}

function candidateTime(gig, terms, now) {
  const hours = Number(gig.estimated_duration);
  const minutes = Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : null;
  const span = spanOf(gig, minutes, terms, now);
  const opens = Math.max(span.opens, now, weekend().beginsAt(terms));
  const closes = terms.plan ? Math.min(span.closes, Date.parse(terms.until)) : span.closes;
  return { opens, closes, minutes };
}

/** One task against the search: { gig, fit: 'yes' | 'ask', miles, perHour, least, start, why } or null when it doesn't fit. */
function judge(gig, { home, terms, booked, rateOf, now }) {
  const point = places.shownPoint(gig);
  const straight = places.milesBetween(home, point);
  if (straight == null || straight > terms.radius_miles) return null;
  if (Date.parse(gig.deadline || '') <= now) return null;
  const zone = places.gigZone(gig, terms.zone);
  const { opens, closes, minutes } = candidateTime(gig, terms, now);
  // A weekend plan looks at that weekend only, and leaves room for the way there and back.
  const start = firstRoom({ opens, closes, minutes: minutes || 60, windows: terms.windows, booked, bufferMs: weekend().gapMs(terms), zone: terms.zone, now });
  if (start == null) return null;
  const trip = { minutes: terms.trip_minutes, miles: Math.ceil(straight * 2 * 2) / 2, cents_per_mile: terms.cents_per_mile, other_minutes: terms.other_minutes || 0 };
  const base = { gig, zone, miles: places.wholeMiles(straight), start };
  if (!minutes) return { ...base, fit: 'ask', why: 'They don’t say how long it takes.' };
  const style = gigPriceRules.priceStyle(gig);
  const priced = ['set_price', 'need_now'].includes(style);
  const given = { workMinutes: minutes, trip, rate: rateOf(gig.user_id) };
  if (!priced) return { ...base, fit: 'yes', least: takeHome.leastFor(terms.min_net_cents_per_hour, given) };
  const found = takeHome.sums({ ...given, totalCents: Math.round(Number(gig.price) * 100) });
  if (found.net <= 0 || !takeHome.reaches(found, terms.min_net_cents_per_hour)) return null;
  return { ...base, fit: 'yes', perHour: found.perHour, sums: found };
}

const value = (item) => (item.perHour ?? -1);
const bestFirst = (a, b) => value(b) - value(a) || a.start - b.start || (a.gig.id < b.gig.id ? -1 : 1);

/** What a search is judged with: { near, home, booked, rateOf }, or { noHome } or { adult } when it can't find anything. */
async function gather(row, { now = Date.now() } = {}) {
  const terms = row.config;
  const home = await places.homeOf(row.user_id);
  if (!home) return { noHome: true };
  // The same for every task, so asked once: old enough for any, and a verified home for Need now.
  const [adult, verified] = await Promise.all([gigEligibility.adultRefusal(row.user_id, 'take tasks'), gigPriceRules.needNowRefusal(row.user_id)]);
  if (adult?.status === 503 || verified?.status === 503) throw new Error('Eligibility could not be checked');
  if (adult) return { adult: adult.body };
  const [nearby, booked] = await Promise.all([openNearby(row.user_id, home, terms), places.bookedOf(row.user_id)]);
  const near = verified ? nearby.filter((gig) => gigPriceRules.priceStyle(gig) !== 'need_now') : nearby;
  const rateOf = await taskFee.ratesFor(row.user_id, near.map((gig) => gig.user_id));
  // The instruction can end before a dated job starts. Check the time of
  // the job itself, including the same gap the fit calculation will use.
  let firstStart = Infinity;
  let lastEnd = -Infinity;
  for (const gig of near) {
    const { opens, closes } = candidateTime(gig, terms, now);
    if (!(opens < closes) || !Number.isFinite(closes)) continue;
    firstStart = Math.min(firstStart, opens);
    lastEnd = Math.max(lastEnd, closes);
  }
  if (firstStart >= lastEnd) return { near, home, booked, rateOf };
  const gap = weekend().gapMs(terms);
  const busy = await providerBusyIntervals(row.user_id, firstStart - gap, lastEnd + gap);
  return { near, home, booked: booked.concat(busy), rateOf };
}

/** Which of these this helper ever bid on, however it ended, or discussed with its poster: that is between the two of them. */
async function hadBefore(userId, gigIds) {
  const had = new Set();
  for (let i = 0; i < gigIds.length; i += 100) {
    const some = gigIds.slice(i, i + 100);
    const [bids, threads] = await Promise.all([
      supabaseAdmin.from('GigBid').select('gig_id').eq('user_id', userId).in('gig_id', some),
      supabaseAdmin.from('DealThread').select('subject_id').eq('subject_kind', 'gig').in('subject_id', some).or(`opener_id.eq.${userId},responder_id.eq.${userId}`),
    ]);
    if (bids.error || threads.error) throw new Error(`Earlier bids read failed: ${(bids.error || threads.error).message}`);
    for (const one of bids.data) had.add(one.gig_id);
    for (const one of threads.data) had.add(one.subject_id);
  }
  return had;
}
/** Whether this helper may take it, by its licence and by whose business it is. Throws while that can't be said. */
async function mayTake(userId, gig) {
  const refusal = await gigEligibility.licenceRefusal(userId, gig);
  if (refusal?.status === 503) throw new Error('Eligibility could not be checked');
  return !refusal && !(await onBusinessSide(gig.user_id, userId));
}

/**
 * What fits this search now: { fits, ask }, best first. Rules alone. As a page shows it, twenty at most. `fresh`: for whoever begins discussions for them, all that fit and that they never bid
 * on or discussed, so that twenty old ones don't stand before a new one. The licence isn't asked for these: `mayTake`, for each.
 */
async function matchesFor(row, { now = Date.now(), fresh = false } = {}) {
  const terms = row.config;
  const { near, home, booked, rateOf, ...without } = await gather(row, { now });
  if (!near) return { fits: [], ask: [], ...without };
  const judged = near.map((gig) => judge(gig, { home, terms, booked, rateOf, now })).filter(Boolean).sort(bestFirst);
  // The licence last: it is read for each task, and only for the ones that would be shown.
  const all = async () => { const had = await hadBefore(row.user_id, judged.map((item) => item.gig.id)); return judged.filter((item) => item.fit === 'yes' && !had.has(item.gig.id)); };
  if (fresh && !terms.plan) return { fits: await all(), ask: [], compared: near.map((gig) => gig.id) };
  const allowed = [];
  for (const item of judged) {
    if (allowed.length >= SHOWN) break;
    if (await mayTake(row.user_id, item.gig)) allowed.push(item);
  }
  // `compared`: every task that was held against these terms, for what the search says of itself (progress.js).
  const found = { fits: allowed.filter((item) => item.fit === 'yes'), ask: allowed.filter((item) => item.fit === 'ask'), compared: near.map((gig) => gig.id) };
  if (!terms.plan) return found;
  // Enough is booked: nothing more is looked for, until something falls through.
  // The planner places flexible work again. Pass only occupied intervals,
  // and never show a replacement time that conflicts with the calendar.
  const occupied = booked.map(({ from, to }) => ({ from, to }));
  const schedule = await weekend().build(row, found, { now, occupied });
  const gap = weekend().gapMs(terms);
  if (schedule.picks.some((pick) => occupied.some(({ from, to }) => pick.from < to + gap && from < pick.to + gap))) {
    throw new Error('We couldn’t verify this weekend’s times. Please try again.');
  }
  if (schedule.stopped) return { fits: [], ask: [], compared: found.compared, schedule };
  return { ...found, ...(fresh ? { fits: await all() } : {}), schedule };
}

/** A match as the page shows it. */
function matchView(item, terms, now) {
  const { gig } = item;
  const style = gigPriceRules.priceStyle(gig);
  const priced = ['set_price', 'need_now'].includes(style);
  const length = words.lengthText(gig.estimated_duration);
  return {
    gig_id: gig.id, title: gig.title, fit: item.fit,
    when_line: [words.taskWhen(gig, item.zone, now), length].filter(Boolean).join(', '),
    price_line: priced ? `They pay ${words.dollars(Number(gig.price) * 100)}` : 'You name the price',
    pay_line: item.perHour != null ? `About $${Math.floor(item.perHour / 100)} an hour ${takeHome.travelText(terms.trip_minutes, item.sums.travel)}`
      : item.least ? `${words.dollars(item.least)} or more reaches your ${words.dollars(terms.min_net_cents_per_hour)} an hour` : null,
    place_line: `${item.miles} mi`,
    why: item.why || null,
    link: `pantopus://gigs/${gig.id}`,
  };
}

module.exports = { gather, matchesFor, mayTake, matchView, judge, spanOf, bestFirst, firstRoom, hoursOn, SHOWN };
