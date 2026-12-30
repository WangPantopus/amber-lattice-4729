'use strict';

/**
 * A photo that somebody left out, or covered a part of, doesn't stay in the private storage (docs/product/crew-day/README.md).
 *
 *  - Only whoever sent a photo can have it deleted. Its name has a sign that only their identity gives again (`signOf`), so nothing is kept
 *    about who sent what. A photo from before has none and stays where it is.
 *  - Leaving out notes it, and the clock deletes it some minutes later, if by then nothing of the visit names it: not its lists, not a case
 *    or an extra, not any record. So a list that is saved a moment later, or an answer still on its way, never loses its photo.
 *  - The answer says only what the name tells: the same whether the photo is there, was deleted before, or never was.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const store = require('./store');
const photos = require('./photos');

const KIND = 'photo_left_out';
const WAIT_MINUTES = 10;
const AT_ONCE = 50;

/** One note for each photo, however often it is left out. */
const noteId = (path) => { const h = crypto.createHash('sha256').update(`${KIND}|${path}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
/** Whoever is sending: an account, or a guest by its visit's private link. */
const senderOf = (booking, { userId = null } = {}) => (userId ? String(userId) : `guest:${booking.id}`);

/** `booking`: read with this person's own right to it. Answers { deleting }: whether this photo is theirs to delete. */
async function leaveOut(day, booking, sender, path, purposes) {
  if (!photos.sentBy(booking, purposes, String(path || ''), sender)) return { deleting: false };
  const { error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: noteId(path), crew_day_id: day.id, booking_id: booking.id, actor_role: 'system', kind: KIND, visible_to: 'operator', data: { path } }], { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw store.unavailable(KIND, error);
  return { deleting: true };
}

/** Whether anything of the visit names this photo, read now: its row whole, and every record of it. */
async function named(bookingId, path) {
  const [row, events] = await Promise.all([supabaseAdmin.from('CrewDayBooking').select('*').eq('id', bookingId).maybeSingle(), store.inParts([bookingId], 1, (some) => supabaseAdmin.from('CrewDayEvent').select('kind, data').in('booking_id', some).neq('kind', KIND).limit(1000))]);
  for (const result of [row, events]) if (result.error) throw store.unavailable(KIND, result.error);
  return JSON.stringify([row.data, events.data]).includes(JSON.stringify(path).slice(1, -1));
}

/** The clock: { photos_deleted, photos_kept }. What can't be read or deleted now waits for the next time. */
async function run(now = Date.now()) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, booking_id, data').eq('kind', KIND).lte('created_at', new Date(now - WAIT_MINUTES * 60000).toISOString()).order('created_at').limit(AT_ONCE);
  if (error) throw store.unavailable(KIND, error);
  const done = { photos_deleted: 0, photos_kept: 0 };
  for (const note of data || []) {
    try {
      /* eslint-disable no-await-in-loop -- one after the other: each is looked for right before */
      const stays = await named(note.booking_id, note.data.path);
      if (!stays) await photos.remove(note.data.path);
      const { error: left } = await supabaseAdmin.from('CrewDayEvent').delete().eq('id', note.id);
      /* eslint-enable no-await-in-loop */
      if (left) throw new Error(left.message);
      done[stays ? 'photos_kept' : 'photos_deleted'] += 1;
    } catch (err) {
      logger.warn('crewDay.photo_not_deleted', { bookingId: note.booking_id, error: err.message });
    }
  }
  return done;
}

module.exports = { KIND, WAIT_MINUTES, senderOf, leaveOut, run };
