'use strict';

// ============================================================
// An accepted quote that names a time, on the business's calendar (Wave C). Quotes call bookQuoteVisit when one is
// accepted; whether the visit fits never decides whether the quote, or its deposit, stands.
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
const { BOOKINGS_PERMISSION, ownerColumns, schedulingOn } = require('./schedulingShared');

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

/** The business's people who run bookings hear that the time is gone and the quote stands. Once for a quote. */
async function tellTeamItIsTaken(quote) {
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
      body: `They accepted your quote, but ${when} is already booked.`,
      icon: '📅',
      link: quote.room_id ? `/app/businesses/${quote.business_user_id}/chat/${quote.room_id}` : `/app/businesses/${quote.business_user_id}/dashboard`,
      metadata: { quote_id: quote.id, room_id: quote.room_id || null, business_id: quote.business_user_id },
      context: 'personal',
      idempotencyKey: `quote-visit-taken:${quote.id}:${userId}`,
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

/**
 * Books the visit an accepted quote names. Never throws, and the same quote always gives the same booking.
 * @param {object} quote  a BusinessQuote row: id, business_user_id, customer_user_id, start_at, and where it has them
 *   duration_min, catalog_item_id, title, room_id, created_by_user_id
 * @param {{ id?: string, tellTeam?: boolean }} [options]  id: the booking's (a new visit the business books for the job
 *   has its own; the first is visitIdOf's); tellTeam false: nobody is told that the time is taken (the one booking asks)
 * @returns {Promise<{ booked: true, booking_id: string } | { booked: false, reason: 'off'|'no_time'|'past'|'taken'|'cancelled'|'unavailable' }>}
 */
async function bookQuoteVisit(quote, { id: visitId = null, tellTeam = true } = {}) {
  try {
    if (!schedulingOn()) return { booked: false, reason: 'off' };
    const startMs = Date.parse(quote.start_at || '');
    if (!Number.isFinite(startMs)) return { booked: false, reason: 'no_time' };
    const id = visitId || visitIdOf(quote.id);
    const already = async () => {
      const { data, error } = await supabaseAdmin.from('Booking').select('status').eq('id', id).maybeSingle();
      if (error) throw error;
      return data && (['cancelled', 'declined'].includes(data.status) ? { booked: false, reason: 'cancelled' } : { booked: true, booking_id: id });
    };
    const before = await already();
    if (before) return before;
    if (startMs <= Date.now()) return { booked: false, reason: 'past' };

    // The customer goes by the name the business knows from the chat the quote is in.
    const [types, people, zone] = await Promise.all([visitTypes(quote), loadChatPeople([quote.customer_user_id]), businessTimeZone(quote.business_user_id)]);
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
          status: 'confirmed',
          ...place,
          policy_snapshot: { quote_id: quote.id, ...(title ? { title } : {}) }, // its money is the quote's, and so is what it's called
          created_via: 'manual',
          created_by: quote.created_by_user_id || null,
        };
        const { data: booking, error } = await supabaseAdmin.from('Booking')
          .insert({ id, ...row, host_user_id: hostId, invitee_user_id: quote.customer_user_id }).select('*').single();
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
    if (tellTeam) await tellTeamItIsTaken(quote);
    return { booked: false, reason: 'taken' };
  } catch (err) {
    logger.error('quoteVisits.failed', { quoteId: quote?.id, error: err.message });
    return { booked: false, reason: 'unavailable' };
  }
}

module.exports = { bookQuoteVisit, isVisitType, visitIdOf };
