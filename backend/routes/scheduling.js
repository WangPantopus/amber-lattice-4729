// ============================================================
// Calendarly — host-authed scheduling APIs.
// Mounted at BOTH /api/scheduling (personal/business via owner_type) and
// /api/homes/:id/scheduling (home via :id; router uses mergeParams). Availability schedules are
// always personal (req.user) — the source of truth that home/business compose.
// ============================================================

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const express = require('express');
const Joi = require('joi');

// Prices are in US dollars only: wallets, payouts and refunds are all in dollars, and nothing converts a currency.
// (The validation middleware words the refusal: "Currency is not a valid option. Please choose from: USD.")
const usdOnly = Joi.string().uppercase().valid('USD');

const router = express.Router({ mergeParams: true });
const supabaseAdmin = require('../config/supabaseAdmin');
const homeRecordService = require('../services/homeRecordService');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const { asyncHandler } = require('../errorHandler');
const logger = require('../utils/logger');
const { IANAZone } = require('luxon');
const availabilityService = require('../services/scheduling/availabilityService');
const { customerAddress, describeBookings, forTeam, serviceNameOf } = require('../services/scheduling/bookingPlace');
const { moneyFor, moneyShown, waitingToBePaid, cancelText, canCollect, payLinkFor, collectBalance, standingBill, priceOf, cancelOutcome } = require('../services/scheduling/bookingMoney');
const { isVisitType } = require('../services/scheduling/quoteVisits');
const bookingService = require('../services/scheduling/bookingService');
const { resolveNotificationTimezone } = require('../services/context/locationResolver');
const { validTimezone } = require('../utils/timezone');
const { homeTimezone } = require('../services/supportTrainZone');
const { householdHomeIdsOrThrow, onlyHousehold } = require('../utils/homeMailAccess');
const { isBookedOnline } = require('../services/scheduling/serviceBooking');
const { waitlistNotice, sendNote, claimNote, noteSent, letNoteGo } = require('../services/scheduling/bookingNotifyService');
const bookingMetrics = require('../services/scheduling/bookingMetricsService');
const myBookings = require('../services/scheduling/myBookings');
const schedulingNotifyPrefs = require('../services/scheduling/schedulingNotifyPrefs');
const packages = require('../services/scheduling/packageService');
const businessResources = require('../services/scheduling/businessResources');
const walkInLine = require('../services/scheduling/walkInLine');
const invoicePayments = require('../services/businessMoney/invoicePayments');
const { NOT_AN_UNPAID_COUNTER_ROW } = require('../services/businessMoney/invoices');
const { readAllRows, readByIds } = require('../services/businessMoney/shared');
const { getActiveMembership, getRoleRank } = require('../utils/businessPermissions');
const notificationService = require('../services/notificationService');
const emailService = require('../services/emailService');
const { isBlocked } = require('../services/blockService');
const { loadChatPeople } = require('../services/chatPeople');
const { isUnpublishedBusiness } = require('../utils/visibilityPolicy');
const { customerZone, resolveOwner, assertCanManageOwner, canManageOwner, ownerColumns, normalizeEmail, generateToken, hashEmail, requireSchedulingOn, schedulingOn, waitlistLengths } = require('../services/scheduling/schedulingShared');
const { chosenHost, hostChoices } = require('../services/scheduling/hostChoice');
const { findPage, ensurePage, uniqueViolation, publicEventType } = require('../services/scheduling/bookingPages');
const { bookingNudgeLimiter } = require('../middleware/rateLimiter');
const { samePress, sameMoment, forgetPresses } = require('../middleware/samePress');
const { ilikeContains } = require('../utils/escapeIlike');
const guestCheckout = require('../services/guestCheckout');

// Buying a business's package can be done without an account (services/guestCheckout.js); everything else here is signed in.
const GUEST_PATHS = /^\/packages\/(?:[^/]+\/buy|credits\/[^/]+\/confirm)\/?$/;
router.use((req, res, next) => (req.method === 'POST' && GUEST_PATHS.test(req.path) ? guestCheckout.payerOrGuest : verifyToken)(req, res, next));

// ---------- owner context middleware ----------
function withOwner(level) {
  return asyncHandler(async (req, _res, next) => {
    const { ownerType, ownerId } = resolveOwner(req);
    await assertCanManageOwner(ownerType, ownerId, req.user.id, level);
    req.scheduling = { ownerType, ownerId, oc: ownerColumns(ownerType, ownerId) };
    next();
  });
}

// ---------- helpers ----------
/** The zone of the home a person lives in (their default one first), or null. Not one they are only a guest of or manage. */
async function ownHomeZone(userId) {
  const [homes, prefs] = await Promise.all([householdHomeIdsOrThrow(userId), // residents only: no guest, no manager
    supabaseAdmin.from('UserNotificationPreferences').select('default_home_id').eq('user_id', userId).maybeSingle()]);
  const chosen = homes.find((id) => String(id) === String(prefs.data?.default_home_id)) || homes[0];
  return chosen ? homeTimezone(chosen) : null;
}

/**
 * The time zone a person's first schedule and booking page start in: their home's, else where the server knows they are,
 * else their device's (`?tz=`). Eastern only when none is known.
 */
async function startingZone(req) {
  const read = async (what, zone) => {
    try { return await zone; } catch (err) { logger.warn('scheduling: zone not read', { what, userId: req.user.id, error: err.message }); return null; }
  };
  const home = await read('home', ownHomeZone(req.user.id));
  if (home) return home;
  const known = await read('place', resolveNotificationTimezone(req.user.id));
  return (known && known !== 'UTC' ? known : null) || validTimezone(req.query.tz) || 'America/New_York';
}

/** The owner's booking page, made on first use; a person's starts in their own time zone. */
const ownPage = (req) => ensurePage(req.scheduling, req.user.id, { zone: req.scheduling.ownerType === 'user' ? () => startingZone(req) : null });

async function ensureDefaultSchedule(req) {
  const userId = req.user.id;
  const { data: existing, error: unread } = await supabaseAdmin
    .from('AvailabilitySchedule')
    .select('id, timezone, starter, created_at, updated_at, rules:AvailabilityRule(weekday, start_time, end_time, created_at), overrides:AvailabilityOverride(date)')
    .eq('user_id', userId)
    .eq('is_default', true)
    .maybeSingle();
  if (unread) throw unread;
  if (existing) {
    // Until December 2026 everybody's started Eastern: nine to five there is six in the morning on the Pacific coast.
    // One its person never saved moves to the zone of their own home, and only that: where they are looking or traveling
    // says nothing about hours that may already be booked. `updated_at` stays, so it still counts as never set, and
    // `zone_moved` tells them (GET /availability). Bookings already made are moments in time and don't move.
    if (existing.timezone === 'America/New_York' && availabilityService.isUntouchedSchedule(existing)) {
      const zone = await ownHomeZone(userId).catch(() => null);
      if (zone && zone !== existing.timezone) {
        const { data: moved } = await supabaseAdmin.from('AvailabilitySchedule').update({ timezone: zone, zone_moved: true })
          .eq('id', existing.id).eq('timezone', 'America/New_York').eq('starter', true).select('id');
        if (moved?.length) {
          await supabaseAdmin.from('BookingPage').update({ timezone: zone }).eq('owner_type', 'user').eq('owner_id', userId).eq('timezone', 'America/New_York');
        }
      }
    }
    return existing.id;
  }
  const { data: sched, error } = await supabaseAdmin
    .from('AvailabilitySchedule')
    .insert({ user_id: userId, name: 'Working hours', timezone: await startingZone(req), is_default: true, starter: true })
    .select('id')
    .single();
  // Two first visits at the same moment: the other one made it.
  if (error?.code === '23505') return otherVisitsSchedule(userId, error);
  if (error) throw error;
  const { error: noHours } = await supabaseAdmin
    .from('AvailabilityRule')
    .insert([1, 2, 3, 4, 5].map((wd) => ({ schedule_id: sched.id, weekday: wd, start_time: '09:00:00', end_time: '17:00:00' })));
  if (noHours) {
    await takeBackSchedule(sched.id);
    throw noHours;
  }
  return sched.id;
}

/** One just made whose hours couldn't be saved: left behind, it would be an empty week for good. Gone, the next visit starts anew. */
async function takeBackSchedule(id) {
  const { data: rules, error } = await supabaseAdmin.from('AvailabilityRule').select('id').eq('schedule_id', id).limit(1);
  if (!error && rules.length) return;
  // Not one its person has saved something in since (`chosen`).
  const { error: kept } = error ? { error } : await supabaseAdmin.from('AvailabilitySchedule').delete().eq('id', id).eq('starter', true);
  if (kept) logger.error('A schedule without hours could not be taken back', { scheduleId: id, error: kept.message });
}

/** The schedule another visit just made, once its hours are in (they are saved right after it), so nobody reads it empty. */
async function otherVisitsSchedule(userId, refused) {
  for (let look = 1; ; look += 1) {
    const { data, error } = await supabaseAdmin.from('AvailabilitySchedule').select('id, rules:AvailabilityRule(id)')
      .eq('user_id', userId).eq('is_default', true).maybeSingle();
    if (error) throw error;
    if (!data) throw refused;
    if (data.rules.length || look === 10) return data.id;
    await new Promise((done) => { setTimeout(done, 50); });
  }
}

// ============================================================
// BOOKING PAGE
// ============================================================

router.get('/booking-page', withOwner('view'), asyncHandler(async (req, res) => {
  const page = await ownPage(req);
  res.json({ page });
}));

const pageUpdateSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  title: Joi.string().allow('', null).max(200),
  tagline: Joi.string().allow('', null).max(300),
  avatar_url: Joi.string().allow('', null).max(1000),
  intro: Joi.string().allow('', null).max(2000),
  confirmation_message: Joi.string().allow('', null).max(2000),
  timezone: Joi.string().max(64),
  is_live: Joi.boolean(),
  is_paused: Joi.boolean(),
  reminder_minutes: Joi.array().items(Joi.number().integer().min(0).max(43200)).max(5),
  // Structured policies (preset + windows, saved by the mobile custom-policy editors) or a
  // plain text blurb. Column is jsonb since migration 166; plain strings are stored as JSON
  // strings, so both shapes round-trip unchanged.
  cancellation_policy: Joi.alternatives().try(
    Joi.string().allow('', null).max(1000),
    Joi.object().unknown(true)
  ),
  visibility: Joi.string().valid('listed', 'unlisted'),
  branding: Joi.object().unknown(true),
});

router.put('/booking-page', requireSchedulingOn, withOwner('edit'), validate(pageUpdateSchema), asyncHandler(async (req, res) => {
  const page = await ownPage(req);
  const patch = { ...req.body, updated_at: new Date().toISOString() };
  delete patch.owner_type;
  delete patch.owner_id;
  const { data, error } = await supabaseAdmin.from('BookingPage').update(patch).eq('id', page.id).select('*').single();
  if (error) throw error;
  res.json({ page: data });
}));

const slugSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  slug: Joi.string().trim().lowercase().pattern(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/).required(),
});

router.put('/booking-page/slug', requireSchedulingOn, withOwner('edit'), validate(slugSchema), asyncHandler(async (req, res) => {
  const page = await ownPage(req);
  const { data, error } = await supabaseAdmin
    .from('BookingPage')
    .update({ slug: req.body.slug, updated_at: new Date().toISOString() })
    .eq('id', page.id)
    .select('*')
    .single();
  if (uniqueViolation(error)) return res.status(409).json({ error: 'SLUG_TAKEN', message: 'That link is already taken.' });
  if (error) throw error;
  res.json({ page: data });
}));

// Inline slug availability check (first-run wizard) — no side effects.
router.get('/booking-page/check-slug', withOwner('view'), asyncHandler(async (req, res) => {
  const slug = String(req.query.slug || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) {
    return res.status(400).json({ available: false, error: 'INVALID_SLUG', message: 'Use 3–50 letters, numbers, or hyphens.' });
  }
  const { ownerType, ownerId } = req.scheduling;
  const [{ data: existing }, { data: ownPages }] = await Promise.all([
    supabaseAdmin.from('BookingPage').select('id').ilike('slug', slug).maybeSingle(),
    // Same duplicate-tolerance as findPage: oldest row wins, and limit(1) keeps a stray
    // duplicate from erroring the whole check.
    supabaseAdmin.from('BookingPage').select('id').eq('owner_type', ownerType).eq('owner_id', ownerId)
      .order('created_at', { ascending: true }).limit(1),
  ]);
  const ownPage = (ownPages || [])[0] || null;
  // `!!` matters: with no own page this expression is `null`, and `res.json({available:null})`
  // reads as falsy on some clients and as "missing key" on others — the mobile apps then
  // showed "taken" for every slug a NEW user checked.
  const available = !existing || !!(ownPage && existing.id === ownPage.id);
  const suggestions = available ? [] : [`${slug}-1`, `${slug}-2`, `${slug}${Math.floor(Math.random() * 90 + 10)}`];
  res.json({ available, suggestions });
}));

// Danger zone — regenerate the public slug (invalidates the old link).
router.post('/booking-page/reset-slug', requireSchedulingOn, withOwner('edit'), asyncHandler(async (req, res) => {
  const page = await ownPage(req);
  let newSlug;
  let updated;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    newSlug = `${req.scheduling.ownerType}-${Math.random().toString(36).slice(2, 10)}`;
    const { data, error } = await supabaseAdmin
      .from('BookingPage')
      .update({ slug: newSlug, updated_at: new Date().toISOString() })
      .eq('id', page.id)
      .select('*')
      .single();
    if (!error) { updated = data; break; }
    if (!uniqueViolation(error)) throw error;
  }
  if (!updated) return res.status(500).json({ error: 'RESET_FAILED', message: 'Could not generate a new link.' });
  res.json({ page: updated });
}));

// Disable scheduling — take the public page offline (reversible via PUT is_live=true).
router.post('/booking-page/disable', withOwner('edit'), asyncHandler(async (req, res) => {
  const page = await ownPage(req);
  const { data, error } = await supabaseAdmin
    .from('BookingPage')
    .update({ is_live: false, updated_at: new Date().toISOString() })
    .eq('id', page.id)
    .select('*')
    .single();
  if (error) throw error;
  res.json({ page: data });
}));

// ============================================================
// EVENT TYPES
// ============================================================

router.get('/event-types', withOwner('view'), asyncHandler(async (req, res) => {
  const { ownerType, ownerId } = req.scheduling;
  const { data, error } = await supabaseAdmin
    .from('EventType')
    .select('*')
    .eq('owner_type', ownerType)
    .eq('owner_id', ownerId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  // Not the business's own kind for a quote's visits: nobody books or edits it.
  const eventTypes = (data || []).filter((et) => ownerType !== 'business' || !isVisitType(et));
  // Hosts pill on list rows ("N hosts", design event-types-frames.jsx EventRow):
  // one aggregate fetch across the whole page so clients never need an N+1.
  if (eventTypes.length) {
    const { data: assigneeRows, error: assigneeError } = await supabaseAdmin
      .from('EventTypeAssignee')
      .select('event_type_id')
      .in('event_type_id', eventTypes.map((et) => et.id))
      .eq('is_active', true);
    if (assigneeError) throw assigneeError;
    const counts = {};
    for (const row of assigneeRows || []) {
      counts[row.event_type_id] = (counts[row.event_type_id] || 0) + 1;
    }
    for (const et of eventTypes) et.assignee_count = counts[et.id] || 0;
  }
  res.json({ eventTypes });
}));

const eventTypeSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  name: Joi.string().trim().min(1).max(200).required(),
  slug: Joi.string().trim().lowercase().pattern(/^[a-z0-9][a-z0-9-]{0,60}$/).required(),
  description: Joi.string().allow('', null).max(2000),
  color: Joi.string().allow('', null).max(20),
  durations: Joi.array().items(Joi.number().integer().min(5).max(1440)).min(1).default([30]),
  default_duration: Joi.number().integer().min(5).max(1440).default(30),
  location_mode: Joi.string().valid('video', 'phone', 'in_person', 'custom', 'ask').default('video'),
  location_detail: Joi.string().allow('', null).max(500),
  assignment_mode: Joi.string().valid('one_on_one', 'collective', 'round_robin', 'group').default('one_on_one'),
  requires_approval: Joi.boolean().default(false),
  visibility: Joi.string().valid('public', 'secret').default('public'),
  buffer_before_min: Joi.number().integer().min(0).max(720).default(0),
  buffer_after_min: Joi.number().integer().min(0).max(720).default(0),
  min_notice_min: Joi.number().integer().min(0).max(525600).default(0),
  max_horizon_days: Joi.number().integer().min(1).max(730).default(60),
  slot_interval_min: Joi.number().integer().min(5).max(240).default(15),
  daily_cap: Joi.number().integer().min(0).allow(null),
  per_booker_cap: Joi.number().integer().min(0).allow(null),
  seat_cap: Joi.number().integer().min(1).max(1000).default(1),
  price_cents: Joi.number().integer().min(0).default(0),
  currency: usdOnly.default('USD'),
  deposit_cents: Joi.number().integer().min(0).default(0),
  deposit_refundable: Joi.boolean().default(true),
  cancellation_window_min: Joi.number().integer().min(0).default(0),
  reschedule_cutoff_min: Joi.number().integer().min(0).default(0),
  no_show_fee_cents: Joi.number().integer().min(0).default(0),
  refund_policy: Joi.string().valid('full', 'partial', 'none', 'deposit_only').default('full'),
  allow_invitee_cancel: Joi.boolean().default(true),
  allow_invitee_reschedule: Joi.boolean().default(true),
  schedule_id: Joi.string().uuid().allow(null),
  // A business's: where its open times come from (no default here: the database's, hybrid).
  availability_source: Joi.string().valid('hybrid', 'business_hours', 'staff_schedules'),
  is_active: Joi.boolean().default(true),
  sort_order: Joi.number().integer().default(0),
});

router.post('/event-types', withOwner('catalog'), validate(eventTypeSchema), asyncHandler(async (req, res) => {
  const { ownerType, oc } = req.scheduling;
  const page = await ownPage(req);
  const body = { ...req.body };
  delete body.owner_type;
  delete body.owner_id;

  // Ensure default_duration is one of durations.
  if (!body.durations.includes(body.default_duration)) body.durations.unshift(body.default_duration);

  // Personal event types attach to the owner's default schedule unless one is provided.
  if (ownerType === 'user' && !body.schedule_id) {
    body.schedule_id = await ensureDefaultSchedule(req);
  }

  const { data, error } = await supabaseAdmin
    .from('EventType')
    .insert({ ...oc, page_id: page.id, ...body })
    .select('*')
    .single();
  if (uniqueViolation(error)) return res.status(409).json({ error: 'SLUG_TAKEN', message: 'An event type with that link already exists.' });
  if (error) throw error;
  res.status(201).json({ eventType: data });
}));

const readEventType = id => supabaseAdmin.from('EventType').select('*').eq('id', id).maybeSingle();

// One access check per request: a route that changes the event type asks for that level here.
async function loadOwnedEventType(req, level = 'view') {
  const { data, error } = await readEventType(req.params.id);
  if (error) throw Object.assign(new Error('We could not check this service. Try again.'), { statusCode: 503 });
  if (!data) {
    const err = new Error('Event type not found.');
    err.statusCode = 404;
    throw err;
  }
  await assertCanManageOwner(data.owner_type, data.owner_id, req.user.id, level);
  return data;
}

// NB: these :id routes live under a distinct prefix to avoid clashing with /homes/:id mounts —
// they are matched relative to this router's mount point.
router.get('/event-types/:id', asyncHandler(async (req, res) => {
  const et = await loadOwnedEventType(req);
  const [{ data: assignees }, { data: questions }] = await Promise.all([
    supabaseAdmin.from('EventTypeAssignee').select('*').eq('event_type_id', et.id),
    supabaseAdmin.from('EventTypeQuestion').select('*').eq('event_type_id', et.id).order('sort_order'),
  ]);
  // What a business's service needs of its rooms and equipment (businessResources.js); left out when it can't be read.
  const needs = et.owner_type === 'business' && schedulingOn() && !isVisitType(et)
    ? await businessResources.readNeeds(et.owner_id, { eventTypeId: et.id, place: et.location_id })
      .catch((err) => { logger.warn('scheduling: what a service needs unread', { eventTypeId: et.id, error: err.message }); return null; })
    : null;
  res.json({ eventType: et, assignees: assignees || [], questions: questions || [], ...(needs ? { needs } : {}) });
}));

// Partial-update schema: every field optional, NO defaults (so omitted fields are left untouched).
const eventTypePatchSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  name: Joi.string().trim().min(1).max(200),
  slug: Joi.string().trim().lowercase().pattern(/^[a-z0-9][a-z0-9-]{0,60}$/),
  description: Joi.string().allow('', null).max(2000),
  color: Joi.string().allow('', null).max(20),
  durations: Joi.array().items(Joi.number().integer().min(5).max(1440)).min(1),
  default_duration: Joi.number().integer().min(5).max(1440),
  location_mode: Joi.string().valid('video', 'phone', 'in_person', 'custom', 'ask'),
  location_detail: Joi.string().allow('', null).max(500),
  assignment_mode: Joi.string().valid('one_on_one', 'collective', 'round_robin', 'group'),
  requires_approval: Joi.boolean(),
  visibility: Joi.string().valid('public', 'secret'),
  buffer_before_min: Joi.number().integer().min(0).max(720),
  buffer_after_min: Joi.number().integer().min(0).max(720),
  min_notice_min: Joi.number().integer().min(0).max(525600),
  max_horizon_days: Joi.number().integer().min(1).max(730),
  slot_interval_min: Joi.number().integer().min(5).max(240),
  daily_cap: Joi.number().integer().min(0).allow(null),
  per_booker_cap: Joi.number().integer().min(0).allow(null),
  seat_cap: Joi.number().integer().min(1).max(1000),
  price_cents: Joi.number().integer().min(0),
  currency: usdOnly,
  deposit_cents: Joi.number().integer().min(0),
  deposit_refundable: Joi.boolean(),
  cancellation_window_min: Joi.number().integer().min(0),
  reschedule_cutoff_min: Joi.number().integer().min(0),
  no_show_fee_cents: Joi.number().integer().min(0),
  refund_policy: Joi.string().valid('full', 'partial', 'none', 'deposit_only'),
  allow_invitee_cancel: Joi.boolean(),
  allow_invitee_reschedule: Joi.boolean(),
  schedule_id: Joi.string().uuid().allow(null),
  availability_source: Joi.string().valid('hybrid', 'business_hours', 'staff_schedules'),
  is_active: Joi.boolean(),
  sort_order: Joi.number().integer(),
}).min(1);

router.put('/event-types/:id', validate(eventTypePatchSchema), asyncHandler(async (req, res) => {
  const et = await loadOwnedEventType(req, 'catalog');
  const body = { ...req.body };
  delete body.owner_type;
  delete body.owner_id;
  // The visit an accepted quote books (quoteVisits.js) has its own kind, which nobody books or lists: it stays as made.
  if (et.owner_type === 'business' && isVisitType(et)) return res.status(409).json({ error: 'NOT_EDITABLE', message: "This one can't be changed." });
  // What books a service takes its name, words and price from the service, edited in the catalog, and its deposit from
  // the service's own booking sheet, which checks it against the price (serviceBooking.js).
  if (et.catalog_item_id) for (const field of ['name', 'description', 'price_cents', 'currency', 'deposit_cents']) delete body[field];
  // A service that isn't published, or is no longer a kind that is booked, isn't booked: what books it was closed with
  // it, and opens again from the service.
  if (et.catalog_item_id && body.is_active === true && !et.is_active) {
    const { data: item, error: itemError } = await supabaseAdmin.from('BusinessCatalogItem').select('status, kind').eq('id', et.catalog_item_id).maybeSingle();
    if (itemError) throw itemError;
    if (!isBookedOnline(item)) {
      return res.status(409).json({ error: 'SERVICE_NOT_ACTIVE', message: item && item.status === 'active' ? 'Only a service, class or rental can be booked online.' : 'Publish this service first.' });
    }
  }
  if (body.durations && body.default_duration && !body.durations.includes(body.default_duration)) {
    body.durations.unshift(body.default_duration);
  }
  const { data, error } = await supabaseAdmin
    .from('EventType')
    .update({ ...body, updated_at: new Date().toISOString() })
    .eq('id', et.id)
    .select('*')
    .single();
  if (uniqueViolation(error)) return res.status(409).json({ error: 'SLUG_TAKEN' });
  if (error) throw error;
  res.json({ eventType: data });
}));

router.delete('/event-types/:id', asyncHandler(async (req, res) => {
  const et = await loadOwnedEventType(req, 'catalog');
  // Refuse to hard-delete if ANY booking references this event type: Booking_event_type_id_fkey
  // is ON DELETE CASCADE, so deleting would silently destroy past/paid booking history. Deactivate
  // (is_active=false) instead to retire it while preserving the record.
  const { count } = await supabaseAdmin
    .from('Booking')
    .select('id', { count: 'exact', head: true })
    .eq('event_type_id', et.id);
  if ((count || 0) > 0) {
    return res.status(409).json({ error: 'HAS_BOOKINGS', message: 'This event type has booking history. Deactivate it instead of deleting.' });
  }
  await supabaseAdmin.from('EventType').delete().eq('id', et.id);
  res.json({ ok: true });
}));

const assigneesSchema = Joi.object({
  assignees: Joi.array()
    .items(Joi.object({
      subject_id: Joi.string().uuid().required(),
      subject_type: Joi.string().valid('user', 'business_team').default('user'),
      weight: Joi.number().integer().min(0).default(1),
      priority: Joi.number().integer().default(0),
      is_active: Joi.boolean().default(true),
    }))
    .required(),
});

// Returns the subset of subjectIds that are NOT legitimate assignees for this owner.
// (Prevents pulling a non-member's personal availability into an owner's slots — identity firewall —
// and round-robin assigning bookings to people outside the home/team.)
async function invalidAssignees(et, subjectIds) {
  const ids = [...new Set(subjectIds)];
  if (!ids.length) return [];
  if (et.owner_type === 'user') {
    return ids.filter((id) => id !== et.owner_id); // personal event types: only the owner
  }
  if (et.owner_type === 'home') {
    const { data } = await onlyHousehold(supabaseAdmin.from('HomeOccupancy').select('user_id').eq('home_id', et.owner_id)).in('user_id', ids);
    const ok = new Set((data || []).map((r) => r.user_id));
    return ids.filter((id) => !ok.has(id));
  }
  if (et.owner_type === 'business') {
    const { data } = await supabaseAdmin.from('BusinessTeam').select('user_id').eq('business_user_id', et.owner_id).eq('is_active', true).in('user_id', ids);
    const ok = new Set((data || []).map((r) => r.user_id));
    ok.add(et.owner_id); // the business owner may serve too
    return ids.filter((id) => !ok.has(id));
  }
  return ids;
}

router.put('/event-types/:id/assignees', validate(assigneesSchema), asyncHandler(async (req, res) => {
  const et = await loadOwnedEventType(req, 'catalog');
  // Every assignee must be a member of this owner (active home occupant / business team member / the owner).
  const invalid = await invalidAssignees(et, req.body.assignees.map((a) => a.subject_id));
  if (invalid.length) {
    return res.status(400).json({ error: 'INVALID_ASSIGNEE', message: 'Assignees must be members of this home or team.', invalid });
  }
  // Replace the assignee set.
  await supabaseAdmin.from('EventTypeAssignee').delete().eq('event_type_id', et.id);
  const rows = req.body.assignees.map((a) => ({ ...a, event_type_id: et.id }));
  const { data, error } = await supabaseAdmin.from('EventTypeAssignee').insert(rows).select('*');
  if (error) throw error;
  res.json({ assignees: data });
}));

/** Runs a change of a business's rooms and equipment; a refusal says why, and names the visits in the way. */
const resourceChange = (run) => asyncHandler(async (req, res) => {
  try {
    res.json(await run(req));
  } catch (err) {
    if (!err.safe) throw err;
    res.status(err.statusCode).json({ error: err.code, message: err.message, ...(err.visits ? { visits: err.visits } : {}) });
  }
});
function requireBusiness(req, _res, next) {
  next(req.scheduling.ownerType === 'business' ? undefined : Object.assign(new Error('Only a business has these.'), { statusCode: 400 }));
}
const resourceFields = {
  owner_type: Joi.string().valid('business'),
  owner_id: Joi.string(),
  name: Joi.string().trim().min(1).max(60),
  kind: Joi.string().valid(...businessResources.KINDS.map((kind) => kind.key)),
  location_id: Joi.string().uuid(),
  count: Joi.number().integer().min(1).max(businessResources.MAX_COUNT),
};
const businessResourceSchema = Joi.object({ ...resourceFields, name: resourceFields.name.required(), kind: resourceFields.kind.required() });
const isId = (value) => !Joi.string().uuid().validate(value).error;
const resourceId = (req) => {
  if (!isId(req.params.rid)) throw Object.assign(new Error("That isn't on your list any more."), { statusCode: 404 });
  return req.params.rid.toLowerCase();
};

/** A business's rooms, chairs and equipment: its team reads them, whoever edits its services changes them. */
const resourceList = async (req) => businessResources.listResources(req.scheduling.ownerId, {
  canChange: await canManageOwner('business', req.scheduling.ownerId, req.user.id, 'catalog'),
});
router.get('/business-resources', requireSchedulingOn, withOwner('view'), requireBusiness, resourceChange(resourceList));
router.post('/business-resources', requireSchedulingOn, withOwner('catalog'), requireBusiness, validate(businessResourceSchema), resourceChange(async (req) => {
  const id = await businessResources.saveResource({ businessId: req.scheduling.ownerId, actorUserId: req.user.id, body: req.body });
  return { id, ...await resourceList(req) };
}));
router.put('/business-resources/:rid', requireSchedulingOn, withOwner('catalog'), requireBusiness, validate(Joi.object(resourceFields)), resourceChange(async (req) => {
  const id = await businessResources.saveResource({ businessId: req.scheduling.ownerId, actorUserId: req.user.id, thingId: resourceId(req), body: req.body });
  return { id, ...await resourceList(req) };
}));
router.delete('/business-resources/:rid', requireSchedulingOn, withOwner('catalog'), requireBusiness, resourceChange(async (req) => {
  await businessResources.removeResource({ businessId: req.scheduling.ownerId, actorUserId: req.user.id, thingId: resourceId(req) });
  return resourceList(req);
}));

const needsList = Joi.array().items(Joi.object({ id: Joi.string().uuid().lowercase().required(), count: Joi.number().integer().min(1).max(businessResources.MAX_COUNT).default(1) })).max(businessResources.MAX_NEEDS);
router.put('/event-types/:id/needs', requireSchedulingOn, validate(Joi.object({ owner_type: Joi.string(), owner_id: Joi.string(), needs: needsList.required() })), resourceChange(async (req) => {
  const et = await loadOwnedEventType(req, 'catalog');
  if (et.owner_type !== 'business' || isVisitType(et)) throw Object.assign(new Error('Only a business’s service needs these.'), { statusCode: 400 });
  await businessResources.setNeeds({ businessId: et.owner_id, actorUserId: req.user.id, service: et, needs: req.body.needs });
  return { needs: await businessResources.readNeeds(et.owner_id, { eventTypeId: et.id, place: et.location_id }) };
}));

const questionsSchema = Joi.object({
  questions: Joi.array()
    .items(Joi.object({
      label: Joi.string().trim().min(1).max(300).required(),
      field_type: Joi.string().valid('text', 'textarea', 'select', 'multiselect', 'checkbox', 'phone').default('text'),
      options: Joi.array().items(Joi.string()).default([]),
      required: Joi.boolean().default(false),
      sort_order: Joi.number().integer().default(0),
    }))
    .required(),
});

router.put('/event-types/:id/questions', validate(questionsSchema), asyncHandler(async (req, res) => {
  const et = await loadOwnedEventType(req, 'catalog');
  await supabaseAdmin.from('EventTypeQuestion').delete().eq('event_type_id', et.id);
  const rows = req.body.questions.map((q, i) => ({ ...q, options: q.options || [], event_type_id: et.id, sort_order: q.sort_order || i }));
  const { data, error } = await supabaseAdmin.from('EventTypeQuestion').insert(rows).select('*');
  if (error) throw error;
  res.json({ questions: data });
}));

// ============================================================
// AVAILABILITY (always personal — req.user)
// ============================================================

router.get('/availability', asyncHandler(async (req, res) => {
  await ensureDefaultSchedule(req);
  const { data: schedules } = await supabaseAdmin
    .from('AvailabilitySchedule')
    .select('*')
    .eq('user_id', req.user.id)
    .order('is_default', { ascending: false });
  const ids = (schedules || []).map((s) => s.id);
  let rules = [];
  let overrides = [];
  if (ids.length) {
    [{ data: rules }, { data: overrides }] = await Promise.all([
      supabaseAdmin.from('AvailabilityRule').select('*').in('schedule_id', ids),
      supabaseAdmin.from('AvailabilityOverride').select('*').in('schedule_id', ids),
    ]);
  }
  // `never_set`: the hours everyone is given at first, which a business is never booked by. The apps say so.
  const of = (rows, id) => (rows || []).filter((row) => row.schedule_id === id);
  res.json({
    schedules: (schedules || []).map((s) => ({
      ...s, never_set: availabilityService.isUntouchedSchedule({ ...s, rules: of(rules, s.id), overrides: of(overrides, s.id) }),
    })),
    rules: rules || [],
    overrides: overrides || [],
  });
}));

const scheduleSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120).default('Working hours'),
  timezone: Joi.string().max(64).required(),
  is_default: Joi.boolean().default(false),
});

router.post('/availability', validate(scheduleSchema), asyncHandler(async (req, res) => {
  if (req.body.is_default) {
    await supabaseAdmin.from('AvailabilitySchedule').update({ is_default: false }).eq('user_id', req.user.id).eq('is_default', true);
  }
  const { data, error } = await supabaseAdmin
    .from('AvailabilitySchedule')
    .insert({ ...req.body, user_id: req.user.id })
    .select('*')
    .single();
  if (error) throw error;
  res.status(201).json({ schedule: data });
}));

async function loadOwnedSchedule(req) {
  const { data } = await supabaseAdmin.from('AvailabilitySchedule').select('*').eq('id', req.params.id).maybeSingle();
  if (!data || data.user_id !== req.user.id) {
    const err = new Error('Schedule not found.');
    err.statusCode = 404;
    throw err;
  }
  return data;
}

// Their person saved something on it: it is a schedule they chose from here on.
const chosen = () => ({ starter: false, zone_moved: false, updated_at: new Date().toISOString() });

const schedulePatchSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120),
  timezone: Joi.string().max(64),
  is_default: Joi.boolean(),
}).min(1);

router.put('/availability/:id', validate(schedulePatchSchema), asyncHandler(async (req, res) => {
  const sched = await loadOwnedSchedule(req);
  if (req.body.is_default) {
    await supabaseAdmin.from('AvailabilitySchedule').update({ is_default: false }).eq('user_id', req.user.id).eq('is_default', true);
  }
  const { data, error } = await supabaseAdmin
    .from('AvailabilitySchedule')
    .update({ ...req.body, ...chosen() })
    .eq('id', sched.id)
    .select('*')
    .single();
  if (error) throw error;
  res.json({ schedule: data });
}));

router.delete('/availability/:id', asyncHandler(async (req, res) => {
  const sched = await loadOwnedSchedule(req);
  if (sched.is_default) return res.status(409).json({ error: 'CANNOT_DELETE_DEFAULT', message: 'Set another schedule as default first.' });
  await supabaseAdmin.from('AvailabilitySchedule').delete().eq('id', sched.id);
  res.json({ ok: true });
}));

/** They have read that their hours moved to their home's time zone. It doesn't make the hours chosen. */
router.post('/availability/:id/zone-seen', asyncHandler(async (req, res) => {
  const sched = await loadOwnedSchedule(req);
  const { error } = await supabaseAdmin.from('AvailabilitySchedule').update({ zone_moved: false }).eq('id', sched.id);
  if (error) throw error;
  res.json({ ok: true });
}));

const rulesSchema = Joi.object({
  rules: Joi.array()
    .items(Joi.object({
      weekday: Joi.number().integer().min(0).max(6).required(),
      start_time: Joi.string().pattern(/^\d{2}:\d{2}(:\d{2})?$/).required(),
      end_time: Joi.string().pattern(/^\d{2}:\d{2}(:\d{2})?$/).required(),
    }))
    .required(),
});

router.put('/availability/:id/rules', validate(rulesSchema), asyncHandler(async (req, res) => {
  const sched = await loadOwnedSchedule(req);
  await supabaseAdmin.from('AvailabilitySchedule').update(chosen()).eq('id', sched.id);
  await supabaseAdmin.from('AvailabilityRule').delete().eq('schedule_id', sched.id);
  const rows = req.body.rules.map((r) => ({ ...r, schedule_id: sched.id }));
  const { data, error } = await supabaseAdmin.from('AvailabilityRule').insert(rows).select('*');
  if (error) throw error;
  res.json({ rules: data });
}));

const overridesSchema = Joi.object({
  overrides: Joi.array()
    .items(Joi.object({
      date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required(),
      is_unavailable: Joi.boolean().default(false),
      start_time: Joi.string().pattern(/^\d{2}:\d{2}(:\d{2})?$/).allow(null),
      end_time: Joi.string().pattern(/^\d{2}:\d{2}(:\d{2})?$/).allow(null),
    }))
    .required(),
});

router.put('/availability/:id/overrides', validate(overridesSchema), asyncHandler(async (req, res) => {
  const sched = await loadOwnedSchedule(req);
  await supabaseAdmin.from('AvailabilitySchedule').update(chosen()).eq('id', sched.id);
  await supabaseAdmin.from('AvailabilityOverride').delete().eq('schedule_id', sched.id);
  const rows = req.body.overrides.map((o) => ({ ...o, schedule_id: sched.id }));
  const { data, error } = await supabaseAdmin.from('AvailabilityOverride').insert(rows).select('*');
  if (error) throw error;
  res.json({ overrides: data });
}));

const blockSchema = Joi.object({
  title: Joi.string().allow('', null).max(200),
  start_at: Joi.string().isoDate().required(),
  end_at: Joi.string().isoDate().required(),
  recurrence_rule: Joi.string().allow('', null).max(500),
  timezone: Joi.string().max(64).allow('', null),
});

// The person's own blocked time that still counts: what hasn't ended, and what repeats. Nobody else ever reads it.
router.get('/availability/blocks', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const now = new Date().toISOString();
  const blocks = await readAllRows((from, to) => supabaseAdmin.from('AvailabilityBlock')
    .select('*', { count: 'exact' })
    .eq('user_id', req.user.id)
    .or(`end_at.gte.${now},recurrence_rule.not.is.null`)
    .order('start_at').order('id').range(from, to));
  res.json({ blocks });
}));

router.post('/availability/blocks', validate(blockSchema), asyncHandler(async (req, res) => {
  if (!(Date.parse(req.body.end_at) > Date.parse(req.body.start_at))) {
    return res.status(400).json({ error: 'BAD_INTERVAL', message: 'Choose an end time after the start.' });
  }
  if (req.body.timezone && !IANAZone.isValidZone(req.body.timezone)) {
    return res.status(400).json({ error: 'BAD_TIMEZONE', message: 'Choose a valid time zone.' });
  }
  // Persist the zone the block was authored in so a RECURRING block expands at the intended
  // wall-clock time across DST (migration 167 §5). Default: the creator's default schedule's
  // timezone — the zone their working hours already live in.
  let timezone = req.body.timezone || null;
  if (!timezone) {
    const { data: sched, error } = await supabaseAdmin
      .from('AvailabilitySchedule')
      .select('timezone')
      .eq('user_id', req.user.id)
      .eq('is_default', true)
      .maybeSingle();
    if (error) throw error;
    timezone = (sched && sched.timezone) || 'UTC';
  }
  const repeat = req.body.recurrence_rule?.trim() || null;
  if (repeat && !availabilityService.validBlockRepeat(repeat, timezone, req.body.start_at)) {
    return res.status(400).json({ error: 'BAD_RECURRENCE', message: 'Check the repeat schedule and time zone.' });
  }
  const { data, error } = await supabaseAdmin
    .from('AvailabilityBlock')
    .insert({ ...req.body, recurrence_rule: repeat, timezone, user_id: req.user.id })
    .select('*')
    .single();
  if (error) throw error;
  res.status(201).json({ block: data });
}));

router.delete('/availability/blocks/:blockId', asyncHandler(async (req, res) => {
  if (Joi.string().uuid().validate(req.params.blockId).error) return res.status(404).json({ error: 'NOT_FOUND' });
  const { data, error } = await supabaseAdmin.from('AvailabilityBlock')
    .delete().eq('user_id', req.user.id).eq('id', req.params.blockId).select('id').maybeSingle();
  if (error) throw error;
  if (!data) return res.status(404).json({ error: 'NOT_FOUND' });
  res.json({ ok: true });
}));

// ============================================================
// BOOKINGS — inbox + detail + lifecycle
// ============================================================

// What the reports count of a booking: when, what and how it ended (`GET /bookings?report=1`).
const REPORT_COLUMNS = 'id, event_type_id, resource_id, status, start_at, end_at';
// A calendar reader can count a seat without seeing the guest. Only current
// staff actually going to a confirmed visit need its destination. Never spread
// a Booking into this view: snapshots, intake answers and contact fields are private.
async function teamCalendar(rows, businessId, userId) {
  const calendar = rows.map(({ id, event_type_id, resource_id, status, start_at, end_at }) => ({
    id, event_type_id, resource_id, status, start_at, end_at, owner_type: 'business', owner_id: businessId,
  }));
  const activeStaff = async () => {
    const seat = await getActiveMembership(businessId, userId, { throwOnError: true });
    return getRoleRank(seat?.role_base) >= getRoleRank('staff');
  };
  const visits = rows.filter((b) => b.status === 'confirmed' && !b.cohost_of_booking_id);
  if (!visits.length || !(await activeStaff())) return calendar;
  const assigned = () => supabaseAdmin.from('Booking').select('id, cohost_of_booking_id, event_type_id, start_at, end_at')
    .eq('owner_type', 'business').eq('owner_id', businessId).eq('host_user_id', userId).eq('status', 'confirmed');
  const [mine, copies] = await Promise.all([
    readByIds(visits.filter((b) => b.host_user_id === userId).map((b) => b.id),
      (ids) => assigned().is('cohost_of_booking_id', null).in('id', ids)),
    readByIds(visits.map((b) => b.id), (ids) => assigned().in('cohost_of_booking_id', ids)),
  ]);
  const claims = new Map([...mine, ...copies].map((c) => [c.cohost_of_booking_id || c.id, c]));
  const going = visits.filter((b) => {
    const claim = claims.get(b.id);
    return claim && claim.event_type_id === b.event_type_id && claim.start_at === b.start_at && claim.end_at === b.end_at;
  });
  if (!going.length) return calendar;
  // A quote's private title in policy_snapshot is not the service name.
  const descriptions = await describeBookings(going.map((b) => ({ ...b, policy_snapshot: null })), { viewer: 'business' });
  if (!(await activeStaff())) return calendar;
  const stops = new Map(going.map((b) => [b.id, b]));
  const now = Date.now();
  return calendar.map((row) => {
    const stop = stops.get(row.id);
    if (!stop) return row;
    const { service_name, where_text } = descriptions.get(row.id) || {};
    // A visit may still be marked confirmed after it ends. Only the service name is needed then.
    if (!(Date.parse(stop.end_at) > now)) return { ...row, service_name };
    return { ...row, service_name, location_mode: stop.location_mode, where_text };
  });
}

router.get('/bookings', withOwner('view'), asyncHandler(async (req, res) => {
  const { ownerType, ownerId } = req.scheduling;
  const status = req.query.status;
  const nowIso = new Date().toISOString();
  // Optional filters (Booking Search & Filter screen). Malformed values 400 instead of
  // reaching PostgREST, where a bad uuid/timestamp becomes an opaque 500.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (req.query.event_type_id && !UUID_RE.test(String(req.query.event_type_id))) {
    return res.status(400).json({ error: 'BAD_FILTER', message: 'event_type_id must be a UUID.' });
  }
  if (req.query.from && !Number.isFinite(Date.parse(req.query.from))) return res.status(400).json({ error: 'BAD_FILTER', message: 'from must be an ISO datetime.' });
  if (req.query.to && !Number.isFinite(Date.parse(req.query.to))) return res.status(400).json({ error: 'BAD_FILTER', message: 'to must be an ISO datetime.' });
  res.set('Cache-Control', 'private, no-store');
  const manages = ownerType !== 'business' || await canManageOwner(ownerType, ownerId, req.user.id, 'edit');
  // Apply this before every query, including reports. The number of matches
  // alone would let someone discover whether a particular guest had booked.
  if (!manages && String(req.query.q || '').trim()) return res.status(403).json({ error: 'FORBIDDEN' });
  const asked = (columns, options) => {
    // Collective co-host reservation shadows (cohost_of_booking_id) mirror a primary row that is
    // already in this owner-scoped list — including them would show one meeting N times.
    let q = supabaseAdmin.from('Booking').select(columns, options).eq('owner_type', ownerType).eq('owner_id', ownerId).is('cohost_of_booking_id', null);
    if (status === 'upcoming') q = q.in('status', ['confirmed']).gte('start_at', nowIso).order('start_at', { ascending: true });
    else if (status === 'pending') q = q.eq('status', 'pending').order('start_at', { ascending: true });
    else if (status === 'past') q = q.in('status', ['confirmed', 'completed', 'no_show']).lt('start_at', nowIso).order('start_at', { ascending: false });
    else if (status === 'cancelled') q = q.in('status', ['cancelled', 'declined']).order('start_at', { ascending: false });
    else q = q.order('start_at', { ascending: false });
    if (req.query.event_type_id) q = q.eq('event_type_id', req.query.event_type_id);
    // A date with no time is its midnight, and not that whole day as it is for open times: the iPhone app in the store ends
    // a filter with the day after its last.
    if (req.query.from) q = q.gte('start_at', req.query.from);
    if (req.query.to) q = q.lte('start_at', req.query.to);
    for (const word of String(req.query.q || '').trim().slice(0, 200).split(/\s+/).filter(Boolean).slice(0, 6)) {
      q = q.or(`invitee_name.ilike.${ilikeContains(word)},invitee_email.ilike.${ilikeContains(word)}`);
    }
    return q;
  };
  // A report counts what it is given: every booking of the window, never the newest 200 of them.
  if (req.query.report === '1') {
    const rows = await readAllRows((from, to) => asked(REPORT_COLUMNS, { count: 'exact' }).order('id').range(from, to));
    await assertCanManageOwner(ownerType, ownerId, req.user.id, manages ? 'edit' : 'view');
    return res.json({ bookings: rows });
  }
  const { data, error } = await asked('*').limit(200);
  if (error) throw error;
  const bookings = data || [];
  if (ownerType !== 'business') return res.json({ bookings });
  if (!manages) {
    const waiting = status === 'pending' && schedulingOn() ? await waitingToBePaid(bookings) : new Set();
    const calendar = await teamCalendar(bookings.filter((b) => !waiting.has(b.id)), ownerId, req.user.id);
    await assertCanManageOwner(ownerType, ownerId, req.user.id, 'view');
    return res.json({ bookings: calendar });
  }
  if (!schedulingOn()) {
    await assertCanManageOwner(ownerType, ownerId, req.user.id, 'edit');
    return res.json({ bookings });
  }
  // The pending list is what needs the business's yes: not a booking still waiting to be paid for.
  const [money, described, waiting] = await Promise.all([
    moneyShown(bookings, 'business'), describeBookings(bookings, { viewer: 'business' }), status === 'pending' ? waitingToBePaid(bookings) : new Set(),
  ]);
  await assertCanManageOwner(ownerType, ownerId, req.user.id, 'edit');
  const { stateOf } = require('../services/scheduling/newTimes'); // the last new time they were asked about, and what became of it
  res.json({ bookings: bookings.filter((b) => !waiting.has(b.id)).map((b) => ({ ...b, money: money.get(b.id) || null, ...described.get(b.id), asked: stateOf(b) })) });
}));

// A day whose visits can't happen (services/scheduling/newTimes): its visits, and who was asked about another time and what
// they said; then the nearest free time for each. Both only read. Asking is /bookings/:id/propose-reschedule, one by one.
// Registered BEFORE /bookings/:id too.
const dayAsked = (date, tz) => /^\d{4}-\d\d-\d\d$/.test(String(date)) && IANAZone.isValidZone(String(tz)) && Number.isFinite(Date.parse(date));
const ofBusiness = (req, res, next) => (req.scheduling.ownerType === 'business' ? next() : res.status(404).json({ error: 'NOT_FOUND' }));
const BAD_DAY = { error: 'BAD_DAY', message: 'Pick a day.' };
router.get('/bookings/day', requireSchedulingOn, withOwner('edit'), ofBusiness, asyncHandler(async (req, res) => {
  const { date, tz } = req.query;
  if (!dayAsked(date, tz)) return res.status(400).json(BAD_DAY);
  res.set('Cache-Control', 'private, no-store');
  return res.json({ visits: await require('../services/scheduling/newTimes').day({ ownerId: req.scheduling.ownerId, date, tz }) });
}));
const newTimesSchema = Joi.object({
  owner_type: Joi.string().valid('business').required(),
  owner_id: Joi.string().uuid().required(),
  date: Joi.string().required(),
  tz: Joi.string().max(64).required(),
  visits: Joi.array().min(1).max(30).unique('id').required().items(Joi.object({
    id: Joi.string().uuid().required(),
    start_at: Joi.string().isoDate().required(),
    host_user_id: Joi.string().uuid().allow(null).required(),
  })),
});
router.post('/bookings/new-times', requireSchedulingOn, withOwner('edit'), validate(newTimesSchema), asyncHandler(async (req, res) => {
  const { date, tz, visits } = req.body;
  if (!dayAsked(date, tz)) return res.status(400).json(BAD_DAY);
  res.set('Cache-Control', 'private, no-store');
  return res.json({ visits: await require('../services/scheduling/newTimes').suggest({ ownerId: req.scheduling.ownerId, actorUserId: req.user.id, visits, date, tz }) });
}));

// Stats card for the Scheduling Hub / Summary Card. Registered BEFORE /bookings/:id so 'summary'
// isn't captured as an id.
router.get('/bookings/summary', withOwner('view'), asyncHandler(async (req, res) => {
  const summary = await bookingMetrics.getSummary({ ownerType: req.scheduling.ownerType, ownerId: req.scheduling.ownerId });
  res.json(summary);
}));

// One access check per request: a route that changes the booking asks for 'edit' here.
async function loadOwnedBooking(req, level = 'view') {
  const { data } = await supabaseAdmin.from('Booking').select('*').eq('id', req.params.id).maybeSingle();
  if (!data) {
    const err = new Error('Booking not found.');
    err.statusCode = 404;
    throw err;
  }
  await assertCanManageOwner(data.owner_type, data.owner_id, req.user.id, level);
  return data;
}

router.get('/bookings/:id', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  let booking;
  try {
    booking = await loadOwnedBooking(req);
  } catch (error) {
    if (error.statusCode !== 403) throw error;
    // A notification recipient may be an assigned host or attendee without
    // owner-calendar access. This GET alone exposes their minimal read view;
    // the owner loader and every lifecycle/availability handler stay gated.
    const current = await supabaseAdmin.from('Booking')
      .select('id, event_type_id, owner_type, owner_id, host_user_id, status, start_at, end_at, policy_snapshot')
      .eq('id', req.params.id).maybeSingle();
    if (current.error) throw current.error;
    if (!current.data) throw error;
    const row = current.data;
    // The existing business owner helper treats a failed membership read as
    // denied. Never turn that unavailable permission check into participant access.
    // A business's booking is hosted by its own people: someone who has left its team reads none of it.
    if (row.owner_type === 'business') {
      const membership = await supabaseAdmin.from('BusinessTeam').select('id')
        .eq('business_user_id', row.owner_id).eq('user_id', req.user.id)
        .eq('is_active', true).maybeSingle();
      if (membership.error) throw membership.error;
      if (!membership.data) throw error;
    }
    const own = await supabaseAdmin.from('BookingAttendee')
      .select('rsvp_status, is_required').eq('booking_id', row.id)
      .eq('user_id', req.user.id).maybeSingle();
    if (own.error) throw own.error;
    const isHost = row.host_user_id === req.user.id;
    if (!isHost && !own.data) throw error;
    const event = row.event_type_id
      ? await supabaseAdmin.from('EventType').select('name').eq('id', row.event_type_id).maybeSingle()
      : { data: null, error: null };
    if (event.error) throw event.error;
    return res.json({
      booking: { id: row.id, status: row.status, start_at: row.start_at, end_at: row.end_at },
      eventType: event.data ? { name: serviceNameOf(row, event.data) } : null,
      participant: {
        role: isHost ? 'assigned_host' : 'attendee',
        rsvp_status: own.data?.rsvp_status ?? null,
        is_required: own.data?.is_required ?? null,
      },
    });
  }
  if (booking.owner_type === 'business' && !(await canManageOwner('business', booking.owner_id, req.user.id, 'edit'))) {
    const canBill = schedulingOn() && await canManageOwner('business', booking.owner_id, req.user.id, 'finance.manage');
    const canReadMoney = canBill || (schedulingOn() && await canManageOwner('business', booking.owner_id, req.user.id, 'finance.view'));
    const money = canReadMoney ? (await moneyShown([booking], 'business')).get(booking.id) || null : null;
    const payLink = canBill ? await payLinkFor(booking, money, null) : null;
    const [row] = await teamCalendar([booking], booking.owner_id, req.user.id);
    // Whoever goes to it reads which room it is in; the rest of the team, only that the time is taken.
    const held = row.service_name ? await heldBy(booking) : null;
    const level = canBill ? 'finance.manage' : canReadMoney ? 'finance.view' : 'view';
    await assertCanManageOwner('business', booking.owner_id, req.user.id, level);
    return res.json({
      booking: row, attendees: [], eventType: null,
      where_text: row.where_text || null, service_name: row.service_name || null, reserved_text: held,
      ...(canReadMoney ? { money, pay_link: payLink } : {}),
      actions: { ...bookingActions(booking, { canChange: false }), collect_balance: canBill && canCollect(booking, money), pay_link: Boolean(payLink) },
    });
  }
  const business = booking.owner_type === 'business' && schedulingOn();
  // A cancelled one's refund as it stands, read only (Stripe isn't asked), so "Try again" is there after a reload too.
  // One that can't be read now leaves it out (null) and the booking still opens.
  const outcome = business && ['cancelled', 'declined'].includes(booking.status) ? cancelOutcome(booking).then((o) => o.answer, (err) => {
    logger.warn('[scheduling] cancelled booking refund unread', { bookingId: booking.id, error: err.message });
    return null;
  }) : null;
  const changing = booking.owner_type === 'business' ? canManageOwner('business', booking.owner_id, req.user.id, 'edit') : Promise.resolve(false);
  const seen = changing.then((canChange) => forTeam([booking], req.user.id, canChange));
  const readType = async () => (await supabaseAdmin.from('EventType').select(business ? 'id, name, location_mode, assignment_mode, seat_cap' : 'id, name, location_mode, seat_cap')
    .eq('id', booking.event_type_id).maybeSingle()).data;
  const type = readType();
  const [{ data: attendees }, et, money, canChange, cancelling, canBill, [shown], described, waiting, candidates] = await Promise.all([
    supabaseAdmin.from('BookingAttendee').select('*').eq('booking_id', booking.id),
    type,
    business ? moneyShown([booking], 'business') : null,
    changing,
    business ? cancelText(booking) : null,
    business ? canManageOwner('business', booking.owner_id, req.user.id, 'finance.manage') : false,
    seen,
    business ? seen.then((rows) => describeBookings(rows, { viewer: 'business' })) : null,
    business ? waitingToBePaid([booking]) : null,
    // Who else could take it, for someone who can give it to them.
    business ? Promise.all([type, changing]).then(([eventType, canGive]) => (canGive ? bookingService.reassignCandidates(booking, eventType) : [])) : null,
  ]);
  const owed = money?.get(booking.id) || null;
  const [payLink, team, reserved] = await Promise.all([
    canBill ? payLinkFor(booking, owed, et?.name) : null,
    business && canChange ? teamPeople(booking, candidates) : null,
    business ? heldBy(booking) : null,
  ]);
  const actions = business ? bookingActions(booking, { canChange, waiting: waiting.has(booking.id), others: candidates.length > 0 }) : null;
  const result = {
    booking: shown, attendees: attendees || [], eventType: et ? { ...et, name: serviceNameOf(booking, et) } : null,
    ...(business ? {
      money: owed,
      cancellation_payment: outcome ? paymentForBusiness(booking, await outcome, canChange) || null : null,
      ...described.get(booking.id),
      reserved_text: reserved,
      actions: { ...actions, collect_balance: canBill && canCollect(booking, owed), pay_link: Boolean(payLink) },
      // What a pending one waits for, for a reader with no buttons too: its customer's payment, or the business's yes.
      waiting_for: booking.status === 'pending' ? (waiting.has(booking.id) ? 'payment' : 'approval') : null,
      // A quote's visit: its quote, and what Cancel offers (unschedule it, or cancel the job).
      quote_visit: booking.policy_snapshot?.quote_id ? await require('../services/quotes/quotes').visitChoices(booking, req.user.id, { canCancel: actions.cancel }) : null,
      pay_link: payLink,
      // What cancelling gives back is said only where cancelling or turning it down is offered: not for a visit that has started.
      cancel_text: actions.cancel || actions.decline ? cancelling : null,
      ...(team || {}),
    } : {}),
  };
  if (booking.owner_type === 'business') {
    await assertCanManageOwner('business', booking.owner_id, req.user.id, 'edit');
    if (canBill) await assertCanManageOwner('business', booking.owner_id, req.user.id, 'finance.manage');
  }
  res.json(result);
}));

/** The rooms and equipment a business's booking holds, in words for its team; null for none, and when it can't be read. */
const heldBy = (booking) => businessResources.heldText(booking).catch((err) => {
  logger.warn('scheduling: what a booking holds unread', { bookingId: booking.id, error: err.message });
  return null;
});

/**
 * For someone who runs a business's bookings: who one is with now (`assigned_member`, null when that is nobody on the
 * team) and who it can be given to (`reassign_candidates`, the reassign route's own list), each as { id, name,
 * avatar_url } by the names the business sees in its chats. Never the members list itself, which is team.view's.
 */
async function teamPeople(booking, candidates) {
  const host = booking.host_user_id && booking.host_user_id !== booking.owner_id ? booking.host_user_id : null;
  const people = await loadChatPeople([host, ...candidates]);
  const shown = (id) => ({ id, name: people.get(String(id))?.displayName || null, avatar_url: people.get(String(id))?.avatarUrl || null });
  return { assigned_member: host ? shown(host) : null, reassign_candidates: candidates.map(shown) };
}

/**
 * What this person can do with a business's booking now: a button each, or none. One still `waiting` to be paid for needs
 * nobody's yes; it can be cancelled. `others`: someone else could take it.
 */
function bookingActions(booking, { canChange, waiting, others }) {
  const started = Date.parse(booking.start_at) <= Date.now();
  const is = (...statuses) => canChange && statuses.includes(booking.status);
  return {
    approve: is('pending') && !waiting,
    decline: is('pending') && !waiting,
    cancel: (is('confirmed') && !started) || (is('pending') && waiting),
    reschedule: is('pending', 'confirmed') && !started,
    reassign: is('pending', 'confirmed') && !started && others,
    complete: is('confirmed') && started,
    no_show: is('confirmed', 'completed') && started,
  };
}

// Slot grid for the host Reschedule/Reassign sheet — composed availability excluding this booking.
router.get('/bookings/:id/available-slots', asyncHandler(async (req, res) => {
  const booking = await loadOwnedBooking(req);
  if (!req.query.from || !req.query.to) return res.status(400).json({ error: 'MISSING_RANGE', message: 'from and to are required.' });
  if (!booking.event_type_id) return res.json({ slots: [] }); // resource bookings have no event-type grid
  const et = await bookingService.getEventTypeById(booking.event_type_id);
  if (!et) return res.json({ slots: [] });
  const eventType = bookingService.eventTypeFor(booking, et);
  const slots = await availabilityService.computeSlots({
    ownerType: booking.owner_type,
    ownerId: booking.owner_id,
    eventType,
    from: req.query.from,
    to: req.query.to,
    viewerTimezone: req.query.tz || await customerZone(booking),
    excludeBookingId: booking.id,
    hostUserId: booking.host_user_id,
  });
  // No time at all, on any day, until hours are set: said as what is missing, where "try a later month" never helps.
  const missing = !slots.length && booking.owner_type === 'business'
    ? await availabilityService.missingHours(booking.owner_id, eventType, booking.host_user_id) : null;
  res.json({
    slots: bookingService.otherTimes(booking, slots).map((s) => ({ start: s.start, end: s.end, startLocal: s.startLocal, eligibleHosts: s.eligibleHosts })),
    ...(missing ? { hours_missing: missing } : {}),
  });
}));

const manualBookingSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  event_type_id: Joi.string().uuid().required(),
  start_at: Joi.string().isoDate().required(),
  duration_min: Joi.number().integer().min(5).max(1440),
  invitee_name: Joi.string().trim().max(200).allow('', null),
  invitee_email: Joi.string().email().max(320).allow('', null),
  invitee_phone: Joi.string().max(40).allow('', null),
  invitee_timezone: Joi.string().max(64).allow('', null),
  intake_answers: Joi.object().unknown(true).default({}),
  address: Joi.string().allow('', null), // the customer's, for a business's service done there
  from_booking_id: Joi.string().uuid().allow(null), // the business's earlier booking this books again: its customer's account comes with it
});

// A business's service as its own team books it for someone: confirmed at once, since nobody approves their own booking,
// with nothing charged: its price is collected after the visit, as for one that is always paid then. A person's or a
// Home's is booked as it always was.
const bookedByHand = (eventType) => (eventType.owner_type === 'business' && schedulingOn()
  ? { ...eventType, pay_when: 'visit', deposit_cents: 0, requires_approval: false } : eventType);

// What the form that books someone again would link now, for "Linked to [Name]'s Pantopus account · Unlink" (unlinking is
// booking without from_booking_id). Asked as the name, email and phone change; never says why there is none.
const rebookAccountSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  from_booking_id: Joi.string().uuid().required(),
  invitee_name: Joi.string().trim().max(200).allow('', null),
  invitee_email: Joi.string().max(320).allow('', null), // as typed so far: half an address links nothing
  invitee_phone: Joi.string().max(40).allow('', null),
});
router.post('/bookings/rebook-account', withOwner('edit'), validate(rebookAccountSchema), asyncHandler(async (req, res) => {
  if (req.scheduling.ownerType !== 'business') return res.json({ account: null, text: null });
  try {
    res.json(await bookingService.rebookAccount(req.scheduling.ownerId, {
      fromBookingId: req.body.from_booking_id, email: req.body.invitee_email, name: req.body.invitee_name, phone: req.body.invitee_phone, actorId: req.user.id,
    }));
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
}));

router.post('/bookings', withOwner('edit'), samePress, forgetPresses, validate(manualBookingSchema), asyncHandler(async (req, res) => {
  const et = await bookingService.getEventTypeById(req.body.event_type_id);
  if (!et) return res.status(404).json({ error: 'EVENT_TYPE_NOT_FOUND' });
  if (et.owner_type !== req.scheduling.ownerType || et.owner_id !== req.scheduling.ownerId) {
    return res.status(403).json({ error: 'OWNER_MISMATCH' });
  }
  try {
    const account = await bookingService.accountToRebook(et, {
      fromBookingId: req.body.from_booking_id, email: req.body.invitee_email, name: req.body.invitee_name, phone: req.body.invitee_phone, actorId: req.user.id,
    });
    await bookingService.assertMayBookFor(et, req.body.invitee_email, req.user.id);
    const result = await bookingService.createBooking({
      eventType: bookedByHand(et),
      startIso: req.body.start_at,
      durationMin: req.body.duration_min,
      invitee: {
        user_id: account,
        name: req.body.invitee_name,
        email: req.body.invitee_email ? normalizeEmail(req.body.invitee_email) : null,
        phone: req.body.invitee_phone,
        timezone: req.body.invitee_timezone,
      },
      intakeAnswers: req.body.intake_answers,
      createdVia: 'manual',
      actorUserId: req.user.id,
      address: customerAddress(et, req.body.address, { required: false }),
    });
    res.status(201).json(result);
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
}));

// The time and the person the booking showed when its change was decided. Another one by now: 409 BOOKING_CHANGED, and nothing is
// changed. Optional: an app that doesn't send it is served as before.
const reviewedSchema = Joi.object({
  start_at: Joi.string().isoDate().required(),
  host_user_id: Joi.string().uuid().allow(null),
});
const actionSchema = Joi.object({
  reason: Joi.string().max(500).allow('', null),
  start_at: Joi.string().isoDate(),
  host_user_id: Joi.string().uuid(),
  reviewed: reviewedSchema,
}).unknown(true);

async function lifecycleHandler(req, res, fn) {
  const booking = await loadOwnedBooking(req, 'edit');
  try {
    const updated = await fn(booking);
    res.json({ booking: updated });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
}

// Cancel on a quote's visit (Wave C follow-up 1): never the visit alone. `intent` 'unschedule' cancels the visit and keeps
// the job on; 'cancel_job' is the quote's Cancel job (its deposit refunded in full). Without one: 409 QUOTE_VISIT_CHOICE,
// with the two choices. Every other booking, and a visit whose job is over, goes on to the plain cancel below.
router.post('/bookings/:id/cancel', sameMoment, forgetPresses, validate(Joi.object({ intent: Joi.string().valid('unschedule', 'cancel_job') }).unknown(true)), asyncHandler(async (req, res, next) => {
  const booking = await loadOwnedBooking(req, 'edit');
  if (booking.owner_type !== 'business' || !schedulingOn() || !booking.policy_snapshot?.quote_id) return next();
  try {
    const done = await require('../services/quotes/quotes').cancelQuoteVisit({ booking, actorId: req.user.id, intent: req.body.intent, reason: req.body.reason });
    if (!done) return next();
    return res.json(done);
  } catch (err) {
    if (!err.statusCode) throw err;
    return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message,
      ...(err.cancel_choices ? { cancel_choices: err.cancel_choices } : {}), ...(err.support_url ? { support_url: err.support_url } : {}) });
  }
}));

router.post('/bookings/:id/approve', samePress, forgetPresses, validate(actionSchema), asyncHandler((req, res) => lifecycleHandler(req, res, (b) => bookingService.approveBooking(b.id, req.user.id, { reviewed: req.body.reviewed }))));
router.post('/bookings/:id/decline', samePress, forgetPresses, validate(actionSchema), asyncHandler((req, res) => lifecycleHandler(req, res, (b) => bookingService.declineBooking(b.id, req.user.id, req.body.reason, { reviewed: req.body.reviewed }))));
/**
 * What came of a business's cancelled booking's payment, as the business reads it: the customer's answer (`message`) with
 * `business_message` (backTextForBusiness, the one wording the apps draw) and, where either says "Contact Pantopus
 * support", what that opens (`support_url`). As it was without words of its own for a person's or a home's.
 * `canChange`: the reader may change its bookings, which trying a refund again asks for.
 */
function paymentForBusiness(booking, outcome, canChange = true) {
  if (!outcome || booking.owner_type !== 'business' || !schedulingOn()) return outcome;
  const payments = require('../services/scheduling/schedulingPaymentsService');
  // `refund_note` is the customer's: it speaks of their bank.
  const { refund_note: sentBack, ...rest } = outcome;
  const answer = { ...rest, can_retry: Boolean(outcome.can_retry && canChange) };
  const told = payments.backTextForBusiness(booking, answer);
  // Sent, and sent back since: "Their bank can take a few days" isn't true any more.
  const said = sentBack && told && outcome.status === 'succeeded' ? `${told.split('. ')[0].replace(/\.$/, '')}. Their bank sent it back, and Pantopus has to look at it.` : told;
  if (!said) return answer;
  return { ...answer, business_message: said, support_url: payments.supportUrl('booking', booking.id, answer.message, said) };
}

// Asked again on a booking already cancelled or declined, it answers how its refund stands now and tries what is still owed
// once more (`can_retry`): the apps' "Try again". Nothing is cancelled or refunded twice.
router.post('/bookings/:id/cancel', validate(actionSchema), asyncHandler((req, res) => lifecycleHandler(req, res, async (b) => {
  const cancelled = await bookingService.cancelBooking(b.id, req.user.id, req.body.reason, 'host', { reviewed: req.body.reviewed });
  return { ...cancelled, cancellation_payment: paymentForBusiness(cancelled, cancelled.cancellation_payment) };
})));
router.post('/bookings/:id/reschedule', sameMoment, validate(actionSchema), asyncHandler((req, res) => lifecycleHandler(req, res, (b) => bookingService.rescheduleBooking(b.id, req.user.id, req.body.start_at, 'host', req.body.host_user_id, { reviewed: req.body.reviewed }))));
// What is left to pay for a business's booking, as an invoice to its guest (bookingMoney.collectBalance).
const collectSchema = Joi.object({
  extra_lines: Joi.array().max(20).items(Joi.object({
    description: Joi.string().trim().max(255).required(), amount_cents: Joi.number().integer().positive().required(), quantity: Joi.number().integer().min(1).max(10000).default(1),
  })),
  tax_cents: Joi.number().integer().min(0),
  tips_on: Joi.boolean(),
  due_date: Joi.date().iso().allow(null),
  // What the sender was shown as left to pay. Another sum by now is refused with the new one; left out, as before.
  expected_balance_cents: Joi.number().integer().min(0),
  client_request_id: Joi.string().uuid(), // accepted and not needed: a booking has one standing bill
});
router.post('/bookings/:id/collect-balance', requireSchedulingOn, validate(collectSchema), asyncHandler(async (req, res) => {
  const booking = await loadOwnedBooking(req, 'finance.manage');
  if (booking.owner_type !== 'business') return res.status(409).json({ error: 'NOTHING_TO_COLLECT', message: 'There is nothing left to collect for this booking.' });
  try {
    const { invoiceId, made } = await collectBalance({ booking, actorId: req.user.id, body: req.body });
    const money = await moneyFor([{ ...booking, balance_invoice_id: invoiceId }], 'business');
    res.status(made ? 201 : 200).json({ invoice_id: invoiceId, money: money.get(booking.id) || null });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message, ...(err.money ? { money: err.money } : {}) });
    throw err;
  }
}));
router.post('/bookings/:id/complete', sameMoment, forgetPresses, asyncHandler((req, res) => lifecycleHandler(req, res, (b) => bookingService.completeBooking(b.id))));
router.post('/bookings/:id/no-show', samePress, forgetPresses, asyncHandler((req, res) => lifecycleHandler(req, res, (b) => bookingService.markNoShow(b.id, req.user.id))));
router.post('/bookings/:id/reassign', validate(actionSchema), asyncHandler((req, res) => lifecycleHandler(req, res, (b) => bookingService.reassignBooking(b.id, req.user.id, req.body.host_user_id, { reviewed: req.body.reviewed }))));

// RSVP — attendee self-service (not owner-gated): the signed-in user updates their own response.
const rsvpSchema = Joi.object({ status: Joi.string().valid('going', 'maybe', 'declined', 'pending').required() });
router.post('/bookings/:id/rsvp', validate(rsvpSchema), asyncHandler(async (req, res) => {
  const { data: attendee } = await supabaseAdmin
    .from('BookingAttendee')
    .select('id')
    .eq('booking_id', req.params.id)
    .eq('user_id', req.user.id)
    .maybeSingle();
  if (!attendee) return res.status(403).json({ error: 'NOT_AN_ATTENDEE', message: 'You are not an attendee of this booking.' });
  // A business's booking is attended by its own people: someone who has left its team no longer answers for one.
  const { data: owned, error: readError } = await supabaseAdmin.from('Booking').select('owner_type, owner_id').eq('id', req.params.id).maybeSingle();
  if (readError) throw readError;
  if (owned?.owner_type === 'business' && !(await canManageOwner('business', owned.owner_id, req.user.id, 'view'))) {
    return res.status(403).json({ error: 'NOT_AN_ATTENDEE', message: 'You are not an attendee of this booking.' });
  }
  const { data, error } = await supabaseAdmin
    .from('BookingAttendee')
    .update({ rsvp_status: req.body.status })
    .eq('id', attendee.id)
    .select('*')
    .single();
  if (error) throw error;
  res.json({ attendee: data });
}));

// ============================================================
// HOME — find-a-time, who's-free, resources (home owner_type only)
// ============================================================

function requireHome(req) {
  if (req.scheduling.ownerType !== 'home') {
    const err = new Error('This endpoint is only available for the home pillar.');
    err.statusCode = 400;
    throw err;
  }
}

const findATimeSchema = Joi.object({
  owner_type: Joi.string().valid('home'),
  owner_id: Joi.string(),
  member_ids: Joi.array().items(Joi.string().uuid()).min(1).required(),
  mode: Joi.string().valid('collective', 'round_robin').default('collective'),
  duration_min: Joi.number().integer().min(5).max(1440).default(30),
  from: Joi.string().isoDate().required(),
  to: Joi.string().isoDate().required(),
  slot_interval_min: Joi.number().integer().min(5).max(240).default(30),
  timezone: Joi.string().max(64),
});

router.post('/find-a-time', withOwner('view'), validate(findATimeSchema), asyncHandler(async (req, res) => {
  requireHome(req);
  const { ownerType, ownerId } = req.scheduling;
  // Identity firewall: only compose the availability of ACTIVE members of this home. Without this,
  // a home member could probe any user's personal free/busy by passing arbitrary UUIDs.
  const { data: occ } = await onlyHousehold(supabaseAdmin
    .from('HomeOccupancy')
    .select('user_id')
    .eq('home_id', ownerId))
    .in('user_id', req.body.member_ids);
  const memberSet = new Set((occ || []).map((r) => r.user_id));
  const invalidMembers = req.body.member_ids.filter((id) => !memberSet.has(id));
  if (invalidMembers.length) {
    return res.status(400).json({ error: 'INVALID_MEMBER', message: 'All members must belong to this home.', invalid: invalidMembers });
  }
  // Synthesize an ephemeral event type for the compute call.
  const pseudoEventType = {
    id: null,
    owner_type: ownerType,
    owner_id: ownerId,
    assignment_mode: req.body.mode,
    default_duration: req.body.duration_min,
    slot_interval_min: req.body.slot_interval_min,
    buffer_before_min: 0,
    buffer_after_min: 0,
    min_notice_min: 0,
    max_horizon_days: 365,
    schedule_id: null,
  };
  const slots = await availabilityService.computeSlots({
    ownerType,
    ownerId,
    eventType: pseudoEventType,
    from: req.body.from,
    to: req.body.to,
    viewerTimezone: req.body.timezone,
    memberOverride: req.body.member_ids,
  });
  res.json({ slots });
}));

router.get('/whos-free', withOwner('view'), asyncHandler(async (req, res) => {
  requireHome(req);
  const { ownerId } = req.scheduling;
  const from = req.query.from;
  const to = req.query.to;
  if (!from || !to) return res.status(400).json({ error: 'MISSING_RANGE', message: 'from and to are required.' });
  // Active home members.
  const { data: members } = await onlyHousehold(supabaseAdmin
    .from('HomeOccupancy')
    .select('user_id')
    .eq('home_id', ownerId));
  const memberIds = [...new Set((members || []).map((m) => m.user_id))];
  const grid = {};
  for (const id of memberIds) {
    grid[id] = await availabilityService.computeSlots({
      ownerType: 'user',
      ownerId: id,
      eventType: { default_duration: 30, slot_interval_min: 30, buffer_before_min: 0, buffer_after_min: 0, min_notice_min: 0, max_horizon_days: 365, assignment_mode: 'one_on_one', schedule_id: null },
      from,
      to,
      viewerTimezone: req.query.tz,
    });
  }
  res.json({ members: memberIds, freeByMember: grid });
}));

const resourceSchema = Joi.object({
  owner_type: Joi.string().valid('home'),
  owner_id: Joi.string(),
  name: Joi.string().trim().min(1).max(200).required(),
  resource_type: Joi.string().valid('room', 'vehicle', 'tool', 'charger', 'other').default('other'),
  photo_url: Joi.string().allow('', null).max(1000),
  who_can_book: Joi.string().valid('members', 'specific', 'guests').default('members'),
  max_duration_min: Joi.number().integer().min(5).allow(null),
  buffer_min: Joi.number().integer().min(0).default(0),
  requires_approval: Joi.boolean().default(false),
  available_hours: Joi.object().unknown(true).default({}),
});

router.get('/resources', withOwner('view'), asyncHandler(async (req, res) => {
  requireHome(req);
  const { data, error } = await supabaseAdmin.from('HomeResource').select('*').eq('home_id', req.scheduling.ownerId).eq('is_active', true);
  if (error) throw error;
  res.json({ resources: data || [] });
}));

router.post('/resources', withOwner('edit'), validate(resourceSchema), asyncHandler(async (req, res) => {
  requireHome(req);
  const body = { ...req.body };
  delete body.owner_type;
  delete body.owner_id;
  const { data, error } = await supabaseAdmin
    .from('HomeResource')
    .insert({ ...body, home_id: req.scheduling.ownerId, created_by: req.user.id })
    .select('*')
    .single();
  if (error) throw error;
  res.status(201).json({ resource: data });
}));

const resourcePatchSchema = Joi.object({
  owner_type: Joi.string().valid('home'),
  owner_id: Joi.string(),
  name: Joi.string().trim().min(1).max(200),
  resource_type: Joi.string().valid('room', 'vehicle', 'tool', 'charger', 'other'),
  photo_url: Joi.string().allow('', null).max(1000),
  who_can_book: Joi.string().valid('members', 'specific', 'guests'),
  max_duration_min: Joi.number().integer().min(5).allow(null),
  buffer_min: Joi.number().integer().min(0),
  requires_approval: Joi.boolean(),
  available_hours: Joi.object().unknown(true),
}).min(1);

router.put('/resources/:rid', withOwner('edit'), validate(resourcePatchSchema), asyncHandler(async (req, res) => {
  requireHome(req);
  const body = { ...req.body };
  delete body.owner_type;
  delete body.owner_id;
  const { data, error } = await supabaseAdmin
    .from('HomeResource')
    .update({ ...body, updated_at: new Date().toISOString() })
    .eq('id', req.params.rid)
    .eq('home_id', req.scheduling.ownerId)
    .select('*')
    .maybeSingle(); // .single() turned "no such resource in this home" into an opaque 500
  if (error) throw error;
  if (!data) return res.status(404).json({ error: 'RESOURCE_NOT_FOUND' });
  res.json({ resource: data });
}));

router.delete('/resources/:rid', withOwner('edit'), asyncHandler(async (req, res) => {
  requireHome(req);
  await supabaseAdmin.from('HomeResource').update({ is_active: false }).eq('id', req.params.rid).eq('home_id', req.scheduling.ownerId);
  res.json({ ok: true });
}));

const resourceBookSchema = Joi.object({
  owner_type: Joi.string().valid('home'),
  owner_id: Joi.string(),
  start_at: Joi.string().isoDate().required(),
  duration_min: Joi.number().integer().min(5).max(1440),
  name: Joi.string().max(200).allow('', null),
});

// Book a resource. withOwner('view') gates on an active home member (who_can_book='members').
// NOTE: 'specific'/'guests' policies are a follow-up; v1 allows active members.
router.post('/resources/:rid/book', withOwner('view'), validate(resourceBookSchema), asyncHandler(async (req, res) => {
  requireHome(req);
  const { data: resource } = await supabaseAdmin
    .from('HomeResource')
    .select('*')
    .eq('id', req.params.rid)
    .eq('home_id', req.scheduling.ownerId)
    .eq('is_active', true)
    .maybeSingle();
  if (!resource) return res.status(404).json({ error: 'RESOURCE_NOT_FOUND' });
  try {
    const booking = await bookingService.createResourceBooking({
      resource,
      startIso: req.body.start_at,
      durationMin: req.body.duration_min,
      booker: { id: req.user.id, name: req.body.name || null, email: req.user.email },
    });
    res.status(201).json({ booking });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
}));

// Schedule a vendor/guest visit. Modeled as a HomeCalendarEvent (event_type vendor/guest) so it
// lands on the household calendar and counts as busy in availability. who_is_home tags the members
// expected to be present (stored in assigned_to, which the engine treats as that member's busy).
const visitSchema = Joi.object({
  owner_type: Joi.string().valid('home'),
  owner_id: Joi.string(),
  visit_type: Joi.string().valid('vendor', 'guest').default('vendor'),
  title: Joi.string().trim().min(1).max(200).required(),
  description: Joi.string().allow('', null).max(2000),
  start_at: Joi.string().isoDate().required(),
  end_at: Joi.string().isoDate().required(),
  who_is_home: Joi.array().items(Joi.string().uuid()).default([]),
  location_notes: Joi.string().allow('', null).max(500),
});

router.post('/visits', withOwner('edit'), validate(visitSchema), asyncHandler(async (req, res) => {
  requireHome(req);
  const { start_at, end_at } = req.body;
  const spanMs = new Date(end_at).getTime() - new Date(start_at).getTime();
  if (spanMs <= 0) {
    return res.status(400).json({ error: 'BAD_RANGE', message: 'end_at must be after start_at.' });
  }
  if (spanMs > 30 * 24 * 60 * 60 * 1000) {
    return res.status(400).json({ error: 'BAD_RANGE', message: 'A visit cannot span more than 30 days.' });
  }
  let result;
  try {
    result = await homeRecordService.mutate({ homeId: req.scheduling.ownerId, actorId: req.user.id,
      kind: 'event', action: 'create', payload: {
      event_type: req.body.visit_type,
      title: req.body.title,
      description: req.body.description || null,
      start_at,
      end_at,
      location_notes: req.body.location_notes || null,
      assigned_to: req.body.who_is_home && req.body.who_is_home.length ? req.body.who_is_home : null,
    } });
  } catch (error) { return homeRecordService.sendError(res, error); }
  res.status(201).json({ visit: result.record });
}));

// ============================================================
// SCHEDULING NOTIFICATION PREFERENCES (per host user)
// ============================================================
router.get('/notification-preferences', asyncHandler(async (req, res) => {
  res.json({ prefs: await schedulingNotifyPrefs.getPrefs(req.user.id) });
}));

router.put('/notification-preferences', validate(Joi.object({ prefs: Joi.object().unknown(true).required() })), asyncHandler(async (req, res) => {
  const { data: existing, error: readError } = await supabaseAdmin
    .from('SchedulingNotificationPreference')
    .select('id')
    .eq('user_id', req.user.id)
    .maybeSingle();
  if (readError) throw new Error('Unable to load notification preferences. Please try again.', { cause: readError });
  if (existing) {
    const { error } = await supabaseAdmin
      .from('SchedulingNotificationPreference')
      .update({ prefs: req.body.prefs, updated_at: new Date().toISOString() })
      .eq('user_id', req.user.id);
    if (error) throw new Error('Unable to save notification preferences. Please try again.', { cause: error });
  } else {
    const { error } = await supabaseAdmin.from('SchedulingNotificationPreference').insert({ user_id: req.user.id, prefs: req.body.prefs });
    if (error) throw new Error('Unable to save notification preferences. Please try again.', { cause: error });
  }
  res.json({ prefs: await schedulingNotifyPrefs.getPrefs(req.user.id) });
}));

// ============================================================
// ONE-OFF / SINGLE-USE LINKS
// ============================================================
const oneOffSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  event_type_id: Joi.string().uuid().required(),
  // Explicit null = never expires (BookingToken.expires_at NULL; the public redemption
  // checks are already null-tolerant). Omitting the key keeps the 7-day default.
  expires_in_min: Joi.number().integer().min(5).max(525600).allow(null).default(10080),
  single_use: Joi.boolean().default(true),
  offered_slots: Joi.array()
    .items(Joi.object({ start: Joi.string().isoDate().required(), end: Joi.string().isoDate().required() }))
    .max(50),
});

router.post('/booking-page/one-off-links', requireSchedulingOn, withOwner('edit'), validate(oneOffSchema), asyncHandler(async (req, res) => {
  const et = await bookingService.getEventTypeById(req.body.event_type_id);
  if (!et || et.owner_type !== req.scheduling.ownerType || et.owner_id !== req.scheduling.ownerId) {
    return res.status(404).json({ error: 'EVENT_TYPE_NOT_FOUND' });
  }
  const { token, hash } = generateToken();
  const { data, error } = await supabaseAdmin
    .from('BookingToken')
    .insert({
      event_type_id: et.id,
      token_hash: hash,
      kind: 'one_off',
      single_use: req.body.single_use,
      expires_at: req.body.expires_in_min == null ? null : new Date(Date.now() + req.body.expires_in_min * 60 * 1000).toISOString(),
      offered_slots: req.body.offered_slots && req.body.offered_slots.length ? req.body.offered_slots : null,
    })
    .select('id, expires_at, single_use')
    .single();
  if (error) throw error;
  // Raw token returned once; the public flow is GET/POST /api/public/book/o/:token.
  res.status(201).json({ token, path: `/book/o/${token}`, expires_at: data.expires_at, single_use: data.single_use });
}));

// ============================================================
// WORKFLOWS (automations) — owner-scoped CRUD over SchedulingWorkflow
// ============================================================
const workflowSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  event_type_id: Joi.string().uuid().allow(null),
  name: Joi.string().trim().min(1).max(200).required(),
  trigger: Joi.string().valid('booking_created', 'cancelled', 'rescheduled', 'before_start', 'after_end').required(),
  offset_minutes: Joi.number().integer().min(0).max(525600).default(0),
  action: Joi.string().valid('email', 'push', 'in_app', 'sms').required(),
  message_template: Joi.string().allow('', null).max(5000),
  is_active: Joi.boolean().default(true),
});

router.get('/workflows', withOwner('view'), asyncHandler(async (req, res) => {
  const { data } = await supabaseAdmin.from('SchedulingWorkflow').select('*')
    .eq('owner_type', req.scheduling.ownerType).eq('owner_id', req.scheduling.ownerId).order('created_at', { ascending: false });
  res.json({ workflows: data || [] });
}));
// A workflow or package names only an event type of its own owner (none, or null to clear, is fine).
async function ownEventType(eventTypeId, ownerType, ownerId) {
  if (!eventTypeId) return true;
  const { data, error } = await supabaseAdmin.from('EventType').select('owner_type, owner_id').eq('id', eventTypeId).maybeSingle();
  if (error) throw error;
  return !!data && data.owner_type === ownerType && String(data.owner_id).toLowerCase() === String(ownerId).toLowerCase();
}
router.post('/workflows', withOwner('edit'), validate(workflowSchema), asyncHandler(async (req, res) => {
  const body = { ...req.body }; delete body.owner_type; delete body.owner_id;
  if (!(await ownEventType(body.event_type_id, req.scheduling.ownerType, req.scheduling.ownerId))) {
    return res.status(404).json({ error: 'EVENT_TYPE_NOT_FOUND' });
  }
  const { data, error } = await supabaseAdmin.from('SchedulingWorkflow').insert({ ...req.scheduling.oc, ...body }).select('*').single();
  if (error) throw error;
  res.status(201).json({ workflow: data });
}));
async function loadOwnedRow(req, table, level = 'edit') {
  const { data } = await supabaseAdmin.from(table).select('*').eq('id', req.params.id).maybeSingle();
  if (!data) { const e = new Error('Not found.'); e.statusCode = 404; throw e; }
  await assertCanManageOwner(data.owner_type, data.owner_id, req.user.id, level);
  return data;
}
// Partial-update schema. Deliberately NOT `workflowSchema.fork(...)`: fork only lifts
// `required()`, it keeps every `.default()` — so a body of `{is_active:false}` would be
// validated into `{is_active:false, offset_minutes:0}` and silently zero the trigger offset
// on every pause/resume. Same pattern as eventTypePatchSchema.
const workflowPatchSchema = Joi.object({
  event_type_id: Joi.string().uuid().allow(null),
  name: Joi.string().trim().min(1).max(200),
  trigger: Joi.string().valid('booking_created', 'cancelled', 'rescheduled', 'before_start', 'after_end'),
  offset_minutes: Joi.number().integer().min(0).max(525600),
  action: Joi.string().valid('email', 'push', 'in_app', 'sms'),
  message_template: Joi.string().allow('', null).max(5000),
  is_active: Joi.boolean(),
}).min(1);

router.put('/workflows/:id', validate(workflowPatchSchema), asyncHandler(async (req, res) => {
  const row = await loadOwnedRow(req, 'SchedulingWorkflow');
  const body = { ...req.body }; delete body.owner_type; delete body.owner_id;
  if (!(await ownEventType(body.event_type_id, row.owner_type, row.owner_id))) {
    return res.status(404).json({ error: 'EVENT_TYPE_NOT_FOUND' });
  }
  const { data, error } = await supabaseAdmin.from('SchedulingWorkflow').update({ ...body, updated_at: new Date().toISOString() }).eq('id', row.id).select('*').single();
  if (error) throw error;
  res.json({ workflow: data });
}));
router.delete('/workflows/:id', asyncHandler(async (req, res) => {
  const row = await loadOwnedRow(req, 'SchedulingWorkflow');
  await supabaseAdmin.from('SchedulingWorkflow').delete().eq('id', row.id);
  res.json({ ok: true });
}));

// ============================================================
// MESSAGE TEMPLATES — owner-scoped CRUD + preview
// ============================================================
const templateSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  name: Joi.string().trim().min(1).max(200).required(),
  channel: Joi.string().valid('email', 'push', 'in_app', 'sms').default('email'),
  subject: Joi.string().allow('', null).max(300),
  body: Joi.string().trim().min(1).max(5000).required(),
  is_active: Joi.boolean().default(true),
});
router.get('/message-templates', withOwner('view'), asyncHandler(async (req, res) => {
  const { data } = await supabaseAdmin.from('MessageTemplate').select('*')
    .eq('owner_type', req.scheduling.ownerType).eq('owner_id', req.scheduling.ownerId).order('created_at', { ascending: false });
  res.json({ templates: data || [] });
}));
router.post('/message-templates', withOwner('edit'), validate(templateSchema), asyncHandler(async (req, res) => {
  const body = { ...req.body }; delete body.owner_type; delete body.owner_id;
  const { data, error } = await supabaseAdmin.from('MessageTemplate').insert({ ...req.scheduling.oc, ...body, created_by: req.user.id }).select('*').single();
  if (error) throw error;
  res.status(201).json({ template: data });
}));
router.post('/message-templates/preview', validate(Joi.object({ subject: Joi.string().allow('', null), body: Joi.string().required(), variables: Joi.object().unknown(true).default({}) })), asyncHandler(async (req, res) => {
  const fill = (str) => String(str || '').replace(/\{\{?\s*([\w.]+)\s*\}?\}/g, (m, k) => (req.body.variables[k] != null ? String(req.body.variables[k]) : m));
  res.json({ subject: fill(req.body.subject), body: fill(req.body.body) });
}));
// Defaults-free partial update — see workflowPatchSchema for why fork() is wrong here
// (fork keeps defaults; `{subject:'x'}` would also flip channel back to 'email').
const templatePatchSchema = Joi.object({
  name: Joi.string().trim().min(1).max(200),
  channel: Joi.string().valid('email', 'push', 'in_app', 'sms'),
  subject: Joi.string().allow('', null).max(300),
  body: Joi.string().trim().min(1).max(5000),
  is_active: Joi.boolean(),
}).min(1);

router.put('/message-templates/:id', validate(templatePatchSchema), asyncHandler(async (req, res) => {
  const row = await loadOwnedRow(req, 'MessageTemplate');
  const body = { ...req.body }; delete body.owner_type; delete body.owner_id;
  const { data, error } = await supabaseAdmin.from('MessageTemplate').update({ ...body, updated_at: new Date().toISOString() }).eq('id', row.id).select('*').single();
  if (error) throw error;
  res.json({ template: data });
}));
router.delete('/message-templates/:id', asyncHandler(async (req, res) => {
  const row = await loadOwnedRow(req, 'MessageTemplate');
  await supabaseAdmin.from('MessageTemplate').delete().eq('id', row.id);
  res.json({ ok: true });
}));

// ============================================================
// INSIGHTS (no-show report + team performance; overall = /bookings/summary)
// ============================================================
router.get('/insights/no-shows', withOwner('view'), asyncHandler(async (req, res) => {
  const days = Math.min(parseInt(req.query.days, 10) || 90, 365);
  res.json(await bookingMetrics.getNoShowReport({ ownerType: req.scheduling.ownerType, ownerId: req.scheduling.ownerId, days }));
}));
router.get('/insights/team', withOwner('view'), asyncHandler(async (req, res) => {
  if (req.scheduling.ownerType !== 'business') return res.status(400).json({ error: 'BUSINESS_ONLY' });
  const days = Math.min(parseInt(req.query.days, 10) || 90, 365);
  res.json(await bookingMetrics.getTeamPerformance({ businessUserId: req.scheduling.ownerId, days }));
}));

// ============================================================
// INVOICES (reuse BusinessInvoice — business owner only). A business's team reads them with finance.view and sends
// them with finance.manage, as on its Money screens.
// ============================================================
// Keep pay-link secrets, checkout state and the visit's internal pricing record out of both invoice views.
function invoiceRow({
  pay_link_token: _token,
  checkout_payer_id: _payer,
  checkout_hold_until: _hold,
  crew_visit_terms: _terms,
  ...invoice
}) {
  return invoice;
}
// A quote's deposit (Wave C) is a step of accepting the quote: until it is paid it is no invoice, here as on the Money
// screens. Announced like one, it would reach the customer as a bill beside the quote they are deciding on.
const unpaidDeposit = (invoice) => invoice.quote_part === 'deposit' && !invoice.paid_at;
// A counter payment or a person's Pay that the payer started and left is nobody's invoice either, as on the Money
// screens (NOT_AN_UNPAID_COUNTER_ROW).
const unpaidCounterRow = (invoice) => ['counter_qr', 'person_pay'].includes(invoice.way_in) && !invoice.paid_at;
// A home on a street day (services/crewDay) is nobody's invoice until it is charged: its card hold is shown on the visit.
const unchargedVisit = (invoice) => Boolean(invoice.crew_day_booking_id) && !invoice.paid_at;
// A read that failed is an error, never "no invoices" or "no such invoice". An id that is no id (the database's 22P02)
// is no invoice.
const invoiceReadFailed = (error) => Object.assign(new Error(error.message || 'Invoice read failed'), { statusCode: 503, status: 503 });
const notAnId = (error) => error?.code === '22P02';
router.get('/invoices', withOwner('finance.view'), asyncHandler(async (req, res) => {
  if (req.scheduling.ownerType !== 'business') return res.json({ invoices: [] });
  // A check at a plan (Plans for the holidays B5) is on the plan's guest list, never an invoice here. It and the
  // counter rows are left out in the read, so they take no place among the 200.
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('business_user_id', req.scheduling.ownerId)
    .is('plan_post_id', null).or(NOT_AN_UNPAID_COUNTER_ROW).or('crew_day_booking_id.is.null,paid_at.not.is.null').order('created_at', { ascending: false }).limit(200);
  if (error) throw invoiceReadFailed(error);
  res.json({ invoices: (data || []).filter((invoice) => !invoice.plan_post_id && !unpaidDeposit(invoice)).map(invoiceRow) });
}));
router.get('/invoices/:id', withOwner('finance.view'), asyncHandler(async (req, res) => {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', req.params.id).maybeSingle();
  if (error && !notAnId(error)) throw invoiceReadFailed(error);
  if (!data || data.business_user_id !== req.scheduling.ownerId || data.plan_post_id || unpaidDeposit(data) || unpaidCounterRow(data) || unchargedVisit(data)) {
    return res.status(404).json({ error: 'NOT_FOUND' });
  }
  res.json({ invoice: invoiceRow(data) });
}));
const invoiceSendSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  client_request_id: Joi.string().uuid(),
});
/** Why an invoice can't be announced to its customer again, or null: only one sent to them by name that they still owe. */
function whyNotSendable(invoice) {
  if (invoice.status === 'paid') return 'This invoice is already paid.';
  if (invoice.status === 'void') return invoice.paid_at ? 'This invoice was refunded.' : 'This invoice was cancelled.';
  if (invoicePayments.wayOf(invoice) !== 'invoice') return 'This one is paid from its link. Copy the link and share that instead.';
  return ['sent', 'viewed', 'overdue'].includes(invoice.status) ? null : "This invoice can't be sent.";
}
router.post('/invoices/:id/send', validate(invoiceSendSchema), withOwner('finance.manage'), samePress, asyncHandler(async (req, res) => {
  const { data: inv, error: readError } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', req.params.id).maybeSingle();
  if (readError && !notAnId(readError)) throw invoiceReadFailed(readError);
  // A check at a plan (B5) is never sent as an invoice (it would deliver a bill to Mail).
  if (!inv || inv.business_user_id !== req.scheduling.ownerId || inv.plan_post_id || unpaidDeposit(inv) || unchargedVisit(inv)) return res.status(404).json({ error: 'NOT_FOUND' });
  const why = whyNotSendable(inv);
  if (why) return res.status(409).json({ error: 'INVOICE_NOT_SENDABLE', message: why });
  // Same rule as creating the invoice: someone who has blocked the business
  // (or whom it has blocked) can't be sent it, and a failed check refuses.
  if (inv.recipient_user_id) {
    let blocked;
    try {
      blocked = await isBlocked(inv.recipient_user_id, inv.business_user_id);
    } catch (err) {
      return res.status(503).json({ error: "Couldn't send the invoice right now. Please try again.", code: err.code });
    }
    if (blocked) return res.status(422).json({ error: 'Unable to send an invoice to this person.' });
  }
  // Notify the recipient in-app (no status mutation — avoid touching the gig invoice state machine).
  if (inv.recipient_user_id) {
    const currency = String(inv.currency || 'USD').toUpperCase();
    const amount = (inv.total_cents / 100).toFixed(2);
    // Nobody is told "sent" when the notice wasn't stored: pressing again sends it, once.
    try {
      await notificationService.createNotification({
        userId: inv.recipient_user_id, type: 'invoice_sent', title: 'You have a new invoice',
        body: currency === 'USD' ? `Invoice for $${amount}` : `Invoice for ${amount} ${currency}`, icon: '🧾',
        link: `/app/invoice/${inv.id}`, metadata: { invoice_id: inv.id }, context: 'personal', orThrow: true,
        // A retry of this send preserves the notice and its read state. A later
        // deliberate Resend has a fresh key; older clients retain their behavior.
        ...(req.body?.client_request_id ? {
          idempotencyKey: `invoice-send:${inv.id}:${inv.recipient_user_id}:${req.body.client_request_id.toLowerCase()}`,
        } : {}),
      });
    } catch (err) {
      logger.error('invoice_send.notice_not_stored', { invoiceId: inv.id, error: err.message });
      return res.status(503).json({ error: "The invoice wasn't sent. Please try again.", message: "The invoice wasn't sent. Please try again.", code: 'NOT_SENT' });
    }
    // The payer's bill in their Mail: one per invoice, so sending it again never delivers a second (SRV-7).
    // eslint-disable-next-line global-require
    await require('../services/invoiceBills').deliverBillSafe(inv);
  }
  res.json({ ok: true });
}));

// ============================================================
// PACKAGES (owner CRUD) + buy/credits/apply (customer)
// ============================================================
const packageSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  name: Joi.string().trim().min(1).max(200).required(),
  sessions_count: Joi.number().integer().min(1).max(1000).required(),
  price_cents: Joi.number().integer().min(0).default(0),
  currency: usdOnly.default('USD'),
  event_type_id: Joi.string().uuid().allow(null),
  is_active: Joi.boolean().default(true),
  // A client key for the create (not the patch): a retry answers with the package the first attempt made.
  client_request_id: Joi.string().uuid().allow(null),
});
router.get('/packages', withOwner('view'), asyncHandler(async (req, res) => {
  const { data } = await supabaseAdmin.from('BookingPackage').select('*')
    .eq('owner_type', req.scheduling.ownerType).eq('owner_id', req.scheduling.ownerId).order('created_at', { ascending: false });
  // `sold_count` = packs actually sold: free ones, and paid ones whose payment was captured (Wave A). A paid checkout
  // makes its credit when its payment intent is made, so a checkout nobody finished, or one refunded in full, is not
  // a sale. The hold is captured as soon as it is placed (packageService), so captured is what "sold" means.
  const ids = (data || []).map((p) => p.id);
  const { data: credits } = ids.length
    ? await supabaseAdmin.from('PackageCredit').select('package_id, payment_id, Payment:payment_id ( payment_status )').in('package_id', ids)
    : { data: [] };
  const sold = new Map();
  for (const c of credits || []) {
    const counts = !c.payment_id || [...packages.CAPTURED_PAYMENT_STATES, 'refunded_partial'].includes(c.Payment?.payment_status);
    if (counts) sold.set(c.package_id, (sold.get(c.package_id) || 0) + 1);
  }
  const rows = (data || []).map((pkg) => ({ ...pkg, sold_count: sold.get(pkg.id) || 0 }));
  res.json({ packages: rows });
}));
router.post('/packages', withOwner('catalog'), validate(packageSchema), asyncHandler(async (req, res) => {
  const body = { ...req.body }; delete body.owner_type; delete body.owner_id; delete body.client_request_id;
  if (!(await ownEventType(body.event_type_id, req.scheduling.ownerType, req.scheduling.ownerId))) {
    return res.status(404).json({ error: 'EVENT_TYPE_NOT_FOUND' });
  }
  // The same client_request_id maps to one package id (scoped to the owner and the sender), so a retry or a silent
  // re-send answers with the package the first attempt made; the primary key settles a race.
  const { ownerType, ownerId } = req.scheduling; const key = req.body.client_request_id;
  const id = key ? createHash('sha256')
    .update(`pantopus:booking-package:v1:${ownerType}:${String(ownerId).toLowerCase()}:${req.user.id.toLowerCase()}:${key.toLowerCase()}`)
    .digest('hex').slice(0, 32) : null;
  const read = async () => { const { data, error } = await supabaseAdmin.from('BookingPackage').select('*').eq('id', id).maybeSingle(); if (error) throw error; return data; };
  const answer = (pkg) => (pkg.name === body.name && pkg.sessions_count === body.sessions_count && pkg.price_cents === body.price_cents
    ? res.status(201).json({ package: pkg })
    : res.status(409).json({ error: 'This request was already used for a different package.', code: 'PACKAGE_REQUEST_REUSED' }));
  const existing = id ? await read() : null;
  if (existing) return answer(existing);
  const { data, error } = await (id
    ? supabaseAdmin.from('BookingPackage').upsert({ ...req.scheduling.oc, ...body, id }, { onConflict: 'id', ignoreDuplicates: true })
    : supabaseAdmin.from('BookingPackage').insert({ ...req.scheduling.oc, ...body })).select('*').maybeSingle();
  if (error) throw error;
  if (data) return res.status(201).json({ package: data });
  const raced = await read(); // a concurrent retry of the same create inserted it first
  if (!raced) throw new Error('Package create returned no row');
  return answer(raced);
}));
// Defaults-free partial update — see workflowPatchSchema for why fork() is wrong here.
// With fork, restoring an archived package (`{is_active:true}`) also validated in
// `price_cents:0` + `currency:'USD'` and wiped the package's real price.
const packagePatchSchema = Joi.object({
  name: Joi.string().trim().min(1).max(200),
  sessions_count: Joi.number().integer().min(1).max(1000),
  price_cents: Joi.number().integer().min(0),
  currency: usdOnly,
  event_type_id: Joi.string().uuid().allow(null),
  is_active: Joi.boolean(),
}).min(1);

router.put('/packages/:id', validate(packagePatchSchema), asyncHandler(async (req, res) => {
  const row = await loadOwnedRow(req, 'BookingPackage', 'catalog');
  const body = { ...req.body }; delete body.owner_type; delete body.owner_id;
  if (!(await ownEventType(body.event_type_id, row.owner_type, row.owner_id))) {
    return res.status(404).json({ error: 'EVENT_TYPE_NOT_FOUND' });
  }
  const { data, error } = await supabaseAdmin.from('BookingPackage').update({ ...body, updated_at: new Date().toISOString() }).eq('id', row.id).select('*').single();
  if (error) throw error;
  res.json({ package: data });
}));
router.delete('/packages/:id', asyncHandler(async (req, res) => {
  const row = await loadOwnedRow(req, 'BookingPackage', 'catalog');
  await supabaseAdmin.from('BookingPackage').update({ is_active: false }).eq('id', row.id);
  res.json({ ok: true });
}));
// Customer buys a package (authed; not owner-gated). A retry with the same
// client_request_id answers with the first attempt's credit instead of granting another.
const buyPackageSchema = Joi.object({
  client_request_id: Joi.string().uuid(),
  // How the buyer found it: the business's own package link (default) or Pantopus's directory.
  way_in: Joi.string().valid('package_link', 'directory'),
  // The price they were shown; another one now answers 409 PRICE_CHANGED and charges nothing.
  expected_price_cents: Joi.number().integer().min(0),
  // Without an account: where the receipt goes, and who it is from.
  guest_email: Joi.string().max(320),
  guest_name: Joi.string().trim().max(200).allow('', null),
});
/** A guest's credit as its buyer may read it. */
const guestCredit = (credit) => ({ id: credit.id, package_id: credit.package_id, total: credit.total, remaining: credit.remaining });
router.post('/packages/:id/buy', guestCheckout.guestStartLimiter, validate(buyPackageSchema), asyncHandler(async (req, res) => {
  const { data: pkg } = await supabaseAdmin.from('BookingPackage').select('*').eq('id', req.params.id).eq('is_active', true).maybeSingle();
  // A draft or closed business sells nothing (as its booking page takes no bookings).
  if (!pkg || (pkg.owner_type === 'business' && await isUnpublishedBusiness(pkg.owner_id))) {
    return res.status(404).json({ error: 'PACKAGE_NOT_FOUND' });
  }
  let guest = null;
  let receipt = null;
  if (!req.user) {
    try {
      guest = guestCheckout.guestFrom(req.body);
      receipt = await guestCheckout.receiptTokenFor('package', pkg.id, guest.requestId);
    } catch (err) {
      if (!err.statusCode) throw err;
      return res.status(err.statusCode).json({ error: err.code, message: err.message, ...(err.field ? { field: err.field } : {}) });
    }
  }
  const result = await packages.purchasePackage({ pkg, buyerUserId: req.user?.id || null, clientRequestId: guest?.requestId || req.body?.client_request_id,
    wayIn: req.body?.way_in || null, guest: guest ? guestCheckout.guestPayer(guest, receipt).guest : null,
    expectedPriceCents: req.body?.expected_price_cents ?? null });
  if (!result.success) {
    const status = result.status || (result.error === 'BUSINESS_CANNOT_RECEIVE' ? 409 : 400);
    return res.status(status).json({ error: result.error, message: result.message, ...(result.price_cents === undefined ? {} : { price_cents: result.price_cents }) });
  }
  if (guest) return res.status(201).json({ credit: guestCredit(result.credit), clientSecret: result.clientSecret || null, guest_receipt_token: receipt.token });
  res.status(201).json({ credit: result.credit, clientSecret: result.clientSecret || null });
}));
// The buyer's payment sheet closed: the pack is paid once Stripe says its hold was placed (captured here, or by the
// webhook). Only a captured payment lets a session be used.
router.post('/packages/credits/:creditId/confirm', guestCheckout.guestTokenLimiter, asyncHandler(async (req, res) => {
  if (!/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(String(req.params.creditId))
    && !/^[0-9a-f]{32}$/i.test(String(req.params.creditId))) return res.status(404).json({ error: 'CREDIT_NOT_FOUND' });
  let result;
  try {
    result = await packages.confirmPurchase({ creditId: req.params.creditId, buyerUserId: req.user?.id || null, guestToken: req.body?.guest_receipt_token });
  } catch (err) {
    logger.warn('[scheduling] package confirm failed', { creditId: req.params.creditId, error: err.message });
    return res.status(503).json({ error: 'PAYMENT_CHECK_FAILED', message: "We couldn't confirm this payment yet. Please try again in a moment." });
  }
  if (!result.success) return res.status(404).json({ error: result.error });
  if (!result.paid) {
    return res.status(409).json({ error: 'PAYMENT_NOT_COMPLETE', message: "This payment hasn't gone through yet.", payment_status: result.payment_status });
  }
  if (!req.user) return res.json({ credit: guestCredit(result.credit), paid: true, ...guestCheckout.claimTokenFor({ kind: 'package', row: result.credit }) });
  res.json({ credit: result.credit, paid: true });
}));
// Customer's remaining paid (or free) credits — excludes abandoned unpaid checkouts and refunded/disputed packs.
router.get('/my-packages', asyncHandler(async (req, res) => {
  const { data } = await supabaseAdmin.from('PackageCredit')
    .select('*, BookingPackage:package_id ( name, sessions_count, owner_type, owner_id, event_type_id ), Payment:payment_id ( payment_status, refunded_amount, dispute_id, dispute_status, metadata )')
    .eq('buyer_user_id', req.user.id).order('purchased_at', { ascending: false });
  // Checked together: a recent unpaid checkout costs one Stripe read, and several must not queue behind each other.
  const shown = await Promise.all((data || []).map(async (row) => {
    const { Payment: payment, ...credit } = row;
    if (!credit.payment_id) return credit;
    if (payment && !payment.dispute_id && !(payment.refunded_amount > 0)
      && packages.PAID_PAYMENT_STATES.includes(payment.payment_status)) {
      return credit;
    }
    // A pack the business refunded in part keeps its unused sessions (the refund took back the ones it paid for).
    if (payment && packages.paymentCoversCredit(payment)) return credit;
    // Reconcile recent pending checkouts in case the buyer opened My Packages before the Stripe webhook arrived.
    if (payment && packages.OWED_PAYMENT_STATES.includes(payment.payment_status)) {
      const purchasedMs = Date.parse(credit.purchased_at || '');
      if (Number.isFinite(purchasedMs) && Date.now() - purchasedMs < 15 * 60 * 1000) {
        const check = await packages.verifyCreditPayment(credit);
        if (check.paid) return credit;
      }
    }
    return null;
  }));
  res.json({ credits: await packages.describeCredits(shown.filter(Boolean)) });
}));

// A person's own business day. Even a manager cannot ask for someone else's.
const dayQuery = Joi.object({
  owner_type: Joi.string().valid('business').required(),
  owner_id: Joi.string().uuid().required(),
  visit_id: Joi.string().uuid(),
  date: Joi.string().length(10).required(),
  tz: Joi.string().max(128).pattern(/^[A-Za-z]/).required(),
});

// Resolve one stop on demand. A business admin looking at their own day
// follows the same assignment and end-time checks as any other worker.
async function dayDestination(visit, businessId, workerId, stillOnTeam) {
  const read = () => supabaseAdmin.from('Booking')
    .select('id, owner_type, owner_id, host_user_id, cohost_of_booking_id, event_type_id, location_mode, location_detail')
    .eq('owner_type', 'business').eq('owner_id', businessId).eq('status', 'confirmed')
    .eq('start_at', visit.start_at).eq('end_at', visit.end_at);
  const { data, error } = await read().eq('id', visit.id).is('cohost_of_booking_id', null).maybeSingle();
  if (error) throw error;
  const places = data && await describeBookings([data], { viewer: 'business' });
  // Resolve the primary and shadow together after the location lookup. A
  // cancellation, changed time or lost assignment retires the old stop.
  const [allowed, current] = await Promise.all([
    stillOnTeam(), read().or(`id.eq.${visit.id},cohost_of_booking_id.eq.${visit.id}`),
  ]);
  if (!allowed) throw Object.assign(new Error('Forbidden'), { statusCode: 403, code: 'FORBIDDEN' });
  if (current.error) throw current.error;
  const primary = current.data.find((row) => row.id === visit.id && !row.cohost_of_booking_id);
  if (!data || !primary || data.event_type_id !== primary.event_type_id ||
      data.location_mode !== primary.location_mode || data.location_detail !== primary.location_detail ||
      !current.data.some((row) => row.host_user_id === workerId && row.event_type_id === primary.event_type_id)) return null;
  return places.get(visit.id)?.where_text || null;
}

router.get('/my-day', withOwner('view'), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { ownerType, ownerId } = req.scheduling;
  if (ownerType !== 'business' || Object.keys(req.body || {}).length || dayQuery.validate(req.query).error) {
    return res.status(400).json({ error: 'BAD_DAY' });
  }
  const businessId = ownerId.toLowerCase();
  const workerId = req.user.id;
  const membership = () => getActiveMembership(businessId, workerId, { throwOnError: true });
  const seat = businessId !== workerId && await membership();
  if (!seat?.id || getRoleRank(seat.role_base) < getRoleRank('staff')) {
    return res.status(403).json({ error: 'FORBIDDEN' });
  }
  const stillOnTeam = async () => {
    const current = await membership();
    return current?.id === seat.id && current.role_base === seat.role_base;
  };
  const { date, tz } = req.query;
  // A summary is optional. Never give the reader a stop, branch, or worker
  // from the request. Read the manual calendar last so it wins any race.
  let brief = null;
  if (!req.query.visit_id && typeof availabilityService.dayBrief === 'function') {
    try {
      const { readWorkerDay } = require('../services/ai/readToolsSchedule');
      brief = await readWorkerDay?.({
        userId: workerId, businessId, membershipId: seat.id, role: seat.role_base, purpose: 'my_day',
      }, { date, tz });
    } catch {
      // The independently authorized calendar remains available.
    }
  }
  const day = await availabilityService.myDay({ businessId, workerId, date, tz });
  if (!day) return res.status(400).json({ error: 'BAD_DAY' });
  const visit = day.visits.find((v) => v.id === req.query.visit_id?.toLowerCase());
  if (visit && Date.parse(visit.end_at) > Date.now()) {
    const where = await dayDestination(visit, businessId, workerId, stillOnTeam);
    if (where && Date.parse(visit.end_at) > Date.now()) visit.where_text = where;
  } else if (!(await stillOnTeam())) {
    return res.status(403).json({ error: 'FORBIDDEN' });
  }
  if (brief) {
    const current = availabilityService.dayBrief(day, Date.now());
    if (current && isDeepStrictEqual(brief, current)) day.brief = current;
  }
  res.json(day);
}));

// ============================================================
// MY BOOKINGS (invitee/customer list across owners)
// ============================================================

router.get('/my-bookings', asyncHandler(async (req, res) => {
  res.json({ bookings: await myBookings.listMine(req.user) });
}));

// A waitlist place belongs to the account recorded at join. Never infer it from
// an email address, an overlapping request, or membership of the host business.
router.get('/my-waitlist', requireSchedulingOn, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const now = new Date().toISOString();
  const entries = await readAllRows((from, to) => supabaseAdmin.from('SchedulingWaitlist')
    .select('id, owner_id, desired_from, desired_to, created_at, requested_public_host_id, requested_duration_min, '
      + 'event:EventType!event_type_id(id, owner_id, owner_type, name, assignment_mode, visibility, is_active, '
      + 'page:BookingPage!page_id(owner_id, owner_type, is_live))', { count: 'exact' })
    .eq('invitee_user_id', req.user.id).eq('owner_type', 'business')
    .eq('status', 'waiting').is('notified_at', null)
    .or(`desired_to.is.null,desired_to.gt.${now}`)
    .order('created_at').order('id').range(from, to));

  // Keep withdrawal available after delisting without showing an unpublished name.
  const published = await readByIds(entries.map(e => e.owner_id), ids => supabaseAdmin.from('BusinessProfile')
    .select('business_user_id').eq('is_published', true).in('business_user_id', ids));
  const names = await readByIds(published.map(p => p.business_user_id), ids => supabaseAdmin.from('User')
    .select('id, name').eq('account_type', 'business').in('id', ids));
  const businesses = new Map(names.map(row => [row.id, row.name]));
  // A delisted service, a removed worker or an unreadable roster never turns a
  // named request into "anyone". Keep the withdrawal available without a name.
  // Resolve each service and provider once, in order, even across repeated requests.
  const rosters = new Map();
  const providers = new Map();
  async function publicName(event, requested) {
    const key = event.id + ':' + requested;
    if (!providers.has(key)) {
      let name = null;
      if (!rosters.has(event.id)) rosters.set(event.id, await hostChoices(event).catch(() => []));
      const person = rosters.get(event.id).find(({ view }) => view.id === requested);
      if (person) {
        try {
          await bookingService.assertMayBook(event, req.user, person.userId);
          name = person.view.name;
        } catch {
          // Do not disclose a block or prevent the customer from leaving.
        }
      }
      providers.set(key, name);
    }
    return providers.get(key);
  }
  const waitlist = [];
  for (const entry of entries) {
    const { id, owner_id, created_at, desired_from, desired_to, event } = entry;
    const page = event?.page;
    const visible = businesses.has(owner_id) && event?.owner_type === 'business' && event.owner_id === owner_id
      && event.is_active && event.visibility === 'public' && page?.owner_type === 'business' && page.owner_id === owner_id && page.is_live;
    const request = entry.requested_public_host_id;
    waitlist.push({
      id, desired_from, desired_to, created_at,
      service_name: visible ? event.name : null,
      business_name: visible ? businesses.get(owner_id) : null,
      ...(request ? { provider_request: {
        name: visible ? await publicName(event, request) : null,
        duration_min: entry.requested_duration_min,
      } } : {}),
    });
  }
  res.json({ waitlist });
}));

// A pending booking can suspend a previous offer in this chain. A confirmed
// one permanently ends the request. Match the resolved provider on every read.
async function providerRequestOpen(entryId, providerId) {
  const { data, error } = await supabaseAdmin.rpc('provider_waitlist_open', {
    p_entry_id: entryId, p_provider: providerId,
  });
  if (error) throw error;
  if (typeof data !== 'boolean') throw new Error('Could not confirm the waitlist request');
  return data;
}

// A forwarded public opening is never consent to another waitlist request.
// Only the recipient can see their own original deadline or ask to stay.
const offerReceipt = Joi.object({
  expected_actor_id: Joi.string().uuid().required(),
  event_type_id: Joi.string().uuid().required(),
  requested_host_id: Joi.string().uuid().required(),
  start_at: Joi.string().isoDate().required(),
  duration_min: Joi.number().integer().min(5).max(1440).required(),
  terms_revision: Joi.string().hex().length(64).required(),
}).strict();

const answerWaitlistOffer = stay => asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const missing = () => res.status(404).json({ error: 'NOT_FOUND' });
  const changed = () => res.status(409).json({ error: 'WAITLIST_CHANGED', message: 'Check your current waitlists in My bookings.' });
  if (offerReceipt.validate(req.body || {}).error) return res.status(400).json({ error: 'BAD_OPENING' });
  const terms = req.body;
  const customer = req.user.id;
  if (terms.expected_actor_id !== customer) return missing();

  const { data: entry, error } = await supabaseAdmin.from('SchedulingWaitlist')
    .select('id,owner_id,desired_from,desired_to,reviewed_terms_revision')
    .eq('invitee_user_id', customer).eq('event_type_id', terms.event_type_id).eq('owner_type', 'business')
    .eq('requested_public_host_id', terms.requested_host_id).eq('requested_duration_min', terms.duration_min)
    .eq('offered_start_at', terms.start_at).eq('status', 'promoted').not('notified_at', 'is', null).maybeSingle();
  if (error) throw error;
  if (!entry) return missing();
  if (entry.reviewed_terms_revision !== terms.terms_revision
    || Date.now() + terms.duration_min * 60000 > Date.parse(entry.desired_to)) return changed();

  const { data: et, error: serviceError } = await readEventType(terms.event_type_id);
  if (serviceError) throw serviceError;
  if (!et?.is_active || et.owner_type !== 'business' || et.owner_id !== entry.owner_id || isVisitType(et)
    || et.visibility !== 'public' || await isUnpublishedBusiness(et.owner_id)
    || (await publicEventType(et, true)).terms_revision !== terms.terms_revision) return changed();
  const { data: live, error: pageError } = await supabaseAdmin.from('BookingPage').select('id')
    .eq('id', et.page_id).eq('owner_type', 'business').eq('owner_id', et.owner_id)
    .eq('is_live', true).eq('is_paused', false).maybeSingle();
  if (pageError) throw pageError;
  if (!live) return changed();

  let provider;
  try {
    provider = await chosenHost(et, terms.requested_host_id);
    await bookingService.assertMayBook(et, req.user, provider.userId);
    await bookingService.assertWaitlistInvitee(et, { user_id: customer });
  } catch (err) {
    if (['HOST_NOT_OFFERED', 'UNABLE_TO_BOOK', 'PER_BOOKER_CAP_REACHED', 'TOO_MANY_BOOKINGS_FOR_EMAIL'].includes(err.code)) {
      return changed();
    }
    throw err;
  }

  if (!stay) {
    if (!await providerRequestOpen(entry.id, provider.userId)) return changed();
    const { data: booked, error: bookingError } = await supabaseAdmin.from('Booking').select('id')
      .eq('event_type_id', et.id).eq('invitee_user_id', customer).eq('start_at', terms.start_at)
      .in('status', ['pending', 'confirmed']).is('cohost_of_booking_id', null).limit(1).maybeSingle();
    if (bookingError) throw bookingError;
    if (booked) return changed();
    const { data: prior, error: priorError } = await supabaseAdmin.from('SchedulingWaitlist')
      .select('status').eq('continued_from_id', entry.id).eq('invitee_user_id', customer).maybeSingle();
    if (priorError) throw priorError;
    if (prior && prior.status !== 'waiting') return changed();
    return res.json({ waiting: Boolean(prior), desired_from: entry.desired_from, desired_to: entry.desired_to });
  }

  const result = await supabaseAdmin.rpc('continue_provider_waitlist', {
    p_entry_id: entry.id, p_customer: customer, p_public_host: terms.requested_host_id,
    p_provider: provider.userId, p_start_at: terms.start_at, p_terms_revision: terms.terms_revision, p_service: et,
  });
  if (result.error) return res.status(503).json({ error: 'WAITLIST_UNCONFIRMED', message: 'Check your waitlists in My bookings.' });
  if (!result.data) return changed();
  res.json({ waiting: true, desired_from: entry.desired_from, desired_to: entry.desired_to });
});

router.post('/my-waitlist/opening', requireSchedulingOn, answerWaitlistOffer(false));
router.post('/my-waitlist/opening/stay', requireSchedulingOn, answerWaitlistOffer(true));

router.post('/my-waitlist/:id/leave', requireSchedulingOn, forgetPresses, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const missing = () => res.status(404).json({ error: 'NOT_FOUND', message: 'We couldn’t find that waitlist request.' });
  if (Joi.string().uuid().validate(req.params.id).error) return missing();
  if (Object.keys(req.body || {}).length) return res.status(400).json({ error: 'BAD_REQUEST' });
  const mine = query => query.eq('id', req.params.id).eq('invitee_user_id', req.user.id).eq('owner_type', 'business');
  const unavailable = () => res.status(503).json({
    error: 'WAITLIST_UNCONFIRMED', message: 'We couldn’t confirm whether you left. Check your waitlist again.',
  });
  // Promotion and withdrawal compete for the same waiting row. A notice already
  // claimed may still arrive. Never promise it has been recalled or cancel a visit.
  const change = await mine(supabaseAdmin.from('SchedulingWaitlist').update({ status: 'cancelled' }))
    .eq('status', 'waiting').is('notified_at', null).select('id, status').maybeSingle();
  if (!change.error && change.data) return res.json({ waitlist: change.data });

  // A previous request or a lost reply may already have removed this exact place.
  const current = await mine(supabaseAdmin.from('SchedulingWaitlist').select('id, status, notified_at')).maybeSingle();
  if (current.error) return unavailable();
  if (!current.data) return missing();
  const { id, status, notified_at } = current.data;
  if (status === 'cancelled' && !notified_at) return res.json({ waitlist: { id, status } });
  if (status === 'waiting' && !notified_at) return unavailable();
  return res.status(409).json({
    error: 'WAITLIST_CHANGED', message: 'An opening notice may already be on its way. Check your waitlist again.',
  });
}));

// Opens one of them on this device: its manage link. Someone else's booking and none at all are answered the same.
router.post('/my-bookings/:id/manage', requireSchedulingOn, asyncHandler(async (req, res) => {
  const manageToken = await bookingService.manageTokenFor(req.params.id, req.user);
  if (!manageToken) return res.status(404).json({ error: 'NOT_FOUND', message: "We couldn't find that booking." });
  res.json({ manageToken });
}));

// Read only: the customer's own cancelled visit, never an invitation or a reservation.
router.get('/my-bookings/:id/same-provider', requireSchedulingOn, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.params.homeId || Joi.string().uuid().validate(req.params.id).error) return res.json({ option: null });
  const option = await bookingService.sameProviderFor(req.user.id, req.params.id);
  res.json({ option });
}));

// Their yes or no to the new time the business suggested (14-ordering-contract.md, section 9). Every answer carries the
// booking as it stands, a refusal too.
router.post('/my-bookings/:id/new-time', requireSchedulingOn, validate(Joi.object({ start_at: Joi.string().isoDate().required(), accept: Joi.boolean().required() })), asyncHandler(async (req, res) => {
  try {
    await require('../services/scheduling/newTime').answer(req.user, req.params.id, { startAt: req.body.start_at, accept: req.body.accept });
  } catch (err) {
    if (!err.statusCode) throw err;
    const booking = err.statusCode === 404 ? null : await myBookings.oneOfMine(req.user, req.params.id).catch(() => null);
    return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message, ...(booking ? { booking } : {}) });
  }
  res.json({ booking: await myBookings.oneOfMine(req.user, req.params.id) });
}));

// ============================================================
// BOOKING extras: nudge, propose-reschedule, apply-credit, recurring
// ============================================================
// A note about a booking. The host's own words reach only an invitee who is a member, in the app; an invitee known only
// by an email address gets fixed wording. At most three notes a day for one booking (bookingNudgeLimiter).
const loadBookingToEdit = asyncHandler(async (req, _res, next) => {
  req.booking = await loadOwnedBooking(req, 'edit');
  next();
});
// Who may send one is checked before it is counted: a refused try never uses up the booking's notes, and neither does the same
// request again. Optional, so older apps are served as before: `client_request_id` (the same one sends nothing twice) and
// `reviewed`, what the sender's screen showed (moved, handed over or called off since: 409 BOOKING_CHANGED, nothing sent).
const noteSchema = Joi.object({
  message: Joi.string().max(1000).allow('', null),
  client_request_id: Joi.string().uuid(),
  reviewed: reviewedSchema,
});
/** Counts a note. False when the day's are used up, which the limiter has answered by then. */
const countNote = (req, res) => new Promise((resolve, reject) => {
  res.once('close', () => resolve(false));
  bookingNudgeLimiter(req, res, (err) => (err ? reject(err) : resolve(true)));
});
router.post('/bookings/:id/nudge', requireSchedulingOn, samePress, validate(noteSchema), loadBookingToEdit, asyncHandler(async (req, res) => {
  const { booking } = req;
  const { message, client_request_id: key, reviewed } = req.body;
  const note = key ? await claimNote(booking, key, message) : {};
  if (note.sent) return res.json({ ok: true });
  if (note.different) return res.status(409).json({ error: 'REQUEST_REUSED', message: 'This note was already sent with other words. Close it and write a new one.' });
  if (note.busy) return res.status(409).json({ error: 'NOTE_ON_ITS_WAY', message: 'This note is still being sent. Try again in a moment.' });
  let done = false;
  try {
    bookingService.assertReviewed(booking, reviewed);
    await bookingService.assertNoBlock(booking, booking.invitee_user_id, "You can't message this person.", req.user.id);
    if (!(await countNote(req, res))) return undefined;
    await sendNote(booking, message, key);
    done = true;
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code, message: err.message });
    if (!key) throw err;
    logger.error('[scheduling] a note was not sent', { bookingId: booking.id, error: err.message });
    return res.status(503).json({ error: 'NOTE_NOT_SENT', message: 'Your note wasn’t sent. Please try again.' });
  } finally {
    if (note.claimed) await (done ? noteSent : letNoteGo)(note.claimed);
  }
  return res.json({ ok: true });
}));
router.post('/bookings/:id/propose-reschedule', sameMoment, validate(Joi.object({ start_at: Joi.string().isoDate().required(), host_user_id: Joi.string().uuid(), reviewed: reviewedSchema })), asyncHandler((req, res) => lifecycleHandler(req, res, (b) => bookingService.proposeReschedule(b.id, req.user.id, req.body.start_at, req.body.host_user_id, { reviewed: req.body.reviewed }))));
// Customer applies a package credit to their own booking (not owner-gated).
router.post('/bookings/:id/apply-credit', validate(Joi.object({ credit_id: Joi.string().uuid().required() })), asyncHandler(async (req, res) => {
  const { data: booking } = await supabaseAdmin
    .from('Booking')
    .select('id, invitee_user_id, payment_id, balance_invoice_id, package_credit_id, event_type_id, owner_type, owner_id, status, policy_snapshot')
    .eq('id', req.params.id)
    .maybeSingle();
  if (!booking) return res.status(404).json({ error: 'NOT_FOUND' });
  if (booking.invitee_user_id !== req.user.id) return res.status(403).json({ error: 'NOT_YOUR_BOOKING' });
  if (booking.package_credit_id) return res.status(409).json({ error: 'ALREADY_APPLIED' });
  if (booking.payment_id) return res.status(409).json({ error: 'ALREADY_PAID', message: 'This booking is already being paid for.' });
  if (!['pending', 'confirmed'].includes(booking.status)) return res.status(409).json({ error: 'BAD_STATE', message: 'This booking can no longer take a credit.' });
  // One visit is paid once: with a session, through its quote, or with its bill. One that costs nothing takes none.
  if (booking.policy_snapshot?.quote_id) return res.status(409).json({ error: 'PAID_BY_QUOTE', message: 'This visit is paid through its quote.' });
  if (!(priceOf(booking) > 0)) return res.status(422).json({ error: 'CREDIT_NOT_NEEDED', message: "There's nothing to pay for this, so your package keeps its session." });
  const bill = await standingBill(booking);
  if (bill?.status === 'paid') return res.status(409).json({ error: 'ALREADY_PAID', message: 'This visit is already paid for.' });
  if (bill) return res.status(409).json({ error: 'ALREADY_BILLED', message: 'There is a bill for this visit already. To use a session instead, ask the business to cancel the bill first.' });
  const refusal = await packages.creditRefusal({ creditId: req.body.credit_id, userId: req.user.id, target: booking });
  if (refusal) return res.status(refusal.status).json({ error: refusal.error, message: refusal.message });
  const result = await packages.redeemForBooking({ bookingId: booking.id, creditId: req.body.credit_id, userId: req.user.id, oldBillId: booking.balance_invoice_id });
  if (!result.success) return res.status(409).json({ error: result.error, message: result.message });
  res.json({ ok: true, remaining: result.remaining });
}));
const recurringSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  event_type_id: Joi.string().uuid().required(),
  sessions: Joi.array().items(Joi.string().isoDate()).min(1).max(52).required(),
  client_request_id: Joi.string().uuid(),
  invitee_name: Joi.string().max(200).allow('', null),
  invitee_email: Joi.string().email().max(320).allow('', null),
  invitee_phone: Joi.string().max(40).allow('', null), // as for one booking: with no email, it decides whether the account comes along
  invitee_timezone: Joi.string().max(64).allow('', null),
  address: Joi.string().allow('', null), // as for one booking
  from_booking_id: Joi.string().uuid().allow(null),
});
router.post('/bookings/recurring', withOwner('edit'), samePress, forgetPresses, validate(recurringSchema), asyncHandler(async (req, res) => {
  const et = await bookingService.getEventTypeById(req.body.event_type_id);
  if (!et || et.owner_type !== req.scheduling.ownerType || et.owner_id !== req.scheduling.ownerId) return res.status(404).json({ error: 'EVENT_TYPE_NOT_FOUND' });
  try {
    const account = await bookingService.accountToRebook(et, {
      fromBookingId: req.body.from_booking_id, email: req.body.invitee_email, name: req.body.invitee_name, phone: req.body.invitee_phone, actorId: req.user.id,
    });
    await bookingService.assertMayBookFor(et, req.body.invitee_email, req.user.id);
    const result = await bookingService.createRecurringBookings({
      eventType: bookedByHand(et), sessions: req.body.sessions,
      clientRequestId: req.body.client_request_id,
      invitee: {
        user_id: account, name: req.body.invitee_name, email: req.body.invitee_email ? normalizeEmail(req.body.invitee_email) : null,
        phone: req.body.invitee_phone, timezone: req.body.invitee_timezone,
      },
      createdVia: 'manual', actorUserId: req.user.id, address: customerAddress(et, req.body.address, { required: false }),
    });
    res.status(201).json(result);
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
}));

// ============================================================
// PAYMENTS STATUS + CONNECTED CALENDARS (read; OAuth sync deferred)
// ============================================================
// Only whether payouts are set up, open to every member: the event type price fields and the package list's payouts
// notice depend on it, and a business's editors set prices without finance access.
router.get('/payments/status', withOwner('view'), asyncHandler(async (req, res) => {
  const userId = req.scheduling.oc.owner_user_id; // null for home
  if (!userId) return res.json({ connected: false, applicable: false });
  const { data: acct } = await supabaseAdmin.from('StripeAccount').select('charges_enabled, payouts_enabled, stripe_account_id').eq('user_id', userId).maybeSingle();
  res.json({ applicable: true, connected: !!acct, charges_enabled: !!(acct && acct.charges_enabled), payouts_enabled: !!(acct && acct.payouts_enabled) });
}));
router.get('/connected-calendars', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  // Crew connections start with both uses off, even before their CrewDayCalendar
  // row exists. Exclude every linked connection in the same read, even if a
  // flag changes later. An account name or a sync status proves neither use.
  const { data, error } = await supabaseAdmin.from('ConnectedCalendar')
    .select('id, provider, external_account, check_conflicts, write_target, status, last_synced_at, CrewDayCalendar()')
    .eq('user_id', req.user.id)
    .or('check_conflicts.eq.true,write_target.eq.true')
    .is('CrewDayCalendar', null);
  if (error || !Array.isArray(data)) {
    return res.status(503).json({ error: 'CALENDARS_UNAVAILABLE', message: 'Could not check your calendars. Please try again.' });
  }
  res.json({ calendars: data });
}));
router.post('/connected-calendars/connect', asyncHandler(async (req, res) => {
  // External calendar OAuth/sync is deferred (Tier C). Surface a clear not-yet-available signal.
  res.status(501).json({ error: 'NOT_AVAILABLE', message: 'External calendar sync is coming soon.' });
}));

// ============================================================
// WAITLIST (host side) + MEETING POLLS
// ============================================================
router.get('/event-types/:id/waitlist', asyncHandler(async (req, res) => {
  const et = await loadOwnedEventType(req);
  const now = new Date().toISOString();
  const manages = await canManageOwner(et.owner_type, et.owner_id, req.user.id, 'edit');
  // Keep private consent and offer details out of the host's list.
  const summary = 'id, event_type_id, status, created_at, desired_from, desired_to';
  const columns = manages
    ? `${summary}, owner_type, owner_id, invitee_user_id, invitee_name, invitee_email, notified_at`
    : summary;
  const waitlist = await readAllRows((from, to) => supabaseAdmin.from('SchedulingWaitlist').select(columns, { count: 'exact' })
    .eq('event_type_id', et.id).eq('owner_type', et.owner_type).eq('owner_id', et.owner_id).eq('status', 'waiting')
    .is('line_at', null) // who waits at the shop's door stands in the walk-in line instead
    .or(`desired_to.is.null,desired_to.gt.${now}`).order('created_at').order('id').range(from, to));
  await assertCanManageOwner(et.owner_type, et.owner_id, req.user.id, manages ? 'edit' : 'view');
  res.set('Cache-Control', 'private, no-store');
  res.json({ waitlist });
}));

// ---------- The walk-in line of a shop (services/scheduling/walkInLine.js) ----------
// For the team members who manage bookings, reading too: it names who is waiting.
const lineOn = (req, res, next) => (walkInLine.walkInLineOn() && schedulingOn() && resolveOwner(req).ownerType === 'business' ? next()
  : res.status(404).json({ error: 'LINE_OFF', message: 'The walk-in line isn’t available yet.' }));
const lineOwner = { owner_type: Joi.string().valid('business').required(), owner_id: Joi.string().uuid().required() };
const linePlace = { ...lineOwner, location_id: Joi.string().uuid().allow(null) };
const lineAnswer = (change, status = 200) => asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const businessId = req.scheduling.ownerId;
  try {
    const locationId = change ? await change(businessId, req) : req.query.location_id || null;
    res.status(status).json(await walkInLine.readLine(businessId, { locationId }));
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
});
const lineChange = [lineOn, withOwner('edit'), samePress];
router.get('/walk-in-line', lineOn, withOwner('edit'), lineAnswer(null));
router.put('/walk-in-line/settings', ...lineChange, validate(Joi.object({
  ...linePlace, open: Joi.boolean(), wait_min: Joi.number().integer().min(0).max(240).allow(null),
}).or('open', 'wait_min')), lineAnswer((id, { body }) => walkInLine.setLine(id, { locationId: body.location_id, open: body.open, waitMin: body.wait_min })));
router.post('/walk-in-line', ...lineChange, validate(Joi.object({
  ...linePlace, event_type_id: Joi.string().uuid().required(), name: Joi.string().trim().min(1).max(60).required(),
}), { hide: ['name'] }), lineAnswer((id, { body }) => walkInLine.addAtTheDoor(id, { locationId: body.location_id, eventTypeId: body.event_type_id, name: body.name }), 201));
router.post('/walk-in-line/:id/call', ...lineChange, validate(Joi.object(lineOwner)),
  lineAnswer((id, req) => walkInLine.callPerson(id, req.params.id, { actorUserId: req.user.id, book: bookedByHand })));
router.post('/walk-in-line/:id/skip', ...lineChange, validate(Joi.object({ ...lineOwner, seen: Joi.string().isoDate().required() })),
  lineAnswer((id, req) => walkInLine.skipPerson(id, req.params.id, { seen: req.body.seen })));
router.post('/walk-in-line/:id/remove', ...lineChange, validate(Joi.object(lineOwner)), lineAnswer((id, req) => walkInLine.removePerson(id, req.params.id)));

// Review and send use the same live calendar. An invitation is never a reservation.
const openingTimes = {
  start_at: Joi.string().isoDate().required(),
  end_at: Joi.string().isoDate().required(),
};
const requestedOpening = Joi.object(openingTimes).strict();
const reviewedOpening = Joi.object({
  event_type_id: Joi.string().uuid().required(),
  // Older clients reviewed the time and price without the assignment mode.
  assignment_mode: Joi.string().valid('one_on_one', 'collective', 'round_robin', 'group'),
  requested_host_id: Joi.string().uuid(),
  opening_review_id: Joi.string().uuid(),
  ...openingTimes,
  price_cents: Joi.number().integer().min(0).required(),
  currency: Joi.string().valid('USD').required(),
  service_name: Joi.string().required(),
  timezone: Joi.string().required(),
}).strict();

async function checkWaitlistOpening(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  const expected = req.method === 'POST' ? req.body?.opening : undefined;
  // The roster is a single occurrence. Never substitute a different class
  // when this one is full or outside the customer's requested time window.
  const { start_at, end_at } = req.query;
  const occurrence = req.method === 'GET' && (start_at !== undefined || end_at !== undefined)
    ? { start_at, end_at } : undefined;
  if ((expected !== undefined && reviewedOpening.validate(expected).error)
    || (occurrence && requestedOpening.validate(occurrence).error)) {
    return res.status(400).json({ error: 'BAD_OPENING', message: 'Check the opening again.' });
  }
  const { data: entry, error: readError } = await supabaseAdmin.from('SchedulingWaitlist')
    .select('id, owner_type, owner_id, event_type_id, invitee_user_id, invitee_email, notified_at, status, '
      + 'desired_from, desired_to, requested_public_host_id, requested_duration_min, reviewed_terms_revision, opening_review_id, line_at')
    .eq('id', req.params.id).maybeSingle();
  if (readError) throw readError;
  if (!entry) return res.status(404).json({ error: 'NOT_FOUND' });
  await assertCanManageOwner(entry.owner_type, entry.owner_id, req.user.id, 'edit');
  const unavailable = () => res.status(409).json({ error: 'WAITLIST_UNAVAILABLE', message: 'This request is no longer available.' });
  // Older clients sent just the entry ID. Honor an explicit calendar on every client.
  if (req.params.homeId || req.body?.owner_type || req.query.owner_type) {
    const { ownerType, ownerId } = resolveOwner(req);
    if (entry.owner_type !== ownerType || entry.owner_id !== ownerId) return unavailable();
  }
  const now = Date.now();
  if (entry.line_at || entry.notified_at || entry.status !== 'waiting' || (entry.desired_to && Date.parse(entry.desired_to) <= now)) return unavailable();

  // A lookup failure must stop the queue. Only a confirmed no-fit may skip a customer.
  const { data: et, error: serviceError } = await readEventType(entry.event_type_id);
  if (serviceError) {
    return res.status(503).json({ error: 'SERVICE_CHECK_FAILED', message: 'We could not check this service. Try again.' });
  }
  // The ordinary customer picker lists only public services. Preserve a
  // waiting request if the host has since taken that service off the page.
  if (!et?.is_active || et.visibility !== 'public' || isVisitType(et)
    || et.owner_id !== entry.owner_id || et.owner_type !== entry.owner_type) return unavailable();
  if ((occurrence && et.assignment_mode !== 'group')
    || (expected?.assignment_mode !== undefined && expected.assignment_mode !== et.assignment_mode)) {
    return res.status(409).json({ error: 'OPENING_CHANGED', message: 'This service changed. Check the opening again.' });
  }
  const { data: page, error: pageError } = await supabaseAdmin.from('BookingPage').select('timezone, slug')
    .eq('id', et.page_id).eq('owner_type', et.owner_type).eq('owner_id', et.owner_id)
    .eq('is_live', true).eq('is_paused', false).maybeSingle();
  if (pageError) throw pageError;
  if (!page?.slug || !et.slug || (et.owner_type === 'business' && await isUnpublishedBusiness(et.owner_id))) return unavailable();
  const named = entry.requested_public_host_id;
  // The exact same person must be shown on review, on send and on the
  // customer's opening link. An older client cannot confirm a named offer.
  let provider;
  if (named && (!entry.invitee_user_id || !entry.reviewed_terms_revision
    || !entry.requested_duration_min || (req.method === 'POST' && !expected)
    || (await publicEventType(et, true)).terms_revision !== entry.reviewed_terms_revision)) return unavailable();
  try {
    if (named) {
      provider = await chosenHost(et, named);
      if (!await providerRequestOpen(entry.id, provider.userId)) return unavailable();
      await bookingService.assertNoBlock(et, entry.invitee_user_id, "You can't message this person.", provider.userId);
    }
    await bookingService.assertNoBlock(et, entry.invitee_user_id, "You can't message this person.", req.user.id);
    if (entry.invitee_user_id && et.owner_type !== 'business' && await isBlocked(entry.invitee_user_id, req.user.id)) {
      return unavailable();
    }
    await bookingService.assertMayBookFor(et, entry.invitee_email, req.user.id);
  } catch (err) {
    if (err.code === 'UNABLE_TO_BOOK' || err.code === 'HOST_NOT_OFFERED') return unavailable();
    throw err;
  }

  // The manager must see the same public name the customer chose. Keep
  // this outside the opening that older clients simply echo on send.
  if (provider && !provider.name?.trim()) return unavailable();
  if (req.method === 'POST' && req.body?.reviewed_host_name !== provider?.name) return unavailable();

  if (!entry.invitee_user_id) {
    if (!entry.invitee_email) return unavailable();
    const { data: suppressed, error: suppressionError } = await supabaseAdmin.from('EmailSuppression')
      .select('id').eq('email_hash', hashEmail(entry.invitee_email))
      .eq('owner_type', et.owner_type).eq('owner_id', et.owner_id).maybeSingle();
    if (suppressionError) throw suppressionError;
    if (suppressed) return unavailable();
  }
  // Keep the request waiting without disclosing this customer's other bookings.
  try {
    await bookingService.assertWaitlistInvitee(et, { user_id: entry.invitee_user_id, email: entry.invitee_email });
  } catch (err) {
    if (err.code === 'PER_BOOKER_CAP_REACHED' || err.code === 'TOO_MANY_BOOKINGS_FOR_EMAIL') return unavailable();
    throw err;
  }
  if (expected && ((expected.requested_host_id ?? null) !== (named ?? null)
    || (expected.opening_review_id ?? null) !== (entry.opening_review_id ?? null))) return unavailable();
  const terms = {
    ...(named ? { requested_host_id: named } : {}),
    ...(entry.opening_review_id ? { opening_review_id: entry.opening_review_id } : {}),
    event_type_id: et.id,
    service_name: et.name,
    price_cents: et.price_cents,
    currency: et.currency?.toUpperCase(),
    timezone: validTimezone(page.timezone),
  };
  if (expected && Object.keys(terms).some(key => expected[key] !== terms[key])) return unavailable();
  const lengths = waitlistLengths(et);
  const from = Math.max(now, entry.desired_from ? Date.parse(entry.desired_from) : now);
  const to = entry.desired_to ? Date.parse(entry.desired_to) : now + (et.max_horizon_days || 60) * 86400000;
  const exact = expected || occurrence;
  const start = exact ? Date.parse(exact.start_at) : from;
  const end = exact ? Date.parse(exact.end_at) : to;
  const minutes = (end - start) / 60000;
  if (exact && (start < from || end > to || !lengths.includes(minutes))) return unavailable();

  // The service-wide list may look for the next available duration. A
  // specific occurrence or a reviewed offer must fit in its entirety.
  if (named && (!lengths.includes(entry.requested_duration_min)
    || (exact && minutes !== entry.requested_duration_min))) return unavailable();
  const durations = named ? [entry.requested_duration_min] : exact ? [minutes]
    : [...new Set([et.default_duration, ...lengths])].filter(n => lengths.includes(n));
  // A declined time can still be free. Skip every start already offered
  // to this account, including claims with an uncertain delivery result.
  const offered = new Set();
  if (named) {
    const previous = await readAllRows((lo, hi) => supabaseAdmin.from('SchedulingWaitlist')
      .select('offered_start_at', { count: 'exact' }).eq('event_type_id', et.id)
      .eq('invitee_user_id', entry.invitee_user_id).eq('status', 'promoted')
      .gte('offered_start_at', new Date(start).toISOString()).lt('offered_start_at', new Date(end).toISOString())
      .order('id').range(lo, hi));
    for (const prior of previous) offered.add(Date.parse(prior.offered_start_at));
  }
  let opening;
  for (const durationMin of durations) {
    const slots = await availabilityService.computeSlots({
      ownerType: et.owner_type, ownerId: et.owner_id, eventType: et, durationMin, viewerTimezone: page.timezone,
      from: new Date(start).toISOString(),
      to: new Date(end).toISOString(),
    });
    const match = slots.find(slot => (!provider || (slot.eligibleHosts?.includes(provider.userId)
      && !offered.has(Date.parse(slot.start))))
      && (!exact || (Date.parse(slot.start) === start && Date.parse(slot.end) === end)));
    if (match) {
      opening = { ...terms, assignment_mode: et.assignment_mode, start_at: match.start, end_at: match.end };
      break;
    }
  }
  if (!opening || Date.parse(opening.start_at) <= Date.now()) {
    return res.status(409).json({ error: 'NO_OPENING', message: 'No opening fits this request right now.' });
  }
  if (entry.invitee_user_id && et.owner_type === 'business') {
    // A class can have spare seats after this customer books. Match bookOnce's
    // account, service and start without recovering a payment or treating a
    // shared email as proof of identity. Recheck on both review and send.
    const { data: booked, error: bookingError } = await supabaseAdmin.from('Booking')
      .select('id').eq('owner_type', 'business').eq('owner_id', et.owner_id)
      .eq('event_type_id', et.id).eq('invitee_user_id', entry.invitee_user_id)
      .eq('start_at', opening.start_at).in('status', ['pending', 'confirmed'])
      .is('cohost_of_booking_id', null).limit(1).maybeSingle();
    if (bookingError) throw bookingError;
    if (booked) return unavailable();
  }
  await assertCanManageOwner(entry.owner_type, entry.owner_id, req.user.id, 'edit');
  if (req.method !== 'POST') {
    if (reviewedOpening.validate(opening).error) return unavailable();
    return res.json({ opening, ...(provider ? { requested_host_name: provider.name } : {}) });
  }
  res.locals.waitlist = { entry, page, et, opening, provider, actorId: req.user.id, reviewed: expected ? opening : null };
  next();
}

async function claimWaitlistOpening({ entry, et, opening, provider, page, actorId }) {
  if (et.owner_type === 'business' && entry.invitee_user_id) {
    // Even a legacy send has a concrete opening. Check for this customer's
    // booking at that start in the same operation that claims the notice.
    try {
      const params = {
        p_entry_id: entry.id,
        p_business_id: et.owner_id,
        p_event_type_id: et.id,
        p_start_at: opening.start_at,
        p_end_at: opening.end_at,
      };
      const { data, error } = provider
        ? await supabaseAdmin.rpc('prepare_provider_waitlist_notice', {
          p_review_id: entry.opening_review_id ?? null,
          ...params, p_actor: actorId, p_customer: entry.invitee_user_id,
          p_provider: provider.userId, p_public_host: entry.requested_public_host_id,
          p_terms_revision: entry.reviewed_terms_revision, p_service: et,
          p_page_slug: page.slug, p_timezone: page.timezone,
        })
        : await supabaseAdmin.rpc('claim_business_waitlist_opening', {
          ...params, p_invitee_user_id: entry.invitee_user_id, p_invitee_email: entry.invitee_email ?? null,
          p_desired_from: entry.desired_from ?? null, p_desired_to: entry.desired_to ?? null,
        });
      if (error) return null;
      if (!provider) return typeof data === 'boolean' ? data : null;
      if (data === null) return false;
      return Joi.string().uuid().strict().required().validate(data).error ? null : data;
    } catch {
      // A lost response may mean the claim already succeeded. Never claim twice.
      return null;
    }
  }

  // Guests and personal waitlists have no matching business account claim.
  const at = new Date().toISOString();
  let claim = supabaseAdmin.from('SchedulingWaitlist')
    .update({ status: 'promoted' }).eq('id', entry.id).eq('status', 'waiting')
    .eq('event_type_id', et.id).eq('owner_id', et.owner_id).eq('owner_type', et.owner_type)
    .is('notified_at', null).or(`desired_to.is.null,desired_to.gt.${at}`);
  for (const field of ['invitee_user_id', 'invitee_email', 'desired_from', 'desired_to']) {
    claim = entry[field] == null ? claim.is(field, null) : claim.eq(field, entry[field]);
  }
  const { data: claimed, error } = await claim.select('id').maybeSingle();
  if (error) throw error;
  return Boolean(claimed);
}

// The claim may have waited for another writer. Resolve the public choice again
// before a notice can leave. A failed read is never permission to retry.
async function providerStillAvailable({ entry, page, et, opening, provider, actorId }) {
  const { data: current, error } = await readEventType(et.id);
  if (error) throw error;
  if (!current?.is_active || current.owner_type !== 'business' || current.owner_id !== et.owner_id
    || current.visibility !== 'public' || current.page_id !== et.page_id || current.slug !== et.slug
    || isVisitType(current) || await isUnpublishedBusiness(et.owner_id)) return false;
  const { data: live, error: pageError } = await supabaseAdmin.from('BookingPage').select('id')
    .eq('id', current.page_id).eq('owner_type', 'business').eq('owner_id', current.owner_id)
    .eq('is_live', true).eq('is_paused', false).eq('slug', page.slug).eq('timezone', page.timezone).maybeSingle();
  if (pageError) throw pageError;
  if (!live || (await publicEventType(current, true)).terms_revision !== entry.reviewed_terms_revision) return false;
  await assertCanManageOwner('business', current.owner_id, actorId, 'edit');
  try {
    await bookingService.assertNoBlock(current, entry.invitee_user_id, "You can't message this person.", actorId);
    await bookingService.assertNoBlock(current, entry.invitee_user_id, "You can't message this person.", provider.userId);
    const choice = await chosenHost(current, entry.requested_public_host_id);
    if (choice?.userId !== provider.userId || choice.name !== provider.name || Date.parse(opening.start_at) <= Date.now()) return false;
    // Claiming a notice does not reserve time. Recheck the exact visit as
    // booking would, even if another provider still has this time free.
    const slot = await availabilityService.isSlotAvailable({
      ownerType: 'business', ownerId: current.owner_id, eventType: { ...current, requireSelectedHost: true },
      startIso: opening.start_at, endIso: opening.end_at, hostUserId: provider.userId, viewerTimezone: page.timezone,
    });
    return slot.available && await providerRequestOpen(entry.id, provider.userId);
  } catch (err) {
    if (err.code === 'HOST_NOT_OFFERED' || err.code === 'UNABLE_TO_BOOK') return false;
    throw err;
  }
}

router.get('/waitlist/:id/opening', requireSchedulingOn, asyncHandler(checkWaitlistOpening));
router.post('/waitlist/:id/promote', requireSchedulingOn, asyncHandler(checkWaitlistOpening), asyncHandler(async (req, res) => {
  const { entry, page, et, reviewed } = res.locals.waitlist;
  const { title, body, link, html } = waitlistNotice(page.slug, et.slug, reviewed);
  // Two operators may see the same opening. Only one may send this notice.
  const claimed = await claimWaitlistOpening(res.locals.waitlist);
  if (claimed === null) {
    return res.status(503).json({ error: 'WAITLIST_CHECK_FAILED', message: 'We could not check this request. Refresh the waitlist.' });
  }
  if (!claimed) return res.status(409).json({ error: 'WAITLIST_UNAVAILABLE', message: 'Check the waitlist again.' });

  if (res.locals.waitlist.provider) {
    const dispatch = await providerStillAvailable(res.locals.waitlist);
    // This is the last point at which non-delivery is certain. Both paths
    // consume the same one-use proof. Never restore after a missing reply.
    const { data, error } = await supabaseAdmin.rpc('finish_provider_waitlist_notice', {
      p_entry_id: entry.id, p_actor: req.user.id, p_provider: res.locals.waitlist.provider.userId,
      p_attempt: claimed, p_dispatch: dispatch,
    });
    if (error || data !== true) {
      return res.status(503).json({ error: 'WAITLIST_CHECK_FAILED', message: 'We could not confirm this request. Refresh the waitlist.' });
    }
    if (!dispatch) {
      return res.status(409).json({
        error: 'WAITLIST_UNAVAILABLE', message: 'This opening changed. No notice was sent. Review the request again.',
      });
    }
  }

  // Claim before dispatch. A missing receipt might still mean a send, so don't blindly retry it.
  let sent = false;
  if (entry.invitee_user_id) {
    const notice = await notificationService.createNotification({
      userId: entry.invitee_user_id, type: 'waitlist_promoted', title, body, link, icon: '🎟️',
      metadata: { event_type_id: entry.event_type_id }, context: 'personal', idempotencyKey: `waitlist:${entry.id}`,
    });
    sent = !!notice?.id;
  } else if (entry.invitee_email && schedulingOn()) {
    const result = await emailService.sendEmail({ to: entry.invitee_email, subject: title, html });
    sent = result?.success === true && !result.preview;
    if (result?.preview || ['EMAIL_REJECTED', 'EMAIL_UNAVAILABLE', 'EMAIL_INTERNAL_ADDRESS'].includes(result?.error)) {
      // These outcomes are definitive non-sends. Leave the request available to its host.
      const { error: resetError } = await supabaseAdmin.from('SchedulingWaitlist').update({ status: 'waiting' })
        .eq('id', entry.id).eq('status', 'promoted').is('notified_at', null);
      if (resetError) throw resetError;
    }
  }
  if (!sent) {
    return res.status(503).json({ error: 'NOTICE_UNCONFIRMED', message: 'We could not confirm the waitlist notice.' });
  }
  const { error: stampError } = await supabaseAdmin.from('SchedulingWaitlist')
    .update({ notified_at: new Date().toISOString() }).eq('id', entry.id).eq('status', 'promoted');
  if (stampError) throw stampError;
  res.json({ ok: true });
}));

const pollSchema = Joi.object({
  owner_type: Joi.string().valid('user', 'home', 'business'),
  owner_id: Joi.string(),
  title: Joi.string().trim().min(1).max(200).required(),
  description: Joi.string().allow('', null).max(2000),
  duration_min: Joi.number().integer().min(5).max(1440).default(30),
  options: Joi.array().items(Joi.object({ start: Joi.string().isoDate().required(), end: Joi.string().isoDate().required() })).min(1).max(20).required(),
});
router.post('/polls', withOwner('edit'), validate(pollSchema), asyncHandler(async (req, res) => {
  const { data: poll, error } = await supabaseAdmin.from('SchedulingPoll').insert({ ...req.scheduling.oc, title: req.body.title, description: req.body.description || null, duration_min: req.body.duration_min, created_by: req.user.id }).select('*').single();
  if (error) throw error;
  const options = req.body.options.map((o) => ({ poll_id: poll.id, start_at: o.start, end_at: o.end }));
  const { data: opts, error: optErr } = await supabaseAdmin.from('SchedulingPollOption').insert(options).select('*');
  if (optErr) {
    // A poll without its options is unusable and unfixable from the client (options are only
    // written here) — roll back the parent rather than 201-ing a half-created poll.
    await supabaseAdmin.from('SchedulingPoll').delete().eq('id', poll.id);
    throw optErr;
  }
  res.status(201).json({ poll, options: opts || [] });
}));
router.get('/polls', withOwner('view'), asyncHandler(async (req, res) => {
  const { data } = await supabaseAdmin.from('SchedulingPoll').select('*').eq('owner_type', req.scheduling.ownerType).eq('owner_id', req.scheduling.ownerId).order('created_at', { ascending: false });
  res.json({ polls: data || [] });
}));
router.get('/polls/:id', asyncHandler(async (req, res) => {
  const { data: poll } = await supabaseAdmin.from('SchedulingPoll').select('*').eq('id', req.params.id).maybeSingle();
  if (!poll) return res.status(404).json({ error: 'NOT_FOUND' });
  await assertCanManageOwner(poll.owner_type, poll.owner_id, req.user.id, 'view');
  const [{ data: options }, { data: votes }] = await Promise.all([
    supabaseAdmin.from('SchedulingPollOption').select('*').eq('poll_id', poll.id).order('start_at'),
    supabaseAdmin.from('SchedulingPollVote').select('option_id, voter_name, value').eq('poll_id', poll.id),
  ]);
  res.json({ poll, options: options || [], votes: votes || [] });
}));
// Team availability — when each person on a business's team can be booked: worked out as a booking with them is, from the
// opening hours (its main location's) and their own schedule when they set one.
router.get('/team-availability', withOwner('view'), asyncHandler(async (req, res) => {
  if (req.scheduling.ownerType !== 'business') return res.status(400).json({ error: 'BUSINESS_ONLY' });
  const { from, to } = req.query;
  if (!from || !to) return res.status(400).json({ error: 'MISSING_RANGE', message: 'from and to are required.' });
  const team = await readAllRows((start, end) => supabaseAdmin.from('BusinessTeam')
    .select('user_id', { count: 'exact' }).eq('business_user_id', req.scheduling.ownerId)
    .eq('is_active', true).neq('role_base', 'viewer').order('id').range(start, end));
  const memberIds = [...new Set(team.map((m) => m.user_id))];
  const probe = { default_duration: 30, slot_interval_min: 30, buffer_before_min: 0, buffer_after_min: 0, min_notice_min: 0, max_horizon_days: 365, assignment_mode: 'one_on_one', availability_source: 'hybrid' };
  const freeByMember = {};
  for (const id of memberIds) {
    const slots = await availabilityService.computeSlots({
      ownerType: 'business', ownerId: req.scheduling.ownerId, hostUserId: id, eventType: probe, from, to, viewerTimezone: req.query.tz,
    });
    // A removed host can fall back to the owner's opening hours during this read.
    // Only show times that can actually be assigned to this team member.
    freeByMember[id] = slots.filter((slot) => slot.eligibleHosts.includes(id));
  }
  res.json({ members: memberIds, freeByMember });
}));

router.post('/polls/:id/finalize', validate(Joi.object({ option_id: Joi.string().uuid().required() })), asyncHandler(async (req, res) => {
  const { data: poll } = await supabaseAdmin.from('SchedulingPoll').select('*').eq('id', req.params.id).maybeSingle();
  if (!poll) return res.status(404).json({ error: 'NOT_FOUND' });
  await assertCanManageOwner(poll.owner_type, poll.owner_id, req.user.id, 'edit');
  const { data: opt } = await supabaseAdmin.from('SchedulingPollOption').select('*').eq('id', req.body.option_id).eq('poll_id', poll.id).maybeSingle();
  if (!opt) return res.status(404).json({ error: 'OPTION_NOT_FOUND' });
  const { data: updated } = await supabaseAdmin.from('SchedulingPoll').update({ status: 'closed', finalized_start_at: opt.start_at, updated_at: new Date().toISOString() }).eq('id', poll.id).select('*').single();
  res.json({ poll: updated, finalized_start_at: opt.start_at });
}));

module.exports = router;
// Exposed for unit tests (see tests/unit/schedulingLogic.test.js).
module.exports._internal = { ensurePage, findPage };
