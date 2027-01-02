'use strict';

/**
 * The terms of a deal: what a person may ask for, checked and completed, and how they are said back
 * (docs/product/deal-agent/02-pilot-contract.md, sections 8 and 9, and 05-negotiation-contract.md, section 7). Pure but for reading the task and the home. A problem names its field; nothing
 * is guessed for the person except the defaults the screen shows them.
 */

const Joi = require('joi');
const { DateTime } = require('luxon');
const { GIG_CATEGORIES } = require('./categories');
const { canonicalGigCategory } = require('../magicTaskService');
const gigPriceRules = require('../gigPriceRules');
const levels = require('./levels');
const words = require('./words');
const scope = require('./scope');
const places = require('./places');
const compare = require('./compare');
const use = () => require('./learn/use');
const weekend = () => require('./learn/weekend');

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const SOONEST_MS = 3 * HOUR_MS;
const HELPER_DAYS = 14;
const HELPER_DAYS_MOST = 60;
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MONEY = Joi.number().integer().min(100).max(99999999);

const LEVELS = ['assist', 'negotiate'];
const QUESTIONS = ['scope', 'supplies', 'time', 'duration'];
const posterSchema = Joi.object({
  // `handle` is stored as a level and `auto` (levels.js): one helper may be reserved by itself (autoReserve.js).
  level: Joi.string().valid(...LEVELS, levels.HANDLE).default('assist'),
  auto: Joi.object({ reserve: Joi.boolean().valid(true).default(true) }).allow(null).default(null),
  // What it may offer: the first offer, the last one, and what some more is worth. Under "Assist me" they only shape a suggestion.
  target_cents: MONEY.allow(null).default(null),
  last_cents: MONEY.allow(null).default(null),
  trades: Joi.array().max(6).items(Joi.alternatives(
    Joi.object({ kind: Joi.string().valid('include').required(), key: Joi.string().max(40).required(), up_to_cents: MONEY.required() }),
    Joi.object({ kind: Joi.string().valid('supply').required(), key: Joi.string().max(40).required() }),
  )).unique('key').default([]),
  questions: Joi.array().items(Joi.string().valid(...QUESTIONS)).unique().default(QUESTIONS),
  limit_cents: MONEY.allow(null).default(null),
  must: Joi.array().items(Joi.string().max(40)).max(6).unique().allow(null).default(null),
  until: Joi.date().iso().allow(null).default(null),
  must_all: Joi.boolean(),
  priority: Joi.string().valid(...compare.PRIORITIES).default('best_value'),
}).custom(levels.read('target_cents', { reserve: true }));
const helperSchema = Joi.object({
  // `handle` is stored as a level and `auto` (levels.js).
  level: Joi.string().valid(...LEVELS, levels.HANDLE).default('assist'),
  target_cents_per_hour: MONEY.max(100000).allow(null).default(null),
  last_cents_per_hour: MONEY.max(100000).allow(null).default(null),
  covers: Joi.array().items(Joi.string().max(40)).max(60).unique().default([]),
  other_minutes: Joi.number().integer().min(0).max(480).default(0),
  start_talks: Joi.boolean().default(true),
  per_day: Joi.number().integer().min(1).max(5).default(3),
  categories: Joi.array().items(Joi.string().max(100)).max(8).unique().default([]),
  radius_miles: Joi.number().integer().min(1).max(50).default(8),
  windows: Joi.array().max(7).items(Joi.object({
    days: Joi.array().items(Joi.number().integer().min(1).max(7)).min(1).max(7).unique().required(),
    from: Joi.string().pattern(HHMM).required(), to: Joi.string().pattern(HHMM).required(),
  })).default([{ days: [6, 7], from: '09:00', to: '17:00' }]),
  min_net_cents_per_hour: MONEY.max(100000).allow(null).default(null),
  trip_minutes: Joi.number().integer().min(0).max(480).default(30),
  cents_per_mile: Joi.number().integer().min(0).max(1000).default(0),
  buffer_minutes: Joi.number().integer().min(0).max(480).default(30),
  until: Joi.date().iso().allow(null).default(null),
  // "Handle everything": how many jobs it may say yes to by itself, on a switch of its own (accept.js).
  auto: Joi.object({ most_jobs: Joi.number().integer().min(1).max(5).required() }).allow(null).default(null),
}).custom(levels.read('target_cents_per_hour', { most_jobs: 1 }));

/** 4 PM the day before the job; an hour before it when that is less than three hours away; two days from now without a day. */
function defaultUntil(gig, zone, now) {
  const { from } = words.taskTimes(gig, zone);
  let at = now.plus({ hours: 48 });
  if (from) {
    const before = from.minus({ days: 1 }).set({ hour: 16, minute: 0, second: 0, millisecond: 0 });
    at = before.toMillis() - now.toMillis() >= SOONEST_MS ? before : from.minus({ hours: 1 });
  }
  const deadline = Date.parse(gig.deadline || '');
  return Number.isFinite(deadline) && deadline < at.toMillis() ? words.at(deadline, zone) : at;
}

const WEEKEND = [6, 7];
const allDays = (windows) => [...new Set(windows.flatMap((window) => window.days))].sort((a, b) => a - b);
const dayName = (day, short) => DateTime.fromObject({ weekYear: 2026, weekNumber: 1, weekday: day }).toFormat(short ? 'ccc' : 'cccc');
/** "Weekend work", "Weekday work", "Saturday work", "Work near you" */
function helperTitle(terms) {
  if (terms.plan) return 'Weekend plan';
  const days = allDays(terms.windows);
  if (days.length === 1) return `${dayName(days[0])} work`;
  if (days.every((day) => WEEKEND.includes(day))) return 'Weekend work';
  return days.every((day) => day <= 5) ? 'Weekday work' : 'Work near you';
}
/** "Saturday jobs", "weekend jobs", "jobs" */
function jobWords(terms) {
  const days = allDays(terms.windows);
  if (days.length === 1) return `${dayName(days[0])} jobs`;
  if (days.every((day) => WEEKEND.includes(day))) return 'weekend jobs';
  return days.every((day) => day <= 5) ? 'weekday jobs' : 'jobs';
}
const clock = (time) => { const [hour, minute] = time.split(':').map(Number); return DateTime.fromObject({ year: 2026, month: 1, day: 5, hour, minute }); };
/** "Sat–Sun · 9–5", "Mon, Wed · 6–9 PM" */
function windowText({ days, from, to }) {
  const sorted = [...days].sort((a, b) => a - b);
  const run = sorted.length > 1 && sorted.every((day, i) => !i || day === sorted[i - 1] + 1);
  const said = sorted.length === 7 ? 'Every day' : run ? `${dayName(sorted[0], true)}–${dayName(sorted[sorted.length - 1], true)}` : sorted.map((day) => dayName(day, true)).join(', ');
  const [a, b] = [clock(from), clock(to)];
  // "9–5" is how a working day is said; anything else says its half of the day.
  const plain = a.minute === 0 && b.minute === 0 && a.hour >= 6 && a.hour < 12 && b.hour > 12 && b.hour <= 18;
  return `${said} · ${plain ? `${a.toFormat('h')}–${b.toFormat('h')}` : words.range(a, b)}`;
}

/** Windows that touch the hour a clock change skips or repeats, before `until`: never guessed, always asked about. */
function clockProblem(windows, zone, now, until) {
  for (let day = now.startOf('day'); day <= until; day = day.plus({ days: 1 })) {
    const [start, end] = [day.startOf('day').offset, day.endOf('day').offset];
    if (start === end) continue;
    for (const window of windows.filter((one) => one.days.includes(day.weekday))) {
      for (const time of [window.from, window.to]) {
        const [hour, minute] = time.split(':').map(Number);
        if (hour >= 1 && hour < 3) {
          return `The clocks change on ${words.longDay(day, now)}, so ${words.hour(clock(`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`))} isn’t clear that night. Choose another time.`;
        }
      }
    }
  }
  return null;
}

/**
 * The poster's terms for one task: { terms, problems, summary, … }. The task's own times win over the goal's.
 */
function forPoster(gig, given, now, { negotiation = false, reserving = false, live = null, then = null } = {}) {
  const zone = places.gigZone(gig);
  const local = words.at(now, zone);
  const problems = [];
  const asked = scope.asked(gig);
  const keys = asked.map((item) => item.key);
  const must = given.must && !given.must_all ? keys.filter((key) => given.must.includes(key)) : keys;
  const closest = defaultUntil(gig, zone, local);
  const until = given.until ? words.at(given.until, zone) : closest;
  const { from } = words.taskTimes(gig, zone);
  const deadline = Date.parse(gig.deadline || '');
  if (gig.status !== 'open') problems.push({ field: null, line: 'This task isn’t open any more.' });
  if (gigPriceRules.priceStyle(gig) === 'need_now') problems.push({ field: null, line: 'The first person who accepts gets this one, so there is nothing to compare.' });
  if (until.toMillis() <= local.toMillis()) problems.push({ field: 'until', line: 'That time has passed. Choose a later one.' });
  else if (from && until > from) problems.push({ field: 'until', line: `The task starts ${words.shortWhen(from, local)}. Choose an earlier time.` });
  else if (Number.isFinite(deadline) && until.toMillis() > deadline) problems.push({ field: 'until', line: `The task closes ${words.shortWhen(words.at(deadline, zone), local)}. Choose an earlier time.` });
  const choices = posterLevels(gig, negotiation, { ...given, reserving, then });
  const handle = Boolean(given.handle || given.auto);
  if (handle && !reserving) problems.push({ field: 'auto', line: levels.OFF_LINE });
  if (handle && !given.limit_cents) problems.push({ field: 'limit_cents', line: 'Say the most you’d pay. I never reserve anyone above it.' });
  // Only what the task still asks for can be traded.
  const trades = (given.trades || []).filter((trade) => asked.some((item) => item.key === trade.key && (trade.kind === 'supply' ? item.kind === 'supply' : !must.includes(item.key))));
  const terms = {
    role: 'poster', gig_id: gig.id, level: given.level, limit_cents: given.limit_cents, must, must_all: must.length === keys.length, until: until.toUTC().toISO(), priority: given.priority, zone,
    target_cents: given.target_cents ?? null, last_cents: given.last_cents ?? null, trades, questions: QUESTIONS.filter((kind) => (given.questions || QUESTIONS).includes(kind)),
    // What it was reviewed for: a task that asks for something else needs a new look.
    ...(given.auto ? { auto: { reserve: true } } : {}),
    ...(given.level === 'negotiate' || given.auto ? { scope_version: gig.scope_version ?? 1, task_key: compare.taskKey(gig) } : {}),
    // What they let Pantopus remember (services/deals/learn), where the task's own hours leave a choice.
    ...(live ? use().time(words.taskTimes(gig, zone), given, live) : {}),
  };
  problems.push(...(given.level === 'negotiate' && !choices[1].offered ? [{ field: 'level', line: choices[1].why }] : []), ...posterPriceProblems(terms));
  // One that may reserve goes on for a while after that: the first reservation may run out, and the next best bid gets its turn.
  const last = Math.min(until.toMillis() + 48 * HOUR_MS, from ? from.toMillis() : Infinity, Number.isFinite(deadline) ? deadline : Infinity);
  return { terms, problems, levels: choices, title: gig.title, ends: given.auto && last > until.toMillis() ? words.at(last, zone) : until, local, ...posterWords(gig, terms, local) };
}

/** How much Pantopus does for a poster (levels.js). */
function posterLevels(gig, negotiation, chosen) {
  const fixed = ['set_price', 'need_now'].includes(gigPriceRules.priceStyle(gig));
  return levels.list('poster', chosen, { negotiate: !negotiation ? levels.OFF_LINE : fixed ? 'This task has a set price, so there’s nothing to negotiate.' : null, handle: chosen.reserving ? null : levels.OFF_LINE, then: chosen.reserving ? chosen.then : null,
    also: chosen.level === 'negotiate' && chosen.target_cents ? `I also negotiate, starting at ${words.dollars(chosen.target_cents)}.` : null });
}

/** The numbers of an instruction have to fit each other, so that nothing it may offer can ever pass the limit. */
function posterPriceProblems(terms) {
  const { level, limit_cents: limit, target_cents: target, last_cents: last, trades } = terms;
  const extra = trades.filter((trade) => trade.kind === 'include').reduce((sum, trade) => sum + trade.up_to_cents, 0);
  const out = [];
  if (level === 'negotiate' && !target) out.push({ field: 'target_cents', line: 'Choose a first offer. I start there.' });
  if (last && !target && level !== 'negotiate') out.push({ field: 'target_cents', line: 'Choose a first offer as well.' });
  if (target && limit && target > limit) out.push({ field: 'target_cents', line: `That’s over your ${words.dollars(limit)} limit.` });
  else if (last && target && last < target) out.push({ field: 'last_cents', line: 'Your last offer can’t be less than your first offer.' });
  else if (last && limit && last > limit) out.push({ field: 'last_cents', line: `That’s over your ${words.dollars(limit)} limit.` });
  else if (extra && limit && (last || target || 0) + extra > limit) out.push({ field: 'trades', line: `With everything extra that could pass your ${words.dollars(limit)} limit. Lower one of them.` });
  return out;
}

/** "Rake and bags + haul-away + disposal"; more than three are counted. */
function mustText(items) {
  if (!items.length) return 'Nothing in particular';
  const said = scope.notable(items);
  return said.length > 3 ? `${words.numberWord(items.length)} things` : words.capital(said.map((item) => item.short.toLowerCase()).join(' + '));
}

const PRIORITY_WORDS = { best_value: 'Best value', lowest_cost: 'Lowest cost', soonest: 'Soonest' };
/** The goal in one line, as a person would say it: "Saturday between 9 AM and noon, including haul-away and disposal." */
function goalLine(gig, terms, now) {
  const { from, to } = words.taskTimes(gig, terms.zone);
  const wanted = scope.asked(gig).filter((item) => terms.must_all || (terms.must || []).includes(item.key));
  const when = !from ? null : `${words.longDay(from, now)} ${to ? `between ${words.hour(from)} and ${words.hour(to)}` : `at ${words.hour(from)}`}`;
  const what = wanted.length ? `including ${words.listed(scope.notable(wanted).map((item) => item.bring || item.noun))}` : null;
  return when || what ? `${words.capital([when, what].filter(Boolean).join(', '))}.` : null;
}

/** What a poster reads before Pantopus may reserve somebody for them (autoReserve.js). */
function handleWords(gig, terms, now) {
  const until = words.shortWhen(words.at(terms.until, terms.zone), now);
  const word = scope.offerWord(gig);
  const talks = terms.level === 'negotiate';
  return {
    allowed: [
      `Compare every ${word} with what your task asks for`, `Reserve the one I’d recommend for two hours, once your comparing ends (${until}) or sooner when it would run out. Only one that confirms everything, for ${terms.limit_cents ? words.dollars(terms.limit_cents) : 'your total'} or less`,
      'Reserve the next best one if the first runs out unpaid. After two, or when you release one, I stop and ask', ...(talks ? [`Make each helper up to two offers for discussion, starting at ${terms.target_cents ? words.dollars(terms.target_cents) : 'your first offer'}`] : []),
    ],
    never: ['Pay, or hold anything on your card. You pay to book', 'Reserve before 8 AM or after 7 PM, or two people at once', 'Share your limit or your address'],
    others_see: `The helper reads that Pantopus reserved them for you, until when, and that you haven’t paid yet.${talks ? ' Offers I send are marked as from Pantopus for you.' : ''} Nobody sees your limit.`,
    sentence: `Pantopus reserves one helper for you, inside your limit. You pay to book.`,
  };
}

function posterWords(gig, terms, now) {
  const asked = scope.asked(gig).filter((item) => terms.must_all || (terms.must || []).includes(item.key));
  const until = words.at(terms.until, terms.zone);
  return {
    summary: [
      { label: 'Max total, with fees', value: terms.limit_cents ? words.dollars(terms.limit_cents) : 'None' },
      ...(scope.asked(gig).length ? [{ label: 'Must include', value: mustText(asked) }] : []),
      { label: 'Compare until', value: `${words.shortDay(until, now)} · ${words.hour(until)}` },
      { label: 'What matters most', value: PRIORITY_WORDS[terms.priority] },
      ...(terms.prefer_time ? [{ label: 'At the same price', value: `${words.capital(terms.prefer_time)} first` }] : []),
      ...(terms.level === 'negotiate' ? negotiationRows(gig, terms) : []),
    ],
    ...(terms.level === 'negotiate' ? {
      allowed: ['Compare bids', `Make each helper up to two offers for discussion, starting at ${terms.target_cents ? words.dollars(terms.target_cents) : 'your first offer'}`, ...(terms.questions?.length ? [`Ask helpers about ${questionWords(terms.questions)}`] : []), 'Say yes to terms inside your limit, for discussion'],
      never: ['Hire or pay anyone', 'Share your limit or your address', 'Write anything but these offers and questions'],
      others_see: 'Helpers see the task, the time window and any offer I send, marked as from Pantopus for you. Nobody sees your limit or your last offer before it’s made.',
      sentence: goalLine(gig, terms, now) || 'Pantopus compares the bids and negotiates for you, inside your limit.',
    } : {
      allowed: scope.offerWord(gig) === 'bid' ? ['Compare bids', 'Draft replies for you to send'] : ['Compare the people who say yes'], never: ['Hire or pay anyone', 'Write to anyone'],
      others_see: `Helpers see the task and the time window.${terms.limit_cents ? ' Nobody sees your limit.' : ''}`, sentence: goalLine(gig, terms, now) || `Pantopus compares the ${scope.offerWord(gig)}s on this task for you.`,
    }),
    ends_line: `Ends ${words.shortWhen(until, now)}.`,
    ...(terms.auto ? handleWords(gig, terms, now) : {}),
  };
}

const QUESTION_WORDS = { scope: 'what’s included', supplies: 'supplies', time: 'the time', duration: 'how long it takes' };
const questionWords = (kinds) => words.listed(kinds.map((kind) => QUESTION_WORDS[kind]));
function negotiationRows(gig, terms) {
  const rows = new Map(scope.asked(gig).map((item) => [item.key, item]));
  const of = (kind) => (terms.trades || []).filter((trade) => trade.kind === kind && rows.has(trade.key));
  return [
    { label: 'First offer', value: terms.target_cents ? words.dollars(terms.target_cents) : 'Not said' },
    { label: 'Last offer', value: terms.last_cents ? words.dollars(terms.last_cents) : 'None' },
    ...of('include').map((trade) => ({ label: `More for ${rows.get(trade.key).noun}`, value: `up to ${words.dollars(trade.up_to_cents)}` })),
    ...(of('supply').length ? [{ label: 'I can provide', value: words.capital(words.listed(of('supply').map((trade) => rows.get(trade.key).bring))) }] : []),
    { label: 'I may ask about', value: terms.questions?.length ? words.capital(questionWords(terms.questions)) : 'Nothing' },
  ];
}

// A weekend plan is put together with its helper, job by job (learn/weekend.js).
const ASKS_FIRST = 'A weekend plan asks before each job.';
/** The helper's search: from their home, in its zone. */
function forHelper(home, given, now, { adult = null, negotiation = false, automatic = false, unpaid = null, lacking = null, live = null, raw = null } = {}) {
  const filled = live ? use().kinds(raw, given, live) : { categories: given.categories };
  const problems = [];
  // Asked once, the way a first bid asks; a search for someone who can't take a task would only ever find nothing.
  if (adult) problems.push({ field: null, code: adult.body.code, line: adult.body.error });
  const zone = home?.zone || 'America/Los_Angeles';
  const local = words.at(now, zone);
  const categories = [...new Set(filled.categories.map((name) => canonicalGigCategory(name)).filter((name) => GIG_CATEGORIES.includes(name)))];
  const latest = local.plus({ days: HELPER_DAYS_MOST });
  // "Plan my weekend": its own hours and its own end.
  const planned = given.plan ? weekend().prepare(given, raw, local) : null;
  if (planned) problems.push(...planned.problems);
  const until = planned ? planned.until : given.until ? words.at(given.until, zone) : local.plus({ days: HELPER_DAYS }).set({ hour: 21, minute: 0, second: 0, millisecond: 0 });
  if (!home) problems.push({ field: 'radius_miles', line: 'Add your home to search near it.' });
  if (!categories.length) problems.push({ field: 'categories', line: 'Choose at least one kind of job.' });
  const windows = (planned ? planned.windows : given.windows).map((window) => ({ days: [...window.days].sort((a, b) => a - b), from: window.from, to: window.to }));
  if (!windows.length) problems.push({ field: 'windows', line: 'Say when you’re available.' });
  if (windows.some((window) => window.from >= window.to)) problems.push({ field: 'windows', line: 'A day has to end after it starts. For a night, add two times.' });
  if (planned) {
    const line = clockProblem(windows, zone, words.at(planned.from.toMillis(), zone), until);
    if (line) problems.push({ field: 'windows', line });
  } else if (until <= local) problems.push({ field: 'until', line: 'That day has passed. Choose a later one.' });
  else if (until > latest) problems.push({ field: 'until', line: `Choose a day before ${latest.toFormat('LLL d')}.` });
  else {
    const line = clockProblem(windows, zone, local, until);
    if (line) problems.push({ field: 'windows', line });
  }
  const { min_net_cents_per_hour: rate, radius_miles: radius, trip_minutes: trip, cents_per_mile: perMile, buffer_minutes: buffer } = given;
  const options = coversOptions(categories);
  const known = new Set(options.flatMap((group) => group.items.map((item) => item.key)));
  const covers = (given.covers || []).filter((key) => known.has(key));
  const { level, target_cents_per_hour: target, last_cents_per_hour: last } = given;
  if (level === 'negotiate') {
    if (!negotiation) problems.push({ field: 'level', line: 'This isn’t available right now.' });
    if (!target) problems.push({ field: 'target_cents_per_hour', line: 'Choose a first offer by the hour. I start there.' });
    if (known.size && !covers.length) problems.push({ field: 'covers', line: 'Say what you can do and bring. I never promise anything else.' });
  }
  if (target && rate && target < rate) problems.push({ field: 'target_cents_per_hour', line: `That’s under your ${words.dollars(rate)} minimum.` });
  else if (last && target && last > target) problems.push({ field: 'last_cents_per_hour', line: 'Your last offer can’t be more than your first offer.' });
  else if (last && rate && last < rate) problems.push({ field: 'last_cents_per_hour', line: `That’s under your ${words.dollars(rate)} minimum.` });
  if (given.auto) {
    if (planned) problems.push({ field: 'auto', line: ASKS_FIRST });
    else if (!automatic) problems.push({ field: 'auto', line: 'This isn’t available right now.' });
    else if (lacking) problems.push({ field: 'auto', code: lacking.code, line: lacking.line, blocked: lacking });
    if (!rate) problems.push({ field: 'min_net_cents_per_hour', line: 'Say the least you work for by the hour. I never go under it.' });
    if (level !== 'negotiate' && known.size && !covers.length) problems.push({ field: 'covers', line: 'Say what you can do and bring. I never promise anything else.' });
    if (!trip && !perMile) problems.push({ field: 'trip_minutes', line: 'Say how long you’d travel, or what a mile costs you, so that I count it.' });
    if (unpaid) problems.push({ field: 'auto', code: unpaid.body.code, line: unpaid.body.error });
  }
  const more = { target_cents_per_hour: target ?? null, last_cents_per_hour: last ?? null, covers, other_minutes: given.other_minutes ?? 0, start_talks: given.start_talks ?? true, per_day: given.per_day ?? 3 };
  const terms = { role: 'helper', level, ...more, categories, radius_miles: radius, windows, min_net_cents_per_hour: rate, trip_minutes: trip, cents_per_mile: perMile, buffer_minutes: buffer, until: until.toUTC().toISO(), zone, auto: given.auto ? { most_jobs: given.auto.most_jobs } : null, ...(live ? { learned: filled.learned } : {}), ...(planned ? { plan: planned.plan } : {}) };
  const byItself = planned ? ASKS_FIRST : !automatic ? levels.OFF_LINE : lacking ? lacking.line : null;
  return { terms, problems, levels: levels.list('helper', terms, { negotiate: negotiation ? null : levels.OFF_LINE, handle: byItself, blocked: byItself && !planned && automatic ? lacking : null, also: terms.auto && level === 'negotiate' && target ? `I also negotiate, starting at ${words.dollars(target)} an hour.` : null }), automatic: { title: 'Handle everything', line: 'I say yes to matching jobs within your rules. The poster still picks and pays.', offered: !byItself, why: byItself, most: 5 }, covers_options: options, title: helperTitle(terms), ends: until, local, ...helperWords(terms, local) };
}

/** What a helper can say they do and bring, for the kinds of work they chose: [{ category, items: [{ key, label }] }]. */
const coversOptions = (categories) => categories.map((category) => ({ category, items: scope.catalogue(category).items.map(({ key, label, kind }) => ({ key, label, kind })) })).filter((group) => group.items.length);

const coversText = (list) => (list?.length ? `${words.numberWord(list.length)} ${words.plural(list.length, 'thing')}` : 'Nothing yet');
const jobsText = (count) => `${words.numberWord(count).toLowerCase()} ${words.plural(count, 'job')}`;
/** What the helper reads before they allow it to say yes. */
function automaticWords(terms, until) {
  const talks = terms.level === 'negotiate';
  const rate = terms.min_net_cents_per_hour ? `${words.dollars(terms.min_net_cents_per_hour)} an hour` : 'your minimum';
  return {
    allowed: [
      'Look for open tasks that fit', `Say yes to a posted price that leaves you ${rate} or more after the fee and your travel`,
      ...(talks ? ['Discuss terms, and send the bid once they are settled'] : []), `Keep your hours free for up to ${jobsText(terms.auto.most_jobs)}, with ${terms.buffer_minutes ? words.minutesText(terms.buffer_minutes).replace(/ min$/, ' minutes') : 'no time'} between them`,
    ],
    never: ['Take a Need now, licensed or open-ended job, or look after a child', 'Promise work you haven’t said you do', 'Charge or pay anyone', 'Share your minimum, your address or your travel numbers'],
    others_see: 'The poster sees your yes, marked as from Pantopus for you, and picks. Nobody sees your minimum or your travel numbers.',
    ends_line: `I’ll look until ${until.toFormat('LLL d')} and say yes to up to ${jobsText(terms.auto.most_jobs)}. You can withdraw each until they pick.`,
  };
}

function helperWords(terms, now) {
  if (terms.plan) return weekend().sheetWords(terms, now);
  const until = words.at(terms.until, terms.zone);
  const miles = `${terms.radius_miles} ${words.plural(terms.radius_miles, 'mile')}`;
  const said = terms.windows.map(windowText);
  return {
    summary: [
      { label: 'Categories', value: terms.categories.join(' · ') || 'None yet' },
      { label: 'Within', value: miles },
      { label: 'Available', value: said.join('; ') || 'Not said' },
      { label: 'Minimum net rate', value: terms.min_net_cents_per_hour ? `${words.dollars(terms.min_net_cents_per_hour)} / hour` : 'None' },
      { label: 'Round-trip time allowance', value: words.minutesText(terms.trip_minutes) },
      { label: 'Cost per mile', value: words.dollars(terms.cents_per_mile, { always: true }) },
      { label: 'Time between jobs', value: words.minutesText(terms.buffer_minutes) },
      { label: 'Search ends', value: words.shortDay(until, now) },
      ...(terms.auto ? [{ label: 'Handle everything', value: `Up to ${jobsText(terms.auto.most_jobs)}` }, ...(terms.level === 'negotiate' ? [] : [{ label: 'What you do and bring', value: coversText(terms.covers) }])] : []),
      ...(terms.level === 'negotiate' ? [
        { label: 'First offer', value: terms.target_cents_per_hour ? `${words.dollars(terms.target_cents_per_hour)} / hour` : 'Not said' },
        { label: 'Last offer', value: terms.last_cents_per_hour ? `${words.dollars(terms.last_cents_per_hour)} / hour` : 'None' },
        { label: 'What you do and bring', value: coversText(terms.covers) },
        { label: 'New discussions a day', value: terms.start_talks ? `Up to ${terms.per_day}` : 'None. I only find jobs.' },
      ] : []),
    ],
    ...(terms.auto ? automaticWords(terms, until) : terms.level === 'negotiate' ? {
      allowed: ['Look for open tasks that fit', ...(terms.start_talks ? [`Suggest terms on up to ${terms.per_day} of them a day, for discussion`] : []), 'Answer offers there with one more of your own, a yes or a pass'],
      never: ['Send a bid or take a job', 'Promise work you haven’t said you do', 'Share your minimum, your address or your travel numbers'],
      others_see: 'The poster sees each offer I send, marked as from Pantopus for you. Nobody sees your minimum, your travel numbers, or your last offer before it’s made.',
      ends_line: `I’ll look and negotiate until ${until.toFormat('LLL d')}. You send every bid yourself.`,
    } : {
      allowed: ['Look for open tasks that fit', 'Tell you when something new fits, at most once a day'], never: ['Send a bid', 'Write to anyone'],
      others_see: 'Nobody sees this search, your minimum or your travel numbers.',
      ends_line: `I’ll find matches until ${until.toFormat('LLL d')}. You choose which bids to send.`,
    }),
    sentence: `${words.capital(words.listed(terms.categories.map((name, i) => (i ? name.toLowerCase() : name))))} within ${miles}, ${said.join('; ')}.`,
  };
}

module.exports = { mustText, posterSchema, helperSchema, defaultUntil, forPoster, forHelper, posterWords, helperWords, helperTitle, jobWords, windowText, allDays, DAY_MS, SOONEST_MS };
