'use strict';

/**
 * What a coupon's "Order on Pantopus" opens (Wave E): the checkouts a business has that a mail coupon can be spent in.
 *
 *   business_page   the business's counter page (pantopus.com/pay/b/<username>): the customer types the amount.
 *                   Always choosable; `available` says whether it takes payments now.
 *   catalog_item    a service in the catalog that is booked online and paid for when it is booked.
 *   event_type      a booking type that isn't tied to a catalog service, paid for when it is booked.
 *
 * A booking takes a coupon only when it is a business's, priced, paid when booked and confirmed at once
 * (bookingService.couponForBooking), so only those are listed. A single-use pay-link is one payer's own bill and a
 * Marketplace listing has no coupon checkout yet: neither is a campaign's target.
 *
 * The same resolver answers the composer's list, checks a draft's choice and gives a resident's ticket what it needs
 * to open the checkout, so the three never disagree.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const TYPES = ['business_page', 'catalog_item', 'event_type'];
const EVENT_COLUMNS = 'id, name, slug, price_cents, deposit_cents, currency, pay_when, requires_approval, is_active, '
  + 'visibility, default_duration, catalog_item_id, owner_type, owner_id, page:page_id(slug, is_live, is_paused)';

const scheduling = () => require('../scheduling/schedulingShared');
const payments = () => require('../scheduling/schedulingPaymentsService');
const payLinks = () => require('../businessMoney/payLinks');

function webBase() {
  return String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');
}
const bookUrl = (pageSlug, slug) => `${webBase()}/book/${encodeURIComponent(pageSlug)}/${encodeURIComponent(slug)}`;
const counterUrl = (username) => (username ? `${webBase()}/pay/b/${encodeURIComponent(username)}` : null);

/** A booking type a coupon can be spent on now. */
function takesCoupon(eventType) {
  return Boolean(eventType)
    && eventType.owner_type === 'business' && eventType.is_active === true && eventType.visibility === 'public'
    && eventType.page?.is_live === true && !eventType.page.is_paused
    && payments().isPriced(eventType) && !eventType.requires_approval
    && String(eventType.currency || 'USD').toUpperCase() === 'USD';
}

function bookingOf(eventType) {
  return {
    event_type_id: eventType.id,
    page_slug: eventType.page.slug,
    event_type_slug: eventType.slug,
    price_cents: eventType.price_cents,
    pay_now_cents: payments().chargeNowCents(eventType) || null,
    duration_min: eventType.default_duration || null,
  };
}

async function eventTypesOf(businessUserId, filter = null) {
  if (!scheduling().schedulingOn()) return [];
  let query = supabaseAdmin.from('EventType').select(EVENT_COLUMNS).eq('owner_type', 'business').eq('owner_id', businessUserId);
  if (filter) query = query.eq(filter.column, filter.value);
  const { data, error } = await query.order('sort_order').order('name').limit(100);
  if (error) throw new Error(error.message);
  return data || [];
}

/** Answers made while something couldn't be read (by the object, so nothing more is sent to anyone). */
const unread = new WeakSet();
const asUnread = (target) => { unread.add(target); return target; };
const wasUnread = (target) => Boolean(target) && unread.has(target);

async function counterTarget(business) {
  let available = false;
  let failed = false;
  try {
    const card = await payLinks().publicBusiness(business.id);
    available = await payLinks().counterOpen(business.id, card);
  } catch (err) {
    logger.warn('mailCampaigns.counter_state_unreadable', { error: err.message });
    failed = true;
  }
  const target = {
    type: 'business_page', id: null,
    label: 'Counter checkout',
    detail: 'The customer types what they are paying and the coupon comes off.',
    price_cents: null, available,
    url: counterUrl(business.username),
    username: business.username || null,
    booking: null,
  };
  return failed ? asUnread(target) : target;
}

function bookingTarget(eventType) {
  return {
    type: eventType.catalog_item_id ? 'catalog_item' : 'event_type',
    id: eventType.catalog_item_id || eventType.id,
    label: eventType.name,
    detail: payments().payText(eventType, { forBusiness: true }),
    price_cents: eventType.price_cents,
    available: true,
    url: bookUrl(eventType.page.slug, eventType.slug),
    username: null,
    booking: bookingOf(eventType),
  };
}

/** Everything the composer can offer for this business ({ id, username }), the counter first. */
async function listTargets(business) {
  const [counter, eventTypes] = await Promise.all([counterTarget(business), eventTypesOf(business.id)]);
  return [counter, ...eventTypes.filter(takesCoupon).map(bookingTarget)];
}

/**
 * One chosen target ({ type, id }) as it stands now, or null when it isn't this business's or can't take a coupon.
 * No choice is the counter.
 */
async function resolve(business, target) {
  const type = target?.type || 'business_page';
  if (type === 'business_page') return counterTarget(business);
  if (!TYPES.includes(type) || !target.id) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(target.id))) return null;
  const column = type === 'catalog_item' ? 'catalog_item_id' : 'id';
  const found = (await eventTypesOf(business.id, { column, value: target.id })).filter(takesCoupon);
  // A booking type that came from a catalog service is chosen as the service.
  const match = found.find((eventType) => (type === 'catalog_item') === Boolean(eventType.catalog_item_id));
  return match ? bookingTarget(match) : null;
}

/**
 * What a resident's ticket reads to open the checkout: never throws, and a target that has stopped taking coupons
 * (the service was archived, the page paused) falls back to the counter with `available` as it is now.
 * `kind` is the target's type (the name the coupon routes have always used).
 */
async function forTicket(business, target) {
  let resolved = null;
  try {
    resolved = await resolve(business, target) || await counterTarget(business);
  } catch (err) {
    logger.warn('mailCampaigns.order_target_unreadable', { error: err.message });
    return asUnread({ kind: 'business_page', id: null, label: null, url: counterUrl(business.username), username: business.username || null,
      available: false, price_cents: null, booking: null });
  }
  const ticket = { kind: resolved.type, id: resolved.id, label: resolved.label, url: resolved.url, username: resolved.username,
    available: resolved.available, price_cents: resolved.price_cents, booking: resolved.booking };
  return wasUnread(resolved) ? asUnread(ticket) : ticket;
}

module.exports = { TYPES, listTargets, resolve, forTicket, wasUnread };
