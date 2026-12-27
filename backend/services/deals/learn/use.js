'use strict';

/**
 * Where a remembered preference counts (docs/product/deal-agent/10-learning-contract.md, section 6): it stands in a form its owner reads before
 * anything starts, or decides between two that are otherwise equal. What the person says now always wins, and a preference never adds a
 * way, a price, a distance or a permission they didn't give. Negotiating never reads one: an offer says only what its owner allowed. A field that
 * one had filled in and its owner confirmed is their own word from then on.
 *
 * `live` is what may be used right now (prefs.js), or null while the switch is off: then nothing here changes anything.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const { PREFERENCES, DAYPARTS, sizeOf, idOf } = require('../../../config/dealLearning');
const { learningOn } = require('../switches');
const words = require('../words');
const prefs = require('./prefs');

const liveFor = async (user) => (await learningOn(user) ? prefs.live(user.id) : null);
const entry = (one, field) => ({ id: one.id, memory_id: one.memory_id, field });
/** The one of these that is remembered, for a question with one answer. */
const oneOf = (live, key, scope) => PREFERENCES[key].values(scope).map((value) => live.get(idOf({ key, scope, value }))).find(Boolean) || null;
/** Whether the terms a person sent back still have this from the preference, not from their own hand. */
const stillFrom = (given, one) => (given.learned || []).some((item) => item.id === one.id);

/**
 * A value a preference may stand in for: { value, learned }. Not said: the preference. Said: theirs, also when it is "none". One that came from a
 * preference which was forgotten or changed since, sent back by an open sheet or an old search, was never said by them.
 */
function tie(given, field, one, live) {
  const from = (given.learned || []).find((item) => item.field === field);
  const lost = Boolean(from) && live.get(from.id)?.value !== given[field];
  if (given[field] === undefined || lost) return { [field]: one?.value || null, learned: one ? [entry(one, field)] : [] };
  return { [field]: given[field], learned: one && one.value === given[field] && stillFrom(given, one) ? [entry(one, field)] : [] };
}
/** A buyer's way: only while they would take either. "Pickup only" is pickup only. */
function way({ kind, handoff }, given, live) {
  const size = sizeOf(kind);
  if (handoff !== 'either') return { prefer: null, learned: [] };
  return tie(given, 'prefer', size ? oneOf(live, 'item_way', size) : null, live);
}
/** A poster's time of day: only while the task's own hours leave a choice. */
function time({ from, to }, given, live) {
  const open = Object.values(DAYPARTS).filter((part) => !from || (from.startOf('day').set({ hour: part.from }) < (to || from.plus({ minutes: 1 })) && from.startOf('day').set({ hour: part.to }) > from));
  return open.length > 1 ? tie(given, 'prefer_time', oneOf(live, 'task_time', 'any'), live) : { prefer_time: null, learned: [] };
}
/** A helper's kinds of work: those they look for, until they name their own. */
function kinds(raw, given, live) {
  const mine = [...live.values()].filter((one) => one.key === 'job_kind').slice(0, 8);
  if (raw?.categories === undefined) return { categories: mine.map((one) => one.value), learned: mine.map((one) => entry(one, 'categories')) };
  return { categories: given.categories, learned: mine.filter((one) => given.categories.includes(one.value) && stillFrom(given, one)).map((one) => entry(one, 'categories')) };
}
/** Who loads a large item, where neither the seller nor the listing says. */
function loading(listing, raw, given, live) {
  const one = sizeOf(listing.item_facts?.kind) === 'large' ? oneOf(live, 'sale_loading', 'large') : null;
  if (raw?.loading === undefined && !listing.handoff?.loading) return { loading: one?.value || null, learned: one ? [entry(one, 'loading')] : [] };
  return { loading: given.loading, learned: one && one.value === given.loading && stillFrom(given, one) ? [entry(one, 'loading')] : [] };
}
/** The rows to tick for a kind of work: Map(requirement key → preference). */
const includes = (category, live) => new Map([...live.values()].filter((one) => one.key === 'task_includes' && one.scope === category).map((one) => [one.value, one]));

const LINE = {
  prefer: (one) => PREFERENCES[one.key].does(one.scope, one.value), prefer_time: (one) => PREFERENCES[one.key].does(one.scope, one.value),
  categories: () => 'Filled in from what you let me remember. Take it out if this search is for something else.', loading: () => 'Filled in from what you let me remember. Change it if this one is different.',
};
/** What the sheet says beside a field that came from a preference: [{ memory_id, field, title, line, link }]. */
const said = (terms, live) => (terms.learned || []).map((item) => [item, live.get(item.id)]).filter(([, one]) => one)
  .map(([item, one]) => ({ memory_id: item.memory_id, field: item.field, title: PREFERENCES[one.key].title(one.scope, one.value), line: LINE[item.field](one), link: `pantopus://settings/memory/${item.memory_id}` }));

/**
 * What an instruction breaks ties by at this moment: its owner's own word for this search, or a preference that is still remembered and still says
 * the same. Null while the switch is off, and for anything that was forgotten or put aside since.
 */
async function tieOf(row, key) {
  const field = prefs.FIELD[key];
  const value = row.config[field];
  if (!value) return null;
  const { data: person, error } = await supabaseAdmin.from('User').select('id, role').eq('id', row.user_id).maybeSingle();
  if (error || !person) return null;
  const live = await liveFor(person);
  if (!live) return null;
  const from = (row.config.learned || []).find((item) => item.field === field);
  return !from || live.get(from.id)?.value === value ? value : null;
}
const daypartAt = (time_) => Object.keys(DAYPARTS).find((id) => time_.hour >= DAYPARTS[id].from && time_.hour < DAYPARTS[id].to) || null;
const partOf = (value, zone) => (value ? daypartAt(words.at(value, zone)) : null);

module.exports = { liveFor, way, time, kinds, loading, includes, said, tieOf, partOf };
