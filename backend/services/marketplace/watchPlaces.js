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
const MOST_TRIES = 4;
// A hold is taken off well before it stops counting for the others.
const HOLD_MS = 60 * 1000;
const START_WITHIN_MS = 30 * 1000;

const isWatch = (search) => search.filters?.shops === true;
const isHeld = (search) => Boolean(search.filters?.held);
const isRunning = (search) => isWatch(search) && !isHeld(search) && !hasEnded(search);
const takesPlace = (search, now = Date.now()) => isWatch(search) && !hasEnded(search, now)
  && (!isHeld(search) || now - Date.parse(search.filters.held) < HOLD_MS);

const plain = (text) => String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
const sameWords = (one, other) => plain(one.query) === plain(other.query);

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
  if (all.some((other) => other.id !== watch.id && takesPlace(other) && sameWords(other, watch))) return { why: 'twice' };
  if (placesTaken(all) > MOST || Date.now() - Date.parse(watch.filters.held) > START_WITHIN_MS) return { why: 'full' };
  const running = await changeExactly(watch, { filters: { held: undefined } });
  return running ? { watch: running } : { why: 'changed' };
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
  if (came.why === 'full' || came.why === 'twice') await stepBack(watch, before);
  return came;
}

const hold = () => ({ held: new Date().toISOString() });

/**
 * Starts a watch for these words, or starts the one there is again.
 * @param {{ user_id: string, query: string, filters: object, label?: string|null }} wanted
 * @param {object} place  latitude, longitude, radius_miles, notify_new_matches
 * @returns {Promise<{ watch: object, updated: boolean }|{ full: true }>}
 */
async function start(wanted, place) {
  for (let attempt = 1; attempt <= MOST_TRIES; attempt += 1) {
    if (attempt > 1) await pause(40, 300);
    const all = await watchesOf(wanted.user_id);
    const same = all.find((watch) => sameWords(watch, wanted)) || null;
    const values = { ...place, ...(wanted.label ? { label: wanted.label } : {}), created_at: new Date().toISOString() };
    if (same && isRunning(same)) {
      // It has its place already.
      const changed = await changeExactly(same, values);
      if (changed) return { watch: changed, updated: true };
      continue;
    }
    if (placesTaken(all, same) >= MOST) {
      // Two that take the last place at the same moment both step back; after a moment one of them may have it.
      if (attempt === 1) return { full: true };
      continue;
    }
    let held;
    if (same) held = await changeExactly(same, { ...values, filters: hold() });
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
    if (why === 'changed') {
      // Somebody changed it at the same moment, or took it off again: theirs stands.
      const now = (await watchesOf(wanted.user_id)).find((one) => one.id === held.id);
      return { watch: now || held, updated: Boolean(same) };
    }
  }
  return { full: true };
}

/** Undo: puts a removed watch back while there is a place for it. @returns {Promise<boolean>} whether it, or the same one started again, is there */
async function putBack(row) {
  const { held: _held, ...filters } = row.filters || {};
  const ended = hasEnded(row);
  for (let attempt = 1; attempt <= MOST_TRIES; attempt += 1) {
    if (attempt > 1) await pause(40, 300);
    if (!ended && placesTaken(await watchesOf(row.user_id), row) >= MOST) {
      if (attempt === 1) return false;
      continue;
    }
    const { data, error } = await supabaseAdmin.from('SavedSearch')
      .upsert({ ...row, filters: { ...filters, ...(ended ? {} : hold()), rev: newRev() } }, { onConflict: 'id', ignoreDuplicates: true }).select();
    // The person is gone (23503); the same search is there already (23505).
    if (error?.code === '23503') return false;
    if (error && error.code !== '23505') throw new Error(`Failed to put the watch back: ${error.message}`);
    if (ended || !data?.length) return true;
    const { why } = await runOrStepBack(data[0]);
    if (why !== 'full') return true;
  }
  return false;
}

module.exports = { MOST, isWatch, isHeld, isRunning, changeExactly, start, putBack };
