'use strict';

/**
 * A photo that somebody left out, or covered a part of, doesn't stay in the private storage (docs/product/crew-day/README.md).
 *
 *  - Only whoever sent a photo can have it deleted. Its name has a sign that only their identity gives again (`signOf`), so nothing is kept
 *    about who sent what. A photo from before has none and stays where it is.
 *  - Leaving out notes it. The clock looks some minutes later whether anything of the visit names it: its lists, a case or an extra, any
 *    record. While something does, it stays, and the clock looks again later. If nothing does, it is marked to go, and from then on no list
 *    may name it any more (`refuseGone`). Only the next time, after one more look, it is deleted. So a list that is saved about then either
 *    keeps its photo or is told that it is gone, and never holds one that isn't there.
 *  - The answer says what the name tells, and whether this visit still uses the photo: the same whether it is there, was deleted before, or
 *    never was.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const store = require('./store');
const photos = require('./photos');

const KIND = 'photo_left_out';
const WAIT_MINUTES = 10;
// Longer than any request takes.
const MARKED_MINUTES = 5;
const AT_ONCE = 50;
// One that stays in use is looked for ever more seldom, and no more after this long.
const [SELDOM_HOURS, GIVE_UP_DAYS] = [24, 180];
const inMinutes = (now, minutes) => new Date(now + minutes * 60000).toISOString();

/** One note for each photo, however often it is left out. */
const noteId = (path) => { const h = crypto.createHash('sha256').update(`${KIND}|${path}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
/** Whoever is sending: an account, or a guest by its visit's private link. */
const senderOf = (booking, { userId = null } = {}) => (userId ? String(userId) : `guest:${booking.id}`);

/** Whoever may have sent it before: an account that saved this visit sent its photos as a guest until then. */
const sendersOf = (booking, sender) => (booking.household_user_id && String(booking.household_user_id) === sender ? [sender, senderOf(booking)] : [sender]);

/** `booking`: read with this person's own right to it. Answers { deleting, in_use }: whether this photo is theirs to delete, and whether the visit still uses it. */
async function leaveOut(day, booking, sender, path, purposes) {
  if (!sendersOf(booking, sender).some((one) => photos.sentBy(booking, purposes, path, one))) return { deleting: false, in_use: false };
  const id = noteId(path);
  const { data: before, error: unread } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('id', id).maybeSingle();
  if (unread) throw store.unavailable(KIND, unread);
  // One that is marked or deleted goes its way.
  if (!before || before.data.look_at) {
    const { error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id, crew_day_id: day.id, booking_id: booking.id, actor_role: 'system', kind: KIND, visible_to: 'operator', data: { path, look_at: inMinutes(Date.now(), WAIT_MINUTES) } }], { onConflict: 'id' });
    if (error) throw store.unavailable(KIND, error);
  }
  return { deleting: true, in_use: await named(booking.id, path) };
}

/**
 * Before any list of photos is saved (routes/crewDays.js): one that is going or gone can't be named any more, and none is named that couldn't be checked.
 *  - Stopping work never waits for a photo. It goes through without those, and its answer says so (`leftOutText`).
 *  - Everything else hears 503 while nobody can check. A finished report from a phone's queue stays there and is sent again by itself: both phones do that
 *    with every answer from 500 on, however late it is by then.
 */
async function refuseGone(req, res, next) {
  const paths = Array.isArray(req.body?.photo_paths) ? [...new Set(req.body.photo_paths.map(String))].slice(0, 20) : [];
  if (!paths.length) return next();
  const stopping = /\/stop\/?$/.test(req.path);
  const without = (gone, why) => { req.photosLeftOut = why; req.body.photo_paths = paths.filter((path) => !gone.includes(path)); return next(); };
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').in('id', paths.map(noteId)).eq('kind', KIND);
  if (error) return stopping ? without(paths, 'unchecked') : res.status(503).json({ error: "We couldn't check your photos just now, so nothing was sent. Please try again.", code: 'UNAVAILABLE' });
  const gone = data.filter((note) => !note.data.look_at).map((note) => note.data.path);
  if (!gone.length) return next();
  return stopping ? without(gone, 'gone') : res.status(409).json({ error: 'One of these photos was left out before and is deleted. Take it off, add it again, and send this once more.', code: 'PHOTO_GONE' });
}
/** What a crew reads when its stop went through without some of its photos. `started`: it can still say what was done, with photos. */
const leftOutText = (why, started) => `${why === 'gone' ? 'A photo that was left out before is deleted, so it didn\'t go along.' : 'We couldn\'t check your photos just now, so they didn\'t go along.'} ${started ? 'You can add photos when you say what was done here.' : 'Keep your photos in case Pantopus support asks for them.'}`;

/** Whether anything of the visit names this photo, read now: its row whole, and every record of it. */
async function named(bookingId, path) {
  const [row, events] = await Promise.all([supabaseAdmin.from('CrewDayBooking').select('*').eq('id', bookingId).maybeSingle(), store.inParts([bookingId], 1, (some) => supabaseAdmin.from('CrewDayEvent').select('kind, data').in('booking_id', some).neq('kind', KIND).limit(1000))]);
  for (const result of [row, events]) if (result.error) throw store.unavailable(KIND, result.error);
  return JSON.stringify([row.data, events.data]).includes(JSON.stringify(path).slice(1, -1));
}

const keep = async (note, data) => { const { error } = await supabaseAdmin.from('CrewDayEvent').update({ data }).eq('id', note.id); if (error) throw new Error(error.message); };
/** One photo's turn: 'deleted', 'marked' or 'kept'. */
async function turn(note, now) {
  const { path, going } = note.data;
  if (await named(note.booking_id, path)) {
    const age = now - Date.parse(note.created_at);
    // It is somebody's photo in a record for good by now: nothing to look for any more, and it may be named.
    if (age > GIVE_UP_DAYS * 86400000) { const { error } = await supabaseAdmin.from('CrewDayEvent').delete().eq('id', note.id); if (error) throw new Error(error.message); return 'kept'; }
    await keep(note, { path, look_at: inMinutes(now, Math.min(SELDOM_HOURS * 60, Math.max(WAIT_MINUTES, age / 60000))) });
    return 'kept';
  }
  // The mark first, the deletion the next time: whoever was saving a list right now is through by then, and is found.
  if (!going) { await keep(note, { path, going: inMinutes(now, 0) }); return 'marked'; }
  await photos.remove(path);
  await keep(note, { path, gone: inMinutes(now, 0) });
  return 'deleted';
}
/** The clock: { photos_deleted, photos_marked, photos_kept }. What can't be read or deleted now waits for the next time. */
async function run(now = Date.now()) {
  const notes = () => supabaseAdmin.from('CrewDayEvent').select('id, booking_id, data, created_at').eq('kind', KIND).limit(AT_ONCE);
  const [marked, due] = await Promise.all([notes().lte('data->>going', inMinutes(now, -MARKED_MINUTES)).order('data->>going'), notes().lte('data->>look_at', inMinutes(now, 0)).order('data->>look_at')]);
  for (const result of [marked, due]) if (result.error) throw store.unavailable(KIND, result.error);
  const done = { photos_deleted: 0, photos_marked: 0, photos_kept: 0 };
  for (const note of [...marked.data, ...due.data]) {
    try {
      done[`photos_${await turn(note, now)}`] += 1; // eslint-disable-line no-await-in-loop -- one after the other: each is looked for right before
    } catch (err) {
      logger.warn('crewDay.photo_not_deleted', { bookingId: note.booking_id, error: err.message });
    }
  }
  return done;
}

module.exports = { KIND, noteId, WAIT_MINUTES, MARKED_MINUTES, senderOf, leaveOut, refuseGone, leftOutText, run };
