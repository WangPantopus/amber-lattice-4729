'use strict';

/**
 * "Plan my weekend" and "Weekend schedule" (docs/product/deal-agent/10-learning-contract.md, section 9; design pages 28, 10A and 10B): a helper's search for
 * one weekend with a target after costs. The hours, the distance and the least pay for an hour stay hard limits; the target never bends them.
 *
 * Rules alone make the schedule, from the jobs that fit, and the same jobs give the same one. It books nothing: each job still needs its
 * own bid or yes. What is paid, what is booked and what is only suggested are never added up into one word, and a sale, an offer
 * or a payment on its way is no earning here and pays for nothing.
 */

const Joi = require('joi');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const taskFee = require('../../taskFee');
const { payeeKeeps, KEPT_COLUMNS } = require('../../walletSettlementService');
const { extrasFor } = require('../../../config/gigRequirements');
const gigPriceRules = require('../../gigPriceRules');
const words = require('../words');
const places = require('../places');
const takeHome = require('../takeHome');

const DAYS = [6, 7];
const AHEAD_WEEKS = 4;
const TRIED = 12;
const schema = Joi.object({
  weekend_of: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).allow(null).default(null), target_cents: Joi.number().integer().min(1000).max(1000000).allow(null).default(null), most_jobs: Joi.number().integer().min(1).max(6).default(4),
});
const HOURS = [{ days: [6], from: '09:00', to: '17:00' }, { days: [7], from: '09:00', to: '15:00' }];
const GIG = `id, user_id, title, category, status, price, payment_id, accepted_at, scheduled_start, time_window_start, time_window_end, estimated_duration, ${places.POINT_FIELDS}, bids:GigBid(user_id, status, bid_amount, scope, starts_at, ends_at)`;
// A payment in one of these went back or may: it is no earning until that is settled.
const TROUBLE = ['refund_pending', 'refunded_partial', 'refunded_full', 'disputed', 'canceled'];

const onDay = (day, time) => { const [hour, minute] = time.split(':').map(Number); return day.set({ hour, minute, second: 0, millisecond: 0 }); };
/** The hours of one weekend: [{ day, from, to }] as local times, in order. */
const hoursOf = (saturday, windows) => DAYS.flatMap((day) => windows.filter((window) => window.days.includes(day)).map((window) => { const at = saturday.plus({ days: day - 6 }); return { day, from: onDay(at, window.from), to: onDay(at, window.to) }; })).sort((a, b) => a.from - b.from);

/** What a sheet says about a weekend, completed: { plan, windows, from, until, problems }. Pure. */
function prepare({ plan: given, windows: asked, level }, raw, now) {
  const problems = [];
  // Only the two days: any other hours belong to a search of their own.
  const windows = (raw?.windows === undefined ? HOURS : asked).map((window) => ({ days: window.days.filter((day) => DAYS.includes(day)).sort(), from: window.from, to: window.to })).filter((window) => window.days.length);
  const thisOne = now.startOf('day').plus({ days: now.weekday === 7 ? -1 : 6 - now.weekday });
  const left = (saturday) => hoursOf(saturday, windows).some(({ to }) => to > now.plus({ hours: 1 }));
  const wanted = given.weekend_of ? DateTime.fromISO(given.weekend_of, { zone: now.zoneName }) : null;
  const saturday = wanted?.isValid ? wanted.startOf('day').minus({ days: wanted.weekday === 7 ? 1 : 0 }) : left(thisOne) ? thisOne : thisOne.plus({ weeks: 1 });
  const hours = hoursOf(saturday, windows);
  if (wanted && saturday.weekday !== 6) problems.push({ field: 'plan.weekend_of', line: 'Choose a Saturday or a Sunday.' });
  else if (saturday > now.plus({ weeks: AHEAD_WEEKS })) problems.push({ field: 'plan.weekend_of', line: 'Choose a weekend in the next four weeks.' });
  else if (hours.length && !left(saturday)) problems.push({ field: 'plan.weekend_of', line: 'Those hours are over. Choose the next weekend.' });
  if (!given.target_cents) problems.push({ field: 'plan.target_cents', line: 'Say how much you want to earn after costs.' });
  if (level === 'negotiate') problems.push({ field: 'level', line: 'A weekend plan asks you before each job, so it doesn’t negotiate.' });
  const until = hours.length ? hours.reduce((last, one) => (one.to > last ? one.to : last), hours[0].to) : saturday.plus({ days: 2 });
  return { plan: { weekend_of: saturday.toISODate(), target_cents: given.target_cents, most_jobs: given.most_jobs }, windows, from: hours[0]?.from || saturday, until, problems };
}
const saturdayOf = (terms) => DateTime.fromISO(terms.plan.weekend_of, { zone: terms.zone });
/** When a plan's weekend begins, in ms; 0 for any other search. */
const beginsAt = (terms) => (terms.plan ? hoursOf(saturdayOf(terms), terms.windows)[0]?.from.toMillis() || 0 : 0);
/** Between two jobs: the time they asked for, and the way there and back. */
const gapMs = ({ buffer_minutes = 0, trip_minutes = 0, plan }) => (buffer_minutes + (plan ? trip_minutes : 0)) * 60000;

/** "Jan 2–3", "Jan 31–Feb 1" */
const weekendText = (saturday) => `${saturday.toFormat('LLL d')}–${saturday.plus({ days: 1 }).toFormat(saturday.day < saturday.daysInMonth ? 'd' : 'LLL d')}`;

/** The sheet's own words (10A). */
function sheetWords(terms, now) {
  const hours = hoursOf(saturdayOf(terms), terms.windows);
  const day = (n) => hours.filter((one) => one.day === n).map((one) => words.range(one.from, one.to)).join(', ') || 'Not free';
  const target = terms.plan.target_cents ? words.dollars(terms.plan.target_cents) : 'Not said';
  return {
    summary: [
      { label: 'Target after costs', value: target }, { label: 'Weekend', value: weekendText(saturdayOf(terms)) }, { label: 'Saturday', value: day(6) }, { label: 'Sunday', value: day(7) }, { label: 'Categories', value: terms.categories.join(' · ') || 'None yet' },
      { label: 'Distance', value: `Up to ${terms.radius_miles} mi` }, { label: 'Minimum net rate', value: terms.min_net_cents_per_hour ? `${words.dollars(terms.min_net_cents_per_hour)} / hour` : 'None' }, { label: 'Between jobs', value: `At least ${words.minutesText(terms.buffer_minutes)}` }, { label: 'Maximum jobs', value: String(terms.plan.most_jobs) },
      { label: 'Round-trip time allowance', value: words.minutesText(terms.trip_minutes) }, { label: 'Cost per mile', value: words.dollars(terms.cents_per_mile, { always: true }) },
    ],
    allowed: ['Suggest a schedule of jobs that fit', 'Count fees, your travel allowance and supplies', 'Tell you when something new fits, at most once a day'], never: ['Send a bid or book a job', 'Count a job as earned before it’s paid', 'Go under your minimum or outside your hours'],
    others_see: 'Nobody sees this plan, your target, your minimum or your travel numbers.', ends_line: `I stop looking when expected net pay from booked work reaches ${terms.plan.target_cents ? target : 'your target'}.`,
    sentence: `${target} after costs, ${!saturdayOf(terms).hasSame(now.setZone(terms.zone), 'week') ? weekendText(saturdayOf(terms)) : hours[0]?.day === 7 ? 'Sunday' : 'this weekend'}, within ${terms.radius_miles} ${words.plural(terms.radius_miles, 'mile')}.`,
  };
}

// ─── What there is ─────────────────────────────────────────────────────────

const costsOf = (gig, bid) => { const offered = new Map(extrasFor(gig.category).map((item) => [item.key, item])); return (bid?.scope?.extras || []).filter((item) => offered.get(item.key)?.cost).reduce((sum, item) => sum + item.amount_cents, 0); };
function tripTo(gig, home, terms) {
  const there = places.milesBetween(home, places.shownPoint(gig));
  return { minutes: terms.trip_minutes, miles: there == null ? 0 : Math.ceil(there * 2 * 2) / 2, cents_per_mile: terms.cents_per_mile, other_minutes: 0 };
}
/** A job's sums, as the bid form works them out: { total, fee, travel, costs, net, minutes }. `payment`: the fee that the two agreed on, once there is one. */
function sumsOf(gig, { totalCents, costCents = 0, from, to, home, terms, rate, payment = null }) {
  const minutes = from && to ? Math.round((to - from) / 60000) : Math.round(Number(gig.estimated_duration) * 60) || null;
  const found = takeHome.sums({ totalCents, costCents, workMinutes: minutes, trip: tripTo(gig, home, terms), rate });
  const fee = payment?.amount_total === totalCents ? payment.amount_platform_fee ?? found.fee : found.fee;
  return { total: totalCents, fee, travel: found.travel, costs: found.costs, net: found.net + found.fee - fee, minutes: found.minutes };
}

/**
 * This helper's own jobs in that weekend: booked, done, paid, and bids that wait, each with its hours and sums. One without a day or an hour counts from
 * the moment it was taken while the plan is on: it can't be placed, but it is booked. Throws when unread.
 */
async function ownJobs(row, terms, { home, now }) {
  const userId = row.user_id;
  const since = Date.parse(row.created_at || 0);
  const [first, last] = [saturdayOf(terms).toMillis(), saturdayOf(terms).plus({ days: 2 }).toMillis()];
  const [mine, sent] = await Promise.all([
    places.calendarRows(() => supabaseAdmin.from('Gig').select(GIG, { count: 'exact' })
      .eq('accepted_by', userId).in('status', ['assigned', 'in_progress', 'completed'])
      .eq('bids.user_id', userId).in('bids.status', ['accepted', 'assigned', 'completed']), 'Weekend jobs'),
    places.calendarRows(() => supabaseAdmin.from('GigBid').select(`id, user_id, status, bid_amount, fee_terms, scope, starts_at, ends_at, expires_at, created_at, gig:gig_id(id, user_id, title, category, status, price, scheduled_start, time_window_start, time_window_end, estimated_duration, ${places.POINT_FIELDS})`, { count: 'exact' })
      .eq('user_id', userId).in('status', ['pending', 'countered', 'pending_payment']), 'Weekend bids'),
  ]);
  const inside = (at, taken) => (at ? at[1] > first && at[0] < last : Date.parse(taken) >= since);
  const jobs = mine.map((gig) => ({ gig, bid: gig.bids?.[0] || null })).map((one) => ({ ...one, at: places.interval(one.gig, one.bid) })).filter((one) => inside(one.at, one.gig.accepted_at));
  const waits = sent.filter((bid) => bid.gig?.status === 'open' && (bid.status === 'pending_payment' || !(Date.parse(bid.expires_at) <= now))).map((bid) => ({ gig: bid.gig, bid, at: places.interval(bid.gig, bid) })).filter((one) => inside(one.at, one.bid.created_at) && (!one.at || one.at[1] > now));
  // The payment a job names. An earlier one that was let go for a new price says nothing.
  const ids = jobs.map((one) => one.gig.payment_id).filter(Boolean);
  const { data: payments, error } = ids.length ? await supabaseAdmin.from('Payment').select(`id, amount_platform_fee, ${KEPT_COLUMNS}`).in('id', ids) : { data: [] };
  if (error) throw new Error(`Payments of a weekend read failed: ${error.message}`);
  const rateOf = await taskFee.ratesFor(userId, [...jobs, ...waits].map((one) => one.gig.user_id));
  const view = ({ gig, bid, at }, state, payment = null) => {
    const totalCents = Math.round(Number(bid?.bid_amount ?? gig.price ?? 0) * 100);
    const [from, to] = at || [null, null];
    return { state, gig_id: gig.id, title: gig.title, from, to, timed: Boolean(at), ...sumsOf(gig, { totalCents, costCents: costsOf(gig, bid), from, to, home, terms, rate: taskFee.withKept(rateOf(gig.user_id), bid?.fee_terms), payment }) };
  };
  return [
    ...jobs.map((one) => {
      const payment = (payments || []).find((item) => item.id === one.gig.payment_id) || null;
      if (TROUBLE.includes(payment?.payment_status)) return { ...view(one, 'problem', payment), net: 0 };
      if (one.gig.status !== 'completed') return view(one, 'booked', payment);
      const settled = payment?.payment_status === 'transferred' ? payment : null;
      const job = view(one, settled ? 'paid' : 'done', payment);
      if (!settled) return job;
      // What arrived, not what was expected, and without what went back to the poster.
      const [kept, total] = [payeeKeeps(settled), job.total - (settled.refunded_amount || 0)];
      return { ...job, total, fee: total - kept, net: kept - job.travel - job.costs };
    }),
    ...waits.map((one) => view(one, 'waiting')),
  ].sort(soonest);
}
/**
 * Hours that Pantopus holds for this person in another search: terms that are settled, or a yes that waits for the poster (DealClaim). No earning and no
 * booking, but nothing else is planned into them. `except`: tasks that stand in the schedule already.
 */
async function heldHours(userId, except, terms, now) {
  const held = await places.heldSlots(userId, { now });
  return held.filter((row) => !except.has(row.subject_id)).map((row) => {
    const [from, to] = row.during.replace(/[[\]()"]/g, '').split(',').map((text) => Date.parse(text.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')));
    // What Pantopus holds has the time between jobs in it already.
    return { from, to: row.by_hand ? to : to - terms.buffer_minutes * 60000 };
  }).filter((one) => one.from < one.to && one.to > now);
}
/** By the clock; those without an hour last. */
const soonest = (a, b) => (a.from ?? Infinity) - (b.from ?? Infinity) || (a.gig_id < b.gig_id ? -1 : 1);

// ─── The schedule ──────────────────────────────────────────────────────────

const sum = (list, key = 'net') => list.reduce((total, one) => total + one[key], 0);
const COUNTS = ['booked', 'done', 'paid'];
/** Whether to go on looking: not once booked work reaches the target, nor with all the jobs they wanted. */
function enough(jobs, plan) {
  const mine = jobs.filter((one) => COUNTS.includes(one.state));
  if (sum(mine) >= plan.target_cents) return 'target';
  return mine.length >= plan.most_jobs ? 'jobs' : null;
}

/**
 * Which of the jobs that fit to suggest together: { picks, net }. Every choice of the most promising ones is tried, each put where it fits between what is
 * booked. First one that reaches what is left of the target in the least time; if none does, the one that earns most. Pure.
 */
function choose(candidates, { taken, left, room, place }) {
  const pool = [...candidates].sort((a, b) => b.net / b.minutes - a.net / a.minutes || b.net - a.net || (a.gig_id < b.gig_id ? -1 : 1)).slice(0, TRIED);
  let best = { picks: [], net: 0, minutes: 0, key: '' };
  const better = (a, b) => {
    const [x, y] = [a.net >= left, b.net >= left];
    if (x !== y) return x;
    if (x ? a.minutes !== b.minutes : a.net !== b.net) return x ? a.minutes < b.minutes : a.net > b.net;
    return a.picks.length !== b.picks.length ? a.picks.length < b.picks.length : a.net !== b.net ? a.net > b.net : a.key < b.key;
  };
  const tryAll = (from, chosen) => {
    if (chosen.length) {
      // The one that has to be over first is put first.
      const picks = [];
      for (const one of [...chosen].sort((a, b) => a.closes - b.closes || a.opens - b.opens || (a.gig_id < b.gig_id ? -1 : 1))) {
        const at = place(one, [...taken, ...picks]);
        if (at == null) return;
        picks.push({ ...one, from: at, to: at + one.work * 60000 });
      }
      const found = { picks: picks.sort((a, b) => a.from - b.from), net: sum(picks), minutes: sum(picks, 'minutes'), key: picks.map((one) => one.gig_id).sort().join() };
      if (better(found, best)) best = found;
    }
    if (chosen.length >= room) return;
    for (let i = from; i < pool.length; i += 1) tryAll(i + 1, [...chosen, pool[i]]);
  };
  tryAll(0, []);
  return best;
}

/**
 * Where a job fits in these hours beside what is taken: its first start in ms, or null. The same answer as work.firstRoom, with the hours of the one
 * weekend worked out once: this is asked thousands of times for one schedule.
 */
function placer(terms, now) {
  const hours = hoursOf(saturdayOf(terms), terms.windows).map((one) => [one.from.toMillis(), one.to.toMillis()]);
  const gap = gapMs(terms);
  return (one, taken) => {
    const need = one.work * 60000;
    for (const [from, to] of hours) {
      const end = Math.min(to, one.closes);
      let at = Math.max(from, one.opens, now);
      while (at + need <= end) {
        const start = at;
        const clash = taken.find((item) => start < item.to + gap && item.from < start + need + gap);
        if (!clash) return at;
        at = clash.to + gap;
      }
    }
    return null;
  };
}

/** Everything about a plan now: { jobs, picks, stopped, … }. `found`: what work.matchesFor answers for it. */
async function build(row, found, { now = Date.now(), occupied = [] } = {}) {
  // Repacking flexible jobs can choose a different time from the initial match.
  // Private calendar intervals constrain placement only, never jobs or earnings.
  if (!Array.isArray(occupied)) throw new Error('Incomplete calendar');
  const busy = occupied.map((interval) => {
    const { from, to } = interval || {};
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from >= to) throw new Error('Invalid calendar interval');
    return { from, to };
  });
  const work = require('../work');
  const terms = row.config;
  const { plan } = terms;
  const home = await places.homeOf(row.user_id);
  const jobs = home ? await ownJobs(row, terms, { home, now }) : [];
  const stopped = enough(jobs, plan);
  const rateOf = stopped || !found ? null : await taskFee.ratesFor(row.user_id, found.fits.map((item) => item.gig.user_id));
  const candidates = stopped || !found ? [] : found.fits.map((item) => {
    const { gig } = item;
    const priced = ['set_price', 'need_now'].includes(gigPriceRules.priceStyle(gig));
    // Where they name the price: the least that reaches their minimum. Without a minimum there is nothing to count with.
    const totalCents = priced ? Math.round(Number(gig.price) * 100) : item.least;
    if (!totalCents) return null;
    const minutes = Math.round(Number(gig.estimated_duration) * 60);
    return { state: 'suggested', gig_id: gig.id, title: gig.title, bid: !priced, work: minutes, ...work.spanOf(gig, minutes, terms, now), ...sumsOf(gig, { totalCents, home, terms, rate: rateOf(gig.user_id) }) };
  }).filter((one) => one && one.net > 0);
  // A bid that waits keeps its hours: a yes to it must not meet another job there.
  const held = [...jobs.filter((one) => one.timed && one.to > now), ...await heldHours(row.user_id, new Set(jobs.map((one) => one.gig_id)), terms, now)];
  const mine = jobs.filter((one) => COUNTS.includes(one.state));
  const waiting = jobs.filter((one) => one.state === 'waiting');
  const left = Math.max(0, plan.target_cents - sum(mine) - sum(waiting));
  const room = plan.most_jobs - mine.length - waiting.length;
  const picks = left > 0 && room > 0 ? choose(candidates, {
    taken: [...held, ...busy], left, room, place: placer(terms, now),
  }).picks : [];
  return { jobs, picks, stopped, plan, mine, waiting };
}

// ─── In words (10B) ────────────────────────────────────────────────────────

const net = (cents) => `${words.dollars(Math.round(cents / 100) * 100)} net`;
const STATE = {
  booked: (one) => `Booked · ${net(one.net)} estimate`, done: (one) => `Done · ${net(one.net)}, not paid yet`, paid: (one) => `Paid · ${net(one.net)}`, problem: () => 'Not counted while its payment is being sorted out',
  waiting: (one) => `Your bid is waiting · ${net(one.net)} if they pick you`, suggested: (one) => (one.bid ? `A ${words.dollars(one.total)} bid leaves ${net(one.net)}` : `Review offer · ${net(one.net)} estimate`),
};
const whole = (cents) => words.dollars(Math.round(cents / 100) * 100);

function view(built, terms, now) {
  const { jobs, picks, plan, mine, waiting, stopped } = built;
  const all = [...jobs, ...picks].sort(soonest);
  const at = (ms) => words.at(ms, terms.zone);
  const of = (state) => sum(mine.filter((one) => one.state === state));
  const open = sum(waiting) + sum(picks);
  const [paid, done, booked] = [of('paid'), of('done'), of('booked')];
  const left = plan.target_cents - paid - done - booked;
  const days = [6, 7, null].map((day) => [day, all.filter((one) => (one.timed === false ? day === null : at(one.from).weekday === day))]).filter(([, list]) => list.length).map(([day, list]) => ({
    day: day === null ? 'No hour yet' : day === 6 ? 'Saturday' : 'Sunday', rows: list.map((one) => ({ state: one.state, gig_id: one.gig_id, title: one.title, time_line: one.timed === false ? 'Agree on an hour' : words.capital(words.range(at(one.from), at(one.to))), line: STATE[one.state](one), starts_at: one.from ? new Date(one.from).toISOString() : null, ends_at: one.to ? new Date(one.to).toISOString() : null, link: `pantopus://gigs/${one.gig_id}` })), gap_line: day === null ? null : gapLine(list.filter((one) => one.state !== 'problem'), day === 6 ? 'Saturday' : 'Sunday', terms),
  }));
  const [first] = picks;
  const count = picks.length;
  return {
    title: `${whole(paid + done + booked + open)} possible · ${words.dollars(plan.target_cents)} goal`,
    money: [
      { key: 'paid', label: 'Paid so far', value: whole(paid) }, ...(done ? [{ key: 'done', label: 'Done, not paid yet', value: whole(done) }] : []), { key: 'booked', label: 'Booked · estimated net', value: whole(booked) }, ...(waiting.length ? [{ key: 'waiting', label: 'Waiting for their answer', value: whole(sum(waiting)) }] : []), { key: 'open', label: 'Needs approval', value: whole(sum(picks)) },
    ],
    line: stopped === 'target' ? 'Booked work reaches your goal, so I stopped looking.' : stopped === 'jobs' ? `You have all ${words.numberWord(plan.most_jobs).toLowerCase()} jobs you wanted, so I stopped looking.` : `${whole(left)} to go.${count ? ` ${count === 1 ? `The ${whole(first.net)} job isn’t` : 'The suggested jobs aren’t'} booked yet.` : ' Nothing more fits yet.'}`,
    days, note: 'Estimates count the fee, your travel allowance and supplies. Each job needs your own yes.',
    button: first ? { label: `Review ${at(first.from).toFormat('cccc')} ${first.bid ? 'job' : 'offer'}`, link: `pantopus://gigs/${first.gig_id}` } : null,
    breakdown: { title: 'Earnings breakdown', jobs: all.filter((one) => one.state !== 'problem').map((one) => ({ gig_id: one.gig_id, title: one.title, state: one.state, rows: breakdownOf(one) })) },
  };
}
const exact = (cents) => words.dollars(cents, { always: true });
const breakdownOf = (one) => [
  { label: one.state === 'suggested' && one.bid ? 'Your bid' : 'Task price', value: exact(one.total) }, { label: 'Helper fee', value: exact(-one.fee) }, ...(one.travel ? [{ label: 'Estimated travel cost', value: exact(-one.travel) }] : []), ...(one.costs ? [{ label: 'Supplies', value: exact(-one.costs) }] : []),
  { label: one.state === 'paid' ? 'After costs' : 'Estimated net', value: exact(one.net), strong: true },
];
/** "One hour between Saturday jobs. Travel and the 30-minute buffer fit.", from the shortest gap of the day; null with one job. */
function gapLine(list, day, terms) {
  if (list.length < 2) return null;
  const gaps = list.slice(1).map((one, i) => one.from - list[i].to);
  const shortest = Math.round(Math.min(...gaps) / 60000);
  if (shortest < 0) return `Two of your ${day} jobs overlap.`;
  const said = shortest < 60 ? `${shortest} minutes` : shortest % 60 === 0 ? `${words.numberWord(shortest / 60)} ${words.plural(shortest / 60, 'hour')}` : words.minutesText(shortest);
  const start = `${said} between ${day} jobs.`;
  if (shortest * 60000 >= gapMs(terms)) return `${start}${terms.buffer_minutes ? ` Travel and the ${terms.buffer_minutes}-minute buffer fit.` : ' Your travel fits.'}`;
  return `${start} That’s less than your travel${terms.buffer_minutes ? ` and the ${terms.buffer_minutes}-minute buffer` : ''}.`;
}

/** For its row on Taken care of: "$205 of $300 booked. One job to review." */
function rowLine(built, found) {
  const { mine, plan, stopped, picks, waiting } = built;
  const money = `${whole(sum(mine))} of ${words.dollars(plan.target_cents)} booked.`;
  if (stopped === 'target') return `${money} That’s your goal, so I stopped looking.`;
  if (stopped === 'jobs') return `${money} You have all the jobs you wanted.`;
  return `${money} ${picks.length ? `${words.numberWord(picks.length)} ${words.plural(picks.length, 'job')} to review.` : waiting.length ? `${words.numberWord(waiting.length)} ${words.plural(waiting.length, 'bid')} waiting.` : found ? 'Nothing more fits yet.' : 'I’m looking.'}`;
}

/** One that was booked and isn't any more: what was found is put in front of its owner again. `known`: the bookings it last knew of. */
const fellThrough = (built, known) => (known || []).some((id) => !built.mine.some((one) => one.gig_id === id));
const bookedIds = (built) => built.mine.map((one) => one.gig_id);

module.exports = { schema, HOURS, prepare, sheetWords, beginsAt, gapMs, build, view, rowLine, choose, placer, enough, fellThrough, bookedIds };
