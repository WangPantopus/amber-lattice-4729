'use strict';

/**
 * Nearby Plans notifications (build brief §7, board A3).
 *
 * Every notice is an in-app Notification row right away. The push is sent by
 * this module, not by createNotification, so Plans can:
 *  - hold pushes during quiet hours (the person's own, from their notification
 *    preferences, else 9 PM to 8 AM, in their time zone), except within 2 hours
 *    of a plan the person is in;
 *  - bundle asks: the first ask on a plan pushes at once with Accept/Decline;
 *    more asks within 10 minutes become one push, without buttons;
 *  - attach the push categories and the ids their buttons need
 *    (PLAN_REQUEST, PLAN_REMINDER, PLAN_CHANGED).
 * Held pushes carry metadata.push_deferred_until; jobs/planJobs.js sends them.
 * Notices carry the area only, never an address or the venue's name.
 *
 * The host also hears when a guest leaves and when a rule lets someone in, and a guest
 * who hasn't answered "Still coming?" is asked once more (AI assistant phase 2 contract
 * §3.7). These are ordinary Plans notices, not assistant nudges: no daily cap.
 */

const { resolveNotificationTimezone } = require('../context/locationResolver');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const pushService = require('../pushService');
const notificationService = require('../notificationService');
const pantopusLetters = require('../pantopusLetters');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const rules = require('./planRules');

// Quiet hours for people who haven't set their own: 9 PM to 8 AM (minutes of the day).
const DEFAULT_QUIET = { start: 21 * 60, end: 8 * 60 };
const NEAR_PLAN_MS = 2 * 60 * 60 * 1000;
const BUNDLE_WINDOW_MS = 10 * 60 * 1000;
// Guests without an account who say they're in: several in an hour become one push.
const GUEST_BUNDLE_WINDOW_MS = 60 * 60 * 1000;

const CATEGORY_BY_TYPE = {
  plan_request: 'PLAN_REQUEST',
  plan_reminder: 'PLAN_REMINDER',
  plan_changed: 'PLAN_CHANGED',
  // Asked again: the same Still coming / Can't make it buttons.
  plan_still_coming_reminder: 'PLAN_CHANGED',
  // I'm in / Can't make it. Not for a playdate: saying you're in needs the kids' ages.
  plan_invite: 'PLAN_INVITE',
  // A guest without an account waits for the host's yes: Let in / Not this time (Plans for the holidays, H1).
  plan_guest_waiting: 'PLAN_GUEST_OK',
};

const ICON_BY_KIND = {
  watch_party: '📺',
  playdate: '🛝',
  pickup_game: '🏓',
  walk_coffee: '☕',
  study_group: '📚',
  food_drinks: '🍽️',
  game_night: '🎲',
  outdoors: '🥾',
  something_else: '📅',
};

// "Happy hour" for drinks: a noun a sentence can use ("Your happy hour is today").
const FOOD_NOUNS = { dinner: 'dinner', potluck: 'potluck', drinks: 'happy hour', brunch: 'brunch', bbq: 'barbecue' };
const OUTDOOR_NOUNS = { hike: 'hike', bike_ride: 'bike ride', run: 'run' };

// ── Words ────────────────────────────────────────────────────

function noun(plan) {
  // A business's plan goes by what the business called it: "clinic", "open play", "kids' class".
  if (plan.business_user_id) {
    const label = require('./planBusiness').labelView(plan);
    if (label) return label.text.toLowerCase();
  }
  switch (plan.kind) {
    case 'watch_party': return 'watch party';
    case 'playdate': return 'playdate';
    case 'pickup_game': return 'pickup game';
    case 'walk_coffee': {
      const walkKind = plan.details?.walk_kind;
      if (walkKind === 'coffee') return 'coffee';
      if (walkKind === 'dog_walk') return 'dog walk';
      if (walkKind === 'stroller_walk') return 'stroller walk';
      return 'walk';
    }
    case 'study_group': return 'study group';
    // A detail not chosen is its default (planActions.normalizeDetails): dinner, a hike.
    case 'food_drinks': return FOOD_NOUNS[plan.details?.food_kind || 'dinner'] || 'get-together';
    case 'game_night': return 'game night';
    case 'outdoors': return OUTDOOR_NOUNS[plan.details?.outdoor_kind || 'hike'] || 'outing';
    default: return 'plan';
  }
}

function capitalized(text) {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function timeText(date, tz) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(date);
}

/**
 * "today 5:30 PM", "tomorrow 9:00 AM", "Sun 1:25 PM" (or "Sunday 1:25 PM" with long; "Sunday at 1:25 PM" with at);
 * a week or more out the date too, "Thu, Oct 22 5:15 PM", as the apps' rows say it. `now` is the moment the words are
 * for (heldPushText reads what a row said when it was written).
 */
function whenText(startsAt, tz, { long = false, hideTime = false, dayPart = null, at = false, now = new Date() } = {}) {
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return '';
  const zone = tz || rules.DEFAULT_TIMEZONE;
  const today = rules.localParts(now, zone).date;
  const tomorrow = rules.localParts(new Date(now.getTime() + 24 * 60 * 60 * 1000), zone).date;
  const day = rules.localParts(date, zone).date;
  const daysAhead = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / (24 * 60 * 60 * 1000));
  let dayText;
  if (day === today) dayText = 'today';
  else if (day === tomorrow) dayText = 'tomorrow';
  else {
    dayText = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: long ? 'long' : 'short' }).format(date);
    if (daysAhead >= 7) dayText += `, ${new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric' }).format(date)}`;
  }
  if (hideTime) {
    // "this morning", "tonight", "tomorrow afternoon", "Sun evening".
    if (dayText === 'today' && dayPart) return dayPart === 'night' ? 'tonight' : `this ${dayPart}`;
    return `${dayText} ${dayPart || ''}`.trim();
  }
  return `${dayText} ${at ? 'at ' : ''}${timeText(date, zone)}`;
}

function bandText(band) {
  switch (band) {
    case 'under_1_mi': return 'under 1 mi away';
    case 'about_1_mi': return 'about 1 mi away';
    case 'about_2_mi': return 'about 2 mi away';
    case 'about_3_mi': return 'about 3 mi away';
    case 'about_5_mi': return 'about 5 mi away';
    default: return null;
  }
}

function areaPhrase(plan) {
  const label = String(plan.area_label || '').trim();
  if (!label) return '';
  return /^near\s/i.test(label) ? `near ${label.slice(5)}` : `in ${label}`;
}

/** Where, as a notice may say it: "at Sam's place" at home, "online", else the area. Never a link. */
function placePhrase(plan, hostFirst) {
  if (plan.place_kind === 'online') return 'online';
  return plan.place_kind === 'home' ? `at ${hostFirst}'s place` : areaPhrase(plan);
}

/** After "Now Sunday at 2:00 PM, " or "Sam moved the plan to …, ": "with a new link", "online" or "at a new place". */
function newPlaceWords(plan, linkChanged = false) {
  if (linkChanged) return 'with a new link';
  return plan.place_kind === 'online' ? 'online' : 'at a new place';
}

const AGE_TEXT = { under_2: 'under 2', '2_3': '2–3', '4_5': '4–5', '6_8': '6–8', '9_12': '9–12' };

function partyText(plan, request, first) {
  if (plan.kind === 'playdate') {
    const ages = (request.kids_age_bands || []).map((b) => AGE_TEXT[b]).filter(Boolean);
    const kids = request.kids_count || 1;
    return `${kids} ${kids === 1 ? 'kid' : 'kids'}${ages.length ? `, ${ages.join(', ')}` : ''}`;
  }
  const extra = (request.party_size || 1) - 1;
  return extra > 0 ? `${first} + ${extra}` : `just ${first}`;
}

// ── Quiet hours ──────────────────────────────────────────────

function minutesOfDay(hhmm) {
  const match = /^(\d{2}):(\d{2})/.exec(String(hhmm || ''));
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes < 24 * 60 ? minutes : null;
}

/**
 * The person's quiet hours, in their time zone (else the plan's): their own
 * quiet_hours_start_local / quiet_hours_end_local (the daily briefing's setting;
 * the same start and end means none), else 9 PM to 8 AM.
 * @returns {Promise<{ tz: string, start: number, end: number }>} minutes of the day
 */
async function quietHoursOf(userId, fallbackTz) {
  const quiet = { tz: fallbackTz || rules.DEFAULT_TIMEZONE, ...DEFAULT_QUIET };
  try {
    const { data } = await supabaseAdmin
      .from('UserNotificationPreferences')
      .select('daily_briefing_timezone, quiet_hours_start_local, quiet_hours_end_local')
      .eq('user_id', userId)
      .maybeSingle();
    const start = minutesOfDay(data?.quiet_hours_start_local);
    const end = minutesOfDay(data?.quiet_hours_end_local);
    if (start != null && end != null) Object.assign(quiet, { start, end });
    const tz = await resolveNotificationTimezone(userId, data);
    if (tz) {
      new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
      quiet.tz = tz;
    }
  } catch (_) {
    // An unknown zone or a failed read keeps the plan's zone.
  }
  return quiet;
}

/** Inside the quiet hours at this moment? A window past midnight wraps; start = end means none. */
function inQuietHours(quiet, now = new Date()) {
  if (quiet.start === quiet.end) return false;
  const { hour, minute } = rules.localParts(now, quiet.tz);
  const m = hour * 60 + minute;
  return quiet.start > quiet.end ? (m >= quiet.start || m < quiet.end) : (m >= quiet.start && m < quiet.end);
}

/** The first moment the quiet hours are over, as an instant (5-minute steps, at most a day). */
function nextQuietEnd(quiet, now = new Date()) {
  const step = 5 * 60 * 1000;
  let t = new Date(Math.ceil(now.getTime() / step) * step);
  for (let i = 0; i < 12 * 25; i += 1) {
    if (!inQuietHours(quiet, t)) return t;
    t = new Date(t.getTime() + step);
  }
  return new Date(now.getTime() + 11 * 60 * 60 * 1000);
}

/** Pushes for a plan the person is in may wake them within 2 hours of its start. */
function isNearPlan(plan, now = Date.now()) {
  const start = new Date(plan?.post?.event_date).getTime();
  const end = new Date(plan?.post?.event_end_date).getTime();
  if (!Number.isFinite(start)) return false;
  return (start - now <= NEAR_PLAN_MS && now <= (Number.isFinite(end) ? end : start));
}

// ── Sending ──────────────────────────────────────────────────

// Every way a notice says when (whenText's options), longest first.
const WHEN_FORMS = [{ long: true, at: true }, { at: true }, { long: true }, {}, { long: true, hideTime: true }, { hideTime: true }];

/**
 * A push held through quiet hours goes out with its row's words, written when the notice was made: "tomorrow 9:30 AM"
 * written at 10:30 PM is "today 9:30 AM" after midnight. The title and body as of `now`, with each when the row says
 * about `plan` read again; anything else stays as written.
 */
function heldPushText(row, plan, now = new Date()) {
  const startsAt = plan?.post?.event_date;
  const madeAt = new Date(row.created_at);
  let { title, body } = row;
  if (!startsAt || Number.isNaN(madeAt.getTime())) return { title, body };
  const tz = rules.timezoneForPlan(plan);
  const dayPart = rules.dayPart(startsAt, tz);
  for (const form of WHEN_FORMS) {
    const opts = form.hideTime ? { ...form, dayPart } : form;
    const before = whenText(startsAt, tz, { ...opts, now: madeAt });
    const after = whenText(startsAt, tz, { ...opts, now });
    if (!before || before === after) continue;
    for (const [from, to] of [[before, after], [capitalized(before), capitalized(after)]]) {
      title = String(title || '').split(from).join(to);
      if (body) body = body.split(from).join(to);
    }
  }
  return { title, body };
}

async function sendPush(row) {
  const enabled = await notificationService.isPushEnabled(row.user_id);
  if (!enabled) return false;
  await pushService.sendToUser(row.user_id, {
    title: row.title,
    body: row.body || '',
    data: { notificationId: row.id, type: row.type, link: row.link || null, ...(row.metadata || {}) },
  });
  return true;
}

async function updateMetadata(row, patch) {
  const metadata = { ...(row.metadata || {}), ...patch };
  const { error } = await supabaseAdmin.from('Notification').update({ metadata }).eq('id', row.id);
  if (error) logger.warn('plans.notify.metadata_update_failed', { id: row.id, error: error.message });
  row.metadata = metadata;
}

/**
 * Create one Plans notice and push it now, or hold the push.
 * @param {object} opts
 * @param {boolean} [opts.recipientIsIn] the person is in (or hosts) this plan: near its start, quiet hours don't hold the push
 * @param {Date|null} [opts.holdUntil] hold the push until then at least (bundles)
 * @param {string|null} [opts.idempotencyKey] a notice sent once: a second one with the key is not created (null)
 */
async function notify(opts) {
  // What a host hears about a business's plan goes to the business's team: the members who run its plans. The
  // business's own account has no phone, and nobody signs in as it.
  if (opts.plan?.business_user_id && String(opts.userId) === String(opts.plan.business_user_id)) {
    const staff = await require('./planBusiness').staffToNotify(opts.plan);
    const rows = [];
    for (const staffId of staff) {
      rows.push(await notifyOne({
        ...opts,
        userId: staffId,
        idempotencyKey: opts.idempotencyKey ? `${opts.idempotencyKey}:${staffId}` : null,
      }));
    }
    return rows.find(Boolean) || null;
  }
  return opts.userId ? notifyOne(opts) : emailGuest(opts);
}

// What someone who paid without an account is told: the changes to what they bought, never a question they can't answer.
const GUEST_EMAILS = new Set(['plan_accepted', 'plan_declined', 'plan_changed', 'plan_cancelled', 'plan_reminder', 'plan_refunded']);

/**
 * A notice to a guest with no account (planGuestSpots.js), by the email their receipt went to, with the link that saves
 * their spot to an account. Answers true when it was sent; never throws.
 */
async function emailGuest({ type, title, body, plan, metadata = {} }) {
  if (!GUEST_EMAILS.has(type) || !metadata.request_id) return null;
  try {
    const { data: row } = await supabaseAdmin.from('PlanRequest').select('*').eq('id', metadata.request_id).maybeSingle();
    if (!row?.guest_email || row.user_id) return null;
    const guestCheckout = require('../guestCheckout');
    const words = { plan_declined: `You were taken off ${plan.post.title}. Anything you paid is on its way back.`,
      plan_changed: `${String(body).replace(/ Still coming\?$/, '')} If you can't make it now, open your spot and leave: you get your money back.` }[type] || capitalized(body);
    const link = row.status === 'accepted' ? guestCheckout.saveLink({ kind: 'plan', row }) : null;
    const { escapeText } = guestCheckout;
    const sent = await require('../emailService').sendEmail({
      to: row.guest_email,
      subject: String(title).slice(0, 200),
      text: [plan.post.title, words, link ? `Open your spot: ${link}` : null].filter(Boolean).join('\n\n'),
      html: `<div style="max-width:480px;margin:32px auto;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#374151;font-size:15px;line-height:1.6;">
        <h1 style="font-size:19px;color:#111827;">${escapeText(title)}</h1><p style="font-weight:600;">${escapeText(plan.post.title)}</p><p>${escapeText(words)}</p>
        ${link ? `<p><a href="${escapeText(link)}" style="display:inline-block;background:#111827;color:#fff;padding:12px 24px;border-radius:10px;text-decoration:none;">Open your spot</a></p>` : ''}</div>`,
    });
    return sent?.success === false ? null : true;
  } catch (err) {
    logger.warn('plans.notify.guest_email_failed', { type, requestId: metadata.request_id, error: err.message });
    return null;
  }
}

async function notifyOne({ userId, type, title, body, link, plan, metadata = {}, recipientIsIn = false, holdUntil = null, idempotencyKey = null, orThrow = false }) {
  try {
    const category = CATEGORY_BY_TYPE[type] || null;
    const fullMetadata = {
      plan_id: plan.post_id,
      kind: plan.kind,
      recipient_user_id: userId,
      ...(category && !metadata.bundled ? { category } : {}),
      ...metadata,
    };
    const notice = {
      userId,
      type,
      title,
      // A body can start with a time or a band ("today 5:30 PM · …", "about 1 mi · …"): capitalize it as a sentence.
      body: capitalized(body),
      icon: ICON_BY_KIND[plan.kind] || '📅',
      link,
      metadata: fullMetadata,
    };
    const row = idempotencyKey
      ? await notificationService.createNotification({ ...notice, idempotencyKey, sendPush: false, ...(orThrow ? { orThrow } : {}) })
      : (await notificationService.createBulkNotifications([notice], { sendPush: false }))?.[0];
    if (!row) return null;

    const quiet = await quietHoursOf(userId, rules.timezoneForPlan(plan));
    const now = new Date();
    let deferUntil = holdUntil && holdUntil > now ? holdUntil : null;
    if (!(recipientIsIn && isNearPlan(plan, now.getTime()))) {
      const at = deferUntil || now;
      if (inQuietHours(quiet, at)) {
        let until = nextQuietEnd(quiet, at);
        // For someone in the plan, quiet hours end 2 hours before it starts.
        const nearStart = new Date(new Date(plan.post?.event_date).getTime() - NEAR_PLAN_MS);
        if (recipientIsIn && nearStart > at && nearStart < until) until = nearStart;
        deferUntil = until;
      }
    }
    if (deferUntil) {
      await updateMetadata(row, { push_deferred_until: deferUntil.toISOString() });
      return row;
    }
    await sendPush(row);
    return row;
  } catch (err) {
    logger.warn('plans.notify.failed', { type, userId, error: err.message });
    if (orThrow) throw err;
    return null;
  }
}

// ── The eight notices ────────────────────────────────────────

/**
 * Someone asked a plan the host approves. The first ask in 10 minutes pushes with Accept/Decline; later ones bundle.
 * `invitedEmail`: they opened the host's email invitation to that address from an account it isn't verified for.
 */
async function requestReceived(opts) {
  // A business's plan: each team member who runs its plans has their own notice and their own bundle.
  const hosts = opts.plan.business_user_id
    ? await require('./planBusiness').staffToNotify(opts.plan)
    : [opts.plan.host_user_id];
  let first = null;
  for (const hostId of hosts) first = (await requestReceivedBy(hostId, opts)) || first;
  return first;
}

async function requestReceivedBy(hostId, { plan, request, hostFirst, requesterFirst, invitedEmail = null }) {
  const tenMinutesAgo = new Date(Date.now() - BUNDLE_WINDOW_MS).toISOString();
  const { data: recent } = await supabaseAdmin
    .from('Notification')
    .select('id, created_at, metadata')
    .eq('user_id', hostId)
    .eq('type', 'plan_request')
    .gte('created_at', tenMinutesAgo)
    .contains('metadata', { plan_id: plan.post_id })
    .order('created_at', { ascending: true })
    .limit(20);
  const head = (recent || []).find((n) => !n.metadata?.bundled);
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  const parts = [
    when, partyText(plan, request, requesterFirst), bandText(request.distance_band),
    invitedEmail ? `Opened your invitation to ${invitedEmail}` : null,
  ].filter(Boolean);
  return notifyOne({
    userId: hostId,
    type: 'plan_request',
    title: `${requesterFirst} asked to join your ${noun(plan)}`,
    body: parts.join(' · '),
    link: `/plans/${plan.post_id}/requests`,
    plan,
    recipientIsIn: true,
    // requester_name (a first name, as in the title) lets a failed Accept/Decline button say whom it was for.
    metadata: head
      ? { request_id: request.id, requester_name: requesterFirst, bundled: true, bundle_head_id: head.id }
      : { request_id: request.id, requester_name: requesterFirst },
    holdUntil: head ? new Date(new Date(head.created_at).getTime() + BUNDLE_WINDOW_MS) : null,
  });
}

async function accepted({ plan, request, hostFirst, byRule, paidCents = null }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan), { long: true });
  const where = placePhrase(plan, hostFirst);
  // A paid spot (B2): "You're in: {title}. Paid $18.00."
  const body = paidCents
    ? `Paid $${(paidCents / 100).toFixed(2)}. ${capitalized(when)} ${where}.`
    : byRule
      ? `${capitalized(noun(plan))}, ${when} ${where}.`
      : `${hostFirst} said yes. ${capitalized(when)} ${where}.`;
  return notify({
    userId: request.user_id,
    type: 'plan_accepted',
    title: paidCents ? `You're in: ${plan.post.title}` : "You're in",
    body: body.replace(/\s+\./g, '.'),
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: { request_id: request.id },
  });
}

async function declined({ plan, request, hostFirst }) {
  return notify({
    userId: request.user_id,
    type: 'plan_declined',
    title: "This one didn't work out",
    body: `${hostFirst} couldn't fit you this time.`,
    link: `/plans/${plan.post_id}`,
    plan,
    metadata: { request_id: request.id },
  });
}

async function changed({ plan, request, hostFirst, timeMoved, placeChanged, linkChanged = false }) {
  // Board H11: "Now Sunday at 2:00 PM. Still coming?" (the apps preview the same words).
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan), { long: true, at: true });
  let title;
  let body;
  if (timeMoved && placeChanged) {
    title = `${hostFirst} changed the ${noun(plan)}`;
    body = `Now ${when}, ${newPlaceWords(plan, linkChanged)}. Still coming?`;
  } else if (timeMoved) {
    title = `${hostFirst} moved the ${noun(plan)}`;
    body = `Now ${when}. Still coming?`;
  } else if (linkChanged) {
    // Never the link itself: it is in the plan, for the people in.
    title = `${hostFirst} changed the link`;
    body = 'It has a new link now. Still coming?';
  } else {
    // The apps preview this push on H11 before saving; the new area's name isn't known until then.
    title = `${hostFirst} changed the place`;
    body = plan.place_kind === 'online' ? "It's online now. Still coming?" : "It's at a new place now. Still coming?";
  }
  return notify({
    userId: request.user_id,
    type: 'plan_changed',
    title,
    body,
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: { request_id: request.id },
  });
}

async function cancelled({ plan, request, hostFirst, note, wasIn }) {
  const hideTime = plan.kind === 'playdate' && !wasIn;
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan), {
    long: true, hideTime, dayPart: rules.dayPart(plan.post.event_date, rules.timezoneForPlan(plan)),
  });
  // Still picking its date (08-extras section 2): no date, "Sam cancelled {title}." in place of "{when} is off.".
  const picking = await require('./planDates').invitesWhilePicking(plan);
  return notify({
    userId: request.user_id,
    type: 'plan_cancelled',
    title: `${hostFirst} cancelled the ${noun(plan)}`,
    body: note ? `“${note}”` : picking ? `${hostFirst} cancelled ${plan.post.title}.` : `${capitalized(when)} is off.`,
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: wasIn,
    metadata: { request_id: request.id },
  });
}

/** A request still waiting when asking closed. */
async function expired({ plan, request, hostFirst }) {
  return notify({
    userId: request.user_id,
    type: 'plan_declined',
    title: "This one didn't work out",
    body: request.status === 'waitlisted'
      ? 'No spot opened this time. There are more plans nearby.'
      : `It started before ${hostFirst} could answer. There are more plans nearby.`,
    link: `/plans/${plan.post_id}`,
    plan,
    metadata: { request_id: request.id, expired: true },
  });
}

async function spotOpened({ plan, request, hostFirst, nowIn, price = null }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  return notify({
    userId: request.user_id,
    type: 'plan_spot_opened',
    title: 'A spot opened up',
    // A paid plan (B2): the spot is held 30 minutes for them to pay.
    body: price ? `${plan.post.title}, ${when}. It's yours for 30 minutes: join for ${price}.`
      : nowIn ? `You're in: ${plan.post.title}, ${when}.` : `${hostFirst} will let you know soon.`,
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: nowIn,
    // now_in: a held push of this is out of date once the request is no longer what it said (planJobs isStale).
    metadata: { request_id: request.id, now_in: Boolean(nowIn) },
  });
}

async function reminder({ plan, request, goingCount, band }) {
  const tz = rules.timezoneForPlan(plan);
  const startsAt = new Date(plan.post.event_date);
  // Two hours before: "Pickup game at 5:00". A plan starting before 10 AM is reminded at 7 PM the evening before
  // (planRules.reminderAt), where "at 7:00" would read as now: "Pickup game tomorrow at 7:00 AM".
  const sameDay = rules.localParts(startsAt, tz).date === rules.localParts(new Date(), tz).date;
  const when = sameDay
    ? `at ${timeText(startsAt, tz).replace(/\s?[AP]M$/, '')}`
    : whenText(plan.post.event_date, tz, { long: true, at: true });
  // No distance for an online plan (one moved online may still have a band from when it was in person).
  const parts = [band && plan.place_kind !== 'online' ? band.replace(/ away$/, '') : null, `${goingCount} going`].filter(Boolean);
  return notify({
    userId: request.user_id,
    type: 'plan_reminder',
    title: `${capitalized(noun(plan))} ${when}`,
    body: parts.join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    // An online plan's reminder carries no buttons: "On my way" is for a place to get to. A tap opens the plan,
    // where Join and "Can't make it" are.
    metadata: { request_id: request.id, ...(plan.place_kind === 'online' ? { category: null } : {}) },
  });
}

/** The morning of the plan. With people still waiting to hear back, it says how many and opens their requests. */
async function hostSummary({ plan, comingCount, spotsLeft, requestsCount }) {
  const time = timeText(new Date(plan.post.event_date), rules.timezoneForPlan(plan));
  const parts = [time, `${comingCount} coming`];
  if (spotsLeft > 0) parts.push(`${spotsLeft} ${spotsLeft === 1 ? 'spot' : 'spots'} left`);
  if (requestsCount > 0) parts.push(`${requestsCount} ${requestsCount === 1 ? 'request' : 'requests'} waiting`);
  return notify({
    userId: plan.host_user_id,
    type: 'plan_host_summary',
    title: `Your ${noun(plan)} is today`,
    body: parts.join(' · '),
    link: requestsCount > 0 ? `/plans/${plan.post_id}/requests` : `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: requestsCount > 0 ? { requests_waiting: requestsCount } : {},
  });
}

/**
 * The host's morning summary as a letter from Pantopus (Mail tab, SRV-9): while the mailbox is on it comes in the
 * 7 a.m. round of the plan's day (`roundAt`) in place of the push. Like the notice, it carries no address or venue.
 * Answers the letter, or null when the mailbox is off or it couldn't be written (the caller then pushes as before).
 */
async function hostSummaryLetter({ plan, comingCount, spotsLeft, requestsCount, roundAt }) {
  if (!isLaunchFeatureEnabled('mailbox')) return null;
  const time = timeText(new Date(plan.post.event_date), rules.timezoneForPlan(plan));
  const what = noun(plan);
  const counts = [`${comingCount} coming`];
  if (spotsLeft > 0) counts.push(`${spotsLeft} ${spotsLeft === 1 ? 'spot' : 'spots'} left`);
  if (requestsCount > 0) counts.push(`${requestsCount} ${requestsCount === 1 ? 'request' : 'requests'} waiting`);
  return pantopusLetters.sendSafe(`plan-day:${plan.post_id}`, {
    recipient_user_id: plan.host_user_id,
    subject: `Your ${what} is today`,
    content: [
      `Your ${what} is today at ${time}.`,
      '',
      `${capitalized(counts.join(', '))}.`,
      '',
      requestsCount > 0
        ? `Open it in Plans to answer the ${requestsCount === 1 ? 'request' : 'requests'} waiting.`
        : 'Open it in Plans to see who’s coming.',
      '',
      'Your Pantopus carrier',
    ].join('\n'),
    summary: `Your ${what} is today at ${time}: ${counts.join(', ')}.`,
    key_facts: [
      { label: 'When', value: `Today, ${time}` },
      { label: 'Coming', value: String(comingCount) },
      ...(spotsLeft > 0 ? [{ label: 'Spots left', value: String(spotsLeft) }] : []),
      ...(requestsCount > 0 ? [{ label: 'Requests waiting', value: String(requestsCount) }] : []),
    ],
    delivered_at: roundAt,
  });
}

// ── Host notices and asking again ────────────────────────────

// How a rule let someone in, as the host set it (who gets in), or the host's own invitation.
const RULE_TEXT = {
  verified: 'Verified address',
  hosted_before: "You've hosted them before",
  anyone_nearby: 'Anyone nearby can join',
  invite: 'You invited them',
};

const goingText = (plan, goingCount) => {
  const spotsLeft = Math.max(0, plan.spots - goingCount);
  return [`${goingCount} going`, spotsLeft > 0 ? `${spotsLeft} ${spotsLeft === 1 ? 'spot' : 'spots'} open` : null];
};

/** A guest who was in left, or answered "Still coming?" with Can't make it. To the host. */
async function guestLeft({ plan, request, guestName, goingCount }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  return notify({
    userId: plan.host_user_id,
    type: 'plan_guest_left',
    title: `${guestName} can't make it`,
    body: [`${capitalized(noun(plan))} ${when}`, ...goingText(plan, goingCount)].filter(Boolean).join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: { request_id: request.id },
  });
}

/** A rule let someone in without the host answering (or gave them a spot from the waitlist). To the host. */
async function guestAutoJoined({ plan, request, guestName, rule, goingCount, viaWaitlist = false }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  const how = viaWaitlist ? 'From the waitlist' : RULE_TEXT[rule] || null;
  return notify({
    userId: plan.host_user_id,
    type: 'plan_guest_auto_joined',
    title: `${guestName} ${guestName.includes(' + ') ? 'are' : 'is'} in your ${noun(plan)}`,
    body: [how, when, ...goingText(plan, goingCount)].filter(Boolean).join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: { request_id: request.id, ...(rule ? { rule } : {}) },
  });
}

// ── Invitations (planInvites.js) ─────────────────────────────

/** "Sam invited you to a watch party", "Sam invited you for coffee", "… to dinner", "… to an outing". */
function invitedTitle(plan, hostFirst) {
  const what = noun(plan);
  if (what === 'coffee') return `${hostFirst} invited you for coffee`;
  if (rules.NEW_KINDS.includes(plan.kind) && !plan.business_user_id) {
    if (plan.kind === 'food_drinks' && plan.details?.food_kind === 'drinks') return `${hostFirst} invited you for drinks`;
    if (what === 'dinner' || what === 'brunch') return `${hostFirst} invited you to ${what}`;
    if (/^[aeiou]/.test(what)) return `${hostFirst} invited you to an ${what}`;
  }
  return `${hostFirst} invited you to a ${what}`;
}

/**
 * The host invited someone on Pantopus: the push has I'm in / Can't make it (not for a playdate, which asks the
 * kids' ages first). Like every notice, the area only; a playdate's title stays in the app. While the host picks a
 * date (08-extras section 2) it names no date: "Sam invited you to a dinner. Tick the times that work for you.",
 * "{title} · Picking a date · {area}", and no buttons (the plan takes ticks, not an answer).
 */
async function invited({ plan, invite, userId, hostFirst, series = false, reminder = false }) {
  const tz = rules.timezoneForPlan(plan);
  const playdate = plan.kind === 'playdate';
  const planDates = require('./planDates');
  const picking = !series && (await planDates.invitesWhilePicking(plan));
  const when = picking ? planDates.PICKING_TEXT
    : whenText(plan.post.event_date, tz, { hideTime: playdate, dayPart: rules.dayPart(plan.post.event_date, tz) });
  // The next date of a repeating plan, to someone who came before: "Thursday's walk is posted".
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(new Date(plan.post.event_date));
  return notify({
    userId,
    type: 'plan_invite',
    title: series ? `${weekday}’s ${noun(plan)} is posted`
      : picking ? `${invitedTitle(plan, hostFirst)}. ${planDates.PICKING_ASK}` : invitedTitle(plan, hostFirst),
    body: [playdate ? null : plan.post.title, playdate ? capitalized(when) : when, placePhrase(plan, hostFirst)].filter(Boolean).join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    metadata: {
      invite_id: invite.id, host_name: hostFirst, ...(series ? { series: true } : {}), ...(reminder ? { reminder: true } : {}),
      ...(plan.kind === 'playdate' || picking ? { category: null } : {}),
    },
    // The host's "Remind" (H1) sends the same notice once more, once.
    idempotencyKey: reminder ? `plan_invite_reminder:${invite.id}` : `plan_invite:${invite.id}`,
  });
}

/**
 * To the host of a repeating plan: its last date is near ("keep it going?"), it has finished, or its next date
 * couldn't be posted (a limit, or the place no longer fits the rules), which stops it.
 */
async function seriesNotice({ plan, what, reason = null, lastOn = null }) {
  const what_ = noun(plan);
  const lastDay = lastOn
    ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${lastOn}T12:00:00Z`))
    : null;
  const words = {
    ending: { title: `Your repeating ${what_} ends soon`, body: `The last one is ${lastDay}. Open it to keep it going.` },
    ended: { title: `Your repeating ${what_} has finished`, body: 'That was the last one. Host it again any time.' },
    stopped: { title: `Your repeating ${what_} stopped`, body: `The next one couldn’t be posted. ${reason || ''}`.trim() },
  }[what];
  if (!words) return null;
  return notify({
    userId: plan.host_user_id,
    type: 'plan_series',
    title: words.title,
    body: `${plan.post.title} · ${words.body}`,
    link: `/plans/${plan.post_id}`,
    plan,
    metadata: { series_id: plan.series_id || plan.post_id, what },
    idempotencyKey: `plan_series:${what}:${plan.post_id}`,
  });
}

/** Someone the host invited can't make it. To the host. */
async function inviteDeclined({ plan, userId, guestName, goingCount }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  return notify({
    userId: plan.host_user_id,
    type: 'plan_invite_declined',
    title: `${guestName} can't make it`,
    body: [`${capitalized(noun(plan))} ${when}`, ...goingText(plan, goingCount)].filter(Boolean).join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: { invitee_user_id: String(userId) },
  });
}

// ── Guests without an account (planGuests.js, Plans for the holidays H1) ──

/** "2 adults, 1 kid" (with `and`: "2 adults and 1 kid"); "3 adults" with no kids; "1 adult". */
function peopleText(adults, kids, { and = false } = {}) {
  const a = Math.max(1, Number(adults) || 1);
  const k = Math.max(0, Number(kids) || 0);
  const parts = [`${a} ${a === 1 ? 'adult' : 'adults'}`];
  if (k > 0) parts.push(`${k} ${k === 1 ? 'kid' : 'kids'}`);
  return parts.join(and ? ' and ' : ', ');
}

/**
 * A guest without an account said they're in (or the host let them in from the open link's wait). To the host:
 * "Dana Lee is in: 2 adults, 1 kid." The first in an hour pushes at once; later ones in that hour wait for the
 * hour to close and go as one push (jobs/planJobs.js). Opens the plan's "Who's coming" (metadata.opens).
 */
async function guestAnswered({ plan, invite }) {
  const hostId = plan.host_user_id;
  const hourAgo = new Date(Date.now() - GUEST_BUNDLE_WINDOW_MS).toISOString();
  const { data: recent } = await supabaseAdmin
    .from('Notification')
    .select('id, created_at, metadata')
    .eq('user_id', hostId)
    .eq('type', 'plan_guest_answered')
    .gte('created_at', hourAgo)
    .contains('metadata', { plan_id: plan.post_id })
    .order('created_at', { ascending: true })
    .limit(20);
  const head = (recent || []).find((n) => !n.metadata?.bundled);
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  return notify({
    userId: hostId,
    type: 'plan_guest_answered',
    title: `${invite.guest_name} is in: ${peopleText(invite.guest_adults, invite.guest_kids)}.`,
    body: [plan.post.title, when].filter(Boolean).join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: {
      invite_id: invite.id, guest_name: invite.guest_name, opens: 'whos_coming',
      ...(head ? { bundled: true, bundle_head_id: head.id } : {}),
    },
    holdUntil: head ? new Date(new Date(head.created_at).getTime() + GUEST_BUNDLE_WINDOW_MS) : null,
  });
}

/**
 * Someone answered "I'm in" from the open link and waits for the host's yes. To the host, with Let in and Not this
 * time (category PLAN_GUEST_OK, which act on invite_id without opening the app): "Dana Lee wants to come. Let them in?"
 */
async function guestWaiting({ plan, invite }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  return notify({
    userId: plan.host_user_id,
    type: 'plan_guest_waiting',
    title: `${invite.guest_name} wants to come. Let them in?`,
    body: [peopleText(invite.guest_adults, invite.guest_kids), plan.post.title, when].filter(Boolean).join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: { invite_id: invite.id, guest_name: invite.guest_name, opens: 'whos_coming' },
    idempotencyKey: `plan_guest_waiting:${invite.id}:${new Date(invite.answered_at || Date.now()).toISOString()}`,
  });
}

/**
 * The host moved the plan to their home and guests from the open link now wait for their yes (contract 6.8). Once a
 * move, to the host, opening Who's coming, with no buttons (each guest has Let in and Not this time there):
 * "You moved Friendsgiving to your home. 3 guests from your link are waiting for your yes."
 */
async function guestsWaitAfterMove({ plan, count }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  const title = plan.post.title;
  return notify({
    userId: plan.host_user_id,
    type: 'plan_moved_home',
    title: count === 1
      ? `You moved ${title} to your home. 1 guest from your link is waiting for your yes.`
      : `You moved ${title} to your home. ${count} guests from your link are waiting for your yes.`,
    body: [title, when].filter(Boolean).join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: { opens: 'whos_coming', count },
    idempotencyKey: `plan_moved_home:${plan.post_id}:${new Date(plan.updated_at || Date.now()).toISOString()}`,
  });
}

/**
 * To a person with an account from the open link whom the move to a home made wait (contract 6.9 item 7): "Maya moved
 * Friendsgiving to a home. Maya lets each guest in, and you'll hear when Maya says yes." Opens the plan, in its
 * waiting state. Once a move. Their yes comes as the ordinary "You're in" (accepted).
 */
async function waitAfterMove({ plan, request, hostFirst }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan));
  const title = plan.post.title;
  return notify({
    userId: request.user_id,
    type: 'plan_moved_home_wait',
    title: `${hostFirst} moved ${title} to a home. ${hostFirst} lets each guest in, and you'll hear when ${hostFirst} says yes.`,
    body: [title, when].filter(Boolean).join(' · '),
    link: `/plans/${plan.post_id}`,
    plan,
    metadata: { request_id: request.id, opens: 'plan' },
    idempotencyKey: `plan_moved_home_wait:${request.id}:${new Date(plan.updated_at || Date.now()).toISOString()}`,
  });
}

/**
 * "Still coming?" again, for a guest who hasn't answered: once per change (the change's
 * reconfirm_requested_at is in the key), with the same buttons as the first ask.
 */
async function stillComingReminder({ plan, request, hostFirst }) {
  const when = whenText(plan.post.event_date, rules.timezoneForPlan(plan), { long: true, at: true });
  // For an online plan, "a new place" is a new link (or the move online): said without the link.
  const online = plan.place_kind === 'online';
  let what = `Now ${when}.`;
  if (request.reconfirm_reason === 'place') what = online ? 'It has a new link now.' : "It's at a new place now.";
  else if (request.reconfirm_reason === 'both') what = `Now ${when}, ${online ? 'with a new link' : 'at a new place'}.`;
  return notify({
    userId: request.user_id,
    type: 'plan_still_coming_reminder',
    title: `Still coming to ${hostFirst}'s ${noun(plan)}?`,
    body: `${what} Let ${hostFirst} know.`,
    link: `/plans/${plan.post_id}`,
    plan,
    recipientIsIn: true,
    metadata: { request_id: request.id, asked_at: new Date(request.reconfirm_requested_at).toISOString() },
    idempotencyKey: `plan_still_coming_reminder:${request.id}:${new Date(request.reconfirm_requested_at).toISOString()}`,
  });
}

module.exports = {
  seriesNotice,
  hostSummaryLetter,
  CATEGORY_BY_TYPE,
  ICON_BY_KIND,
  BUNDLE_WINDOW_MS,
  noun,
  whenText,
  timeText,
  heldPushText,
  bandText,
  areaPhrase,
  placePhrase,
  newPlaceWords,
  inQuietHours,
  nextQuietEnd,
  isNearPlan,
  quietHoursOf,
  sendPush,
  updateMetadata,
  notify,
  requestReceived,
  accepted,
  declined,
  expired,
  changed,
  cancelled,
  spotOpened,
  reminder,
  hostSummary,
  guestLeft,
  guestAutoJoined,
  stillComingReminder,
  invited,
  inviteDeclined,
  peopleText,
  guestAnswered,
  guestWaiting,
  guestsWaitAfterMove,
  waitAfterMove,
  GUEST_BUNDLE_WINDOW_MS,
};
