'use strict';

/**
 * What Pantopus may suggest remembering (docs/product/deal-agent/10-learning-contract.md, section 4): a preference two or more of the person's own
 * choices agree on, read only from the sources they turned on, by counting alone. It is worked out when somebody looks and kept
 * nowhere: only their tap on Remember makes it a preference (prefs.js). A "No thanks" is final for that one, "Just this time" and
 * forgetting wait for two newer choices, and nothing learned is ever counted as a new choice.
 */

const { createHash } = require('node:crypto');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const { canonicalGigCategory } = require('../../magicTaskService');
const { PREFERENCES, SOURCES, sizeOf, idOf, parse } = require('../../../config/dealLearning');
const words = require('../words');
const store = require('./store');
const { finishedBy, DAY_MS } = require('./finished');

const LEAST = 2;
const daysOf = (source) => SOURCES[source].months * 30.5;
const sinceOf = (source, now) => new Date(now - daysOf(source) * DAY_MS).toISOString();
const choice = (source, item, key, scope, value, extra = {}) => ({ source, type: item.type, id: item.id, at: item.at, key, scope, value, ...extra });

/** Finished things as choices. One they wouldn't choose again isn't one; silence says nothing either way, so it stays the choice it was. */
async function fromDeals(userId, now) {
  const [done, answers] = await Promise.all([finishedBy(userId, { days: daysOf('past_deals'), now }), store.answersOf(userId)]);
  return done.filter((item) => answers.get(store.subjectKey(item))?.answer !== 'no').flatMap((item) => {
    const one = (key, scope, value, extra) => choice('past_deals', item, key, scope, value, extra);
    if (item.role === 'buyer') return item.way && item.size ? [one('item_way', item.size, item.way, { group: item.category })] : [];
    if (item.role === 'seller') return item.size === 'large' && item.way === 'pickup' && item.loading ? [one('sale_loading', 'large', item.loading)] : [];
    if (item.role === 'helper') return [one('job_kind', 'any', item.category)];
    // Every row the kind of work has, asked for or not: what was left out counts against ticking it.
    const asked = item.includes ? PREFERENCES.task_includes.values(item.category).map((key) => one('task_includes', item.category, item.includes.includes(key) ? key : null, { row: key })) : [];
    return [...(item.daypart ? [one('task_time', 'any', item.daypart)] : []), ...asked];
  });
}

/** Searches they turned on, as they read them. What a preference had filled in is no choice of its own. */
async function fromSearches(userId, now) {
  const { data, error } = await supabaseAdmin.from('AgentRule').select('id, config, created_at').eq('user_id', userId).eq('kind', 'deal').in('config->>role', ['buyer', 'helper']).gte('created_at', sinceOf('searches', now)).order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(`Searches read failed: ${error.message}`);
  return (data || []).filter((row) => !row.config.repeat_id).flatMap((row) => {
    const item = { type: 'deal', id: row.id, at: row.created_at };
    const learned = new Set((row.config.learned || []).map((one) => one.id));
    const own = (key, scope, value) => (learned.has(idOf({ key, scope, value })) ? [] : [choice('searches', item, key, scope, value)]);
    if (row.config.role === 'helper') return (row.config.categories || []).flatMap((name) => own('job_kind', 'any', name));
    const way = row.config.prefer || (['delivery', 'pickup'].includes(row.config.handoff) ? row.config.handoff : null);
    return way && sizeOf(row.config.kind) ? own('item_way', sizeOf(row.config.kind), way) : [];
  });
}

async function fromSaves(userId, now) {
  const { data, error } = await supabaseAdmin.from('GigSave').select('id, created_at, gig:gig_id(category)').eq('user_id', userId).gte('created_at', sinceOf('saves', now)).order('created_at', { ascending: false }).limit(200);
  if (error) throw new Error(`Saved tasks read failed: ${error.message}`);
  return (data || []).filter((row) => row.gig).map((row) => choice('saves', { type: 'save', id: row.id, at: row.created_at }, 'job_kind', 'any', canonicalGigCategory(row.gig.category) || row.gig.category));
}
const READ = { past_deals: fromDeals, searches: fromSearches, saves: fromSaves };

/** This person's own choices, newest first, from the sources that are on. None is read while its switch is off. */
async function choicesOf(userId, sources, now) {
  const found = await Promise.all(Object.keys(READ).filter((source) => sources[source]).map((source) => READ[source](userId, now)));
  return found.flat().filter((one) => PREFERENCES[one.key].sources.includes(one.source)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** The choices that are about the same question as this one: the same item, but for kinds of work, which stand beside each other. */
const about = (choices, { key, scope, value }) => choices.filter((one) => one.key === key && one.scope === scope && (key === 'task_includes' ? one.row === value : !PREFERENCES[key].many || one.value === value));

/** Whether they agree enough: at least two, the newest two, and more than half of all there are. */
function agrees(choices, wanted, after = null) {
  const all = about(choices, wanted);
  const same = all.filter((one) => one.value === wanted.value);
  const fresh = after ? same.filter((one) => Date.parse(one.at) > Date.parse(after)) : same;
  return fresh.length >= LEAST && all.slice(0, LEAST).every((one) => one.value === wanted.value) && same.length * 2 > all.length ? { same, all } : null;
}

const TIMES = ['', 'once', 'twice'];
const times = (n) => TIMES[n] || `${words.numberWord(n).toLowerCase()} times`;
/** "You chose delivery twice.", "You chose delivery for three of four large items." */
const choseLine = (kind, { scope, value }, same, all) => (same.length === all.length ? `${kind.chose(scope, value)} ${times(same.length)}.`
  : `${kind.chose(scope, value)} for ${words.numberWord(same.length).toLowerCase()} of ${kind.of(scope, words.numberWord(all.length).toLowerCase())}.`);

const FROM = { offer: { buyer: 'purchase', seller: 'sale' }, gig: { poster: 'task', helper: 'job' }, deal: { any: 'search' }, save: { any: 'saved task' } };
/** "two furniture purchases", "a purchase and a search": what it was read from, in words of our own. */
function fromLine(choices, key) {
  const { role } = PREFERENCES[key];
  const groups = new Map();
  for (const one of choices) { const noun = FROM[one.type][role] || FROM[one.type].any; groups.set(noun, [...(groups.get(noun) || []), one]); }
  return words.listed([...groups].map(([noun, list]) => {
    const [group, ...others] = [...new Set(list.map((one) => one.group || null))];
    const what = group && !others.length ? `${group.replace(/_/g, ' ')} ` : '';
    const many = noun === 'search' ? 'searches' : `${noun}s`;
    return list.length === 1 ? `${/^[aeiou]/.test(what || noun) ? 'an' : 'a'} ${what}${noun}` : `${words.numberWord(list.length).toLowerCase()} ${what}${many}`;
  }));
}

/** What the card says: the question, where it comes from with its dates, and what remembering it would do. `seen` names exactly this. */
function view(wanted, { same, all }, now, zone) {
  const kind = PREFERENCES[wanted.key];
  const { scope, value } = wanted;
  const at = (one) => words.at(one.at, zone);
  const local = words.at(now, zone);
  const day = (time) => time.toFormat(time.year === local.year ? 'LLLL d' : 'LLLL d, yyyy');
  const shown = same.slice(0, 5);
  return {
    id: idOf(wanted), title: `${choseLine(kind, wanted, same, all)} ${kind.asks(scope, value)}`, preference: kind.title(scope, value), does: kind.does(scope, value),
    source_line: `From ${fromLine(same, wanted.key)}${same.length > 1 && day(at(same[same.length - 1])) !== day(at(same[0])) ? `, ${day(at(same[same.length - 1]))} to ${day(at(same[0]))}` : `, ${day(at(same[0]))}`}.`,
    sources: shown.map((one) => ({ source: one.source, type: one.type, date: day(at(one)) })), note: 'Only you see this. It never lets me pay, agree or go over a limit.',
    actions: [{ answer: 'remember', label: 'Remember' }, { answer: 'once', label: 'Just this time' }, { answer: 'no', label: 'No thanks' }],
    seen: createHash('sha256').update(JSON.stringify([idOf(wanted), same.map((one) => `${one.type}:${one.id}`), all.length])).digest('hex').slice(0, 24),
  };
}

/**
 * Every suggestion that stands now, newest evidence first: [{ wanted, same, all }]. `kept`: the preferences there are. One that was declined isn't
 * among them, nor one whose question a remembered preference answers already.
 */
async function standing(userId, { kept, chosen, now = Date.now() }) {
  if (!Object.values(chosen.sources).some(Boolean)) return [];
  const choices = await choicesOf(userId, chosen.sources, now);
  const have = new Set(kept.map((one) => (PREFERENCES[one.key].many ? idOf(one) : `${one.key}:${one.scope}`)));
  const seen = new Set();
  const out = [];
  for (const { key, scope, value } of choices.filter((one) => one.value)) {
    const id = idOf({ key, scope, value });
    if (seen.has(id) || !parse(id) || have.has(PREFERENCES[key].many ? id : `${key}:${scope}`)) continue;
    seen.add(id);
    const said = chosen.answers[id];
    const found = said?.answer === 'no' ? null : agrees(choices, { key, scope, value }, said?.at || null);
    if (found) out.push({ wanted: { key, scope, value }, ...found });
  }
  return out;
}

module.exports = { standing, view, choicesOf, agrees, fromLine, choseLine, LEAST };
