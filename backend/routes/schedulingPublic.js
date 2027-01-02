// ============================================================
// Calendarly — public booking flow (no auth required). Mounted at /api/public.
//   GET  /book/:slug                          -> page + visible event types (is_live gate)
//   While `public_scheduling` is off (schedulingShared.requireSchedulingOn) the slots, one-off link, booking and
//   waitlist routes answer 403; GET /book/:slug stays, because the package page the launch scope keeps reads it.
//   GET  /book/:slug/:eventTypeSlug/slots      -> computed free slots (`asked`: services/scheduling/noTimes.js)
//   POST /book/:slug/:eventTypeSlug            -> create a booking (write-limited, email-bound)
//   GET  /booking/:token                       -> manage view via token
//   GET  /booking/:token/ics                   -> calendar invite (.ics)
//   POST /booking/:token/reschedule | /cancel  -> invitee-side, policy-gated
//   POST /booking/:token/unsubscribe           -> suppress reminder emails for this address
//
// These are the system's first unauthenticated WRITE endpoints — modeled on the Support Trains
// guest-reserve precedent: dedicated write limiter, optionalAuth, and email-match identity binding.
// ============================================================

const { createHash } = require('node:crypto');
const express = require('express');
const Joi = require('joi');

const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const { samePress, sameMoment, forgetPresses, forgetPressesOf } = require('../middleware/samePress');
const { previewLimiter, bookingWriteLimiter } = require('../middleware/rateLimiter');
const { asyncHandler } = require('../errorHandler');
const logger = require('../utils/logger');
const availabilityService = require('../services/scheduling/availabilityService');
const bookingService = require('../services/scheduling/bookingService');
const payments = require('../services/scheduling/schedulingPaymentsService');
const { chosenHost, withHosts, hostChoices } = require('../services/scheduling/hostChoice');
const { otherWays } = require('../services/scheduling/serviceWays');
const addOns = require('../services/scheduling/addOns');
const guestCheckout = require('../services/guestCheckout');
const { couponFrom } = require('../services/coupons/savedCoupons');
const { buildIcs } = require('../services/scheduling/icsService');
const { cancelOutcome, ifCancelled, moneyShown } = require('../services/scheduling/bookingMoney');
const newTime = require('../services/scheduling/newTime');
const { noteNoTimes } = require('../services/scheduling/noTimes');
const { businessNameOf } = require('../services/scheduling/bookingNotifyService');
const { isBlocked } = require('../services/blockService');
const { bookingWhere, customerAddress, eventTypeWhere, placeForGuest, placesFor, serviceNameOf, whereTextFor, withoutAddress } = require('../services/scheduling/bookingPlace');
const { money: moneyText } = require('../services/businessMoney/shared');
const { customerZone, hashToken, normalizeEmail, hashEmail, requireSchedulingOn, schedulingOn, waitlistLengths } = require('../services/scheduling/schedulingShared');
const { isUnpublishedBusiness } = require('../utils/visibilityPolicy');

// ---------- page lookup helpers ----------

/**
 * Slugs are `[a-z0-9-]` only (see the Joi patterns in routes/scheduling.js), so anything
 * else is not a real slug. This matters because these lookups use `ilike`, where `%` and `_`
 * are WILDCARDS — without this guard `GET /book/acme/v%25` matches a `visibility:'secret'`
 * event type, and prefix probing enumerates slugs that are supposed to be unguessable.
 * Reject up front rather than escaping, since no legitimate slug is affected.
 */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;
function isValidSlug(slug) {
  return typeof slug === 'string' && SLUG_RE.test(slug);
}

/**
 * What a read found. One that failed never says "there is none": a guest would be told that a working page or booking
 * doesn't exist. They are asked to try again instead.
 */
function found(what, { data, error }) {
  if (error) throw unread(what, error);
  return data;
}

function unread(what, error) {
  logger.error('[schedulingPublic] read failed', { what, error: error.message });
  return new bookingService.BookingError("We couldn't load this right now. Please try again in a moment.", 503, 'UNAVAILABLE');
}

/** A write that failed is never answered with "ok". */
function assertSaved(what, error) {
  if (!error) return;
  logger.error('[schedulingPublic] not saved', { what, error: error.message });
  throw new bookingService.BookingError("We couldn't save this. Please try again in a moment.", 503, 'NOT_SAVED');
}

const unpublished = (businessId) => isUnpublishedBusiness(businessId).catch((err) => { throw unread('business', err); });

/**
 * A business's page is public only while the business is: a draft isn't public, and closing a business
 * (DELETE /api/businesses/:id) unpublishes it and leaves no one who can manage or turn off its page.
 */
async function isUnpublishedBusinessPage(page) {
  return page.owner_type === 'business' && unpublished(page.owner_id);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadLivePage(slug) {
  if (!isValidSlug(slug)) return null;
  const data = found('page', await supabaseAdmin
    .from('BookingPage')
    .select('*')
    .ilike('slug', slug) // lower(slug) unique index; input is charset-guarded above
    .maybeSingle());
  if (!data || !data.is_live || await isUnpublishedBusinessPage(data)) return null;
  return data;
}

/**
 * The page as guests read it. Setting one up never asks for a title: a business's then carries its public name, as its
 * own page and its emails do. A person's or a home's stays without, as nothing else on it names them.
 */
async function publicPageView(page) {
  return {
    slug: page.slug,
    title: page.title?.trim() ? page.title : await businessNameOf(page).catch(() => null),
    tagline: page.tagline,
    avatar_url: page.avatar_url,
    intro: page.intro,
    timezone: page.timezone,
    branding: page.branding,
    owner_type: page.owner_type,
    // A business's id is public (its own page has it): a package good for any of its services is matched by it. Never a
    // person's or a home's.
    ...(page.owner_type === 'business' ? { owner_id: page.owner_id } : {}),
  };
}

/** What a page says about cancelling. Not a business's: its refunds follow each service's own rule, which refund_text says. */
function pagePolicy(page) {
  return page.owner_type === 'business' && schedulingOn() ? null : page.cancellation_policy || null;
}

// Use the same question set for the form and its review. A provider can
// replace questions without editing the service itself. Never treat a failed
// or incomplete read as a form with no required answers.
async function bookingQuestions(eventTypes) {
  const byService = new Map();
  if (!eventTypes.length) return byService;
  const { data, error, count } = await supabaseAdmin
    .from('EventTypeQuestion')
    .select('event_type_id, id, label, field_type, options, required, sort_order', { count: 'exact' })
    .in('event_type_id', eventTypes.map((et) => et.id))
    .order('sort_order')
    .order('id');
  if (error || !data || data.length !== count) {
    throw new bookingService.BookingError('Could not check the booking questions. Please try again.', 503, 'UNAVAILABLE');
  }
  for (const { event_type_id: id, ...question } of data) {
    if (!byService.has(id)) byService.set(id, []);
    byService.get(id).push(question);
  }
  return byService;
}

function publicEventTypeView(et) {
  // A service paid for after the visit is booked like a free one: the booking screens open a payment for any price.
  const paidLater = et.pay_when === 'visit';
  return {
    id: et.id,
    name: et.name,
    slug: et.slug,
    description: et.description,
    color: et.color,
    durations: et.durations,
    default_duration: et.default_duration,
    // With add-ons the lengths stay the service's own, and what it takes in all is said beside them.
    ...addOns.ownLengths(et),
    location_mode: et.location_mode,
    location_detail: et.location_detail,
    price_cents: paidLater ? 0 : et.price_cents,
    currency: et.currency,
    deposit_cents: paidLater ? 0 : et.deposit_cents,
    deposit_refundable: et.deposit_refundable,
    refund_policy: et.refund_policy,
    cancellation_window_min: et.cancellation_window_min,
    reschedule_cutoff_min: et.reschedule_cutoff_min,
    requires_approval: et.requires_approval,
    ...(et.owner_type === 'business' && schedulingOn() ? { ...payTerms(et),
      allow_invitee_cancel: et.allow_invitee_cancel !== false,
      allow_invitee_reschedule: et.allow_invitee_reschedule !== false,
      guest_checkout: { available: payments.isPriced(et) && guestCheckout.available() } } : {}),
  };
}

/** Event types as customers see them; a business's, while scheduling is on, with where each is done. */
async function publicEventTypeViews(eventTypes, { review = false, detail = false } = {}) {
  const [places, questions] = await Promise.all([
    placesFor(eventTypes),
    review ? bookingQuestions(eventTypes) : null,
  ]);
  return eventTypes.map((et) => {
    const view = publicEventTypeView(et);
    const intake = questions?.get(et.id) || [];
    const business = et.owner_type === 'business' && schedulingOn();
    if (business) Object.assign(view, eventTypeWhere(et, places));
    if (business && review) {
      // Compare the customer-facing offer, including price_text for pay-at-visit services
      // whose price_cents is zero. No staff, calendar, guest or payment records go into it.
      const offer = [et.visibility, et.no_show_fee_cents, view];
      if (intake.length) offer.push(intake);
      // What they chose, not what else there is: another add-on changing is no news for this booking.
      if (et.added) offer.push(et.added.list);
      const terms = JSON.stringify(offer);
      view.terms_revision = createHash('sha256').update(terms).digest('hex');
    }
    // The whole price with them, whenever it is paid, and what it is made of.
    if (et.added) Object.assign(view, { total_cents: et.price_cents, price_lines: addOns.priceLines({ add_ons: et.added.list, total_cents: et.price_cents }, et.name) });
    if (detail) view.questions = intake;
    return view;
  });
}
const publicEventType = async (et, review = false) => (await publicEventTypeViews([et], { review, detail: review }))[0];

/** What a business's customer pays when they book and after, worked out here and drawn as it is. */
function payTerms(et) {
  const now = payments.chargeNowCents(et);
  const later = now ? et.price_cents - now : 0;
  return {
    pay_now_cents: now || null,
    pay_now_text: now ? moneyText(now) : null,
    balance_cents: later || null,
    balance_text: later ? moneyText(later) : null,
    pay_text: payments.payText(et),
    price_text: et.price_cents > 0 && String(et.currency || 'USD').toUpperCase() === 'USD' ? moneyText(et.price_cents) : null,
    refund_text: payments.refundText(et),
  };
}

/**
 * A business's service as this booking has it: at the price and terms it was booked at, which is what its card is charged.
 * The service's own may have changed since. A quote's visit keeps no price of its own, and is the service as it is.
 */
function asBooked(booking, et) {
  const had = booking.policy_snapshot || {};
  const total = had.total_cents ?? had.price_cents;
  if (booking.owner_type !== 'business' || total == null) return et;
  // With add-ons its own length too: an app may say it beside the name.
  const minutes = addOns.chosenOf(booking).length ? Math.round((Date.parse(booking.end_at) - Date.parse(booking.start_at)) / 60000) : null;
  return { ...et, ...had, price_cents: total, pay_when: total > 0 && !had.price_cents ? 'visit' : 'booking',
    ...(minutes ? { default_duration: minutes, durations: [minutes] } : {}) };
}

/** What the page of a booking says about its service. Its price and refund in words are for one still to be paid. */
async function bookedServiceView(booking, et) {
  const view = { ...await publicEventType(asBooked(booking, et)), name: serviceNameOf(booking, et) };
  const toPay = booking.owner_type === 'business' && booking.status === 'pending' && Boolean(booking.payment_id);
  return toPay ? view : { ...view, price_text: undefined, refund_text: undefined };
}

// Computed reschedule/cancel availability for the Manage / Policy-Blocked screens.
async function bookingActionState(booking, eventType, payment) {
  const policy = booking.policy_snapshot || {};
  const startMs = Date.parse(booking.start_at);
  const now = Date.now();
  const isActive = ['pending', 'confirmed'].includes(booking.status);
  const ofBusiness = booking.owner_type === 'business' && schedulingOn();
  // A quote's visit is part of a job agreed in a chat: its customer messages the business to change it (Wave C follow-up 1).
  const inviteeCancelAllowed = bookingService.guestMayCancel(booking, eventType) && !(ofBusiness && booking.policy_snapshot?.quote_id);
  // A home's room or car has no times to pick from: it is cancelled and booked again.
  const inviteeReschedAllowed = eventType ? eventType.allow_invitee_reschedule !== false : false;
  const reschedDeadlineMs = startMs - (policy.reschedule_cutoff_min || 0) * 60000;
  // A business's that nothing was taken to book is free to cancel until it starts.
  const freeUntilMs = !ofBusiness ? payments.freeCancelUntilMs(policy, startMs)
    : booking.payment_id ? payments.fullRefundUntilMs(policy, startMs, payment?.amount_total) : startMs;
  const state = {
    can_cancel: isActive && inviteeCancelAllowed && now < startMs,
    can_reschedule: isActive && inviteeReschedAllowed && now <= reschedDeadlineMs,
    invitee_cancel_allowed: inviteeCancelAllowed,
    invitee_reschedule_allowed: inviteeReschedAllowed,
    reschedule_deadline: Number.isFinite(reschedDeadlineMs) ? new Date(reschedDeadlineMs).toISOString() : null,
    free_cancel_until: new Date(freeUntilMs).toISOString(),
  };
  // What cancelling now gives back. A business's, only of what its customer paid, less what already came back.
  if (ofBusiness && state.can_cancel) return { ...state, ...await ifCancelled(booking, payment, { priced: eventType?.price_cents > 0 }) };
  if (!ofBusiness && payment) state.refund_estimate_cents = payments.cancelRefundCents(booking, payment.amount_total, now);
  return state;
}

const PUBLIC_PACKAGE = 'id, name, sessions_count, price_cents, currency, event_type_id, event_type:event_type_id(id, name, slug, owner_type, owner_id, page_id)';

function publicPackage(pkg, page) {
  if (!pkg) return null;
  const { id, name, sessions_count, price_cents, currency, event_type: service } = pkg;
  if (pkg.event_type_id && (!service || service.page_id !== page.id
    || service.owner_type !== page.owner_type || service.owner_id !== page.owner_id)) return null;
  return {
    id, name, sessions_count, price_cents: price_cents || 0, currency: currency || 'USD',
    event_type: service ? { id: service.id, name: service.name, slug: service.slug } : null,
  };
}

/**
 * The session packages a business's page has on sale, lowest price first: for any of its services, or for one it lists.
 * A priced one shows only while its payment can be taken. Extra to the page: a failed read leaves them out.
 */
async function packagesOnSale(page, listed) {
  if (page.owner_type !== 'business' || !schedulingOn()) return [];
  const { data, error } = await supabaseAdmin.from('BookingPackage').select(PUBLIC_PACKAGE)
    .eq('owner_type', 'business').eq('owner_id', page.owner_id).eq('is_active', true).order('price_cents').order('created_at').limit(50);
  if (error) logger.warn('[schedulingPublic] packages read failed', { pageId: page.id, error: error.message });
  const services = new Set(listed.map((et) => et.id));
  const shown = (data || []).map((pkg) => publicPackage(pkg, page)).filter((p) => p && (!p.event_type || services.has(p.event_type.id)));
  if (!shown.some((p) => p.price_cents > 0)) return shown;
  const ready = await require('../services/businessMoney/shared').payoutAccountReady(page.owner_id).catch(() => false);
  return shown.filter((p) => !p.price_cents || (ready && p.currency.toUpperCase() === 'USD'));
}

// ---------- GET /book/:slug ----------

router.get('/book/:slug', previewLimiter, asyncHandler(async (req, res) => {
  const page = isValidSlug(req.params.slug)
    ? found('page', await supabaseAdmin.from('BookingPage').select('*').ilike('slug', req.params.slug).maybeSingle())
    : null;
  // Distinguish unavailable (offline/not-found) from paused so the invitee sees the right state.
  if (!page || !page.is_live || await isUnpublishedBusinessPage(page)) {
    return res.status(404).json({ error: 'NOT_FOUND', status: 'unavailable', message: 'This booking page is not available.' });
  }
  // Listed page shows public, active event types. Secret ones are reachable only by direct slug.
  const eventTypes = found('services', await supabaseAdmin
    .from('EventType')
    .select('*')
    .eq('page_id', page.id).eq('owner_type', page.owner_type).eq('owner_id', page.owner_id)
    .eq('is_active', true)
    .eq('visibility', 'public')
    .order('sort_order'));
  res.json({
    page: { ...await publicPageView(page), cancellation_policy: pagePolicy(page),
      // Whether its packages can be bought without an account.
      ...(page.owner_type === 'business' ? { guest_checkout: { available: guestCheckout.available() } } : {}) },
    status: page.is_paused ? 'paused' : 'active',
    eventTypes: await publicEventTypeViews(eventTypes || [], { review: page.owner_type === 'business' && schedulingOn() }),
    packages: await packagesOnSale(page, eventTypes || []),
  });
}));

// ---------- GET /book/:slug/packages/:packageId ----------
// A session package as its buyer sees it: what it is, what it costs now and what it is used on. The price shown comes from
// here, never from the link.
router.get('/book/:slug/packages/:packageId', previewLimiter, asyncHandler(async (req, res) => {
  const page = await loadLivePage(req.params.slug);
  const { data: pkg, error } = page && UUID.test(req.params.packageId) ? await supabaseAdmin.from('BookingPackage')
    .select(PUBLIC_PACKAGE)
    .eq('id', req.params.packageId).eq('owner_type', page.owner_type).eq('owner_id', page.owner_id).eq('is_active', true).maybeSingle() : { data: null };
  if (error) return res.status(503).json({ error: 'UNAVAILABLE', message: "We couldn't load this package. Please try again." });
  const shown = publicPackage(pkg, page);
  if (!shown) return res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: "This package isn't available." });
  res.set('Cache-Control', 'no-store');
  res.json({ package: shown });
}));

async function loadPageEventType(slug, eventTypeSlug) {
  const page = await loadLivePage(slug);
  if (!page) return { page: null, eventType: null };
  if (!isValidSlug(eventTypeSlug)) return { page, eventType: null };
  const et = found('service', await supabaseAdmin
    .from('EventType')
    .select('*')
    .eq('page_id', page.id).eq('owner_type', page.owner_type).eq('owner_id', page.owner_id)
    .ilike('slug', eventTypeSlug)
    .eq('is_active', true)
    .maybeSingle());
  return { page, eventType: et || null };
}

/** The service with the add-ons a customer chose; undefined when it can't have them and the refusal is sent. */
async function withChosen(service, ids, res, options) {
  try {
    return await addOns.withAddOns(service, ids, options);
  } catch (err) {
    if (!err.statusCode) throw err;
    res.status(err.statusCode).json({ error: err.code, message: err.message });
    return undefined;
  }
}

// ---------- GET /book/:slug/:eventTypeSlug/slots ----------

router.get('/book/:slug/:eventTypeSlug/slots', requireSchedulingOn, previewLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const { page, eventType: service } = await loadPageEventType(req.params.slug, req.params.eventTypeSlug);
  const eventType = service && await withChosen(service, String(req.query.add_ons || '').split(',').filter(Boolean), res);
  if (eventType === undefined) return undefined;
  // Switched off or paused: the answer older apps know, with what else the business offers for this service, if anything.
  const instead = async () => {
    const other = isValidSlug(req.params.slug) && isValidSlug(req.params.eventTypeSlug)
      ? await otherWays({ slug: req.params.slug, eventTypeSlug: req.params.eventTypeSlug, viewerId: req.user?.id }) : null;
    if (other) res.set('Cache-Control', 'private, no-store');
    return other ? { other_ways: other } : {};
  };
  if (!page || !eventType) return res.status(404).json({ error: 'NOT_FOUND', ...await instead() });
  const from = req.query.from;
  const to = req.query.to;
  if (!from || !to) return res.status(400).json({ error: 'MISSING_RANGE', message: 'from and to are required.' });
  const tz = req.query.tz || page.timezone;
  // Paused page: no bookable times, surface the paused state instead of an empty grid.
  if (page.is_paused) {
    return res.json({ eventType: await publicEventType(eventType), timezone: tz, status: 'paused', slots: [], ...await instead() });
  }
  // Multi-duration event types: the grid must be generated at the length the invitee picked,
  // otherwise the slots offered here can't be booked. Ignored unless it is one of
  // eventType.durations.
  const requestedDuration = Number.parseInt(req.query.duration_min, 10);
  const times = (first, last) => availabilityService.computeSlots({
    ownerType: eventType.owner_type,
    ownerId: eventType.owner_id,
    eventType,
    from: first,
    to: last,
    viewerTimezone: tz,
    durationMin: addOns.lengthWith(eventType, requestedDuration),
  });
  const [slots, view, extras] = await Promise.all([times(from, to), publicEventType(eventType, true),
    // One that can't be read now leaves the service as it is, without them.
    addOns.offeredOn(service).catch(() => [])]);
  noteNoTimes(req, { eventType, slots, tz, times });
  // Who could host is internal. A service shared out among several people names them, by an id of this service's own.
  res.json({
    eventType: extras.length ? { ...view, add_ons: extras.map(addOns.view) } : view,
    timezone: tz,
    status: 'active',
    ...await withHosts(eventType, slots),
  });
}));

// ---------- POST /book/:slug/:eventTypeSlug ----------

const createSchema = Joi.object({
  expected_actor_id: Joi.string().uuid().lowercase().allow(null),
  terms_revision: Joi.string().hex().length(64),
  start_at: Joi.string().isoDate().required(),
  duration_min: Joi.number().integer().min(5).max(1440),
  name: Joi.string().trim().min(1).max(200).required(),
  email: Joi.string().email().max(320),
  // Paying without an account: the receipt goes here. In place of `email`, or the same.
  guest_email: Joi.string().email().max(320),
  client_request_id: Joi.string().uuid(),
  phone: Joi.string().max(40).allow('', null),
  timezone: Joi.string().max(64).allow('', null),
  answers: Joi.object().unknown(true).default({}),
  address: Joi.string().allow('', null), // where a business should come to, when its event type says address_needed
  // A clipped mail coupon to take off a business's service paid for when it is booked (Wave E).
  offer_redemption_id: Joi.string().uuid().allow(null),
  // The same coupon by the code printed on it.
  offer_code: Joi.string().trim().max(40).allow('', null),
  // One session of a package the signed-in customer bought: nothing is charged.
  credit_id: Joi.string().uuid().allow(null),
  // Who they want to do it: an id from `hosts` (GET .../slots).
  requested_host_id: Joi.string().uuid().allow(null),
  // What they add to the service (`add_ons` of GET .../slots), and the two sums they were shown with it: to pay now, and in all.
  add_on_ids: Joi.array().items(Joi.string().max(64)).max(addOns.MOST),
  expected_now_cents: Joi.number().integer().min(0),
  expected_total_cents: Joi.number().integer().min(0),
  // The `?source=` of the link the customer came by. Only 'mcp_agent' means anything here (wayInOf).
  source: Joi.string().max(40).allow('', null),
}).or('email', 'guest_email');
const validateBooking = validate(createSchema, { hide: ['expected_actor_id'] });

/** How a booking's customer found the business, when their link said: a link from Pantopus's MCP server, or nothing. */
const wayInOf = (req) => (req.body.source === 'mcp_agent' ? 'mcp_agent' : null);

/**
 * Someone paying for this without an account: { guest, receipt }; null for everyone else, who books as before. Throws
 * ({ statusCode, code, message }) what they are told when they can't. A session that can't be checked is never a guest.
 */
async function guestOf(eventType, req) {
  const { guest_email: email } = req.body;
  if (!email || req.user || !payments.isPriced(eventType) || req.body.credit_id) return null;
  if (req.authUnavailable) throw guestCheckout.fail(503, 'UNAVAILABLE', "We couldn't check your sign-in. Please try again in a moment.");
  if (eventType.owner_type !== 'business') throw guestCheckout.fail(403, 'PAYMENT_REQUIRES_SIGNIN', 'Paid bookings require you to sign in first.');
  if (req.body.email && normalizeEmail(req.body.email) !== normalizeEmail(email)) {
    throw guestCheckout.fail(422, 'VALIDATION', 'Use one email address for this booking.');
  }
  const guest = guestCheckout.guestFrom({ ...req.body, guest_name: req.body.name });
  const receipt = await guestCheckout.receiptTokenFor('booking', `${eventType.id}:${Date.parse(req.body.start_at)}`, guest.requestId);
  return { guest: guestCheckout.guestPayer(guest, receipt).guest, receipt };
}
/** From here on a coupon's typed code is the coupon it stands for. Throws what they are told when it stands for none. */
async function readCouponCode(eventType, req) {
  if (!req.body.offer_code) return;
  req.body.offer_redemption_id = await couponFrom(req.body, { businessUserId: eventType.owner_id, buyerId: req.user?.id || null });
}
/** The email a booking is made with. */
const emailOf = (req) => normalizeEmail(req.body.email || req.body.guest_email);

/**
 * Whose booking it is. A free one belongs to the signed-in account only when the email typed is its own, as always. One
 * that is paid for, or that uses their package, is theirs whatever contact email they typed: it is their card, or theirs.
 */
function inviteeUserIdFor(eventType, req) {
  if (!req.user?.id) return null;
  if (payments.isPriced(eventType) || req.body.credit_id) return req.user.id;
  return normalizeEmail(req.user.email) === emailOf(req) ? req.user.id : null;
}

/** What the answer says besides the booking: who was chosen (while they still do it), and what is left of the package used. */
const extrasOf = (result, host, guest, inviteeUserId) => ({
  ...(guest ? { guest_receipt_token: guest.receipt.token } : {}),
  ...(host && result.booking.policy_snapshot?.selected_host_only && result.booking.host_user_id === host.userId ? { host_name: host.name } : {}),
  ...(result.credit ? { credit: result.credit } : {}),
  ...(!guest && inviteeUserId && result.booking.invitee_user_id === inviteeUserId
    && !result.again && result.clientSecret && result.coupon_reservation_version
    ? { coupon_reservation_version: result.coupon_reservation_version } : {}),
});

/** A guest's checkout counts towards their network's limit on guest payments; any other booking doesn't. */
const guestStart = (req, res, next) => (req.body?.guest_email ? guestCheckout.guestStartLimiter(req, res, next) : next());

/** The customer's address, or null when this isn't done at theirs; undefined when it was needed and the refusal is sent. */
function addressOr422(eventType, req, res) {
  try {
    return customerAddress(eventType, req.body.address);
  } catch (err) {
    if (!err.statusCode) throw err;
    res.status(err.statusCode).json({ error: err.code, message: err.message });
    return undefined;
  }
}

/**
 * Why a time can't be booked, as whoever asked reads it. Someone who isn't signed in may have booked it themself a moment
 * ago and lost the answer. They are never told whether: an email and a time are anyone's to type.
 */
function takenWords(err, eventType, inviteeUserId) {
  const taken = ['SLOT_TAKEN', 'SLOT_UNAVAILABLE', 'SLOT_FULL'].includes(err.code);
  if (inviteeUserId || eventType.owner_type !== 'business' || !schedulingOn()) return err.message;
  if (taken) return "That time isn't free any more. If you've just booked it, it's in your email.";
  return ['LINK_USED', 'NOT_FOUND'].includes(err.code) ? "This link has been used. If you've just booked with it, it's in your email." : err.message;
}

/** What a customer sent to book with. Throws { statusCode, code, message } when its address won't do. */
function bookingDetails(eventType, req, inviteeUserId, host = null) {
  return {
    startIso: req.body.start_at,
    chosenHost: host,
    creditId: req.body.credit_id || null,
    durationMin: req.body.duration_min,
    invitee: { user_id: inviteeUserId, name: req.body.name, email: emailOf(req), phone: req.body.phone, timezone: req.body.timezone },
    intakeAnswers: req.body.answers,
    offerRedemptionId: req.body.offer_redemption_id || null,
    address: customerAddress(eventType, req.body.address),
  };
}

// A one-off link used up this recently may be one whose booking the other of two taps is still making.
const JUST_USED_MS = 10 * 1000;

// Both a lost reply and a losing concurrent tap can arrive before the winning
// booking is visible. Only the same account or guest receipt can resume it.
async function usedByThem(eventType, req, inviteeUserId, { host, guest, link, wait = false }) {
  const startMs = Date.parse(req.body.start_at);
  if (!link?.consumed_at || (!inviteeUserId && !guest) || eventType.owner_type !== 'business' || !Number.isFinite(startMs)) return null;
  const details = () => bookingDetails(eventType, req, inviteeUserId, host);
  for (let tries = wait ? 6 : 1; ; tries -= 1) {
    const made = guest
      ? await bookingService.guestBooked(eventType, { ...details(), eventType }, guest.receipt, link)
      : await bookingService.alreadyBooked(eventType, startMs, req.user, details, link);
    if (made || tries <= 1) return made;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** The answer to a booking just made: a business's, with where it is. Its own customer is asking. */
async function bookedWhere(booking, eventType) {
  if (booking.owner_type !== 'business') return {};
  return { where_text: bookingWhere(booking, eventType, await placesFor([booking]), 'customer') };
}

async function nearestAlternatives(eventType, aroundIso, tz, host, durationMin) {
  try {
    const from = new Date(Date.parse(aroundIso)).toISOString();
    const to = new Date(Date.parse(aroundIso) + 3 * 24 * 60 * 60 * 1000).toISOString();
    const slots = await availabilityService.computeSlots({
      ownerType: eventType.owner_type, ownerId: eventType.owner_id, eventType, from, to, viewerTimezone: tz, durationMin,
    });
    return slots.filter((s) => !host || s.eligibleHosts.includes(host.userId)).slice(0, 4).map((s) => ({ start: s.start, end: s.end, startLocal: s.startLocal }));
  } catch (_e) {
    return [];
  }
}

// ---------- one-off / single-use links (/book/o/:token) ----------
// Registered BEFORE the generic /book/:slug/:eventTypeSlug routes so the 3-segment paths
// (/book/o/<token> vs /book/<slug>/<eventType>) don't collide.
async function loadByOneOffToken(rawToken, { used = false } = {}) {
  const tokenHash = hashToken(rawToken);
  const tok = found('link', await supabaseAdmin
    .from('BookingToken')
    .select('*')
    .eq('token_hash', tokenHash)
    .eq('kind', 'one_off')
    .maybeSingle());
  if (!tok || !tok.event_type_id) return null;
  if (tok.expires_at && new Date(tok.expires_at) < new Date()) return null;
  // Used up, unless the booking that used it was never paid for and has been let go.
  if (tok.single_use && tok.consumed_at && !used && !(await bookingService.linkIsFree(tok))) return null;
  const service = found('service', await supabaseAdmin.from('EventType').select('*, page:page_id(owner_type, owner_id)')
    .eq('id', tok.event_type_id).eq('is_active', true).maybeSingle());
  if (!service) return null;
  const { page, ...et } = service;
  if (!page || page.owner_type !== et.owner_type || page.owner_id !== et.owner_id) return null;
  // A draft or closed business takes no bookings through a one-off link either (as on its booking page).
  if (et.owner_type === 'business' && await unpublished(et.owner_id)) return null;
  return { tok, eventType: et };
}

// A link limits the calendar to the times offered. It does not reserve them.
// Check each length against the ordinary grid, including buffers and seats.
// Group nearby offers so a list of times doesn't require a read per time.
async function availableOffers(eventType, offers, viewerTimezone) {
  const now = Date.now();
  const durations = eventType.durations || [eventType.default_duration];
  const groups = new Map();
  for (const offer of offers) {
    const start = Date.parse(offer.start);
    const end = Date.parse(offer.end);
    const minutes = (end - start) / 60000;
    if (!(start > now) || !durations.includes(minutes)) continue;
    const key = minutes + '/' + new Date(start).toISOString().slice(0, 7);
    if (!groups.has(key)) groups.set(key, { minutes, starts: new Set() });
    groups.get(key).starts.add(start);
  }

  const available = [];
  for (const { minutes, starts } of groups.values()) {
    const slots = await availabilityService.computeSlots({
      ownerType: eventType.owner_type, ownerId: eventType.owner_id, eventType,
      from: new Date(Math.min(...starts)).toISOString(),
      to: new Date(Math.max(...starts) + minutes * 60000).toISOString(),
      durationMin: minutes, viewerTimezone,
    });
    for (const { start, end, startLocal } of slots) {
      // A staff identifier or an unoffered time must never leave the calendar.
      if (starts.has(Date.parse(start)) && Date.parse(end) - Date.parse(start) === minutes * 60000) {
        available.push({ start, end, startLocal });
      }
    }
  }
  return available.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || Date.parse(a.end) - Date.parse(b.end));
}

router.get('/book/o/:token', requireSchedulingOn, previewLimiter, asyncHandler(async (req, res) => {
  const ctx = await loadByOneOffToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND', status: 'expired', message: 'This link is invalid, already used, or expired.' });
  const { tok, eventType } = ctx;
  const tz = req.query.tz || 'UTC';
  let slots;
  if (tok.offered_slots && tok.offered_slots.length) {
    slots = await availableOffers(eventType, tok.offered_slots, tz);
  } else {
    const from = req.query.from || new Date().toISOString();
    const to = req.query.to || new Date(Date.now() + (eventType.max_horizon_days || 60) * 24 * 60 * 60 * 1000).toISOString();
    const computed = await availabilityService.computeSlots({ ownerType: eventType.owner_type, ownerId: eventType.owner_id, eventType, from, to, viewerTimezone: tz });
    slots = computed;
  }
  const offered = Boolean(tok.offered_slots && tok.offered_slots.length);
  res.json({ eventType: await publicEventType(eventType, true), single_use: tok.single_use,
    // Times the business picked itself say nothing of who is free, so there is nobody to choose.
    ...(offered ? { hosts: [], slots } : await withHosts(eventType, slots)) });
}));

// A signed-in customer must never become an anonymous booking if their session expires
// between choosing a provider and confirming. A guest with no session can still book.
function checkBookingSession(req, eventType) {
  // This is the reviewer, not the invitee. A signed-in person may still book for someone else.
  // Older callers omit it. Explicit null means the review was signed out.
  const expected = req.body.expected_actor_id;
  if (expected === undefined && eventType.owner_type !== 'business') return;
  if (req.authUnavailable) {
    throw new bookingService.BookingError("We couldn't check your sign-in. Please try again in a moment.", 503, 'UNAVAILABLE');
  }
  const ended = !req.user && (req.authRejected || req.cookies?.pantopus_session === '1');
  if (expected !== undefined && (ended || expected !== (req.user?.id ?? null))) {
    throw new bookingService.BookingError('Your sign-in changed. Review the booking again.', 409, 'BOOKING_SESSION_CHANGED');
  }
  if (ended) {
    throw new bookingService.BookingError('Sign in again to confirm this booking.', 401, 'SESSION_REFRESH_REQUIRED');
  }
}

// The review cannot grant permission or hold a slot. Recheck it before a
// checkout retry, a coupon, or the claim on a single-use invitation.
async function assertBookingReview(req, eventType) {
  checkBookingSession(req, eventType);
  await bookingService.assertMayBook(eventType, req.user);
  // With an add-on that isn't offered any more there are no terms of today to compare with: that is refused later.
  const reviewed = eventType.added?.gone ? null : req.body.terms_revision;
  if (reviewed && reviewed !== (await publicEventType(eventType, true)).terms_revision) {
    throw new bookingService.BookingError(
      'The service changed. Review the current price, terms and available times before booking.',
      409, 'BOOKING_TERMS_CHANGED',
    );
  }
}

// optionalAuth must run BEFORE bookingWriteLimiter on these write chains: the limiter keys on
// req.user?.id || req.ip, so with the old order a signed-in caller was always keyed by IP —
// one NAT'd office shared a single 20-writes/10-min bucket and one abuser could exhaust it
// for every neighbor. (Token-manage routes have no auth and stay IP-keyed by design.)
router.post('/book/o/:token', requireSchedulingOn, optionalAuth, bookingWriteLimiter, guestStart, samePress, validateBooking, asyncHandler(async (req, res) => {
  const ctx = await loadByOneOffToken(req.params.token, { used: true });
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND', message: 'This link is invalid, already used, or expired.' });
  const { tok, eventType } = ctx;
  if (req.body.add_on_ids?.length) return res.status(422).json({ error: 'ADD_ONS_NOT_HERE', message: "Add-ons can't be booked with this link." });
  if (tok.offered_slots && tok.offered_slots.length) {
    const requested = Date.parse(req.body.start_at);
    const offered = tok.offered_slots.filter((s) => Date.parse(s.start) === requested);
    if (!offered.length) {
      return res.status(400).json({ error: 'SLOT_NOT_OFFERED', message: 'Please choose one of the offered times.' });
    }
    // A different service length, including a new default, is a different offer.
    // Check before replaying a checkout or claiming a single-use link.
    const minutes = req.body.duration_min ?? eventType.default_duration;
    if (!(eventType.durations || [eventType.default_duration]).includes(minutes)) {
      return res.status(400).json({ error: 'BAD_DURATION', message: 'Unsupported duration.' });
    }
    const ends = new Set(offered.map((s) => Date.parse(s.end)));
    if ((!req.body.duration_min && ends.size > 1) || !ends.has(requested + minutes * 60000)) {
      return res.status(409).json({ error: 'SLOT_NOT_OFFERED', message: 'That visit length does not match the offer. Please check the time with the provider.' });
    }
  }
  const inviteeEmail = emailOf(req);
  const inviteeUserId = inviteeUserIdFor(eventType, req);
  let host = null;
  let guest = null;
  const answer = async (result) => res.status(result.again ? 200 : 201).json({
    booking: { id: result.booking.id, status: result.booking.status, start_at: result.booking.start_at, end_at: result.booking.end_at },
    ...await bookedWhere(result.booking, eventType),
    eventType: await publicEventType(eventType),
    manageToken: result.manageToken,
    clientSecret: result.clientSecret || null,
    ...extrasOf(result, host, guest, inviteeUserId),
  });
  const refuse = (err) => res.status(err.statusCode).json({ error: err.code || 'ERROR', message: takenWords(err, eventType, inviteeUserId) });
  try {
    await assertBookingReview(req, eventType);
    host = await chosenHost(eventType, req.body.requested_host_id);
    if (host) await bookingService.assertMayBook(eventType, req.user, host.userId);
    guest = await guestOf(eventType, req);
    await readCouponCode(eventType, req);
    // A link that is used up may have been used by this very person, whose answer was lost.
    if (tok.single_use && tok.consumed_at) {
      // Used up a moment ago, its booking may still be being made, by the other of two taps.
      const made = await usedByThem(eventType, req, inviteeUserId, {
        host, guest, link: tok, wait: Date.now() - Date.parse(tok.consumed_at) < JUST_USED_MS,
      });
      if (made) return await answer(made);
      // The booking made by this use of the link was never paid for and is let go (they chose someone else, or took too
      // long): the link is good again, for any of its times.
      if (!(await bookingService.linkIsFree(tok))) return res.status(404).json({ error: 'NOT_FOUND', message: takenWords({ code: 'NOT_FOUND', message: 'This link is invalid, already used, or expired.' }, eventType, inviteeUserId) });
      await supabaseAdmin.from('BookingToken').update({ consumed_at: null }).eq('id', tok.id).eq('consumed_at', tok.consumed_at);
    }
  } catch (err) {
    if (!err.statusCode) throw err;
    return refuse(err);
  }
  const address = addressOr422(eventType, req, res);
  if (address === undefined) return undefined;
  // Claim a single-use token atomically (consumed_at IS NULL guard) before creating the booking.
  let link = null;
  if (tok.single_use) {
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from('BookingToken')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', tok.id)
      .is('consumed_at', null)
      .select('id, consumed_at');
    if (claimError) throw claimError;
    link = claimed?.[0] || null;
    if (!claimed || !claimed.length) {
      try {
        const { data: used, error } = await supabaseAdmin.from('BookingToken').select('id, consumed_at').eq('id', tok.id).maybeSingle();
        if (error) throw error;
        const made = await usedByThem(eventType, req, inviteeUserId, { host, guest, link: used, wait: true });
        if (made) return await answer(made);
      } catch (err) {
        if (!err.statusCode) throw err;
        return refuse(err);
      }
      return refuse({ statusCode: 409, code: 'LINK_USED', message: 'This single-use link has already been used.' });
    }
  }
  // A guest booking can exist even if writing its receipt failed. Only
  // return an empty claim, and never clear a later use of the same link.
  const restoreIfEmpty = async () => {
    if (!link || await bookingService.bookingForLinkUse({ ...tok, ...link })) return;
    const { error } = await supabaseAdmin.from('BookingToken').update({ consumed_at: null })
      .eq('id', link.id).eq('consumed_at', link.consumed_at);
    if (error) throw error;
  };
  let booked = false;
  const book = (args) => (guest ? bookingService.bookAsGuest({ ...args, guest: guest.guest }, guest.receipt) : bookingService.bookOnce(args, req.user));
  try {
    const result = await book({
      eventType,
      page: null,
      startIso: req.body.start_at,
      durationMin: req.body.duration_min,
      invitee: { user_id: inviteeUserId, name: req.body.name, email: inviteeEmail, phone: req.body.phone, timezone: req.body.timezone },
      intakeAnswers: req.body.answers,
      createdVia: 'one_off',
      linkToken: link,
      offerRedemptionId: req.body.offer_redemption_id || null,
      actorUserId: inviteeUserId,
      address,
      chosenHost: host,
      creditId: req.body.credit_id || null,
    });
    booked = true;
    // An earlier booking made independently did not use this link.
    if (result.again) await restoreIfEmpty();
    await answer(result);
  } catch (err) {
    // Released when nothing was booked with it. Once something was, it stays used, whatever failed in answering.
    if (!booked) await restoreIfEmpty();
    if (booked) throw err; // it was made: never "Could not create the booking."
    if (err.statusCode) return refuse(err);
    logger.error('[schedulingPublic] one-off booking failed', { error: err.message });
    return res.status(500).json({ error: 'INTERNAL', message: 'Could not create the booking.' });
  }
}));

router.post('/book/:slug/:eventTypeSlug', requireSchedulingOn, optionalAuth, bookingWriteLimiter, guestStart, samePress, validateBooking, asyncHandler(async (req, res) => {
  const { page, eventType: service } = await loadPageEventType(req.params.slug, req.params.eventTypeSlug);
  if (!page || !service) return res.status(404).json({ error: 'NOT_FOUND' });
  if (page.is_paused) return res.status(409).json({ error: 'PAGE_PAUSED', message: 'This page is not accepting bookings right now.' });
  // One that isn't offered any more is refused after looking for the booking they may already have with it, too.
  const eventType = await withChosen(service, req.body.add_on_ids, res, { late: true });
  if (eventType === undefined) return undefined;
  // They send the service's own length. What they added comes on top here.
  const durationMin = addOns.lengthWith(eventType, req.body.duration_min);
  const inviteeEmail = emailOf(req);
  const inviteeUserId = inviteeUserIdFor(eventType, req);

  let host = null;
  try {
    // With add-ons, terms that changed are refused only after looking for the booking they may already have (bookingService.assertSumsShown).
    const changed = await assertBookingReview(req, eventType).catch((err) => {
      if (!eventType.added || err.code !== 'BOOKING_TERMS_CHANGED') throw err;
      return err;
    });
    const address = addressOr422(eventType, req, res);
    if (address === undefined) return undefined;
    host = await chosenHost(eventType, req.body.requested_host_id);
    if (host) await bookingService.assertMayBook(eventType, req.user, host.userId);
    const guest = await guestOf(eventType, req);
    await readCouponCode(eventType, req);
    const args = {
      eventType,
      page,
      startIso: req.body.start_at,
      durationMin,
      shown: eventType.added ? { now: req.body.expected_now_cents, total: req.body.expected_total_cents, changed } : null,
      invitee: {
        user_id: inviteeUserId,
        name: req.body.name,
        email: inviteeEmail,
        phone: req.body.phone,
        timezone: req.body.timezone || page.timezone,
      },
      intakeAnswers: req.body.answers,
      createdVia: 'public_link',
      actorUserId: inviteeUserId,
      address,
      offerRedemptionId: req.body.offer_redemption_id || null,
      chosenHost: host,
      creditId: req.body.credit_id || null,
      wayIn: wayInOf(req),
    };
    const result = guest ? await bookingService.bookAsGuest({ ...args, guest: guest.guest }, guest.receipt) : await bookingService.bookOnce(args, req.user);
    res.status(result.again ? 200 : 201).json({
      booking: {
        id: result.booking.id,
        status: result.booking.status,
        start_at: result.booking.start_at,
        end_at: result.booking.end_at,
        requires_approval: result.booking.status === 'pending',
        policy_snapshot: result.booking.policy_snapshot || null,
      },
      ...await bookedWhere(result.booking, eventType),
      eventType: { ...await publicEventType(result.eventType || eventType), ...(eventType.added ? { name: serviceNameOf(result.booking, eventType) } : {}) },
      page: { confirmation_message: page.confirmation_message || null, timezone: page.timezone },
      manageToken: result.manageToken,
      clientSecret: result.clientSecret || null,
      ...extrasOf(result, host, guest, inviteeUserId),
    });
  } catch (err) {
    // On a slot conflict, hand back a few nearest open times for the "Slot Taken" screen.
    const code = err.code === 'DAILY_CAP_REACHED' ? 'SLOT_UNAVAILABLE' : err.code;
    if (err.statusCode === 409 && ['SLOT_TAKEN', 'SLOT_UNAVAILABLE', 'SLOT_FULL', 'HOST_UNAVAILABLE'].includes(code)) {
      const alternatives = await nearestAlternatives(eventType, req.body.start_at, req.body.timezone || page.timezone, host, durationMin);
      return res.status(409).json({ error: code, message: takenWords({ code, message: err.message }, eventType, inviteeUserId), alternatives });
    }
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message, ...err.theirs });
    logger.error('[schedulingPublic] create booking failed', { error: err.message });
    return res.status(500).json({ error: 'INTERNAL', message: 'Could not create the booking.' });
  }
}));

// ---------- token-based manage endpoints ----------

/**
 * The booking a manage link opens. A link works until 90 days after its booking starts (bookingService.manageLinkUntilMs),
 * read from the booking itself, so moving a visit moves that day and opening a link never extends it. Past that the
 * link is `closed`: null unless the caller only reads (`closedOk`), and then only for the booking's own customer.
 */
async function loadByManageToken(rawToken, { closedOk = false } = {}) {
  const tokenHash = hashToken(rawToken);
  const tok = found('link', await supabaseAdmin
    .from('BookingToken')
    .select('*')
    .eq('token_hash', tokenHash)
    .eq('kind', 'manage')
    .maybeSingle());
  if (!tok || !tok.booking_id) return null;
  const ctx = await bookingService.getBookingContext(tok.booking_id, { strict: true }).catch((err) => { throw unread('booking', err); });
  if (!ctx) return null;
  const closed = Date.now() >= bookingService.manageLinkUntilMs(ctx.booking);
  if (closed && !closedOk) return null;
  return { token: tok, ...ctx, closed };
}

/** Whether a closed link may still be read: by the customer who booked it, signed in. A check that fails says no. */
async function mayReadClosed(booking, user) {
  if (!user?.id) return false;
  return bookingService.isTheirs(booking, user).catch((err) => {
    logger.warn('[schedulingPublic] closed booking link unchecked', { bookingId: booking.id, error: err.message });
    return false;
  });
}

/**
 * The business a booking is with, for the customer who booked it, signed in, to message. Nobody else with the link gets
 * it, nor a customer whose message would be refused: across a block, or to a business that has closed.
 */
async function businessToMessage(booking, viewerId) {
  if (!viewerId || booking.invitee_user_id !== viewerId) return null;
  try {
    const [name, blocked, closed] = await Promise.all([businessNameOf(booking), isBlocked(viewerId, booking.owner_id), isUnpublishedBusiness(booking.owner_id)]);
    return name && !blocked && !closed ? { id: booking.owner_id, name } : null;
  } catch (err) {
    logger.warn('[schedulingPublic] business of a booking unread', { bookingId: booking.id, error: err.message });
    return null;
  }
}

// A manage link may repeat a name still offered on the public service. Never
// return a staff account ID, a stale display name or a name from another page.
async function selectedHostName({ booking, eventType, page, closed }, viewerId) {
  if (closed || !schedulingOn() || booking.owner_type !== 'business' || !booking.host_user_id
    || booking.policy_snapshot?.selected_host_only !== true || !eventType?.is_active
    || !page?.is_live || page.is_paused || page.id !== eventType.page_id
    || page.owner_id !== booking.owner_id || eventType.owner_id !== booking.owner_id) return null;
  try {
    if (await isUnpublishedBusinessPage(page)) return null;
    const person = (await hostChoices(eventType)).find(({ userId }) => userId === booking.host_user_id);
    if (!person) return null;
    for (const id of new Set([viewerId, booking.invitee_user_id])) {
      if (id && (await isBlocked(id, booking.owner_id) || await isBlocked(id, booking.host_user_id))) return null;
    }
    return person.view.name;
  } catch {
    return null;
  }
}

/** The money of a business's booking, for whoever opened its link: the way to pay it only for its customer, and not across a block. */
async function ownMoney(booking, viewerId) {
  const money = (await moneyShown([booking], 'customer', viewerId)).get(booking.id) || null;
  if (money?.pay_now_text && await isBlocked(viewerId, booking.owner_id).catch(() => true)) money.pay_now_text = null;
  return money;
}

/** A closed link's money: what was paid and given back, with no way to pay from it. */
const readOnlyMoney = (money) => (money ? { ...money, pay_now_text: null } : money);

/** A closed link's actions: it is read, never changed. */
const readOnlyActions = ({ refund_estimate_cents: _estimate, cancel_text: _text, ...state }) => ({ ...state, can_cancel: false, can_reschedule: false });

// Anyone with the link opens this; the customer's own address is only for them, signed in. Past its 90 days only that
// customer opens it, to read (`read_only`).
router.get('/booking/:token', previewLimiter, optionalAuth, asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token, { closedOk: true });
  if (!ctx || (ctx.closed && !(await mayReadClosed(ctx.booking, req.user)))) {
    return res.status(404).json({ error: 'NOT_FOUND', message: 'This booking link is invalid or expired.' });
  }
  const { eventType, page, closed } = ctx;
  const booking = withoutAddress(ctx.booking, req.user?.id);

  // Payment summary (for the confirmed-paid receipt + refund estimate), if any.
  let payment = null;
  let taken = null;
  if (booking.payment_id) {
    const p = found('payment', await supabaseAdmin
      .from('Payment')
      .select('id, amount_total, refunded_amount, currency, payment_status, created_at')
      .eq('id', booking.payment_id)
      .maybeSingle());
    taken = p;
    if (p) payment = { amount_total: p.amount_total, currency: p.currency, payment_status: p.payment_status, paid_at: p.created_at };
  }

  res.json({
    booking: {
      id: booking.id,
      status: booking.status,
      start_at: booking.start_at,
      end_at: booking.end_at,
      invitee_name: booking.invitee_name,
      invitee_timezone: await customerZone(booking),
      location_mode: booking.location_mode,
      location_detail: booking.location_detail,
      previous_start_at: booking.previous_start_at,
      ...(booking.policy_snapshot?.selected_host_only === true
        ? { selected_host_name: await selectedHostName(ctx, req.user?.id) } : {}),
      cancel_reason: booking.cancel_reason,
      policy_snapshot: booking.policy_snapshot ? { ...booking.policy_snapshot, walk_in: undefined } : null, // that the shop called them in is the shop's own
      // The new time the business suggested, and the two answers to it (14-ordering-contract.md, section 9).
      ...await newTime.forLink(ctx.booking, page),
    },
    actions: closed ? readOnlyActions(await bookingActionState(booking, eventType, taken)) : await bookingActionState(booking, eventType, taken),
    read_only: closed,
    cancellation_payment: (await cancelOutcome(booking)).answer,
    payment,
    ...(booking.owner_type === 'business' && schedulingOn() ? {
      money: closed ? readOnlyMoney(await ownMoney(booking, req.user?.id)) : await ownMoney(booking, req.user?.id),
      where_text: await whereTextFor(booking, eventType, req.user?.id),
      ...addOns.named(booking),
      business: await businessToMessage(booking, req.user?.id),
      // A quote's visit: its job, for its customer (Cancel job & get refund once the business dropped the visit).
      quote_job: ctx.booking.policy_snapshot?.quote_id ? await require('../services/quotes/quotes').jobForCustomer(ctx.booking, req.user?.id) : null,
    } : {}),
    eventType: eventType ? await bookedServiceView(booking, eventType) : null,
    page: page ? { ...await publicPageView(page), cancellation_policy: pagePolicy(page) } : null,
  });
}));

// Slot grid for the invitee Reschedule flow (excludes this booking's own range).
router.get('/booking/:token/available-slots', previewLimiter, asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND' });
  const { booking, eventType } = ctx;
  if (!req.query.from || !req.query.to || !eventType) return res.json({ slots: [] });
  const slots = await availabilityService.computeSlots({
    ownerType: booking.owner_type,
    ownerId: booking.owner_id,
    eventType: bookingService.eventTypeFor(booking, eventType),
    from: req.query.from,
    to: req.query.to,
    viewerTimezone: req.query.tz || await customerZone(booking),
    excludeBookingId: booking.id,
    hostUserId: booking.host_user_id,
  });
  res.json({ slots: bookingService.otherTimes(booking, slots).map((s) => ({ start: s.start, end: s.end, startLocal: s.startLocal })) });
}));

router.get('/booking/:token/ics', previewLimiter, asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND' });
  const { booking, eventType } = ctx;
  const cancelled = ['cancelled', 'declined'].includes(booking.status);
  const ics = buildIcs({
    uid: booking.id,
    start: booking.start_at,
    end: booking.end_at,
    summary: serviceNameOf(booking, eventType) || 'Appointment',
    description: eventType ? eventType.description || '' : '',
    location: (await placeForGuest(booking, eventType)).calendar,
    // Not the guest's email: the link may have been passed on. The file in their own email names them.
    method: cancelled ? 'CANCEL' : 'REQUEST',
    sequence: booking.ics_sequence || 0, // monotonic iTIP revision (migration 167)
  });
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="invite.ics"');
  res.send(ics);
}));

/** Its checkout ended this booking: the same request sent again books afresh, and isn't given the old booking's answer. */
function forgetBooking(req, res, booking) {
  forgetPresses(req, res, () => {});
  if (booking.invitee_user_id) forgetPressesOf(booking.invitee_user_id);
}

// The guest's payment sheet closed: only Stripe says whether it was paid. A business's booking is charged and confirmed
// here (or by the webhook, or the sweep, whichever is first); asking again is harmless.
router.post('/booking/:token/confirm-payment', previewLimiter, asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND', message: 'This booking link is invalid or expired.' });
  let settled;
  try {
    settled = await bookingService.settlePaidBooking(ctx.booking.id);
  } catch (err) {
    logger.warn('[schedulingPublic] payment check failed', { bookingId: ctx.booking.id, error: err.message });
    return res.status(503).json({ error: 'PAYMENT_CHECK_FAILED', message: "We couldn't confirm this payment yet. Please try again in a moment." });
  }
  const booking = { id: ctx.booking.id, status: (settled ? settled.booking : ctx.booking).status };
  if (settled ? !settled.paid : ctx.booking.owner_type === 'business' || bookingService.hasNoPayment(ctx.booking)) {
    const open = ['pending', 'confirmed'].includes(booking.status);
    if (!open) forgetBooking(req, res, ctx.booking);
    return res.status(409).json({ error: open ? 'PAYMENT_NOT_COMPLETE' : 'BOOKING_CLOSED', booking,
      message: open ? "This payment hasn't gone through yet." : 'This booking was cancelled.' });
  }
  // A guest who sends their receipt token gets what saves it to an account, once their card is charged.
  const guest = req.body?.guest_receipt_token ? await guestCheckout.rowForReceipt(req.body.guest_receipt_token, ['booking']) : null;
  const claim = guest?.row.id === booking.id && guest.payment?.captured_at ? guestCheckout.claimTokenFor(guest) : {};
  res.json({ booking, paid: true, ...claim });
}));

// A time still held for a card payment, given back: as canceling, by whoever has its link. One paid meanwhile stays (409 ALREADY_PAID).
router.post('/booking/:token/let-go', requireSchedulingOn, bookingWriteLimiter, sameMoment, forgetPresses, asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND', message: 'This booking link is invalid or expired.' });
  try {
    await bookingService.dropUnpaid(ctx.booking);
  } catch (err) {
    if (err instanceof bookingService.BookingError) return res.status(err.statusCode).json({ error: err.code, message: err.message });
    logger.warn('[schedulingPublic] held time not let go', { bookingId: ctx.booking.id, error: err.message });
    return res.status(503).json({ error: 'PAYMENT_CHECK_FAILED', message: "We couldn't check this payment. Please try again in a moment." });
  }
  forgetBooking(req, res, ctx.booking);
  return res.json({ ok: true });
}));

// "Finish paying": the way to pay for a booking left unpaid. A manage link alone can't: only the customer, signed in.
router.post('/booking/:token/pay', requireSchedulingOn, optionalAuth, bookingWriteLimiter, asyncHandler(async (req, res) => {
  const unchecked = { error: 'PAYMENT_CHECK_FAILED', message: "We couldn't check this payment. Please try again in a moment." };
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND', message: 'This booking link is invalid or expired.' });
  if (req.authUnavailable) return res.status(503).json(unchecked);
  try {
    const { booking, paid, clientSecret } = await bookingService.finishPaying(ctx.booking, req.user, req.body?.guest_receipt_token);
    return res.json({ booking: { id: booking.id, status: booking.status }, paid, clientSecret });
  } catch (err) {
    if (err.code === 'BOOKING_IN_PROGRESS') {
      return res.status(409).json({ error: 'PAYMENT_IN_PROGRESS', message: 'Your payment is still going through. Please try again in a moment.' });
    }
    if (err.code === 'BOOKING_CLOSED') forgetBooking(req, res, ctx.booking);
    if (err instanceof bookingService.BookingError && err.statusCode < 500) return res.status(err.statusCode).json({ error: err.code, message: err.message });
    logger.warn('[schedulingPublic] way to pay unchecked', { bookingId: ctx.booking.id, error: err.message });
    return res.status(503).json(unchecked);
  }
}));

const tokenRescheduleSchema = Joi.object({ start_at: Joi.string().isoDate().required() });

router.post('/booking/:token/reschedule', bookingWriteLimiter, sameMoment, validate(tokenRescheduleSchema), asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND' });
  try {
    const updated = await bookingService.rescheduleBooking(ctx.booking.id, ctx.booking.invitee_user_id, req.body.start_at, 'invitee');
    res.json({ booking: { id: updated.id, status: updated.status, start_at: updated.start_at, end_at: updated.end_at } });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
}));

const tokenCancelSchema = Joi.object({ reason: Joi.string().max(500).allow('', null) });

router.post('/booking/:token/cancel', bookingWriteLimiter, sameMoment, forgetPresses, validate(tokenCancelSchema), asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND' });
  // A quote's visit: cancelling it alone would leave the job and its deposit as they were. Its customer asks the business.
  if (ctx.booking.owner_type === 'business' && schedulingOn() && ctx.booking.policy_snapshot?.quote_id && ['pending', 'confirmed'].includes(ctx.booking.status)) {
    const name = await businessNameOf(ctx.booking).catch(() => null);
    return res.status(409).json({ error: 'QUOTE_VISIT', message: `This visit is part of your job with ${name || 'the business'}. Message them to change it.` });
  }
  try {
    const updated = await bookingService.cancelBooking(ctx.booking.id, ctx.booking.invitee_user_id, req.body.reason, 'invitee');
    if (ctx.booking.invitee_user_id) forgetPressesOf(ctx.booking.invitee_user_id);
    res.json({ booking: { id: updated.id, status: updated.status }, cancellation_payment: updated.cancellation_payment });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
}));

// One-click unsubscribe from reminder emails (transactional confirmations are still sent).
router.post('/booking/:token/unsubscribe', bookingWriteLimiter, asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx || !ctx.booking.invitee_email) return res.status(404).json({ error: 'NOT_FOUND' });
  // Scoped to this booking's owner: invitee_email is caller-supplied at booking time, so an
  // email_hash-only suppression would let anyone who books with a victim's address mute the
  // victim's reminders platform-wide. Scoping bounds the blast radius to the one page the
  // token actually belongs to.
  const emailHash = hashEmail(ctx.booking.invitee_email);
  const scope = { owner_type: ctx.booking.owner_type, owner_id: ctx.booking.owner_id };
  const existing = found('unsubscribed', await supabaseAdmin
    .from('EmailSuppression')
    .select('id')
    .eq('email_hash', emailHash)
    .eq('owner_type', scope.owner_type)
    .eq('owner_id', scope.owner_id)
    .maybeSingle());
  if (!existing) {
    const { error } = await supabaseAdmin.from('EmailSuppression').insert({ email_hash: emailHash, ...scope, reason: 'invitee_unsubscribe' });
    if (error?.code !== '23505') assertSaved('unsubscribe', error); // a second tap got there first: it is saved
  }
  res.json({ ok: true });
}));

// ---------- waitlist join (public) ----------
const waitlistSchema = Joi.object({
  terms_revision: Joi.string().hex().length(64),
  expected_event_type_id: Joi.string().uuid(),
  name: Joi.string().trim().max(200).allow('', null),
  email: Joi.string().email().max(320).required(),
  account_only: Joi.boolean().strict(),
  client_request_id: Joi.string().uuid({ version: 'uuidv4' }),
  desired_from: Joi.string().isoDate().allow(null),
  desired_to: Joi.string().isoDate().allow(null),
});
router.post('/book/:slug/:eventTypeSlug/waitlist', requireSchedulingOn, optionalAuth, bookingWriteLimiter, samePress, forgetPresses, validate(waitlistSchema), asyncHandler(async (req, res) => {
  // A temporary sign-in outage must not turn an account's request into
  // an email-only entry the customer cannot manage from My bookings.
  if (req.authUnavailable) {
    return res.status(503).json({ error: 'AUTH_UNAVAILABLE', message: "We couldn't check your sign-in. Please try again in a moment." });
  }
  // Keep a signed-in request manageable from My bookings. An expired session
  // or a changed account must never silently turn it into an email invitation.
  const email = normalizeEmail(req.body.email);
  const inviteeUserId = req.user?.id && normalizeEmail(req.user.email) === email ? req.user.id : null;
  const staleSession = !req.user && req.cookies?.pantopus_session === '1';
  if (req.authRejected || staleSession || (req.body.account_only && !inviteeUserId)) {
    return res.status(409).json({ error: 'WAITLIST_ACCOUNT_CHANGED', message: 'Check your sign-in and use the email on your account.' });
  }
  const { page, eventType } = await loadPageEventType(req.params.slug, req.params.eventTypeSlug);
  if (!page || !eventType) return res.status(404).json({ error: 'NOT_FOUND' });
  try {
    await bookingService.assertMayBook(eventType, req.user);
  } catch (err) {
    if (!err.statusCode) throw err;
    return res.status(err.statusCode).json({ error: err.code, message: err.message });
  }
  // Either slug can be reassigned while the customer is deciding. Never give
  // their contact details to a different service or an unlisted quote visit.
  const expected = req.body.expected_event_type_id;
  // The same service can change price or policy while the waitlist sheet is open.
  // Use the same public terms the customer reviewed when choosing a time.
  const reviewed = req.body.terms_revision;
  if (eventType.visibility !== 'public' || eventType.owner_type !== page.owner_type
    || eventType.owner_id !== page.owner_id || (expected && expected.toLowerCase() !== eventType.id)
    || (reviewed && reviewed !== (await publicEventType(eventType, true)).terms_revision)) {
    return res.status(409).json({ error: 'WAITLIST_SERVICE_CHANGED', message: 'Refresh the page and check the service before joining.' });
  }
  // Older clients took any opening and sent neither bound. A finish-by is
  // inclusive of the whole service, even when the customer is already free.
  if (page.is_paused) {
    return res.status(422).json({ error: 'PAGE_PAUSED', message: 'This page is not accepting waitlist requests right now.' });
  }
  const { desired_from: from, desired_to: to } = req.body;
  const earliest = Math.max(Date.now(), from ? Date.parse(from) : 0);
  const [shortest] = waitlistLengths(eventType);
  if (!shortest || (to && Date.parse(to) - earliest < shortest * 60000)) {
    return res.status(422).json({ error: 'INVALID_WAITLIST_WINDOW', message: 'Choose a future time range long enough for this service.' });
  }
  // Use one primary key per consented attempt. Different requests can still have
  // the same service and time window, including two people sharing one inbox.
  const key = req.body.client_request_id;
  const id = key && require('../services/businessMoney/invoicePayments').uuidFrom(`waitlist:${key.toLowerCase()}`);
  const entry = {
    event_type_id: eventType.id,
    owner_type: eventType.owner_type,
    owner_id: eventType.owner_id,
    invitee_user_id: inviteeUserId,
    invitee_name: req.body.name || null,
    invitee_email: email,
    desired_from: from || null,
    desired_to: to || null,
  };
  res.set('Cache-Control', 'private, no-store');
  // Somebody who already has every booking this service allows them would wait for nothing: no opening can be booked. Said
  // only to the account itself; for an email alone it would tell a stranger about somebody's booking. A request that was
  // saved before gets its receipt below.
  if (inviteeUserId) {
    const { data: saved, error: savedError } = id
      ? await supabaseAdmin.from('SchedulingWaitlist').select('id').eq('id', id).maybeSingle() : { data: null };
    if (savedError) throw savedError;
    try {
      if (!saved) await bookingService.assertWaitlistInvitee(eventType, { user_id: inviteeUserId, email });
    } catch (err) {
      if (!err.statusCode) throw err;
      const full = err.code === 'PER_BOOKER_CAP_REACHED';
      return res.status(full ? 422 : err.statusCode).json({
        error: err.code,
        message: full ? 'You already have as many bookings as this service allows at a time. See them in My bookings.' : err.message,
      });
    }
  }
  const { data, error } = await supabaseAdmin.from('SchedulingWaitlist')
    .insert(id ? { ...entry, id } : entry).select('id, status').single();
  if (!error) return res.status(201).json({ waitlist: data });
  if (!id || error.code !== '23505') throw error;

  // Never turn a retry into a new opt-in, or return another account's receipt.
  const { data: prior, error: readError } = await supabaseAdmin.from('SchedulingWaitlist')
    .select('id, status, notified_at, event_type_id, owner_type, owner_id, invitee_user_id, invitee_name, invitee_email, desired_from, desired_to')
    .eq('id', id).maybeSingle();
  if (readError) throw readError;
  const same = prior && prior.status === 'waiting' && !prior.notified_at && Object.keys(entry).every((field) => {
    if (field === 'desired_from' || field === 'desired_to') {
      return entry[field] === null ? prior[field] === null : Date.parse(entry[field]) === Date.parse(prior[field]);
    }
    return prior[field] === entry[field];
  });
  if (!same) {
    return res.status(409).json({ error: 'WAITLIST_REQUEST_CHANGED', message: 'Check your waitlist request before starting another one.' });
  }
  return res.json({ waitlist: { id: prior.id, status: prior.status } });
}));

// ---------- proposed-reschedule accept / decline (invitee, via manage token) ----------

/** The booking after an answer to a suggested time, as the link's page shows it. */
async function answeredBooking(bookingId) {
  const { booking, page } = await bookingService.getBookingContext(bookingId);
  return { id: booking.id, status: booking.status, start_at: booking.start_at, end_at: booking.end_at, ...await newTime.forLink(booking, page) };
}

/**
 * An answer to a suggested time by the rules the apps have (services/scheduling/newTime.js). Answers false when they don't hold
 * for this booking, and nothing was sent. Every answer carries the booking as it stands, a refusal too.
 */
async function answerNewTime(res, ctx, said) {
  try {
    if (!(await newTime.answerByLink(ctx.booking, ctx.page, said))) return false;
  } catch (err) {
    if (!err.statusCode) throw err;
    const booking = await answeredBooking(ctx.booking.id).catch(() => null);
    res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message, ...(booking ? { booking } : {}) });
    return true;
  }
  res.json({ booking: await answeredBooking(ctx.booking.id) });
  return true;
}

// Their yes or no to the time that was on the page (14-ordering-contract.md, section 9).
router.post('/booking/:token/new-time', bookingWriteLimiter, validate(Joi.object({ start_at: Joi.string().isoDate().required(), accept: Joi.boolean().required() })), asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (ctx && await answerNewTime(res, ctx, { startAt: req.body.start_at, accept: req.body.accept })) return;
  res.status(404).json({ error: 'NOT_FOUND', message: 'This booking link is invalid or expired.' });
}));

// The two older answers name no time: they are for the one suggested now, and only while no other was suggested before it.
async function refuseUnclear(res, ctx) {
  if (!newTime.isUnclear(ctx.booking)) return false;
  res.status(409).json({ error: 'NEW_TIME_CHANGED', message: newTime.UNCLEAR, booking: await answeredBooking(ctx.booking.id) });
  return true;
}
router.post('/booking/:token/accept-reschedule', bookingWriteLimiter, asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND' });
  if (await refuseUnclear(res, ctx)) return;
  if (await answerNewTime(res, ctx, { accept: true })) return;
  try {
    const updated = await bookingService.acceptProposedReschedule(ctx.booking.id, ctx.booking.invitee_user_id);
    res.json({ booking: { id: updated.id, status: updated.status, start_at: updated.start_at, end_at: updated.end_at } });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ error: err.code || 'ERROR', message: err.message });
    throw err;
  }
}));
router.post('/booking/:token/decline-reschedule', bookingWriteLimiter, asyncHandler(async (req, res) => {
  const ctx = await loadByManageToken(req.params.token);
  if (!ctx) return res.status(404).json({ error: 'NOT_FOUND' });
  if (await refuseUnclear(res, ctx)) return;
  if (await answerNewTime(res, ctx, { accept: false })) return;
  const updated = await bookingService.declineProposedReschedule(ctx.booking.id);
  res.json({ booking: { id: updated.id, status: updated.status } });
}));

// ---------- meeting polls (public view + vote) ----------
router.get('/poll/:id', previewLimiter, asyncHandler(async (req, res) => {
  const poll = UUID.test(req.params.id)
    ? found('poll', await supabaseAdmin.from('SchedulingPoll').select('id, title, description, duration_min, status, finalized_start_at').eq('id', req.params.id).maybeSingle()) : null;
  if (!poll) return res.status(404).json({ error: 'NOT_FOUND' });
  const [options, votes] = (await Promise.all([
    supabaseAdmin.from('SchedulingPollOption').select('id, start_at, end_at').eq('poll_id', poll.id).order('start_at'),
    // No voter_name on the public payload: this endpoint is unauthenticated and id-guessable,
    // and names attached to availability answers are personal data the voters never agreed
    // to publish. Tallies are all the public grid renders.
    supabaseAdmin.from('SchedulingPollVote').select('option_id, value').eq('poll_id', poll.id),
  ])).map((read) => found('poll answers', read));
  res.json({ poll, options: options || [], votes: votes || [] });
}));

const pollVoteSchema = Joi.object({
  name: Joi.string().trim().max(200).allow('', null),
  email: Joi.string().email().max(320).allow('', null),
  votes: Joi.array().items(Joi.object({ option_id: Joi.string().uuid().required(), value: Joi.string().valid('yes', 'maybe', 'no').default('yes') })).min(1).required(),
});
router.post('/poll/:id/vote', optionalAuth, bookingWriteLimiter, validate(pollVoteSchema), asyncHandler(async (req, res) => {
  const poll = UUID.test(req.params.id)
    ? found('poll', await supabaseAdmin.from('SchedulingPoll').select('id, status').eq('id', req.params.id).maybeSingle()) : null;
  if (!poll) return res.status(404).json({ error: 'NOT_FOUND' });
  if (poll.status !== 'open') return res.status(409).json({ error: 'POLL_CLOSED' });
  const voterKey = (req.user && req.user.id) || (req.body.email ? normalizeEmail(req.body.email) : null);
  if (!voterKey) return res.status(400).json({ error: 'VOTER_REQUIRED', message: 'Sign in or provide an email to vote.' });
  const voterName = req.body.name || null;
  // Validate every option belongs to this poll BEFORE recording anything.
  const validOpts = found('poll times', await supabaseAdmin.from('SchedulingPollOption').select('id').eq('poll_id', poll.id));
  const validIds = new Set((validOpts || []).map((o) => o.id));
  for (const v of req.body.votes) {
    if (!validIds.has(v.option_id)) {
      return res.status(400).json({ error: 'INVALID_OPTION', message: 'One or more options do not belong to this poll.' });
    }
  }
  // One vote per (option, voter). Signed-in voters may revise their answers — their key is
  // a verified identity. The email path is INSERT-ONLY: a bare emailed key proves nothing,
  // so letting it update would let anyone overwrite an existing vote just by typing the
  // voter's address. Changed answers via email require the organizer to clear the old vote.
  // New answers are saved together: after a failure none of them is there, and the same vote can be sent again.
  let conflicted = false;
  const fresh = new Map();
  for (const v of req.body.votes) {
    const existing = found('vote', await supabaseAdmin.from('SchedulingPollVote').select('id, voter_user_id').eq('option_id', v.option_id).eq('voter_key', voterKey).maybeSingle());
    if (existing) {
      if (req.user && req.user.id && existing.voter_user_id === req.user.id) {
        assertSaved('vote', (await supabaseAdmin.from('SchedulingPollVote').update({ value: v.value, voter_name: voterName }).eq('id', existing.id)).error);
      } else {
        conflicted = true;
      }
    } else {
      fresh.set(v.option_id, { poll_id: poll.id, option_id: v.option_id, voter_user_id: req.user ? req.user.id : null, voter_name: voterName, voter_key: voterKey, value: v.value });
    }
  }
  if (fresh.size) assertSaved('vote', (await supabaseAdmin.from('SchedulingPollVote').insert([...fresh.values()])).error);
  if (conflicted) {
    return res.status(409).json({ error: 'ALREADY_VOTED', message: 'A response already exists for this email. Ask the organizer to reset it if it needs changing.' });
  }
  res.json({ ok: true });
}));

// "Try again" as every other answer here has it: a code and words. The server's own answer for a 5xx keeps neither.
router.use((err, req, res, next) => {
  if (!(err instanceof bookingService.BookingError) || err.statusCode !== 503 || res.headersSent) return next(err);
  return res.status(503).json({ error: err.code, message: err.message });
});

module.exports = router;
