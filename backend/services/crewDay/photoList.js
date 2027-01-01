'use strict';

/**
 * Stored photos that nothing names, for staff (docs/product/crew-day/README.md): the answer to the upload got lost, or it came after the report was sent.
 *
 *  - The clock looks once a day through the private storage and keeps what it found as one record. It lists and counts. It deletes nothing.
 *  - Only photos older than a week: a phone without a connection may still send its report with them.
 *  - Named means: the visit's row, whole, or any record of it has the path. A note that somebody left a photo out or took it out doesn't count.
 *  - Staff read which visit it belongs to, what it was sent for and since when. Never the picture, nor its path.
 *  - What can't be read is never a zero: then there is no new record, and the page says how old the last one is.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const photos = require('./photos');
const rules = require('./rules');
const store = require('./store');

const KEPT = 'photos_not_named';
const OLDER_DAYS = 7;
// The list stays short. A partial scan gives only a lower bound, never a confirmed zero.
const [SHOWN, FOLDERS, AT_ONCE] = [50, 20000, 5];
const countFor = (whole, found) => (whole || found > 0 ? found : null);
const ZONE = 'America/Los_Angeles';
const NOTES = ['photo_left_out', 'photo_taken_out'];
const SENT_FOR = { done: 'The finished work', answer: 'An answer from the crew, or a stop', extra: 'More work', request: 'A price', problem: 'A report from the home' };
const isId = (text) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text);
const idOf = (date) => { const h = crypto.createHash('sha256').update(`${KEPT}|${date}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/** Each of these, a few at a time. */
async function each(list, work) {
  const left = [...list];
  const out = [];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (left.length) out.push(...await work(left.shift())); })); // eslint-disable-line no-await-in-loop
  return out;
}

/** Every photo older than a week, by the storage's own time: { files: [{ path, day_id, booking_id, at }], whole }. */
async function stored(before) {
  const days = (await photos.inFolder('crew-day')).filter((one) => !one.id).map((one) => one.name);
  let folders = days.length;
  let whole = true;
  const visits = await each(days, async (day) => (await photos.inFolder(`crew-day/${day}`)).filter((one) => !one.id).map((one) => [day, one.name]));
  const read = visits.filter(() => { folders += 1; if (folders > FOLDERS) whole = false; return folders <= FOLDERS; });
  const files = await each(read, async ([day, visit]) => (await photos.inFolder(`crew-day/${day}/${visit}`)).filter((one) => one.id && Date.parse(one.created_at) < before)
    .map((one) => ({ path: `crew-day/${day}/${visit}/${one.name}`, day_id: day, booking_id: visit, at: one.created_at })));
  // One with this name was taken out of a report on purpose and is kept.
  return { files: files.filter((one) => !/\/out-[^/]+$/.test(one.path)), whole };
}

/** Those of them that nothing of their visit names. */
async function notNamed(files) {
  const ids = [...new Set(files.map((one) => one.booking_id).filter(isId))];
  const [rows, events] = await Promise.all([
    store.inParts(ids, 100, (some) => supabaseAdmin.from('CrewDayBooking').select('*').in('id', some)),
    store.inParts(ids, 100, (some) => supabaseAdmin.from('CrewDayEvent').select('booking_id, data').in('booking_id', some).not('kind', 'in', `(${NOTES.join(',')})`)),
  ]);
  for (const result of [rows, events]) if (result.error) throw store.unavailable(KEPT, result.error);
  const said = new Map();
  for (const [id, what] of [...rows.data.map((row) => [row.id, row]), ...events.data.map((event) => [event.booking_id, event.data])]) said.set(String(id), `${said.get(String(id)) || ''}\n${JSON.stringify(what)}`);
  return files.filter((one) => !(said.get(one.booking_id) || '').includes(one.path));
}

const last = async () => {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data, created_at').eq('kind', KEPT).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable(KEPT, error);
  return data;
};

/** The clock: once a day by itself, however often it is called. { photos_not_named }. */
async function daily(now = Date.now()) {
  const date = rules.todayIn(ZONE, new Date(now));
  if ((await last())?.data.date === date) return {};
  const { data: day, error } = await supabaseAdmin.from('CrewDay').select('id').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable(KEPT, error);
  if (!day) return {};
  const { files, whole } = await stored(now - OLDER_DAYS * 86400000);
  const found = (await notNamed(files)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const list = found.slice(0, SHOWN).map((one) => ({ day_id: one.day_id, booking_id: one.booking_id, sent_for: one.path.split('/').pop().split('-')[0], at: one.at }));
  const count = countFor(whole, found.length);
  const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: idOf(date), crew_day_id: day.id, actor_role: 'system', kind: KEPT, visible_to: 'operator', data: { date, count, looked_at: files.length, whole, list } }], { onConflict: 'id', ignoreDuplicates: true });
  if (unsaved) throw store.unavailable(KEPT, unsaved);
  return { photos_not_named: count };
}

/** For staff: { count, text, checked_at, photos: [{ crew_day_id, booking_id, title, sent_for, since }] }. `count` null: unchecked or no matches in a partial scan. */
async function page() {
  const kept = await last();
  if (!kept) return { count: null, text: 'Nobody has looked for unused photos yet.', checked_at: null, photos: [] };
  const { whole, list } = kept.data;
  // Older records can have zero even though the folder limit stopped the scan.
  const count = countFor(whole, kept.data.count);
  const days = await store.daysById(list.map((one) => one.day_id).filter(isId));
  const looked = `Looked on ${rules.formatDeadline(kept.created_at, ZONE)}.${!whole && count ? ' There were too many to look at them all.' : ''}`;
  const empty = whole ? `No unused photo is older than ${OLDER_DAYS} days.` : `Only some folders were checked. We don’t know how many unused photos are older than ${OLDER_DAYS} days.`;
  const what = count ? `${whole ? '' : 'At least '}${count} stored ${count === 1 ? 'photo is' : 'photos are'} in no report, price or message, for more than ${OLDER_DAYS} days. Nothing deletes ${count === 1 ? 'it' : 'them'}.` : empty;
  return { count, text: `${what} ${looked}`, checked_at: kept.created_at, photos: list.map((one) => ({ crew_day_id: one.day_id, booking_id: one.booking_id, title: days.get(String(one.day_id))?.title || null, sent_for: SENT_FOR[one.sent_for] || null, since: rules.formatDeadline(one.at, ZONE) })) };
}

module.exports = { KEPT, daily, page };
