'use strict';

/**
 * Compare bids (docs/product/deal-agent/02-pilot-contract.md, sections 6 and 7): each bid with only what the poster can verify, and, for a
 * poster who asked, which one fits best and why. Rules alone make the pick, from the bids and the poster's own instruction;
 * the same inputs always give the same answer. A helper's minimum, travel or other work is never read here.
 */

const { createHash } = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { releasedGig } = require('../gigSides');
const gigBidList = require('../gigBidList');
const gigPriceRules = require('../gigPriceRules');
const gigEligibility = require('../gigEligibility');
const blockService = require('../blockService');
const gigPricingService = require('../gig/gigPricingService');
const words = require('./words');
const badges = require('./badge');
const cards = require('./card');
const scope = require('./scope');
const places = require('./places');
const { DealError } = require('./switches');

const GIG_FIELDS = `${gigBidList.GIG_FIELDS}, title, accepted_by, price, pay_type, engagement_mode, deadline, schedule_type, scheduled_start, time_window_start, time_window_end, estimated_duration, ${places.POINT_FIELDS}, ${gigEligibility.LICENCE_COLUMNS}`
  .split(',').map((field) => field.trim()).filter((field, i, all) => all.indexOf(field) === i).join(', ');
const LIVE = ['pending', 'countered'];
const PRIORITIES = ['best_value', 'lowest_cost', 'soonest'];
// Nobody pays a fee for hiring today; what a poster pays is the bid (stripeService). It has a line of its own so that a change shows.
const POSTER_FEE_CENTS = 0;

const centsOf = (bid) => Math.round(Number(bid.bid_amount) * 100);
const totalOf = (bid) => centsOf(bid) + POSTER_FEE_CENTS;

/** The bidders this poster has hired before, for work that the poster confirmed was done. Unread: nobody, which only leaves a badge out. */
async function hiredBefore(posterId, bidderIds) {
  if (!bidderIds.length) return new Set();
  const { data } = await supabaseAdmin.from('Gig').select('accepted_by').eq('user_id', posterId).eq('status', 'completed').not('owner_confirmed_at', 'is', null).in('accepted_by', bidderIds).limit(200);
  return new Set((data || []).map((row) => row.accepted_by));
}

// ─── One bid in words ──────────────────────────────────────────────────────

const nameOf = (bid) => bid.bidder?.displayName || 'Someone';
const isBusiness = (bid) => bid.bidder?.accountType === 'business' || bid.bidder?.account_type === 'business';
const firstName = (bid) => (isBusiness(bid) ? nameOf(bid) : nameOf(bid).split(/\s+/)[0]);
const initialsOf = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';

function person(bid, hired) {
  const reviews = Number(bid.bidder?.review_count);
  const rating = Number(bid.bidder?.average_rating);
  const stars = Number.isSafeInteger(reviews) && reviews > 0 && rating >= 1 && rating <= 5
    ? `★ ${rating.toFixed(1)}` : null;
  const paid = bid.bidder?.paid_task_count;
  const jobs = paid === 0 ? 'New here' : Number.isSafeInteger(paid) && paid > 0
    ? `${paid} completed ${words.plural(paid, 'job')}` : null;
  const miles = bid.bidder_distance_miles ? `${bid.bidder_distance_miles} mi` : null;
  const line = (count) => [jobs, stars && `${stars} (${count})`, miles].filter(Boolean).join(' · ');
  return {
    name: nameOf(bid), photo_url: bid.bidder?.avatarUrl || null, initials: initialsOf(nameOf(bid)),
    rating_line: line(`${reviews} ${words.plural(reviews, 'review')}`), rating_short: line(reviews),
    badges: [bid.bidder_verified_home ? 'Verified home' : null, hired.has(bid.user_id) ? 'Hired before' : null].filter(Boolean),
    handle: bid.bidder?.handle || null,
  };
}

/** Everything a bid says about its scope: the line, the short one and the rows. */
function scopeWords(gig, bid, zone, reader = 'poster') {
  const rows = scope.asked(gig).map((item) => ({ item, answer: scope.answerOf(bid, item.key) }));
  const said = (answer) => rows.filter((row) => row.answer === answer).map((row) => row.item);
  const [yes, no, unknown, theirs] = [said('included'), said('excluded'), said('unsure'), said('poster')];
  const from = bid.starts_at ? words.at(bid.starts_at, zone) : null;
  const to = bid.ends_at ? words.at(bid.ends_at, zone) : null;
  const clock = from ? words.range(from, to) : null;
  const bring = yes.filter((item) => item.kind === 'supply');
  // Bagging the leaves is the job itself: left unsaid while everything else is included too.
  const work = yes.filter((item) => item.kind !== 'supply');
  const left = scope.withoutImplied(no);
  const does = left.length ? work : scope.notable(work);
  const parts = [];
  if (bring.length) parts.push(`Brings ${words.listed(bring.map((item) => item.bring))}.`);
  if (does.length === 1 && left.length) parts.push(`${words.capital(does[0].noun)} only.`);
  else if (does.length) parts.push(`Includes ${words.listed(does.map((item) => item.noun))}.`);
  if (theirs.length) parts.push(`${reader === 'helper' ? 'The poster has' : 'You have'} ${words.listed(theirs.map((item) => item.bring))}.`);
  if (left.length) parts.push(`No ${words.listed(left.map((item) => scope.bare(item.noun)), 'or')}.`);
  if (unknown.length && unknown.length === rows.length) parts.push('Hasn’t said what’s included.');
  else if (unknown.length) parts.push(`Hasn’t said if ${words.listed(unknown.map((item) => item.noun))} ${scope.isAre(unknown)} included.`);
  const short = !rows.length ? null : left.length ? `No ${scope.bare(left[0].noun)}${left.length > 1 ? `, no ${scope.bare(left[1].noun)}` : ''}` : unknown.length ? unknown.length === rows.length ? 'Hasn’t said what’s included' : 'Not everything is said' : 'All work included';
  return {
    scope_line: [clock, parts.join(' ')].filter(Boolean).join(' · ') || null,
    scope_short: [from ? words.hour(from) : null, short].filter(Boolean).join(' · ') || null,
    rows: rows.map(({ item, answer }) => ({
      key: item.key, mark: { included: 'yes', poster: 'yes', excluded: 'no', unsure: 'unknown' }[answer],
      text: { included: item.label, poster: `${reader === 'helper' ? 'The poster has' : 'You have'}: ${item.short.toLowerCase()}`, excluded: `${rowName(item)}: not included`, unsure: `${rowName(item)}: not said` }[answer],
    })),
  };
}

/** Before "not included": "Disposal fees", not "Include disposal fees". */
const rowName = (item) => (/^Include /.test(item.label) ? words.capital(item.label.slice('Include '.length)) : item.label);

/**
 * When a choice about these bids is due, in ms, or null: whichever comes first of what is still ahead, a lapse, the poster's own time (`until`),
 * the task's closing or its time. Bids lapse after 48 hours, which can be after the job.
 */
function reviewBy(gig, bids, { until = null, now = Date.now() } = {}) {
  const lapses = [...bids.flatMap((bid) => [bid.expires_at, bid.starts_at]), until].map((value) => Date.parse(value || '')).filter((ms) => ms > now);
  if (!lapses.length) return null;
  const { from, to } = words.taskTimes(gig, places.gigZone(gig));
  if (from && (to || from).toMillis() <= now) return null;
  return Math.min(...lapses, ...[Date.parse(gig.deadline || ''), from?.toMillis(), to?.toMillis()].filter((ms) => ms > now));
}

/** Why this bid can't be taken now, or null. `paying`: the bid the poster has begun to pay for, if any. */
function whyNot(gig, bid, now, paying = null) {
  if (gig.status !== 'open') return 'This task isn’t open any more.';
  // Begun, and maybe left: the same button goes on with it.
  if (bid.status === 'pending_payment') return null;
  if (!LIVE.includes(bid.status) || (bid.expires_at && Date.parse(bid.expires_at) <= now.toMillis())) return `This ${scope.offerWord(gig)} expired.`;
  if (startOf(bid) <= now.toMillis()) return `The time in this ${scope.offerWord(gig)} has passed.`;
  // One checkout at a time: a second would only be refused.
  if (paying && paying.id !== bid.id) return `Finish or cancel ${firstName(paying)}’s ${words.dollars(totalOf(paying))} booking first.`;
  if (scope.isOutdated(gig, bid)) return `The task changed after this ${scope.offerWord(gig)}. ${firstName(bid)} has to confirm it first.`;
  if (bid.status === 'countered') return `You’ve asked ${firstName(bid)} for ${words.dollars(Number(bid.counter_amount) * 100)}${alsoAsked(gig, bid)}. Take that back first to hire at ${words.dollars(centsOf(bid))}.`;
  return null;
}

/** " with haul-away and disposal": what a waiting counter asks for beside its price. */
function alsoAsked(gig, bid) {
  const more = scope.asked(gig).filter((item) => (bid.counter_include || []).includes(item.key));
  return more.length ? ` with ${words.listed(more.map((item) => item.bring || item.noun))}` : '';
}

/** "Alex said no to $80." after a counter was answered, or null. */
function counterLine(bid) {
  if (bid.status !== 'pending' || !(Number(bid.counter_amount) > 0) || !['declined', 'accepted'].includes(bid.counter_status)) return null;
  return `${firstName(bid)} said ${bid.counter_status === 'accepted' ? 'yes' : 'no'} to ${words.dollars(Number(bid.counter_amount) * 100)}.`;
}

/** What "Suggest a change" opens with: the bid as an offer to change (a point it leaves open is asked for), and what a question could ask instead. */
function proposeFrom(gig, bid) {
  // Read late: the discussion's own files read this one.
  const packet = require('./talk/packet');
  const view = require('./talk/view');
  const offer = packet.fromBid(gig, bid);
  return { label: 'Suggest a change', form: view.formFor(gig, offer, 'poster'), can_ask: view.askable(gig, offer) };
}

function bidView(gig, bid, { zone, now, hired, canCounter, paying = null, talk = null, canTalk = false, reserving = null, asking = null, why: chosen = null }) {
  const total = words.dollars(totalOf(bid));
  const why = (asking ? `I’m booking ${asking.name} right now.` : null) || whyNot(gig, bid, now, paying) || reserving?.blocks(bid) || null;
  const outdated = scope.isOutdated(gig, bid);
  const { from, to } = words.taskTimes(gig, zone);
  const start = bid.starts_at ? words.at(bid.starts_at, zone) : null;
  const day = start || from;
  const answered = Array.isArray(gig.requirements);
  return {
    // The one that Pantopus is booking isn't a payment that they could finish (spend/taskBooking.js, asListed).
    id: bid.id, user_id: bid.user_id, status: asking?.bid_id === bid.id ? 'checking' : bid.status, ...(asking?.bid_id === bid.id ? { being_booked: true } : {}),
    // What it shows first (card.js), beside the person's portrait and reviews in `person`.
    card: cards.ofBid({ cents: totalOf(bid), from: start || from, to: start ? words.at(bid.ends_at, zone) : to, now, scopeState: outdated ? 'unknown' : scope.scopeState(gig, bid), why: chosen }),
    // The one that is reserved says so; what it says beside the button is its own line.
    badge: reserving?.reservation?.bid_id === bid.id ? reserving.reservation.badge : asking?.bid_id === bid.id ? badges.CHECKING : badges.forBid(gig, bid, { reader: 'poster', outdated, now: now.toMillis() }), updated_at: bid.updated_at, amount_cents: centsOf(bid),
    person: person(bid, hired),
    // Said as in a discussion: nobody should think a person wrote it.
    ...(bid.by_pantopus ? { by_pantopus: true, by_line: `Pantopus, for ${firstName(bid)}` } : {}),
    total_line: `${total} total · Fees included`, total_short: `${total} total`,
    ...(answered ? scopeWords(gig, bid, zone) : { scope_line: bid.proposed_time || null, scope_short: bid.proposed_time || null, rows: [] }),
    // Said of the task as it was: not a yes to the one there is now.
    ...(outdated ? {
      scope_short: [start ? words.hour(start) : null, 'Has to confirm the change'].filter(Boolean).join(' · '),
      scope_line: [start ? words.range(start, words.at(bid.ends_at, zone)) : null, 'What’s included isn’t confirmed yet.'].filter(Boolean).join(' · '),
      rows: scope.asked(gig).map((item) => ({ key: item.key, mark: 'unknown', text: `${rowName(item)}: not confirmed yet` })),
    } : {}),
    scope_state: outdated ? 'unknown' : scope.scopeState(gig, bid),
    time_line: day ? `${words.longDay(day, now)}${start ? ` · ${words.range(start, words.at(bid.ends_at, zone))}` : ''}` : null,
    extras: (bid.scope?.extras || []).map((item) => {
      const row = scope.extrasFor(gig.category).find((one) => one.key === item.key);
      return row && { label: `${row.label}${item.quantity > 1 ? ` × ${item.quantity}` : ''}`, value: words.dollars(item.amount_cents) };
    }).filter(Boolean),
    fee_line: { label: `Total with ${words.dollars(POSTER_FEE_CENTS)} poster fee`, value: total },
    message: bid.message || null,
    review: { label: `${bid.status === 'pending_payment' && asking?.bid_id !== bid.id ? 'Finish' : 'Review'} ${total} booking`, enabled: !why, why },
    // Keeping one for two hours before paying (reserve.js); null when there is nothing to reserve.
    ...(reserving ? { reserve: why ? null : reserving.offer(bid) } : {}),
    counter: canCounter && bid.status === 'pending' && !why ? { label: 'Ask for a change' } : null,
    // What became of the last change that was asked for, once it was answered.
    counter_line: counterLine(bid),
    // A counter that waits, also on a bid that ran out or a task that changed meanwhile: today's `counter/withdraw`.
    // Offers for discussion (services/deals/talk): the one there is, or a way to begin one, shown in place of `counter`.
    talk, propose: canTalk && !talk && !paying && bid.status === 'pending' && !(Date.parse(bid.expires_at) <= now.toMillis()) && gig.status === 'open' ? proposeFrom(gig, bid) : null,
    take_back: bid.status === 'countered' ? { label: `Withdraw ${words.dollars(Number(bid.counter_amount) * 100)}` } : null,
  };
}

// ─── The pick ──────────────────────────────────────────────────────────────

const startOf = (bid) => (bid.starts_at ? Date.parse(bid.starts_at) : Infinity);
const endOf = (bid) => (bid.ends_at ? Date.parse(bid.ends_at) : Infinity);
const cameFirst = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : 1);
const less = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
// `a.weighs`: what a bid counts as once what the poster said more work is worth to them is taken off; `a.open`: how much it leaves unsaid.
const ORDERS = {
  best_value: (a, b) => (a.weighs ?? totalOf(a)) - (b.weighs ?? totalOf(b)) || less(!a.starts_at, !b.starts_at) || (a.open || 0) - (b.open || 0) || less(startOf(a), startOf(b)) || cameFirst(a, b),
  lowest_cost: (a, b) => totalOf(a) - totalOf(b) || less(endOf(a), endOf(b)) || cameFirst(a, b),
  soonest: (a, b) => less(endOf(a), endOf(b)) || totalOf(a) - totalOf(b) || cameFirst(a, b),
};

/** What the poster said the work in this bid is worth to them beyond their musts: "More for haul-away, up to $15". */
const worthOf = (gig, bid, terms) => (terms.trades || []).filter((trade) => trade.kind === 'include' && scope.answerOf(bid, trade.key) === 'included').reduce((sum, trade) => sum + trade.up_to_cents, 0);
const weighed = (gig, bid, terms) => ({ ...bid, weighs: totalOf(bid) - worthOf(gig, bid, terms), open: scope.asked(gig).filter((item) => scope.answerOf(bid, item.key) === 'unsure').length });
/** Two bids by this poster's own terms, the better one first. */
const orderOf = (gig, terms) => { const order = ORDERS[terms.priority] || ORDERS.best_value; return (a, b) => order(weighed(gig, a, terms), weighed(gig, b, terms)); };

/** The same order, with the preferred part of the day where the priority leaves a tie. */
function orderFor(gig, terms, prefer) {
  const { priority } = terms;
  const order = orderOf(gig, terms);
  if (!prefer) return order;
  const { partOf } = require('./learn/use');
  const zone = places.gigZone(gig);
  const byPart = (a, b) => Number(partOf(b.starts_at, zone) === prefer) - Number(partOf(a.starts_at, zone) === prefer);
  const byEnd = (a, b) => less(endOf(a), endOf(b));
  const byTotal = (a, b) => totalOf(a) - totalOf(b);
  const byValue = (a, b) => weighed(gig, a, terms).weighs - weighed(gig, b, terms).weighs;
  if (priority === 'soonest') return (a, b) => byEnd(a, b) || byTotal(a, b) || byPart(a, b) || order(a, b);
  if (priority === 'lowest_cost') return (a, b) => byTotal(a, b) || byEnd(a, b) || byPart(a, b) || order(a, b);
  return (a, b) => byValue(a, b) || less(!a.starts_at, !b.starts_at) || byPart(a, b) || order(a, b);
}

/** What this poster can't do without: everything the task asks for now, or the ones they kept. */
const mustKeys = (gig, terms) => {
  const all = scope.asked(gig).map((item) => item.key);
  return terms.must_all || !terms.must ? all : all.filter((key) => terms.must.includes(key));
};

/** Whether a bid's time lies in the task's window; a bid without a time is taken to fit it. */
function inWindow(gig, bid) {
  if (!bid.starts_at) return true;
  const [opens, closes] = [Date.parse(gig.time_window_start || ''), Date.parse(gig.time_window_end || '')];
  return !(startOf(bid) < opens) && !(endOf(bid) > closes) && scope.onItsDay(gig, startOf(bid));
}

/**
 * The bid that fits best, or null: { bid, others, reason }. Pure: the bids, the task and the poster's own terms are all it uses.
 * `out` are bidders who can't take it any more. `terms`: { limit_cents, must, priority }. `prefer`: the part of the day they like, which only decides
 * between two that are otherwise equal (services/deals/learn). Whoever writes to a helper leaves it out.
 */
function pick(gig, bids, terms, { now = Date.now(), out = new Set(), prefer = null } = {}) {
  const must = mustKeys(gig, terms);
  const live = bids.filter((bid) => bid.status === 'pending' && !out.has(bid.user_id) && !(Date.parse(bid.expires_at) <= now) && !(startOf(bid) <= now) && !scope.isOutdated(gig, bid) && inWindow(gig, bid));
  const complete = live.filter((bid) => ['complete', 'none'].includes(scope.scopeState(gig, bid, must)));
  const fits = complete.filter((bid) => !terms.limit_cents || totalOf(bid) <= terms.limit_cents);
  if (!fits.length) return { bid: null, live, complete };
  const [best, ...others] = [...fits].sort(orderFor(gig, terms, prefer));
  return { bid: best, others, live, complete, prefer: prefer && [...fits].sort(orderOf(gig, terms))[0] !== best ? prefer : null };
}

/** "You said haul-away is worth up to $15 more.": why one that costs more is the pick. */
function worthLine(gig, bid, terms) {
  const counted = terms.trades.filter((trade) => trade.kind === 'include' && scope.answerOf(bid, trade.key) === 'included');
  const rows = scope.asked(gig).filter((item) => counted.some((trade) => trade.key === item.key));
  return `You said ${words.listed(rows.map((item) => item.noun))} ${scope.isAre(rows)} worth up to ${words.dollars(worthOf(gig, bid, terms))} more.`;
}

function recommendationWords(gig, { bid, others, live, prefer }, terms) {
  const name = firstName(bid);
  const must = mustKeys(gig, terms);
  const word = scope.offerWord(gig);
  // Said of everything the task asks, or else only of what the poster marked: never more than this bid says.
  const said = { complete: `${name} confirmed every requirement.`, none: null }[scope.scopeState(gig, bid)];
  const parts = [said === undefined ? must.length ? `${name} covers everything you marked as a must.` : null : said];
  if (others.length) {
    const same = `the ${words.numberWord(others.length + 1).toLowerCase()} ${word}s that fit`;
    if (terms.priority === 'soonest' && endOf(bid) < Math.min(...others.map(endOf))) parts.push(`It’s done first of ${same}.`);
    else if (totalOf(bid) < Math.min(...others.map(totalOf))) parts.push(`It’s the lowest total of ${same}.`);
    else if (totalOf(bid) > Math.min(...others.map(totalOf)) && worthOf(gig, bid, terms)) parts.push(worthLine(gig, bid, terms));
    else if (prefer) parts.push(`Another ${word} costs the same. You prefer the ${prefer}, so I’d take this one.`);
  }
  parts.push(POSTER_FEE_CENTS ? `You pay ${words.dollars(totalOf(bid))} including ${words.dollars(POSTER_FEE_CENTS)} in poster fees.` : `You pay ${words.dollars(totalOf(bid))}.`);
  // A cheaper bid that isn't the pick says why, so the list explains itself.
  const cheaper = live.filter((one) => totalOf(one) < totalOf(bid) && one.id !== bid.id).sort((a, b) => totalOf(a) - totalOf(b))[0];
  const missing = cheaper && scope.asked(gig).filter((item) => must.includes(item.key) && !['included', 'poster'].includes(scope.answerOf(cheaper, item.key)));
  if (missing?.length) {
    const left = missing.filter((item) => scope.answerOf(cheaper, item.key) === 'excluded');
    parts.push(left.length ? `${firstName(cheaper)}’s ${words.dollars(totalOf(cheaper))} ${word} leaves out ${words.listed(scope.withoutImplied(left).map((item) => item.noun))}.`
      : missing.length === scope.asked(gig).length ? `${firstName(cheaper)}’s ${words.dollars(totalOf(cheaper))} ${word} doesn’t say what’s included.`
      : `${firstName(cheaper)}’s ${words.dollars(totalOf(cheaper))} ${word} doesn’t say if ${words.listed(missing.map((item) => item.noun))} ${scope.isAre(missing)} included.`);
  }
  return { bid_id: bid.id, title: `Why I’d pick ${name}`, line: parts.filter(Boolean).join(' ') };
}

/** Why there is no pick though people have answered: never silence. */
function noPickWords(gig, bids, { live, complete }, terms) {
  const word = scope.offerWord(gig);
  if (complete.length) return terms.limit_cents ? `The ${word}s that cover everything are over your limit.` : null;
  if (live.length) return `No ${word} covers everything yet.${word === 'bid' ? ' You can ask for what’s missing.' : ''}`;
  const changed = bids.filter((bid) => scope.isOutdated(gig, bid)).length;
  if (changed) return `The task changed after ${changed === 1 ? `this ${word}` : `these ${word}s`}. I’ll look again when ${changed === 1 ? 'it’s' : 'they’ve'} been confirmed.`;
  if (bids.some((bid) => bid.status === 'countered')) return 'You’ve asked for a change. I’ll look again when it’s answered.';
  return bids.some((bid) => bid.status === 'pending_payment') ? null : `None of these ${word}s can be taken right now.`;
}

/** Bidders who can't take it now: blocked since, or no longer old enough or licensed. One that can't be checked isn't recommended. */
async function unavailable(gig, bids) {
  const out = new Set();
  await Promise.all([...new Set(bids.filter((bid) => LIVE.includes(bid.status)).map((bid) => bid.user_id))].map(async (id) => {
    const [blocked, refusal] = await Promise.all([blockService.isBlocked(gig.user_id, id).catch(() => true), gigEligibility.takeRefusal(id, gig)]);
    if (blocked || refusal) out.add(id);
  }));
  return out;
}

const countWords = (gig, count, now, zone) => {
  const { from } = words.taskTimes(gig, zone);
  const what = gigPriceRules.priceStyle(gig) === 'set_price' ? words.plural(count, 'person', 'people') : words.plural(count, 'bid');
  return `${words.numberWord(count)} ${what}${from ? ` for ${words.longDay(from, now)}` : ''}`;
};

async function readGig(gigId) {
  const { data: gig, error } = await releasedGig(gigId, GIG_FIELDS);
  if (error && error.code !== '22P02') throw new Error(`Task read failed: ${error.message}`);
  if (!gig) throw new DealError(404, 'GIG_NOT_FOUND', 'Gig not found');
  return gig;
}

/** The bids that still count: waiting, asked for a change, or being paid for. */
const shown = (bids) => bids.filter((bid) => ['pending', 'countered', 'pending_payment'].includes(bid.status));

const GONE_MS = 24 * 60 * 60 * 1000;
/** Those that ran out in the last day, once for each person who has no other: they stay in sight, at the end, and say why they can't be taken. */
function justExpired(bids, live, now) {
  const seen = new Set(live.map((bid) => bid.user_id));
  return bids.filter((bid) => bid.status === 'expired' && Date.parse(bid.expires_at) > now - GONE_MS)
    .sort((a, b) => Date.parse(b.expires_at) - Date.parse(a.expires_at))
    .filter((bid) => !seen.has(bid.user_id) && seen.add(bid.user_id));
}

/** Whom the poster booked, once the choice is made: who, when, for how much and where to look. Null when nobody was, or it was called off. */
function bookedWords(gig, bids, now, zone) {
  const bid = gig.accepted_by && ['assigned', 'in_progress', 'completed'].includes(gig.status) ? bids.find((one) => one.status === 'accepted' && one.user_id === gig.accepted_by) : null;
  if (!bid) return null;
  const cents = Math.round(Number(bid.bid_amount) * 100);
  const [from, to] = [bid.starts_at, bid.ends_at].map((value) => value && words.at(value, zone));
  const when = from ? `${words.nearDay(from, now)} · ${words.range(from, to)}` : words.taskWhen(gig, zone, now);
  return { bid_id: bid.id, badge: badges.forBid(gig, bid, { reader: 'poster', now: now.toMillis() }), title: `You booked ${firstName(bid)}`, line: [when, cents > 0 ? words.dollars(cents) : null].filter(Boolean).join(', '), link: `pantopus://gigs/${gig.id}`, button: 'See the booking' };
}

/**
 * GET /api/gigs/:id/compare. The caller has checked that this person may manage the task.
 * @param {{ limit_cents?: number, must?: string[], priority?: string, until?: string }|null} terms  The poster's instruction, or null
 */
async function page(gig, { terms = null, deal = null, discussing = false, reserving: canReserve = false, viewer = null, prefer = null, booking = {}, now: at = new Date() } = {}) {
  // While Pantopus asks the poster's bank for one of them (spend/taskHold.js), nobody else can be booked, and there is no payment of theirs to finish.
  const { asking = null, ...allowed } = booking;
  if (gigPriceRules.priceStyle(gig) === 'need_now') throw new DealError(409, 'NOT_COMPARABLE', 'The first person who accepts gets this one, so there is nothing to compare.');
  const zone = places.gigZone(gig);
  const now = words.at(at, zone);
  const everyBid = await gigBidList.load(gig, { whole: true });
  const bids = shown(everyBid);
  const gone = gig.status === 'open' ? justExpired(everyBid, bids, at.getTime()) : [];
  const paying = bids.find((bid) => bid.status === 'pending_payment') || null;
  const [hired, out] = await Promise.all([hiredBefore(gig.user_id, [...new Set([...bids, ...gone].map((bid) => bid.user_id))]), terms ? unavailable(gig, bids) : new Set()]);
  const canCounter = gigPriceRules.priceStyle(gig) !== 'set_price' && gig.status === 'open';
  // Once they have begun to book someone, or hired, the choice is made.
  const open = gig.status === 'open';
  const reserving = open && canReserve ? await require('./reserve').forCompare(gig, everyBid, at.getTime(), viewer) : null;
  const found = open && terms && !paying && !reserving?.reservation ? pick(gig, bids, terms, { now: at.getTime(), out, prefer }) : null;
  // Of the one that is recommended, or else of the one that is reserved.
  const recommendation = found?.bid ? recommendationWords(gig, found, terms) : null;
  const why = recommendation || (reserving?.reservation ? { bid_id: reserving.reservation.bid_id, line: reserving.reservation.why } : null);
  const talks = require('./talk/talks');
  const [talking, reach] = await Promise.all([talks.forCompare(gig, bids, at, { on: discussing }), discussing ? talks.reachable(gig, [...new Set(bids.map((bid) => bid.user_id))]) : new Set()]);
  const { from } = words.taskTimes(gig, zone);
  const due = open ? reviewBy(gig, bids.filter((bid) => LIVE.includes(bid.status)), { until: terms?.until, now: at.getTime() }) : null;
  const count = bids.length;
  const byHand = open ? null : bookedWords(gig, everyBid, now, zone);
  // Whom Pantopus booked was booked by nobody's hand: an app that knows only these words says so too.
  const booked = byHand && allowed.automatic_booking ? { ...byHand, title: allowed.automatic_booking.title } : byHand;
  return {
    as_of: at.toISOString(),
    gig_id: gig.id,
    title: booked && !count ? booked.title : count ? countWords(gig, count, now, zone) : gone.length ? `${words.capital(scope.offerWord(gig))}s that expired` : gigPriceRules.priceStyle(gig) === 'set_price' ? 'Compare helpers' : 'Compare bids',
    count_line: `${count} ${gigPriceRules.priceStyle(gig) === 'set_price' ? words.plural(count, 'person', 'people') : words.plural(count, 'bid')}`,
    subject_line: [from ? words.longDay(from, now) : null, gig.title].filter(Boolean).join(' · '),
    bids: [...bids, ...gone].map((bid) => bidView(gig, bid, { zone, now, hired, canCounter, paying, talk: talking.byHelper.get(bid.user_id) || null, canTalk: reach.has(bid.user_id), reserving, asking, why: why?.bid_id === bid.id ? why.line : null })),
    // The one that is reserved, with its end and what happens then, or for a day what became of the last one; each null when there is none.
    ...(reserving ? { reservation: reserving.reservation, ended_reservation: reserving.ended } : {}),
    // People who suggested terms without a bid yet.
    talks: talking.others,
    // The poster's own instruction for this task, running or not, for "Let Pantopus handle it" or its page; null when there is none.
    deal,
    recommendation,
    no_pick: found && !found.bid && count ? noPickWords(gig, bids, found, terms) : null,
    review_line: due ? `Review by ${words.dueWhen(words.at(due, zone), now)}.` : null,
    review_by: due ? new Date(due).toISOString() : null,
    profiles_label: count === 1 ? 'See their profile' : count === 2 ? 'See both profiles' : count ? `See all ${count} profiles` : null,
    // Whom Pantopus booked by itself, and what that waits for (spend/taskBooking.js): only for whoever may allow it.
    ...allowed,
    // Somebody was booked: that is what this page is about now.
    booked,
    empty: count || gone.length || booked ? null : !open ? { title: 'This task is closed', line: 'Nobody can bid on it any more.' } : { title: gigPriceRules.priceStyle(gig) === 'set_price' ? 'Nobody has said yes yet' : 'No bids yet', line: gigPriceRules.priceStyle(gig) === 'set_price' ? 'You’ll get a notification when someone says yes.' : 'You’ll get a notification when someone names a price.' },
  };
}

// ─── Asking for a change ───────────────────────────────────────────────────

/** What a poster read a task as when they let Pantopus negotiate: another key, and they read it once more. */
const taskKey = (gig) => createHash('sha256').update(JSON.stringify([gig.category, gig.schedule_type, Number(gig.estimated_duration) || null, ...[gig.scheduled_start, gig.time_window_start, gig.time_window_end].map((value) => (value ? Date.parse(value) : null)),
  (gig.requirements || []).map((item) => [item.key, item.by])])).digest('hex').slice(0, 16);

/** Whether the task is another one than the poster read when they let Pantopus negotiate: what it asks for, its length, its time or its version. */
const changedSince = (config, gig) => Boolean(config.task_key) && (config.task_key !== taskKey(gig) || config.scope_version !== (gig.scope_version ?? 1));

/** The labeled price for work of this kind and length, in cents and in words, or null: { low_cents, high_cents, line }. */
async function typicalPrice(gig) {
  const point = places.shownPoint(gig);
  const typical = await gigPricingService.getGigPriceBenchmark({ category: gig.category, latitude: point?.latitude, longitude: point?.longitude, durationHours: Number(gig.estimated_duration) });
  if (!typical) return null;
  const [low, high] = [Math.round(typical.low) * 100, Math.round(typical.high) * 100];
  const local = typical.source === 'local';
  return { low_cents: low, high_cents: high, local, line: `${local ? 'Neighbors paid' : 'Typical:'} ${words.dollars(low)} to ${words.dollars(high)} for ${words.lengthText(typical.duration_hours)}. ${local ? 'Some of it can be for materials or disposal.' : 'Our estimate, for the work alone.'}` };
}

/** Whether a bid has more in it than the typical price is for, which is the work alone: something to bring, a cost, haul-away beside the bagging. */
const coversMore = (gig, bid) => scope.asked(gig).some((item) => !item.core && scope.answerOf(bid, item.key) === 'included') || (bid.scope?.extras || []).length > 0;

/** GET /api/gigs/:id/bids/:bidId/counter-draft. `must`: the rows the poster marked. `limitCents` works nothing out: an amount over it
 * is only left empty, and nothing says so. */
async function counterDraft(gig, bidId, { must = null, limitCents = null, now: at = new Date() } = {}) {
  if (gigPriceRules.priceStyle(gig) === 'set_price') throw new DealError(409, 'NO_COUNTER', 'On a set price you can accept their price or pass.');
  const zone = places.gigZone(gig);
  const now = words.at(at, zone);
  const bids = await gigBidList.load(gig, { whole: true });
  const bid = bids.find((one) => one.id === bidId);
  if (!bid) throw new DealError(404, 'BID_NOT_FOUND', 'Bid not found');
  if (bid.status === 'countered') throw new DealError(409, 'COUNTER_WAITING', `You’ve already asked ${firstName(bid)} for a change.`);
  if (whyNot(gig, bid, now)) throw new DealError(409, 'BID_CHANGED', whyNot(gig, bid, now));
  const asked = scope.asked(gig);
  const missing = asked.filter((item) => !['included', 'poster'].includes(scope.answerOf(bid, item.key)) && (!must || must.includes(item.key)));
  const typical = Number(gig.estimated_duration) > 0 ? await typicalPrice(gig) : null;
  // Nobody is asked to add the rest for more than someone who can be booked charges for all of it. The helper isn't told of that bid.
  const others = missing.length && typical ? bids.filter((one) => one.user_id !== bid.user_id) : [];
  const { complete } = pick(gig, others, { must }, { now: at.getTime(), out: others.length ? await unavailable(gig, others) : new Set() });
  const whole = [...(complete || [])].sort((a, b) => totalOf(a) - totalOf(b))[0] || null;
  const capped = Boolean(whole) && totalOf(whole) < typical.high_cents;
  const top = typical ? (capped ? centsOf(whole) : typical.high_cents) : null;
  const helps = top && !(limitCents && top > limitCents) && (missing.length ? top > centsOf(bid) : top < centsOf(bid) && !coversMore(gig, bid));
  const due = reviewBy(gig, [bid], { now: at.getTime() });
  const { from, to } = words.taskTimes(gig, zone);
  const when = !from ? '' : `, ${words.longDay(from, now)}${to ? ` between ${words.hour(from)} and ${words.hour(to)}` : ''}`;
  const name = firstName(bid);
  return {
    title: `Ask ${name} for a change`, button: `Send to ${name}`, bid_id: bid.id, bid_line: `${words.dollars(centsOf(bid))}${missing.length ? ` · ${words.lower(scopeWords(gig, bid, zone).scope_short.split(' · ').pop())}` : ''}`,
    amount_cents: helps ? top : null,
    amount_note: typical ? [typical.line, capped ? `${firstName(whole)} does all of it for ${words.dollars(totalOf(whole))}.` : null].filter(Boolean).join(' ') : null,
    include: missing.map((item) => ({ key: item.key, label: item.label })),
    message: missing.length ? `Could you also include ${words.listed(missing.map((item) => (item.kind === 'supply' ? item.bring : item.noun)))}${when}?` : null,
    after: `${name} can say yes or no. You still pick and pay yourself.`,
    expires_line: due ? `Their bid is open until ${words.at(due, zone).hasSame(now, 'day') ? words.dueWhen(words.at(due, zone), now) : words.shortWhen(words.at(due, zone), now)}.` : null,
  };
}

module.exports = { recommendationWords, coversMore, reviewBy, taskKey, changedSince, typicalPrice, GIG_FIELDS, PRIORITIES, POSTER_FEE_CENTS, orderOf, readGig, page, pick, counterDraft, firstName, whyNot, totalOf, shown, countWords, scopeWords, mustKeys, person, hiredBefore, unavailable };
