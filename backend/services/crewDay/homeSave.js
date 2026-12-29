'use strict';

/**
 * "Save to my home": one paid visit put into the home's shared record, only when its payer asks for it, after seeing who
 * will read it. The receipt stays private either way. What is written: the service, the date, what was agreed and the crew;
 * the price only when they tick it. Never photos, notes, tips, a report or access instructions.
 *
 * It takes a verified adult of that home who may edit its maintenance record, asked again at the moment of saving.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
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

/** The visit and why it can't be saved, or null when it can. */
async function look(bookingId, who) {
  const { booking, day } = await bookings.householdBooking(bookingId, who);
  if (booking.status !== 'paid') return { booking, day, why: 'You can save a visit once it is paid.' };
  if (!who.userId || !booking.home_id) return { booking, day, why: 'Add this home to your account and verify it to save the visit there.' };
  const people = await peopleOf(booking.home_id);
  const me = people.find((one) => String(one.user_id) === String(who.userId));
  if (!me || me.verification_status !== 'verified' || ['child', 'teen'].includes(me.age_band) || !await may(booking.home_id, who.userId, 'maintenance.edit')) {
    return { booking, day, why: 'Only a verified adult who may edit this home\'s record can save to it.' };
  }
  return { booking, day, people, why: null };
}

async function entry(booking, day, showPrice) {
  const crew = (await store.crewFacts([day.business_user_id])).get(String(day.business_user_id));
  const service = rules.SERVICES[day.service] || rules.SERVICES.other;
  return { title: service.label, date: booking.service_date, date_text: rules.formatDay(booking.service_date, { long: true }), scope: bookings.detailsLabel(booking), crew: crew?.name || null,
    price_cents: showPrice ? booking.price_cents - booking.refunded_cents : null };
}

async function savedRow(bookingId) {
  const { data, error } = await supabaseAdmin.from('HomeMaintenanceLog').select('id, cost').eq('id', recordId(bookingId)).maybeSingle();
  if (error) throw store.unavailable('home_record', error);
  return data;
}

/** GET /visits/:id/home-save: what would be written and who reads the record now. */
async function preview(bookingId, who) {
  const { booking, day, people, why } = await look(bookingId, who);
  if (why) return { can_save: false, why, saved: false };
  const readers = [];
  const known = new Set(people.map((one) => String(one.user_id)));
  for (const one of [...people, ...(await ownersOf(booking.home_id)).filter((owner) => !known.has(String(owner.user_id)))]) {
    // eslint-disable-next-line no-await-in-loop -- a household
    if (String(one.user_id) !== String(who.userId) && await may(booking.home_id, one.user_id, 'maintenance.view')) readers.push(one.person?.first_name || one.person?.name || 'Someone in your home');
  }
  const saved = await savedRow(booking.id);
  return { can_save: !saved, why: null, saved: Boolean(saved), entry: await entry(booking, day, false), price_cents: booking.price_cents - booking.refunded_cents, readers,
    readers_text: `${readers.length ? `${readers.join(', ')} can read it now.` : 'Only you can read it now.'} People who join this home later can too, with the right to see its record.` };
}

/** POST /visits/:id/home-save { show_price }: once. The price is left out unless it is ticked. */
async function save(bookingId, who, body = {}) {
  const { booking, day, why } = await look(bookingId, who);
  if (why) throw new CrewDayError(403, 'NOT_ALLOWED', why);
  const it = await entry(booking, day, body.show_price === true);
  const { error } = await supabaseAdmin.from('HomeMaintenanceLog').upsert({ id: recordId(booking.id), home_id: booking.home_id, task: `${it.title}: ${it.scope}`.slice(0, 200), performed_at: booking.done_at, performed_by: day.business_user_id,
    vendor: it.crew, cost: it.price_cents === null ? null : it.price_cents / 100, category: CATEGORY[day.service] || 'generic', notes: null, status: 'completed', recurrence: 'one_time', created_by: who.userId }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw store.unavailable('home_save', error);
  return { ...await preview(booking.id, who) };
}

module.exports = { preview, save };
