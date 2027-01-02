'use strict';

// ============================================================
// Where a business's booking happens (Wave C): at the business, whose public address is read each time it is shown, so
// a move follows; or at the customer's, whose address is for that customer, whoever runs the business's bookings and
// whoever goes to that one. It is never in a push, an email, a chat or an answer anyone else can open. Personal
// and Home bookings are none of this.
// ============================================================

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { toPublicBusinessLocation } = require('../businessAddressService');
const { readAllRows, readByIds } = require('../businessMoney/shared');
const { hasOpenTimes } = require('./businessHours');
const { chosenOf, withNames } = require('./addOns');
const { schedulingOn } = require('./schedulingShared');

const WHERE_OF_MODE = { in_person: 'business', ask: 'customer' };
const MODE_OF_WHERE = { business: 'in_person', customer: 'ask' };
// Locations nobody comes to.
const NOT_VISITED = new Set(['service_area_only', 'mailing_only']);
const THEY_COME = 'They come to you';
const AT_THEIRS = "At the customer's";
const MIN_ADDRESS = 5;
const MAX_ADDRESS = 300;

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const joined = (...parts) => parts.map((p) => String(p || '').trim()).filter(Boolean).join(', ');

/** Where a business's event type or booking happens: 'business', 'customer', or null (by phone or video; not a business's). */
function whereOf(row) {
  return row?.owner_type === 'business' ? WHERE_OF_MODE[row.location_mode] || null : null;
}

// ── The customer's address ───────────────────────────────────

/**
 * The address to save with a booking done at the customer's, on one line; null when it isn't done there.
 * Checked here and not by Joi, whose refusals are logged with what was typed.
 * @param {boolean} [required]  false for a booking the business makes itself, which may not know it yet
 */
function customerAddress(eventType, typed, { required = true } = {}) {
  if (whereOf(eventType) !== 'customer') return null;
  const address = String(typed || '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (!address && !required) return null;
  if (address.length < MIN_ADDRESS) throw fail(422, 'ADDRESS_REQUIRED', 'Add the address they should come to.');
  if (address.length > MAX_ADDRESS) throw fail(422, 'ADDRESS_TOO_LONG', `Keep the address under ${MAX_ADDRESS} characters.`);
  return address;
}

const isCustomer = (booking, viewerId) => Boolean(viewerId) && String(booking.invitee_user_id) === String(viewerId);

/** The booking as anyone but its business may read it: the customer's address only for that customer, signed in. */
function withoutAddress(booking, viewerId) {
  return whereOf(booking) === 'customer' && !isCustomer(booking, viewerId) ? { ...booking, location_detail: null } : booking;
}

/**
 * A business's bookings as one of its team may read them: a customer's address only for those who run its bookings, and
 * for whoever goes to that one: the person it is assigned to, and the co-hosts, whose time its copies hold. One read, and
 * only for someone who may not see them all; when it fails, they don't.
 * @param {boolean} runsBookings  has the 'edit' level (schedulingShared.canManageOwner)
 */
async function forTeam(bookings, viewerId, runsBookings) {
  if (runsBookings) return bookings;
  const kept = (b) => !b.location_detail || withoutAddress(b, viewerId) === b || String(b.host_user_id) === String(viewerId);
  const others = bookings.filter((b) => !kept(b)).map((b) => b.id);
  const copies = await readByIds(others, (ids) => supabaseAdmin.from('Booking').select('cohost_of_booking_id')
    .eq('host_user_id', viewerId).in('cohost_of_booking_id', ids)).catch(unread);
  const going = new Set(copies.map((c) => c.cohost_of_booking_id));
  return bookings.map((b) => (kept(b) || going.has(b.id) ? b : withoutAddress(b, viewerId)));
}

/**
 * Someone is deleting their account: their address goes from every booking the account made that is done at theirs, past
 * and coming, and from the copies that hold a co-host's time. A guest's booking, or one the business typed in, that only
 * carries the same email isn't the account's: it goes on, and the business has to know where to come. For before
 * the account goes: the bookings stop naming it then. Throws when it can't; doing it again is harmless.
 * @returns {Promise<{ count: number, restore: () => Promise<void> }>} count: how many bookings were theirs. restore: for
 *   when the account stays after all (its deletion failed further on): puts back the addresses this call cleared, on
 *   the bookings that still have none, so a business's coming visits keep where to go. They are kept only in memory.
 */
async function forgetAddresses(userId) {
  const rows = await readAllRows((from, to) => supabaseAdmin.from('Booking').select('id, location_detail', { count: 'exact' })
    .eq('owner_type', 'business').eq('location_mode', MODE_OF_WHERE.customer).eq('invitee_user_id', userId).order('id').range(from, to));
  const ids = rows.map((b) => b.id);
  const clear = (column) => readByIds(ids, (some) => supabaseAdmin.from('Booking')
    .update({ location_detail: null, updated_at: new Date().toISOString() }).in(column, some).not('location_detail', 'is', null));
  await Promise.all([clear('id'), clear('cohost_of_booking_id')]);
  const had = rows.filter((b) => b.location_detail);
  const restore = async () => {
    // Each booking by itself: one that can't be written doesn't leave the ones after it without their address.
    const failed = [];
    for (const b of had) {
      for (const column of ['id', 'cohost_of_booking_id']) {
        const { error } = await supabaseAdmin.from('Booking').update({ location_detail: b.location_detail, updated_at: new Date().toISOString() })
          .eq(column, b.id).eq('location_mode', MODE_OF_WHERE.customer).is('location_detail', null);
        if (error) failed.push(b.id);
      }
    }
    if (failed.length) throw new Error(`${new Set(failed).size} of ${had.length} bookings didn't get their address back`);
  };
  return { count: ids.length, restore };
}

// ── The business's address ───────────────────────────────────

/** Businesses by id: each one's name and the locations customers could come to. */
async function readBusinesses(ids) {
  const [users, locations] = await Promise.all([
    readByIds(ids, (some) => supabaseAdmin.from('User').select('id, name').in('id', some)),
    readByIds(ids, (some) => supabaseAdmin.from('BusinessLocation')
      .select('id, business_user_id, address, address2, city, state, zipcode, location_type, show_exact_location, hours:BusinessHours(open_time, close_time, is_closed)')
      .in('business_user_id', some).eq('is_active', true)
      .order('is_primary', { ascending: false }).order('sort_order', { ascending: true }).order('created_at', { ascending: true })),
  ]);
  return new Map(users.map((u) => [u.id, { name: u.name, locations: locations.filter((l) => l.business_user_id === u.id) }]));
}

/** The place customers come to, as the public may see it: the one asked for, or the one it is booked by; null when there is none. */
function placeOf(business, locationId) {
  const visited = business.locations.filter((l) => !NOT_VISITED.has(l.location_type));
  const asked = business.locations.find((l) => l.id === locationId);
  const location = asked ? visited.find((l) => l === asked) : visited.find(hasOpenTimes) || visited[0];
  if (!location) return null;
  const pub = toPublicBusinessLocation(location);
  return { street: joined(pub.address, pub.address2), city: pub.city, region: [pub.state, pub.zipcode].filter(Boolean).join(' ') };
}

/**
 * Says where each of these rows (event types or bookings) is when it's at the business: one read for all of them, and
 * none when none is. Never throws; what couldn't be read isn't said.
 * @returns {Promise<(row: object, locationId: string|null) => { text: string, calendar: string }|null>}
 */
async function placesFor(rows) {
  const ids = schedulingOn() ? rows.filter((r) => whereOf(r) === 'business' && !r.location_detail).map((r) => r.owner_id) : [];
  let businesses = new Map();
  try {
    if (ids.length) businesses = await readBusinesses(ids);
  } catch (err) {
    logger.warn('bookingPlace.read_failed', { error: err.message });
  }
  return (row, locationId) => {
    if (whereOf(row) !== 'business') return null;
    // A place the business wrote itself, in Scheduling.
    if (row.location_detail) return { text: row.location_detail, calendar: row.location_detail };
    return atBusiness(businesses.get(row.owner_id), locationId);
  };
}

function atBusiness(business, locationId) {
  const name = business?.name;
  if (!name) return null;
  const place = placeOf(business, locationId);
  return { text: `At ${joined(name, place?.street, place?.city)}`, calendar: joined(name, place?.street, place?.city, place?.region) };
}

// ── What is said ─────────────────────────────────────────────

/** What a customer reads before booking one of a business's event types, and whether it needs their address. */
function eventTypeWhere(eventType, places) {
  const theirs = whereOf(eventType) === 'customer';
  return { where_text: theirs ? THEY_COME : places(eventType, eventType.location_id)?.text || null, address_needed: theirs };
}

/**
 * One line saying where a business's booking is; null when there's nothing to say.
 * @param {'business'|'customer'|'anyone'} viewer  'customer': the one who booked it, signed in. 'business': one of its
 *   team, with the booking as forTeam answered it
 */
function bookingWhere(booking, eventType, places, viewer) {
  if (whereOf(booking) !== 'customer') return places(booking, eventType?.location_id)?.text || null;
  if (viewer !== 'anyone' && booking.location_detail) return `At ${booking.location_detail}`;
  return viewer === 'business' ? AT_THEIRS : THEY_COME;
}

/** One booking's line, for whoever is signed in (or nobody) and isn't its business. */
async function whereTextFor(booking, eventType, viewerId) {
  return bookingWhere(booking, eventType, await placesFor([booking]), isCustomer(booking, viewerId) ? 'customer' : 'anyone');
}

/** What a booking is called: a visit booked from a quote by that quote's title, kept on it; any other by its service, and what was added to it. */
const serviceNameOf = (booking, eventType) => booking.policy_snapshot?.title || withNames(eventType?.name, chosenOf(booking)) || null;

/**
 * A list of bookings, each of a business's with what it is and where (`service_name`, `where_text`); for customers also
 * who with. One round of reads, however many. Never throws: what couldn't be read is null. For the team, pass the bookings
 * forTeam answered.
 * @param {{ viewer: 'business'|'customer', viewerId?: string }} who
 * @returns {Promise<Map<string, { service_name: string|null, where_text: string|null, with_name?: string|null }>>}
 */
async function describeBookings(bookings, { viewer, viewerId }) {
  const rows = (bookings || []).filter((b) => b.owner_type === 'business');
  const asCustomer = viewer === 'customer';
  const [types, places, names] = await Promise.all([
    readByIds(rows.map((b) => b.event_type_id), (ids) => supabaseAdmin.from('EventType').select('id, name, location_id').in('id', ids)).catch(unread),
    placesFor(rows),
    asCustomer ? readByIds(rows.map((b) => b.owner_id), (ids) => supabaseAdmin.from('User').select('id, name').in('id', ids)).catch(unread) : [],
  ]);
  const typeOf = new Map(types.map((t) => [t.id, t]));
  const nameOf = new Map(names.map((u) => [u.id, u.name]));
  return new Map(rows.map((b) => {
    const type = typeOf.get(b.event_type_id);
    const who = !asCustomer ? 'business' : isCustomer(b, viewerId) ? 'customer' : 'anyone';
    return [b.id, {
      service_name: serviceNameOf(b, type),
      // What they added, without prices: those are in its money, for whoever may read that.
      ...(chosenOf(b).length ? { add_ons: chosenOf(b).map(({ name, minutes }) => ({ name, minutes })) } : {}),
      where_text: bookingWhere(b, type, places, who),
      ...(asCustomer ? { with_name: nameOf.get(b.owner_id) || null } : {}),
    }];
  }));
}

function unread(err) {
  logger.warn('bookingPlace.read_failed', { error: err.message });
  return [];
}

/** Where a booking is, for what is sent outside Pantopus to its guest: the email's line, and the calendar invite's place. */
async function placeForGuest(booking, eventType) {
  const where = whereOf(booking);
  if (where === 'customer') return { text: THEY_COME, calendar: '' };
  const place = where ? (await placesFor([booking]))(booking, eventType?.location_id) : null;
  return place || { text: booking.location_detail || null, calendar: booking.location_detail || '' };
}

/** The same line for the business's own people, by email. */
const placeForHost = (booking) => (whereOf(booking) === 'customer' ? AT_THEIRS : booking.location_detail || null);

// ── The business moved ───────────────────────────────────────

const publicPlace = (location) => {
  const pub = NOT_VISITED.has(location?.location_type) || location?.is_active === false ? null : toPublicBusinessLocation(location);
  return pub ? joined(pub.address, pub.address2, pub.city) : '';
};

/**
 * A business changed the address customers come to: everyone with a booking there still to come is told, with a new
 * calendar entry, since the place on a booking follows the business. `before` and `after`: the BusinessLocation row.
 * Not a change nobody may see (a hidden address), a place that isn't visited, nor one the business wrote on the booking
 * itself. Runs after the change was saved and never throws. Answers how many bookings were told.
 */
async function tellOfNewAddress(businessId, before, after) {
  try {
    const now = publicPlace(after);
    if (!schedulingOn() || !now || now === publicPlace(before)) return 0;
    const rows = await readAllRows((from, to) => supabaseAdmin.from('Booking').select('*').eq('owner_type', 'business').eq('owner_id', businessId)
      .eq('location_mode', 'in_person').in('status', ['confirmed', 'pending']).is('location_detail', null)
      .gt('start_at', new Date().toISOString()).order('id').range(from, to));
    if (!rows.length) return 0;
    const types = new Map((await readByIds([...new Set(rows.map((r) => r.event_type_id).filter(Boolean))], (some) => supabaseAdmin.from('EventType')
      .select('*').in('id', some))).map((type) => [type.id, type]));
    const places = await placesFor(rows);
    let told = 0;
    for (const row of rows) {
      const eventType = types.get(row.event_type_id) || null;
      if (!places(row, eventType?.location_id)?.text.endsWith(now)) continue;
      const { data } = await supabaseAdmin.from('Booking').update({ ics_sequence: (row.ics_sequence || 0) + 1 }).eq('id', row.id).select('*').maybeSingle();
      await require('./bookingNotifyService').notifyBookingEvent({ booking: data || row, eventType, kind: 'place_changed', by: 'business' });
      told += 1;
    }
    return told;
  } catch (err) {
    logger.warn('bookingPlace.new_address_not_told', { businessId, error: err.message });
    return 0;
  }
}

// ── The business's choice ────────────────────────────────────

/**
 * Where a business can do a service, as its "Book online" sheet draws it, and where one starts: at the customer's for a
 * business that comes to people, or has no street they may see.
 */
async function whereChoices(businessId, locationId) {
  const [businesses, { data: profile, error }] = await Promise.all([
    readBusinesses([businessId]),
    supabaseAdmin.from('BusinessProfile').select('business_type').eq('business_user_id', businessId).maybeSingle(),
  ]);
  if (error) throw error;
  const [business] = businesses.values();
  const place = business ? placeOf(business, locationId) : null;
  const seen = joined(place?.street, place?.city);
  const choices = [
    {
      key: 'business', label: 'At your business',
      detail: !place ? 'Customers come to you' : place.street ? seen : place.city ? `Customers see ${place.city}, not your street` : "Customers don't see your street",
      available: Boolean(place), why_not: place ? null : "Add your business's address first.",
    },
    { key: 'customer', label: "At the customer's", detail: 'They add their address when they book', available: true, why_not: null },
  ];
  return { choices, starts: profile?.business_type === 'home_service' || !place?.street ? 'customer' : 'business' };
}

module.exports = {
  tellOfNewAddress,
  MODE_OF_WHERE, whereOf, customerAddress, withoutAddress, forTeam, forgetAddresses, placesFor, eventTypeWhere, bookingWhere, whereTextFor,
  serviceNameOf, describeBookings, placeForGuest, placeForHost, whereChoices,
};
