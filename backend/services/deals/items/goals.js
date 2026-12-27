'use strict';

/**
 * "Find it for me" and "Sell with Pantopus": what a buyer or a seller may ask for, checked and completed, and how it is said back
 * (docs/product/deal-agent/07-items-contract.md, sections 7 and 8). Pure but for reading the item and the home. A problem names its field; nothing
 * is guessed for a person except the defaults the sheet shows them, and a budget or a distance is never widened.
 */

const Joi = require('joi');
const stripeService = require('../../../stripe/stripeService');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const { LISTING_CATEGORIES, LISTING_CONDITIONS } = require('../../../constants/marketplace');
const { KINDS, kindMeant } = require('../../../config/itemFacts');
const levels = require('../levels');
const words = require('../words');
const { clip } = require('../../ai/assistantKit');
const places = require('../places');
const facts = require('./facts');
const handoff = require('./handoff');
const offers = require('./offers');
// Lazily, as in find.js.
const privately = () => require('./private/find');
const watches = () => require('./private/watches');
const { DealError, privateOn, autoHoldOn, OFF } = require('../switches');
const use = () => require('../learn/use');

const DAY_MS = 24 * 60 * 60 * 1000;
const MONEY = Joi.number().integer().min(100).max(offers.MOST_CENTS);
const LEVELS = ['assist', 'negotiate'];
const PRIORITIES = ['best_value', 'soonest', 'lowest_cost'];
const buyerSchema = Joi.object({
  // `handle` is stored as one of the two others: the permission to hold a card is given on a page of its own (../spend/permission.js).
  level: Joi.string().valid(...LEVELS, levels.HANDLE).default('assist'),
  saved_search_id: Joi.string().uuid().allow(null).default(null),
  // A quiet heads-up of their own for private things, given to this goal (08-private-matches-contract.md, section 4).
  watch_id: Joi.string().uuid().allow(null).default(null),
  query: Joi.string().trim().max(100).allow('', null).default(null), category: Joi.string().valid(...LISTING_CATEGORIES).allow(null).default(null), kind: Joi.string().valid(...Object.keys(KINDS)).allow(null).default(null),
  must: Joi.array().max(6).items(Joi.object({ key: Joi.string().max(40).required(), value: Joi.string().valid('yes', 'no'), min: Joi.number().integer(), max: Joi.object({ w: Joi.number(), d: Joi.number(), h: Joi.number() }) })).default([]),
  condition: Joi.string().valid(...LISTING_CONDITIONS).allow(null).default(null),
  handoff: Joi.string().valid('delivery', 'pickup', 'either').default('either'), by: Joi.date().iso().allow(null).default(null),
  radius_miles: Joi.number().integer().min(1).max(50).allow(null), limit_cents: MONEY.allow(null), priority: Joi.string().valid(...PRIORITIES).default('best_value'), until: Joi.date().iso().allow(null).default(null),
  // Asking sellers by itself what a listing doesn't say: only rows of the list, and never who asks (section 6). Left out, the level decides: "Assist me"
  // stops before contacting anyone (design, page 2), and its owner asks with a tap.
  ask: Joi.boolean(),
  // "Worth to you": how much more a delivered one, or one they can have today, may cost and still come first. It only orders what fits (find.js): it
  // never lifts the total, no offer is made from it, and only its owner sees it.
  worth_delivery_cents: MONEY.allow(null).default(null), worth_today_cents: MONEY.allow(null).default(null),
  // "Negotiate for me": the first offer, the last one, what the same day is worth, and whether they can load it.
  target_cents: MONEY.allow(null).default(null), last_cents: MONEY.allow(null).default(null), same_day_cents: Joi.number().integer().min(100).max(offers.MOST_CENTS).allow(null).default(null), can_load: Joi.boolean().default(false),
  per_day: Joi.number().integer().min(1).max(5).default(3),
}).custom((value) => (value.level === levels.HANDLE ? { ...value, level: value.target_cents ? 'negotiate' : 'assist', handle: true } : value));
const sellerSchema = Joi.object({
  // `handle` is stored as a level and `auto` (../levels.js); the price from which it may accept is theirs to say.
  level: Joi.string().valid(...LEVELS, levels.HANDLE).default('assist'),
  min_net_cents: MONEY.allow(null).default(null), by: Joi.date().iso().allow(null).default(null), loading: Joi.string().valid(...handoff.LOADS).allow(null).default(null),
  strategy: Joi.string().valid('fast', 'balanced', 'top').default('balanced'), until: Joi.date().iso().allow(null).default(null),
  target_cents: MONEY.allow(null).default(null), last_cents: MONEY.allow(null).default(null),
  // "Say yes for me": one offer of at least this much, once, in time and loaded as asked (section 10). Off unless the seller turns it on.
  auto: Joi.object({ from_cents: MONEY.required() }).allow(null).default(null),
}).custom(levels.read('target_cents', null));

const dayAt = (time, hour) => time.set({ hour, minute: 0, second: 0, millisecond: 0 });
const whenText = (time, now) => `${words.shortDay(time, now)} · ${words.hour(time)}`;
const PRIORITY_WORDS = { best_value: 'Best value', soonest: 'Soonest', lowest_cost: 'Lowest cost' };
const STRATEGY = {
  fast: { title: 'Sell fast', line: 'The offer that takes it away first, above your minimum.' }, balanced: { title: 'Balanced', line: 'The most money from someone who collects in time and loads as you asked.' }, top: { title: 'Top price', line: 'The most money, as long as it’s gone in time.' },
};
const { OFF_LINE } = levels;
const HOLD_NEXT = { kind: 'hold_permission', line: 'Next you choose how much, and which card. Nothing is held before you allow it there.' };

// ─── Buying ────────────────────────────────────────────────────────────────

/** What a saved search already says, for a goal that starts from it. Only its owner's. */
async function fromSavedSearch(userId, id) {
  const { data, error } = await supabaseAdmin.from('SavedSearch').select('id, query, filters, radius_miles, latitude, longitude').eq('id', id).eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`Saved search read failed: ${error.message}`);
  if (!data) return null;
  const { category = null, max_price: most = null, is_free: free = false } = data.filters || {};
  return { free: Boolean(free), point: { latitude: Number(data.latitude), longitude: Number(data.longitude) }, query: data.query, category: LISTING_CATEGORIES.includes(category) ? category : null, radius_miles: Math.min(50, Math.max(1, Math.round(Number(data.radius_miles)))), limit_cents: most ? Math.round(Number(most) * 100) : null };
}

const kindText = (terms) => terms.query?.toLowerCase() || KINDS[terms.kind]?.label.toLowerCase() || (terms.category ? words.lower(terms.category.replace(/_/g, ' ')) : 'item');
/** "One standing desk", and "Furniture" for a search that names only a category, as a shared search is called (household.js). */
const buyerTitle = (terms) => (!terms.query && !terms.kind && terms.category ? words.capital(kindText(terms)) : `One ${kindText(terms)}`);

/** The buyer's goal: { terms, problems, summary, … }. */
function forBuyer(home, given, now, { negotiation = false, saved = null, live = null, holding = false, next = HOLD_NEXT } = {}) {
  const problems = [];
  const zone = home?.zone || 'America/Los_Angeles';
  const local = words.at(now, zone);
  const query = given.query || saved?.query || null;
  const kind = given.kind || kindMeant(query, given.category || saved?.category || null);
  const category = kind ? KINDS[kind].category : given.category || saved?.category || null;
  const by = given.by ? words.at(given.by, zone) : null;
  // The evening before it is needed, or a week from now, whichever is first.
  const week = dayAt(local.plus({ days: 7 }), 18);
  const before = by && dayAt(by.minus({ days: 1 }), 18);
  const closest = !by || by > week.plus({ days: 1 }) ? week : before > local.plus({ hours: 3 }) ? before : by.minus({ hours: 2 });
  const until = given.until ? words.at(given.until, zone) : closest;
  if (!home) problems.push({ field: 'radius_miles', line: 'Add your home to search near it.' });
  // "Free" isn't a price a goal can have: what else they would pay is theirs to say, not ours to leave open.
  if (saved?.free && !given.limit_cents) problems.push({ field: 'limit_cents', line: 'This saved search is for free things. Say the most you’d pay, or keep it as an alert.' });
  if (!query && !kind && !category) problems.push({ field: 'query', line: 'Say what you’re looking for.' });
  if (by && by <= local) problems.push({ field: 'by', line: 'That time has passed. Choose a later one.' });
  if (until <= local) problems.push({ field: 'until', line: 'That time has passed. Choose a later one.' });
  else if (by && until > by) problems.push({ field: 'until', line: `You need it by ${words.shortWhen(by, local)}. Stop looking before then.` });
  else if (until > local.plus({ days: 60 })) problems.push({ field: 'until', line: `Choose a day before ${local.plus({ days: 60 }).toFormat('LLL d')}.` });
  let must = [];
  try { must = kind ? facts.cleanMusts(kind, given.must) : []; } catch (err) { if (!(err instanceof DealError)) throw err; problems.push({ field: 'must', line: err.message }); }
  if (!kind && given.must.length) problems.push({ field: 'must', line: 'Say what kind of thing it is first.' });
  const { level, target_cents: target, last_cents: last, same_day_cents: sameDay } = given;
  const limit = given.limit_cents === undefined ? saved?.limit_cents ?? null : given.limit_cents;
  if ((level === 'negotiate' && !negotiation) || (given.handle && !holding)) problems.push({ field: 'level', line: OFF_LINE });
  // "Handle everything" goes on to a page of its own, which needs all three of these: said here, at their fields.
  const handles = Boolean(given.handle && holding);
  if ((level === 'negotiate' || handles) && !target) problems.push({ field: 'target_cents', line: 'Choose a first offer. I start there.' });
  if (handles && !kind) problems.push({ field: 'kind', line: 'Say what kind of thing it is. I only reserve what I can check.' });
  if (handles && !limit) problems.push({ field: 'limit_cents', line: 'Say the most you’d pay. I never go over it.' });
  if (target && limit && target > limit) problems.push({ field: 'target_cents', line: `That’s over your ${words.dollars(limit)} limit.` });
  else if (last && target && last < target) problems.push({ field: 'last_cents', line: 'Your last offer can’t be less than your first offer.' });
  else if (last && !target) problems.push({ field: 'target_cents', line: 'Choose a first offer as well.' });
  else if (limit && (last || target || 0) + (sameDay || 0) > limit) problems.push({ field: sameDay ? 'same_day_cents' : 'last_cents', line: `${sameDay ? 'With the same day that could pass' : 'That’s over'} your ${words.dollars(limit)} limit. Lower one of them.` });
  const terms = {
    role: 'buyer', level, saved_search_id: given.saved_search_id, ...(given.watch_id ? { watch_id: given.watch_id } : {}), query, category, kind, must, condition: given.condition, handoff: given.handoff, by: by ? by.toUTC().toISO() : null, radius_miles: given.radius_miles ?? saved?.radius_miles ?? 10, limit_cents: limit,
    priority: given.priority, ...worthOf(given), until: until.toUTC().toISO(), ask: given.ask ?? level === 'negotiate', target_cents: target, last_cents: last, same_day_cents: sameDay, can_load: given.can_load, per_day: given.per_day, zone,
    // What they let Pantopus remember (services/deals/learn), for this search only as far as it is read here.
    ...(live ? use().way({ kind, handoff: given.handoff }, given, live) : {}),
  };
  // Without its switch there is no trace of the third one, also when an app that was open sends it: the problem at `level` is all.
  return { terms, problems, title: buyerTitle(terms), ends: until, local, levels: levels.list('buyer', { ...terms, handle: handles }, { negotiate: negotiation ? null : OFF_LINE, handle: holding ? null : OFF_LINE,
    also: level === 'negotiate' && target ? `I also negotiate, starting at ${words.dollars(target)}.` : null, then: next }), ...buyerWords(terms, local) };
}

/** It counts for "Best value" alone, and for a delivery only where a pickup would do as well: anywhere else it could change nothing. */
function worthOf({ priority, handoff: way, worth_delivery_cents: delivery, worth_today_cents: today }) {
  const counts = priority === 'best_value';
  return { worth_delivery_cents: counts && way === 'either' ? delivery : null, worth_today_cents: counts ? today : null };
}
const worthText = ({ worth_delivery_cents: delivery, worth_today_cents: today }) => [delivery ? `Delivery, up to ${words.dollars(delivery)} more` : null, today ? `${delivery ? 'today' : 'Today'}, up to ${words.dollars(today)} more` : null].filter(Boolean).join(' · ') || null;

const WAYS = { delivery: 'Delivery', pickup: 'Pickup', either: 'Pickup or delivery' };
function buyerWords(terms, now) {
  const until = words.at(terms.until, terms.zone);
  const by = terms.by && words.at(terms.by, terms.zone);
  const must = terms.must.map((one) => facts.mustText(terms.kind, one));
  const negotiate = terms.level === 'negotiate';
  return {
    summary: [
      // What it understood: a wrong kind would leave the right things out.
      ...(terms.kind ? [{ label: 'Kind', value: KINDS[terms.kind].label }] : []), { label: 'Must have', value: must.length ? words.capital(must.map((text, i) => (i ? words.lower(text) : text)).join(' · ')) : 'Nothing in particular' }, ...(terms.condition ? [{ label: 'Condition', value: `${words.capital(facts.CONDITIONS[terms.condition])} or better` }] : []),
      { label: by ? `${WAYS[terms.handoff]} by` : 'How', value: by ? whenText(by, now) : WAYS[terms.handoff] }, ...(terms.prefer ? [{ label: 'At the same price', value: `${WAYS[terms.prefer]} first` }] : []), { label: 'Search within', value: `${terms.radius_miles} ${words.plural(terms.radius_miles, 'mile')}` },
      { label: 'Max total', value: terms.limit_cents ? words.dollars(terms.limit_cents) : 'None' }, { label: 'Stop looking', value: whenText(until, now) }, { label: 'What matters most', value: PRIORITY_WORDS[terms.priority] }, ...(worthText(terms) ? [{ label: 'Worth to you', value: worthText(terms) }] : []),
      ...(negotiate ? [
        { label: 'First offer', value: terms.target_cents ? words.dollars(terms.target_cents) : 'Not said' }, { label: 'Last offer', value: terms.last_cents ? words.dollars(terms.last_cents) : 'None' },
        ...(terms.same_day_cents ? [{ label: 'More for the same day', value: `up to ${words.dollars(terms.same_day_cents)}` }] : []), { label: 'Loading', value: terms.can_load ? 'I can load it' : 'I need help loading' },
      ] : []),
    ],
    allowed: ['Look for ones that fit, at the full price with delivery', ...(terms.ask ? ['Ask sellers what their listing doesn’t say'] : []), ...(negotiate ? [`Make up to ${terms.per_day} sellers a day an offer for discussion, starting at ${terms.target_cents ? words.dollars(terms.target_cents) : 'your first offer'}${terms.target_cents && terms.same_day_cents ? `, or up to ${words.dollars(terms.target_cents + terms.same_day_cents)} for the same day` : ''}`, 'Answer offers there with one more of your own, a yes or a pass'] : ['Tell you when something fits'])],
    never: ['Buy or pay', ...(negotiate ? ['Share your limit or your address'] : ['Make an offer', ...(terms.ask ? [] : ['Ask a seller anything unless you tap it'])]), 'Go over your total or farther than you said'],
    others_see: negotiate ? `A seller sees each offer I send, marked as from Pantopus for you. Nobody sees your limit, your last offer before it’s made, or what else you look at.${worthText(terms) ? ' What something is worth to you stays with you, and no offer is made from it.' : ''}` : `Nobody sees this search or your limit.${worthText(terms) ? ' What something is worth to you stays with you.' : ''} A seller reads a question, never who asked it.`,
    sentence: negotiate ? 'Pantopus looks for it and negotiates for you, inside your total. You approve before anything is bought.' : 'Pantopus looks for it. You make every offer.',
    ends_line: `I’ll look until ${words.shortWhen(until, now)}.`,
  };
}

// ─── Selling ───────────────────────────────────────────────────────────────

/** The seller's goal for one item. `rate`: their real rate, which turns what they want to be left with into a price. `hidden`: only people it fits can see it. */
function forSeller(listing, given, now, { negotiation = false, automatic = false, rate, live = null, raw = null, hidden = false }) {
  const zone = handoff.zoneOf(listing);
  const local = words.at(now, zone);
  const problems = [];
  const ask = listing.price ? Math.round(Number(listing.price) * 100) : null;
  const { min_net_cents: least, level, target_cents: target, last_cents: last } = given;
  const by = given.by ? words.at(given.by, zone) : null;
  const closest = by || dayAt(local.plus({ days: 14 }), 21);
  const until = given.until ? words.at(given.until, zone) : closest;
  const gross = least ? offers.grossFor(least, rate) : null;
  const sum = (cents) => offers.sumFor(cents, rate);
  const filled = live ? use().loading(listing, raw, given, live) : { loading: given.loading };
  if (listing.status !== 'active') problems.push({ field: null, line: 'This isn’t for sale right now.' });
  if (offers.isFree(listing) || listing.is_wanted || !ask) problems.push({ field: null, line: !hidden ? 'Name a price on the listing first.' : offers.isFree(listing) ? 'This is free, so there are no prices to compare.' : 'Name a price first.' });
  if (by && by <= local) problems.push({ field: 'by', line: 'That time has passed. Choose a later one.' });
  if (until <= local) problems.push({ field: 'until', line: 'That time has passed. Choose a later one.' });
  else if (until > local.plus({ days: 60 })) problems.push({ field: 'until', line: `Choose a day before ${local.plus({ days: 60 }).toFormat('LLL d')}.` });
  if (gross && ask && gross > ask) problems.push({ field: 'min_net_cents', line: `You ask ${words.dollars(ask)}. ${sum(ask).line}. ${offers.leastLine(gross, least)}` });
  if (level === 'negotiate') {
    if (!negotiation) problems.push({ field: 'level', line: OFF_LINE });
    if (!target) problems.push({ field: 'target_cents', line: 'Choose a first offer. I start there.' });
  }
  if (target && ask && target > ask) problems.push({ field: 'target_cents', line: `That’s more than the ${words.dollars(ask)} you ask.` });
  else if (last && target && last > target) problems.push({ field: 'last_cents', line: 'Your last offer can’t be more than your first.' });
  else if (last && !target) problems.push({ field: 'target_cents', line: 'Choose a first offer as well.' });
  else if (gross && (last || target) && (last || target) < gross) problems.push({ field: last ? 'last_cents' : 'target_cents', line: offers.leastLine(gross, least) });
  // "Handle everything" without a price it may accept from: that is never guessed.
  if (given.handle && !given.auto) problems.push({ field: 'auto', line: gross ? `Say from which price I may accept. ${offers.leastLine(gross, least)}` : 'Say from which price I may accept.' });
  if (given.auto) {
    if (!automatic) problems.push({ field: 'auto', line: OFF_LINE });
    if (gross && given.auto.from_cents < gross) problems.push({ field: 'auto', line: offers.leastLine(gross, least) });
    else if (ask && given.auto.from_cents > ask) problems.push({ field: 'auto', line: `That’s more than the ${words.dollars(ask)} you ask.` });
    // A yes to an hour nobody named could be for any day.
    if (!listing.handoff) problems.push({ field: 'auto', line: 'Say on the listing when it can be picked up or delivered first.' });
  }
  const terms = {
    role: 'seller', ...(hidden ? { private_id: listing.id } : { listing_id: listing.id }), level, ask_cents: ask, min_net_cents: least, by: by ? by.toUTC().toISO() : null, loading: filled.loading ?? listing.handoff?.loading ?? null, strategy: given.strategy, until: until.toUTC().toISO(), zone, target_cents: target, last_cents: last, auto: given.auto,
    // What it was reviewed for: a negotiation about something else needs a new look.
    ...(level === 'negotiate' || given.auto ? { item_key: itemKey(listing) } : {}),
    ...(live ? { learned: filled.learned } : {}),
  };
  return { terms, problems, title: listing.title, ends: until, local, levels: levels.list('seller', { ...terms, handle: given.handle }, { negotiate: negotiation ? null : OFF_LINE, handle: automatic ? null : OFF_LINE, also: terms.auto && level === 'negotiate' && target ? `I also negotiate, starting at ${words.dollars(target)}.` : null,
    // A private match has no discussions and no yes by itself: there is nothing to choose, and nothing gray (17-founder-review.md, 2.5).
    without: hidden ? ['negotiate', 'handle'] : [] }), automatic: { title: 'Automatically accept one offer', line: 'One that is good enough, once. The buyer still pays.', offered: automatic, why: automatic ? null : hidden ? BY_HAND : OFF_LINE }, strategies: Object.entries(STRATEGY).map(([id, one]) => ({ id, ...one })), gross_cents: gross,
    // Under each amount what it leaves them, by their real fee. No app works one out (offers.sumFor).
    sums: { ask: sum(ask), target: sum(target), last: sum(last), from: sum(given.auto?.from_cents), least: gross ? { amount_cents: gross, line: offers.leastLine(gross, least) } : null },
    ...sellerWords(listing, terms, local, { gross, sum, handle: Boolean(given.handle) }) };
}
const BY_HAND = 'You answer the offers on a private match yourself.';
/** What a seller read the item as when they let Pantopus negotiate. */
const itemKey = (listing) => `${listing.facts_version ?? 1}`;
const LOADING = { buyer: 'Buyer handles it', seller: 'You help' };
/** `sum`: what an amount leaves them (offers.sumFor), where their fee is known. `note` stands under the value. */
function sellerWords(listing, terms, now, { gross = null, sum = null, handle = false } = {}) {
  const under = (cents) => { const line = sum?.(cents)?.line; return line ? { note: line } : {}; };
  const until = words.at(terms.until, terms.zone);
  const by = terms.by && words.at(terms.by, terms.zone);
  const negotiate = terms.level === 'negotiate';
  const yes = terms.auto && `one offer of ${words.dollars(terms.auto.from_cents)} or more${by ? `, collected by ${offers.dayIn(by, now)}` : ''}${terms.loading === 'buyer' ? ', loaded by the buyer' : ''}`;
  return {
    summary: [
      { label: 'Who can see it', value: 'private_id' in terms ? 'Private match' : 'Public listing' }, { label: 'Asking price', value: terms.ask_cents ? words.dollars(terms.ask_cents) : 'Not said', ...under(terms.ask_cents) },
      { label: 'Minimum after fees', value: terms.min_net_cents ? words.dollars(terms.min_net_cents) : 'None' }, ...(gross ? [{ label: 'That means', value: `${words.dollars(gross)} or more, paid by card` }] : []),
      { label: 'Collect by', value: by ? whenText(by, now) : 'No day' }, ...(terms.loading ? [{ label: 'Loading', value: LOADING[terms.loading] }] : []), { label: 'What matters most', value: STRATEGY[terms.strategy].title },
      ...(negotiate ? [{ label: 'First offer', value: terms.target_cents ? words.dollars(terms.target_cents) : 'Not said', ...under(terms.target_cents) }, { label: 'Last offer', value: terms.last_cents ? words.dollars(terms.last_cents) : 'None', ...under(terms.last_cents) }] : []),
      ...(yes ? [{ label: 'Automatically accept one offer', value: `${words.dollars(terms.auto.from_cents)} or more`, ...under(terms.auto.from_cents) }] : []),
    ],
    allowed: ['Compare offers and say which I’d accept', ...(yes ? [`Accept ${yes}. Once, and everyone else is told`, 'After my yes it’s kept for that buyer for up to a week, or until a day after the agreed time, also if they haven’t paid'] : []), 'Answer questions from what you confirmed', ...(negotiate ? [`Make each buyer up to two offers for discussion, starting at ${terms.target_cents ? words.dollars(terms.target_cents) : 'what you’d come down to'}`, 'Settle terms inside your minimum with one of them. That sells nothing: you accept the offer'] : [])],
    // "Handle everything" before a price was named: nothing can be allowed yet, and the sheet says what is missing.
    never: [yes ? 'Accept anything else, or take a payment' : handle ? 'Accept anything before you say from which price' : 'Accept an offer', 'Share your minimum, your address or another buyer’s offer', 'Write anything but these offers and answers'],
    others_see: negotiate ? 'Buyers see each offer I send, marked as from Pantopus for you. Nobody sees your minimum, your day or other offers.' : 'Nobody sees your minimum, your day or other offers.',
    sentence: `${negotiate ? 'Pantopus compares offers and negotiates for you, above your minimum.' : 'Pantopus compares the offers on this item for you.'} ${yes ? `It may accept ${yes}, once.` : 'You accept.'}`,
    ends_line: `Ends ${words.shortWhen(until, now)}.`,
  };
}

/**
 * A listing as the form has it, before it is posted: enough to say what an instruction would mean, never stored. Its place only picks the clock.
 */
function draftListing(user, { title, category = null, price = null, kind = null, handoff: way = null, location = null }) {
  const row = { id: null, user_id: user.id, title: title || 'Your item', category, price, is_free: false, is_wanted: false, status: 'active', latitude: location?.latitude, longitude: location?.longitude, facts_version: 1, item_facts: kind ? { kind, facts: {} } : null };
  return { ...row, handoff: way ? handoff.clean(way, { listing: row, zone: null }) : null };
}

/** The listing a seller's goal is about, only for its owner. */
async function listingFor(userId, listingId) {
  const listing = await require('./listing').read(listingId);
  if (listing.user_id !== userId) throw new DealError(404, 'LISTING_NOT_FOUND', 'Listing not found');
  return listing;
}

/** The same for something only people it fits can see, up already or still on the form (private/goal.js). Offers there are answered by hand. */
async function forPrivate(user, subject, given, now) {
  if (!(await privateOn(user))) throw OFF.private();
  const row = subject.type === 'private' ? await require('./private/goal').ownThing(user.id, subject.id) : null;
  if (subject.type === 'private' && !row) throw new DealError(404, 'ITEM_NOT_FOUND', 'This isn’t here any more.');
  const listing = row ? require('./private/goal').asSold(row) : draftListing(user, subject);
  return { ...forSeller(listing, { ...given, loading: null, auto: null }, now, { rate: await stripeService.itemRate(user.id), hidden: true }), ...(row ? { listing } : {}) };
}

/** Whether this buyer can let Pantopus hold their card, as the sheet offers it: not for a search that a repeating one started. */
async function holdingFor(user, row) {
  if (row?.config.repeat_id || !(await autoHoldOn(user))) return { holding: false };
  return { holding: true, next: await agreedNext(row) || HOLD_NEXT };
}
/** What follows "Handle everything" when one is agreed on already: no card is asked for another one, and a change ends what they allowed (spend/permission.js). `next` as in levels.js, or null. */
async function agreedNext(row) {
  if (!row) return null;
  const find = require('./find');
  const [open, hidden] = await Promise.all([find.offersOf(row, row.config), privately().mineOf(row)]);
  const mine = open.find((offer) => find.AGREED.includes(offer.status));
  const theirs = hidden.find((offer) => find.AGREED.includes(offer.status));
  if (!mine && !theirs) return null;
  const title = clip(mine ? mine.listing.title : theirs.item.scope_packet.item_specs.title, 60);
  const waits = mine?.status === 'accepted' && !(await require('../../marketplace/listingOfferService').checkoutPayments(mine)).some((one) => !['canceled', 'failed'].includes(one.payment_status));
  return { ...HOLD_NEXT, line: waits ? `“${title}” stays reserved for you, and I don’t hold your card for it by myself any more: reserve it yourself, or release it.` : `You agreed on “${title}” already, and it stays as it is. I don’t hold your card for another one.` };
}

/** What instructions.js asks of either: the terms read again for the person, with every default filled in. */
async function understood(user, { role, subject, given, raw = null }, now, { negotiation, live = null, row = null }) {
  if (role === 'seller' && (subject?.type === 'private' || subject?.audience === 'private')) return forPrivate(user, subject, given, now);
  if (role === 'seller') {
    if (subject?.type === 'listing_draft') return forSeller(draftListing(user, subject), given, now, { negotiation, rate: await stripeService.itemRate(user.id), automatic: await require('./auto').autoOn(user), live, raw });
    const [listing, rate] = await Promise.all([listingFor(user.id, subject?.id), stripeService.itemRate(user.id)]);
    return { ...forSeller(listing, given, now, { negotiation, rate, automatic: await require('./auto').autoOn(user), live, raw }), listing };
  }
  // While the switch is off the heads-up is only kept with the goal, not looked at.
  const linking = Boolean(given.watch_id) && await privateOn(user);
  const [home, saved, linked] = await Promise.all([places.homeOf(user.id), given.saved_search_id ? fromSavedSearch(user.id, given.saved_search_id) : null, linking ? watches().termsOf(user.id, given.watch_id) : null]);
  // Taken off Saved since: a goal that says by itself what it looks for goes on without it.
  if (given.saved_search_id && !saved) {
    if (!given.query && !given.kind && !given.category) throw new DealError(404, 'SEARCH_NOT_FOUND', 'This saved search isn’t here any more.');
    given = { ...given, saved_search_id: null };
  }
  if (linking && !linked) {
    if (!saved && !given.query && !given.kind && !given.category) throw new DealError(404, 'WATCH_NOT_FOUND', 'This heads-up isn’t here any more.');
    given = { ...given, watch_id: null };
  }
  // Saved around another place: a goal looks around the home, so that alert goes on by itself.
  if (saved?.point && home && places.milesBetween(home, saved.point) > saved.radius_miles) given = { ...given, saved_search_id: null };
  const read = forBuyer(home, given, now, { negotiation, saved: saved || linked, live, ...await holdingFor(user, row) });
  const line = await privately().lineOf(user, home?.id || null, read.terms.radius_miles);
  return { ...read, home, private: { line, linked_line: linked ? `Your quiet heads-up for “${linked.query}” doesn’t repeat what I tell you, and ends when you’ve found one.` : null } };
}

const searchKey = (one) => JSON.stringify([one.kind, one.category, (one.query || '').toLowerCase()]);
/** Two goals for the same thing would buy it twice. */
const sameGoal = (a, b) => searchKey(a) === searchKey(b);

module.exports = { buyerSchema, sellerSchema, STRATEGY, understood, forBuyer, forSeller, buyerWords, sellerWords, buyerTitle, kindText, sameGoal, itemKey, listingFor, whenText, DAY_MS };
