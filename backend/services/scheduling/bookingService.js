// ============================================================
// Calendarly — booking lifecycle service.
//   create -> (pending|confirmed) -> approve/decline | cancel | reschedule | no-show | reassign
// Double-booking is prevented atomically by the DB exclusion constraint (Booking_no_overlap);
// we surface its violation as a 409. The availability engine is used as a fast pre-check.
// Round-robin host assignment is a CREATE-time decision (fair rotation via assignee counters).
// ============================================================

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const crypto = require('crypto');
const { isDeepStrictEqual } = require('util');
const availabilityService = require('./availabilityService');
const notify = require('./bookingNotifyService');
const payments = require('./schedulingPaymentsService');
const packages = require('./packageService');
const bookingMoney = require('./bookingMoney');
const { asAgreed, asKept, lengthWith, sameAddOns, withAddOns } = require('./addOns');
const { whereOf } = require('./bookingPlace');
const { heldForDeposit, ownerColumns, generateToken, hashToken, normalizeEmail, schedulingOn } = require('./schedulingShared');

const MIN_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MIN_MS;

class BookingError extends Error {
  constructor(message, statusCode = 400, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function isOverlapViolation(error) {
  if (!error) return false;
  return error.code === '23P01' || /Booking_no_overlap|exclusion/i.test(error.message || '');
}

function buildPolicySnapshot(et) {
  return {
    refund_policy: et.refund_policy,
    cancellation_window_min: et.cancellation_window_min,
    reschedule_cutoff_min: et.reschedule_cutoff_min,
    deposit_cents: et.deposit_cents,
    deposit_refundable: et.deposit_refundable,
    no_show_fee_cents: et.no_show_fee_cents,
    // What booking it charges. A business's service paid for after the visit charges nothing; its price is total_cents.
    price_cents: et.pay_when === 'visit' ? 0 : et.price_cents,
    currency: et.currency,
    ...(et.owner_type === 'business' ? {
      total_cents: et.price_cents, requires_approval: et.requires_approval === true, allow_invitee_cancel: et.allow_invitee_cancel !== false,
    } : {}),
    // What the customer added, as it was when they booked. The prices above hold it already (addOns.withAddOns).
    ...(et.added ? { add_ons: et.added.list } : {}),
  };
}

/** True when a booking's guest may cancel it: as it was when they booked a business's, whatever the service says now. */
const guestMayCancel = (booking, eventType) => (booking.policy_snapshot?.allow_invitee_cancel ?? eventType?.allow_invitee_cancel) !== false;

// The guest sees the policy. Keep the person's identity in host_user_id alone.
const selectedHostOnly = (booking) => booking.owner_type === 'business' && booking.policy_snapshot?.selected_host_only === true;

// Do not overwrite a new staff choice or a suggestion made while we were checking the time.
function updateWithChoice(booking, changes, expectedVersion) {
  const query = supabaseAdmin.from('Booking').update(changes).eq('id', booking.id);
  if (expectedVersion) return query.eq('updated_at', expectedVersion);
  return booking.owner_type === 'business' && (booking.status === 'pending' || selectedHostOnly(booking)) && booking.updated_at
    ? query.eq('updated_at', booking.updated_at) : query;
}

/**
 * What was on the screen of whoever changes a booking: its time, and who it was with. Someone else on the team may have
 * moved it or handed it over since, and a yes to the old booking is no yes to the new one. Answers the version the write
 * must still find, or undefined when the app didn't say what it showed.
 */
const changedSince = () => new BookingError('This booking changed after you opened it. Check it again before you change it.', 409, 'BOOKING_CHANGED');
function versionReviewed(booking, reviewed) {
  if (!reviewed) return undefined;
  const sameTime = Date.parse(reviewed.start_at) === Date.parse(booking.start_at);
  const samePerson = reviewed.host_user_id === undefined || (reviewed.host_user_id || null) === (booking.host_user_id || null);
  if (!sameTime || !samePerson) throw changedSince();
  return booking.updated_at;
}

/** For what only speaks about a booking: refused when it was moved, handed over or called off since it was read. */
function assertReviewed(booking, reviewed) {
  if (reviewed && ['cancelled', 'declined'].includes(booking.status)) throw changedSince();
  versionReviewed(booking, reviewed);
}

async function getEventTypeById(id) {
  const { data } = await supabaseAdmin.from('EventType').select('*').eq('id', id).maybeSingle();
  return data || null;
}

async function getPageById(id) {
  if (!id) return null;
  const { data } = await supabaseAdmin.from('BookingPage').select('*').eq('id', id).maybeSingle();
  return data || null;
}

/**
 * A cancelled appointment can lead back to the same person's public times. Only the signed-in customer
 * who chose that person may ask, never a booking recovered by email. This reads no contact details.
 */
async function sameProviderFor(userId, bookingId) {
  const { data: b, error } = await supabaseAdmin.from('Booking')
    .select('id, owner_id, owner_type, event_type_id, page_id, host_user_id, policy_snapshot, start_at, end_at, updated_at, location_mode')
    .eq('id', bookingId).eq('owner_type', 'business').eq('status', 'cancelled').eq('created_via', 'public_link')
    .eq('invitee_user_id', userId).eq('created_by', userId).not('cancelled_by', 'is', null)
    .is('payment_id', null).is('balance_invoice_id', null).is('package_credit_id', null).is('guest_checkout_token_hash', null)
    .is('cohost_of_booking_id', null).is('recurrence_group_id', null).is('resource_id', null).maybeSingle();
  if (error) throw error;
  if (!b?.host_user_id || !b.event_type_id || !b.page_id || !selectedHostOnly(b) || !b.updated_at) return null;
  const [et, page] = await Promise.all([getEventTypeById(b.event_type_id), getPageById(b.page_id)]);
  const publicLink = (row) => row?.owner_type === 'business' && row.owner_id === b.owner_id && /^[a-z0-9][a-z0-9-]{0,63}$/i.test(row.slug || '');
  if (!publicLink(page) || !page.is_live || page.is_paused || !publicLink(et) || et.page_id !== page.id
    || !et.is_active || et.visibility !== 'public' || et.assignment_mode !== 'round_robin') return null;
  // The picker uses today's default length. Never quietly shorten a visit, change terms or reuse a
  // coupon, a quote or a one-off token. A visit paid for in advance needs its own settlement check.
  if (Date.parse(b.end_at) - Date.parse(b.start_at) !== et.default_duration * MIN_MS || b.location_mode !== et.location_mode
    || b.policy_snapshot.price_cents !== 0 || et.deposit_cents || et.no_show_fee_cents
    || !isDeepStrictEqual(b.policy_snapshot, { ...buildPolicySnapshot(et), selected_host_only: true })) return null;
  if (await require('../../utils/visibilityPolicy').isUnpublishedBusiness(b.owner_id)) return null;
  await assertNoBlock(et, userId, "We couldn't check this service.", b.host_user_id);
  const hosts = await require('./hostChoice').hostChoices(et);
  const host = hosts.find((h) => h.userId === b.host_user_id)?.view;
  if (!host) return null;
  const active = await supabaseAdmin.from('Booking').select('id').eq('invitee_user_id', userId)
    .eq('event_type_id', et.id).in('status', OPEN).limit(1);
  if (active.error) throw active.error;
  if (active.data?.length !== 0) return null;
  return { booking_id: b.id, updated_at: b.updated_at, page_slug: page.slug, event_type_id: et.id, service_slug: et.slug,
    host_id: host.id, host_name: host.name };
}

/**
 * A move keeps the length already booked, including a non-default choice or a quoted visit.
 * Use that length for both the slot picker and the final availability check.
 */
function eventTypeFor(booking, eventType) {
  if (!eventType) return eventType;
  const minutes = Math.round((Date.parse(booking.end_at) - Date.parse(booking.start_at)) / MIN_MS);
  const service = selectedHostOnly(booking) ? { ...eventType, requireSelectedHost: true } : eventType;
  if (!Number.isFinite(minutes) || minutes <= 0) return service;
  // A move retains the buffers written on the booking. Respect any larger
  // current minimum too, even when the appointment length was retired.
  return {
    ...service, default_duration: minutes, durations: [minutes],
    // A seat booked exclusively stays exclusive on a move, even after
    // the instructor opens more seats. Only offer an empty class.
    ...(eventType.assignment_mode === 'group' && booking.enforce_exclusive === true ? { seat_cap: 1 } : {}),
    buffer_before_min: Math.max(booking.buffer_before_min || 0, eventType.buffer_before_min || 0),
    buffer_after_min: Math.max(booking.buffer_after_min || 0, eventType.buffer_after_min || 0),
  };
}

/**
 * Load a booking plus its event type + page (for notifications / policy).
 * @param {{ strict?: boolean }} [options]  strict: throws when it can't be read, where null would say there is none
 */
async function getBookingContext(bookingId, { strict = false } = {}) {
  const { data: booking, error } = await supabaseAdmin.from('Booking').select('*').eq('id', bookingId).maybeSingle();
  if (error && strict) throw error;
  if (!booking) return null;
  const [eventType, page] = await Promise.all([getEventTypeById(booking.event_type_id), getPageById(booking.page_id)]);
  return { booking, eventType, page };
}

// Even after a business changes its service, an existing visit can still
// have more than one reservation. A single-host change cannot replace them.
async function holdsTeam(booking, eventType) {
  if (booking.owner_type !== 'business') return false;
  if (booking.cohost_of_booking_id || eventType?.assignment_mode === 'collective') return true;
  const { data, error } = await supabaseAdmin.from('Booking').select('id').eq('cohost_of_booking_id', booking.id).limit(1);
  if (error) throw error;
  return data.length > 0;
}

/**
 * Who may legitimately host this booking. Personal and home: the owner themselves, plus the event type's active
 * assignees. A business: the people on its team who do the service, never a viewer and never the business itself (a
 * booking's host is whose time it takes): those picked for its event type (a pick naming the business is its first
 * owner), or, with nobody picked, everyone on the team but viewers. In the order they were picked, else joined.
 * @returns {Promise<Set<string>>}
 */
async function eligibleHostIds(booking, eventType) {
  const ids = new Set();
  if (booking.owner_type === 'business') {
    if (await holdsTeam(booking, eventType)) return ids;
    const [team, picks] = await Promise.all([
      supabaseAdmin.from('BusinessTeam').select('user_id, role_base').eq('business_user_id', booking.owner_id).eq('is_active', true)
        .order('created_at', { ascending: true }),
      eventType?.id ? supabaseAdmin.from('EventTypeAssignee').select('subject_id').eq('event_type_id', eventType.id).eq('is_active', true)
        .order('priority', { ascending: true }).order('subject_id', { ascending: true }) : { data: [] },
    ]);
    if (team.error || picks.error) throw (team.error || picks.error);
    const doers = (team.data || []).filter((m) => m.role_base !== 'viewer').map((m) => m.user_id);
    const firstOwner = (team.data || []).find((m) => m.role_base === 'owner')?.user_id;
    const picked = (picks.data || []).map((a) => (a.subject_id === booking.owner_id ? firstOwner : a.subject_id)).filter((id) => doers.includes(id));
    for (const id of picked.length ? picked : doers) ids.add(id);
    return ids;
  }
  if (booking.owner_user_id) ids.add(booking.owner_user_id);
  if (booking.owner_type === 'user' && booking.owner_id) ids.add(booking.owner_id);
  if (eventType && eventType.id) {
    const { data: assignees } = await supabaseAdmin
      .from('EventTypeAssignee')
      .select('subject_id')
      .eq('event_type_id', eventType.id)
      .eq('is_active', true);
    for (const a of assignees || []) if (a.subject_id) ids.add(a.subject_id);
  }
  return ids;
}

/**
 * Who a business's booking can be given to: those eligibleHostIds allows, but the person it is with now. The reassign
 * route allows exactly these, and the booking's picker shows them. Empty when that can't be read.
 * @returns {Promise<string[]>}
 */
async function reassignCandidates(booking, eventType) {
  if (selectedHostOnly(booking)) return [];
  try {
    return [...await eligibleHostIds(booking, eventType)].filter((id) => id !== booking.host_user_id);
  } catch (err) {
    logger.warn('[bookingService] unread who else could take a booking', { bookingId: booking.id, error: err.message });
    return [];
  }
}

/** True when a business's booking can be given to someone else (reassignCandidates). */
async function canReassign(booking, eventType) {
  return (await reassignCandidates(booking, eventType)).length > 0;
}

/** Fair round-robin pick among eligible hosts: lowest assigned_count, then highest priority, then oldest last_assigned_at. */
async function pickRoundRobinHost(eventTypeId, eligibleHosts) {
  if (!eligibleHosts.length) return null;
  if (eligibleHosts.length === 1) return eligibleHosts[0];
  const { data: assignees } = await supabaseAdmin
    .from('EventTypeAssignee')
    .select('subject_id, assigned_count, priority, last_assigned_at')
    .eq('event_type_id', eventTypeId)
    .in('subject_id', eligibleHosts)
    .eq('is_active', true);
  const byId = new Map((assignees || []).map((a) => [a.subject_id, a]));
  const ranked = eligibleHosts
    .map((id) => byId.get(id) || { subject_id: id, assigned_count: 0, priority: 0, last_assigned_at: null })
    .sort((a, b) => {
      if (a.assigned_count !== b.assigned_count) return a.assigned_count - b.assigned_count;
      if ((b.priority || 0) !== (a.priority || 0)) return (b.priority || 0) - (a.priority || 0);
      const la = a.last_assigned_at ? Date.parse(a.last_assigned_at) : 0;
      const lb = b.last_assigned_at ? Date.parse(b.last_assigned_at) : 0;
      return la - lb;
    });
  return ranked[0].subject_id;
}

async function bumpAssigneeRotation(eventTypeId, hostId) {
  if (!hostId || !eventTypeId) return;
  // Atomic single-statement increment (no read-then-write race).
  const { error } = await supabaseAdmin.rpc('bump_assignee_rotation', { p_event_type_id: eventTypeId, p_subject_id: hostId });
  if (error) logger.warn('[bookingService] bump_assignee_rotation failed', { eventTypeId, hostId, error: error.message });
}

/**
 * Create a booking.
 * @param {Object} args
 * @param {Object} args.eventType
 * @param {Object} [args.page]
 * @param {string} args.startIso
 * @param {number} [args.durationMin]  must be one of eventType.durations (defaults to default_duration)
 * @param {Object} args.invitee   { user_id, name, email, phone, timezone }
 * @param {Object} [args.intakeAnswers]
 * @param {string} args.createdVia  public_link | in_app | manual | one_off
 * @param {string} [args.actorUserId]
 * @param {string} [args.requestedHostId]  (round-robin: a specific eligible host)
 * @param {{ userId: string, name: string }} [args.chosenHost]  who the customer chose (hostChoice): them, or nobody
 * @param {Object} [args.guest]  paying without an account (guestCheckout.guestPayer's guest): the booking is theirs by its hash
 * @param {string} [args.creditId]  one session of the customer's package pays for it: nothing is charged
 * @returns {Promise<{ booking, manageToken, clientSecret }>}
 */
/**
 * Booking-limit gate (EventType.daily_cap / per_booker_cap). Friendly 409s; the
 * booking_daily_cap_trg trigger (migration 167) is the atomic backstop for daily_cap.
 * Cap-day = UTC date of start_at, matching the trigger and the slot grid.
 */
// How many bookings one email address that isn't a member's can be given in a day, across every host: each one
// writes to that address, and nothing shows the address is the booker's own. A recurring series counts once.
const EMAIL_INVITEE_BOOKINGS_PER_DAY = 5;

async function assertEmailInviteeDailyCap(invitee = {}, recurrenceGroupId = null) {
  if (invitee.user_id || !invitee.email) return;
  const { data, error } = await supabaseAdmin
    .from('Booking')
    .select('id, recurrence_group_id')
    .eq('invitee_email', normalizeEmail(invitee.email))
    .is('invitee_user_id', null)
    .is('cohost_of_booking_id', null)
    .gte('created_at', new Date(Date.now() - DAY_MS).toISOString())
    .limit(500);
  if (error || !Array.isArray(data)) throw new BookingError('Bookings are unavailable right now. Please try again.', 503, 'BOOKING_UNAVAILABLE');
  const made = new Set(data.map((row) => row.recurrence_group_id || row.id));
  // A later session of the series being made now is already counted.
  if (recurrenceGroupId && made.has(recurrenceGroupId)) return;
  if (made.size >= EMAIL_INVITEE_BOOKINGS_PER_DAY) {
    throw new BookingError('This email address has had several bookings today. Try again tomorrow, or sign in to book.', 429, 'TOO_MANY_BOOKINGS_FOR_EMAIL');
  }
}

async function assertBookingLimits(eventType, startMs, invitee = {}, { recurrenceGroupId = null, excludeBookingId = null } = {}) {
  await assertEmailInviteeDailyCap(invitee, recurrenceGroupId);
  const dailyCap = eventType.daily_cap || 0;
  const bookerCap = eventType.per_booker_cap || 0;
  if (dailyCap <= 0 && bookerCap <= 0) return;
  const dayStartIso = new Date(Math.floor(startMs / DAY_MS) * DAY_MS).toISOString();
  const dayEndIso = new Date(Math.floor(startMs / DAY_MS) * DAY_MS + DAY_MS).toISOString();
  if (dailyCap > 0) {
    let dayQuery = supabaseAdmin
      .from('Booking')
      .select('id', { count: 'exact', head: true })
      .eq('event_type_id', eventType.id)
      .in('status', ['pending', 'confirmed'])
      .is('cohost_of_booking_id', null) // co-host shadows are the same meeting, not extra bookings
      .gte('start_at', dayStartIso)
      .lt('start_at', dayEndIso);
    // A move updates the existing row. Match the availability grid and booking_enforce_daily_cap.
    if (excludeBookingId) dayQuery = dayQuery.neq('id', excludeBookingId);
    const { count } = await dayQuery;
    if ((count || 0) >= dailyCap) {
      throw new BookingError('This day is fully booked for this event type.', 409, 'DAILY_CAP_REACHED');
    }
  }
  if (bookerCap > 0) {
    let q = supabaseAdmin
      .from('Booking')
      .select('id', { count: 'exact', head: true })
      .eq('event_type_id', eventType.id)
      .in('status', ['pending', 'confirmed'])
      .is('cohost_of_booking_id', null);
    if (invitee.user_id) q = q.eq('invitee_user_id', invitee.user_id);
    else if (invitee.email) q = q.eq('invitee_email', normalizeEmail(invitee.email));
    else return; // anonymous with no identity to count against
    const { count, error } = await q;
    if (error || !Number.isSafeInteger(count) || count < 0) {
      throw new BookingError('Bookings are unavailable right now. Please try again.', 503, 'BOOKING_UNAVAILABLE');
    }
    if (count >= bookerCap) {
      throw new BookingError('You already have the maximum number of active bookings for this event.', 409, 'PER_BOOKER_CAP_REACHED');
    }
  }
}

// The slot grid checks the daily capacity for each possible start. At promotion
// there is no chosen start yet, but the limits for this customer already apply.
async function assertWaitlistInvitee(eventType, invitee) {
  await assertBookingLimits({ ...eventType, daily_cap: 0 }, Date.now(), invitee);
}

const CANT_MOVE = "You can't move this booking. You can still cancel it.";

/**
 * A block, either way, stops a business and a person booking with each other, or writing about it, as it stops their
 * quotes, and it never says why. Cancelling always works. Personal and Home bookings are as they were.
 * @param {{ owner_type: string, owner_id: string }} owned  an event type or a booking
 * @param {string|null} personId  the customer, when they are known
 * @param {string} words          what the one asking reads
 * @param {string|null} [actorId] the teammate asking, whose own blocks count too
 */
async function assertNoBlock(owned, personId, words, actorId = null) {
  if (owned.owner_type !== 'business' || !personId || !schedulingOn()) return;
  const { isBlocked } = require('../blockService');
  let blocks;
  try {
    blocks = await Promise.all([isBlocked(personId, owned.owner_id), actorId ? isBlocked(personId, actorId) : false]);
  } catch (_) {
    throw new BookingError("We couldn't check this booking. Please try again in a moment.", 503, 'BOOKING_UNAVAILABLE');
  }
  if (blocks.some(Boolean)) throw new BookingError(words, 422, 'UNABLE_TO_BOOK');
}

/** The customer, signed in, may book this. */
const assertMayBook = (eventType, user, chosenWorkerId = null) =>
  assertNoBlock(eventType, user?.id, "You can't book with this business.", chosenWorkerId);

// How many of a business's earlier bookings under one email are read for the accounts that made them.
const EARLIER_BOOKINGS = 50;

/**
 * The business's team may book this person in. A block counts for an account the business has already had a booking
 * with under the email they typed. An email by itself never finds an account: refusing one the business has never
 * dealt with would tell it that the address is on Pantopus, and across a block from it.
 */
async function assertMayBookFor(eventType, email, actorId) {
  if (eventType.owner_type !== 'business' || !email || !schedulingOn()) return;
  const { data, error } = await supabaseAdmin.from('Booking').select('invitee_user_id')
    .eq('owner_type', 'business').eq('owner_id', eventType.owner_id).eq('invitee_email', normalizeEmail(email))
    .not('invitee_user_id', 'is', null).is('cohost_of_booking_id', null).order('start_at', { ascending: false }).limit(EARLIER_BOOKINGS);
  if (error) throw new BookingError("We couldn't check this booking. Please try again in a moment.", 503, 'BOOKING_UNAVAILABLE');
  for (const accountId of new Set((data || []).map((b) => b.invitee_user_id))) {
    await assertNoBlock(eventType, accountId, "You can't book this person.", actorId);
  }
}

/** A phone number as digits to compare: a US number written any common way as one; null when none was given. */
function phoneKey(phone) {
  const typed = String(phone || '').trim();
  if (!typed) return null;
  return require('../../utils/businessTieRule').normalizePhone(typed) || typed.replace(/\D/g, '');
}

/**
 * Whether what the business typed is still the customer of the earlier booking it is booking again. The email must be
 * the one that booking had. With none (a visit from a quote has none), the name must be its name, and a phone, if one is
 * typed, its phone: two people can share a name, and the wrong one would get the other's booking and address in My
 * bookings. A phone typed where the earlier booking had none counts as another person's.
 */
function sameCustomer(earlier, { email, name, phone }) {
  if (normalizeEmail(earlier.invitee_email) !== normalizeEmail(email)) return false;
  if (normalizeEmail(email)) return true;
  const words = (text) => String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!words(name) || words(name) !== words(earlier.invitee_name)) return false;
  return !phoneKey(phone) || phoneKey(phone) === phoneKey(earlier.invitee_phone);
}

/** The business's earlier booking it is booking again, or null when it isn't the business's. Throws when unread. */
async function earlierBooking(ownerId, fromBookingId) {
  const { data, error } = await supabaseAdmin.from('Booking').select('invitee_user_id, invitee_email, invitee_name, invitee_phone')
    .eq('id', fromBookingId).eq('owner_type', 'business').eq('owner_id', ownerId).maybeSingle();
  if (error) throw new BookingError("We couldn't check this booking. Please try again in a moment.", 503, 'BOOKING_UNAVAILABLE');
  return data || null;
}

/**
 * What the form that books someone again by hand would link now, for its "Linked to [Name]'s Pantopus account · Unlink":
 * the account's name as the business sees it in its chats, or null (no account, another person now, a block, or not the
 * business's booking: never said which).
 * @returns {Promise<{ account: { name: string }|null, text: string|null }>}
 */
async function rebookAccount(ownerId, { fromBookingId, email, name, phone, actorId }) {
  const none = { account: null, text: null };
  if (!schedulingOn()) return none;
  const earlier = await earlierBooking(ownerId, fromBookingId);
  if (!earlier?.invitee_user_id || !sameCustomer(earlier, { email, name, phone })) return none;
  try {
    await assertNoBlock({ owner_type: 'business', owner_id: ownerId }, earlier.invitee_user_id, '', actorId);
  } catch (err) {
    if (err.code === 'UNABLE_TO_BOOK') return none;
    throw err;
  }
  const person = (await require('../chatPeople').loadChatPeople([earlier.invitee_user_id], { because: 'madeWithABusiness' })).get(String(earlier.invitee_user_id));
  const shown = person?.displayName || String(earlier.invitee_name || '').trim();
  return shown ? { account: { name: shown }, text: `Linked to ${shown}'s Pantopus account` } : none;
}

/**
 * Whose account a booking the business makes by hand is for: that of an earlier booking of its own which it is booking
 * again, while what was typed is still that customer (sameCustomer); otherwise somebody else's, with no account. An email
 * by itself never finds an account, which would tell a business who is on Pantopus.
 * @returns {Promise<string|null>} null for someone with no account, or not known to have one
 */
async function accountToRebook(eventType, { fromBookingId, email, name, phone = null, actorId }) {
  if (!fromBookingId || eventType.owner_type !== 'business' || !schedulingOn()) return null;
  const earlier = await earlierBooking(eventType.owner_id, fromBookingId);
  if (!earlier) throw new BookingError("The booking you're booking again isn't this business's.", 404, 'BOOKING_NOT_FOUND');
  if (!sameCustomer(earlier, { email, name, phone })) return null;
  await assertNoBlock(eventType, earlier.invitee_user_id, "You can't book this person.", actorId);
  return earlier.invitee_user_id;
}

// How long after its visit starts a booking's manage link works: long enough for receipts, a late bill and a dispute.
const MANAGE_LINK_DAYS = 90;

/** When a booking's manage links stop working: 90 days after its start, wherever it was moved. Opening one never extends it. */
const manageLinkUntilMs = (booking) => Date.parse(booking.start_at) + MANAGE_LINK_DAYS * DAY_MS;

/** A manage link's row. Its expiry is the visit's, as manageLinkUntilMs says; the check reads the booking's own start. */
const manageTokenRow = (bookingId, hash, startMs) => ({
  booking_id: bookingId, token_hash: hash, kind: 'manage', single_use: false,
  expires_at: new Date(startMs + MANAGE_LINK_DAYS * DAY_MS).toISOString(),
});

/**
 * The key a signed-in customer's manage link is made with: BOOKING_MANAGE_TOKEN_SECRET once it is set, the service key
 * until then. A link is checked by its stored hash, never by its key, so a link made under any earlier key keeps working
 * until its booking's 90 days are up: changing the key never breaks one.
 */
function manageLinkKey() {
  return String(process.env.BOOKING_MANAGE_TOKEN_SECRET || '').trim() || process.env.SUPABASE_SERVICE_ROLE_KEY;
}

/** Is this booking the signed-in person's own: booked by their account, or by nobody's with their confirmed email. */
async function isTheirs(booking, user) {
  if (booking.invitee_user_id) return booking.invitee_user_id === user.id;
  if (!user.email || normalizeEmail(booking.invitee_email) !== normalizeEmail(user.email)) return false;
  return Boolean(await confirmedEmailOf(user));
}

/**
 * The email this signed-in person has confirmed is theirs, lowercased; null when they have none, or haven't confirmed
 * it. A booking made with no account is its guest's by this alone. Throws when the sign-in service can't be asked.
 * @param {{ id: string, email?: string, emailConfirmed?: boolean|null }} user  the signed-in person (req.user)
 */
async function confirmedEmailOf(user) {
  const email = normalizeEmail(user.email);
  if (!email || user.emailConfirmed === false) return null;
  if (user.emailConfirmed === true) return email;
  // This sign-in doesn't say whether the email is confirmed.
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(user.id);
  if (error) throw error;
  return data?.user?.email_confirmed_at && normalizeEmail(data.user.email) === email ? email : null;
}

/** Reservation copies block time only. Contact, intake and guest access stay on the primary. */
async function insertTeam(row, others) {
  const id = row.id || crypto.randomUUID();
  const primary = { ...row, id, cohost_of_booking_id: null };
  const shadows = others.map(host => ({
    ...ownerColumns(row.owner_type, row.owner_id),
    id: crypto.randomUUID(),
    cohost_of_booking_id: id,
    host_user_id: host,
    page_id: row.page_id,
    event_type_id: row.event_type_id,
    start_at: row.start_at,
    end_at: row.end_at,
    status: row.status,
    location_mode: row.location_mode,
    buffer_before_min: row.buffer_before_min,
    buffer_after_min: row.buffer_after_min,
    enforce_exclusive: row.enforce_exclusive,
    recurrence_group_id: row.recurrence_group_id,
    created_via: row.created_via,
    intake_answers: {},
    policy_snapshot: {},
  }));
  // Different services can share the same hosts in opposite priority order.
  // Take host locks in a consistent order without changing the lead host.
  const rows = [primary, ...shadows].sort((a, b) => a.host_user_id.localeCompare(b.host_user_id));
  const { data, error } = await supabaseAdmin.from('Booking').insert(rows).select('*');
  if (error) return { error };
  // PostgREST does not promise that the first returned row is the primary.
  const received = new Map(Array.isArray(data) ? data.map(booking => [booking?.id, booking]) : []);
  const complete = expected => {
    const saved = received.get(expected.id);
    return saved && saved.cohost_of_booking_id === expected.cohost_of_booking_id
      && saved.host_user_id === expected.host_user_id && saved.status === row.status
      && saved.owner_id === row.owner_id && saved.owner_type === row.owner_type
      && saved.event_type_id === row.event_type_id && Date.parse(saved.start_at) === Date.parse(row.start_at)
      && Date.parse(saved.end_at) === Date.parse(row.end_at)
      && saved.buffer_before_min === row.buffer_before_min && saved.buffer_after_min === row.buffer_after_min
      && saved.enforce_exclusive === row.enforce_exclusive;
  };
  if (data?.length !== rows.length || received.size !== rows.length || !rows.every(complete)) {
    throw new BookingError("We couldn't verify the whole team. Check your bookings before trying again.", 503, 'BOOKING_UNAVAILABLE');
  }
  return { data: received.get(id) };
}

/**
 * The manage link of someone's own booking, for opening it on any device they sign in on: a customer with an account is
 * never emailed one. Worked out from the booking, the person and the server's own key (manageLinkKey, as
 * holidayCards.cardLinkToken is), so asking again answers the same link and keeps one row; only its hash is stored. A
 * booking past its 90 days answers one too: its customer, signed in, can still read it (never change it).
 * @param {{ id: string, email?: string, emailConfirmed?: boolean|null }} user  the signed-in person (req.user)
 * @returns {Promise<string|null>} null when there is no such booking, or it isn't theirs
 */
async function manageTokenFor(bookingId, user) {
  const { data: booking, error } = await supabaseAdmin.from('Booking').select('id, start_at, invitee_user_id, invitee_email').eq('id', bookingId).maybeSingle();
  if (error && error.code !== '22P02') throw error;
  if (!booking || !(await isTheirs(booking, user))) return null;
  const key = manageLinkKey();
  if (!key) throw new Error('No key to make a manage link with');
  const token = crypto.createHmac('sha256', key).update(`pantopus:booking-manage:v1:${booking.id}:${user.id}`).digest('hex');
  const { error: saveError } = await supabaseAdmin.from('BookingToken')
    .upsert(manageTokenRow(booking.id, hashToken(token), Date.parse(booking.start_at)), { onConflict: 'token_hash' });
  if (saveError) throw saveError;
  return token;
}

async function createBooking({ eventType, page, startIso, durationMin, invitee = {}, intakeAnswers = {}, createdVia = 'public_link', actorUserId = null, requestedHostId = null, recurrenceGroupId = null, address = null, id = null, offerRedemptionId = null, chosenHost = null, creditId = null, guest = null, linkToken = null, wayIn = null, walkIn = false, shown = null }) {
  if (!eventType || !eventType.is_active) throw new BookingError('Event type is not available.', 404, 'EVENT_TYPE_UNAVAILABLE');
  if (creditId) await assertCreditPays(eventType, { invitee, creditId, offerRedemptionId });
  // Booked with a mail coupon (Wave E): from here on the service costs its price less the coupon, and any deposit is
  // clamped to the discounted net price so policy_snapshot matches what Stripe actually charges.
  const coupon = offerRedemptionId ? await couponForBooking(eventType, invitee, offerRedemptionId) : null;
  if (coupon) eventType = pricedWithCoupon(eventType, coupon.netSaleCents);
  assertSumsShown(eventType, shown);
  const duration = durationMin || eventType.default_duration;
  if (!(eventType.durations || [eventType.default_duration]).includes(duration)) {
    throw new BookingError('Unsupported duration.', 400, 'BAD_DURATION');
  }
  const startMs = new Date(startIso).getTime();
  if (!Number.isFinite(startMs)) throw new BookingError('Invalid start time.', 400, 'BAD_START');
  const endMs = startMs + duration * MIN_MS;
  const endIso = new Date(endMs).toISOString();

  // A paid booking is paid for by an account, or by a guest who asked to pay as one (a business's only). Reject up
  // front — before any DB writes — so we never create a phantom row.
  const priced = payments.isPriced(eventType) && !creditId;
  if (priced && !invitee.user_id && !(guest && eventType.owner_type === 'business')) {
    throw new BookingError('Paid bookings require you to sign in first.', 403, 'PAYMENT_REQUIRES_SIGNIN');
  }

  const oc = ownerColumns(eventType.owner_type, eventType.owner_id);
  if (chosenHost && (eventType.owner_type !== 'business' || eventType.assignment_mode !== 'round_robin')) {
    throw new BookingError("That person isn't available for this service.", 422, 'HOST_NOT_OFFERED');
  }

  // Fast pre-check against the engine (the DB constraint is the atomic source of truth).
  const avail = await availabilityService.isSlotAvailable({
    ownerType: eventType.owner_type,
    ownerId: eventType.owner_id,
    eventType: chosenHost ? { ...eventType, requireSelectedHost: true } : eventType,
    ...(chosenHost ? { hostUserId: chosenHost.userId } : {}),
    startIso,
    endIso,
    viewerTimezone: invitee.timezone,
  });
  if (chosenHost && (!avail.available || !avail.eligibleHosts.includes(chosenHost.userId))) {
    throw new BookingError(`${chosenHost.name} isn't free at that time.`, 409, 'HOST_UNAVAILABLE');
  }
  if (!avail.available) {
    throw new BookingError('That time is no longer available.', 409, 'SLOT_UNAVAILABLE');
  }

  await assertBookingLimits(eventType, startMs, invitee, { recurrenceGroupId });

  // Resolve host + attendees by assignment mode.
  // The host is the person whose time the booking takes, never the business: the overlap guard and everyone's busy
  // times are keyed on it, so one person can't be booked twice at once across a business's services.
  const mode = eventType.assignment_mode || 'one_on_one';
  const ownerHostId = eventType.owner_type === 'business' ? null : oc.owner_user_id;
  let hostUserId = null;
  let enforceExclusive = true;
  let attendees = [];
  if (mode === 'group') {
    hostUserId = ownerHostId || avail.eligibleHosts[0] || null;
    // Only opt out of the exclusion constraint when the slot genuinely holds more than one
    // seat. A group event left at the default seat_cap=1 would otherwise fall through BOTH
    // guards — the constraint skips enforce_exclusive=false rows, and the
    // booking_enforce_group_cap trigger returns early for cap<=1 on the assumption that the
    // constraint covers it — leaving concurrent bookings completely unguarded.
    enforceExclusive = Math.max(1, eventType.seat_cap || 1) <= 1;
  } else if (mode === 'collective') {
    hostUserId = avail.eligibleHosts[0] || ownerHostId || null;
    attendees = avail.eligibleHosts; // all required members
  } else if (mode === 'round_robin') {
    const asked = chosenHost?.userId || requestedHostId;
    const eligible = asked && avail.eligibleHosts.includes(asked) ? [asked] : avail.eligibleHosts;
    hostUserId = await pickRoundRobinHost(eventType.id, eligible);
    if (!hostUserId) throw new BookingError('No host is available for that time.', 409, 'NO_HOST');
  } else {
    // one_on_one
    hostUserId = ownerHostId || avail.eligibleHosts[0] || null;
  }

  // Group seat-cap is enforced atomically by the booking_enforce_group_cap DB trigger
  // (a non-atomic app-level pre-check here would give false confidence and races); a full
  // slot surfaces as GROUP_SLOT_FULL on insert below, mapped to 409 SLOT_FULL.

  // Paid bookings always start pending (hold until captured), and one a package pays for until its session is taken;
  // free bookings honor requires_approval.
  const status = priced || creditId || eventType.requires_approval ? 'pending' : 'confirmed';

  const row = {
    ...(id ? { id } : {}),
    event_type_id: eventType.id,
    ...oc,
    page_id: eventType.page_id,
    host_user_id: hostUserId,
    invitee_user_id: invitee.user_id || null,
    invitee_name: invitee.name || null,
    invitee_email: invitee.email || null,
    invitee_phone: invitee.phone || null,
    ...(priced && guest ? { guest_checkout_token_hash: guest.hash } : {}),
    invitee_timezone: invitee.timezone || null,
    start_at: startIso,
    end_at: endIso,
    status,
    location_mode: eventType.location_mode,
    // Done at the customer's: their address, and never the place its owner wrote for the event type, which would read as theirs.
    location_detail: (whereOf(eventType) === 'customer' ? address : address || eventType.location_detail) || null,
    intake_answers: intakeAnswers || {},
    policy_snapshot: { ...buildPolicySnapshot(eventType),
      ...(chosenHost ? { selected_host_only: true } : {}),
      // What the coupon took off: the prices above are already less it, so what is left to bill after a deposit is too.
      ...(coupon ? { coupon: { redemption_id: coupon.redemption.id, discount_cents: coupon.discountCents, label: coupon.label, list_price_cents: coupon.netSaleCents + coupon.discountCents } } : {}),
      // The use of a single-use link this was booked with (linkIsFree).
      ...(linkToken ? { one_off: { token_id: linkToken.id, used_at: linkToken.consumed_at } } : {}),
      // A business's customer who came by a link Pantopus's MCP server gave an AI assistant (payments.bookingWayIn).
      ...(wayIn === 'mcp_agent' && eventType.owner_type === 'business' ? { way_in: wayIn } : {}),
      // Called from the shop's walk-in line: nobody to write to, and their name stays in the line (walkInLine.js).
      ...(walkIn ? { walk_in: true } : {}) },
    buffer_before_min: eventType.buffer_before_min || 0,
    buffer_after_min: eventType.buffer_after_min || 0,
    enforce_exclusive: enforceExclusive,
    recurrence_group_id: recurrenceGroupId,
    created_via: createdVia,
    created_by: actorUserId,
  };

  // The primary and every required host reserve time in one statement. A last-host
  // conflict rolls back the statement, without a compensating delete that could
  // cascade into a newer reservation or leave a partial meeting on timeout.
  const others = [...new Set(attendees)].filter(uid => uid && uid !== hostUserId);
  const { data: inserted, error } = others.length
    ? await insertTeam(row, others)
    : await supabaseAdmin.from('Booking').insert(row).select('*').single();
  let booking = inserted;
  if (error) {
    if (isOverlapViolation(error) || (id && error.code === '23505')) {
      throw new BookingError('That time was just taken. Please pick another.', 409, 'SLOT_TAKEN');
    }
    if (/GROUP_SLOT_FULL/.test(error.message || '')) {
      throw new BookingError('This time is fully booked.', 409, 'SLOT_FULL');
    }
    // Another booking can take the day's last place between the availability check and the insert.
    if (/DAILY_CAP_REACHED/.test(error.message || '')) {
      throw new BookingError('This day is fully booked for this event type.', 409, 'DAILY_CAP_REACHED');
    }
    logger.error('[bookingService] insert failed', { error: error.message, errorCode: error.code });
    throw new BookingError('Could not create the booking.', 500, 'CREATE_FAILED');
  }

  // The time is theirs: now one session of their package is taken for it, and only then is it booked.
  const credit = creditId ? await payWithCredit(booking, eventType, creditId, invitee.user_id) : null;
  if (credit) booking = credit.booking;

  // Post-insert side effects (best-effort — never undo a committed booking).
  if (mode === 'round_robin') await bumpAssigneeRotation(eventType.id, hostUserId);
  if (attendees.length) {
    const { error: attErr } = await supabaseAdmin.from('BookingAttendee').insert(
      attendees.map((uid) => ({ booking_id: booking.id, user_id: uid, is_required: true, rsvp_status: 'pending' }))
    );
    if (attErr) logger.warn('[bookingService] attendee insert failed (booking still created)', { bookingId: booking.id, error: attErr.message });
  }

  // Manage token for the invitee (raw token returned once).
  const { token, hash } = generateToken();
  await supabaseAdmin.from('BookingToken').insert(manageTokenRow(booking.id, hash, startMs));

  let clientSecret = null;
  let couponVersion;
  if (priced) {
    let pay;
    try {
      pay = await payments.createPaymentForBooking({ booking, eventType, coupon, guest });
    } catch (payErr) {
      // The intent or its link may already have committed. Preserve the hold
      // until the original payment can be checked by a retry or the sweep.
      logger.error('[bookingService] payment setup uncertain', { bookingId: booking.id, code: payErr.code });
      throw new BookingError("We couldn't check this checkout. Try again in a moment.", 503, 'BOOKING_UNAVAILABLE');
    }
    if (!pay.success) {
      if (pay.cancelled) await closeUnstarted(booking);
      else if (!pay.keep) await rollbackCheckout(booking);
      throw new BookingError(pay.message || 'Payment could not be started.', pay.status || 400, pay.error || 'PAYMENT_FAILED');
    }
    clientSecret = pay.clientSecret;
    couponVersion = pay.coupon_reservation_version;
    booking.payment_id = pay.paymentId;
  }

  // A business hears of a paid booking once it is paid for (settlePaidBooking), not when its checkout opens: until then
  // its guest isn't its customer either (chargeAndConfirm records them), or a checkout nobody finished would leave one.
  if (!(priced && eventType.owner_type === 'business')) {
    // A business now knows its guest as a customer (Wave A: feature 'booking'); never fails the booking.
    void recordBookingContact(booking);
    await notify.notifyBookingEvent({
      booking,
      eventType,
      page,
      kind: booking.status === 'pending' ? 'request' : 'confirmed',
      manageToken: token,
      ...(walkIn ? { calledBy: actorUserId } : {}),
    });
  }

  return {
    booking, manageToken: token, clientSecret,
    ...(couponVersion ? { coupon_reservation_version: couponVersion } : {}),
    ...(credit ? { credit: { id: creditId, remaining: credit.remaining } } : {}),
  };
}

// Only a preflight rejection, before an intent could exist, can undo the insert.
async function rollbackCheckout(booking) {
  return againWhenBusy(() => supabaseAdmin.from('Booking').delete().eq('id', booking.id)
    .eq('updated_at', booking.updated_at).eq('status', 'pending')
    .is('payment_id', null).is('package_credit_id', null));
}

const CREDIT_ALONE = 'A session from your package is for the service alone. Take the add-ons off, or pay for this visit.';
/** Throws what the customer is told when a session of their package can't pay for this. Nothing is written. */
async function assertCreditPays(eventType, { invitee, creditId, offerRedemptionId }) {
  if (!invitee?.user_id) throw new BookingError('Sign in to use a session from your package.', 403, 'SIGNIN_FOR_CREDIT');
  if (eventType.added) throw new BookingError(CREDIT_ALONE, 422, 'CREDIT_WITH_ADD_ONS');
  if (offerRedemptionId) throw new BookingError('Use a session from your package or a coupon, not both.', 422, 'CREDIT_WITH_COUPON');
  if (!(eventType.price_cents > 0)) throw new BookingError("There's nothing to pay for this, so your package keeps its session.", 422, 'CREDIT_NOT_NEEDED');
  const refusal = await packages.creditRefusal({ creditId, userId: invitee.user_id,
    target: { owner_type: eventType.owner_type, owner_id: eventType.owner_id, event_type_id: eventType.id } });
  if (refusal) throw new BookingError(refusal.message, refusal.status, refusal.error);
}

/**
 * Takes one session for a booking just made, then confirms it (or leaves it for the business to approve). When the session
 * can't be taken the booking is undone, so its time is free again and nothing was used.
 * @returns {Promise<{ booking: Object, remaining: number }>}
 */
async function payWithCredit(booking, eventType, creditId, userId) {
  let used;
  try {
    // Another booking may take a session of the same package at this moment.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      used = await packages.redeemForBooking({ bookingId: booking.id, creditId, userId });
      if (used.success || used.error !== 'REDEEM_CONFLICT') break;
    }
  } catch (err) {
    logger.error('[bookingService] package session not taken', { bookingId: booking.id, error: err.message });
    used = { success: false };
  }
  if (!used.success) {
    await againWhenBusy(() => supabaseAdmin.from('Booking').delete().eq('id', booking.id).is('package_credit_id', null));
    throw new BookingError(used.message || "We couldn't use a session from your package. Please try again.", 409, used.error || 'REDEEM_CONFLICT');
  }
  const paid = { ...booking, package_credit_id: creditId };
  if (eventType.requires_approval) return { booking: paid, remaining: used.remaining };
  const confirmed = await transitionBooking(booking.id, ['pending'], { status: 'confirmed' });
  if (confirmed) await syncCohostSiblings(booking.id, { status: 'confirmed' });
  return { booking: confirmed || (await getBookingContext(booking.id))?.booking || paid, remaining: used.remaining };
}

// Why a booking nobody paid for was let go.
const NOT_PAID_IN_TIME = 'Payment was not completed in time.';
const NOT_ANSWERED = 'The business didn’t answer in time.';
const NOT_STARTED = 'Payment was not started.';

/**
 * Whether a used-up single-use link is good again: the booking made by that very use of it was let go without being paid
 * for. Whoever has the link may then book with it, at any of its times. A booking that was paid for, was free, or was
 * cancelled by anyone keeps its link used, and so does one that is still being made.
 * @param {Object} link  the BookingToken row
 */
async function linkIsFree(link) {
  if (!link.single_use || !link.consumed_at || !link.event_type_id) return false;
  const made = await bookingForLinkUse(link);
  return Boolean(made) && made.status === 'cancelled' && [NOT_PAID_IN_TIME, NOT_STARTED].includes(made.cancel_reason)
    && made.policy_snapshot.price_cents > 0 && !made.package_credit_id && !made.payment?.captured_at;
}

// Check this claim, including a booking whose receipt has not been written.
// Uncertain reads must leave the link consumed.
async function bookingForLinkUse(link) {
  const { data, error } = await supabaseAdmin.from('Booking')
    .select('status, cancel_reason, package_credit_id, policy_snapshot, payment:payment_id(captured_at)')
    .eq('event_type_id', link.event_type_id).eq('policy_snapshot->one_off->>token_id', link.id)
    .eq('policy_snapshot->one_off->>used_at', link.consumed_at)
    .is('cohost_of_booking_id', null).maybeSingle();
  if (error) throw new BookingError('Bookings are unavailable right now. Please try again.', 503, 'BOOKING_UNAVAILABLE');
  return data;
}

// How many times one person can book the same service at the same time again, after each was cancelled.
const MAX_SAME = 20;
const OPEN = ['pending', 'confirmed'];
// A first tap that is still starting its payment is waited for, this long; one this old never will.
const STARTING_MS = 5000;
const NEVER_STARTED_MS = 60 * 1000;
const stillBooking = () => new BookingError("We're still booking this. Please try again in a moment.", 409, 'BOOKING_IN_PROGRESS');

/**
 * Books a business's service once, for a customer who is signed in: their second tap, or a try after an answer that was
 * lost, is answered with the booking they made and not "that time was just taken". Anyone else's is createBooking.
 * @param {Object} args  as createBooking
 * @param {Object|null} user  the signed-in person (req.user)
 * @returns {Promise<{ booking, manageToken, clientSecret, again?: true }>}
 */
async function bookOnce(args, user) {
  const { invitee } = args;
  const startMs = Date.parse(args.startIso);
  if (args.eventType?.owner_type !== 'business' || !schedulingOn() || !invitee?.user_id || invitee.user_id !== user?.id || !Number.isFinite(startMs)) {
    return createBooking(args);
  }
  if (args.eventType.added?.gone) args = withKept(args, await openBookingOf(args.eventType, startMs, user));
  const { eventType } = args;
  const made = await alreadyBooked(eventType, startMs, user, () => args);
  if (made) return { ...made, eventType };
  try {
    return await createBooking({ ...args, id: await freeBookingId(eventType, startMs, user) });
  } catch (err) {
    // What is in the way may be this same booking, made by the other of two taps.
    const meanwhile = err.statusCode === 409 ? await alreadyBooked(eventType, startMs, user, () => args) : null;
    if (!meanwhile) throw err;
    return meanwhile;
  }
}

/**
 * Books a service for a guest who pays for it, once per checkout: a second tap, or a try after a lost answer, carries the
 * same request and so the same receipt token, and is answered with the booking it made. `receipt` is that token
 * (guestCheckout.receiptToken); the manage link is worked out from it, so it can be answered again too.
 */
async function bookAsGuest(args, receipt) {
  if (args.eventType.added?.gone) args = withKept(args, await bookingOfCheckout(args.eventType, receipt));
  const { eventType, guest } = args;
  const startMs = Date.parse(args.startIso);
  const made = await guestBooked(eventType, args, receipt);
  if (made) return { ...made, eventType };
  try {
    const id = Number.isFinite(startMs) ? await freeBookingId(eventType, startMs, { id: `guest-${guest.ref}` }) : null;
    const booked = await createBooking({ ...args, id });
    return { ...booked, manageToken: await guestManageToken(booked.booking, receipt) };
  } catch (err) {
    const meanwhile = err.statusCode === 409 ? await guestBooked(eventType, args, receipt) : null;
    if (!meanwhile) throw err;
    return meanwhile;
  }
}

/**
 * Sent with an add-on that isn't offered any more, by somebody who has this very booking: `args` as that booking was made,
 * so that it is found as ever. It can't be booked anew (`gone`). Throws the refusal when this booking isn't there.
 */
function withKept(args, booking) {
  const eventType = asKept(booking, args.eventType);
  return { ...args, eventType, durationMin: lengthWith(eventType, args.durationMin),
    shown: { ...args.shown, changed: null, gone: args.eventType.added.gone } };
}

// A used link can resume only the hold made by this particular use of it.
function sameLinkUse(booking, link) {
  const use = booking.policy_snapshot?.one_off;
  return use?.token_id === link.id && Date.parse(use?.used_at) === Date.parse(link.consumed_at);
}

/** The open booking this person has of a service at a time. */
async function openBookingOf(eventType, startMs, user) {
  const { data, error } = await supabaseAdmin.from('Booking').select('*').eq('event_type_id', eventType.id).eq('invitee_user_id', user.id)
    .eq('start_at', new Date(startMs).toISOString()).in('status', OPEN).is('cohost_of_booking_id', null).order('created_at').limit(1).maybeSingle();
  if (error) throw new BookingError('Bookings are unavailable right now. Please try again.', 503, 'BOOKING_UNAVAILABLE');
  return data;
}

/** The last booking a guest's checkout made of a service, open or not. */
async function bookingOfCheckout(eventType, receipt) {
  const { data, error } = await supabaseAdmin.from('Booking').select('*').eq('guest_checkout_token_hash', receipt.hash)
    .eq('event_type_id', eventType.id).is('cohost_of_booking_id', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new BookingError('Bookings are unavailable right now. Please try again.', 503, 'BOOKING_UNAVAILABLE');
  return data;
}

// A duplicate submission cannot turn an existing appointment into a named visit.
function assertSameChoice(booking, chosenHost) {
  if (chosenHost && (!selectedHostOnly(booking) || chosenHost.userId !== booking.host_user_id)) {
    throw new BookingError('You already booked this time. Check your booking before choosing someone.', 409, 'BOOKING_CHANGED');
  }
}

const checkoutChanged = () => new BookingError(
  'This checkout no longer matches. Check your original booking before trying again.', 409, 'BOOKING_CHANGED',
);

// Nor one with other add-ons, paid now or after: nothing is added to a booking, or taken off it, by booking again.
function assertSameAddOns(booking, eventType) {
  if (sameAddOns(booking, eventType)) return;
  throw new BookingError('You already booked this time with other add-ons. Check that booking first.', 409, 'BOOKING_CHANGED');
}

/** "3:40 PM" on the clock of the place a service is done at (its location's, or the business's main one when it names none); null when that isn't known. */
async function clockAtPlace(eventType, ms) {
  if (!Number.isFinite(ms)) return null;
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, timezone, location')
    .eq('business_user_id', eventType.owner_id).eq('is_active', true).order('is_primary', { ascending: false }).order('created_at');
  const place = error ? null : eventType.location_id ? data.find((one) => one.id === eventType.location_id) : data[0];
  const zone = place && require('./businessHours').locationZone(place);
  return zone ? new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone }).replace(/\s/g, ' ') : null;
}

/**
 * Asked for again with the same add-ons at another price: theirs changed since, or the page shows other sums than this
 * booking was made at. The booking stays at the price they agreed to, and no card request goes to a page that shows another.
 * `state` in the answer: 'held' while its card payment is open (`unpaid`), to finish or to let go (dropUnpaid); 'requested'
 * while the business hasn't said yes to it; 'booked' after. `wayTo` makes the way to it, as the answer to an unchanged repeat has it. Only for a booking that is theirs and open.
 */
async function assertSamePrice(booking, eventType, { shown, unpaid, wayTo }) {
  const { total_cents: total, price_cents: charged, deposit_cents: deposit } = booking.policy_snapshot;
  const now = charged > 0 ? payments.chargeNowCents({ ...eventType, pay_when: 'booking', price_cents: total, deposit_cents: deposit }) : 0;
  if (asAgreed(booking, eventType).price_cents === eventType.price_cents && (!shown || (shown.now === now && shown.total === total))) return;
  const sum = require('../businessMoney/shared').money(total);
  const until = unpaid ? await clockAtPlace(eventType, bookingMoney.payUntilMs(booking)) : null;
  const requested = !unpaid && booking.status === 'pending';
  // Never answered, and its time is over: the business can't say yes any more (approveBooking), so nothing stands at that price.
  if (requested && Date.parse(booking.end_at) <= Date.now()) throw termsChanged();
  const said = unpaid
    ? `The price has changed since. This time is held for you at ${sum}, the price you agreed to${until ? `, until ${until}` : ''}. Finish paying to keep it.`
    : requested ? `The price has changed since. You already asked for this time at ${sum}, the price you agreed to.`
      : `The price has changed since. This time is already yours at ${sum}, the price you agreed to.`;
  const err = new BookingError(said, 409, 'BOOKED_AT_AGREED_PRICE');
  err.theirs = { state: unpaid ? 'held' : requested ? 'requested' : 'booked', ...await wayTo() };
  throw err;
}

// A retry can find the same service and start but a different visit length.
// Never return that receipt as confirmation of the newly requested time.
function assertSameInterval(booking, eventType, startMs, requested) {
  assertSameAddOns(booking, eventType);
  const minutes = requested?.durationMin ?? eventType.default_duration;
  if (!Number.isSafeInteger(minutes) || minutes <= 0 || !Number.isFinite(startMs)
    || Date.parse(booking.start_at) !== startMs || Date.parse(booking.end_at) !== startMs + minutes * MIN_MS) {
    throw checkoutChanged();
  }
}

// The booking freezes the service price after a coupon. Its payment can be for just the deposit.
// Never infer the original gross from that smaller payment or substitute a new coupon.
function originalCharge(eventType, policy, requested) {
  if (!policy || policy.quote_id || eventType.pay_when !== 'booking' || !payments.isPriced(eventType)
    || !Number.isSafeInteger(eventType.price_cents) || eventType.currency?.toUpperCase() !== 'USD') throw checkoutChanged();
  const coupon = policy.coupon;
  const redemption = requested?.offerRedemptionId || null;
  if ((coupon?.redemption_id || null) !== redemption || (coupon && requested?.creditId)) throw checkoutChanged();
  let priced = eventType;
  if (coupon) {
    if (!redemption || coupon.list_price_cents !== eventType.price_cents
      || !Number.isSafeInteger(coupon.discount_cents) || coupon.discount_cents <= 0
      || coupon.list_price_cents - coupon.discount_cents !== policy.total_cents) throw checkoutChanged();
    // The original net and deposit cap, without reserving or recalculating a coupon.
    priced = pricedWithCoupon(eventType, policy.total_cents);
  }
  const expected = buildPolicySnapshot(priced);
  if (Object.entries(expected).some(([key, value]) => value == null || !isDeepStrictEqual(policy[key], value))) throw checkoutChanged();
  const payable = payments.chargeNowCents(priced);
  if (!Number.isSafeInteger(payable) || payable <= 0) throw checkoutChanged();
  return payable;
}

// Check the saved receipt before payingFor can settle or release anything. An ordinary booking
// takes neither tax nor tip at this step. The payment writer omits zero tax and absent coupons.
async function assertOriginalCheckout(booking, eventType, startMs, requested) {
  const minutes = requested?.durationMin ?? eventType.default_duration;
  assertSameInterval(booking, eventType, startMs, requested);
  const chosen = requested?.chosenHost;
  if (booking.owner_type !== 'business' || eventType.owner_type !== 'business' || booking.owner_id !== eventType.owner_id
    || booking.event_type_id !== eventType.id || booking.package_credit_id || booking.location_mode !== eventType.location_mode
    || !eventType.durations?.includes(minutes)
    || selectedHostOnly(booking) !== Boolean(chosen) || (chosen && chosen.userId !== booking.host_user_id)) throw checkoutChanged();
  const policy = booking.policy_snapshot;
  const payable = originalCharge(eventType, policy, requested);
  // Only an exact match can reach the existing timeout for a checkout that never started.
  if (isUnstarted(booking)) return;
  if (!booking.payment_id) throw stillBooking();
  const { data: payment, error } = await supabaseAdmin.from('Payment')
    .select('id, booking_id, payment_type, sold_type, sold_id, payer_id, is_guest, payee_id, amount_subtotal, amount_total, currency, tip_cents, metadata')
    .eq('id', booking.payment_id).maybeSingle();
  if (error) throw new BookingError("We couldn't check this checkout. Try again in a moment.", 503, 'BOOKING_UNAVAILABLE');
  const meta = payment?.metadata;
  if (!payment || payment.id !== booking.payment_id || payment.payment_type !== 'booking_payment' || payment.booking_id !== booking.id
    || payment.sold_type !== 'booking' || payment.sold_id !== booking.id || payment.payee_id !== booking.owner_id
    || payment.payer_id !== booking.invitee_user_id || (!booking.invitee_user_id && !payment.is_guest)
    || meta?.kind !== 'booking' || meta.booking_id !== booking.id || meta.event_type_id !== eventType.id
    || meta.business_user_id !== booking.owner_id || payment.currency?.toUpperCase() !== 'USD'
    || payment.amount_total !== payable || payment.amount_subtotal !== payable || (payment.tip_cents ?? 0) !== 0
    || (meta.tax_cents ?? 0) !== 0 || (policy.tax_cents ?? 0) !== 0
    || (meta.offer_redemption_id ?? null) !== (policy.coupon?.redemption_id ?? null)
    || (meta.coupon_discount_cents ?? 0) !== (policy.coupon?.discount_cents ?? 0)) throw checkoutChanged();
}

/** The booking this guest's checkout already made, with the way to pay for it; null when there is none to answer with. */
async function guestBooked(eventType, args, receipt, usedLink = null) {
  const read = () => bookingOfCheckout(eventType, receipt);
  let booking = await read();
  for (const until = Date.now() + STARTING_MS; booking && isUnstarted(booking) && Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    booking = await read();
  }
  if (!booking || (usedLink && !sameLinkUse(booking, usedLink))) return null;
  if (OPEN.includes(booking.status) && args.chosenHost && args.chosenHost.userId !== booking.host_user_id) {
    assertSameChoice(booking, args.chosenHost);
  }
  let clientSecret = null;
  // Nothing of it is changed or paid for from a page that showed another price or other terms.
  const asReviewed = async () => {
    if (!eventType.added) return;
    await assertSamePrice(booking, eventType, { shown: args.shown, unpaid: Boolean(clientSecret),
      wayTo: async () => ({ manageToken: await guestManageToken(booking, receipt), guest_receipt_token: receipt.token }) });
    if (args.shown?.changed) throw args.shown.changed;
  };
  if (booking.status === 'pending') {
    let pay;
    try {
      await assertOriginalCheckout(booking, asAgreed(booking, eventType), Date.parse(args.startIso), args);
      pay = await payingFor(booking);
    } catch (err) {
      if (err instanceof BookingError) throw err;
      logger.warn('[bookingService] payment of a guest booking unchecked', { bookingId: booking.id, error: err.message });
      throw new BookingError("We couldn't check this booking. Please try again in a moment.", 503, 'BOOKING_UNAVAILABLE');
    }
    if (pay.closed) {
      // payingFor may return its pre-release snapshot. Never give that stale
      // pending booking to the guest or detach a replacement checkout.
      const current = await read();
      if (!current) return null;
      if (current.id !== booking.id || OPEN.includes(current.status)) throw stillBooking();
      booking = current;
    } else {
      ({ booking, clientSecret = null } = pay);
      if (clientSecret && Date.now() >= bookingMoney.payUntilMs(booking)) throw stillBooking();
      await asReviewed();
      if (clientSecret) booking = await withDetails(booking, eventType, { ...args, emailToo: true });
    }
  }
  if (OPEN.includes(booking?.status)) {
    assertSameInterval(booking, eventType, Date.parse(args.startIso), args);
    assertSameChoice(booking, args.chosenHost);
    await asReviewed();
    return { booking, manageToken: await guestManageToken(booking, receipt), clientSecret, again: true };
  }
  // Let go without being paid for: this checkout may book again, and its token opens the new booking alone.
  const payment = booking?.payment_id ? await supabaseAdmin.from('Payment').select('captured_at').eq('id', booking.payment_id).maybeSingle() : { data: null };
  if (payment.error || payment.data?.captured_at) throw new BookingError('This booking was cancelled.', 409, 'BOOKING_CLOSED');
  const { error } = await supabaseAdmin.from('Booking').update({ guest_checkout_token_hash: null })
    .eq('id', booking.id).eq('guest_checkout_token_hash', receipt.hash).eq('status', booking.status);
  if (error) throw new BookingError('Bookings are unavailable right now. Please try again.', 503, 'BOOKING_UNAVAILABLE');
  return null;
}

/** A guest's manage link, worked out from their receipt token and the booking: asked again, it is the same one. */
async function guestManageToken(booking, receipt) {
  const token = crypto.createHmac('sha256', receipt.token).update(`pantopus:booking-manage:guest:v1:${booking.id}`).digest('hex');
  const { error } = await supabaseAdmin.from('BookingToken')
    .upsert(manageTokenRow(booking.id, hashToken(token), Date.parse(booking.start_at)), { onConflict: 'token_hash' });
  if (error) throw error;
  return token;
}

/** A new manage link for the email that tells a guest their paid booking is made; undefined for an account (My bookings). */
async function emailManageToken(booking) {
  if (booking.invitee_user_id || !booking.invitee_email) return undefined;
  const { token, hash } = generateToken();
  const { error } = await supabaseAdmin.from('BookingToken').insert(manageTokenRow(booking.id, hash, Date.parse(booking.start_at)));
  if (error) logger.warn('[bookingService] guest emailed without a manage link', { bookingId: booking.id, error: error.message });
  return error ? undefined : token;
}

/** The id a booking of this person's, of this service at this time, is made with: two at once can't both be. */
async function freeBookingId(eventType, startMs, user) {
  const { uuidFrom } = require('../businessMoney/invoicePayments');
  const ids = Array.from({ length: MAX_SAME }, (_, n) => uuidFrom(`booking:${eventType.id}:${user.id}:${startMs}:${n}`));
  const { data, error } = await supabaseAdmin.from('Booking').select('id').in('id', ids);
  if (error) throw new BookingError('Bookings are unavailable right now. Please try again.', 503, 'BOOKING_UNAVAILABLE');
  const used = new Set(data.map((b) => b.id));
  return ids.find((next) => !used.has(next)) || null;
}

/**
 * Priced bookings whose payment, or package session, was never begun because the process stopped just after they were
 * saved: nobody can finish them, so each gives its time back. Run with the unpaid sweep. Answers how many.
 */
async function sweepUnstarted({ limit = 100 } = {}) {
  const { data, error } = await supabaseAdmin.from('Booking').select('*')
    .eq('status', 'pending').is('payment_id', null).is('package_credit_id', null).is('cohost_of_booking_id', null)
    .gt('policy_snapshot->price_cents', 0).lte('created_at', new Date(Date.now() - 10 * MIN_MS).toISOString())
    .gte('start_at', new Date(Date.now() - DAY_MS).toISOString()).order('created_at').limit(limit);
  if (error) {
    logger.warn('[bookingService] unstarted bookings unread', { error: error.message });
    return 0;
  }
  let released = 0;
  for (const booking of (data || []).filter(isUnstarted)) {
    if (await releaseUnstarted(booking)) released += 1;
  }
  return released;
}

// A payment is written before its id is set on Booking. Keep a partial link for repair.
// Recheck the original row version, payment and package in the release itself.
async function releaseUnstarted(booking) {
  if (!isUnstarted(booking) || !booking.updated_at) return false;
  const { data: linked, error: readError } = await supabaseAdmin.from('Payment').select('id, stripe_payment_intent_id, metadata')
    .or(`booking_id.eq.${booking.id},and(sold_type.eq.booking,sold_id.eq.${booking.id})`).limit(2);
  if (readError || !Array.isArray(linked) || linked.length > 1) return false;
  if (linked.length) {
    const decision = await payments.recoverCheckout(booking, linked[0]);
    // On recovery, the next read uses the ordinary linked checkout checks.
    if (!decision.cancelled) return false;
  }
  return closeUnstarted(booking);
}

async function closeUnstarted(booking) {
  const { data, error } = await againWhenBusy(() => supabaseAdmin.from('Booking')
    .update({ status: 'cancelled', cancel_reason: NOT_STARTED, ics_sequence: (booking.ics_sequence || 0) + 1, updated_at: new Date().toISOString() })
    .eq('id', booking.id).eq('updated_at', booking.updated_at).eq('status', 'pending')
    .is('payment_id', null).is('package_credit_id', null).select('id').maybeSingle());
  if (error || !data) return false;
  await syncCohostSiblings(booking.id, { status: 'cancelled' });
  return true;
}

/** A booking with no payment left to make or give back is let go, quietly; a coupon still held for it is its customer's again. */
async function giveBackTime(booking, reason) {
  const closed = await transitionBooking(booking.id, ['pending'], { status: 'cancelled', cancel_reason: reason, ics_sequence: (booking.ics_sequence || 0) + 1 });
  if (!closed) return;
  await payments.releaseCouponOfBooking(booking);
  await syncCohostSiblings(booking.id, { status: 'cancelled' });
}

/** True for a booking that has to be paid for and has no payment: it was never begun, or never joined to the booking. */
const hasNoPayment = (b) => !b.payment_id && !b.package_credit_id && b.policy_snapshot?.price_cents > 0;

const paymentUnchecked = (ending) => new BookingError(`We couldn't check the payment, so this booking isn't ${ending} yet. Please try again.`,
  503, 'CANCEL_PAYMENT_UNAVAILABLE');

/** The payment a booking has by now: its checkout may have joined one since the booking was read. Throws when it can't be read. */
async function readPaymentId(bookingId, ending) {
  const { data, error } = await supabaseAdmin.from('Booking').select('payment_id').eq('id', bookingId).maybeSingle();
  if (error || !data) throw paymentUnchecked(ending);
  return data.payment_id;
}

/**
 * A request about to end whose payment names it, and was never written on it: an older server could lose that, and tell
 * the host all the same. It is joined now, so that ending it lets the card go and tells its customer so. One without the
 * booking's name was never offered to anybody, and is the sweep's (releaseUnstarted). Throws, before anything ends, when
 * the payment can't be checked or isn't the only one: ended without it, the card would stay held.
 * @param {'declined'|'cancelled'} ending
 */
async function joinLostPayment(booking, ending) {
  if (!isUnstarted(booking) || booking.cohost_of_booking_id) return;
  const { data: found, error } = await supabaseAdmin.from('Payment').select('id')
    .eq('payment_type', 'booking_payment').eq('booking_id', booking.id).limit(2);
  if (error || !Array.isArray(found)) throw paymentUnchecked(ending);
  if (!found.length) return;
  if (found.length > 1) {
    logger.error('[bookingService] more than one payment names a booking without one', { bookingId: booking.id });
    throw paymentUnchecked(ending);
  }
  const { data: joined, error: joinError } = await supabaseAdmin.from('Booking').update({ payment_id: found[0].id })
    .eq('id', booking.id).is('payment_id', null).select('payment_id').maybeSingle();
  if (joinError) throw paymentUnchecked(ending);
  // No row: its checkout joined it just now.
  booking.payment_id = joined ? joined.payment_id : await readPaymentId(booking.id, ending);
  if (!booking.payment_id) throw paymentUnchecked(ending);
}

/** True for a booking that takes a payment which was never begun. */
const isUnstarted = (b) => b.status === 'pending' && hasNoPayment(b);

/**
 * Where a business's booking that waits to be paid for stands. Stripe says first whether it was paid.
 * @returns {Promise<{ booking: Object, paid?: boolean, clientSecret?: string, closed?: boolean }>} clientSecret: the way to
 *   pay it; closed: its time was let go. Throws BOOKING_IN_PROGRESS while it is being made, or paid.
 */
async function payingFor(booking) {
  if (isUnstarted(booking)) {
    const age = Date.now() - Date.parse(booking.created_at);
    if (!Number.isFinite(age) || age < NEVER_STARTED_MS || !(await releaseUnstarted(booking))) throw stillBooking();
    return { booking, closed: true };
  }
  const settled = await settlePaidBooking(booking.id);
  const now = settled?.booking || booking;
  if (!OPEN.includes(now.status)) return { booking: now, closed: true };
  if (now.status !== 'pending' || settled?.paid) return { booking: now, paid: true };
  const pay = await payments.wayToPay(now.payment_id);
  if (pay.closed) {
    await giveBackTime(now, NOT_PAID_IN_TIME);
    return { booking: now, closed: true };
  }
  if (!pay.clientSecret) throw stillBooking();
  return { booking: now, clientSecret: pay.clientSecret };
}

/**
 * "Finish paying": the way to pay for a business's booking its customer left unpaid, for that customer, signed in. Throws
 * BookingErrors; anything else is a payment that couldn't be checked.
 * @returns {Promise<{ booking: Object, paid: boolean, clientSecret: string|null }>} paid: it was already, or the card is held
 */
async function finishPaying(booking, user, guestToken = null) {
  const theirs = user ? booking.invitee_user_id === user.id : require('../guestCheckout').opens('booking', booking, guestToken);
  if (!theirs) throw new BookingError('Sign in with the account you booked with to pay.', 403, 'NOT_YOUR_BOOKING');
  const letGo = () => new BookingError("This time wasn't paid for, so it was let go. You can book again.", 409, 'BOOKING_CLOSED');
  if (['cancelled', 'declined'].includes(booking.status)) throw new BookingError('This booking was cancelled.', 409, 'BOOKING_CLOSED');
  if (booking.owner_type !== 'business' || !(booking.payment_id || isUnstarted(booking))) {
    throw new BookingError("There's nothing to pay for this booking.", 409, 'NOTHING_TO_PAY');
  }
  if (booking.status !== 'pending') return { booking, paid: true, clientSecret: null };
  await assertMayBook(booking, user);
  const pay = await payingFor(booking);
  if (pay.closed) throw letGo();
  if (pay.clientSecret && Date.now() >= bookingMoney.payUntilMs(pay.booking)) {
    try {
      await letGoUnpaid(pay.booking.id);
    } catch (err) {
      throw err.code === 'BAD_STATE' ? stillBooking() : err; // paid, or let go, this moment
    }
    throw letGo();
  }
  return { booking: pay.booking, paid: !pay.clientSecret, clientSecret: pay.clientSecret || null };
}

/**
 * Lets go of a time held for a card payment nobody finished, before it runs out: its customer doesn't want it at that price.
 * Nothing was taken, and the business never heard of it. Stripe says first whether it was paid meanwhile: then it stays.
 */
async function dropUnpaid(booking) {
  if (!OPEN.includes(booking.status)) return;
  const paid = () => new BookingError("You've paid for this booking, so it's yours.", 409, 'ALREADY_PAID');
  if (booking.owner_type !== 'business' || booking.status !== 'pending' || !(booking.payment_id || isUnstarted(booking))) throw paid();
  const pay = await payingFor(booking);
  if (pay.closed) return;
  if (!pay.clientSecret) throw paid();
  try {
    await letGoUnpaid(booking.id);
  } catch (err) {
    if (err.code !== 'BAD_STATE') throw err;
    const now = await payingFor(pay.booking); // it changed this moment: paid, most likely
    if (!now.closed) throw now.paid ? paid() : stillBooking();
  }
}

/**
 * A booking nobody has paid for yet, with the details its customer has just sent: they may have gone back from paying to
 * correct them. Checked as createBooking checks them; the same ones change nothing. Throws when they can't be saved.
 * @param {Object} details  as createBooking's: { durationMin, invitee, intakeAnswers, address }; `emailToo` for a guest,
 *   whose booking and receipt are known by the email they typed
 */
async function withDetails(booking, eventType, { durationMin, invitee, intakeAnswers, address, chosenHost, emailToo = false }) {
  const minutes = durationMin || eventType.default_duration;
  if (!(eventType.durations || [eventType.default_duration]).includes(minutes)) throw new BookingError('Unsupported duration.', 400, 'BAD_DURATION');
  const endMs = Date.parse(booking.start_at) + minutes * MIN_MS;
  const moved = endMs !== Date.parse(booking.end_at);
  const asked = {
    invitee_name: invitee.name || null, invitee_phone: invitee.phone || null, invitee_timezone: invitee.timezone || null, intake_answers: intakeAnswers || {},
    ...(address ? { location_detail: address } : {}),
    ...(emailToo && invitee.email ? { invitee_email: invitee.email } : {}),
  };
  const patch = Object.fromEntries(Object.entries(asked).filter(([field, value]) => !isDeepStrictEqual(value, booking[field])));
  // First available may have assigned the very person the customer now chooses on the way back to payment.
  const named = chosenHost && booking.owner_type === 'business' && chosenHost.userId === booking.host_user_id;
  if (named && !selectedHostOnly(booking)) patch.policy_snapshot = { ...booking.policy_snapshot, selected_host_only: true };
  // Another email has limits of its own. This booking already has its place in the day.
  if (patch.invitee_email) await assertBookingLimits({ ...eventType, daily_cap: 0 }, Date.parse(booking.start_at), invitee);
  if (moved || patch.policy_snapshot) {
    const endIso = new Date(endMs).toISOString();
    const avail = await availabilityService.isSlotAvailable({
      ownerType: booking.owner_type, ownerId: booking.owner_id,
      eventType: named || selectedHostOnly(booking) ? { ...eventType, requireSelectedHost: true } : eventType,
      startIso: booking.start_at, endIso, hostUserId: booking.host_user_id,
      viewerTimezone: invitee.timezone, excludeBookingId: booking.id,
    });
    if (!avail.available) throw new BookingError('That time is no longer available.', 409, 'SLOT_UNAVAILABLE');
    if (moved) patch.end_at = endIso;
  }
  if (!Object.keys(patch).length) return booking;
  if (emailToo && (patch.invitee_email || 'invitee_name' in patch)) await correctGuestPayment(booking.payment_id, invitee);
  const { data, error } = await updateWithChoice(booking, { ...patch, updated_at: new Date().toISOString() })
    .eq('status', 'pending').select('*').maybeSingle();
  if (isOverlapViolation(error)) throw new BookingError('That time was just taken. Please pick another.', 409, 'SLOT_TAKEN');
  if (error) {
    logger.error('[bookingService] new details not saved', { bookingId: booking.id, errorCode: error.code });
    throw new BookingError("We couldn't save your changes. Please try again in a moment.", 503, 'BOOKING_UNAVAILABLE');
  }
  if (!data) throw stillBooking(); // paid for or let go this moment: asked again, it is read as it is then
  if (moved) {
    await syncCohostSiblings(booking.id, { end_at: data.end_at });
    await payments.movePayout(data);
  }
  return data;
}

async function correctGuestPayment(paymentId, { email, name }) {
  try {
    await require('../guestCheckout').correctPayment(paymentId, { email, name });
  } catch (err) {
    if (!err.statusCode) throw err;
    throw new BookingError(err.message, err.statusCode, err.code);
  }
}

/**
 * This person's booking of this service at this time, as createBooking answers one, with the way to pay if it isn't paid
 * yet; null when there is none.
 * @param {() => Object} [details]  the details they sent this time, kept while it isn't paid (withDetails)
 */
async function alreadyBooked(eventType, startMs, user, details = null, usedLink = null) {
  const read = () => openBookingOf(eventType, startMs, user);
  let booking = await read();
  for (const until = Date.now() + STARTING_MS; booking && isUnstarted(booking) && Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    booking = await read();
  }
  if (!booking || (usedLink && !sameLinkUse(booking, usedLink))) return null;
  let clientSecret = null;
  let requested;
  // Nothing of it is changed or paid for from a page that showed another price or other terms.
  const asReviewed = async () => {
    if (!eventType.added) return;
    await assertSamePrice(booking, eventType, { shown: requested?.shown, unpaid: Boolean(clientSecret),
      wayTo: async () => ({ manageToken: await manageTokenFor(booking.id, user) }) });
    if (requested?.shown?.changed) throw requested.shown.changed;
  };
  if (booking.status === 'pending' && (booking.payment_id || isUnstarted(booking))) {
    try {
      requested = details?.();
      await assertOriginalCheckout(booking, asAgreed(booking, eventType), startMs, requested);
      const pay = await payingFor(booking);
      if (pay.closed) return null; // booked afresh
      ({ booking, clientSecret = null } = pay);
      // A replay of a consumed link cannot cancel its booking.
      if (clientSecret && Date.now() >= bookingMoney.payUntilMs(booking)) {
        if (usedLink) throw stillBooking();
        await letGoUnpaid(booking.id).catch((err) => { throw err.code === 'BAD_STATE' ? stillBooking() : err; }); // paid, or let go, this moment
        return null;
      }
      // An explicit switch to a valid package is separate from resuming an unchanged card checkout.
      if (clientSecret && requested?.creditId) {
        await assertCreditPays(eventType, requested);
        if (usedLink) throw new BookingError('Check your original booking before changing payment.', 409, 'BOOKING_CHANGED');
        await letGoUnpaid(booking.id).catch((err) => { throw err.code === 'BAD_STATE' ? stillBooking() : err; });
        return null;
      }
      await asReviewed();
      if (clientSecret && requested) booking = await withDetails(booking, eventType, requested);
    } catch (err) {
      if (err instanceof BookingError || err.statusCode === 422) throw err;
      logger.warn('[bookingService] payment of a repeated booking unchecked', { bookingId: booking.id, error: err.message });
      throw new BookingError("We couldn't check this booking. Please try again in a moment.", 503, 'BOOKING_UNAVAILABLE');
    }
  }
  requested ??= details?.();
  if (requested) assertSameInterval(booking, eventType, startMs, requested);
  assertSameChoice(booking, requested?.chosenHost);
  await asReviewed();
  return { booking, manageToken: await manageTokenFor(booking.id, user), clientSecret, again: true };
}

/**
 * Book a household resource (room/vehicle/tool). Resource bookings have no event type; the
 * resource overlap is guarded atomically by the Booking_resource_no_overlap exclusion constraint.
 * @param {Object} args
 * @param {Object} args.resource   HomeResource row
 * @param {string} args.startIso
 * @param {number} [args.durationMin]
 * @param {Object} args.booker     { id, name, email }
 */
async function createResourceBooking({ resource, startIso, durationMin, booker = {} }) {
  const startMs = new Date(startIso).getTime();
  if (!Number.isFinite(startMs)) throw new BookingError('Invalid start time.', 400, 'BAD_START');
  const duration = durationMin || resource.max_duration_min || 60;
  if (resource.max_duration_min && duration > resource.max_duration_min) {
    throw new BookingError(`This resource can be booked for at most ${resource.max_duration_min} minutes.`, 400, 'DURATION_TOO_LONG');
  }
  const endIso = new Date(startMs + duration * MIN_MS).toISOString();
  const oc = ownerColumns('home', resource.home_id);
  const status = resource.requires_approval ? 'pending' : 'confirmed';

  const row = {
    event_type_id: null,
    ...oc,
    resource_id: resource.id,
    host_user_id: null, // resources block the resource, not a person; guarded by resource exclusion
    invitee_user_id: booker.id || null,
    invitee_name: booker.name || null,
    invitee_email: booker.email || null,
    start_at: startIso,
    end_at: endIso,
    status,
    buffer_before_min: resource.buffer_min || 0,
    buffer_after_min: resource.buffer_min || 0,
    enforce_exclusive: false,
    created_via: 'in_app',
    created_by: booker.id || null,
  };

  const { data, error } = await supabaseAdmin.from('Booking').insert(row).select('*').single();
  if (error) {
    if (isOverlapViolation(error)) throw new BookingError('That resource is already booked for an overlapping time.', 409, 'RESOURCE_TAKEN');
    logger.error('[bookingService] resource booking insert failed', { error: error.message, errorCode: error.code });
    throw new BookingError('Could not book the resource.', 500, 'CREATE_FAILED');
  }
  return data;
}

function assertTransition(booking, allowedFrom, action) {
  if (heldForDeposit(booking)) throw new BookingError("The customer is paying this job's deposit right now. Try again in a few minutes.", 409, 'BAD_STATE');
  if (!allowedFrom.includes(booking.status)) {
    throw new BookingError(`Cannot ${action} a booking that is ${booking.status}.`, 409, 'BAD_STATE');
  }
}

const isBusy = (error) => ['55P03', '40P01'].includes(error?.code);

/**
 * Makes a write again that met another one on the same class: a seat can't pass its room on to one being deleted at this
 * moment, and the database refuses the whole write. `write` starts a new request each time.
 */
async function againWhenBusy(write) {
  for (let attempt = 1; ; attempt += 1) {
    const answer = await write();
    if (attempt === 5 || !isBusy(answer.error)) return answer;
    await new Promise((resolve) => { setTimeout(resolve, 80 * attempt); });
  }
}

/**
 * Atomically flip a booking's status, succeeding only while the row is still in one of
 * `allowedFrom`. Returns the updated row, or null when a concurrent actor already moved it.
 *
 * This guarded UPDATE is the single serialization point for transition side effects
 * (refunds, credit restores, captures): assertTransition alone is a read-then-act race —
 * two concurrent cancels both read 'confirmed', both pass, and both issue a refund. Only
 * the caller that gets a row back here may run side effects.
 *
 * `unpaid`: and only while no payment is joined to it. Joining one doesn't change the row's version.
 */
async function transitionBooking(bookingId, allowedFrom, patch, expectedVersion, { unpaid = false } = {}) {
  const { data, error } = await againWhenBusy(() => {
    let query = supabaseAdmin
      .from('Booking')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', bookingId)
      .in('status', allowedFrom);
    if (expectedVersion) query = query.eq('updated_at', expectedVersion);
    if (unpaid) query = query.is('payment_id', null);
    return query.select('*').maybeSingle();
  });
  // Only a successful update with no matching row means another action won.
  // An unconfirmed write must not start cancellation or refund handling.
  if (isOverlapViolation(error)) throw new BookingError('That time was just taken. Please pick another.', 409, 'SLOT_TAKEN');
  if (error) throw new BookingError("We couldn't confirm the change. Check the booking and try again.", 503, 'BOOKING_UNAVAILABLE');
  return data || null;
}

/**
 * Collective co-host reservation rows (cohost_of_booking_id) mirror their primary booking.
 * Keep them in lockstep after a status transition so a cancelled/declined meeting releases
 * every co-host's time (the exclusion predicate only covers pending/confirmed rows).
 * Zero-row for non-collective bookings; failures are logged loudly, never unwound — a stale
 * sibling blocks time (annoying) rather than double-booking it (unsafe).
 */
async function syncCohostSiblings(bookingId, patch) {
  const { error } = await supabaseAdmin
    .from('Booking')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('cohost_of_booking_id', bookingId);
  if (error) {
    logger.error('[bookingService] co-host sibling sync failed', { bookingId, error: error.message });
  }
  return error || null;
}

/**
 * A co-host who takes a booking over already holds its time with their own copy of it (createBooking), so they would count
 * as busy. This takes them off that copy; settleCohostCopy then deletes it, or gives it back when the booking isn't theirs
 * after all.
 * @returns {Promise<string[]>} the copy's id; none when they have no copy
 */
async function releaseCohostCopy(bookingId, hostId) {
  const { data, error } = await supabaseAdmin.from('Booking')
    .update({ host_user_id: null, updated_at: new Date().toISOString() })
    .eq('cohost_of_booking_id', bookingId).eq('host_user_id', hostId).select('id');
  if (error) throw error;
  return (data || []).map((copy) => copy.id);
}

/** What becomes of a copy releaseCohostCopy let go of. Never throws: a failure is logged. */
async function settleCohostCopy(copyIds, hostId, { taken }) {
  if (!copyIds.length) return;
  const copies = supabaseAdmin.from('Booking');
  const { error } = await (taken ? copies.delete() : copies.update({ host_user_id: hostId })).in('id', copyIds);
  if (error) logger.error('[bookingService] co-host copy not settled', { copyIds, hostId, taken, error: error.message });
}

/** A quote's visit moved or was cancelled: the quote's card in their chat shows it now. Never throws, never waited for. */
function wakeQuoteCard(booking) {
  const quoteId = booking.policy_snapshot?.quote_id;
  if (quoteId) require('../quotes/quoteCards').wakeCard(quoteId);
}

/** The business's customer record for a booking's signed-in guest (booked, and later paid). Never throws. */
async function recordBookingContact(booking) {
  try {
    if (!booking || booking.owner_type !== 'business' || !booking.invitee_user_id) return;
    const businessId = booking.owner_user_id || booking.owner_id;
    const wayIn = payments.bookingWayIn(booking);
    const basis = await require('../businessMoney/shared').feeBasisFor({
      businessUserId: businessId, customerUserId: booking.invitee_user_id, discovered: payments.bookingDiscovered(booking),
    });
    await require('../businessCustomers').recordBusinessContact({
      businessUserId: businessId, userId: booking.invitee_user_id, feature: 'booking', wayIn, basis, at: booking.created_at || null,
    });
  } catch (err) {
    logger.warn('[bookingService] customer record skipped', { bookingId: booking?.id, error: err.message });
  }
}

const termsChanged = () => new BookingError('The price changed. Look at it again before you book.', 409, 'BOOKING_TERMS_CHANGED');

/**
 * The sums the customer saw with what they added: to pay now, and in all. Another one by now books nothing, nor do other
 * terms (`changed`, the refusal for them), nor an add-on that isn't offered any more (`gone`). Both wait until here so that a
 * booking they already have is found first.
 */
function assertSumsShown(eventType, shown) {
  if (eventType.added?.gone || shown?.gone) throw eventType.added?.gone || shown.gone;
  if (shown?.changed) throw shown.changed;
  if (!shown || (shown.now === payments.chargeNowCents(eventType) && shown.total === eventType.price_cents)) return;
  throw termsChanged();
}

/** The service as a coupon books it: its price less the coupon, and any deposit no more than that. */
function pricedWithCoupon(eventType, netCents) {
  const deposit = eventType.deposit_cents != null ? Math.min(eventType.deposit_cents, netCents) : eventType.deposit_cents;
  return { ...eventType, price_cents: netCents, deposit_cents: deposit };
}

const couponUnread = (what, error) => {
  logger.error('[bookingService] coupon terms unread', { what, error: error.message });
  return Object.assign(new Error("We couldn't check this coupon. Please try again."), { statusCode: 503, code: 'COUPON_UNAVAILABLE' });
};

/**
 * What booking a business's service with a mail coupon charges now, leaves for after and gives back, in the words the
 * booking itself will keep: the review before paying shows these in place of the service's own, which are for its
 * full price. Null when this isn't that business's service at that price, or a coupon doesn't go on its booking
 * (couponForBooking's rules). A failed read is no answer: it throws, so that the full price's terms never stand in.
 */
async function couponBookingTerms({ pageSlug, eventTypeSlug, businessUserId, subtotalCents, netCents, addOnIds = [] }) {
  // As the public booking routes: these lookups use ilike, so only a real slug's characters get that far.
  const slugLike = (slug) => typeof slug === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/i.test(slug);
  if (!schedulingOn() || !slugLike(pageSlug) || !slugLike(eventTypeSlug)) return null;
  const { data: page, error: pageError } = await supabaseAdmin.from('BookingPage').select('id, owner_type, owner_id, is_live')
    .ilike('slug', pageSlug).maybeSingle();
  if (pageError) throw couponUnread('page', pageError);
  if (!page || !page.is_live || page.owner_type !== 'business' || page.owner_id !== businessUserId) return null;
  const { data: service, error: serviceError } = await supabaseAdmin.from('EventType').select('*')
    .eq('page_id', page.id).ilike('slug', eventTypeSlug).eq('is_active', true).maybeSingle();
  if (serviceError) throw couponUnread('service', serviceError);
  const eventType = service && await withAddOns(service, addOnIds);
  if (!eventType || eventType.owner_type !== 'business' || eventType.owner_id !== businessUserId
    || !payments.isPriced(eventType) || eventType.requires_approval
    || String(eventType.currency || 'USD').toUpperCase() !== 'USD' || eventType.price_cents !== subtotalCents) return null;
  const { money } = require('../businessMoney/shared');
  const booked = pricedWithCoupon(eventType, netCents);
  const now = payments.chargeNowCents(booked);
  const later = now ? booked.price_cents - now : 0;
  return {
    pay_now_cents: now || null,
    pay_now_text: now ? money(now) : null,
    balance_cents: later || null,
    balance_text: later ? money(later) : null,
    refund_text: payments.refundText(booked),
  };
}

/**
 * What the customer's mail coupon takes off this service, or the refusal they are shown. For a business's service that
 * is paid for when it is booked and confirmed at once, by a signed-in customer: a service the business approves itself
 * can keep a card held for days, longer than a coupon can be held, and one paid after the visit takes its coupon on
 * its bill.
 */
async function couponForBooking(eventType, invitee, offerRedemptionId) {
  const refuse = (message) => new BookingError(message, 409, 'COUPON_NOT_APPLICABLE');
  if (eventType.owner_type !== 'business' || !schedulingOn()) throw refuse("A coupon can't be used on this booking.");
  if (!invitee?.user_id) throw new BookingError('Sign in to use your coupon.', 403, 'PAYMENT_REQUIRES_SIGNIN');
  if (!payments.isPriced(eventType)) throw refuse('This is paid for after the visit. Use your coupon on the bill.');
  if (eventType.requires_approval) throw refuse('This business confirms each booking itself. Use your coupon on the bill, or in store.');
  if (String(eventType.currency || 'USD').toUpperCase() !== 'USD') throw refuse("A coupon can't be used on this booking.");
  try {
    return await require('../coupons/offerRedemptions').couponForSale({
      redemptionId: offerRedemptionId, buyerId: invitee.user_id, businessUserId: eventType.owner_id,
      subtotalCents: eventType.price_cents, lineItems: [{ amount_cents: eventType.price_cents, quantity: 1 }],
    });
  } catch (err) {
    if (!err.statusCode) throw err;
    throw new BookingError(err.message, err.statusCode, err.code);
  }
}

/**
 * The customer calls off the checkout of a booking they made with a coupon and haven't paid for: it gives its time
 * back and the coupon is theirs again. One whose card is already held or charged is left as it is.
 */
async function letGoCouponCheckout(bookingId, expected) {
  const updated = await payments.cancelPendingCouponCheckout(bookingId, expected);
  if (!updated) return;
  wakeQuoteCard(updated);
  await syncCohostSiblings(bookingId, { status: 'cancelled' });
  await bookingMoney.settleBillOnCancel(updated);
}

async function approveBooking(bookingId, actorUserId, { reviewed = null } = {}) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  assertTransition(ctx.booking, ['pending'], 'approve');
  // The guest may have moved their request since it was opened: nobody is charged, or expected, for a time the host didn't see.
  const expectedVersion = versionReviewed(ctx.booking, reviewed);
  // Its time is over: there is nothing left to say yes to, and the guest isn't charged for a visit nobody confirmed.
  if (Date.parse(ctx.booking.end_at) <= Date.now()) {
    throw new BookingError("This booking's time has passed, so it can't be approved. Decline it, and any payment goes back.", 409, 'BOOKING_TIME_PASSED');
  }
  const unpaid = ctx.booking.owner_type === 'business'
    ? schedulingOn() && !ctx.booking.payment_id && (await bookingMoney.waitingToBePaid([ctx.booking])).size > 0
    : hasNoPayment(ctx.booking) && !ctx.booking.cohost_of_booking_id;
  if (unpaid) {
    throw new BookingError("The guest's payment hasn't gone through yet.", 402, 'CAPTURE_FAILED');
  }
  // Capture the held payment FIRST; if capture fails, leave the booking pending rather than
  // confirming a booking we couldn't charge for.
  if (ctx.booking.payment_id) {
    if (ctx.booking.owner_type === 'business') {
      const charged = await chargeAndConfirm(ctx, actorUserId);
      if (!charged.paid) throw new BookingError("The guest's payment hasn't gone through yet.", 402, 'CAPTURE_FAILED');
      if (charged.booking.status !== 'confirmed') throw new BookingError('Cannot approve: the booking is no longer pending.', 409, 'BAD_STATE');
      return charged.booking;
    }
    const cap = await payments.captureForBooking(ctx.booking.payment_id);
    if (cap && cap.success === false) {
      throw new BookingError('Could not capture payment; booking left pending.', 402, 'CAPTURE_FAILED');
    }
  }
  // Once money is taken only the status decides: a booking that merely moved meanwhile must not be refunded below.
  const updated = await transitionBooking(bookingId, ['pending'], { status: 'confirmed' }, ctx.booking.payment_id ? undefined : expectedVersion);
  if (!updated && reviewed && !ctx.booking.payment_id) throw changedSince();
  if (!updated) {
    // Turned down while its money was being taken: the guest gets all of it back. One that was cancelled, or accepted
    // twice at once, is never refunded here: the cancel decided what goes back, and an accepted one is paid for.
    const now = ctx.booking.payment_id ? (await getBookingContext(bookingId))?.booking : null;
    if (ctx.booking.payment_id && !now) logger.error('[bookingService] charged, and the booking is unread: a refund may be owed', { bookingId, paymentId: ctx.booking.payment_id });
    if (now?.status === 'declined') await refundDeclined(now, actorUserId);
    throw new BookingError('Cannot approve: the booking is no longer pending.', 409, 'BAD_STATE');
  }
  await syncCohostSiblings(bookingId, { status: 'confirmed' });
  // Paid now: the customer record counts it (recordBusinessContact recounts from the captured payment).
  if (ctx.booking.payment_id) void recordBookingContact(updated);
  await notify.notifyBookingEvent({ booking: updated, eventType: ctx.eventType, page: ctx.page, kind: 'confirmed' });
  return updated;
}

/**
 * Takes a business's booking's held payment and confirms it, once, whoever asks and however many ask at once: the
 * guest's app, Stripe's webhook, the sweep, the business approving. Only Stripe says it is paid.
 * @returns {Promise<{ paid: boolean, booking: Object }>} the booking as it now stands
 */
async function chargeAndConfirm(ctx, actorUserId = null) {
  const { booking } = ctx;
  const readNow = async () => (await getBookingContext(booking.id))?.booking || booking;
  const money = require('../businessMoney/invoicePayments');
  let status;
  try {
    status = await money.captureAndSettle(booking.payment_id, { beforeCapture: async () => {
      // Cancelled since: nothing is taken, and the cancel lets the hold go.
      if (!['pending', 'confirmed'].includes((await readNow()).status)) throw Object.assign(new Error('Booking closed'), { captureRefused: true });
      // Booked with a coupon: it must still be this checkout's.
      await payments.checkCouponCapture(booking);
    } });
  } catch (err) {
    if (!err.captureRefused) throw err;
    // Its coupon went to another purchase: the card isn't charged, and the booking gives its time back.
    if (err.code === 'COUPON_NO_LONGER_AVAILABLE') {
      await cancelBooking(booking.id, null, 'The coupon was used on another purchase.', 'system', { quiet: true })
        .catch((cancelErr) => logger.warn('[bookingService] booking without its coupon not let go', { bookingId: booking.id, error: cancelErr.message }));
    }
    return { paid: false, booking: await readNow() };
  }
  if (!money.PAID_STATES.has(status)) return { paid: false, booking: await readNow() };
  // The coupon is used up before the booking is confirmed; one that couldn't be is tried again by the next caller.
  if (!(await payments.burnCouponOfBooking(booking))) return { paid: false, booking: await readNow() };

  const updated = await transitionBooking(booking.id, ['pending'], { status: 'confirmed' });
  if (!updated) {
    const now = await readNow();
    // Turned down while its money was being taken: the guest gets it back. A cancelled one is never refunded here: the
    // cancel decided, in one step with the payment, what goes back.
    if (now.status === 'declined') await refundDeclined(now, actorUserId);
    return { paid: true, booking: now };
  }
  // Only the caller that confirmed it does what follows.
  await syncCohostSiblings(booking.id, { status: 'confirmed' });
  await payments.settleCardFee(booking.payment_id);
  void recordBookingContact(updated); // paid now: the customer record counts it
  void require('../receipts/receiptEmails').sendFor('booking', booking.id); // the guest's email receipt, once
  await notify.notifyBookingEvent({ booking: updated, eventType: ctx.eventType, page: ctx.page, kind: 'confirmed', manageToken: await emailManageToken(updated) });
  return { paid: true, booking: updated };
}

/**
 * The guest's payment sheet closed, or Stripe says their card was approved: a business's booking is charged and
 * confirmed at once. One the business approves itself keeps the card held, and the business hears of it now. A
 * person's and a home's booking wait for their host as before; this only asks whether they are paid.
 * @returns {Promise<{ paid: boolean, booking: Object }|null>} null when the booking has no payment, or is gone: not paid
 */
async function settlePaidBooking(bookingId) {
  const ctx = await getBookingContext(bookingId, { strict: true });
  if (!ctx || !ctx.booking.payment_id) return null;
  const { booking } = ctx;
  // Already confirmed, or closed: nothing is taken or given back by asking.
  const pending = booking.status === 'pending';
  const open = pending && booking.owner_type === 'business';
  const needsApproval = booking.policy_snapshot?.requires_approval ?? ctx.eventType?.requires_approval;
  if (open && !needsApproval) return chargeAndConfirm(ctx);
  const held = await payments.isHeldOrPaid(booking.payment_id, { ask: pending });
  if (open && held && await claimNotice(booking.id, 'request_notice')) {
    await notify.notifyBookingEvent({ booking, eventType: ctx.eventType, page: ctx.page, kind: 'request', manageToken: await emailManageToken(booking) });
  }
  return { paid: held, booking };
}

/** True for the one caller that may send this notice about the booking (the reminder log's unique key). */
async function claimNotice(bookingId, kind) {
  const { error } = await supabaseAdmin.from('BookingReminderLog').insert({ booking_id: bookingId, kind });
  return !error;
}

/** True when the business was told of the request: the card was held then, and has lapsed since. */
async function wasRequested(bookingId) {
  const { data, error } = await supabaseAdmin.from('BookingReminderLog').select('id').eq('booking_id', bookingId).eq('kind', 'request_notice').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/** True for a request its business was told of and never answered, whose card is still only held. */
async function isUnanswered(row) {
  if (row.policy_snapshot?.requires_approval !== true || row.payment?.payment_status !== 'authorized') return false;
  return wasRequested(row.id);
}

/**
 * A booking nobody paid for in time gives its time back, quietly unless the business had heard of it. Throws BAD_STATE when
 * it was paid for this moment: the business may have been told it's booked, so it stays.
 */
async function letGoUnpaid(bookingId) {
  await cancelBooking(bookingId, null, NOT_PAID_IN_TIME, 'system', { quiet: !(await wasRequested(bookingId)), unpaidOnly: true });
}

/**
 * Of these pending bookings, the ones rightly waiting for their business to approve, which Stripe need not be asked
 * about again: the card is held, the hold has time left, the visit hasn't come, and the business was told (so the first
 * look, which tells it, is never skipped). A hold that runs out is asked about again. A read that fails skips none.
 * @returns {Promise<Set<string>>} their ids
 */
async function heldForApproval(rows) {
  const now = Date.now();
  const held = rows.filter((row) => row.policy_snapshot?.requires_approval === true && Date.parse(row.start_at) > now
    && row.payment?.payment_status === 'authorized' && Date.parse(row.payment.authorization_expires_at || '') > now);
  if (!held.length) return new Set();
  try {
    const told = await require('../businessMoney/shared').readByIds(held.map((row) => row.id), (ids) => supabaseAdmin
      .from('BookingReminderLog').select('booking_id').eq('kind', 'request_notice').in('booking_id', ids));
    return new Set(told.map((log) => log.booking_id));
  } catch (err) {
    logger.warn('[bookingService] unpaid sweep: notices unread', { error: err.message });
    return new Set();
  }
}

/**
 * A business's bookings whose checkout nobody finished, run every few minutes: Stripe is asked first (an app that
 * closed, a webhook that never came), and one still unpaid after half an hour gives its time back, quietly: the
 * business never heard of it. One whose time has come (booked minutes before) is let go too, unless a card is held for
 * it; and so is a request the business never answered, card and all. The bills of cancelled bookings that weren't settled with them are settled too. Answers how many were let go.
 */
async function sweepUnpaidBookings({ olderThanMs = 5 * 60 * 1000, limit = 100, maxPages = 10 } = {}) {
  if (schedulingOn()) await bookingMoney.sweepCancelledBills();
  await sweepUnstarted();
  // All of them, a page at a time and before any is changed: the first page alone could be bookings that are rightly
  // waiting for the business, with the unpaid ones behind them never looked at.
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const until = new Date(Date.now() - olderThanMs).toISOString();
  const rows = [];
  for (let page = 0; page < maxPages; page += 1) {
    const { data, error } = await supabaseAdmin.from('Booking')
      .select('id, created_at, start_at, payment_id, policy_snapshot, payment:payment_id(payment_status, authorization_expires_at)')
      .eq('owner_type', 'business').eq('status', 'pending').not('payment_id', 'is', null).gte('start_at', since).lte('created_at', until)
      .order('start_at').order('id').range(page * limit, (page + 1) * limit - 1);
    if (error) {
      logger.warn('[bookingService] unpaid sweep unread', { error: error.message });
      if (!rows.length) return 0;
      break;
    }
    rows.push(...(data || []));
    if ((data || []).length < limit) break;
  }
  const waiting = await heldForApproval(rows);
  let released = 0;
  for (const row of rows) {
    if (waiting.has(row.id)) continue;
    try {
      if (Date.parse(row.start_at) <= Date.now()) {
        if (await payments.isHeldOrPaid(row.payment_id, { ask: true })) {
          // The business never answered, and the time it was asked for has come: the card is let go now, not days later
          // with the bank's own end of the hold.
          if (await isUnanswered(row)) {
            await cancelBooking(row.id, null, NOT_ANSWERED, 'system');
            released += 1;
          }
          continue;
        }
      } else {
        const settled = await settlePaidBooking(row.id);
        if (!settled || settled.paid || settled.booking.status !== 'pending') continue;
      }
      if (Date.now() - Date.parse(row.created_at) < bookingMoney.CHECKOUT_HOLD_MS) continue;
      await letGoUnpaid(row.id);
      released += 1;
    } catch (err) {
      if (err.code !== 'BAD_STATE') logger.warn('[bookingService] unpaid sweep item failed', { bookingId: row.id, error: err.message });
    }
  }
  return released;
}

/**
 * Gives back what a booking that ended without a cancel owes its customer. refundForBooking never throws; when a
 * business's couldn't be made, whoever handles its money hears (bookingMoney.refundNotMade).
 * @returns {Promise<Object>} refundForBooking's answer
 */
async function giveBack(booking, options) {
  const refund = await payments.refundForBooking({ booking, ...options });
  const refused = refund.amount > 0 && !refund.refunded && !refund.pending; // Stripe answered, and said no
  if ((refund.error || refused) && booking.owner_type === 'business' && schedulingOn()) {
    await bookingMoney.refundNotMade(booking, { reason: options.reason });
  }
  return refund;
}

/** A request turned down gives back all of what was taken to book it. */
const refundDeclined = (booking, actorUserId) => giveBack(booking, { initiatedBy: actorUserId, reason: payments.DECLINED, inFull: true });

async function declineBooking(bookingId, actorUserId, reason, { reviewed = null } = {}) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  assertTransition(ctx.booking, ['pending'], 'decline');
  const expectedVersion = versionReviewed(ctx.booking, reviewed);
  await joinLostPayment(ctx.booking, 'declined');
  const updated = await transitionBooking(bookingId, ['pending'], {
    status: 'declined', cancel_reason: reason || null, cancelled_by: actorUserId || null,
    ics_sequence: (ctx.booking.ics_sequence || 0) + 1, // iTIP CANCEL must outrank prior REQUESTs
  }, expectedVersion);
  if (!updated && reviewed) throw changedSince();
  if (!updated) throw new BookingError('Cannot decline: the booking is no longer pending.', 409, 'BAD_STATE');
  // Side effects only for the transition winner; refundForBooking never throws (logs and
  // returns {refunded:false} on gateway failure), so ordering after the flip loses nothing.
  // One that was never charged gives its coupon back at once, as a cancelled one does: it can't be charged any more.
  // The row as it is now: its checkout may have joined its payment since it was read.
  await payments.releaseCouponOfBooking(updated);
  await syncCohostSiblings(bookingId, { status: 'declined' });
  // A request turned down gives back all of its payment, whatever the policy: they paid for something nobody agreed to.
  if (updated.payment_id) await refundDeclined(updated, actorUserId);
  if (ctx.booking.package_credit_id) await packages.restoreForBooking(ctx.booking);
  const { back } = await bookingMoney.cancelOutcome(updated);
  await notify.notifyBookingEvent({ booking: updated, eventType: ctx.eventType, page: ctx.page, kind: 'declined', by: 'business', back });
  return updated;
}

/**
 * Cancel a booking. One already cancelled, or turned down after a payment, stays as it is: a refund still owed for it is
 * tried again, and the answer says where that stands.
 * @param {string} actorRole  'host' | 'invitee' | 'system' — gates invitee-side rules, and what a business gives back.
 * @param {{ quiet?: boolean, reviewed?: object, leaving?: boolean, unpaidOnly?: boolean }} [options]  quiet: tells nobody (a checkout nobody finished).
 *   reviewed: what the booking showed (versionReviewed). Checked before any refund starts.
 *   leaving: its customer deletes their account, so it ends whatever the service allows, and only the business is told
 *   unpaidOnly: only while nobody has paid for it, which the save itself checks; else BAD_STATE
 */
async function cancelBooking(bookingId, actorUserId, reason, actorRole = 'host', { quiet = false, reviewed = null, leaving = false, unpaidOnly = false } = {}) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  const { status } = ctx.booking;
  if (status === 'cancelled' || (status === 'declined' && ctx.booking.payment_id)) {
    if (status === 'cancelled' && schedulingOn()) await bookingMoney.settleBillOnCancel(ctx.booking); // as it may not have been with the cancel
    return { ...ctx.booking, cancellation_payment: (await bookingMoney.cancelOutcome(ctx.booking, { retry: true })).answer };
  }
  const from = unpaidOnly ? ['pending'] : ['pending', 'confirmed'];
  assertTransition(ctx.booking, from, 'cancel');
  if (actorRole === 'invitee' && !leaving && !guestMayCancel(ctx.booking, ctx.eventType)) {
    throw new BookingError('This booking cannot be cancelled by the guest.', 403, 'INVITEE_CANCEL_DISABLED');
  }
  if (actorRole === 'invitee') assertNotStarted(ctx.booking, 'cancel');
  const expectedVersion = versionReviewed(ctx.booking, reviewed);
  await joinLostPayment(ctx.booking, 'cancelled');
  const ended = ctx.booking.payment_id ? null : await transitionBooking(bookingId, from, {
    status: 'cancelled', cancel_reason: reason || null, cancelled_by: actorUserId || null,
    ics_sequence: (ctx.booking.ics_sequence || 0) + 1, // iTIP CANCEL must outrank prior REQUESTs
  }, expectedVersion, { unpaid: true });
  // Not ended, and its checkout joined its payment since it was read: it ends as a paid one does.
  if (!ctx.booking.payment_id && !ended) ctx.booking.payment_id = await readPaymentId(bookingId, 'cancelled');
  const result = ctx.booking.payment_id
    ? await payments.cancelPaidBooking({ booking: ctx.booking, initiatedBy: actorUserId, reason, byOwner: actorRole !== 'invitee', unpaidOnly })
    : { booking: ended, transitioned: true };
  const updated = result.booking;
  if (!updated && reviewed) throw changedSince();
  if (!updated) throw new BookingError("This booking can't be cancelled any more.", 409, 'BAD_STATE');
  if (result.transitioned) {
    // A booking that was never charged gives its coupon back at once: it can't be charged any more.
    await payments.releaseCouponOfBooking(ctx.booking);
    wakeQuoteCard(updated);
    await syncCohostSiblings(bookingId, { status: 'cancelled' });
    if (ctx.booking.package_credit_id) await packages.restoreForBooking(ctx.booking);
    await bookingMoney.settleBillOnCancel(updated);
  }
  // Before its customer is told, so they are told what comes back.
  const { answer, back } = await bookingMoney.cancelOutcome(updated, { retry: true });
  if (result.transitioned && !quiet) {
    await notify.notifyBookingEvent({ booking: leaving ? { ...updated, invitee_user_id: null, invitee_name: null, invitee_email: null } : updated, eventType: ctx.eventType, page: ctx.page, kind: 'cancelled',
      by: { host: 'business', invitee: 'customer' }[actorRole], back });
  }
  return { ...updated, cancellation_payment: answer };
}

/** True when a booking is at this time already, and, when somebody is named, with them. */
const isAt = (booking, startIso, hostId = null) => Date.parse(startIso) === Date.parse(booking.start_at) && (!hostId || hostId === booking.host_user_id);

/** True for a business's booking "moved" to the time, and the person, it has: nothing changes, and nobody is told. */
function keepsItsTime(booking, newStartIso, newHostId = null) {
  return booking.owner_type === 'business' && schedulingOn() && Date.parse(newStartIso) === Date.parse(booking.start_at)
    && (!newHostId || newHostId === booking.host_user_id);
}

/** The times to move a booking to: a business's doesn't offer the one it has. */
function otherTimes(booking, slots) {
  return slots.filter((slot) => !keepsItsTime(booking, slot.start));
}

/** Refuses a customer's change to a business's visit that has started: they may have had it. */
function assertNotStarted(booking, what) {
  if (booking.owner_type !== 'business' || !schedulingOn() || booking.status !== 'confirmed' || Date.parse(booking.start_at) > Date.now()) return;
  throw new BookingError(`Your visit has started, so you can't ${what} it. Message the business.`, 409, 'VISIT_STARTED');
}

/**
 * The policy snapshot to store when a paid booking moves, or null when nothing changes.
 *  - A guest moves it after its free cancellation ended: free_cancel_until is when that was (the earliest is kept).
 *  - A business moves its own: nothing a guest lost by moving it counts any more, and a new time that is already too late
 *    to cancel free is free until it starts (free_until_start). So it is when that guest then moves it themself.
 */
function policyAfterMove(booking, actorRole, newStartMs, nowMs = Date.now()) {
  if (!booking.payment_id) return null;
  const policy = booking.policy_snapshot || {};
  if (booking.owner_type === 'business' && schedulingOn() && (actorRole !== 'invitee' || policy.free_until_start)) {
    if (newStartMs === Date.parse(booking.start_at)) return null;
    const { free_cancel_until: lost, free_until_start: freed, ...terms } = policy;
    const late = nowMs > payments.freeCancelUntilMs(terms, newStartMs);
    if (!lost && Boolean(freed) === late) return null;
    return late ? { ...terms, free_until_start: true } : terms;
  }
  if (actorRole !== 'invitee') return null;
  const freeUntilMs = payments.freeCancelUntilMs(policy, Date.parse(booking.start_at));
  if (!Number.isFinite(freeUntilMs) || nowMs <= freeUntilMs) return null;
  if (Date.parse(policy.free_cancel_until || '') <= freeUntilMs) return null;
  return { ...policy, free_cancel_until: new Date(freeUntilMs).toISOString() };
}

// A suggestion does not reserve a slot. Check the same visit length, buffers and
// staff as a move, both before asking the customer and when they say yes.
function assertSuggestedTime(hostId, avail) {
  if (hostId && !avail.eligibleHosts.includes(hostId)) {
    throw new BookingError('That person is not available at this time.', 409, 'SLOT_UNAVAILABLE');
  }
  if (!avail.available && !avail.eligibleHosts.length) {
    throw new BookingError('That time is not available.', 409, 'SLOT_UNAVAILABLE');
  }
}

// A proposed time asks the customer about the time alone. Check the person both when suggesting it and at acceptance.
async function moveAvailability(booking, eventType, newStartIso, requestedHostId, suggested) {
  if (selectedHostOnly(booking) && (!booking.host_user_id || eventType?.assignment_mode !== 'round_robin'
    || (requestedHostId && requestedHostId !== booking.host_user_id))) {
    throw new BookingError('This booking must stay with the person chosen.', 409, 'SLOT_UNAVAILABLE');
  }
  const durationMs = Date.parse(booking.end_at) - Date.parse(booking.start_at);
  const newStartMs = new Date(newStartIso).getTime();
  if (!Number.isFinite(newStartMs)) throw new BookingError('Invalid start time.', 400, 'BAD_START');
  const newEndIso = new Date(newStartMs + durationMs).toISOString();

  // Availability pre-check excluding this booking's own host range (handled because the engine
  // reads active bookings; the existing row at the old time won't block the new time unless they
  // truly overlap, and the UPDATE atomically moves the guarded range).
  const avail = await availabilityService.isSlotAvailable({
    ownerType: booking.owner_type,
    ownerId: booking.owner_id,
    // Keep ordinary notice on both proposal and reply. Only the chosen provider's
    // own suggestion has the existing exception, including on the booking link.
    eventType: suggested && selectedHostOnly(booking) ? { ...eventTypeFor(booking, eventType), min_notice_min: 0 } : eventTypeFor(booking, eventType),
    startIso: newStartIso,
    endIso: newEndIso,
    hostUserId: booking.host_user_id,
    viewerTimezone: booking.invitee_timezone,
    excludeBookingId: booking.id, // don't let the booking block its own new (possibly overlapping) time
  });
  if (selectedHostOnly(booking) && (!avail.available || !avail.eligibleHosts.includes(booking.host_user_id))) {
    throw new BookingError('That time is not available with the person chosen.', 409, 'SLOT_UNAVAILABLE');
  }
  return { avail, newStartMs, newEndIso };
}

/**
 * Reschedule a booking to a new start (same duration). Re-checks availability; the exclusion
 * constraint guarantees atomicity (the booking's own row releases its old range on UPDATE).
 */
async function rescheduleBooking(bookingId, actorUserId, newStartIso, actorRole = 'host', requestedHostId = null, { suggested = false, expectedVersion: version, reviewed = null } = {}) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  if (version && ctx.booking.updated_at !== version) {
    throw new BookingError('The booking has changed. Please check it again.', 409, 'NEW_TIME_CHANGED');
  }
  assertTransition(ctx.booking, ['pending', 'confirmed'], 'reschedule');
  const { booking, eventType, page } = ctx;
  await assertNoBlock(booking, booking.invitee_user_id, CANT_MOVE, actorRole === 'host' ? actorUserId : null);
  // Asked again after the answer was lost, the booking is there already: nothing more to do, and nobody is told twice.
  if (keepsItsTime(booking, newStartIso, requestedHostId) || (reviewed && isAt(booking, newStartIso, requestedHostId))) return booking;
  const expectedVersion = version || versionReviewed(booking, reviewed);
  if (actorRole === 'invitee') assertNotStarted(booking, 'move');
  if (actorRole === 'invitee' && !eventType) throw new BookingError("This can't be moved. Cancel it and book another time.", 409, 'RESCHEDULE_UNAVAILABLE');
  const mode = (eventType && eventType.assignment_mode) || 'one_on_one';
  if (actorRole === 'invitee' && eventType && eventType.allow_invitee_reschedule === false) {
    throw new BookingError('This booking cannot be rescheduled by the guest.', 403, 'INVITEE_RESCHEDULE_DISABLED');
  }
  // Enforce the reschedule cutoff for guest-initiated moves (the policy the invitee was shown).
  // Host/system reschedules are not gated. Uses the frozen policy snapshot to match the UI deadline.
  if (actorRole === 'invitee') {
    const policy = booking.policy_snapshot || {};
    const cutoffMin = policy.reschedule_cutoff_min != null ? policy.reschedule_cutoff_min : (eventType && eventType.reschedule_cutoff_min) || 0;
    if (cutoffMin > 0 && Date.now() > Date.parse(booking.start_at) - cutoffMin * MIN_MS) {
      throw new BookingError('It is too late to reschedule this booking.', 409, 'RESCHEDULE_CUTOFF_PASSED');
    }
  }
  const { avail, newStartMs, newEndIso } = await moveAvailability(booking, eventType, newStartIso, requestedHostId, suggested);
  if (actorRole === 'system' && booking.owner_type === 'business') {
    assertSuggestedTime(requestedHostId, avail);
  }
  // A business's one-to-one or group booking whose host can't keep it goes to the person free at the new time: an older
  // booking hosted by the business itself, or one whose host has left the team. Collective visits keep the same team.
  const switchesHost = !avail.available && avail.eligibleHosts.length > 0
    && booking.owner_type === 'business' && ['one_on_one', 'group'].includes(mode);
  if (!avail.available) {
    // Round-robin may switch to a different eligible host below, but only if SOME host is free;
    // for every other mode (and round-robin with no eligible host) the slot must be free.
    if ((mode !== 'round_robin' && !switchesHost) || !avail.eligibleHosts.length) {
      throw new BookingError('That time is not available.', 409, 'SLOT_UNAVAILABLE');
    }
  }

  let nextHost = booking.host_user_id;
  if (switchesHost) nextHost = avail.eligibleHosts.includes(requestedHostId) ? requestedHostId : avail.eligibleHosts[0];
  if (mode === 'round_robin' && !selectedHostOnly(booking)) {
    // Someone else the business named does this visit, or it stays as it is: it never goes to a third person instead.
    // The person it is with now isn't a choice: the phones send them when nobody was picked, which means anyone free.
    if (actorRole === 'host' && requestedHostId && requestedHostId !== booking.host_user_id
      && !avail.eligibleHosts.includes(requestedHostId)) {
      throw new BookingError('That person isn’t free at this time. Pick someone else or another time.', 409, 'HOST_BUSY');
    }
    const eligible = requestedHostId && avail.eligibleHosts.includes(requestedHostId) ? [requestedHostId] : avail.eligibleHosts;
    nextHost = (await pickRoundRobinHost(eventType.id, eligible)) || booking.host_user_id;
  }

  // Moving into a different day must respect that day's cap (the trigger backstops this).
  await assertBookingLimits(eventType, newStartMs, {}, { excludeBookingId: booking.id });

  // A paid booking the guest moves after its free cancellation ended keeps that end: a later cancel is refunded under
  // the policy as it was when they moved it, not from the new time. A move made while cancelling was still free, and
  // every host move, leave the refund measured from the new time; a business's move never costs its customer more.
  const policySnapshot = policyAfterMove(booking, actorRole, newStartMs);
  // A linked team's copies move with the primary in the same transaction.
  // Check before writing. A second copy update could collide with a later
  // move and try to undo it after the original transaction committed.
  let linkedTeam = false;
  if (booking.owner_type === 'business' && mode === 'collective') {
    const { data: claim, error: claimError } = await supabaseAdmin.from('BusinessResourceClaim')
      .select('booking_id').eq('booking_id', booking.id).is('released_at', null).limit(1).maybeSingle();
    if (claimError) throw new BookingError('We couldn’t check this booking. Please try again.', 503, 'BOOKING_UNAVAILABLE');
    linkedTeam = Boolean(claim);
  }
  const copy = switchesHost ? await releaseCohostCopy(bookingId, nextHost) : [];

  const { data: updated, error } = await againWhenBusy(() => updateWithChoice(booking, {
    start_at: newStartIso,
    end_at: newEndIso,
    previous_start_at: booking.start_at,
    ...(policySnapshot ? { policy_snapshot: policySnapshot } : {}),
    host_user_id: nextHost,
    // A new time somebody suggested before is not the question any more.
    proposed_start_at: null, proposed_host_id: null, proposed_by: null,
    // iTIP revision: strictly increasing, so calendar clients apply the update. The old
    // boolean (`previous_start_at ? 1 : 0`) re-issued SEQUENCE:1 on every later move.
    ics_sequence: (booking.ics_sequence || 0) + 1,
    updated_at: new Date().toISOString(),
  }, expectedVersion || (linkedTeam ? booking.updated_at : undefined))
    .in('status', ['pending', 'confirmed']) // a cancel that landed meanwhile wins
    .select('*')
    .maybeSingle());
  if (error || !updated) await settleCohostCopy(copy, nextHost, { taken: false });
  if (error) {
    if (/GROUP_SLOT_FULL/.test(error.message || '')) throw new BookingError('This time is fully booked.', 409, 'SLOT_FULL');
    if (/DAILY_CAP_REACHED/.test(error.message || '')) throw new BookingError('This day is fully booked for this event type.', 409, 'DAILY_CAP_REACHED');
    if (isOverlapViolation(error)) throw new BookingError('That time was just taken.', 409, 'SLOT_TAKEN');
    if (isBusy(error)) throw new BookingError("We couldn't move this booking just now. Please try again.", 503, 'BOOKING_UNAVAILABLE');
    throw new BookingError('Could not reschedule.', 500, 'RESCHEDULE_FAILED');
  }
  if (!updated && reviewed) throw changedSince();
  if (!updated) throw new BookingError('The booking has changed. Please check it again.', 409, 'BAD_STATE');

  // Only unlinked visits still need a separate update to move their cohosts.
  // If a co-host's new time was taken between the pre-check and now, the meeting cannot move:
  // revert the primary so the reservation never splits across two times, then 409.
  const { error: sibMoveErr } = linkedTeam ? {} : await supabaseAdmin
    .from('Booking')
    .update({ start_at: newStartIso, end_at: newEndIso, updated_at: new Date().toISOString() })
    .eq('cohost_of_booking_id', bookingId);
  if (sibMoveErr) {
    const { error: revertErr } = await supabaseAdmin
      .from('Booking')
      .update({
        start_at: booking.start_at,
        end_at: booking.end_at,
        previous_start_at: booking.previous_start_at,
        ...(policySnapshot ? { policy_snapshot: booking.policy_snapshot } : {}),
        host_user_id: booking.host_user_id,
        proposed_start_at: booking.proposed_start_at, proposed_host_id: booking.proposed_host_id, proposed_by: booking.proposed_by,
        ics_sequence: booking.ics_sequence || 0, // nothing was mailed for the failed move
        updated_at: new Date().toISOString(),
      })
      .eq('id', bookingId);
    if (revertErr) {
      // Should be unreachable (our own old slot); log loudly — primary and siblings disagree.
      logger.error('[bookingService] reschedule revert failed after sibling move error', { bookingId, error: revertErr.message });
    }
    await settleCohostCopy(copy, nextHost, { taken: false });
    if (isOverlapViolation(sibMoveErr)) throw new BookingError('That time was just taken.', 409, 'SLOT_TAKEN');
    logger.error('[bookingService] co-host sibling move failed', { bookingId, error: sibMoveErr.message });
    throw new BookingError('Could not reschedule.', 500, 'RESCHEDULE_FAILED');
  }
  await settleCohostCopy(copy, nextHost, { taken: true });

  wakeQuoteCard(updated);
  // A business is paid 48 hours after the visit, so the payout moves with it.
  await payments.movePayout(updated);

  // Round-robin fairness: count the rotation against the newly-assigned host.
  if (mode === 'round_robin' && nextHost && nextHost !== booking.host_user_id) {
    await bumpAssigneeRotation(eventType.id, nextHost);
  }
  await notify.notifyBookingEvent({ booking: updated, eventType, page, kind: 'rescheduled', by: { host: 'business', invitee: 'customer' }[actorRole] });
  return updated;
}

/** The visit happened: marked done by hand, or by itself after its end time (jobs/bookingReminders). */
async function completeBooking(bookingId) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  if (ctx.booking.status === 'completed') return ctx.booking;
  assertTransition(ctx.booking, ['confirmed'], 'complete');
  if (Date.parse(ctx.booking.start_at) > Date.now()) throw new BookingError("This booking hasn't started yet.", 409, 'NOT_STARTED');
  const updated = await transitionBooking(bookingId, ['confirmed'], { status: 'completed' });
  if (!updated) throw new BookingError("This booking can't be marked done any more.", 409, 'BAD_STATE');
  await syncCohostSiblings(bookingId, { status: 'completed' });
  await onCompleted(updated);
  return updated;
}

/** What follows a visit that is over, once for each: by hand above, or by the job that closes what has ended. */
async function onCompleted(booking) {
  if (booking.owner_type === 'business' && !booking.cohost_of_booking_id && schedulingOn()) await bookingMoney.remindToCollect(booking);
}

async function markNoShow(bookingId, actorUserId) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  assertTransition(ctx.booking, ['confirmed', 'completed'], 'mark no-show');
  if (ctx.booking.owner_type === 'business' && schedulingOn() && Date.parse(ctx.booking.start_at) > Date.now()) {
    throw new BookingError("This booking hasn't started yet.", 409, 'NOT_STARTED');
  }
  const updated = await transitionBooking(bookingId, ['confirmed', 'completed'], { status: 'no_show' });
  if (!updated) throw new BookingError("This booking can't be marked a no-show any more.", 409, 'BAD_STATE');
  await syncCohostSiblings(bookingId, { status: 'no_show' });
  // Winner-only, so a double-tap can't issue the no-show fee/refund adjustment twice.
  const refund = ctx.booking.payment_id ? await giveBack(ctx.booking, { initiatedBy: actorUserId, reason: 'no_show', noShow: true }) : null;
  if (updated.owner_type === 'business' && schedulingOn()) {
    // Nobody owes the rest of a visit that didn't happen: a bill for it that isn't paid yet is cancelled.
    await bookingMoney.dropUnpaidBill(updated);
    // Its customer hears what comes back to their card, over the no-show fee: only from a refund made or on its way.
    const made = refund?.refundRequest?.operation === 'refund' ? refund.refundRequest : null;
    const back = payments.backText(made && { status: made.status, operation: made.operation, amount_cents: made.amountCents });
    if (back) await notify.notifyBookingEvent({ booking: updated, eventType: ctx.eventType, page: ctx.page, kind: 'no_show', back });
  }
  return updated;
}

async function reassignBooking(bookingId, actorUserId, newHostId, { reviewed = null } = {}) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  assertTransition(ctx.booking, ['pending', 'confirmed'], 'reassign');
  if (!newHostId) throw new BookingError('A new host is required.', 400, 'HOST_REQUIRED');
  if (selectedHostOnly(ctx.booking) && newHostId !== ctx.booking.host_user_id) {
    throw new BookingError('The customer chose this person only.', 409, 'HOST_NOT_ELIGIBLE');
  }
  // The caller is authorized to manage this booking, but that says nothing about WHO they may
  // hand it to. Without this check any manageable booking could be assigned to an arbitrary
  // user id — someone outside the home/business entirely — putting a stranger's id on the
  // booking and onto the host's calendar surfaces.
  const eligible = await eligibleHostIds(ctx.booking, ctx.eventType);
  if (!eligible.has(newHostId)) {
    throw new BookingError('That person is not an eligible host for this booking.', 403, 'HOST_NOT_ELIGIBLE');
  }
  if (reviewed && isAt(ctx.booking, reviewed.start_at, newHostId)) return ctx.booking;
  const expectedVersion = versionReviewed(ctx.booking, reviewed);
  // Someone who does it too can take it over once its host no longer can (they left the team, say).
  const hostGone = ctx.booking.owner_type === 'business' && !eligible.has(ctx.booking.host_user_id);
  const copy = hostGone ? await releaseCohostCopy(bookingId, newHostId) : [];
  const { data: updated, error } = await updateWithChoice(ctx.booking, { host_user_id: newHostId, updated_at: new Date().toISOString() }, expectedVersion)
    .in('status', ['pending', 'confirmed'])
    .select('*')
    .maybeSingle();
  await settleCohostCopy(copy, newHostId, { taken: Boolean(updated) });
  if (error) {
    if (isOverlapViolation(error)) throw new BookingError('That host is busy at this time.', 409, 'HOST_BUSY');
    throw new BookingError('Could not reassign.', 500, 'REASSIGN_FAILED');
  }
  if (!updated && reviewed) throw changedSince();
  if (!updated) throw new BookingError('Cannot reassign: the booking is no longer active.', 409, 'BAD_STATE');
  if (newHostId !== ctx.booking.host_user_id) {
    await notify.notifyBookingReassigned({
      booking: updated, eventType: ctx.eventType, page: ctx.page, actorUserId, was: ctx.booking.updated_at, previousHostId: ctx.booking.host_user_id,
    });
  }
  return updated;
}

// The first date that actually books claims the request, even if earlier dates are full.
// The primary key also protects concurrent submissions to a group with spare seats.
// Never refill a partial series on retry, even after a cancellation or a change of dates.
async function assertNewSeries(firstId) {
  if (!firstId) return;
  const { data, error } = await supabaseAdmin.from('Booking').select('id').eq('id', firstId).maybeSingle();
  if (error) throw new BookingError('Check your calendar before trying again.', 503, 'BOOKING_UNAVAILABLE');
  if (data) throw new BookingError('This series was already submitted. Check your calendar.', 409, 'SERIES_ALREADY_SUBMITTED');
}

/**
 * Create a recurring / multi-session series — one booking per session, linked by a shared
 * recurrence_group_id. Sessions that conflict are skipped (returned in `failed`).
 * @returns {Promise<{ recurrenceGroupId, created: object[], failed: Array<{start, error}> }>}
 */
async function createRecurringBookings({ eventType, page, sessions, invitee = {}, intakeAnswers = {}, createdVia = 'in_app', actorUserId = null, address = null, clientRequestId = null }) {
  if (!Array.isArray(sessions) || !sessions.length) throw new BookingError('No sessions provided.', 400, 'NO_SESSIONS');
  if (sessions.length > 52) throw new BookingError('Too many sessions (max 52).', 400, 'TOO_MANY_SESSIONS');
  const starts = sessions.map((start) => Date.parse(start));
  if (!starts.every(Number.isFinite)) throw new BookingError('Invalid start time.', 400, 'BAD_START');
  if (new Set(starts).size !== starts.length) {
    throw new BookingError('Choose each visit time only once.', 400, 'DUPLICATE_SESSION');
  }

  const firstId = clientRequestId && actorUserId
    ? require('../businessMoney/invoicePayments').uuidFrom(
      `booking-series:${eventType.owner_type}:${eventType.owner_id}:${actorUserId}:${clientRequestId.toLowerCase()}`)
    : null;
  await assertNewSeries(firstId);
  const recurrenceGroupId = crypto.randomUUID();
  const created = [];
  const failed = [];
  for (const startIso of sessions) {
    try {
      const result = await createBooking({
        eventType, page, startIso, invitee, intakeAnswers, createdVia, actorUserId, recurrenceGroupId, address,
        id: created.length ? null : firstId,
      });
      created.push(result.booking);
    } catch (err) {
      // A write may already have committed. Do not report unavailable or start another write.
      if (!(err instanceof BookingError) || err.statusCode >= 500) {
        throw new BookingError('Check your calendar before trying again.', 503, 'SERIES_UNCERTAIN');
      }
      if (err.statusCode !== 409 && !created.length) throw err;
      failed.push({ start: startIso, error: err.code || 'ERROR', message: err.message });
    }
  }
  if (!created.length) {
    await assertNewSeries(firstId);
    throw new BookingError('None of the requested times were available.', 409, 'ALL_SESSIONS_UNAVAILABLE');
  }
  return { recurrenceGroupId, created, failed };
}

/** Whether this visit's customer was asked about another time than this one before: an answer that names none could be to that. */
const askedBefore = ({ new_time_asked: asked, proposed_start_at: proposed }, startIso) => Boolean(asked?.again)
  || [asked?.to, proposed].some((at) => at && Date.parse(at) !== Date.parse(startIso));

/** Host proposes a new time (invitee must accept). Stores the proposal without moving the booking. */
async function proposeReschedule(bookingId, actorUserId, newStartIso, hostId, { reviewed = null } = {}) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  assertTransition(ctx.booking, ['pending', 'confirmed'], 'propose reschedule');
  await assertNoBlock(ctx.booking, ctx.booking.invitee_user_id, CANT_MOVE, actorUserId);
  if (keepsItsTime(ctx.booking, newStartIso, hostId)) return ctx.booking;
  if (!Number.isFinite(new Date(newStartIso).getTime())) throw new BookingError('Invalid start time.', 400, 'BAD_START');
  const { booking, eventType } = ctx;
  const expectedVersion = versionReviewed(booking, reviewed);
  const business = booking.owner_type === 'business';
  if (business) {
    const start = Date.parse(newStartIso);
    const original = Date.parse(booking.start_at);
    const now = Date.now();
    if (!eventType || original <= now || start <= now || start === original) {
      throw new BookingError('Choose a different upcoming time for this visit.', 409, 'SLOT_UNAVAILABLE');
    }
    const team = await holdsTeam(booking, eventType);
    const { avail } = await moveAvailability(booking, eventType, newStartIso, hostId, true);
    if (team && (!avail.available || (hostId && hostId !== booking.host_user_id))) {
      throw new BookingError('That time is not available with this team.', 409, 'SLOT_UNAVAILABLE');
    }
    assertSuggestedTime(hostId, avail);
    await assertBookingLimits(eventType, start, {}, { excludeBookingId: booking.id });
    // A retry after losing the response must not send a second notification.
    if (start === Date.parse(booking.proposed_start_at) && (hostId || null) === booking.proposed_host_id
      && actorUserId === booking.proposed_by) {
      // Unless the first one is known not to have gone out.
      return booking.new_time_asked?.told === false ? tellOfNewTime(booking, ctx) : booking;
    }
  }
  const { data: updated, error } = await updateWithChoice(booking, {
    proposed_start_at: newStartIso, proposed_host_id: hostId || null, proposed_by: actorUserId || null, updated_at: new Date().toISOString(),
    ...(business ? { new_time_asked: { at: new Date().toISOString(), from: new Date(booking.start_at).toISOString(), to: new Date(newStartIso).toISOString(), told: null,
      ...(askedBefore(booking, newStartIso) ? { again: true } : {}) } } : {}),
  }, expectedVersion || (business ? booking.updated_at : undefined)).in('status', ['pending', 'confirmed']).select('*').maybeSingle();
  if (error) throw new BookingError('Could not suggest this time.', 500, 'RESCHEDULE_FAILED');
  if (!updated) throw new BookingError('The booking has changed. Please check it again.', 409, 'BAD_STATE');
  return tellOfNewTime(updated, ctx);
}

/** Tells the customer of the suggested time, and keeps on a business's booking whether that went out. */
async function tellOfNewTime(booking, { eventType, page }) {
  // Where it can be answered on the booking's own page, a guest without an account gets the way there, and what no answer means.
  const nothing = await require('./newTime').nothingLine(booking, page);
  const told = await notify.notifyBookingEvent({ booking, eventType, page, kind: 'reschedule_proposed',
    ...(nothing ? { nothing, manageToken: await emailManageToken(booking) } : {}) });
  if (booking.owner_type !== 'business' || !booking.new_time_asked) return booking;
  const asked = { ...booking.new_time_asked, told: Boolean(told) };
  // Only on this very suggestion: an answer may have come already.
  const { error } = await supabaseAdmin.from('Booking').update({ new_time_asked: asked })
    .eq('id', booking.id).eq('updated_at', booking.updated_at);
  if (error) logger.warn('[bookingService] whether a suggested time was told is not kept', { bookingId: booking.id, error: error.message });
  return { ...booking, new_time_asked: asked };
}

/** Invitee accepts a pending proposal — applies it as a reschedule and clears the proposal. */
async function acceptProposedReschedule(bookingId, actorUserId) {
  const ctx = await getBookingContext(bookingId);
  if (!ctx) throw new BookingError('Booking not found.', 404, 'NOT_FOUND');
  if (!ctx.booking.proposed_start_at) throw new BookingError('No pending reschedule proposal.', 409, 'NO_PROPOSAL');
  assertNotStarted(ctx.booking, 'move');
  // The move clears its own proposal. A second write could erase a new suggestion.
  return rescheduleBooking(bookingId, actorUserId, ctx.booking.proposed_start_at, 'system', ctx.booking.proposed_host_id, {
    suggested: true,
    expectedVersion: ctx.booking.updated_at,
  });
}

/** Clear a pending reschedule proposal (host cancels, or invitee declines). */
async function declineProposedReschedule(bookingId) {
  const { data: updated } = await supabaseAdmin
    .from('Booking')
    .update({ proposed_start_at: null, proposed_host_id: null, proposed_by: null, updated_at: new Date().toISOString() })
    .eq('id', bookingId)
    .select('*')
    .single();
  return updated;
}

module.exports = {
  assertReviewed,
  letGoCouponCheckout,
  couponBookingTerms,
  BookingError,
  createBooking,
  createRecurringBookings,
  createResourceBooking,
  approveBooking,
  settlePaidBooking,
  hasNoPayment,
  NOT_ANSWERED,
  sweepUnpaidBookings,
  declineBooking,
  cancelBooking,
  rescheduleBooking,
  proposeReschedule,
  acceptProposedReschedule,
  declineProposedReschedule,
  markNoShow,
  canReassign,
  reassignCandidates,
  completeBooking,
  onCompleted,
  reassignBooking,
  manageTokenFor,
  emailManageToken,
  manageLinkUntilMs,
  isTheirs,
  confirmedEmailOf,
  bookOnce,
  bookAsGuest,
  guestBooked,
  linkIsFree, bookingForLinkUse,
  alreadyBooked,
  finishPaying, dropUnpaid,
  guestMayCancel,
  assertNoBlock,
  assertMayBook,
  assertMayBookFor,
  assertWaitlistInvitee,
  accountToRebook,
  rebookAccount,
  otherTimes,
  getBookingContext,
  getEventTypeById,
  sameProviderFor,
  eventTypeFor,
  // exported for tests
  _internal: { isOverlapViolation, buildPolicySnapshot, pickRoundRobinHost },
};
