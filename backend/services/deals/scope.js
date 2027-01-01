'use strict';

/**
 * What a job must include and what a bid says about it (docs/product/deal-agent/02-pilot-contract.md, sections 3 and 4). The rows come
 * only from the category's list (config/gigRequirements.js). An answer that was never given is "unsure", never a yes, and
 * a helper's note can't change that.
 */

const { MAX_REQUIREMENTS, requirementsFor, extrasFor } = require('../../config/gigRequirements');
const { canonicalGigCategory } = require('../magicTaskService');
const gigPriceRules = require('../gigPriceRules');
const { DealError } = require('./switches');

const ANSWERS = ['included', 'excluded', 'unsure'];
const listFor = (category) => requirementsFor(canonicalGigCategory(category) || category);
const bad = (code, message) => new DealError(400, code, message);

/** What an answer to this task is called: on a set price people say yes or offer, and never bid (docs/product/gigs-set-prices). */
const offerWord = (gig) => (gigPriceRules.priceStyle(gig) === 'set_price' ? 'offer' : 'bid');

// "No stairs", "no need to haul them away", "you don't need to …", and "haul-away isn't needed".
const NOT_BEFORE = /(?:\bno|\bwithout|\bno need (?:to|for)|(?:n[’']t|\bnot) (?:need|have)(?: (?:you|anyone|them))? to)(?: (?:the|any|you to|clean|carry))*\s+$/i;
const NOT_AFTER = /^[\w-]*(?: [\w’'-]+){0,3} (?:(?:is|are) not|isn[’']t|aren[’']t|not) (?:needed|necessary|required)\b/i;
/** Whether a task's words ask for this. Something to bring is asked for also by who hasn't got it: "I don't have a rake". */
function names({ kind, says }, text) {
  if (!says || kind === 'supply') return Boolean(says?.test(text));
  return [...text.matchAll(new RegExp(says.source, 'gi'))].some((found) => !NOT_BEFORE.test(text.slice(0, found.index)) && !NOT_AFTER.test(text.slice(found.index + found[0].length)));
}

/** Words that name this only to say that it isn't wanted. */
const declines = (item, text) => Boolean(item.says?.test(text)) && !names(item, text);
/**
 * GET /api/gigs/requirements: the category's rows, those the task's words name already picked. `remembered`: rows this person let Pantopus tick for
 * them (services/deals/learn), Map(key → preference) or null; what the words say comes first.
 */
function catalogue(category, text = '', remembered = null) {
  const name = canonicalGigCategory(category) || category;
  const words = String(text || '').slice(0, 5000);
  let picked = 0;
  return {
    category: name,
    max: MAX_REQUIREMENTS,
    items: requirementsFor(name).map((item) => {
      const named = Boolean(words) && names(item, words);
      return [item, named, !named && remembered?.has(item.key) && !declines(item, words)];
    }).map(([{ key, kind, label, short, core, noun, owner }, named, kept]) => ({
      key, kind, label, short, core: Boolean(core), noun, excluded_line: `The poster sees “No ${bare(noun)}”.`, poster_label: owner || null, picked: (named || Boolean(kept)) && ++picked <= MAX_REQUIREMENTS,
      ...(remembered ? { from_memory: kept ? { memory_id: remembered.get(key).memory_id, line: 'Ticked from what you let me remember.', link: `pantopus://settings/memory/${remembered.get(key).memory_id}` } : null } : {}),
    })),
    extras: extrasFor(name),
  };
}

/** The requirements to store: checked against the category's own list. `undefined` stays undefined (an app without the list). */
function cleanRequirements(list, category) {
  if (list === undefined) return undefined;
  if (list === null) return null;
  const known = new Map(listFor(category).map((item) => [item.key, item]));
  const seen = new Set();
  const out = (Array.isArray(list) ? list : []).map((item) => {
    const row = known.get(item?.key);
    if (!row || seen.has(row.key)) throw bad('REQUIREMENT_UNKNOWN', "One of the things this job includes isn't on the list for this kind of job.");
    if (item.by === 'poster' && row.kind !== 'supply') throw bad('REQUIREMENT_UNKNOWN', 'Only something to bring can be yours.');
    seen.add(row.key);
    return { key: row.key, by: item.by === 'poster' ? 'poster' : 'helper' };
  });
  if (out.length > MAX_REQUIREMENTS) throw bad('REQUIREMENT_LIMIT', `Choose up to ${MAX_REQUIREMENTS}.`);
  return out;
}

/** After a change of category: only what the new one also has. */
const keptFor = (requirements, category) => {
  const known = new Set(listFor(category).map((item) => item.key));
  return (requirements || []).filter((item) => known.has(item.key));
};

/** A task's rows as everyone reads them, or undefined for a task from before the list. */
function requirementRows(gig) {
  if (!Array.isArray(gig?.requirements)) return undefined;
  const known = new Map(listFor(gig.category).map((item) => [item.key, item]));
  return gig.requirements.filter((item) => known.has(item.key)).map((item) => {
    const row = known.get(item.key);
    return { key: row.key, by: item.by, kind: row.kind, label: item.by === 'poster' ? `The poster has: ${row.short.toLowerCase()}` : row.label };
  });
}

/** What the helper is asked for: the full rows of the list, without what the poster has. */
function asked(gig) {
  const known = new Map(listFor(gig.category).map((item) => [item.key, item]));
  return (Array.isArray(gig.requirements) ? gig.requirements : []).filter((item) => item.by !== 'poster' && known.has(item.key)).map((item) => known.get(item.key));
}

/** Without the job itself ("bagging" for a leaf cleanup), when something else is there to say. */
const notable = (items) => (items.some((item) => !item.core) ? items.filter((item) => !item.core) : items);
/** Without what follows from something else that is left out: no haul-away is no disposal either. */
const withoutImplied = (items) => items.filter((item) => !item.with || !items.some((one) => one.key === item.with));

/** After "No": "No kitchen", "No warranty". */
const bare = (noun) => noun.replace(/^(?:the|an?|all the|their) /, '');
const MANY = /(?:[^s]s|files)$/;
const ONE = /^(?:clearing|moving|carrying|asking|tidying)\b/;
/** "haul-away is", "the bathrooms are", "haul-away and disposal are". */
const isAre = (items) => (items.length > 1 || (MANY.test(items[0]?.noun || '') && !ONE.test(items[0].noun)) ? 'are' : 'is');

/** The answers and extras to store with a bid: { scope, scope_version }. Throws what the apps show. */
function cleanAnswers(gig, scope, totalCents) {
  if (scope === undefined || scope === null) return { scope: null, scope_version: gig.scope_version ?? 1 };
  if (Array.isArray(gig.requirements) && scope.version !== gig.scope_version) {
    throw new DealError(409, 'SCOPE_CHANGED', 'The task changed. Check what it includes now.', { scope_version: gig.scope_version });
  }
  const keys = new Set(asked(gig).map((item) => item.key));
  const answers = new Map();
  // `by` comes only from terms both settled (services/deals/talk): the routes' own schema doesn't take it.
  const theirs = new Set((scope.answers || []).filter((item) => item.by === 'poster').map((item) => item.key));
  for (const { key, answer } of scope.answers || []) {
    if (!keys.has(key) || answers.has(key) || !ANSWERS.includes(answer)) throw bad('REQUIREMENT_UNKNOWN', "The task doesn't ask for that. Open it again.");
    answers.set(key, answer);
  }
  const offered = new Map(extrasFor(canonicalGigCategory(gig.category) || gig.category).map((item) => [item.key, item]));
  const extras = [];
  for (const { key, quantity = 1, amount_cents: cents } of scope.extras || []) {
    const row = offered.get(key);
    if (!row || extras.some((item) => item.key === key)) throw bad('EXTRA_UNKNOWN', "That extra isn't on the list for this kind of job.");
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > row.max_quantity || !Number.isInteger(cents) || cents < 1) throw bad('EXTRA_INVALID', `Check the number and the price for ${row.label.toLowerCase()}.`);
    extras.push({ key, quantity, amount_cents: cents });
  }
  assertExtrasFit({ extras }, totalCents);
  return {
    scope: { answers: [...keys].map((key) => ({ key, answer: answers.get(key) || 'unsure', ...(theirs.has(key) ? { by: 'poster' } : {}) })), extras },
    scope_version: gig.scope_version ?? 1,
  };
}

/** The extras of a bid whose total was lowered: still less than it, or what the helper is told. */
function assertExtrasFit(scope, totalCents) {
  const extras = scope?.extras || [];
  if (extras.length && extras.reduce((sum, item) => sum + item.amount_cents, 0) >= totalCents) {
    throw bad('EXTRAS_ABOVE_TOTAL', 'The extras are part of your total, so they have to be less than it.');
  }
}

/** What a bid says of this: included, excluded, unsure, or poster: they settled that the poster has it (services/deals/talk). */
function answerOf(bid, key) {
  const said = (bid.scope?.answers || []).find((item) => item.key === key);
  return said?.by === 'poster' ? 'poster' : said?.answer || 'unsure';
}

/** none (nothing is asked), complete, partial (something is left out) or unknown (something isn't said). */
function scopeState(gig, bid, only = null) {
  const wanted = asked(gig).filter((item) => !only || only.includes(item.key));
  if (!wanted.length) return 'none';
  const said = wanted.map((item) => answerOf(bid, item.key));
  if (said.includes('excluded')) return 'partial';
  return said.every((answer) => ['included', 'poster'].includes(answer)) ? 'complete' : 'unknown';
}

/** The task's list changed after this bid was sent or confirmed. */
const isOutdated = (gig, bid) => Array.isArray(gig.requirements) && ['pending', 'countered'].includes(bid.status)
  && Number(bid.scope_version || 1) < Number(gig.scope_version || 1);

/** What every answer about a bid says of its scope. */
function bidScope(gig, bid) {
  const time = bid.starts_at ? { starts_at: bid.starts_at, ends_at: bid.ends_at } : {};
  if (!Array.isArray(gig?.requirements)) return time;
  return {
    starts_at: bid.starts_at ?? null,
    ends_at: bid.ends_at ?? null,
    scope: bid.scope ? { version: bid.scope_version, answers: bid.scope.answers || [], extras: bid.scope.extras || [] } : null,
    scope_state: scopeState(gig, bid),
    scope_outdated: isOutdated(gig, bid),
    counter_include: counterRows(gig, bid),
  };
}

/** The rows a counter-offer asks for: [{ key, label }]. */
function counterRows(gig, bid) {
  const rows = new Map(asked(gig).map((item) => [item.key, item]));
  return (bid.counter_include || []).filter((key) => rows.has(key)).map((key) => ({ key, label: rows.get(key).label }));
}

/** After a yes to a counter that asked for these too: the answers, against the task as it is now. */
function withIncluded(gig, bid, keys) {
  const answers = asked(gig).map((item) => {
    const said = keys.includes(item.key) ? 'included' : answerOf(bid, item.key);
    return said === 'poster' ? { key: item.key, answer: 'excluded', by: 'poster' } : { key: item.key, answer: said };
  });
  const extras = bid.scope?.extras || [];
  const fits = extras.reduce((sum, item) => sum + item.amount_cents, 0) < Math.round(Number(bid.counter_amount ?? bid.bid_amount) * 100);
  return { scope: { answers, extras: fits ? extras : [] }, counter_include: null };
}

/** The bid's time in words, for apps that only know the note: "Sat, Jan 9 · 10–11 AM". */
function timeText(gig, { starts_at: from, ends_at: to }) {
  const words = require('./words');
  const zone = require('./places').gigZone(gig);
  return `${words.at(from, zone).toFormat('ccc, LLL d')} · ${words.range(words.at(from, zone), words.at(to, zone))}`;
}

/** Whether a start lies on the task's own day, where the task says when it begins and not until when. */
function onItsDay(gig, start) {
  if (!Number.isFinite(start)) return true;
  const words = require('./words');
  const zone = require('./places').gigZone(gig);
  const { from, to } = words.taskTimes(gig, zone);
  return !from || Boolean(to) || words.at(start, zone).hasSame(from, 'day');
}

/** A bid's own time, checked against the task: { starts_at, ends_at }. Both or neither. */
function cleanTime(gig, startsAt, endsAt) {
  if (startsAt == null && endsAt == null) return { starts_at: null, ends_at: null };
  const [from, to] = [Date.parse(startsAt), Date.parse(endsAt)];
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to - from > 24 * 60 * 60 * 1000) throw bad('TIME_INVALID', 'Choose when you start and when you finish.');
  if (from <= Date.now()) throw bad('TIME_INVALID', 'That time has passed. Choose another one.');
  const opens = Date.parse(gig.time_window_start || '');
  const closes = Date.parse(gig.time_window_end || '');
  if ((Number.isFinite(opens) && from < opens) || (Number.isFinite(closes) && to > closes)) {
    throw bad('TIME_OUTSIDE_TASK', "That's outside the time the poster chose.");
  }
  if (!onItsDay(gig, from)) throw bad('TIME_OUTSIDE_TASK', 'That’s another day than the poster chose.');
  return { starts_at: new Date(from).toISOString(), ends_at: new Date(to).toISOString() };
}

module.exports = {
  ANSWERS, offerWord, catalogue, cleanRequirements, keptFor, requirementRows, asked, notable, withoutImplied, bare, isAre, cleanAnswers, assertExtrasFit, answerOf, scopeState, isOutdated, bidScope, counterRows, withIncluded, timeText, onItsDay, cleanTime, extrasFor: (category) => extrasFor(canonicalGigCategory(category) || category),
};
