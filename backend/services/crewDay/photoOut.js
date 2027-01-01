'use strict';

/**
 * One photo is taken out of a report that was sent, because somebody saw a face on it too late (docs/product/crew-day/README.md).
 *
 *  - The crew, whoever may send the report, or staff. A report is that of the work, or of an agreed return visit. The photo leaves every list of
 *    the visit that names it, in one write. A report keeps at least one photo: the last one goes only together with another that takes its place.
 *  - The file gets another name, which only staff's page reads. So a link that somebody opened before ends at once too. Nothing is deleted: a problem
 *    can be reported for two weeks after the charge, and nobody takes away what may show how the work was.
 *  - Both sides read one line, by which side and when. Never why, nor which photo.
 *  - It is noted before anything changes. Whatever a server that stopped left half done, the clock finishes from the note, and it looks once more some
 *    minutes later: a write that had read the visit before could name the photo again. One note and one line for each photo, however often it is tapped.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const bookings = require('./bookings');
const photoGone = require('./photoGone');
const photos = require('./photos');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const NOTE = 'photo_taken_out';
const LINE = 'photo_out';
const [AT_ONCE, TRIES] = [50, 5];
// How long a request may take before the clock does it, and when it looks again.
const [LEFT_MINUTES, AGAIN_MINUTES] = [3, 10];
const inMinutes = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
const idOf = (...parts) => { const h = crypto.createHash('sha256').update(parts.join('|')).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
/** The file's name once it is out. No list can name it: it is of no purpose that one takes (./photos.js). */
const asideOf = (path) => path.replace(/[^/]+$/, (name) => `out-${idOf('aside', path)}${/\.\w+$/.exec(name)?.[0] || ''}`);

const returnsOf = (b) => ['return', 'last_return'].filter((key) => b.proposal?.case?.[key]?.status === 'reported');
/** The photos of each report of this visit. None may end up empty. */
const reportsOf = (b) => [b.photo_paths || [], ...returnsOf(b).map((key) => b.proposal.case[key].photo_paths || [])].filter((list) => list.length);
const inReport = (b, path) => reportsOf(b).some((list) => list.includes(path));
/** Those that can go only when another takes their place. */
const onlyOnes = (b) => [...new Set(reportsOf(b).filter((list) => list.length === 1).flat())];

/** What the visit is without this photo: every list that names it, however deep it lies. */
function without(b, path, instead) {
  const list = (paths) => [...new Set(paths.map((one) => (one === path ? instead : one)).filter(Boolean))];
  const clean = (value) => (Array.isArray(value) ? (value.includes(path) ? list(value) : value.map(clean)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, clean(one)])) : value);
  const names = (value) => JSON.stringify(value ?? null).includes(JSON.stringify(path));
  return { ...(names(b.photo_paths) ? { photo_paths: list(b.photo_paths) } : {}), ...(names(b.proposal) ? { proposal: clean(b.proposal) } : {}) };
}

const LAST = {
  crew: "This is the report's only photo. Add another one that takes its place.",
  operator: "This is the report's only photo, and a report needs one. Ask the crew to put another in its place.",
};
async function rowOf(bookingId) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('id', bookingId).maybeSingle();
  if (error) throw store.unavailable(NOTE, error);
  return data;
}
async function write(table) {
  const { error } = await table;
  if (error) throw store.unavailable(NOTE, error);
}

/** A retry by the clock has no route guard. A file marked for deletion can still be in storage. */
async function checkReport(booking, { path, instead, side }) {
  const remaining = reportsOf(booking).filter((list) => list.includes(path)).map((list) => list.filter((one) => one !== path));
  if (!instead && !remaining.length) return;
  const last = () => new CrewDayError(409, 'LAST_PHOTO', LAST[side], { field: 'photo_paths' });
  if (!instead && remaining.some((list) => !list.length)) throw last();

  const candidates = instead ? [instead] : [...new Set(remaining.flat())];
  const ids = candidates.map(photoGone.noteId);
  // A replacement just taken out of another report may still be waiting for its file to be moved.
  if (instead) ids.push(idOf(NOTE, instead));
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('kind, data').in('id', ids);
  if (error) throw store.unavailable(NOTE, error);
  const gone = new Set(data.filter((note) => note.kind === NOTE || !note.data.look_at).map((note) => note.data.path));
  const usable = await Promise.all(candidates.filter((one) => one !== path && !gone.has(one)).map(async (one) => await photos.readableReportPhoto(booking, one) ? one : null));
  if (instead) {
    if (!usable.includes(instead)) throw new CrewDayError(409, 'PHOTO_GONE', 'That photo is unavailable. Upload another one and try again.', { field: 'photo_paths' });
  } else if (remaining.some((list) => !list.some((one) => usable.includes(one)))) throw last();
}

/** Does what a note says, or the rest of it. Again changes nothing. */
async function finish(note) {
  const { path, instead, side } = note.data;
  let changed = false;
  for (let n = 1; !changed; n += 1) {
    const b = await rowOf(note.booking_id); // eslint-disable-line no-await-in-loop -- read anew before each try
    const fields = b ? without(b, path, instead) : {};
    if (!Object.keys(fields).length) break;
    await checkReport(b, note.data);
    try {
      await bookings.transition(b, [b.status], fields, (q) => q.eq('updated_at', b.updated_at)); // eslint-disable-line no-await-in-loop
      changed = true;
    } catch (err) {
      if (err.code !== 'CHANGED' || n >= TRIES) throw err;
    }
  }
  const of = { crew_day_id: note.crew_day_id, booking_id: note.booking_id };
  await write(supabaseAdmin.from('CrewDayEvent').upsert([{ ...of, id: idOf(LINE, path), actor_user_id: note.actor_user_id, actor_role: side, kind: LINE, visible_to: 'both', data: { replaced: Boolean(instead) } }], { onConflict: 'id', ignoreDuplicates: true }));
  // From here on no list may name it any more (./photoGone.js, refuseGone).
  await write(supabaseAdmin.from('CrewDayEvent').upsert([{ ...of, id: photoGone.noteId(path), actor_role: 'system', kind: photoGone.KIND, visible_to: 'operator', data: { path, gone: inMinutes(0) } }], { onConflict: 'id' }));
  await photos.setAside(path, asideOf(path));
}

/**
 * POST /homes/:id/photos/take-out { path, photo_paths?: [one] }, and staff's own. `photo_paths`: the photo that takes its place, uploaded as for the report.
 * `side`: 'crew' or 'operator', after its own right was asked for.
 */
async function takeOut(day, booking, { userId, side }, body = {}) {
  const path = typeof body.path === 'string' ? body.path : '';
  const id = idOf(NOTE, path);
  const { data: before, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('id', id).eq('booking_id', booking.id).maybeSingle();
  if (error) throw store.unavailable(NOTE, error);
  if (!inReport(booking, path)) {
    // Taken out already, by another tap or the other side.
    if (before) return;
    throw new CrewDayError(404, 'PHOTO_NOT_IN_REPORT', "This photo isn't in the report any more. Refresh the page.");
  }
  const given = body.photo_paths ?? [];
  const other = ['done', 'answer'].map((purpose) => photos.validPaths(booking, purpose, given, { min: 0, max: 1 })).find(Boolean);
  if (!other || other[0] === path) throw new CrewDayError(422, 'VALIDATION', 'Add one other photo that takes its place.', { field: 'photo_paths' });
  const note = { id, crew_day_id: day.id, booking_id: booking.id, actor_user_id: userId, actor_role: side, kind: NOTE, visible_to: 'operator', data: { path, side, instead: other[0] || null, at: before?.data.at || inMinutes(0), tap: crypto.randomUUID(), look_at: inMinutes(LEFT_MINUTES) } };
  await checkReport(booking, note.data);
  await write(supabaseAdmin.from('CrewDayEvent').upsert([note], { onConflict: 'id' }));
  try {
    await finish(note);
  } catch (err) {
    // A plain no leaves nothing for the clock to do. Another tap for the same photo keeps its own note.
    if (err.status < 500) await write(supabaseAdmin.from('CrewDayEvent').delete().eq('id', id).eq('data->>tap', note.data.tap));
    // It is out of the report by now, and only its file wasn't moved: the clock does it, and a link opened before ends within the hour by itself.
    else if (!inReport(await rowOf(booking.id), path)) logger.warn('crewDay.photo_not_set_aside', { bookingId: booking.id });
    else throw err;
    if (err.status < 500) throw err;
    return;
  }
  await write(supabaseAdmin.from('CrewDayEvent').update({ data: { ...note.data, look_at: inMinutes(AGAIN_MINUTES) } }).eq('id', id).eq('data->>tap', note.data.tap));
}

/** The clock: what a request left half done, and one more look at each. { photos_taken_out }. */
async function run() {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, booking_id, actor_user_id, data').eq('kind', NOTE).lte('data->>look_at', inMinutes(0)).order('data->>look_at').limit(AT_ONCE);
  if (error) throw store.unavailable(NOTE, error);
  let done = 0;
  for (const note of data) {
    /* eslint-disable no-await-in-loop -- one after the other */
    try {
      await finish(note);
      const { look_at: _looked, ...said } = note.data;
      await write(supabaseAdmin.from('CrewDayEvent').update({ data: said }).eq('id', note.id).eq('data->>tap', note.data.tap));
      done += 1;
    } catch (err) {
      if (['LAST_PHOTO', 'PHOTO_GONE'].includes(err.code)) await write(supabaseAdmin.from('CrewDayEvent').delete().eq('id', note.id).eq('data->>tap', note.data.tap));
      else {
        // Leave transient failures for another pass without blocking the next batch of due notes.
        await write(supabaseAdmin.from('CrewDayEvent').update({ data: { ...note.data, look_at: inMinutes(LEFT_MINUTES) } }).eq('id', note.id).eq('data->>tap', note.data.tap).eq('data->>look_at', note.data.look_at));
        logger.warn('crewDay.photo_not_taken_out', { bookingId: note.booking_id, error: err.message });
      }
    }
    /* eslint-enable no-await-in-loop */
  }
  return { photos_taken_out: done };
}

/** For whoever can take one out: { paths, only: those that need another in their place }, or null without a report. */
const view = (b) => { const paths = [...new Set(reportsOf(b).flat())]; return paths.length ? { paths, only: onlyOnes(b) } : null; };

/** For staff alone, what was taken out of these visits: Map of visit id → [{ by, at, photo }], `photo` a link for an hour, or null when there is none now. */
async function forStaff(rows) {
  const { data, error } = await store.inParts(rows.map((b) => b.id), 100, (some) => supabaseAdmin.from('CrewDayEvent').select('booking_id, data, created_at').in('booking_id', some).eq('kind', NOTE).order('created_at').limit(1000));
  if (error) throw store.unavailable(NOTE, error);
  const links = new Map((await photos.signedUrls(data.map((note) => asideOf(note.data.path)))).map((one) => [one.path, one.url]));
  const out = new Map();
  for (const { booking_id: of, data: said } of data) out.set(String(of), [...(out.get(String(of)) || []), { by: said.side === 'operator' ? 'pantopus' : 'crew', at: said.at, photo: links.get(asideOf(said.path)) || null }]);
  return out;
}

module.exports = { NOTE, LINE, takeOut, run, view, forStaff };
