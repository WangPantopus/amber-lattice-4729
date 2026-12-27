'use strict';

// ============================================================
// An accepted quote that names a time, on the business's calendar (Wave C). Quotes call bookQuoteVisit when one is
// accepted; whether the visit fits never decides whether an accepted quote stands. A quote with a deposit has its time
// held before the deposit is taken (holdQuoteVisit): with the time gone, nothing is charged.
// ============================================================

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { businessTimeZone, payerShortName } = require('../businessMoney/shared');
const { loadChatPeople } = require('../chatPeople');
const { uuidFrom } = require('../businessMoney/invoicePayments');
const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
const availability = require('./availabilityService');
const notify = require('./bookingNotifyService');
const { ensurePage, uniqueViolation } = require('./bookingPages');
const { MODE_OF_WHERE, whereChoices } = require('./bookingPlace');
const { BOOKINGS_PERMISSION, heldForDeposit, ownerColumns, schedulingOn } = require('./schedulingShared');

const { FALLBACK_TIME_ZONE } = require('../mailDelivery');

const DEFAULT_MINUTES = 60;
/** The booking that is this quote's visit: one id for a quote, whoever books it and however often. */
const visitIdOf = (quoteId) => uuidFrom(`quote-visit:${quoteId}`);
// Every booking books something: a visit whose quote named no bookable service books this, which nobody else can.
const VISIT_SLUG = 'quoted-visit';
const isVisitType = (eventType) => eventType.slug === VISIT_SLUG && eventType.visibility === 'secret';

const overlaps = (error) => error.code === '23P01';
// The service's own limits (a full day, a full class) don't turn away a visit the business itself agreed to.
const limited = (error) => /DAILY_CAP_REACHED|GROUP_SLOT_FULL/.test(error.message || '');

/** What the visit is booked as: the quote's service, and the business's own kind for visits. */
async function visitTypes(quote) {
  const businessId = quote.business_user_id;
  const { data: own, error } = await supabaseAdmin.from('EventType').select('*').eq('owner_type', 'business').eq('owner_id', businessId)
    .or(`slug.eq.${VISIT_SLUG}${quote.catalog_item_id ? `,catalog_item_id.eq.${quote.catalog_item_id}` : ''}`).order('is_active', { ascending: false });
  if (error) throw error;
  const service = (own || []).find((t) => quote.catalog_item_id && t.catalog_item_id === quote.catalog_item_id);
  let visit = (own || []).find(isVisitType);
  if (!visit) {
    const { data: owner, error: ownerError } = await supabaseAdmin.from('BusinessTeam').select('user_id').eq('business_user_id', businessId)
      .eq('role_base', 'owner').eq('is_active', true).order('created_at').limit(1).maybeSingle();
    if (ownerError || !owner) throw ownerError || new Error('This business has no owner');
    const oc = ownerColumns('business', businessId);
    const page = await ensurePage({ ownerType: 'business', ownerId: businessId, oc }, quote.created_by_user_id || owner.user_id);
    const made = await supabaseAdmin.from('EventType').insert({ ...oc, page_id: page.id, slug: VISIT_SLUG, name: 'Visit', visibility: 'secret', is_active: false,
      location_mode: 'in_person', pay_when: 'visit', durations: [DEFAULT_MINUTES], default_duration: DEFAULT_MINUTES, slot_interval_min: 30 }).select('*').single();
    if (made.error && !uniqueViolation(made.error)) throw made.error;
    visit = made.data || (await supabaseAdmin.from('EventType').select('*').eq('page_id', page.id).eq('slug', VISIT_SLUG).single()).data;
  }
  return service ? [service, visit] : [visit];
}

/**
 * Where the visit is: where the quote's service is done; for a visit of no service, at the customer's when the business
 * comes to people, and otherwise not said (they agreed it in the chat). Never decides whether it is booked.
 */
async function visitPlace(quote, types) {
  const [service] = types;
  if (!isVisitType(service)) {
    return { location_mode: service.location_mode, location_detail: service.location_mode === MODE_OF_WHERE.customer ? null : service.location_detail };
  }
  const { starts } = await whereChoices(quote.business_user_id, null).catch(() => ({}));
  return { location_mode: starts === 'customer' ? MODE_OF_WHERE.customer : null };
}

/**
 * The business's people who run bookings hear that the time is gone: the quote stands, or (`unpaid`) its customer couldn't
 * pay the deposit and so hasn't accepted. Once each for a quote.
 */
async function tellTeamItIsTaken(quote, { unpaid = false } = {}) {
  try {
    const [zone, who, people] = await Promise.all([
      businessTimeZone(quote.business_user_id), payerShortName(quote.customer_user_id),
      getTeamMembersWithPermissions(quote.business_user_id, [BOOKINGS_PERMISSION]),
    ]);
    // In the zone the quote's card shows its time in: a business that hasn't said where it is reads 'UTC' above.
    const when = DateTime.fromISO(quote.start_at, { zone: zone === 'UTC' ? FALLBACK_TIME_ZONE : zone }).toFormat("ccc, LLL d 'at' h:mm a");
    const { createNotification } = require('../notificationService');
    await Promise.all(people.map((userId) => createNotification({
      userId,
      type: 'quote_visit_taken',
      title: `Pick another time with ${who}`,
      // (A quote with no deposit: nothing was to be taken, so nothing is said of one.)
      body: unpaid ? `They wanted to accept your quote, but ${when} is already booked${Number(quote.deposit_cents) > 0 ? ", so their deposit wasn't taken" : ''}. Change the quote to another time.`
        : `They accepted your quote, but ${when} is already booked.`,
      icon: '📅',
      link: quote.room_id ? `/app/businesses/${quote.business_user_id}/chat/${quote.room_id}` : `/app/businesses/${quote.business_user_id}/dashboard`,
      metadata: { quote_id: quote.id, room_id: quote.room_id || null, business_id: quote.business_user_id },
      context: 'personal',
      idempotencyKey: `quote-visit-${unpaid ? 'unpaid' : 'taken'}:${quote.id}:${userId}`,
    })));
  } catch (err) {
    logger.warn('quoteVisits.notice_skipped', { quoteId: quote.id, error: err.message });
  }
}

/**
 * A service its people do together: the others' time is held too, each with a copy of the visit as a booking made in
 * Scheduling has (bookingService.createBooking), so nothing else is booked over it. The business agreed the time, so one
 * of them who is busy then doesn't undo the visit: theirs isn't held, and that is logged. Never throws.
 */
async function holdOthers(bookingId, row, others) {
  for (const hostId of others) {
    try {
      const { error } = await supabaseAdmin.from('Booking').insert({ ...row, host_user_id: hostId, cohost_of_booking_id: bookingId });
      if (error) throw error;
      const { error: attendeeError } = await supabaseAdmin.from('BookingAttendee')
        .insert({ booking_id: bookingId, user_id: hostId, is_required: true, rsvp_status: 'pending' });
      if (attendeeError) throw attendeeError;
    } catch (err) {
      logger.warn('quoteVisits.cohost_not_held', { bookingId, hostId, error: err.message });
    }
  }
}

// What a co-host's copy of a visit takes from it.
const COPIED = ['owner_type', 'owner_id', 'owner_user_id', 'home_id', 'event_type_id', 'page_id', 'invitee_name', 'invitee_timezone', 'start_at', 'end_at',
  'status', 'location_mode', 'location_detail', 'policy_snapshot', 'created_via', 'created_by'];

/** A time already held for this deposit is held from now again, so the sweep doesn't free it under a second try. False when it just was. */
async function keepHeld(id) {
  const { data, error } = await supabaseAdmin.from('Booking').update({ updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'pending').select('id');
  if (error) throw error;
  return data.length > 0;
}

/** The time held while the deposit was paid is the visit now: whoever confirms it tells everyone. Null when another did. */
async function confirmHeld({ id, policy_snapshot: { held_for_deposit: _held, ...policy } }, businessId) {
  const { data: booking, error } = await supabaseAdmin.from('Booking').update({ status: 'confirmed', policy_snapshot: policy, updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'pending').eq('policy_snapshot->>held_for_deposit', 'true').select('*').maybeSingle();
  if (error) throw error;
  if (!booking) return null;
  const { data: eventType } = await supabaseAdmin.from('EventType').select('*').eq('id', booking.event_type_id).maybeSingle();
  if (eventType?.assignment_mode === 'collective') {
    const hosts = await availability.businessHosts(businessId, eventType).catch(() => []);
    await holdOthers(id, Object.fromEntries(COPIED.map((key) => [key, booking[key]])), hosts.filter((other) => other !== booking.host_user_id));
  }
  await notify.notifyBookingEvent({ booking, eventType, kind: 'confirmed' });
  return { booked: true, booking_id: id };
}

/**
 * Books the visit an accepted quote names. Never throws, and the same quote always gives the same booking.
 * @param {object} quote  a BusinessQuote row: id, business_user_id, customer_user_id, start_at, and where it has them
 *   duration_min, catalog_item_id, title, room_id, created_by_user_id
 * @param {{ id?: string, tellTeam?: boolean, hold?: boolean }} [options]  id: the booking's (a new visit the business books for the job
 *   has its own; the first is visitIdOf's); tellTeam false: nobody is told that the time is taken (the one booking asks);
 *   hold: the time is only kept, for a deposit about to be taken: nobody hears, and booking it later confirms it
 * @returns {Promise<{ booked: true, booking_id: string } | { booked: false, reason: 'off'|'no_time'|'past'|'taken'|'cancelled'|'unavailable' }>}
 */
async function bookQuoteVisit(quote, { id: visitId = null, tellTeam = true, hold = false } = {}) {
  try {
    if (!schedulingOn()) return { booked: false, reason: 'off' };
    const startMs = Date.parse(quote.start_at || '');
    if (!Number.isFinite(startMs)) return { booked: false, reason: 'no_time' };
    const id = visitId || visitIdOf(quote.id);
    const already = async () => {
      const { data, error } = await supabaseAdmin.from('Booking').select('id, status, policy_snapshot').eq('id', id).maybeSingle();
      if (error) throw error;
      if (hold && heldForDeposit(data)) return (await keepHeld(id)) ? { booked: true, booking_id: id } : null;
      if (!hold && heldForDeposit(data)) return (await confirmHeld(data, quote.business_user_id)) || { booked: true, booking_id: id };
      return data && (['cancelled', 'declined'].includes(data.status) ? { booked: false, reason: 'cancelled' } : { booked: true, booking_id: id });
    };
    const before = await already();
    if (before) return before;
    if (startMs <= Date.now()) return { booked: false, reason: 'past' };

    // The customer goes by the name the business knows from the chat the quote is in.
    const [types, people, zone] = await Promise.all([visitTypes(quote), loadChatPeople([quote.customer_user_id], { because: 'madeWithABusiness' }), businessTimeZone(quote.business_user_id)]);
    const title = String(quote.title || '').trim().slice(0, 200);
    const end = new Date(startMs + (quote.duration_min || types[0].default_duration || DEFAULT_MINUTES) * 60 * 1000).toISOString();
    // Whoever does the service and is free then; the business picked the time, so its hours don't come into it.
    const [hosts, place] = await Promise.all([availability.businessHosts(quote.business_user_id, types[0]), visitPlace(quote, types)]);
    for (const hostId of hosts) {
      for (const eventType of types) {
        const row = {
          ...ownerColumns('business', quote.business_user_id),
          event_type_id: eventType.id,
          page_id: eventType.page_id,
          invitee_name: people.get(String(quote.customer_user_id))?.displayName || null,
          invitee_timezone: zone,
          start_at: new Date(startMs).toISOString(),
          end_at: end,
          status: hold ? 'pending' : 'confirmed',
          ...place,
          policy_snapshot: { quote_id: quote.id, ...(title ? { title } : {}), ...(hold ? { held_for_deposit: true } : {}) }, // its money is the quote's, and so is what it's called
          created_via: 'manual',
          created_by: quote.created_by_user_id || null,
        };
        const { data: booking, error } = await supabaseAdmin.from('Booking')
          .insert({ id, ...row, host_user_id: hostId, invitee_user_id: quote.customer_user_id }).select('*').single();
        if (!error && hold) return { booked: true, booking_id: id };
        if (!error) {
          if (eventType.assignment_mode === 'collective') await holdOthers(id, row, hosts.filter((other) => other !== hostId));
          await notify.notifyBookingEvent({ booking, eventType, kind: 'confirmed' });
          return { booked: true, booking_id: id };
        }
        if (error.code === '23505') return (await already()) || { booked: false, reason: 'unavailable' };
        if (overlaps(error)) break; // this person is busy then
        if (!limited(error)) throw error;
      }
    }
    // What is in the way may be this same visit, booked by the other of two taps.
    const meanwhile = await already();
    if (meanwhile) return meanwhile;
    // Nobody to do it isn't a time that is gone: it never stops a deposit.
    if (hold && hosts.length === 0) return { booked: false, reason: 'unavailable' };
    if (tellTeam) await tellTeamItIsTaken(quote, { unpaid: hold });
    return { booked: false, reason: 'taken' };
  } catch (err) {
    logger.error('quoteVisits.failed', { quoteId: quote?.id, error: err.message });
    return { booked: false, reason: 'unavailable' };
  }
}

/**
 * Keeps the time of a quote whose deposit is about to be taken, so the customer never pays for a time that is gone.
 * Answers as bookQuoteVisit does: only 'taken' is a reason not to take the deposit. Once the deposit is paid,
 * bookQuoteVisit confirms it; one never paid is let go (letGoHeld). Never throws.
 */
const holdQuoteVisit = (quote) => bookQuoteVisit(quote, { hold: true });

/**
 * Whether someone who does this visit is free then, asked before the customer types a card: nothing is kept, and
 * holdQuoteVisit has the last word. Asked as it decides, so nobody is refused a time it would keep: one free person is
 * enough, for a service its people do together too (its others are held where they can be, holdOthers), because the
 * business itself picked the time. True too when it can't be read. Never throws.
 */
async function visitTimeFree(quote) {
  try {
    const startMs = Date.parse(quote.start_at || '');
    if (!schedulingOn() || !(startMs > Date.now())) return true;
    const { data: own, error } = await supabaseAdmin.from('Booking').select('id').eq('id', visitIdOf(quote.id)).maybeSingle();
    if (error) throw error;
    if (own) return true;
    const types = await visitTypes(quote);
    if (!types.length) return true; // nothing to book it as: no reason not to take the deposit
    const hosts = await availability.businessHosts(quote.business_user_id, types[0]);
    const end = new Date(startMs + (quote.duration_min || types[0].default_duration || DEFAULT_MINUTES) * 60 * 1000).toISOString();
    for (const hostId of hosts) {
      const { data: busy, error: unread } = await supabaseAdmin.from('Booking').select('id').eq('host_user_id', hostId).in('status', ['pending', 'confirmed'])
        .lt('guard_start', end).gt('guard_end', new Date(startMs).toISOString()).limit(1);
      if (unread) throw unread;
      if (!busy.length) return true;
    }
    return hosts.length === 0;
  } catch (err) {
    logger.warn('quoteVisits.time_unread', { quoteId: quote?.id, error: err.message });
    return true;
  }
}

/**
 * A time held for a deposit that wasn't paid is free again: it was never a visit, so nothing of it is kept. `before`:
 * only one held since before then. Never throws.
 */
async function letGoHeld(quoteId, before = null) {
  const held = supabaseAdmin.from('Booking').delete().eq('id', visitIdOf(quoteId)).eq('status', 'pending').eq('policy_snapshot->>held_for_deposit', 'true');
  const { error } = await (before ? held.lte('updated_at', before.toISOString()) : held);
  if (error) logger.warn('quoteVisits.hold_not_let_go', { quoteId, error: error.message });
}

/** The quotes whose time has been held for a deposit since before `before`. Throws when they can't be read. */
async function heldSince(before, limit) {
  const { data, error } = await supabaseAdmin.from('Booking').select('policy_snapshot').eq('owner_type', 'business').eq('status', 'pending')
    .eq('policy_snapshot->>held_for_deposit', 'true').lte('updated_at', before.toISOString()).order('created_at').limit(limit);
  if (error) throw error;
  return data.map((booking) => booking.policy_snapshot.quote_id);
}

module.exports = { bookQuoteVisit, holdQuoteVisit, visitTimeFree, letGoHeld, heldSince, tellTeamItIsTaken, isVisitType, visitIdOf };
