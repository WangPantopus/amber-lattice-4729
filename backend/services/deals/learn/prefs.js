'use strict';

/**
 * Preferences a person let Pantopus remember (docs/product/deal-agent/10-learning-contract.md, sections 5 to 7): AgentMemoryItem rows of kind
 * `preference`, in "What Pantopus remembers" beside their own facts.
 *
 * An instruction that uses one names it (`config.learned`), so that it can be shown where it is used and taken out again:
 *
 *   tie    decides between two that are otherwise equal. Taken out, the search goes on without it.
 *   fill   stood in a form the person then confirmed. Taken out, the instruction waits until they have read it once more.
 *
 * Whoever ranks by one asks here first (`live`): one that was forgotten, changed or put aside on another device counts for nothing from that
 * moment, whatever an instruction still says. No model ever reads one, and none is ever part of what the other side is sent.
 */

const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const { isUuid, clip } = require('../../ai/assistantKit');
const { PREFERENCES, SOURCES, parse, idOf } = require('../../../config/dealLearning');
const { DealError } = require('../switches');
const dealStore = require('../store');
const words = require('../words');
const store = require('./store');
const suggest = require('./suggest');

const KIND = 'preference';
const MOST_ITEMS = 100;
const FIELDS = 'id, user_id, kind, fact, structured, created_at, updated_at';
const gone = () => new DealError(404, 'MEMORY_NOT_FOUND', 'That item is not in your list.');

/** The sources it came from that are off now, or null: it isn't used while there is one. */
const heldBy = (row) => (row.structured?.held?.sources?.length ? row.structured.held : null);
function shape(row) {
  const wanted = parse(row.structured?.id);
  if (!wanted) return null;
  return { ...wanted, id: row.structured.id, memory_id: row.id, use: PREFERENCES[wanted.key].use, held: heldBy(row), past: row.structured.past || [], own: Boolean(row.structured.own), after: row.structured.after || null, sources: row.structured.sources || [], since: row.created_at, changed_at: row.updated_at, row };
}
/** All of this person's, newest first, used or put aside. Throws when unread. */
async function mine(userId) {
  const { data, error } = await supabaseAdmin.from('AgentMemoryItem').select(FIELDS).eq('user_id', userId).eq('kind', KIND).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(MOST_ITEMS);
  if (error) throw new Error(`Preferences read failed: ${error.message}`);
  return (data || []).map(shape).filter(Boolean);
}
/** Those that may be used right now: Map(id → preference). */
const live = async (userId) => new Map((await mine(userId)).filter((one) => !one.held).map((one) => [one.id, one]));
async function own(userId, memoryId) {
  const found = isUuid(memoryId) ? (await mine(userId)).find((one) => one.memory_id === memoryId) : null;
  if (!found) throw gone();
  return found;
}

// ─── Remember, just this time, no thanks ───────────────────────────────────

const factOf = ({ key, scope, value }) => PREFERENCES[key].fact(scope, value);

/**
 * What the person tapped. `seen` is the suggestion's own mark: what is kept is exactly what they read, and one that says something else by now is
 * shown again instead.
 */
async function answer(userId, { id, seen, answer: said }, now = Date.now(), zone = null) {
  const wanted = parse(id);
  if (!wanted) throw new DealError(400, 'SUGGESTION_UNKNOWN', 'There is no such suggestion.');
  const [kept, chosen] = await Promise.all([mine(userId), store.settings(userId)]);
  const already = kept.find((one) => one.id === id);
  if (already && said === 'remember') return { status: 200, preference: already };
  const found = (await suggest.standing(userId, { kept, chosen, now })).find((one) => idOf(one.wanted) === id);
  if (!found || suggest.view(found.wanted, found, now, zone).seen !== seen) {
    // The same "no" twice, from a second tap or a second device, is one no.
    if (said !== 'remember' && chosen.answers[id]?.answer === said) return { status: 200, preference: null };
    throw new DealError(409, 'SUGGESTION_CHANGED', 'This changed meanwhile. Look at it again.');
  }
  if (said !== 'remember') {
    await store.change(userId, (next) => { next.answers[id] = { answer: said, at: new Date(now).toISOString() }; });
    return { status: 200, preference: null };
  }
  const { count, error: countError } = await supabaseAdmin.from('AgentMemoryItem').select('id', { count: 'exact', head: true }).eq('user_id', userId);
  if (countError) throw new Error(`Memory count failed: ${countError.message}`);
  if (count >= MOST_ITEMS) throw new DealError(409, 'MEMORY_FULL', 'Pantopus can remember 100 things. Delete some in Settings first.');
  const at = new Date(now).toISOString();
  // Its own id for each preference and each time it is remembered, so that two taps make one.
  const { idFrom } = require('../../week/store');
  const memoryId = idFrom(KIND, userId, id, seen, chosen.answers[id]?.at || '');
  const { data, error } = await supabaseAdmin.from('AgentMemoryItem').insert({
    id: memoryId, user_id: userId, kind: KIND, topic: 'other', fact: factOf(wanted), sensitive: false, created_at: at, updated_at: at, reviewed_at: at,
    structured: { id, after: suggest.fromLine(found.same, wanted.key), sources: [...new Set(found.same.map((one) => one.source))] },
  }).select(FIELDS).single();
  if (error?.code === '23505') return { status: 200, preference: await own(userId, memoryId) };
  if (error) throw new Error(`Preference save failed: ${error.message}`);
  logger.info('learning.remembered', { key: wanted.key });
  // Its source was turned off in the same moment, on another device: it is put aside like the others.
  const { sources } = await store.settings(userId);
  for (const source of shape(data).sources.filter((one) => !sources[one])) await hold(userId, source);
  return { status: 201, preference: await own(userId, memoryId) };
}
/** Something declined may be suggested again after all. */
const askAgain = (userId, id) => store.change(userId, (next) => { delete next.answers[id]; });

// ─── Where one is used ─────────────────────────────────────────────────────

/** The running and paused instructions that name it, repeating ones too. */
async function usesOf(userId, id) {
  const { data, error } = await supabaseAdmin.from('AgentRule').select(dealStore.FIELDS).eq('user_id', userId).in('kind', ['deal', 'deal_repeat']).contains('config', { learned: [{ id }] }).order('created_at', { ascending: false }).limit(60);
  if (error) throw new Error(`Instructions read failed: ${error.message}`);
  return (data || []).filter((row) => !dealStore.isOver(row));
}

async function titleOf({ config, kind }) {
  let title;
  if (config.role === 'buyer') title = words.capital(require('../items/goals').kindText(config));
  else if (config.role === 'helper') title = require('../terms').helperTitle(config);
  else {
    const table = config.role === 'seller' ? 'Listing' : 'Gig';
    const { data } = config.listing_id || config.gig_id ? await supabaseAdmin.from(table).select('title').eq('id', config.listing_id || config.gig_id).maybeSingle() : { data: null };
    title = clip(data?.title, 80) || (config.role === 'seller' ? 'Something you sell' : 'A task of yours');
  }
  return kind === 'deal_repeat' ? `${title}, repeating` : title;
}
const USED = {
  item_way: ({ value }) => (value === 'delivery' ? 'Delivery is preferred. Pickup is also allowed.' : 'Pickup is preferred. Delivery is also allowed.'),
  task_time: ({ value }) => `${words.capital(value)}s are preferred. Any time in the task’s hours is allowed.`,
  job_kind: ({ value }) => `${value} was filled in from this.`,
  sale_loading: () => 'Who loads it was filled in from this.',
};
const usedView = async (one, row) => ({ deal_id: row.id, title: await titleOf(row), line: USED[one.key] ? USED[one.key](one) : null, state: dealStore.stateOf(row), after: one.use === 'fill' && row.enabled ? 'pauses' : 'goes_on', link: `pantopus://deals/${row.id}` });

/** What forgetting comes to, before it is done (08B): the searches that go on without it, and those that would wait. */
function forgetLine(uses) {
  const waits = uses.filter((one) => one.after === 'pauses').length;
  const goes = uses.length - waits;
  const parts = ['I’ll remove the preference'];
  if (goes) parts.push(`update ${goes === 1 ? 'the search' : `the ${words.numberWord(goes).toLowerCase()} searches`}`);
  if (waits) parts.push(`pause ${waits === 1 ? 'the one it filled in' : `the ${words.numberWord(waits).toLowerCase()} it filled in`} until you’ve read it again`);
  return `${words.listed(parts)}. Your payments and receipts stay available.`;
}
const HELD = (source) => `Not used now: you turned off “${SOURCES[source]?.title || 'where it came from'}”.`;

/** GET /api/ai/learning/preferences/:id (08B). */
async function page(userId, memoryId, now, zone) {
  const one = await own(userId, memoryId);
  const kind = PREFERENCES[one.key];
  const uses = await Promise.all((await usesOf(userId, one.id)).map((row) => usedView(one, row)));
  const at = words.at(one.since, zone);
  const day = at.toFormat(at.year === words.at(now, zone).year ? 'LLLL d' : 'LLLL d, yyyy');
  return {
    id: one.memory_id, preference: { id: one.id, value: one.value }, title: kind.title(one.scope, one.value), fact: factOf(one), state: one.held ? 'held' : 'in_use',
    why: { title: 'Why I used this', line: one.held ? HELD(one.held.sources[0]) : `${one.own ? 'You chose to keep this preference.' : `You approved this preference after ${one.after}.`} ${kind.does(one.scope, one.value)}` },
    remembered_line: `You tapped Remember on ${day}.`,
    used_in: { title: !uses.length ? 'Not used in a search now' : uses.length === 1 ? 'Used in one search' : `Used in ${words.numberWord(uses.length).toLowerCase()} searches`, rows: uses },
    forget: { title: 'If you forget this', line: forgetLine(uses), note: 'This won’t change an existing deal.' },
    edit: kind.many ? null : { title: 'Edit preference', choices: kind.values(one.scope).map((value) => ({ value, label: kind.choice(value, one.scope), chosen: value === one.value })) },
    actions: [{ kind: 'forget', label: 'Forget preference' }, ...(kind.many ? [] : [{ kind: 'edit', label: 'Edit preference' }]), ...(one.held ? [{ kind: 'keep', label: 'Keep using it' }] : [])],
  };
}

// ─── Taking it out again ───────────────────────────────────────────────────

const FIELD = { item_way: 'prefer', task_time: 'prefer_time' };
/** An instruction without this preference, or with `next` in its place: { config, waits }. Pure. */
function without(row, one, next = null, why = 'forgot') {
  const config = { ...row.config, learned: (row.config.learned || []).filter((entry) => entry.id !== one.id) };
  const field = FIELD[one.key];
  if (field) {
    if (config[field] === one.value) config[field] = next ? next.value : null;
    if (next) config.learned.push({ id: next.id, memory_id: next.memory_id, field });
    // What was counted with it is counted again.
    return { config: { ...config, fresh: null }, waits: false };
  }
  // Confirmed by its owner, so what it says stays; with the reason for it gone, it waits for them. A corrected preference takes nothing back.
  return { config: next ? config : { ...config, review_why: why }, waits: !next && row.enabled };
}

/** Previews that would still use it are over: what they show isn't so any more. */
async function endPreviews(userId, id) {
  const { data, error } = await supabaseAdmin.from('AgentStep').select('id, payload').eq('user_id', userId).eq('type', 'proposal').eq('name', 'deal_save').eq('status', 'open').contains('payload', { deal: { terms: { learned: [{ id }] } } }).limit(100);
  if (error) throw new Error(`Previews read failed: ${error.message}`);
  const over = new Date(0).toISOString();
  for (const step of data || []) {
    const { error: endError } = await supabaseAdmin.from('AgentStep').update({ expires_at: over, payload: { ...step.payload, expires_at: over } }).eq('id', step.id).eq('user_id', userId).eq('status', 'open');
    if (endError) throw new Error(`Preview end failed: ${endError.message}`);
  }
}

/** Takes one out of every instruction that names it. What it touched, for the person: [{ deal_id, title, line, state, link }]. */
async function takeOut(userId, one, next = null, why = 'forgot') {
  await endPreviews(userId, one.id);
  const touched = [];
  for (let round = 0; round < 5; round += 1) {
    const rows = await usesOf(userId, one.id);
    if (!rows.length) return touched;
    for (const row of rows) {
      const { config, waits } = without(row, one, next, why);
      const saved = await dealStore.change(row, { config, ...(waits ? { enabled: false, paused_reason: 'review' } : row.enabled ? { next_run_at: new Date(Date.now() + 60 * 1000).toISOString() } : {}) });
      if (!saved) continue;
      touched.push({ deal_id: row.id, title: await titleOf(row), state: dealStore.stateOf(saved), line: waits ? 'Paused. Review it to start again.' : next ? 'Goes on with your new choice.' : row.enabled ? 'Goes on without it.' : 'Doesn’t use it any more.', link: `pantopus://deals/${row.id}` });
    }
  }
  throw new Error('Instructions kept changing');
}

/**
 * Forgetting (DELETE /api/ai/memory/:id): first out of every instruction and preview, then the item itself, so that a failure in between leaves
 * something to tap again. It isn't suggested again from the same choices.
 */
async function forget(userId, memoryId) {
  const one = await own(userId, memoryId).catch((err) => { if (err instanceof DealError) return null; throw err; });
  if (!one) {
    // From a newer Pantopus, which this one can't read: nothing here uses it, and it can always be forgotten.
    const { data, error } = await supabaseAdmin.from('AgentMemoryItem').delete().eq('id', memoryId).eq('user_id', userId).eq('kind', KIND).select('id');
    if (error) throw new Error(`Memory delete failed: ${error.message}`);
    if (!data?.length) throw gone();
    return { touched: [] };
  }
  const touched = await takeOut(userId, one);
  // Also what it said before it was changed: the choices behind that are the same.
  await store.change(userId, (next) => { for (const id of [one.id, ...one.past]) next.answers[id] = { answer: 'forgot', at: new Date().toISOString() }; });
  const { error } = await supabaseAdmin.from('AgentMemoryItem').delete().eq('id', one.memory_id).eq('user_id', userId);
  if (error) throw new Error(`Memory delete failed: ${error.message}`);
  // One that was turned on in the same moment, on another device: it is found here, or it finds the preference gone itself (settle).
  return { touched: [...touched, ...await takeOut(userId, one)] };
}
/** Right after an instruction was turned on: what it names and isn't remembered any more is taken out of it. The row as it is then. */
async function settle(userId, row) {
  if (!row.config.learned?.length) return row;
  const now = await live(userId);
  const lost = row.config.learned.filter((item) => !now.has(item.id));
  for (const item of lost) await takeOut(userId, { ...parse(item.id), id: item.id, use: PREFERENCES[parse(item.id).key].use });
  return lost.length ? await dealStore.find(userId, row.id) || row : row;
}
/**
 * Before "Forget everything": each one, the same way, and the answers to "Would you choose this again?". What was declined or forgotten stays noted, so that
 * nothing is asked again; the sources stay as the person set them.
 */
async function forgetAll(userId) {
  const touched = new Map();
  for (const one of await mine(userId)) {
    // One that several had a part in is said once: that it waits, if any of them made it wait.
    for (const row of (await forget(userId, one.memory_id)).touched) if (!touched.has(row.deal_id) || row.state !== 'on') touched.set(row.deal_id, row);
  }
  await store.dropAnswers(userId);
  return { touched: [...touched.values()] };
}

/** Another answer to the same question: "Pickup" where it said "Delivery". Searches that break ties by it follow; what it filled in stays. */
async function edit(userId, memoryId, value) {
  const one = await own(userId, memoryId);
  const kind = PREFERENCES[one.key];
  const wanted = parse(idOf({ ...one, value }));
  if (kind.many || !wanted) throw new DealError(400, 'PREFERENCE_INVALID', 'Choose one of the answers on the screen.');
  // Their own choice from now on, also of one that was put aside with its source.
  if (value === one.value) { if (one.held) await keep(userId, memoryId); return { preference: one.held ? await own(userId, memoryId) : one, touched: [] }; }
  const next = { ...wanted, id: idOf(wanted), memory_id: one.memory_id };
  const touched = await takeOut(userId, one, next);
  const at = new Date().toISOString();
  const { held: _held, ...structured } = one.row.structured;
  const { data, error } = await supabaseAdmin.from('AgentMemoryItem').update({ fact: factOf(wanted), structured: { ...structured, id: next.id, own: true, past: [...new Set([...one.past, one.id])].filter((id) => id !== next.id) }, updated_at: at, reviewed_at: at }).eq('id', one.memory_id).eq('user_id', userId).eq('updated_at', one.row.updated_at).select(FIELDS).maybeSingle();
  if (error) throw new Error(`Preference edit failed: ${error.message}`);
  if (!data) throw new DealError(409, 'PREFERENCE_CHANGED', 'This changed on another device. Look at it again.');
  return { preference: shape(data), touched };
}

// ─── A source that is turned off ───────────────────────────────────────────

/**
 * What came from it isn't used any more: out of every instruction, as when it is forgotten. The item stays in the list, since only its owner
 * deletes one, and says that it isn't used; "Keep using it" makes it their own word, whatever it came from.
 */
async function hold(userId, source) {
  const touched = [];
  const held = [];
  for (const one of (await mine(userId)).filter((item) => !item.own && item.sources.includes(source))) {
    // Marked already: a tap before this one stopped half way. What still names it is taken out now.
    const { error } = one.held?.sources.includes(source) ? {} : await supabaseAdmin.from('AgentMemoryItem').update({ structured: { ...one.row.structured, held: { sources: [...(one.held?.sources || []), source], at: new Date().toISOString() } } }).eq('id', one.memory_id).eq('user_id', userId);
    if (error) throw new Error(`Preference not put aside: ${error.message}`);
    touched.push(...await takeOut(userId, one, null, 'source'));
    held.push({ id: one.memory_id, title: PREFERENCES[one.key].title(one.scope, one.value) });
  }
  return { touched, held };
}
/** The source is on again: what waited only for that is used from the next search on. One that came from another one too waits for that. */
async function release(userId, source) {
  for (const one of (await mine(userId)).filter((item) => item.held?.sources.includes(source))) {
    const { held, ...structured } = one.row.structured;
    const sources = held.sources.filter((item) => item !== source);
    const { error } = await supabaseAdmin.from('AgentMemoryItem').update({ structured: sources.length ? { ...structured, held: { ...held, sources } } : structured }).eq('id', one.memory_id).eq('user_id', userId);
    if (error) throw new Error(`Preference not taken back in: ${error.message}`);
  }
}
async function keep(userId, memoryId) {
  const one = await own(userId, memoryId);
  const { held: _held, ...structured } = one.row.structured;
  const { error } = await supabaseAdmin.from('AgentMemoryItem').update({ structured: { ...structured, own: true }, updated_at: new Date().toISOString() }).eq('id', one.memory_id).eq('user_id', userId);
  if (error) throw new Error(`Preference not kept: ${error.message}`);
}

/** For the list: what a newer app shows beside the fact. */
const listView = (row) => { const one = shape(row); return one && { id: one.id, title: PREFERENCES[one.key].title(one.scope, one.value), state: one.held ? 'held' : 'in_use', state_line: one.held ? HELD(one.held.sources[0]) : PREFERENCES[one.key].does(one.scope, one.value) }; };

module.exports = { KIND, mine, live, answer, askAgain, page, forget, settle, forgetAll, edit, hold, release, keep, listView, usesOf, FIELD };
