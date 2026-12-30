'use strict';

/**
 * Who has which of their ten shop watches ("Watch for this": a "SavedSearch" with `filters.shops`), and every change to one.
 *
 * A watch that starts, starts again or comes back by Undo is first written as held (`filters.held`: since when). A held one
 * takes a place and tells nothing. Then the places are counted: whoever writes last sees every other one. With a place, the
 * hold is taken off and it runs; without, it steps back. So more than ten never run, whatever happens in between: a hold
 * that nobody took off (the server stopped, the step back failed) takes no place after a minute and never tells anything.
 *
 * Every change goes to the exact row that was read or written: `filters.rev` is new at each one. A step back leaves alone what
 * somebody has changed, started again or removed since.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { hasEnded } = require('./savedSearchWords');

const MOST = 10;
const MOST_TRIES = 6;
// A hold is taken off well before it stops counting for the others.
const HOLD_MS = 60 * 1000;
const START_WITHIN_MS = 30 * 1000;
// One about to end may have lost its place to another by the time it is written: it is started again like one that has ended.
const NEARLY_OVER_MS = 2 * 60 * 1000;

const isWatch = (search) => search.filters?.shops === true;
const isHeld = (search) => Boolean(search.filters?.held);
const isRunning = (search) => isWatch(search) && !isHeld(search) && !hasEnded(search);
const takesPlace = (search, now = Date.now()) => isWatch(search) && !hasEnded(search, now)
  && (!isHeld(search) || now - Date.parse(search.filters.held) < HOLD_MS);

// A phone types ’ where a computer types ': "mother’s day card" is one watch, not two.
const plain = (text) => String(text || '').trim().replace(/\s+/g, ' ').replace(/[’‘ʼ`´]/g, "'").toLowerCase();
// Of a watch on one exact item: that item, those options, that place and what it waits for. Another price is the same watch.
const thingOf = ({ item, options, at, wish, day }) => JSON.stringify([item, options, at, wish, day || null]);
function sameWatch(one, other) {
  const [exact, otherExact] = [one.filters?.exact, other.filters?.exact];
  if (exact || otherExact) return Boolean(exact && otherExact) && thingOf(exact) === thingOf(otherExact);
  return plain(one.query) === plain(other.query);
}
// What a watch on an exact item learned: started again, it begins anew. One for words keeps what it knows.
const LEARNED = Object.freeze({ told: undefined, telling: undefined, wait: undefined, look: undefined, checked: undefined, until: undefined, asked: undefined, asked_at: undefined });

const pause = (least, most) => new Promise((resolve) => { setTimeout(resolve, least + Math.random() * (most - least)); });
const newRev = () => crypto.randomBytes(6).toString('hex');

/** The person's watches, held and ended ones too. */
async function watchesOf(userId) {
  const { data, error } = await supabaseAdmin.from('SavedSearch').select('*').eq('user_id', userId).eq('filters->>shops', 'true');
  if (error) throw new Error(`Failed to read the shop watches: ${error.message}`);
  return data || [];
}

/** How many places are taken, but for `except`'s. */
const placesTaken = (watches, except = null) => watches.filter((watch) => watch.id !== except?.id && takesPlace(watch)).length;
/** No place, and none to wait for: a held one may still step back. */
const isFull = (watches, except = null) => watches.filter((watch) => watch.id !== except?.id && isRunning(watch)).length >= MOST;

/** Only this very row, as it was read or written. */
function exactly(query, row) {
  const asked = query.eq('id', row.id).eq('user_id', row.user_id).eq('created_at', row.created_at);
  return row.filters?.rev ? asked.eq('filters->>rev', row.filters.rev) : asked.is('filters->>rev', null);
}

/**
 * Changes a watch if it is still the row that was read. `also`: what more must be so, on the query.
 * @returns {Promise<object|null>} the watch as it is now; null when it was changed or removed since
 */
async function changeExactly(watch, { filters = {}, ...values }, also = (query) => query) {
  const next = { ...values, filters: { ...watch.filters, ...filters, rev: newRev() } };
  const { data, error } = await also(exactly(supabaseAdmin.from('SavedSearch').update(next), watch)).select().maybeSingle();
  if (error) throw new Error(`Failed to change the watch: ${error.message}`);
  return data;
}

/** Counts, now that `watch` is written as held, and lets it run: { watch }, or why not: 'full', 'twice' or 'changed'. */
async function run(watch) {
  const all = await watchesOf(watch.user_id);
  if (all.some((other) => other.id !== watch.id && takesPlace(other) && sameWatch(other, watch))) return { why: 'twice' };
  if (placesTaken(all) > MOST || Date.now() - Date.parse(watch.filters.held) > START_WITHIN_MS) return { why: 'full' };
  const running = await changeExactly(watch, { filters: { held: undefined } });
  if (!running) return { why: 'changed' };
  // It took so long that the hold had stopped counting for the others: counted once more, now that it runs.
  if (Date.now() - Date.parse(watch.filters.held) > HOLD_MS && placesTaken(await watchesOf(watch.user_id)) > MOST) {
    const heldAgain = await changeExactly(running, { filters: { held: watch.filters.held } });
    return heldAgain ? { why: 'full', written: heldAgain } : { why: 'changed' };
  }
  return { watch: running };
}

/**
 * Takes back a watch written as held: the row as it was `before`, or none. Only from the exact row that was written; one that
 * somebody changed or removed since isn't ours to touch, and whoever changed it counts for it.
 * @throws when it can't be done. What is left is held: it never runs, and Saved says so
 */
async function stepBack(watch, before = null) {
  let failure = null;
  for (let attempt = 1; attempt <= MOST_TRIES; attempt += 1) {
    const table = supabaseAdmin.from('SavedSearch');
    const { id: _id, user_id: _user, ...values } = before || {};
    const { error } = await exactly(before ? table.update(values) : table.delete(), watch).eq('filters->>held', watch.filters.held);
    if (!error) return;
    failure = error;
    await pause(50, 200);
  }
  logger.error('watchPlaces.step_back_failed', { searchId: watch.id, error: failure.message });
  throw new Error(`Failed to take back a held watch: ${failure.message}`);
}

/** The same, and on any fault in between the watch is taken back as well. */
async function runOrStepBack(watch, before = null) {
  let came;
  try {
    came = await run(watch);
  } catch (err) {
    await stepBack(watch, before).catch(() => {});
    throw err;
  }
  if (came.why === 'full' || came.why === 'twice') await stepBack(came.written || watch, before);
  return came;
}

const hold = () => ({ held: new Date().toISOString() });

/**
 * What came of a watch that somebody else changed or took off while it was being started: theirs stands, and the answer is
 * what is so in the end. It isn't brought back.
 */
async function outcome(wanted, updated) {
  for (let attempt = 1; ; attempt += 1) {
    const all = await watchesOf(wanted.user_id);
    const same = all.filter((watch) => sameWatch(watch, wanted));
    const running = same.find(isRunning);
    if (running) return { watch: running, updated };
    // Held by whoever changed it: it may still run, or step back.
    if (attempt < MOST_TRIES && same.some((watch) => takesPlace(watch))) await pause(40, 300);
    else return placesTaken(all) >= MOST ? { full: true } : { gone: true };
  }
}

/**
 * Starts a watch for these words, or starts the one there is again.
 * @param {{ user_id: string, query: string, filters: object, label?: string|null }} wanted
 * @param {object} place  latitude, longitude, radius_miles, notify_new_matches
 * @returns {Promise<{ watch: object, updated: boolean }|{ full: true }|{ gone: true }>} `watch` only when it runs
 */
async function start(wanted, place) {
  for (let attempt = 1; attempt <= MOST_TRIES; attempt += 1) {
    if (attempt > 1) await pause(40, 300);
    const all = await watchesOf(wanted.user_id);
    const same = all.find((watch) => sameWatch(watch, wanted)) || null;
    const values = { ...place, ...(wanted.label ? { label: wanted.label } : {}), ...(wanted.filters.exact ? { query: wanted.query } : {}), created_at: new Date().toISOString() };
    const filters = { days: undefined, ...(wanted.filters.exact ? LEARNED : {}), ...wanted.filters };
    if (same && isRunning(same) && !hasEnded(same, Date.now() + NEARLY_OVER_MS)) {
      // It has its place already.
      const changed = await changeExactly(same, { ...values, filters });
      if (changed) return { watch: changed, updated: true };
      continue;
    }
    if (placesTaken(all, same) >= MOST) {
      // Two that take the last place at the same moment both step back; after a moment one of them may have it.
      if (isFull(all, same)) return { full: true };
      continue;
    }
    let held;
    if (same) held = await changeExactly(same, { ...values, filters: { ...filters, ...hold() } });
    else {
      const { data, error } = await supabaseAdmin.from('SavedSearch')
        .insert({ user_id: wanted.user_id, query: wanted.query, label: wanted.label || null, ...values, filters: { ...wanted.filters, ...hold(), rev: newRev() } })
        .select().single();
      if (error) throw new Error(`Failed to start the watch: ${error.message}`);
      held = data;
    }
    if (!held) continue;
    const { watch, why } = await runOrStepBack(held, same);
    if (watch) return { watch, updated: Boolean(same) };
    if (why === 'changed') return outcome(wanted, Boolean(same));
  }
  return { full: true };
}

/**
 * Undo: puts a removed watch back while there is a place for it. The answer is what is so in the end, also when the same Undo
 * comes twice at once, or two for the same words: one watch runs, and both are told so.
 * @returns {Promise<boolean>} whether it, or one for the same words, is there
 */
async function putBack(row) {
  const { held: _held, ...filters } = row.filters || {};
  const ended = hasEnded(row);
  for (let attempt = 1; attempt <= MOST_TRIES; attempt += 1) {
    if (attempt > 1) await pause(40, 300);
    const all = await watchesOf(row.user_id);
    const there = all.find((watch) => sameWatch(watch, row) && takesPlace(watch));
    if (there && isRunning(there)) return true;
    // Somebody is starting it at this moment: how that ends is the answer.
    if (there) continue;
    const left = all.find((watch) => watch.id === row.id) || null;
    if (left && ended) return true;
    if (!ended && placesTaken(all, left) >= MOST) {
      if (isFull(all, left)) return false;
      continue;
    }
    let held;
    if (left) held = await changeExactly(left, { created_at: row.created_at, filters: hold() });
    else {
      const { data, error } = await supabaseAdmin.from('SavedSearch')
        .upsert({ ...row, filters: { ...filters, ...(ended ? {} : hold()), rev: newRev() } }, { onConflict: 'id', ignoreDuplicates: true }).select();
      // The person is gone.
      if (error?.code === '23503') return false;
      if (error) throw new Error(`Failed to put the watch back: ${error.message}`);
      [held] = data || [];
      if (ended) return true;
    }
    if (held && (await runOrStepBack(held, left)).watch) return true;
  }
  return (await watchesOf(row.user_id)).some((watch) => sameWatch(watch, row) && isRunning(watch));
}

module.exports = { MOST, isWatch, isHeld, isRunning, takesPlace, watchesOf, pause, changeExactly, start, putBack };
