'use strict';

/**
 * "Save to my home": one paid visit put into the home's shared record, only when its payer asks for it, after seeing who
 * will read it. The receipt stays private either way. What is written: the service, the date, what was agreed and the crew;
 * the price only when they tick it. Never photos, notes, tips, a report or access instructions.
 *
 * It takes a confirmed adult, verified in that home, who may read and edit its maintenance record. An age nobody knows isn't an adult's. That is asked first, and again as the
 * last thing before anything is told or kept: whoever lost their place in the home meanwhile reads nothing and leaves nothing.
 *
 * Whatever is no longer so, or can't be read, once it is written: that very row is taken out again, and never an older one.
 *
 * It is saved for the people it was shown for: `shown` stands for everybody who can read it and for the price, and comes back with the save. When either
 * isn't what it was, nothing is kept and the payer looks again. Without it nothing is kept either: nobody could say what its payer had read.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { notEndedYet } = require('../../utils/homeAccessPolicy');
const rules = require('./rules');
const store = require('./store');
const bookings = require('./bookings');

const { CrewDayError } = rules;
const CATEGORY = { gutter_cleaning: 'gutter', leaf_cleanup: 'landscape', roof_moss: 'roof', window_washing: 'cleaning', pressure_washing: 'cleaning' };

/** One record for a visit, however often it is saved. */
function recordId(bookingId) {
  const hex = crypto.createHash('sha256').update(`pantopus:crew-day-home-log:v1:${String(bookingId).toLowerCase()}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function may(homeId, userId, permission) {
  const { data, error } = await supabaseAdmin.rpc('home_record_context', { p_home_id: homeId, p_user_id: userId });
  if (error) throw store.unavailable('home_context', error);
  return data?.allowed === true && data.private !== true && (data.permissions || []).includes(permission);
}

/** The home's people now, with their age band. */
async function peopleOf(homeId) {
  const { data, error } = await supabaseAdmin.from('HomeOccupancy').select('user_id, age_band, verification_status, person:user_id (first_name, name)').eq('home_id', homeId).eq('is_active', true).or(notEndedYet());
  if (error) throw store.unavailable('home_people', error);
  return data;
}

/** An owner who doesn't live there can read the record too, so they are named with the rest. */
async function ownersOf(homeId) {
  const [home, owners] = await Promise.all([
    supabaseAdmin.from('Home').select('owner_id').eq('id', homeId).maybeSingle(),
    supabaseAdmin.from('HomeOwner').select('subject_id').eq('home_id', homeId).eq('subject_type', 'user').eq('owner_status', 'verified'),
  ]);
  if (home.error || owners.error) throw store.unavailable('home_owners', home.error || owners.error);
  const ids = [...new Set([home.data?.owner_id, ...owners.data.map((one) => one.subject_id)].filter(Boolean).map(String))];
  if (!ids.length) return [];
  const { data, error } = await supabaseAdmin.from('User').select('id, first_name, name').in('id', ids);
  if (error) throw store.unavailable('home_owners', error);
  return data.map((person) => ({ user_id: person.id, person }));
}

const NOT_YOURS = 'Only a verified adult who may edit this home\'s record can save to it.';
const NO_AGE = 'Only adults can save to a home\'s record, and we don\'t know your age yet. Add your date of birth in your profile, then try again.';
const TOO_YOUNG = 'Only adults can save to a home\'s record.';
/** Why this account's own date of birth doesn't say 18 or older, or null when it does. That is where a home's age band comes from; a home that never got one has none, and nothing adds it later. */
async function notAdultByBirth(userId) {
  const { data, error } = await supabaseAdmin.from('User').select('date_of_birth').eq('id', userId).maybeSingle();
  if (error) throw store.unavailable('home_age', error);
  const born = data?.date_of_birth ? DateTime.fromISO(String(data.date_of_birth).slice(0, 10)) : null;
  if (!born?.isValid) return NO_AGE;
  return born <= DateTime.now().minus({ years: 18 }) ? null : TOO_YOUNG;
}
/** Why this person may not save to the home's record, as `people` stood when they were read, or null. */
async function whyNot(homeId, userId, people) {
  const me = people.find((one) => String(one.user_id) === String(userId));
  if (!me || me.verification_status !== 'verified' || ['child', 'teen'].includes(me.age_band)) return NOT_YOURS;
  const { data, error } = await supabaseAdmin.rpc('home_record_context', { p_home_id: homeId, p_user_id: userId });
  if (error) throw store.unavailable('home_context', error);
  if (!(data?.allowed === true && data.private !== true && ['maintenance.view', 'maintenance.edit'].every((one) => (data.permissions || []).includes(one)))) return NOT_YOURS;
  // Only a confirmed adult: by the home's own band, or where it has none by this account's date of birth. An age nobody knows isn't enough.
  return me.age_band === 'adult' ? null : notAdultByBirth(userId);
}
/** What an app can help with, by a key: 'age' leads to the profile. Every other reason has none. */
const keyOf = (why) => (why === NO_AGE ? 'age' : null);
const cannot = (why) => ({ can_save: false, why, why_key: keyOf(why), saved: false });
const refusal = (why) => new CrewDayError(403, 'NOT_ALLOWED', why, { why_key: keyOf(why) });
const nowNot = async (homeId, userId) => whyNot(homeId, userId, await peopleOf(homeId));

/** The visit and why it can't be saved, or null when it can. */
async function look(bookingId, who) {
  const { booking, day } = await bookings.householdBooking(bookingId, who);
  if (booking.status !== 'paid') return { booking, day, why: 'You can save a visit once it is paid.' };
  if (!who.userId || !booking.home_id) return { booking, day, why: 'Add this home to your account and verify it to save the visit there.' };
  const people = await peopleOf(booking.home_id);
  const not = await whyNot(booking.home_id, who.userId, people);
  if (not) return { booking, day, why: not };
  return { booking, day, people, why: null };
}

async function entry(booking, day, showPrice) {
  const crew = (await store.crewFacts([day.business_user_id])).get(String(day.business_user_id));
  const service = rules.SERVICES[day.service] || rules.SERVICES.other;
  return { title: service.label, date: booking.service_date, date_text: rules.formatDay(booking.service_date, { long: true }), scope: bookings.detailsLabel(booking), crew: crew?.name || null,
    price_cents: showPrice ? booking.price_cents - booking.refunded_cents : null };
}

/** The visit's record: only the one this person saved, in this home. `other`: its place is taken by a record that isn't, of which nothing is told. */
async function savedRow(booking, userId) {
  const { data, error } = await supabaseAdmin.from('HomeMaintenanceLog').select('id, home_id, created_by').eq('id', recordId(booking.id)).maybeSingle();
  if (error) throw store.unavailable('home_record', error);
  const mine = Boolean(data) && String(data.home_id) === String(booking.home_id) && String(data.created_by) === String(userId);
  return { saved: mine, other: Boolean(data) && !mine };
}

/** Everybody but this person who can read the home's record now: [{ user_id, name }]. */
async function readersOf(homeId, userId, people) {
  const readers = [];
  const known = new Set(people.map((one) => String(one.user_id)));
  for (const one of [...people, ...(await ownersOf(homeId)).filter((owner) => !known.has(String(owner.user_id)))]) {
    // eslint-disable-next-line no-await-in-loop -- a household
    if (String(one.user_id) !== String(userId) && await may(homeId, one.user_id, 'maintenance.view')) readers.push({ user_id: String(one.user_id), name: one.person?.first_name || one.person?.name || 'Someone in your home' });
  }
  return readers;
}
/** What the payer was shown, in two parts that say nothing by themselves: who can read it, and the price. The second counts only when the price is kept. */
function shownFor(booking, readers) {
  const code = (...parts) => crypto.createHash('sha256').update(JSON.stringify(['pantopus:crew-day-home-shown:v1', String(booking.id), String(booking.home_id), ...parts])).digest('hex').slice(0, 24);
  return `${code('readers', readers.map((one) => one.user_id).sort())}.${code('price', booking.price_cents - booking.refunded_cents)}`;
}
/** Whether what is so now is what the payer was shown. The price counts only when it is kept. */
function isShown(now, body) {
  const [is, was] = [String(now).split('.'), String(body.shown).split('.')];
  return was.length === 2 && was[0] === is[0] && (body.show_price !== true || was[1] === is[1]);
}

/** GET /visits/:id/home-save: what would be written and who reads the record now. */
async function preview(bookingId, who) {
  const { booking, day, people, why } = await look(bookingId, who);
  if (why) return cannot(why);
  const found = await readersOf(booking.home_id, who.userId, people);
  const readers = found.map((one) => one.name);
  const [{ saved, other }, it] = await Promise.all([savedRow(booking, who.userId), entry(booking, day, false)]);
  // The last thing before anything is told.
  const not = await nowNot(booking.home_id, who.userId);
  if (not) return cannot(not);
  if (other) return cannot('This visit can\'t be saved to this home.');
  return { can_save: !saved, why: null, why_key: null, saved, entry: it, price_cents: booking.price_cents - booking.refunded_cents, shown: shownFor(booking, found), readers,
    readers_text: `${readers.length ? `${readers.join(', ')} can read it now.` : 'Only you can read it now.'} People who join this home later can too, with the right to see its record.` };
}

const CHANGED = (now) => new CrewDayError(409, 'CHANGED', 'Who can read this, or the price, isn\'t what you saw. Look again before you save.', { preview: now });

const NOT_SHOWN = () => new CrewDayError(409, 'OPEN_AGAIN', 'Open this page again before you save, so that you see who can read it. If that doesn\'t help, update the app.');

/**
 * Takes out what one call wrote, and nothing else: `mark` is the moment that call alone gave its row. An older record, or one that another tap wrote, has another.
 * It is tried a few times, since a row that stays here would be read by whoever it wasn't meant for.
 */
async function undo(booking, who, mark) {
  let failed = null;
  for (let i = 0; i < 3; i += 1) {
    // eslint-disable-next-line no-await-in-loop -- one try after the other
    const { error } = await Promise.resolve(supabaseAdmin.from('HomeMaintenanceLog').delete().eq('id', recordId(booking.id)).eq('home_id', booking.home_id).eq('created_by', who.userId).eq('created_at', mark)).catch((err) => ({ error: err }));
    if (!error) return;
    failed = error;
  }
  logger.error('crewDay.home_save_not_undone', { bookingId: booking.id, error: failed.message });
  throw store.unavailable('home_save_undo', failed);
}
/** The visit as it is saved now, for the people and the price it was shown for, or a refusal. `cents`: the price that was written, null when none was. */
async function mustBeSaved(booking, who, body, cents) {
  const now = await preview(booking.id, who);
  if (now.why) throw refusal(now.why);
  if (!now.saved) throw new CrewDayError(409, 'NOT_SAVED', 'This visit can\'t be saved to this home.');
  if (!isShown(now.shown, body) || (cents !== null && cents !== now.price_cents)) throw CHANGED(null);
  return now;
}

/** POST /visits/:id/home-save { show_price, shown }: once. The price is left out unless it is ticked. */
async function save(bookingId, who, body = {}) {
  const { booking, day, people, why } = await look(bookingId, who);
  if (why) throw refusal(why);
  // Saved already: there is nothing more to write, and nobody new to ask about.
  if ((await savedRow(booking, who.userId)).saved) return preview(bookingId, who);
  if (body.shown === undefined || body.shown === null) throw NOT_SHOWN();
  if (!isShown(shownFor(booking, await readersOf(booking.home_id, who.userId, people)), body)) throw CHANGED(await preview(bookingId, who));
  const it = await entry(booking, day, body.show_price === true);
  const not = await nowNot(booking.home_id, who.userId);
  if (not) throw refusal(not);
  const mark = `${new Date().toISOString().slice(0, -1)}${String(crypto.randomInt(1000)).padStart(3, '0')}Z`;
  try {
    // Once it is written all of it is asked anew (mustBeSaved): that the visit is still paid, who may, who reads it, and the price.
    const { error } = await supabaseAdmin.from('HomeMaintenanceLog').upsert({ id: recordId(booking.id), home_id: booking.home_id, task: `${it.title}: ${it.scope}`.slice(0, 200), performed_at: booking.done_at, performed_by: day.business_user_id, created_at: mark,
      vendor: it.crew, cost: it.price_cents === null ? null : it.price_cents / 100, category: CATEGORY[day.service] || 'generic', notes: null, status: 'completed', recurrence: 'one_time', created_by: who.userId }, { onConflict: 'id', ignoreDuplicates: true });
    // It may be there all the same, with only the answer lost.
    if (error) throw store.unavailable('home_save', error);
    return await mustBeSaved(booking, who, body, it.price_cents);
  } catch (err) {
    // Whatever it was, a refusal or something that couldn't be read: nothing of this call stays.
    await undo(booking, who, mark);
    throw err.code === 'CHANGED' ? CHANGED(await preview(bookingId, who)) : err;
  }
}

module.exports = { preview, save };
