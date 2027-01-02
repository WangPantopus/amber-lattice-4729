'use strict';

/**
 * Wave B2 — Action-Linked Business Moments.
 *
 * Enforces all locked founder decisions (B2, B3, B4):
 *  - Pantopus-verified + published business, active team member with `moments.post`,
 *    plus 18+ attestation on the signed-in human staff member.
 *  - Storefront lock (B3): requires an active public BusinessLocation
 *    (storefront | office | warehouse, or pop_up_temporary with a named OSM venue).
 *    Home-based / mobile businesses receive 422 PUBLIC_LOCATION_REQUIRED.
 *  - Owner home privacy: stored coordinates ALWAYS come from BusinessLocation.location,
 *    never the posting staff member's GPS. Staff GPS is only inspected in-memory
 *    for the optional `taken_here` (<=150m from storefront) mark and discarded.
 *  - Volume cap (B2): max 2 business-authored Moments per BusinessLocation per
 *    rolling 24h (video series parts count as 1; regular residents pinning
 *    Moments at a business have zero per-business cap).
 *  - Allowed durations: 6h or 24h only.
 *  - Zero push notifications in v1 (B4).
 *  - Action chips validated server-side and batch-hydrated on read with graceful
 *    degradation ('ended' / 'sold_out') if the target ends or sells out.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { actingForBusiness, isVerifiedAndPublished } = require('../businessActing');
const { planIsOpen } = require('../businessPulseReplies');
const { adultStatus } = require('../adultAttestation');
const placeRefs = require('../placeRefs');
const { getBusinessIdsWithPermissions } = require('../../utils/businessPermissions');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { haversineMeters } = require('../../utils/geo');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const { money } = require('../businessMoney/shared');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_BUSINESS_HOURS = Object.freeze([6, 24]);
const DAILY_CAP_PER_LOCATION = 2;
const LIVE_RADIUS_METERS = 150;
const FIX_MAX_AGE_MS = 5 * 60 * 1000;
const CLOCK_SKEW_MS = 2 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PUBLIC_LOCATION_TYPES = new Set(['storefront', 'office', 'warehouse']);

// A pay-link still to be paid.
const OPEN_PAY_LINK = ['sent', 'viewed', 'overdue'];

// The booking whose bill a pay-link is (bookingMoney.payLinkBill), with the link: one at most.
const BILLED_BOOKING = 'billed_booking:Booking!Booking_balance_invoice_id_fkey(id)';
// What madeForSomeone reads.
const WHOSE = `recipient_user_id, recipient_email, customer_label, plan_post_id, business_order_id, ${BILLED_BOOKING}`;

/** Whether a pay-link was made for one customer: named, an address typed for it, or the bill of a plan, a shop order or a booking. Paying doesn't change it. */
function madeForOne(invoice) {
  return Boolean(invoice.recipient_email || invoice.customer_label || invoice.plan_post_id || invoice.business_order_id || [].concat(invoice.billed_booking || []).length);
}
/** The same for one that isn't paid yet, so it is theirs alone to see. Paying one that is for everybody puts who paid on it. */
const madeForSomeone = (invoice) => Boolean(invoice.recipient_user_id) || madeForOne(invoice);

function fail(status, code, message, extra = null) {
  return Object.assign(new Error(message), { status, code, ...(extra ? { extra } : {}) });
}

function isBusinessMomentRow(row) {
  return Boolean(
    row && (
      row.post_as === 'business'
      || row.business_author_id
      || row.identity_context_type === 'business'
      || row.post_metadata?.moment?.business
    ),
  );
}

function businessAuthorIdOf(row) {
  if (!isBusinessMomentRow(row)) return null;
  return String(row.business_author_id || row.identity_context_id || row.user_id || '') || null;
}

/**
 * Rolling 24-hour count of business-authored Moments at one storefront location.
 * Video series parts sharing `series.id` count as 1 Moment.
 */
async function getDailyCapForLocation(businessUserId, locationId, excludeSeriesId = null) {
  const sinceIso = new Date(Date.now() - DAY_MS).toISOString();
  const { data, error } = await supabaseAdmin
    .from('Post')
    .select('id, created_at, post_metadata')
    .eq('is_story', true)
    .eq('post_as', 'business')
    // The location's business: the count's index (idx_post_business_moment_cap) starts with it.
    .eq('business_author_id', businessUserId)
    // One its team deleted doesn't count; one that ended does (the 6-hour ones are archived within the day).
    .or('archive_reason.is.null,archive_reason.neq.manual')
    .eq('post_metadata->moment->business->>location_id', String(locationId))
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: true })
    .limit(20);

  if (error) {
    logger.warn('businessMoments.daily_cap_read_failed', { locationId, error: error.message });
    throw new Error(`Failed to check daily Moment limit: ${error.message}`);
  }

  const seenUnits = new Map(); // seriesId || id -> earliest created_at ms
  for (const row of data || []) {
    const seriesId = row.post_metadata?.moment?.series?.id || null;
    if (excludeSeriesId && seriesId && String(seriesId) === String(excludeSeriesId)) continue;
    const unitKey = seriesId ? `series:${seriesId}` : `id:${row.id}`;
    const createdMs = Date.parse(row.created_at || '');
    if (!seenUnits.has(unitKey) || (Number.isFinite(createdMs) && createdMs < seenUnits.get(unitKey))) {
      seenUnits.set(unitKey, Number.isFinite(createdMs) ? createdMs : Date.now());
    }
  }

  const used = seenUnits.size;
  const earliestMs = used > 0 ? Math.min(...seenUnits.values()) : null;
  const resetsAt = earliestMs != null ? new Date(earliestMs + DAY_MS).toISOString() : null;

  return {
    used,
    limit: DAILY_CAP_PER_LOCATION,
    remaining: Math.max(0, DAILY_CAP_PER_LOCATION - used),
    resets_at: resetsAt,
  };
}

function locationIsPubliclyEligible(loc, businessType) {
  if (!loc || loc.is_active !== true) return false;
  if (PUBLIC_LOCATION_TYPES.has(String(loc.location_type || ''))) return true;
  if (businessType === 'pop_up_temporary' && Boolean(placeRefs.namedPlaceRef(loc.place_ref))) return true;
  return false;
}

/**
 * Resolve & verify that `businessLocationId` belongs to `businessUserId` and is an
 * active public storefront/office/warehouse (or pop-up with named OSM venue) with coords.
 */
async function resolvePublicStorefrontLocation(businessUserId, businessLocationId) {
  if (!UUID_RE.test(String(businessLocationId || ''))) {
    throw fail(422, 'PUBLIC_LOCATION_REQUIRED', 'Business Moments require a verified public storefront or venue location.');
  }

  const [{ data: loc, error: locErr }, { data: profile, error: profErr }] = await Promise.all([
    supabaseAdmin
      .from('BusinessLocation')
      .select('id, business_user_id, label, is_primary, is_active, location_type, location, address, city, state, place_ref, timezone')
      .eq('id', businessLocationId)
      .eq('business_user_id', businessUserId)
      .maybeSingle(),
    supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id, business_type, verification_status, is_published')
      .eq('business_user_id', businessUserId)
      .maybeSingle(),
  ]);

  if (locErr || profErr) {
    throw new Error(`Failed to verify business location: ${(locErr || profErr).message}`);
  }

  if (!loc || !locationIsPubliclyEligible(loc, profile?.business_type)) {
    throw fail(422, 'PUBLIC_LOCATION_REQUIRED', 'Business Moments require a verified public storefront or venue location.');
  }

  const point = parsePostGISPoint(loc.location);
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) {
    throw fail(422, 'PUBLIC_LOCATION_REQUIRED', 'This storefront needs a verified map pin before posting Business Moments.');
  }

  return {
    location: loc,
    point,
    placeRef: placeRefs.namedPlaceRef(loc.place_ref),
  };
}

// A mail coupon anyone may be shown: one mailed to a neighborhood, never a note or an offer to the business's own customers.
const COUPON_COLUMNS = 'id, business_user_id, format, audience_mode, status, starts_at, ends_at, creative_payload';
const isPublicCoupon = (campaign) => Boolean(campaign && campaign.format === 'coupon' && campaign.audience_mode !== 'own_customers'
  && campaign.creative_payload?.offer);
/** True while the coupon can be clipped and used: its mailing is out (a spent budget never ends a coupon) and it hasn't expired. */
const couponIsLive = (campaign) => isPublicCoupon(campaign)
  && ['dispatching', 'active', 'paused', 'budget_exhausted'].includes(campaign.status) && Date.parse(campaign.ends_at) > Date.now();
/** "20% OFF · Winter tune-up": what the coupon takes off, then its headline. */
function couponLabel(campaign) {
  const { termsOf } = require('../coupons/offerDeliveries');
  const { discountLabel } = require('../coupons/couponMath');
  const creative = campaign.creative_payload;
  return [creative.offer.pill || discountLabel(termsOf({ creative })), creative.headline].filter(Boolean).map((t) => String(t).slice(0, 120)).join(' · ') || 'Offer';
}

/**
 * Which action chip types are currently enabled for this business.
 */
async function getAvailableActionTypes(businessUserId) {
  const [payLinksOn, couponsOn] = await Promise.all([
    isFeatureEnabled('business_pay_links', String(businessUserId)),
    isFeatureEnabled('business_mail_campaigns', String(businessUserId)),
  ]);
  const types = ['plan', 'catalog_item', 'message'];
  if (payLinksOn) types.splice(1, 0, 'pay_link');
  if (isLaunchFeatureEnabled('public_scheduling')) types.push('booking');
  if (couponsOn) types.push('coupon');
  if (await takesOrders(businessUserId)) types.push('order_item');
  return types;
}

// What an order chip reads of its item (Wave D). How many are left is never read: a chip says in stock or sold out.
const ORDER_ITEM_COLUMNS = 'id, business_user_id, name, price_cents, status, image_url, is_orderable, in_stock, modifiers';

/** True while the business takes storefront orders (its own setting). A read that fails answers no. */
async function takesOrders(businessUserId) {
  try {
    return (await require('../storefrontItems').orderingOn([String(businessUserId)])).has(String(businessUserId));
  } catch (err) {
    logger.warn('businessMoments.ordering_unread', { error: err.message });
    return false;
  }
}

const orderItemLabel = (item) => (item.price_cents != null ? `${item.name} · ${money(item.price_cents)}` : item.name);

/**
 * Selectable active items for the Business Moment composer's Action Chip picker.
 */
async function getActionChoices(businessUserId, availableTypes) {
  const hasType = (t) => availableTypes.includes(t);
  const [plansRes, payLinksRes, catalogRes, bookingsRes, couponsRes, orderItemsRes] = await Promise.all([
    hasType('plan')
      ? supabaseAdmin
        .from('Plan')
        .select('post_id, place_name, status')
        .eq('business_user_id', businessUserId)
        .eq('status', 'open')
        .order('created_at', { ascending: false })
        .limit(10)
      : Promise.resolve({ data: [] }),
    hasType('pay_link')
      ? supabaseAdmin
        .from('BusinessInvoice')
        .select(`id, total_cents, memo, status, ${BILLED_BOOKING}`)
        .eq('business_user_id', businessUserId)
        .not('pay_link_token', 'is', null)
        // Never one made for a customer: a Moment would show everyone what they owe.
        .is('recipient_user_id', null)
        .is('recipient_email', null)
        .is('customer_label', null)
        .is('plan_post_id', null)
        .is('business_order_id', null)
        .is('billed_booking', null)
        .in('status', OPEN_PAY_LINK)
        .order('created_at', { ascending: false })
        .limit(10)
      : Promise.resolve({ data: [] }),
    hasType('catalog_item')
      ? supabaseAdmin
        .from('BusinessCatalogItem')
        .select('id, name, kind, price_cents')
        .eq('business_user_id', businessUserId)
        .eq('status', 'active')
        .order('sort_order', { ascending: true })
        .limit(20)
      : Promise.resolve({ data: [] }),
    hasType('booking')
      ? supabaseAdmin
        .from('EventType')
        .select('id, name, slug, default_duration, price_cents')
        .eq('owner_type', 'business')
        .eq('owner_id', businessUserId)
        .eq('is_active', true)
        .eq('visibility', 'public')
        .order('sort_order', { ascending: true })
        .limit(10)
      : Promise.resolve({ data: [] }),
    hasType('coupon')
      ? supabaseAdmin
        .from('AdCampaign')
        .select(COUPON_COLUMNS)
        .eq('business_user_id', businessUserId)
        .eq('format', 'coupon')
        .neq('audience_mode', 'own_customers')
        .in('status', ['dispatching', 'active', 'paused', 'budget_exhausted'])
        .gt('ends_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(10)
      : Promise.resolve({ data: [] }),
    hasType('order_item')
      ? supabaseAdmin
        .from('BusinessCatalogItem')
        .select('id, name, price_cents, in_stock')
        .eq('business_user_id', businessUserId)
        .eq('status', 'active')
        .eq('is_orderable', true)
        .order('sort_order', { ascending: true })
        .limit(20)
      : Promise.resolve({ data: [] }),
  ]);

  const planIds = (plansRes.data || []).map((p) => p.post_id).filter(Boolean);
  let planPostMap = new Map();
  if (planIds.length) {
    const { data: posts } = await supabaseAdmin.from('Post').select('id, title, event_date, event_end_date').in('id', planIds);
    planPostMap = new Map((posts || []).map((p) => [String(p.id), p]));
  }

  return {
    plans: (plansRes.data || []).filter((p) => planIsOpen(p, planPostMap.get(String(p.post_id)))).map((p) => ({
      id: p.post_id,
      label: planPostMap.get(String(p.post_id))?.title || p.place_name || 'Upcoming plan',
      event_date: planPostMap.get(String(p.post_id))?.event_date || null,
    })),
    pay_links: (payLinksRes.data || []).map((inv) => ({
      id: inv.id,
      total_cents: inv.total_cents,
      label: inv.memo ? `${inv.memo} · ${money(inv.total_cents)}` : `Pay ${money(inv.total_cents)}`,
    })),
    catalog_items: (catalogRes.data || []).map((item) => ({
      id: item.id,
      name: item.name,
      price_cents: item.price_cents,
      label: item.price_cents != null ? `${item.name} · ${money(item.price_cents)}` : item.name,
    })),
    bookings: (bookingsRes.data || []).map((et) => ({
      id: et.id,
      name: et.name,
      default_duration: et.default_duration,
      label: `${et.name} (${et.default_duration} min)`,
    })),
    coupons: (couponsRes.data || []).filter(couponIsLive).map((c) => ({ id: c.id, label: couponLabel(c), ends_at: c.ends_at })),
    // Only while the business takes orders: the key is absent otherwise, and the payload is as it was.
    ...(hasType('order_item') ? {
      order_items: (orderItemsRes.data || []).map((item) => ({
        id: item.id, name: item.name, price_cents: item.price_cents, label: orderItemLabel(item), in_stock: item.in_stock !== false,
      })),
    } : {}),
  };
}

/**
 * List verified businesses + eligible public storefronts the user can post Business Moments for.
 */
async function listEligibleBusinessesForMoments(actorUserId) {
  if (!actorUserId) return { enabled: false, businesses: [] };
  if (!(await isFeatureEnabled('business_moments', actorUserId))) {
    return { enabled: false, businesses: [] };
  }

  const bizIds = await getBusinessIdsWithPermissions(actorUserId, ['moments.post']).catch(() => []);
  if (!bizIds.length) return { enabled: true, businesses: [] };

  const [usersRes, profilesRes, locationsRes] = await Promise.all([
    supabaseAdmin
      .from('User')
      .select('id, name, username, profile_picture_url, account_type')
      .in('id', bizIds)
      .eq('account_type', 'business'),
    supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id, business_type, verification_status, is_published')
      .in('business_user_id', bizIds),
    supabaseAdmin
      .from('BusinessLocation')
      .select('id, business_user_id, label, is_primary, is_active, location_type, location, address, city, state, place_ref')
      .in('business_user_id', bizIds)
      .eq('is_active', true)
      .order('is_primary', { ascending: false })
      .order('sort_order', { ascending: true }),
  ]);

  const userMap = new Map((usersRes.data || []).map((u) => [String(u.id), u]));
  const profileMap = new Map((profilesRes.data || []).map((p) => [String(p.business_user_id), p]));
  const locsByBiz = new Map();
  for (const loc of locationsRes.data || []) {
    const key = String(loc.business_user_id);
    if (!locsByBiz.has(key)) locsByBiz.set(key, []);
    locsByBiz.get(key).push(loc);
  }

  const businesses = [];
  for (const rawId of bizIds) {
    const bizId = String(rawId);
    const u = userMap.get(bizId);
    const p = profileMap.get(bizId);
    if (!u || !isVerifiedAndPublished(p)) continue;

    const eligibleLocs = (locsByBiz.get(bizId) || []).filter((loc) => {
      if (!locationIsPubliclyEligible(loc, p.business_type)) return false;
      const pt = parsePostGISPoint(loc.location);
      return Boolean(pt && Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude));
    });
    if (!eligibleLocs.length) continue;

    const locationsWithCaps = await Promise.all(eligibleLocs.map(async (loc) => {
      const pt = parsePostGISPoint(loc.location);
      const dailyCap = await getDailyCapForLocation(bizId, loc.id);
      return {
        id: loc.id,
        label: loc.label || 'Main',
        is_primary: Boolean(loc.is_primary),
        location_type: loc.location_type,
        address: [loc.address, loc.city, loc.state].filter(Boolean).join(', '),
        place_ref: placeRefs.namedPlaceRef(loc.place_ref),
        latitude: pt.latitude,
        longitude: pt.longitude,
        daily_cap: dailyCap,
      };
    }));

    businesses.push({
      id: bizId,
      name: u.name || 'Business',
      username: u.username || null,
      avatar_url: u.profile_picture_url || null,
      verified: true,
      locations: locationsWithCaps,
    });
  }

  return { enabled: true, businesses };
}

/**
 * Validate optional single Action Chip on a Business Moment.
 */
async function validateMomentAction(businessUserId, action) {
  if (action == null) return null;
  if (typeof action !== 'object' || Array.isArray(action)) {
    throw fail(400, 'MOMENT_INVALID', 'Action must be a valid object.');
  }
  const type = String(action.type || '').trim();
  if (type === 'message') {
    return { type: 'message' };
  }
  if (type === 'plan') {
    const id = String(action.id || action.plan_id || '').trim();
    if (!UUID_RE.test(id)) throw fail(400, 'MOMENT_INVALID', 'Choose a valid plan for the action chip.');
    const { data: plan, error } = await supabaseAdmin
      .from('Plan')
      .select('post_id, status')
      .eq('post_id', id)
      .eq('business_user_id', businessUserId)
      .maybeSingle();
    if (error) throw new Error(`Failed to verify plan action: ${error.message}`);
    const { data: planPost, error: planPostError } = plan
      ? await supabaseAdmin.from('Post').select('event_date, event_end_date').eq('id', plan.post_id).maybeSingle()
      : { data: null, error: null };
    if (planPostError) throw new Error(`Failed to verify plan action: ${planPostError.message}`);
    if (!plan || !planIsOpen(plan, planPost)) throw fail(400, 'ACTION_INVALID', 'That plan is no longer open.');
    return { type: 'plan', id: plan.post_id };
  }
  if (type === 'catalog_item') {
    const id = String(action.id || '').trim();
    if (!UUID_RE.test(id)) throw fail(400, 'MOMENT_INVALID', 'Choose a valid catalog item for the action chip.');
    const { data: item, error } = await supabaseAdmin
      .from('BusinessCatalogItem')
      .select('id, status')
      .eq('id', id)
      .eq('business_user_id', businessUserId)
      .maybeSingle();
    if (error) throw new Error(`Failed to verify catalog action: ${error.message}`);
    if (!item || item.status !== 'active') throw fail(400, 'ACTION_INVALID', 'That catalog item is no longer active.');
    return { type: 'catalog_item', id: item.id };
  }
  if (type === 'pay_link') {
    if (!(await isFeatureEnabled('business_pay_links', String(businessUserId)))) {
      throw fail(400, 'ACTION_TYPE_UNAVAILABLE', 'Pay-link actions are not enabled for this business.');
    }
    const id = String(action.id || '').trim();
    if (!UUID_RE.test(id)) throw fail(400, 'MOMENT_INVALID', 'Choose a valid pay-link for the action chip.');
    const { data: inv, error } = await supabaseAdmin
      .from('BusinessInvoice')
      .select(`id, status, pay_link_token, ${WHOSE}`)
      .eq('id', id)
      .eq('business_user_id', businessUserId)
      .maybeSingle();
    if (error) throw new Error(`Failed to verify pay-link action: ${error.message}`);
    if (inv && madeForSomeone(inv)) {
      throw fail(400, 'ACTION_INVALID', "That pay-link is for one customer, so it can't go on a Moment.");
    }
    if (!inv || !inv.pay_link_token || !OPEN_PAY_LINK.includes(inv.status)) {
      throw fail(400, 'ACTION_INVALID', 'That pay-link is no longer open.');
    }
    return { type: 'pay_link', id: inv.id };
  }
  if (type === 'booking') {
    if (!isLaunchFeatureEnabled('public_scheduling')) {
      throw fail(400, 'ACTION_TYPE_UNAVAILABLE', 'Booking actions are not enabled right now.');
    }
    const id = String(action.id || action.event_type_id || '').trim();
    if (!UUID_RE.test(id)) throw fail(400, 'MOMENT_INVALID', 'Choose a valid booking type for the action chip.');
    const { data: et, error } = await supabaseAdmin
      .from('EventType')
      .select('id, is_active, visibility')
      .eq('id', id)
      .eq('owner_type', 'business')
      .eq('owner_id', businessUserId)
      .maybeSingle();
    if (error) throw new Error(`Failed to verify booking action: ${error.message}`);
    if (!et || et.is_active !== true || et.visibility !== 'public') {
      throw fail(400, 'ACTION_INVALID', 'That booking option is not active.');
    }
    return { type: 'booking', id: et.id };
  }
  if (type === 'coupon') {
    if (!(await isFeatureEnabled('business_mail_campaigns', String(businessUserId)))) {
      throw fail(400, 'ACTION_TYPE_UNAVAILABLE', 'Coupon actions are not enabled yet.');
    }
    const id = String(action.id || '').trim();
    if (!UUID_RE.test(id)) throw fail(400, 'MOMENT_INVALID', 'Choose a valid coupon.');
    const { data: campaign, error } = await supabaseAdmin
      .from('AdCampaign')
      .select(COUPON_COLUMNS)
      .eq('id', id)
      .eq('business_user_id', businessUserId)
      .maybeSingle();
    if (error) throw new Error(`Failed to verify coupon action: ${error.message}`);
    if (!couponIsLive(campaign)) throw fail(400, 'ACTION_INVALID', 'That coupon is no longer running.');
    return { type: 'coupon', id: campaign.id };
  }
  if (type === 'order_item') {
    if (!(await takesOrders(businessUserId))) {
      throw fail(400, 'ACTION_TYPE_UNAVAILABLE', 'Turn on ordering for this business to add an order button.');
    }
    const id = String(action.id || '').trim();
    if (!UUID_RE.test(id)) throw fail(400, 'MOMENT_INVALID', 'Choose a valid item for the order button.');
    const { data: item, error } = await supabaseAdmin
      .from('BusinessCatalogItem')
      .select('id, status, is_orderable, in_stock')
      .eq('id', id)
      .eq('business_user_id', businessUserId)
      .maybeSingle();
    if (error) throw new Error(`Failed to verify order action: ${error.message}`);
    if (!item || item.status !== 'active' || item.is_orderable !== true) throw fail(400, 'ACTION_INVALID', "That item can't be ordered right now.");
    if (item.in_stock === false) throw fail(400, 'ACTION_INVALID', 'That item is sold out.');
    return { type: 'order_item', id: item.id };
  }

  throw fail(400, 'MOMENT_INVALID', 'Unsupported Business Moment action type.');
}

/**
 * Business branch of `POST /api/moments/place-preview`.
 */
async function placePreviewForBusiness({
  actorUserId,
  businessUserId,
  businessLocationId,
  gpsPoint = null,
  weatherRequested = false,
  weatherReader = null,
}) {
  if (!(await isFeatureEnabled('business_moments', actorUserId))) {
    throw fail(403, 'BUSINESS_MOMENTS_OFF', 'Business Moments are not enabled right now.');
  }

  const acting = await actingForBusiness({
    businessUserId,
    actorUserId,
    permission: 'moments.post',
    needsVerified: true,
  });
  if (!acting.ok) throw fail(acting.status, acting.code, acting.error);

  const [{ location, point, placeRef }, adult, availableTypes] = await Promise.all([
    resolvePublicStorefrontLocation(businessUserId, businessLocationId),
    adultStatus(actorUserId),
    getAvailableActionTypes(businessUserId),
  ]);

  const [dailyCap, actionChoices, weather] = await Promise.all([
    getDailyCapForLocation(businessUserId, location.id),
    getActionChoices(businessUserId, availableTypes),
    weatherRequested && weatherReader ? weatherReader(point.latitude, point.longitude).catch(() => null) : null,
  ]);

  const withinLiveRadius = Boolean(
    gpsPoint
    && Number.isFinite(gpsPoint.latitude)
    && Number.isFinite(gpsPoint.longitude)
    && haversineMeters(gpsPoint.latitude, gpsPoint.longitude, point.latitude, point.longitude) <= LIVE_RADIUS_METERS,
  );

  return {
    post_as: 'business',
    place_label: acting.business.name,
    area_label: [location.city, location.state].filter(Boolean).join(', ') || location.label,
    places: [],
    at_home: false,
    can_show_height: false,
    adult_confirmed: Boolean(adult.attestedAt) && !adult.ineligible,
    business: {
      id: acting.business.id,
      name: acting.business.name,
      username: acting.business.username,
      location_id: location.id,
      location_label: location.label,
      place_ref: placeRef,
      latitude: point.latitude,
      longitude: point.longitude,
      within_live_radius: withinLiveRadius,
      daily_cap: dailyCap,
    },
    allowed_hours: [...ALLOWED_BUSINESS_HOURS],
    available_action_types: availableTypes,
    action_choices: actionChoices,
    ...(weatherRequested ? { weather } : {}),
  };
}

/** Refuses a later part of a video that isn't one of a video this business is posting at this storefront. */
async function checkSeriesPart(businessUserId, locationId, series) {
  // eslint-disable-next-line global-require
  const { MAX_PARTS, PARTS_WINDOW_MS } = require('./momentStore');
  const { data: parts, error } = await supabaseAdmin.from('Post').select('id, series:post_metadata->moment->series')
    .eq('is_story', true)
    .eq('post_as', 'business')
    .eq('business_author_id', businessUserId)
    .eq('post_metadata->moment->business->>location_id', String(locationId))
    .eq('post_metadata->moment->series->>id', series.id)
    // Not after its first part was deleted.
    .is('archived_at', null)
    .gte('created_at', new Date(Date.now() - PARTS_WINDOW_MS).toISOString())
    .limit(MAX_PARTS * 2);
  if (error) throw new Error(`Failed to read the video's parts: ${error.message}`);
  const made = (parts || []).map((part) => Number(part.series?.index));
  if (!made.includes(1) || made.includes(series.index) || made.length >= MAX_PARTS) {
    throw fail(400, 'MOMENT_INVALID', 'This part does not belong to a video being posted.');
  }
}

/**
 * Validate and prepare all storefront, privacy, cap, and action fields for
 * `POST /api/moments` with `post_as === 'business'`.
 */
async function prepareBusinessMomentCreate({ actorUser, body }) {
  if (!(await isFeatureEnabled('business_moments', actorUser.id))) {
    throw fail(403, 'BUSINESS_MOMENTS_OFF', 'Business Moments are not enabled right now.');
  }

  const businessUserId = body.business_user_id;
  if (!UUID_RE.test(String(businessUserId || ''))) {
    throw fail(400, 'MOMENT_INVALID', 'Choose which business is posting this Moment.');
  }

  const acting = await actingForBusiness({
    businessUserId,
    actorUserId: actorUser.id,
    permission: 'moments.post',
    needsVerified: true,
  });
  if (!acting.ok) throw fail(acting.status, acting.code, acting.error);

  const adult = await adultStatus(actorUser.id);
  if (adult.ineligible) throw fail(403, 'AGE_NOT_ELIGIBLE', 'Moments are for people 18 and older.');
  if (!adult.attestedAt) throw fail(403, 'ADULT_CONFIRM_REQUIRED', 'Confirm you are 18 or older to post Moments.');

  if (!ALLOWED_BUSINESS_HOURS.includes(Number(body.hours))) {
    throw fail(400, 'MOMENT_INVALID', 'Business Moments can last 6 or 24 hours.');
  }

  const { location, point, placeRef } = await resolvePublicStorefrontLocation(businessUserId, body.business_location_id);

  // Check rolling 24h cap (max 2 per storefront location; multi-part video series counts as 1).
  const seriesId = body.series?.id || null;
  const dailyCap = await getDailyCapForLocation(businessUserId, location.id, seriesId);
  if (body.series && body.series.index > 1) {
    // A later part of a video posted in parts counts with its first part, so it must be one: the first part made by
    // this business at this storefront a little while ago, this part not made yet, and room left (as a person's parts
    // are checked, momentStore.checkPostingRules). Without that, any video sent as "part 2" went past the cap.
    await checkSeriesPart(businessUserId, location.id, body.series);
  } else if (dailyCap.used >= DAILY_CAP_PER_LOCATION) {
    throw fail(
      429,
      'BUSINESS_MOMENT_DAILY_CAP',
      'This storefront has reached its limit of 2 Moments per 24 hours.',
      { used: dailyCap.used, limit: dailyCap.limit, resets_at: dailyCap.resets_at },
    );
  }

  // `taken_here` ("Live from here") is kept ONLY when staff sent a fresh GPS fix within 150m of the storefront
  // for a camera photo/video (no taken_at). Staff GPS is NEVER stored — coordinates are locked to the storefront!
  let takenHere = false;
  if (
    body.taken_here === true
    && (body.kind === 'photo' || body.kind === 'video')
    && body.location?.source === 'gps'
    && !body.taken_at
  ) {
    const now = Date.now();
    const fixAt = Date.parse(body.location.fix_at || '');
    const freshFix = Number.isFinite(fixAt) && fixAt <= now + CLOCK_SKEW_MS && (now - fixAt) <= FIX_MAX_AGE_MS;
    if (freshFix) {
      const dist = haversineMeters(body.location.latitude, body.location.longitude, point.latitude, point.longitude);
      if (Number.isFinite(dist) && dist <= LIVE_RADIUS_METERS) {
        takenHere = true;
      }
    }
  }

  const validatedAction = await validateMomentAction(businessUserId, body.action ?? null);

  return {
    business: acting.business,
    location,
    point,
    placeRef,
    takenHere,
    action: validatedAction,
    dailyCap,
  };
}

/**
 * Batch-hydrate Business Moment `business` & `action` chips on read (zero N+1).
 */
async function hydrateBusinessMoments(rows) {
  const bizRows = (rows || []).filter((r) => isBusinessMomentRow(r) && r.post_metadata?.moment?.business);
  const out = new Map();
  if (!bizRows.length) return out;

  const businessIds = [...new Set(bizRows.map((r) => businessAuthorIdOf(r)).filter(Boolean))];
  const planIds = [];
  const payLinkIds = [];
  const catalogIds = [];
  const bookingIds = [];
  const couponIds = [];
  const orderItemIds = [];

  for (const r of bizRows) {
    const act = r.post_metadata?.moment?.business?.action;
    if (!act || typeof act !== 'object') continue;
    if (act.type === 'plan' && UUID_RE.test(String(act.id || ''))) planIds.push(String(act.id));
    if (act.type === 'pay_link' && UUID_RE.test(String(act.id || ''))) payLinkIds.push(String(act.id));
    if (act.type === 'catalog_item' && UUID_RE.test(String(act.id || ''))) catalogIds.push(String(act.id));
    if (act.type === 'booking' && UUID_RE.test(String(act.id || ''))) bookingIds.push(String(act.id));
    if (act.type === 'coupon' && UUID_RE.test(String(act.id || ''))) couponIds.push(String(act.id));
    if (act.type === 'order_item' && UUID_RE.test(String(act.id || ''))) orderItemIds.push(String(act.id));
  }

  const [bizUsersRes, plansRes, planPostsRes, payLinksRes, catalogRes, bookingsRes, couponsRes, orderItemsRes, orderingBusinesses] = await Promise.all([
    supabaseAdmin.from('User').select('id, name, username').in('id', businessIds),
    planIds.length
      ? supabaseAdmin.from('Plan').select('post_id, business_user_id, status, place_name').in('post_id', [...new Set(planIds)])
      : Promise.resolve({ data: [] }),
    planIds.length
      ? supabaseAdmin.from('Post').select('id, title, event_date, event_end_date').in('id', [...new Set(planIds)])
      : Promise.resolve({ data: [] }),
    payLinkIds.length
      ? supabaseAdmin.from('BusinessInvoice').select(`id, business_user_id, total_cents, memo, status, pay_link_token, ${WHOSE}`).in('id', [...new Set(payLinkIds)])
      : Promise.resolve({ data: [] }),
    catalogIds.length
      ? supabaseAdmin.from('BusinessCatalogItem').select('id, business_user_id, name, price_cents, status').in('id', [...new Set(catalogIds)])
      : Promise.resolve({ data: [] }),
    bookingIds.length
      ? supabaseAdmin.from('EventType').select('id, owner_id, name, slug, default_duration, is_active, visibility, page:page_id (slug, is_live)').in('id', [...new Set(bookingIds)])
      : Promise.resolve({ data: [] }),
    couponIds.length
      ? supabaseAdmin.from('AdCampaign').select(COUPON_COLUMNS).in('id', [...new Set(couponIds)])
      : Promise.resolve({ data: [] }),
    orderItemIds.length
      ? supabaseAdmin.from('BusinessCatalogItem').select(ORDER_ITEM_COLUMNS).in('id', [...new Set(orderItemIds)])
      : Promise.resolve({ data: [] }),
    // Which of them take orders now. Unread, none is said to: the chip reads "Ended" rather than opening a closed bag.
    orderItemIds.length
      ? require('../storefrontItems').orderingOn(businessIds).catch(() => new Set())
      : Promise.resolve(new Set()),
  ]);

  const userMap = new Map((bizUsersRes.data || []).map((u) => [String(u.id), u]));
  const planMap = new Map((plansRes.data || []).map((p) => [String(p.post_id), p]));
  const planPostMap = new Map((planPostsRes.data || []).map((p) => [String(p.id), p]));
  const payLinkMap = new Map((payLinksRes.data || []).map((inv) => [String(inv.id), inv]));
  const catalogMap = new Map((catalogRes.data || []).map((i) => [String(i.id), i]));
  const bookingMap = new Map((bookingsRes.data || []).map((e) => [String(e.id), e]));
  const couponMap = new Map((couponsRes.data || []).map((c) => [String(c.id), c]));
  const orderItemMap = new Map((orderItemsRes.data || []).map((i) => [String(i.id), i]));
  const schedulingOn = isLaunchFeatureEnabled('public_scheduling');
  // A coupon is opened where each person's own offers are; the business's page while the mailbox is off.
  const offersHref = isLaunchFeatureEnabled('mailbox') ? '/app/mailbox/home' : null;

  for (const row of bizRows) {
    const bizMeta = row.post_metadata?.moment?.business || {};
    const bizId = businessAuthorIdOf(row);
    const bizUser = userMap.get(bizId);
    const bizName = bizUser?.name || 'Business';
    const bizUsername = bizUser?.username || null;
    const bizHref = bizUsername ? `/b/${bizUsername}` : null;
    const rawAct = bizMeta.action || null;

    let hydratedAction = null;
    if (rawAct && typeof rawAct === 'object') {
      if (rawAct.type === 'message') {
        hydratedAction = {
          type: 'message',
          id: null,
          label: `Message ${bizName}`,
          cta: 'Message',
          status: 'active',
          href: `/app/businesses/${bizId}/inbox/start?momentId=${encodeURIComponent(row.id)}`,
        };
      } else if (rawAct.type === 'plan') {
        const plan = planMap.get(String(rawAct.id || ''));
        const planPost = planPostMap.get(String(rawAct.id || ''));
        const active = Boolean(plan && String(plan.business_user_id) === bizId && planIsOpen(plan, planPost));
        hydratedAction = {
          type: 'plan',
          id: rawAct.id,
          label: planPost?.title || plan?.place_name || 'Upcoming plan',
          cta: active ? 'Join plan' : 'Ended',
          status: active ? 'active' : 'ended',
          href: active ? `/plans/${rawAct.id}` : null,
        };
      } else if (rawAct.type === 'catalog_item') {
        const item = catalogMap.get(String(rawAct.id || ''));
        const active = Boolean(item && String(item.business_user_id) === bizId && item.status === 'active');
        const priceSuffix = item?.price_cents != null ? ` · ${money(item.price_cents)}` : '';
        hydratedAction = {
          type: 'catalog_item',
          id: rawAct.id,
          label: item ? `${item.name}${priceSuffix}` : 'Catalog item',
          cta: active ? 'View item' : 'Ended',
          status: active ? 'active' : 'ended',
          href: active && bizHref ? `${bizHref}?item=${encodeURIComponent(item.id)}` : null,
        };
      } else if (rawAct.type === 'pay_link') {
        const inv = payLinkMap.get(String(rawAct.id || ''));
        const owned = Boolean(inv && String(inv.business_user_id) === bizId && inv.pay_link_token);
        // Made for one customer since it was put here: theirs alone now, also once it is paid.
        const theirs = owned && (inv.status === 'paid' ? madeForOne(inv) : madeForSomeone(inv));
        const active = owned && !theirs && OPEN_PAY_LINK.includes(inv.status);
        const paid = owned && !theirs && inv.status === 'paid';
        const label = inv && !theirs
          ? (inv.memo ? `${inv.memo} · ${money(inv.total_cents)}` : `Pay ${money(inv.total_cents)}`)
          : 'Payment link';
        hydratedAction = {
          type: 'pay_link',
          id: rawAct.id,
          label,
          cta: active ? 'Pay now' : paid ? 'Sold out' : 'Ended',
          status: active ? 'active' : paid ? 'sold_out' : 'ended',
          href: active ? `/pay/${encodeURIComponent(inv.pay_link_token)}` : null,
        };
      } else if (rawAct.type === 'booking') {
        const et = bookingMap.get(String(rawAct.id || ''));
        const active = Boolean(schedulingOn && et && String(et.owner_id) === bizId && et.is_active && et.visibility === 'public');
        hydratedAction = {
          type: 'booking',
          id: rawAct.id,
          label: et ? `${et.name} · ${et.default_duration} min` : 'Book appointment',
          cta: active ? 'Book now' : 'Ended',
          status: active ? 'active' : 'ended',
          // Its own booking page (/book/:page/:type) while that page is live; the business's page otherwise.
          href: !active ? null : et.page?.is_live && et.page.slug && et.slug
            ? `/book/${encodeURIComponent(et.page.slug)}/${encodeURIComponent(et.slug)}` : bizHref,
        };
      } else if (rawAct.type === 'coupon') {
        const campaign = couponMap.get(String(rawAct.id || ''));
        const owned = isPublicCoupon(campaign) && String(campaign.business_user_id) === bizId;
        const active = owned && couponIsLive(campaign);
        hydratedAction = {
          type: 'coupon',
          id: rawAct.id || null,
          label: owned ? couponLabel(campaign) : 'Offer',
          cta: active ? 'See offer' : 'Ended',
          status: active ? 'active' : 'ended',
          href: active ? offersHref || bizHref : null,
        };
      } else if (rawAct.type === 'order_item') {
        // Sold out when the shop marked it so, its stock ran out, or it was archived; ended when it can no longer be
        // ordered at all (the item's own switch, or the business turned ordering off).
        const found = orderItemMap.get(String(rawAct.id || ''));
        const item = found && String(found.business_user_id) === bizId ? found : null;
        const soldOut = Boolean(item) && (item.status === 'archived' || (item.status === 'active' && item.is_orderable === true && item.in_stock === false));
        const active = Boolean(item) && !soldOut && item.status === 'active' && item.is_orderable === true && orderingBusinesses.has(bizId) && Boolean(bizHref);
        const shown = item && (active || soldOut);
        hydratedAction = {
          type: 'order_item',
          id: rawAct.id,
          label: item ? orderItemLabel(item) : 'Item',
          cta: active ? 'Order' : soldOut ? 'Sold out' : 'Ended',
          status: active ? 'active' : soldOut ? 'sold_out' : 'ended',
          href: active ? `${bizHref}?item=${encodeURIComponent(item.id)}&order=1` : null,
          item: shown ? {
            id: item.id,
            name: item.name,
            price_cents: item.price_cents ?? null,
            price_text: item.price_cents != null ? money(item.price_cents) : null,
            image_url: item.image_url || null,
            has_modifiers: Array.isArray(item.modifiers) && item.modifiers.length > 0,
            in_stock: active,
            business_id: bizId,
            business_username: bizUsername,
          } : null,
        };
      }
    }

    out.set(row.id, {
      business: {
        id: bizId,
        location_id: bizMeta.location_id || null,
        place_ref: bizMeta.place_ref || row.place_ref || null,
        username: bizUsername,
      },
      action: hydratedAction,
    });
  }

  return out;
}

/**
 * Aggregate privacy-safe Action Chip tap counter (`POST /api/moments/:id/action-tap`).
 * Stores `user_id = businessUserId` (NEVER `viewer_user_id`!) in AnalyticsEvent.
 */
async function recordActionTap(momentRow) {
  if (!isBusinessMomentRow(momentRow)) return false;
  const bizId = businessAuthorIdOf(momentRow);
  const actionType = momentRow.post_metadata?.moment?.business?.action?.type;
  if (!bizId || !actionType) return false;

  const { error } = await supabaseAdmin.from('AnalyticsEvent').insert({
    event: 'business_moment_action_tap',
    user_id: bizId,
    properties: {
      business_user_id: bizId,
      moment_id: momentRow.id,
      action_type: String(actionType),
    },
  });
  if (error) {
    logger.warn('businessMoments.action_tap_failed', { momentId: momentRow.id, error: error.message });
    return false;
  }
  return true;
}

module.exports = {
  ALLOWED_BUSINESS_HOURS,
  DAILY_CAP_PER_LOCATION,
  LIVE_RADIUS_METERS,
  isBusinessMomentRow,
  businessAuthorIdOf,
  getDailyCapForLocation,
  resolvePublicStorefrontLocation,
  getAvailableActionTypes,
  getActionChoices,
  listEligibleBusinessesForMoments,
  validateMomentAction,
  placePreviewForBusiness,
  prepareBusinessMomentCreate,
  hydrateBusinessMoments,
  recordActionTap,
};
