// ============================================================
// Calendarly — an owner's booking page: finding it, or making it the first time it is needed.
// ============================================================

const { createHash } = require('node:crypto');
const { schedulingOn, takesProviderRequests } = require('./schedulingShared');
const { eventTypeWhere, placesFor } = require('./bookingPlace');
const { businessClock, money: moneyText } = require('../businessMoney/shared');
const payments = require('./schedulingPaymentsService');
const guestCheckout = require('../guestCheckout');
const supabaseAdmin = require('../../config/supabaseAdmin');

// Find an owner's booking page. (owner_type, owner_id) is indexed but NOT
// unique (see migration 159 — only lower(slug) is unique), so an owner can
// accidentally accumulate duplicate rows; order + limit(1) keeps a plain
// maybeSingle() from erroring on "multiple rows returned" and deterministically
// returns the oldest page.
async function findPage(ownerType, ownerId) {
  const { data, error } = await supabaseAdmin
    .from('BookingPage')
    .select('*')
    .eq('owner_type', ownerType)
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Get-or-create the booking page for an owner. Guarantees a non-null page or
// throws — every caller dereferences page.id, so a silent null here surfaces
// as an opaque "Cannot read properties of null" 500 (the original bug). The
// auto-create races with itself (the iOS client GETs then immediately PUTs the
// page): if the insert loses a slug-unique race we re-read the now-existing row
// instead of returning null, and any non-collision insert error is surfaced
// loudly rather than swallowed.
async function ensurePage({ ownerType, ownerId, oc }, userId, { zone = null } = {}) {
  const existing = await findPage(ownerType, ownerId);
  if (existing) return existing;
  const timezone = zone ? await zone() : ownerType === 'business' ? await businessClock(ownerId) : null;

  const baseSlug = `${ownerType}-${String(ownerId).slice(0, 8)}`;
  const insertPage = (slug) => supabaseAdmin
    .from('BookingPage')
    .insert({ ...oc, slug, is_live: false, created_by: userId, ...(timezone ? { timezone } : {}) })
    .select('*')
    .single();

  const first = await insertPage(baseSlug);
  if (!first.error) return first.data;
  if (!uniqueViolation(first.error)) throw first.error; // transient/structural — don't mask it

  // Unique violation: either this owner's page was created concurrently
  // (re-read it) or the auto base slug collides with another owner's page
  // (retry once with a unique suffix).
  const raced = await findPage(ownerType, ownerId);
  if (raced) return raced;

  // Random (not time-based) suffix so two requests retrying in the same
  // millisecond don't regenerate the same slug — matches the slug-reset idiom.
  const retry = await insertPage(`${baseSlug}-${Math.random().toString(36).slice(2, 10)}`);
  if (!retry.error) return retry.data;
  if (!uniqueViolation(retry.error)) throw retry.error;

  const racedAgain = await findPage(ownerType, ownerId);
  if (racedAgain) return racedAgain;
  throw retry.error; // give up loudly rather than returning null
}

function uniqueViolation(error) {
  return error && (error.code === '23505' || /duplicate key|unique/i.test(error.message || ''));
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
    const { BookingError } = require('./bookingService');
    throw new BookingError('Could not check the booking questions. Please try again.', 503, 'UNAVAILABLE');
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
      const terms = JSON.stringify(offer);
      view.terms_revision = createHash('sha256').update(terms).digest('hex');
      // After the revision and never part of it: stored requests and bookings under review keep matching.
      // Older servers can't take such a request and don't send this, so the button waits for it.
      if (takesProviderRequests(et)) view.waitlist_with_provider = true;
    }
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

module.exports = { findPage, ensurePage, uniqueViolation, publicEventType, publicEventTypeViews };
