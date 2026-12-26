'use strict';

/**
 * Learning without more authority (docs/product/deal-agent/10-learning-contract.md): the pages and answers around preferences, for people with the
 * switch `deal_learning` beside `deal_agent`. Without it nothing here is read, written or shown, but forgetting always works.
 */

const { SOURCES, PREFERENCES, parse } = require('../../../config/dealLearning');
const { DealError, learningOn } = require('../switches');
const words = require('../words');
const store = require('./store');
const prefs = require('./prefs');
const suggest = require('./suggest');
const again = require('./again');

const PROMISE = 'Choose what I can use for this search. I’ll show you any preference before I save it.';
const NEVER = 'For this I never read your chats, your mail or your calendar, nor what you have, earn or pay.';

async function suggestions(userId, { now, zone, only = null }) {
  const [kept, chosen] = await Promise.all([prefs.mine(userId), store.settings(userId)]);
  const found = await suggest.standing(userId, { kept, chosen, now: now.toMillis() });
  return found.filter((one) => !only || only(one.wanted)).map((one) => suggest.view(one.wanted, one, now.toMillis(), zone));
}

/** GET /api/ai/learning: what may be read, what is suggested now (one at a time), what is remembered and what was declined. */
async function page(userId, now, zone) {
  const [chosen, kept, [suggestion = null]] = await Promise.all([store.settings(userId), prefs.mine(userId), suggestions(userId, { now, zone })]);
  const day = (value) => { const at = words.at(value, zone); return at.toFormat(at.year === now.year ? 'LLLL d' : 'LLLL d, yyyy'); };
  return {
    title: 'What I can learn from', promise: PROMISE, never: NEVER,
    sources: Object.entries(SOURCES).map(([id, one]) => ({ id, title: one.title, line: one.line, range: one.range, on: Boolean(chosen.sources[id]), since_line: chosen.sources[id] ? `On since ${day(chosen.sources[id])}` : null })),
    suggestion, preferences: kept.map((one) => ({ memory_id: one.memory_id, link: `pantopus://settings/memory/${one.memory_id}`, ...prefs.listView(one.row) })),
    declined: Object.entries(chosen.answers).filter(([id, said]) => said.answer === 'no' && parse(id)).map(([id]) => { const { key, scope, value } = parse(id); return { id, title: PREFERENCES[key].title(scope, value), label: 'Ask me again' }; }),
  };
}

/** Turns one source on or off. Off: what came from it isn't used any more, and what that touched is said. */
async function setSource(userId, id, on, now) {
  if (!Object.hasOwn(SOURCES, id)) throw new DealError(404, 'SOURCE_UNKNOWN', 'There is no such source.');
  await store.change(userId, (next) => { next.sources[id] = on ? next.sources[id] || now.toUTC().toISO() : null; });
  if (on) { await prefs.release(userId, id); return { touched: [], held: [] }; }
  return prefs.hold(userId, id);
}

/** For a sheet: the suggestion about what it asks for, or null. A failure only leaves it out. */
async function suggestionFor(user, only, now, zone) {
  return (await suggestions(user.id, { now, zone, only }))[0] || null;
}

/** On Taken care of, for people with the switch: one question and one suggestion at most, and the week behind of what repeats; or null. */
async function forTakenCareOf(user, now) {
  if (!(await learningOn(user))) return null;
  const zone = now.zoneName;
  const [question, [suggestion = null], week] = await Promise.all([again.newest(user.id, now, zone), suggestions(user.id, { now, zone }), require('./repeatRows').week(user, now)]);
  return { again: question, suggestion, week };
}

module.exports = { page, setSource, suggestionFor, forTakenCareOf };
