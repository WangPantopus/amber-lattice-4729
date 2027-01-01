'use strict';

/**
 * What a coupon's "Order on Pantopus" opens (Wave E): the checkouts a business has that a mail coupon can be spent in.
 *
 *   business_page   the business's counter page (pantopus.com/pay/b/<username>): the customer types the amount.
 *                   Always choosable; `available` says whether it takes payments now.
 *   catalog_item    a service in the catalog that is booked online and paid for when it is booked.
 *   event_type      a booking type that isn't tied to a catalog service, paid for when it is booked.
 *   storefront_order  the business's storefront (Wave D): it opens with the coupon already in the bag. Listed only while
 *                   the business takes card orders (ordering on, card payment on, payouts ready): a coupon never comes
 *                   off an order paid at pickup. A `catalog_item` that can be ordered for pickup is the same, opened
 *                   at that item. Both carry `storefront: { business_id, username, item_id }`; no other target does.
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
const { isOver } = require('../businessCommerce/batch');

const TYPES = ['business_page', 'catalog_item', 'event_type', 'storefront_order'];
const MAX_ITEM_TARGETS = 50;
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
const storefrontUrl = (username, itemId = null) => (username
  ? `${webBase()}/b/${encodeURIComponent(username)}?${itemId ? `item=${encodeURIComponent(itemId)}&` : ''}order=1` : null);
const money = (cents) => require('../businessMoney/shared').money(cents);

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

// ── The storefront (Wave D) ──────────────────────────────────

/** The business's user name, read when the caller didn't pass it (a draft is checked by id alone). */
async function usernameOf(business) {
  if (business.username) return business.username;
  const { data, error } = await supabaseAdmin.from('User').select('username').eq('id', business.id).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.username || null;
}

/**
 * True while a coupon can be spent in the business's storefront: it takes orders, takes them by card (a coupon comes off
 * a card order only; an order paid at pickup shows the coupon at the counter instead), and its payout account is
 * ready. Throws when it can't be read.
 */
async function takesOrders(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessProfile').select('commerce_settings').eq('business_user_id', businessUserId).maybeSingle();
  if (error) throw new Error(error.message);
  const settings = data?.commerce_settings || {};
  if (settings.ordering_enabled !== true || settings.prepaid_enabled === false) return false;
  return Boolean(await require('../businessMoney/shared').payoutAccountReady(businessUserId));
}

async function orderableItems(businessUserId, itemId = null) {
  let query = supabaseAdmin.from('BusinessCatalogItem').select('id, name, price_cents, in_stock, details')
    .eq('business_user_id', businessUserId).eq('status', 'active').eq('is_orderable', true);
  if (itemId) query = query.eq('id', itemId);
  const { data, error } = await query.order('sort_order').limit(itemId ? 1 : MAX_ITEM_TARGETS);
  if (error) throw new Error(error.message);
  return data || [];
}

function storefrontTarget(business, username) {
  return {
    type: 'storefront_order', id: null,
    label: 'Storefront order',
    detail: 'Opens your storefront with the coupon already in the bag.',
    price_cents: null, available: true,
    url: storefrontUrl(username), username,
    booking: null,
    storefront: { business_id: String(business.id), username, item_id: null },
  };
}

function itemTarget(business, username, item) {
  return {
    type: 'catalog_item', id: item.id,
    label: item.name,
    detail: [item.price_cents != null ? money(item.price_cents) : null, 'order for pickup'].filter(Boolean).join(' · '),
    price_cents: item.price_cents ?? null,
    // Sold out today is back tomorrow: the ticket falls back to the counter meanwhile.
    available: item.in_stock !== false && !isOver(item),
    url: storefrontUrl(username, item.id), username,
    booking: null,
    storefront: { business_id: String(business.id), username, item_id: item.id },
  };
}

/** The storefront's targets for the composer: none unless the business takes orders and has something to order. */
async function storefrontTargets(business) {
  try {
    if (!(await takesOrders(business.id))) return [];
    const [username, items] = await Promise.all([usernameOf(business), orderableItems(business.id)]);
    if (!username || !items.length) return [];
    return [storefrontTarget(business, username), ...items.map((item) => itemTarget(business, username, item))];
  } catch (err) {
    // The composer keeps the targets it has always had.
    logger.warn('mailCampaigns.storefront_targets_unreadable', { error: err.message });
    return [];
  }
}

/** One storefront target as it stands now, or null. `itemId` null is the whole storefront. Throws when unreadable. */
async function resolveStorefront(business, itemId) {
  if (!(await takesOrders(business.id))) return null;
  const [username, items] = await Promise.all([usernameOf(business), orderableItems(business.id, itemId)]);
  if (!username || !items.length) return null;
  return itemId ? itemTarget(business, username, items[0]) : storefrontTarget(business, username);
}

/** Everything the composer can offer for this business ({ id, username }), the counter first. */
async function listTargets(business) {
  const [counter, eventTypes, storefront] = await Promise.all([counterTarget(business), eventTypesOf(business.id), storefrontTargets(business)]);
  const bookings = eventTypes.filter(takesCoupon).map(bookingTarget);
  // A service that is booked online is chosen as its booking, never twice.
  const booked = new Set(bookings.filter((target) => target.type === 'catalog_item').map((target) => String(target.id)));
  return [counter, ...bookings, ...storefront.filter((target) => target.type !== 'catalog_item' || !booked.has(String(target.id)))];
}

/**
 * One chosen target ({ type, id }) as it stands now, or null when it isn't this business's or can't take a coupon.
 * No choice is the counter.
 */
async function resolve(business, target) {
  const type = target?.type || 'business_page';
  if (type === 'business_page') return counterTarget(business);
  if (type === 'storefront_order') return resolveStorefront(business, null);
  if (!TYPES.includes(type) || !target.id) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(target.id))) return null;
  const column = type === 'catalog_item' ? 'catalog_item_id' : 'id';
  const found = (await eventTypesOf(business.id, { column, value: target.id })).filter(takesCoupon);
  // A booking type that came from a catalog service is chosen as the service.
  const match = found.find((eventType) => (type === 'catalog_item') === Boolean(eventType.catalog_item_id));
  if (match) return bookingTarget(match);
  // Not a service booked online: an item ordered for pickup from the storefront, when it is one.
  return type === 'catalog_item' ? resolveStorefront(business, target.id) : null;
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
  // A storefront target that can't be ordered from now (sold out today) opens the counter instead, as an ended one does.
  if (resolved.storefront && !resolved.available) resolved = await counterTarget(business);
  const ticket = { kind: resolved.type, id: resolved.id, label: resolved.label, url: resolved.url, username: resolved.username,
    available: resolved.available, price_cents: resolved.price_cents, booking: resolved.booking,
    ...(resolved.storefront ? { storefront: resolved.storefront } : {}) };
  return wasUnread(resolved) ? asUnread(ticket) : ticket;
}

module.exports = { TYPES, listTargets, resolve, forTicket, wasUnread };
