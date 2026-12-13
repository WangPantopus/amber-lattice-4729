/**
 * Mail comes in the morning (Mail tab, SRV-1; founder decision 2026-10-27: ordinary mail arrives once a day,
 * time-sensitive pieces right away).
 *
 * The one delivery rule. Every writer of a Mail row asks deliveryFor() (or withDelivery() for several rows) before it
 * inserts, and stores the delivered_at and special_delivery it answers:
 *   - A special delivery lands now: certified, urgency time_sensitive or overdue, or due today or earlier in the
 *     mailbox's time zone.
 *   - Anything else lands at the next 7:00 a.m. in the mailbox's time zone: the Home's (from its location) for Home
 *     mail, the person's own (resolved like the briefings: their briefing location, else their saved zone) for theirs.
 *     A mailbox whose zone can't be told gets Pacific time, where the pilot is.
 * The database can't tell a Home's time zone, so the rule lives here; Mail.delivered_at defaults to now(), so a writer
 * that skipped it would deliver at once rather than lose a piece. Reads show only pieces whose delivered_at has come
 * (utils/homeMailAccess onlyDelivered), so delivery never waits on a scheduled job.
 */
const { DateTime } = require('luxon');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { resolveHomeTimezone, validTimezone } = require('../utils/timezone');
const { visibleMailFilter, mailReaderIdsOrThrow, canAccessMail, getAccessibleHomeIds } = require('../utils/homeMailAccess');

const MORNING_HOUR = 7;
const FALLBACK_TIME_ZONE = 'America/Los_Angeles';
const ZONE_CACHE_MS = 10 * 60 * 1000;
const zoneCache = new Map();

/** The next morning round strictly after `now` in this zone: today's 7:00 if it hasn't come yet, else tomorrow's. */
function nextRound(timeZone, now = new Date()) {
  const local = DateTime.fromJSDate(now, { zone: timeZone });
  let round = local.set({ hour: MORNING_HOUR, minute: 0, second: 0, millisecond: 0 });
  if (round <= local) round = round.plus({ days: 1 }).set({ hour: MORNING_HOUR, minute: 0, second: 0, millisecond: 0 });
  return round.toJSDate();
}

/** This date in this zone, as YYYY-MM-DD. */
function localDate(date, timeZone) {
  return DateTime.fromJSDate(date, { zone: timeZone }).toISODate();
}

/** Whether a piece skips the morning round. `piece` carries certified, urgency and due_date (YYYY-MM-DD or ISO). */
function isSpecialDelivery(piece, timeZone, now = new Date()) {
  if (piece.certified === true) return true;
  if (piece.urgency === 'time_sensitive' || piece.urgency === 'overdue') return true;
  if (piece.due_date) {
    const due = String(piece.due_date).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(due) && due <= localDate(now, timeZone)) return true;
  }
  return false;
}

// The most zones kept at once. Past it the ones that ran out go, then the oldest: emptying the whole cache made the
// morning notice, which asks for everyone with new mail on every run, read each zone again.
const ZONE_CACHE_MAX = 50000;

function trimZoneCache() {
  if (zoneCache.size < ZONE_CACHE_MAX) return;
  const now = Date.now();
  for (const [key, hit] of zoneCache) if (hit.until <= now) zoneCache.delete(key);
  // A Map keeps the order its keys were added in, so the first are the oldest.
  for (const key of zoneCache.keys()) {
    if (zoneCache.size < ZONE_CACHE_MAX * 0.9) break;
    zoneCache.delete(key);
  }
}

function cached(key, read) {
  const hit = zoneCache.get(key);
  if (hit && hit.until > Date.now()) return hit.zone;
  trimZoneCache();
  const entry = { until: Date.now() + ZONE_CACHE_MS };
  // A read that failed isn't kept: the next ask reads again instead of answering "no zone" (Pacific) for ten minutes.
  entry.zone = read().then((value) => value, () => {
    if (zoneCache.get(key) === entry) zoneCache.delete(key);
    return null;
  });
  zoneCache.set(key, entry);
  return entry.zone;
}

/** A Home's time zone from its location, or null when it has none. */
function homeTimeZone(homeId) {
  if (!homeId) return Promise.resolve(null);
  return cached(`home:${homeId}`, async () => {
    const { data, error } = await supabaseAdmin.from('Home')
      .select('id, location, map_center_lat, map_center_lng').eq('id', homeId).maybeSingle();
    // Thrown, not answered as "no zone": cached() keeps an answer for ten minutes and drops a failed read.
    if (error) throw new Error(error.message);
    if (!data) return null;
    return resolveHomeTimezone(data, null);
  });
}

/** A person's own time zone, the way the briefings resolve it, or null. */
function personTimeZone(userId) {
  if (!userId) return Promise.resolve(null);
  return cached(`user:${userId}`, async () => {
    // Loaded here: the location resolver pulls in the context services, which this module doesn't otherwise need.
    // eslint-disable-next-line global-require
    const { resolveNotificationTimezone } = require('./context/locationResolver');
    return validTimezone(await resolveNotificationTimezone(userId));
  });
}

/** The time zone of the mailbox a piece goes to: its Home's for Home mail, its person's otherwise. */
async function mailboxTimeZone(piece) {
  const zone = piece.recipient_home_id
    ? await homeTimeZone(piece.recipient_home_id)
    : await personTimeZone(piece.recipient_user_id);
  return zone || FALLBACK_TIME_ZONE;
}

// A vacation hold keeps a person's own ordinary mail until the morning they're back (services/mailVacation, SRV-5).
async function heldUntil(piece, natural) {
  // eslint-disable-next-line global-require
  return require('./mailVacation').heldUntil(piece, natural);
}

/**
 * When this piece goes into the box. `piece` has the recipient and the fields the rule reads (certified, urgency,
 * due_date). `immediate` lands it now without marking it special (a welcome letter on first open).
 * @returns {Promise<{ delivered_at: string, special_delivery: boolean }>}
 */
async function deliveryFor(piece, { now = new Date(), immediate = false } = {}) {
  if (immediate) return { delivered_at: now.toISOString(), special_delivery: false };
  let timeZone = FALLBACK_TIME_ZONE;
  try {
    timeZone = await mailboxTimeZone(piece);
  } catch (error) {
    logger.warn('mailDelivery: time zone unavailable, using the fallback', { error: error.message });
  }
  if (isSpecialDelivery(piece, timeZone, now)) return { delivered_at: now.toISOString(), special_delivery: true };
  const natural = nextRound(timeZone, now);
  // A hold that can't be read must not stop the piece: a business's bill and a Pantopus letter are delivered by writers
  // that log a failure and move on, so it would never arrive. It goes out on the next round instead, and the hourly
  // vacationHoldExpiry job re-holds waiting mail for everyone with a hold (mailVacation.syncHeldMail).
  let held = null;
  try {
    held = await heldUntil(piece, natural);
  } catch (error) {
    logger.warn('mailDelivery: vacation hold unavailable, delivering normally', { error: error.message });
  }
  if (!held) return { delivered_at: natural.toISOString(), special_delivery: false };
  // Held: it waits for the release round and remembers its own, so a changed hold can move it (mailVacation).
  return { delivered_at: held.until.toISOString(), special_delivery: false, mail_extracted: {
    ...(piece.mail_extracted || {}), vacation_hold_id: held.holdId, natural_delivered_at: natural.toISOString() } };
}

/**
 * After a writer stored pieces: the people a vacation hold kept one for get their hold's bundle and count brought up to
 * date (services/mailVacation). Never throws.
 */
async function afterStored(rows) {
  const people = [...new Set((rows || []).filter((r) => r?.mail_extracted?.vacation_hold_id && r.recipient_user_id)
    .map((r) => r.recipient_user_id))];
  // eslint-disable-next-line global-require
  for (const userId of people) await require('./mailVacation').syncHeldMailSafe(userId);
}

/** The rows with their delivery fields set, for a writer that inserts several at once. */
async function withDelivery(rows, options = {}) {
  const now = options.now || new Date();
  return Promise.all((rows || []).map(async (row) => ({ ...row, ...(await deliveryFor(row, { ...options, now })) })));
}

/**
 * How many pieces a query finds, counted as the box shows them (SRV-5): a bundle is one piece, counted once when any of
 * its pieces is among them, and its pieces don't count on their own. `build(select, options)` answers the query, with
 * bundle wrappers already left out.
 */
async function countPieces(build) {
  const [loose, bundled] = await Promise.all([
    build('id', { count: 'exact', head: true }).is('bundle_id', null),
    build('bundle_id').not('bundle_id', 'is', null).limit(5000),
  ]);
  if (loose.error || bundled.error) throw new Error((loose.error || bundled.error).message);
  return (loose.count || 0) + new Set((bundled.data || []).map((row) => row.bundle_id)).size;
}

// The most rows a list read asks for when it may stand in for countPieces' two reads; under the API's max_rows (1000).
const LISTED_PIECES_MAX = 200;

/**
 * countPieces, from every row the query finds (each with its bundle_id) when they've already been read: the same
 * count, with no read of its own. Only for a list that came back whole (fewer rows than it asked for).
 */
function countListedPieces(rows) {
  const loose = rows.filter((row) => row.bundle_id == null).length;
  return loose + new Set(rows.filter((row) => row.bundle_id != null).map((row) => row.bundle_id)).size;
}

// Pieces a person can read, for the mailbox-wide numbers: their own and their readable Homes' (not Earn, which stays
// hidden with mail_extras), delivered by `now`, neither deleted nor shredded.
function readableDelivered(select, options, userId, homeIds, now) {
  return supabaseAdmin.from('Mail').select(select, options)
    .or(visibleMailFilter(userId, homeIds))
    .or('drawer.is.null,drawer.neq.earn')
    .or('lifecycle.is.null,lifecycle.neq.shredded')
    // A Local Offer's coupon saved to the Vault (Wave E) was put there by the person: it never came in a round.
    .neq('type', 'coupon')
    // A bundle is a wrapper: its pieces are what came.
    .or('mail_object_type.is.null,mail_object_type.neq.bundle')
    .is('deleted_at', null)
    .lte('delivered_at', now.toISOString());
}

/**
 * When the latest round that brought this person a piece they can read came (by `now`), or null. A special delivery
 * lands on its own, so it never makes a round.
 */
async function lastRoundAt({ userId, homeIds, now = new Date() }) {
  const { data: latest, error } = await readableDelivered('delivered_at', undefined, userId, homeIds, now)
    .eq('special_delivery', false)
    .order('delivered_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  if (!latest?.length) return null;
  // The database keeps microseconds (delivered_at defaults to now()) and a Date keeps milliseconds. Callers count what
  // was "delivered by the round", so a time with digits past the millisecond is rounded up: rounded down, the piece
  // that made the round fell just after it and was left out of its own count.
  const at = new Date(latest[0].delivered_at);
  const pastMillisecond = /\.\d{3}(\d+)/.exec(String(latest[0].delivered_at));
  return pastMillisecond && Number(pastMillisecond[1]) > 0 ? new Date(at.getTime() + 1) : at;
}

/**
 * The mailbox's delivery line for GET /api/mailbox/v2/drawers: the latest morning round that brought this person a
 * piece they can read, how many came in the 24 hours up to it (special deliveries included) and how many of those are
 * unopened, and the next round of their own mailbox.
 * @returns {Promise<{ last_at: string|null, last_count: number, last_unopened: number, next_at: string, time_zone: string }>}
 */
async function deliverySummary({ userId, homeIds, now = new Date() }) {
  // The latest round doesn't depend on the time zone, so the two are read together; a failure counts in the old order.
  const lastRead = lastRoundAt({ userId, homeIds, now }).then((at) => ({ at }), (error) => ({ error }));
  const timeZone = (await personTimeZone(userId)) || FALLBACK_TIME_ZONE;
  const summary = { last_at: null, last_count: 0, last_unopened: 0, next_at: nextRound(timeZone, now).toISOString(), time_zone: timeZone };
  const last = await lastRead;
  if (last.error) throw last.error;
  const lastAt = last.at;
  if (!lastAt) return summary;
  const windowStart = new Date(lastAt.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const inWindow = (select, options) => readableDelivered(select, options, userId, homeIds, lastAt)
    .gt('delivered_at', windowStart);
  const unopened = (select, options) => inWindow(select, options).eq('viewed', false).is('opened_at', null);
  // A round's pieces usually fit one list read, which then gives both counts; a bigger round is counted.
  const { data: listed, error } = await inWindow('bundle_id, viewed, opened_at').limit(LISTED_PIECES_MAX);
  if (error) throw new Error(error.message);
  const rows = listed || [];
  const [lastCount, lastUnopened] = rows.length < LISTED_PIECES_MAX
    ? [countListedPieces(rows), countListedPieces(rows.filter((row) => row.viewed === false && row.opened_at == null))]
    : await Promise.all([countPieces(inWindow), countPieces(unopened)]);
  return { ...summary, last_at: lastAt.toISOString(), last_count: lastCount, last_unopened: lastUnopened };
}

/**
 * Today's mail, for the Today screen's line: this morning's round (when it came, how many of its pieces are still
 * unopened) and how many pieces in the box need the person today (time-sensitive, overdue, or due today or earlier,
 * opened or not, until they're done). Counted as the box shows them, from the person's own mail and their proven
 * Homes'. `last_at` is null when no round came today in their zone.
 * @returns {Promise<{ last_at: string|null, last_unopened: number, needs_you_today: number, time_zone: string }>}
 */
async function todaySummary({ userId, now = new Date() }) {
  const homeIds = await getAccessibleHomeIds(userId);
  const line = await deliverySummary({ userId, homeIds, now });
  const today = localDate(now, line.time_zone);
  const roundToday = Boolean(line.last_at) && localDate(new Date(line.last_at), line.time_zone) === today;
  const needsYouToday = await countPieces((select, options) => readableDelivered(select, options, userId, homeIds, now)
    .in('lifecycle', ['delivered', 'opened'])
    .eq('archived', false)
    .or(`urgency.in.(time_sensitive,overdue),due_date.lte.${today}`));
  return { last_at: roundToday ? line.last_at : null, last_unopened: roundToday ? line.last_unopened : 0,
    needs_you_today: needsYouToday, time_zone: line.time_zone };
}

/**
 * Tell the people who can read these special deliveries that they came, once, when they land (mail_delivered, which
 * opens the piece). Ordinary pieces wait for the morning notice instead. Each piece: { id, recipient_user_id,
 * recipient_home_id, senderName, mailType, mailIntent, amount, address, vendorName }; a household piece (no
 * recipient_user_id) goes to everyone the Home mail rule shows it to, except `excludeUserId` (its sender). Never
 * throws: a failed notice doesn't fail the write that stored the piece.
 */
async function announceSpecialDeliveries(pieces, { excludeUserId = null } = {}) {
  // eslint-disable-next-line global-require
  const notificationService = require('./notificationService');
  for (const piece of pieces || []) {
    if (!piece?.id) continue;
    try {
      let recipients = piece.recipient_user_id ? [piece.recipient_user_id] : [];
      if (!piece.recipient_user_id && piece.recipient_home_id) {
        const readers = await mailReaderIdsOrThrow(piece.recipient_home_id);
        const mail = { id: piece.id, recipient_user_id: null, recipient_home_id: piece.recipient_home_id };
        recipients = [];
        for (const reader of readers) if (await canAccessMail(mail, reader)) recipients.push(reader);
      }
      for (const recipientUserId of recipients.filter((id) => id && id !== excludeUserId)) {
        await notificationService.notifyMailDelivered({
          recipientUserId, senderName: piece.senderName || 'Someone', mailId: piece.id, mailIntent: piece.mailIntent,
          mailType: piece.mailType, address: piece.address, amount: piece.amount, vendorName: piece.vendorName, special: true,
        });
      }
    } catch (error) {
      logger.warn('Special delivery notice failed (non-blocking)', { mailId: piece.id, error: error.message });
    }
  }
}

module.exports = {
  MORNING_HOUR, FALLBACK_TIME_ZONE, nextRound, localDate, isSpecialDelivery, homeTimeZone, personTimeZone,
  mailboxTimeZone, deliveryFor, withDelivery, lastRoundAt, deliverySummary, announceSpecialDeliveries, afterStored, countPieces,
  countListedPieces, LISTED_PIECES_MAX, todaySummary,
};
