// ============================================================
// Calendarly — booking notification fan-out.
// Channel is invitee-type-aware (the core fix from the review): app users get in-app + push, and an email with the
// .ics at their account's address unless they turned email off (Phase A);
// non-user invitees (invitee_user_id NULL — the common public-link case) get transactional email
// with an .ics attachment, since user-keyed channels cannot reach them.
// ============================================================

const { createHash } = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const notificationService = require('../notificationService');
const emailService = require('../emailService');
const { buildIcs } = require('./icsService');
const { customerZone, isEmailSuppressed, schedulingOn } = require('./schedulingShared');
const notifyPrefs = require('./schedulingNotifyPrefs');
const { chosenOf, namesText } = require('./addOns');
const { placeForGuest, placeForHost, serviceNameOf } = require('./bookingPlace');
const { BUSINESS_ROLE_RANK, getBusinessMemberIdsByRole } = require('../../utils/businessPermissions');
const { nameFor } = require('../chatPeople');
const { isInternalBusinessEmail } = require('../businessClaim/internalEmail');

const APP_URL = process.env.APP_URL || 'http://localhost:3000';

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Human-readable "Mon, Jul 6, 2026 · 9:00 AM – 9:30 AM EDT" in a given tz. */
function formatWhen(startIso, endIso, tz) {
  const zone = tz || 'UTC';
  const s = DateTime.fromISO(startIso, { zone });
  const e = DateTime.fromISO(endIso, { zone });
  if (!s.isValid) return startIso;
  return `${s.toFormat('cccc, LLL d, yyyy')} · ${s.toFormat('h:mm a')} – ${e.toFormat('h:mm a')} (${s.toFormat('ZZZZ')})`;
}

/** The clock of whoever hosts, their booking page's; the guest's only when that isn't known. The guest reads their own.
 * Of a quote's visit, its quote's: the business picked the time on that card, and its page may never have been set up. */
async function hostZone(booking, page) {
  if (booking.policy_snapshot?.quote_id) return await customerZone(booking) || 'UTC';
  if (page && page.timezone) return page.timezone;
  const { data } = booking.page_id
    ? await supabaseAdmin.from('BookingPage').select('timezone').eq('id', booking.page_id).maybeSingle() : { data: null };
  return (data && data.timezone) || await customerZone(booking) || 'UTC';
}

// The address our own emails come from (SMTP_FROM, "Name <address>").
function platformSenderAddress() {
  const from = process.env.SMTP_FROM || 'Pantopus <hello@pantopus.com>';
  const match = from.match(/<([^>]+)>/);
  return (match ? match[1] : from).trim();
}

/**
 * The organizer the guest's calendar invite names. The invite goes to the guest's own address, outside Pantopus, so it
 * never carries a person's account email. A business's booking is organized by the business: its name and its public
 * email, or our own sender address (the host of a round-robin, collective or reassigned booking is a staff member).
 * Personal and Home bookings name their host (else the owner) as neighbors see them (services/chatPeople.js: by their
 * Local Profile, or the account for anyone without one), at our own sender address.
 */
async function inviteOrganizer(booking) {
  if (booking.owner_type !== 'business') {
    const hostId = booking.host_user_id || booking.owner_user_id;
    if (!hostId) return null;
    return { email: platformSenderAddress(), name: await nameFor(booking.invitee_user_id, hostId, 'Pantopus') };
  }
  const [{ data: business }, { data: profile }] = await Promise.all([
    supabaseAdmin.from('User').select('name').eq('id', booking.owner_id).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('public_email').eq('business_user_id', booking.owner_id).maybeSingle(),
  ]);
  const email = typeof profile?.public_email === 'string' && profile.public_email.trim()
    && !isInternalBusinessEmail(profile.public_email)
    ? profile.public_email.trim() : platformSenderAddress();
  return { email, name: business?.name || 'Pantopus' };
}

/** A business's owners; its own account when its team names none, as some older ones still sign in themselves. Throws on a failed read. */
async function ownersOf(businessId) {
  const owners = await getBusinessMemberIdsByRole(businessId, ['owner']);
  return owners.length ? owners : [String(businessId)];
}

/**
 * The people who read a booking notification addressed to `userId`. A
 * business account rarely has a sign-in, so a booking hosted or owned by the
 * business itself goes to its owners; an assigned host is already a person.
 */
async function appRecipients(userId) {
  if (!userId) return [];
  try {
    const { data: user, error } = await supabaseAdmin
      .from('User').select('account_type').eq('id', userId).maybeSingle();
    if (error) throw error;
    if (user?.account_type !== 'business') return [String(userId)];
    return await ownersOf(userId);
  } catch (err) {
    // Keep the old addressee rather than drop the rest of the fan-out.
    logger.warn('[bookingNotifyService] recipient lookup failed', { userId, error: err.message });
    return [String(userId)];
  }
}

/**
 * A booking as the people doing it hear of it. A business's booking keeps the host and the co-hosts it was given
 * (BookingAttendee: only ever the business's own people, never a customer) after they leave its team, so `onTeam` tells
 * who is still on it, and a host who isn't is taken off this copy: the owners hear instead. A person's or a home's
 * booking is as it was.
 * @param {{ orOwners?: boolean }} [options]  orOwners: a team that can't be read counts as nobody, so only the owners
 *   hear, never someone who may have left; without it that throws
 * @returns {Promise<{ booking: Object, onTeam: (userId: string) => boolean }>}
 */
async function withCurrentTeam(booking, { orOwners = false } = {}) {
  if (booking.owner_type !== 'business') return { booking, onTeam: () => true };
  let team;
  try {
    team = await getBusinessMemberIdsByRole(booking.owner_id, Object.keys(BUSINESS_ROLE_RANK));
  } catch (err) {
    if (!orOwners) throw err;
    logger.warn('[bookingNotifyService] team unread; only the owners are told', { bookingId: booking.id, error: err.message });
    team = [];
  }
  // A booking hosted by the business itself is its owners' (appRecipients).
  const onTeam = (userId) => String(userId) === String(booking.owner_id) || team.includes(String(userId));
  const left = booking.host_user_id && !onTeam(booking.host_user_id);
  return { booking: left ? { ...booking, host_user_id: null } : booking, onTeam };
}

/**
 * Who is reminded of a business's booking whose host has left: its owners. Not for a co-host's copy of it, since the
 * booking itself has its own reminder, nor an owner who does it too and is reminded by their own copy.
 */
async function standInsForHost(booking) {
  if (booking.owner_type !== 'business' || booking.host_user_id || booking.cohost_of_booking_id) return [];
  const { data: copies, error } = await supabaseAdmin.from('Booking').select('host_user_id')
    .eq('cohost_of_booking_id', booking.id).eq('status', 'confirmed');
  if (error) throw error;
  const reminded = new Set((copies || []).map((copy) => String(copy.host_user_id)));
  return (await ownersOf(booking.owner_id)).filter((id) => !reminded.has(id));
}

function notifyAppUser(userId, { type, title, body, link, metadata, idempotencyKey }) {
  if (!userId) return Promise.resolve(null);
  return notificationService.createNotification({
    userId,
    type,
    title,
    body,
    icon: '📅',
    link: link || null,
    metadata: metadata || {},
    context: 'personal',
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

/**
 * The email a signed-in booker gets about their own booking, beside the notice in the app: their account's address, or
 * null when they turned email off, host the booking themselves, or it can't be told (an opt-out we couldn't read is not a
 * yes). Only while scheduling is on, as a guest's.
 */
async function bookerEmail(booking) {
  if (!booking.invitee_user_id || booking.invitee_user_id === booking.host_user_id || !schedulingOn()) return null;
  const [user, prefs] = await Promise.all([
    supabaseAdmin.from('User').select('email').eq('id', booking.invitee_user_id).maybeSingle(),
    supabaseAdmin.from('MailPreferences').select('email_notifications').eq('user_id', booking.invitee_user_id).maybeSingle(),
  ]);
  if (user.error || prefs.error || prefs.data?.email_notifications === false) return null;
  return user.data?.email || null;
}

/** The email a booking with no account is written to by itself; not once whoever confirmed it deleted their account (leavingCustomer.js). */
const guestEmail = (booking) => (booking.invitee_user_id || booking.policy_snapshot?.customer_left ? null : booking.invitee_email);

/** True for a session of a series after its first: its booker is emailed about the series once, not a session at a time. */
async function laterInSeries(booking, kind) {
  if (!booking.recurrence_group_id || !['request', 'confirmed'].includes(kind)) return false;
  const { data } = await supabaseAdmin.from('Booking').select('id').eq('recurrence_group_id', booking.recurrence_group_id)
    .lt('created_at', booking.created_at).limit(1);
  return Boolean(data?.length);
}

function bookingEmailHtml({ heading, intro, whenLabel, locationLabel, withLabel, manageUrl, footerNote }) {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:480px;margin:40px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1);">
    <div style="background:#0284C7;padding:28px 32px 22px;text-align:center;">
      <div style="font-size:30px;margin-bottom:6px;">📅</div>
      <h1 style="color:#fff;font-size:19px;font-weight:600;margin:0;">${escapeHtml(heading)}</h1>
    </div>
    <div style="padding:30px 32px;">
      <p style="color:#374151;font-size:15px;line-height:1.6;margin:0 0 18px;">${intro}</p>
      <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:16px;margin:0 0 18px;">
        <div style="font-size:15px;font-weight:600;color:#111827;">⏰ ${escapeHtml(whenLabel)}</div>
        ${locationLabel ? `<div style="font-size:13px;color:#6b7280;margin-top:6px;">📍 ${escapeHtml(locationLabel)}</div>` : ''}
        ${withLabel ? `<div style="font-size:13px;color:#6b7280;margin-top:6px;">${escapeHtml(withLabel)}</div>` : ''}
      </div>
      ${manageUrl ? `<div style="text-align:center;margin:24px 0;">
        <a href="${manageUrl}" style="display:inline-block;background:#111827;color:#fff;font-size:15px;font-weight:600;padding:13px 30px;border-radius:10px;text-decoration:none;">Manage booking</a>
      </div>` : ''}
    </div>
    <div style="background:#f9fafb;border-top:1px solid #e5e7eb;padding:16px 32px;text-align:center;">
      <p style="color:#9ca3af;font-size:11px;margin:0;">Pantopus — Your home, organized.</p>
      ${footerNote ? `<p style="color:#d1d5db;font-size:10px;margin:8px 0 0;">${escapeHtml(footerNote)}</p>` : ''}
    </div>
  </div>
</body></html>`;
}

/** "With Beard trim and Hot towel": all that was added, where a title only counts them. Null for none. */
function withAdded(booking) {
  const names = namesText(chosenOf(booking));
  return names && `With ${names}`;
}

/**
 * Build an .ics attachment for a booking.
 */
async function buildBookingIcs({ booking, eventType, method, organizer, location }) {
  const ics = buildIcs({
    uid: booking.id,
    start: booking.start_at,
    end: booking.end_at,
    summary: serviceNameOf(booking, eventType) || 'Appointment',
    description: [withAdded(booking), eventType?.description].filter(Boolean).join('\n\n'),
    location: location || '',
    organizerEmail: organizer ? organizer.email : undefined,
    organizerName: organizer ? organizer.name : undefined,
    attendeeEmail: booking.invitee_email || undefined,
    method,
    // SEQUENCE bumps on each change so calendar clients accept the update.
    sequence: booking.ics_sequence || 0, // monotonic iTIP revision (migration 167)
  });
  return {
    filename: 'invite.ics',
    content: ics,
    contentType: `text/calendar; method=${method}; charset=utf-8`,
  };
}

/**
 * The host/owner booking detail link. Home- and business-owned bookings carry
 * their owner scope so the detail is read under that owner.
 */
function hostBookingLink(booking) {
  const ownerQuery = ['home', 'business'].includes(booking.owner_type)
    ? `?ot=${booking.owner_type}&oid=${encodeURIComponent(booking.owner_id)}` : '';
  return `/app/scheduling/bookings/${booking.id}${ownerQuery}`;
}

/** The business whose booking it is, as its customer knows it; null for a person's or a home's, or when it can't be read. */
async function businessNameOf(booking) {
  if (booking.owner_type !== 'business' || !schedulingOn()) return null;
  const { data } = await supabaseAdmin.from('User').select('name').eq('id', booking.owner_id).maybeSingle();
  return data?.name || null;
}

/**
 * What a business's customer is told, naming the business: who did what, when, and what comes back to their card.
 * @param {'business'|'customer'} [by]  who did it; neither, when both agreed or it ran out
 * @returns {{ title: string, body: string, more: string }|null} title also heads the email, and `more` follows it there
 */
function customerWords({ kind, name, service, when, proposed, by, back, nothing, place = '' }) {
  const mine = by === 'customer';
  const its = by === 'business';
  const yours = `your ${service}`;
  return {
    request: { title: `${name} got your request for ${service}`, body: when, more: "We'll email you when it's confirmed." },
    confirmed: { title: `${name} confirmed ${yours}`, body: when, more: 'The invite is attached: add it to your calendar.' },
    rescheduled: {
      title: its ? `${name} moved ${yours}` : mine ? `You moved ${yours} with ${name}` : `Your ${service} with ${name} was moved`,
      body: `It's now ${when}.`, more: 'The new invite is attached.',
    },
    place_changed: { title: `${name} changed the address for ${yours}`, body: `${place}. ${when}, as before.`, more: `Now ${place.replace(/^At /, 'at ')}. The time stays. The new invite is attached.` },
    cancelled: {
      title: its ? `${name} cancelled ${yours}` : mine ? `You cancelled ${yours} with ${name}` : `Your ${service} with ${name} was cancelled`,
      body: `${back ? `${back} ` : ''}It was ${when}.`, more: back || '',
    },
    declined: { title: `${name} couldn't confirm ${yours}`, body: `${back ? `${back} ` : ''}You asked for ${when}.`, more: 'You can pick another time.' },
    no_show: { title: `${name} marked ${yours} as missed`, body: `${back ? `${back} ` : ''}It was ${when}.`, more: back || '' },
    reschedule_proposed: {
      title: `${name} suggested a new time for ${yours}`, body: `${proposed || when}. Open your booking to accept it.`,
      more: [proposed ? `It would be ${proposed}.` : '', nothing].filter(Boolean).join(' '),
    },
  }[kind] || null;
}

/**
 * Fire notifications for a booking lifecycle transition.
 * @param {Object} args
 * @param {Object} args.booking    the (post-transition) booking row
 * @param {Object} args.eventType
 * @param {Object} [args.page]
 * @param {'request'|'confirmed'|'cancelled'|'declined'|'rescheduled'|'no_show'|'place_changed'} args.kind  place_changed:
 *   its customer only, when the business's address changed (bookingPlace.tellOfNewAddress). no_show: its customer only, told
 *   what comes back of what they paid (`back`); the business marked it
 * @param {string} [args.manageToken]  raw token for the invitee manage link
 * @param {'business'|'customer'} [args.by]  who did it, for a business's customer
 * @param {string|null} [args.back]  what comes back to their card, in words (schedulingPaymentsService.backText)
 * @param {string|null} [args.nothing]  reschedule_proposed: what happens when they don't answer
 * @param {string} [args.calledBy]  who called them from the shop's walk-in line: whoever serves them hears (the owners when nobody in
 *   particular does), and never who called
 * @returns {Promise<boolean>}  whether the customer was written to, in the app or by email (an email may still come back later)
 */
async function notifyBookingEvent({ booking: given, eventType, page, kind, manageToken, by, back = null, nothing = null, calledBy = null }) {
  let told = false;
  try {
    const { booking, onTeam } = await withCurrentTeam(given, { orOwners: true });
    const inviteeTz = await customerZone(booking) || (page && page.timezone) || 'UTC';
    const whenInvitee = formatWhen(booking.start_at, booking.end_at, inviteeTz);
    const whenHost = formatWhen(booking.start_at, booking.end_at, await hostZone(booking, page));
    const eventName = serviceNameOf(booking, eventType) || 'Appointment';
    const manageUrl = manageToken ? `${APP_URL}/booking/${manageToken}` : null;

    // Copy keyed by transition.
    const copy = {
      request: {
        hostTitle: `New booking request: ${eventName}`,
        hostBody: `${booking.invitee_name || 'Someone'} requested ${eventName} — ${whenHost}.`,
        invSubject: `Request received: ${eventName}`,
        invHeading: 'Request received',
        invIntro: `Thanks${booking.invitee_name ? `, ${escapeHtml(booking.invitee_name)}` : ''}! Your request for <strong>${escapeHtml(eventName)}</strong> is pending the host's approval. We'll email you when it's confirmed.`,
        invType: 'booking_request',
        attachIcs: false,
      },
      confirmed: {
        hostTitle: `Booking confirmed: ${eventName}`,
        hostBody: `${booking.invitee_name || 'A guest'} — ${whenHost}.`,
        invSubject: `Confirmed: ${eventName}`,
        invHeading: "You're booked!",
        invIntro: `Your booking for <strong>${escapeHtml(eventName)}</strong> is confirmed. The invite is attached — add it to your calendar.`,
        invType: 'booking_confirmed',
        attachIcs: true,
        icsMethod: 'REQUEST',
      },
      rescheduled: {
        hostTitle: `Booking rescheduled: ${eventName}`,
        hostBody: `${booking.invitee_name || 'A guest'} — now ${whenHost}.`,
        invSubject: `Rescheduled: ${eventName}`,
        invHeading: 'Your booking moved',
        invIntro: `Your booking for <strong>${escapeHtml(eventName)}</strong> has been rescheduled. The updated invite is attached.`,
        invType: 'booking_rescheduled',
        attachIcs: true,
        icsMethod: 'REQUEST',
      },
      cancelled: {
        hostTitle: `Booking cancelled: ${eventName}`,
        hostBody: `${booking.invitee_name || 'A guest'} — was ${whenHost}.`,
        invSubject: `Cancelled: ${eventName}`,
        invHeading: 'Booking cancelled',
        invIntro: `Your booking for <strong>${escapeHtml(eventName)}</strong> (${escapeHtml(whenInvitee)}) has been cancelled.`,
        invType: 'booking_cancelled',
        attachIcs: true,
        icsMethod: 'CANCEL',
      },
      declined: {
        hostTitle: `Booking declined: ${eventName}`,
        // A business's owners read this too, whoever of its people declined it.
        hostBody: booking.owner_type === 'business' ? `${booking.invitee_name || 'A guest'} — asked for ${whenHost}.`
          : `You declined a request for ${eventName}.`,
        invSubject: `Not confirmed: ${eventName}`,
        invHeading: 'Request not confirmed',
        invIntro: `Unfortunately your request for <strong>${escapeHtml(eventName)}</strong> couldn't be confirmed. Feel free to pick another time.`,
        invType: 'booking_declined',
        attachIcs: false,
      },
      reschedule_proposed: {
        hostTitle: `Reschedule proposed: ${eventName}`,
        hostBody: 'Waiting on the guest to accept the new time.',
        invSubject: `A new time was proposed: ${eventName}`,
        invHeading: 'A new time was proposed',
        invIntro: `The host proposed a new time for <strong>${escapeHtml(eventName)}</strong>. Open your booking to accept or pick another time.`,
        invType: 'booking_rescheduled',
        attachIcs: false,
      },
      place_changed: {
        invSubject: `The place changed: ${eventName}`,
        invHeading: 'The place changed',
        invIntro: `Your booking for <strong>${escapeHtml(eventName)}</strong> is at a new address. The time stays.`,
        invType: 'booking_rescheduled',
        attachIcs: true,
        icsMethod: 'REQUEST',
      },
      no_show: {
        invSubject: `Marked as missed: ${eventName}`,
        invHeading: 'Marked as missed',
        invIntro: `Your booking for <strong>${escapeHtml(eventName)}</strong> was marked as missed.`,
        invType: 'booking_no_show',
        attachIcs: false,
      },
    }[kind];
    const customerOnly = kind === 'no_show' || kind === 'place_changed';

    if (!copy) return told;

    // A business's customer reads who it is from; everyone else, and the business's own people, as before.
    const businessName = await businessNameOf(booking);
    const lengthMs = Date.parse(booking.end_at) - Date.parse(booking.start_at);
    const proposed = booking.proposed_start_at
      ? formatWhen(booking.proposed_start_at, new Date(Date.parse(booking.proposed_start_at) + lengthMs).toISOString(), inviteeTz) : null;
    const words = businessName ? customerWords({ kind, name: businessName, service: eventName, when: whenInvitee, proposed, by, back, nothing,
      ...(kind === 'place_changed' ? { place: (await placeForGuest(booking, eventType)).text || 'At a new address' } : {}) }) : null;

    const link = hostBookingLink(booking);

    // --- Host, then owner when distinct — respect each person's notification prefs.
    // A business host or owner resolves to the business's owners (appRecipients).
    const hostIds = await appRecipients(booking.host_user_id);
    const ownerIds = calledBy && hostIds.length ? [] : (await appRecipients(booking.owner_user_id)).filter((id) => !hostIds.includes(id));
    if (calledBy) copy.hostBody = `Walk-in, ${eventName}, ${DateTime.fromISO(booking.start_at, { zone: await hostZone(booking, page) }).toFormat('h:mm a')}`;
    for (const userId of customerOnly ? [] : [...hostIds, ...ownerIds].filter((id) => id !== calledBy)) {
      if (!(await notifyPrefs.hostWants(userId, kind))) continue;
      await notifyAppUser(userId, {
        type: copy.invType === 'booking_request' ? 'booking_request' : copy.invType,
        title: copy.hostTitle,
        body: copy.hostBody,
        link,
        metadata: { booking_id: booking.id, event_type_id: booking.event_type_id, kind },
      });
    }

    // --- Invitee ---
    if (booking.invitee_user_id) {
      told = Boolean(await notifyAppUser(booking.invitee_user_id, {
        type: copy.invType,
        title: words ? words.title : copy.invSubject,
        body: words ? words.body : whenInvitee,
        // The host detail is owner-only; an invitee's own bookings live in
        // My bookings (same rule as the reminder below).
        link: booking.invitee_user_id === booking.host_user_id ? link : '/app/scheduling/my-bookings',
        metadata: { booking_id: booking.id, kind },
      }));
    }
    const accountEmail = (await laterInSeries(booking, kind)) ? null : await bookerEmail(booking);
    const emailTo = accountEmail || guestEmail(booking);
    if (emailTo && schedulingOn()) {
      // A guest, or someone signed in who takes email (sent for these lifecycle events while public scheduling is on;
      // with it off nobody is written to about a booking).
      let attachments;
      const place = await placeForGuest(booking, eventType);
      if (copy.attachIcs) {
        const organizer = await inviteOrganizer(booking);
        attachments = [await buildBookingIcs({ booking: { ...booking, invitee_email: emailTo }, eventType, method: copy.icsMethod, organizer, location: place.calendar })];
      }
      const html = bookingEmailHtml({
        heading: copy.invHeading,
        intro: words ? escapeHtml(`${words.title.replace(/\.$/, '')}. ${words.more}`.trim()) : copy.invIntro,
        whenLabel: whenInvitee,
        locationLabel: place.text,
        withLabel: withAdded(booking),
        manageUrl: accountEmail ? `${APP_URL}/app/scheduling/my-bookings` : manageUrl,
        footerNote: accountEmail ? 'You can turn these emails off in Settings, under email notifications.'
          : "If you didn't make this booking, you can ignore this email.",
      });
      const sent = await emailService.sendEmail({
        to: emailTo,
        subject: words ? words.title : copy.invSubject,
        html,
        attachments,
      });
      told = told || Boolean(sent?.success);
    }

    if (customerOnly) return told;
    // --- Required attendees (collective/group members still on the team) — notify those not already notified ---
    const alreadyNotified = new Set([...hostIds, ...ownerIds, booking.host_user_id, booking.owner_user_id, booking.invitee_user_id].filter(Boolean).map(String));
    const { data: attendees } = await supabaseAdmin
      .from('BookingAttendee')
      .select('user_id')
      .eq('booking_id', booking.id)
      .not('user_id', 'is', null);
    for (const att of attendees || []) {
      if (alreadyNotified.has(att.user_id) || !onTeam(att.user_id)) continue;
      alreadyNotified.add(att.user_id);
      await notifyAppUser(att.user_id, {
        type: copy.invType,
        title: copy.invSubject,
        body: whenHost,
        link,
        metadata: { booking_id: booking.id, kind, role: 'attendee' },
      });
    }
  } catch (err) {
    // Notifications are best-effort; never fail the booking transition because of them.
    logger.error('[bookingNotifyService] notifyBookingEvent failed', { error: err.message, kind, bookingId: given && given.id });
  }
  return told;
}

/**
 * What became of a new time the business suggested, to its people: the customer keeps the old one (`no`), or said yes and the
 * time can't be booked (`not_free`). A yes that moved the booking is told as any move is. `booking`: as it was before the answer.
 */
async function notifyNewTimeAnswer({ booking: given, answer }) {
  const kept = answer === 'no';
  try {
    const { booking } = await withCurrentTeam(given, { orOwners: true });
    const { data: eventType } = await supabaseAdmin.from('EventType').select('name').eq('id', booking.event_type_id).maybeSingle();
    const eventName = serviceNameOf(booking, eventType) || 'Appointment';
    const who = booking.invitee_name || 'The customer';
    const when = formatWhen(booking.start_at, booking.end_at, await hostZone(booking));
    const people = [...new Set([...await appRecipients(booking.host_user_id), ...await appRecipients(booking.owner_user_id)])];
    for (const userId of people) {
      if (!(await notifyPrefs.hostWants(userId, 'rescheduled'))) continue;
      await notifyAppUser(userId, {
        type: 'booking_rescheduled',
        title: kept ? `New time declined: ${eventName}` : `The new time couldn't be booked: ${eventName}`,
        body: kept ? `${who} keeps ${when}.` : `${who} said yes, but it isn't free. It stays ${when}.`,
        link: hostBookingLink(booking),
        metadata: { booking_id: booking.id, event_type_id: booking.event_type_id, kind: 'reschedule_answered' },
        idempotencyKey: `booking-new-time:${booking.id}:${Date.parse(booking.proposed_start_at)}:${answer}:${userId}`,
      });
    }
  } catch (err) {
    logger.error('[bookingNotifyService] notifyNewTimeAnswer failed', { error: err.message, bookingId: given && given.id });
  }
}

/**
 * Reminder fan-out (called by the bookingReminders cron). Sends to host (app) and invitee
 * (app or email), respecting the email suppression list for non-user invitees.
 */
/** Human lead label for a reminder offset in minutes. */
function formatLead(min) {
  if (min === 0) return 'now';
  if (min >= 1440) {
    const d = Math.round(min / 1440);
    return d === 1 ? 'tomorrow' : `in ${d} days`;
  }
  if (min >= 60) {
    const h = Math.round(min / 60);
    return h === 1 ? 'in about an hour' : `in ${h} hours`;
  }
  return `in ${min} minutes`;
}

// Said to an owner reminded in a host's place.
/**
 * The person a booking was given to hears it is theirs now, in the app and by push as a booking moved to them is, once
 * each time it is given to them; not someone who gave it to themself. A booking given to a business itself goes to its
 * owners (appRecipients). Never throws.
 * A business's booking also tells the person it was with, while they are still on its team, that it isn't theirs any
 * more, as their Cancellation setting allows: it comes off their schedule. Not someone who gave it away themself, nor the
 * business itself, which hosted some older bookings. Only a business's booking can say who is still on its team
 * (withCurrentTeam), so a person's or a home's tells only the new host: a home's could reach someone who has left it.
 * @param {Object} args.booking  as it is now
 * @param {string} args.was  its updated_at before it was given: two taps at once tell each of them once
 * @param {string|null} [args.previousHostId]  who it was with
 */
async function notifyBookingReassigned({ booking, eventType, page, actorUserId, was, previousHostId = null }) {
  try {
    const when = formatWhen(booking.start_at, booking.end_at, await hostZone(booking, page));
    const eventName = serviceNameOf(booking, eventType) || 'Appointment';
    const guest = booking.invitee_name || 'A guest';
    const metadata = { booking_id: booking.id, event_type_id: booking.event_type_id, kind: 'reassigned' };
    for (const userId of await appRecipients(booking.host_user_id)) {
      if (userId === String(actorUserId) || !(await notifyPrefs.hostWants(userId, 'reassigned'))) continue;
      await notifyAppUser(userId, {
        type: 'booking_rescheduled',
        title: `Booking assigned to you: ${eventName}`,
        body: `${guest} — ${when}.`,
        link: hostBookingLink(booking),
        metadata,
        idempotencyKey: `booking-reassigned:${booking.id}:${userId}:${was}`,
      });
    }
    const before = previousHostId ? String(previousHostId) : null;
    if (booking.owner_type !== 'business' || !before
      || [String(booking.host_user_id), String(actorUserId), String(booking.owner_id)].includes(before)) return;
    // A team that can't be read counts as nobody: someone who may have left is never told.
    const { onTeam } = await withCurrentTeam(booking, { orOwners: true });
    if (!onTeam(before) || !(await notifyPrefs.hostWantsKey(before, 'cancellation'))) return;
    await notifyAppUser(before, {
      type: 'booking_rescheduled',
      title: `Booking reassigned: ${eventName}`,
      body: `${guest} — ${when}. Someone else on your team has it now.`,
      link: hostBookingLink(booking),
      metadata: { ...metadata, role: 'previous_host' },
      idempotencyKey: `booking-reassigned:${booking.id}:${before}:${was}`,
    });
  } catch (err) {
    logger.error('[bookingNotifyService] notifyBookingReassigned failed', { error: err.message, bookingId: booking && booking.id });
  }
}

const NOTE_TEXT = 'A reminder about your upcoming booking.';

/** The one who booked reads a note in the app; somebody known only by an email address gets fixed wording. */
async function sendNote(booking, message, key) {
  if (booking.invitee_user_id) {
    const from = await businessNameOf(booking);
    await notificationService.createNotification({
      userId: booking.invitee_user_id,
      type: 'booking_nudge',
      title: from ? `A note from ${from} about your booking` : 'A note about your booking',
      body: message || NOTE_TEXT,
      icon: '📅',
      // The host detail is owner-only; the invitee's destination is My bookings.
      link: booking.invitee_user_id === booking.host_user_id ? hostBookingLink(booking) : '/app/scheduling/my-bookings',
      metadata: { booking_id: booking.id },
      context: 'personal',
      ...(key ? { idempotencyKey: `booking-note:${booking.id}:${key}`, orThrow: true } : {}),
    });
  } else if (booking.invitee_email) {
    const sent = await emailService.sendEmail({ to: booking.invitee_email, subject: 'A note about your booking', html: `<p>${NOTE_TEXT}</p>` });
    if (key && sent?.success === false) throw new Error(sent.error || 'EMAIL_SEND_FAILED');
  }
}

const NOTE_LEASE_MS = 60 * 1000;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * One note for one request key, kept as a BookingReminderLog row: unique for the booking and the key, its id made from
 * the text, its time in the future while the note is on its way. Answers { claimed } for whoever sends it, { sent } once
 * it was sent, { different } for another text under the same key, { busy } when the first is still on its way.
 */
async function claimNote(booking, key, message) {
  const kind = `note:${key.toLowerCase()}`;
  const hex = createHash('sha256').update(JSON.stringify([booking.id, kind, message || ''])).digest('hex');
  const id = hex.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  for (let tries = 0; tries < 20; tries += 1) {
    const { error } = await supabaseAdmin.from('BookingReminderLog')
      .insert({ id, booking_id: booking.id, kind, sent_at: new Date(Date.now() + NOTE_LEASE_MS).toISOString() });
    if (!error) return { claimed: id };
    if (error.code !== '23505') throw new Error(error.message);
    const { data: first, error: readError } = await supabaseAdmin.from('BookingReminderLog')
      .select('id, sent_at').eq('booking_id', booking.id).eq('kind', kind).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (first && first.id !== id) return { different: true };
    if (first && Date.parse(first.sent_at) <= Date.now()) return { sent: true };
    // On its way, or just let go because it couldn't be sent.
    await pause(250);
  }
  return { busy: true };
}

const noteSent = (id) => supabaseAdmin.from('BookingReminderLog').update({ sent_at: new Date().toISOString() }).eq('id', id);
const letNoteGo = (id) => supabaseAdmin.from('BookingReminderLog').delete().eq('id', id);

const HOST_LEFT = 'Its host is no longer on your team.';

async function notifyReminderUser(userId, booking, kind, notice) {
  const idempotencyKey = `booking-reminder:${booking.id}:${kind}:${userId}`;
  const notification = await notificationService.createNotification({
    userId,
    ...notice,
    icon: '📅',
    context: 'personal',
    idempotencyKey,
  });
  if (notification) return;

  // createNotification returns null for both a duplicate and a failed insert.
  // Only a checked receipt for this recipient/event permits the worker to proceed.
  const { data, error } = await supabaseAdmin.from('Notification')
    .select('id').eq('idempotency_key', idempotencyKey).eq('user_id', userId)
    .eq('type', 'booking_reminder').maybeSingle();
  if (error || !data) throw new Error('BOOKING_REMINDER_NOTIFICATION_UNAVAILABLE');
}

async function sendBookingReminder({ booking: given, eventType, page, kind, offsetMinutes }) {
  // Nothing is sent yet, so a team that can't be read is a reminder for the worker's next run.
  const { booking } = await withCurrentTeam(given);
  const eventName = serviceNameOf(booking, eventType) || 'Appointment';
  const inviteeTz = await customerZone(booking) || (page && page.timezone) || 'UTC';
  const whenInvitee = formatWhen(booking.start_at, booking.end_at, inviteeTz);
  const whenHost = formatWhen(booking.start_at, booking.end_at, await hostZone(booking, page));
  const label = Number.isFinite(offsetMinutes) ? formatLead(offsetMinutes) : (kind === 'reminder_1h' ? 'in about an hour' : 'tomorrow');
  const link = hostBookingLink(booking);

  // A business host resolves to the business's owners (appRecipients).
  const standIns = await standInsForHost(booking);
  const hostIds = standIns.length ? standIns : await appRecipients(booking.host_user_id);
  const hostEmails = [];
  for (const hostId of hostIds) {
    const prefs = await notifyPrefs.getPrefs(hostId);
    if (prefs.scheduling?.paused !== true
      && prefs.scheduling?.host?.reminder_sent?.email === true) {
      const { data: host, error } = await supabaseAdmin.from('User')
        .select('id,email,name').eq('id', hostId).maybeSingle();
      if (error || !host || typeof host.email !== 'string' || !host.email.trim()) {
        throw new Error('BOOKING_REMINDER_HOST_CONTACT_UNAVAILABLE');
      }
      hostEmails.push(host.email.trim());
    }
  }

  // Host reminder respects the host's 'reminder' notify-me toggle.
  for (const hostId of hostIds) {
    if (!(await notifyPrefs.hostWantsKey(hostId, 'reminder'))) continue;
    await notifyReminderUser(hostId, booking, kind, {
      type: 'booking_reminder',
      title: `Reminder: ${eventName} ${label}`,
      body: standIns.length ? `${whenHost}. ${HOST_LEFT}` : whenHost,
      link,
      metadata: { booking_id: booking.id, kind },
    });
  }

  for (const hostEmail of hostEmails) {
    const html = bookingEmailHtml({
      heading: `Reminder: ${eventName}`,
      intro: standIns.length ? `<strong>${escapeHtml(eventName)}</strong> is ${label}. ${HOST_LEFT}`
        : `You are hosting <strong>${escapeHtml(eventName)}</strong>, ${label}.`,
      whenLabel: whenHost,
      locationLabel: placeForHost(booking),
      withLabel: withAdded(booking),
      manageUrl: `${APP_URL}${link}`,
      footerNote: standIns.length ? 'You enabled email reminders for bookings.' : 'You enabled email reminders for your hosted bookings.',
    });
    const delivery = await emailService.sendEmail({
      to: hostEmail, subject: `Reminder: ${eventName} ${label}`, html,
    });
    if (delivery?.success !== true) throw new Error('BOOKING_REMINDER_HOST_EMAIL_UNAVAILABLE');
  }

  const businessName = await businessNameOf(booking);
  const what = businessName ? `${eventName} with ${businessName}` : eventName;
  if (booking.invitee_user_id) {
    await notifyReminderUser(booking.invitee_user_id, booking, kind, {
      type: 'booking_reminder',
      title: `Reminder: ${what} ${label}`,
      body: whenInvitee,
      link: booking.invitee_user_id === booking.host_user_id ? link : '/app/scheduling/my-bookings',
      metadata: { booking_id: booking.id, kind },
    });
  }
  const accountEmail = await bookerEmail(booking);
  const emailTo = accountEmail || guestEmail(booking);
  if (emailTo && schedulingOn()) {
    if (await isEmailSuppressed(emailTo, booking.owner_type, booking.owner_id)) return;
    const [organizer, place] = await Promise.all([inviteOrganizer(booking), placeForGuest(booking, eventType)]);
    const attachments = [await buildBookingIcs({ booking: { ...booking, invitee_email: emailTo }, eventType, method: 'REQUEST', organizer, location: place.calendar })];
    // A guest gets a link of their own, as in the confirmation: to see, move or cancel it. (Required here: a loop.)
    const guestToken = accountEmail ? null : await require('./bookingService').emailManageToken(booking);
    const html = bookingEmailHtml({
      heading: `Reminder: ${what}`,
      intro: `This is a reminder for your upcoming <strong>${escapeHtml(what)}</strong>, ${label}.`,
      whenLabel: whenInvitee,
      locationLabel: place.text,
      withLabel: withAdded(booking),
      manageUrl: accountEmail ? `${APP_URL}/app/scheduling/my-bookings` : (guestToken ? `${APP_URL}/booking/${guestToken}` : null),
      footerNote: accountEmail ? 'You can turn these emails off in Settings, under email notifications.' : 'You are receiving this because you have an upcoming booking.',
    });
    const delivery = await emailService.sendEmail({ to: emailTo, subject: `Reminder: ${what} ${label}`, html, attachments });
    // sendEmail reports provider rejection/unavailability as a value. The worker
    // must see failure so its existing catch releases the claim for a later retry.
    // Someone signed in has the notice in the app already, and trying again would send the host's email again.
    if (delivery?.success !== true && accountEmail) logger.warn('[bookingNotifyService] reminder email not sent', { bookingId: booking.id, kind });
    else if (delivery?.success !== true) throw new Error('BOOKING_REMINDER_EMAIL_UNAVAILABLE');
  }
}

/** Link to the ordinary public service only. A waitlist notice carries no hold or guest management token. */
function waitlistNotice(pageSlug, eventSlug, opening) {
  let link = `/book/${encodeURIComponent(pageSlug)}/${encodeURIComponent(eventSlug)}`;
  // Only a public time and duration travel with the link. The customer
  // checks live availability and terms before choosing whether to book.
  if (opening) {
    const minutes = (Date.parse(opening.end_at) - Date.parse(opening.start_at)) / 60000;
    link += '?' + new URLSearchParams({ opening: opening.start_at, minutes: String(minutes) });
  }
  const target = new URL(link, process.env.PUBLIC_WEB_URL || APP_URL);
  const title = 'A time opened up';
  const body = 'Check the available times. You still need to book your visit.';
  const html = `<p>${escapeHtml(body)}</p><p><a href="${escapeHtml(target.href)}">See available times</a></p>`;
  return { title, body, link, html };
}

module.exports = { waitlistNotice, sendNote, claimNote, noteSent, letNoteGo, notifyBookingEvent, notifyNewTimeAnswer, notifyBookingReassigned, sendBookingReminder, businessNameOf, formatWhen, hostBookingLink, _internal: { bookingEmailHtml, buildBookingIcs } };
