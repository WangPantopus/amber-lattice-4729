'use strict';

/**
 * The access instructions of a visit (a gate code, where the key lies), kept a second time sealed (../dispatch/sealing.js, crew_day_access).
 *
 *  - Whoever writes or clears `access_note` writes or clears `access_note_sealed` in the same update (`withSealed`), so that the two can't come apart.
 *  - In this first step everybody still reads the readable one. A sealed copy beside an empty one was left by an older server and says nothing: it goes.
 *  - Without the key the readable one is saved alone, and the log says so once for staff: the clock makes the copy when the key is there (`upkeep`). Refusing belongs to the second step, when the readable one goes.
 *  - The words are in no log, no error and no address of a request.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const seals = require('../dispatch/sealing').forPurpose('crew_day_access');
const store = require('./store');
const logger = require('../../utils/logger');

const NONE = { access_note: null, access_note_sealed: null };

let said = false;
/** Whether copies can be made here. Where they can't, staff read it in the log, once until the key is there again. */
function hasKey() {
  const there = seals.configured();
  if (!there && !said) logger.error('crewDay.access_key_missing', { key: seals.keysHere().name, state: seals.keysHere().now });
  said = !there;
  return there;
}

/** The fields of an update, and the sealed copy where they name the instructions. */
function withSealed(fields, bookingId) {
  if (!Object.hasOwn(fields, 'access_note')) return fields;
  if (!fields.access_note) return { ...fields, ...NONE };
  // Never the copy of what stood there before.
  if (!hasKey()) return { ...fields, access_note_sealed: null };
  return { ...fields, access_note_sealed: seals.seal(fields.access_note, bookingId) };
}

const PAGE = 200;
/**
 * The clock's: instructions without a copy, or with one that says something else, get theirs; a copy that stayed alone goes. Answers counts only. Each is changed only while it is as it was read,
 * and that is told by the time of its last change: the words themselves would stand in the address of the request.
 */
async function upkeep() {
  const found = { notes_sealed: 0, notes_differed: 0, notes_left_behind: 0 };
  for (let after = null; ;) {
    /* eslint-disable no-await-in-loop -- page after page, the few visits that have instructions */
    let query = supabaseAdmin.from('CrewDayBooking').select('id, access_note, access_note_sealed, updated_at').or('access_note.not.is.null,access_note_sealed.not.is.null');
    if (after) query = query.gt('id', after);
    const { data, error } = await query.order('id').limit(PAGE);
    if (error) throw store.unavailable('access_notes', error);
    for (const row of data) {
      const copy = row.access_note_sealed;
      if (row.access_note ? copy && seals.open(copy, row.id) === row.access_note : !copy) continue;
      if (row.access_note && !hasKey()) continue;
      const { data: put, error: failed } = await supabaseAdmin.from('CrewDayBooking').update({ access_note_sealed: row.access_note ? seals.seal(row.access_note, row.id) : null }).eq('id', row.id).eq('updated_at', row.updated_at).select('id');
      if (failed) throw store.unavailable('access_note_copy', failed);
      if (put.length) found[!row.access_note ? 'notes_left_behind' : copy ? 'notes_differed' : 'notes_sealed'] += 1;
    }
    /* eslint-enable no-await-in-loop */
    if (data.length < PAGE) return found;
    after = data[data.length - 1].id;
  }
}

module.exports = { withSealed, upkeep, NONE };
