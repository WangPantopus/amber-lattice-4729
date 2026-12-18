// ============================================================
// JOB: Calendarly booking reminders — runs every 15 minutes (registered in jobs/index.js).
// Sends reminders for confirmed bookings at each lead offset configured on the booking's page
// (BookingPage.reminder_minutes, default [1440, 60] = 1 day + 1 hour). Recipients: host (subject
// to their notify prefs) + invitee (app or email). Deduped via BookingReminderLog UNIQUE(booking_id, kind); the kind of
// one sent again, for a booking moved since, has the new start in it.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const notify = require('../services/scheduling/bookingNotifyService');
const bookingService = require('../services/scheduling/bookingService');
const notifyPrefs = require('../services/scheduling/schedulingNotifyPrefs');
const { skipForLaunchCut } = require('../utils/featureFlags');

const MIN = 60 * 1000;
const DEFAULT_REMINDER_MINUTES = [1440, 60];
const MAX_OFFSET_MIN = 30 * 24 * 60; // matches the existing booking-page API limit
const SCAN_AHEAD_MIN = MAX_OFFSET_MIN + 15;
// How far PAST an offset a late cron run may still deliver. The old band was exactly one cron
// cadence wide (15 min), so any missed/late run (deploy, downtime) skipped that offset forever.
const CATCHUP_MIN = 120;
// How long before its offset a reminder can go out, and how often this runs.
const EARLY_MIN = 8;
const CADENCE_MIN = 15;

async function logRow(bookingId, kind) {
  const { data } = await supabaseAdmin
    .from('BookingReminderLog')
    .select('id, sent_at')
    .eq('booking_id', bookingId)
    .eq('kind', kind)
    .maybeSingle();
  return data;
}

/** Sent well before one was due for the time this booking has now: it was for the time the booking was moved from. */
function forEarlierTime(row, booking, offset) {
  return Date.parse(row.sent_at) < Date.parse(booking.start_at) - (offset + EARLY_MIN + CADENCE_MIN) * MIN;
}

async function logSent(bookingId, kind) {
  // Insert-first dedupe: the UNIQUE(booking_id, kind) index makes a concurrent duplicate fail.
  const { error } = await supabaseAdmin.from('BookingReminderLog').insert({ booking_id: bookingId, kind });
  return !error;
}

// How many of a business's bookings one run closes; the rest wait for the next.
const COMPLETE_AT_ONCE = 500;

/**
 * Terminal sweep: confirmed bookings whose end time passed become 'completed'.
 *
 * Without this transition nothing in the system ever writes 'completed', which silently
 * breaks the insights math — getNoShowReport's denominator is completed + no_show, so the
 * no-show rate reads 100% forever. Hosts can still flip completed → no_show afterwards
 * (markNoShow allows it) when someone truly didn't turn up.
 */
async function completePastBookings(nowMs) {
  const nowIso = new Date(nowMs).toISOString();
  // A business's own bookings are closed one at a time, each followed at once by what a finished visit sets off
  // (bookingService.onCompleted). The update answers a booking to the one run that closed it, so that happens once; and
  // a run that stops halfway leaves the rest still to close, for the next run, never closed with nothing said.
  const { data: own, error: readError } = await supabaseAdmin
    .from('Booking')
    .select('id')
    .eq('status', 'confirmed')
    .eq('owner_type', 'business')
    .is('cohost_of_booking_id', null)
    .lt('end_at', nowIso)
    .order('end_at', { ascending: true })
    .limit(COMPLETE_AT_ONCE);
  if (readError) {
    logger.error('[bookingReminders] complete sweep failed', { error: readError.message });
    return;
  }
  let completed = 0;
  for (const { id } of own || []) {
    const { data: booking, error } = await supabaseAdmin
      .from('Booking')
      .update({ status: 'completed', updated_at: nowIso })
      .eq('id', id)
      .eq('status', 'confirmed') // cancelled, or marked done by hand, meanwhile
      .select('*')
      .maybeSingle();
    if (error) {
      logger.error('[bookingReminders] booking not completed', { bookingId: id, error: error.message });
      continue;
    }
    if (!booking) continue;
    completed += 1;
    await bookingService.onCompleted(booking);
  }
  // Everything else that has ended has nothing to follow it: a person's, a home's, and the copies that hold a co-host's time.
  const { data, error } = await supabaseAdmin
    .from('Booking')
    .update({ status: 'completed', updated_at: nowIso })
    .eq('status', 'confirmed')
    .lt('end_at', nowIso)
    .or('owner_type.neq.business,cohost_of_booking_id.not.is.null')
    .select('id');
  if (error) {
    logger.error('[bookingReminders] complete sweep failed', { error: error.message });
    return;
  }
  completed += (data || []).length;
  if (completed) logger.info('[bookingReminders] bookings completed', { count: completed });
}

async function runBookingReminders() {
  const now = Date.now();
  await completePastBookings(now);
  const released = await bookingService.sweepUnpaidBookings();
  if (released) logger.info('[bookingReminders] unpaid business checkouts let go', { count: released });
  // Times held for a quote's deposit that was never taken. Never throws.
  await require('../services/quotes/quotes').sweepHeldVisits();
  // Quotes whose visit was unscheduled with a deposit held: their 14 days (reminders, then the refund). Never throws.
  const refunded = await require('../services/quotes/quotes').sweepDroppedVisits();
  if (refunded) logger.info('[bookingReminders] unscheduled jobs cancelled and refunded', { count: refunded });
  // Launch cut #5 (Public scheduling): booking reminders are off for the first
  // launch; the engine's completion sweep above keeps running.
  if (skipForLaunchCut('public_scheduling', 'bookingReminders')) return;
  const fromIso = new Date(now - CATCHUP_MIN * MIN).toISOString();
  const toIso = new Date(now + SCAN_AHEAD_MIN * MIN).toISOString();

  const { data: bookings, error } = await supabaseAdmin
    .from('Booking')
    .select('*')
    .eq('status', 'confirmed')
    .gte('start_at', fromIso)
    .lte('start_at', toIso);

  if (error) {
    logger.error('[bookingReminders] query failed', { error: error.message });
    return;
  }
  if (!bookings || !bookings.length) return;

  const etCache = new Map();
  const pageCache = new Map();
  const prefsCache = new Map();
  let sent = 0;

  for (const booking of bookings) {
    if (booking.page_id && !pageCache.has(booking.page_id)) {
      const { data: page, error: pageError } = await supabaseAdmin.from('BookingPage').select('*').eq('id', booking.page_id).maybeSingle();
      if (pageError) {
        logger.error('[bookingReminders] page lookup failed', { bookingId: booking.id, error: pageError.message });
        continue;
      }
      pageCache.set(booking.page_id, page || null);
    }
    const page = booking.page_id ? pageCache.get(booking.page_id) : null;

    // Offsets: an explicit page-level config wins; otherwise the host's "reminder lead times"
    // preference (Scheduling Notification Preferences screen — previously stored but never
    // read, so the setting was inert). getPrefs falls back to the [1d, 1h] defaults.
    const prefUserId = booking.host_user_id || booking.owner_user_id;
    if (prefUserId && !prefsCache.has(prefUserId)) {
      prefsCache.set(prefUserId, await notifyPrefs.getPrefs(prefUserId));
    }
    const prefs = prefUserId ? prefsCache.get(prefUserId) : null;
    const prefOffsets = prefs
      ? prefs.reminder_lead_times
        .filter((lt) => lt && lt.enabled !== false && Number.isFinite(Number(lt.minutes)))
        .map((lt) => Number(lt.minutes))
      : DEFAULT_REMINDER_MINUTES;
    const offsets = (page && Array.isArray(page.reminder_minutes)
      ? page.reminder_minutes
      : prefOffsets
    ).filter((m) => Number.isInteger(m) && m >= 0 && m <= MAX_OFFSET_MIN);

    const minutesUntil = (Date.parse(booking.start_at) - now) / MIN;
    for (const offset of offsets) {
      // At-start reminders wait until the start. Other lead times stay upcoming-only.
      if (offset === 0 ? minutesUntil > 0 : minutesUntil <= 0) continue;
      // Due once the offset instant is at most one cron cadence ahead; a CATCHUP band behind
      // covers late/missed runs so the reminder arrives late instead of never. Runs overlap
      // by design — the UNIQUE(booking_id, kind) log dedupes.
      if (minutesUntil > offset + EARLY_MIN) continue; // not due yet
      if (minutesUntil < offset - CATCHUP_MIN) continue; // stale beyond usefulness
      let kind = `reminder_${offset}m`;
      const before = await logRow(booking.id, kind);
      if (before) {
        if (!forEarlierTime(before, booking, offset)) continue;
        kind = `${kind}@${new Date(booking.start_at).toISOString()}`;
        if (await logRow(booking.id, kind)) continue;
      }
      // The scan may be old by the time this booking is processed. Do not claim
      // an offset for a cancelled or moved booking; a later scan handles its new time.
      const { data: currentBooking, error: currentBookingError } = await supabaseAdmin
        .from('Booking')
        .select('status,start_at,end_at,host_user_id')
        .eq('id', booking.id)
        .maybeSingle();
      if (currentBookingError) {
        logger.error('[bookingReminders] current booking lookup failed', { bookingId: booking.id, error: currentBookingError.message });
        continue;
      }
      if (!currentBooking || currentBooking.status !== 'confirmed'
        || currentBooking.start_at !== booking.start_at
        || currentBooking.end_at !== booking.end_at
        || currentBooking.host_user_id !== booking.host_user_id) continue;
      if (!(await logSent(booking.id, kind))) continue;

      try {
        if (booking.event_type_id && !etCache.has(booking.event_type_id)) {
          const { data: et, error: eventTypeError } = await supabaseAdmin.from('EventType').select('*').eq('id', booking.event_type_id).maybeSingle();
          if (eventTypeError) throw eventTypeError;
          etCache.set(booking.event_type_id, et || null);
        }
        await notify.sendBookingReminder({
          booking,
          eventType: booking.event_type_id ? etCache.get(booking.event_type_id) : null,
          page,
          kind,
          offsetMinutes: offset,
        });
        sent += 1;
      } catch (err) {
        logger.error('[bookingReminders] send failed', { bookingId: booking.id, kind, error: err.message });
        // The log row was claimed BEFORE the send (insert-first dedupe). Release it so the
        // next run retries a failed send — otherwise the reminder is lost forever. Erring on
        // the delete side risks a duplicate reminder at worst, never a silent drop.
        const { error: delErr } = await supabaseAdmin
          .from('BookingReminderLog')
          .delete()
          .eq('booking_id', booking.id)
          .eq('kind', kind);
        if (delErr) {
          logger.warn('[bookingReminders] failed to release reminder log for retry', { bookingId: booking.id, kind, error: delErr.message });
        }
      }
    }
  }

  if (sent > 0) logger.info('[bookingReminders] reminders sent', { count: sent });
}

module.exports = { runBookingReminders };
