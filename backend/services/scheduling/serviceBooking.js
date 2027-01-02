'use strict';

// ============================================================
// A business's service, booked online (Wave C). The service in the catalog stays the one thing the business edits;
// what customers book is an event type linked to it (EventType.catalog_item_id), made and kept in step here.
// All of it waits for public_scheduling.
// ============================================================

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { money, payoutAccountReady, readByIds } = require('../businessMoney/shared');
const { audit } = require('../businessActing');
const { businessHosts, schedulesSetBy } = require('./availabilityService');
const { loadBusinessHours } = require('./businessHours');
const { bookedAt, listedAt } = require('../businessCommerce/soldAt');
const { MODE_OF_WHERE, whereChoices, whereOf } = require('./bookingPlace');
const { findPage, ensurePage, uniqueViolation } = require('./bookingPages');
const { canManageOwner, ownerColumns, schedulingOn } = require('./schedulingShared');
const payments = require('./schedulingPaymentsService');
const guestCheckout = require('../guestCheckout');
const addOns = require('./addOns');
const serviceWays = require('./serviceWays');
const resources = require('./businessResources');

const { MIN_CARD_CENTS } = payments;

const KINDS = new Set(['service', 'class', 'rental']);
/** True while a catalog item can be booked online at all: published, and a kind that is booked. */
const isBookedOnline = (item) => Boolean(item) && item.status === 'active' && KINDS.has(item.kind);
const DEFAULT_DURATION_MIN = 60;
// A price is one amount only when its unit doesn't multiply it ("per hour" does).
const ONE_AMOUNT_UNIT = /^(flat( rate| fee)?|fixed|each|total|((per )?(visit|session|service|class|job|appointment|rental)))?$/i;

const fail = (statusCode, code, error, extra = {}) => Object.assign(new Error(error), { statusCode, code, safe: true, ...extra });

/** The service's price when it is one amount in dollars a card can pay; otherwise null (none, a range, by the hour). */
function oneAmount(item) {
  if (String(item.currency || 'USD').toUpperCase() !== 'USD') return null;
  if (!(item.price_cents >= MIN_CARD_CENTS) || item.price_max_cents > item.price_cents) return null;
  return ONE_AMOUNT_UNIT.test(String(item.price_unit || '').trim()) ? item.price_cents : null;
}

const bookableMinutes = (value) => (Number.isInteger(value) && value >= 5 && value <= 1440 ? value : null);

function slugFrom(text, fallback) {
  const slug = String(text || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
  return slug || fallback;
}

function webUrl(path) {
  return `${String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '')}${path}`;
}
const bookUrl = (pageSlug, slug) => webUrl(`/book/${encodeURIComponent(pageSlug)}/${encodeURIComponent(slug)}`);

/** How a linked event type takes its money: all of it ('full') or a 'deposit' when it is booked, or nothing online ('visit'). */
function payOf(eventType) {
  if (!payments.isPriced(eventType)) return 'visit';
  return payments.chargeNowCents(eventType) < eventType.price_cents ? 'deposit' : 'full';
}

/** What the business reads under the choice it made; null when there is nothing to pay. */
const ownerPayText = (eventType) => payments.payText(eventType, { forBusiness: true });
const depositOf = (eventType) => (payOf(eventType) === 'deposit' ? eventType.deposit_cents : null);

// What a customer who cancels gets back of what they paid when they booked: the business's choices, in order, each a rule
// the event type has fields for. A service newly switched on has the first.
const CANCEL_RULES = {
  '24h': { cancellation_window_min: 24 * 60, refund_policy: 'none' },
  '48h': { cancellation_window_min: 48 * 60, refund_policy: 'partial' },
  always: { cancellation_window_min: 0, refund_policy: 'full' },
};
const [FIRST_CANCEL] = Object.keys(CANCEL_RULES);
const KEPT_AFTER = { none: 'you keep what they paid', partial: 'they get half back', deposit_only: 'you keep the deposit' };

/** Nothing is kept from a customer who cancels before the visit. */
const givesAllBack = (rule) => rule.refund_policy === 'full' || !rule.cancellation_window_min || (rule.refund_policy === 'deposit_only' && rule.deposit_refundable);

/** Which of those rules a linked event type has; 'custom' for another, which its owner made in Scheduling. */
function cancelOf(link) {
  if (link.allow_invitee_cancel === false) return 'custom';
  if (givesAllBack(link)) return 'always';
  return Object.keys(CANCEL_RULES).find((key) => CANCEL_RULES[key].refund_policy === link.refund_policy
    && CANCEL_RULES[key].cancellation_window_min === link.cancellation_window_min) || 'custom';
}

function cancelChoice(key, rule) {
  const words = rule.allow_invitee_cancel === false ? { label: "They can't cancel", detail: 'If you cancel, they get everything back' }
    : givesAllBack(rule) ? { label: 'Always a full refund', detail: 'Any time before the visit' }
      : { label: `Free until ${payments.spanText(rule.cancellation_window_min)} before`, detail: `After that, ${KEPT_AFTER[rule.refund_policy]}` };
  return { key, ...words, available: true, why_not: null };
}

const cancelChoices = (link) => [...Object.entries(CANCEL_RULES), ...(link && cancelOf(link) === 'custom' ? [['custom', link]] : [])]
  .map(([key, rule]) => cancelChoice(key, rule));

// ── Reads ────────────────────────────────────────────────────

async function readItem(businessId, itemId) {
  const { data, error } = await supabaseAdmin.from('BusinessCatalogItem')
    .select('id, business_user_id, name, description, kind, status, price_cents, price_max_cents, price_unit, currency, duration_minutes, available_at_location_ids, details')
    .eq('id', itemId).eq('business_user_id', businessId).maybeSingle();
  if (error && error.code !== '22P02') throw error;
  if (!data) throw fail(404, 'ITEM_NOT_FOUND', "That service isn't in this business's catalog.");
  return data;
}

/** The event type that books the service: the one switched on, else the last one used. Null when there never was one. */
async function readLink(itemId) {
  const { data, error } = await supabaseAdmin.from('EventType')
    .select('*, page:page_id(id, slug, is_live, is_paused), assignees:EventTypeAssignee(subject_id, is_active, priority)')
    .eq('catalog_item_id', itemId).order('is_active', { ascending: false }).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

/** The first place the catalog says offers the service. */
const catalogPlace = (item) => listedAt(item)[0] || null;

const pickedFor = (link) => (link?.assignees || []).filter((a) => a.is_active).sort((a, b) => a.priority - b.priority).map((a) => a.subject_id);

/** Active people who can take bookings. A viewer can read the calendar only. */
async function onTeam(businessId, userIds) {
  if (!userIds.length) return [];
  const { data, error } = await supabaseAdmin.from('BusinessTeam').select('user_id').eq('business_user_id', businessId).eq('is_active', true).neq('role_base', 'viewer').in('user_id', userIds);
  if (error) throw error;
  const there = new Set(data.map((m) => m.user_id));
  return userIds.filter((id) => there.has(id));
}

// Older event types use the business itself to mean the owner, not a staff selection.
const selectedPeople = (businessId, link) => pickedFor(link).filter((id) => id !== businessId);

/** True when one of these people set up a schedule of their own. */
const anyoneScheduled = async (userIds) => (await schedulesSetBy(userIds)).size > 0;

/**
 * True when nobody is picked and the owner who then does the service keeps a schedule of their own: customers see the
 * opening hours only where that schedule is free too (availabilityService.resolveBusinessMembers).
 */
async function ownerNarrows(businessId, link, hours, staff) {
  if (!hours?.timezone || staff.length || link?.availability_source === 'business_hours') return false;
  try {
    return await anyoneScheduled(await businessHosts(businessId, link || { id: null }));
  } catch (err) {
    // Only a sentence depends on it: the sheet is still shown when the team can't be read.
    logger.warn('serviceBooking.owner_schedule_unread', { businessId, error: err.message });
    return false;
  }
}

/** Why the service can't be booked online as things stand, or null. */
function blockedBecause(item, hours, staffScheduled) {
  if (!KINDS.has(item.kind)) return { code: 'NOT_BOOKABLE', status: 422, text: 'Only a service, class or rental can be booked online.', fix: null };
  if (item.status !== 'active') return { code: 'SERVICE_NOT_ACTIVE', status: 409, text: 'Publish this service first.', fix: 'service' };
  if (staffScheduled || (hours && hours.timezone)) return null;
  if (hours) return { code: 'ADDRESS_NEEDED', status: 409, text: "Add your business's address first, so times show in your time zone.", fix: 'location' };
  return { code: 'HOURS_NEEDED', status: 409, text: 'Add your opening hours first.', fix: 'hours' };
}

/** Why customers can't book a service that is switched on: the page it is on isn't taking bookings. Null when it is. */
function pageBlocked(link) {
  if (!link?.is_active) return null;
  if (!link.page?.is_live) return { code: 'PAGE_OFF', text: "Your booking page is off, so customers can't book. Switch this on again to open it.", fix: null };
  if (link.page.is_paused) return { code: 'PAGE_PAUSED', text: "Your booking page is paused, so customers can't book.", fix: 'booking_page' };
  return null;
}

// The catalog moved the service to another place, and what it needs stayed behind: nothing is offered until that is settled.
const NEEDS_ELSEWHERE = { code: 'NEEDS_ELSEWHERE', text: 'This service is done at another place now. Choose what it needs there, then save. Until then customers see no times.', fix: null };

/** How its customers can pay. asks_cancel: something is paid when they book, so what cancelling gives back (cancelChoices) matters. */
function payChoices(item, payoutsReady) {
  const price = oneAmount(item);
  const whyNot = !price ? (item.price_cents > 0 ? "This service's price isn't one amount." : 'Add a price to this service first.')
    : payoutsReady ? null : 'Set up payouts first.';
  // Both the deposit and what it leaves are amounts a card can pay.
  const most = price ? price - MIN_CARD_CENTS : 0;
  const noDeposit = whyNot || (most < MIN_CARD_CENTS ? "This price is too small to split." : null);
  return [
    { key: 'full', label: 'Full price', detail: price ? `${money(price)} when they book` : 'When they book', available: !whyNot, why_not: whyNot, asks_cancel: true },
    { key: 'deposit', label: 'A deposit', detail: 'The rest after the visit', available: !noDeposit, why_not: noDeposit, asks_cancel: true,
      min_cents: noDeposit ? null : MIN_CARD_CENTS, max_cents: noDeposit ? null : most },
    { key: 'visit', label: 'Nothing now', detail: 'They pay you after the visit', available: true, why_not: null, asks_cancel: false },
  ];
}

function hoursText(hours, staff, ownerToo = false) {
  if (!hours) return 'Customers see the times your team has set.';
  if (staff.length) return "Customers see the times you're open and the people you picked are free.";
  return ownerToo ? "Customers see the times you're open and the owner is free." : "Customers see the times you're open.";
}

/** Everything the business's "Book online" sheet shows for one service, whether or not it was ever switched on. */
async function readServiceBooking({ businessId, itemId, canChange }) {
  const [item, link, payouts] = await Promise.all([readItem(businessId, itemId), readLink(itemId), payoutAccountReady(businessId)]);
  const selected = selectedPeople(businessId, link);
  const staff = await onTeam(businessId, selected);
  const needsStaff = selected.length > 0 && !staff.length;
  // One never booked online is read at the place switching it on would use (setServiceBooking): the catalog's. So the
  // sheet says up front what the switch would refuse, and the address it shows is the one customers would read.
  const place = link ? link.location_id : catalogPlace(item);
  const [hours, scheduled, where, needs] = await Promise.all([
    loadBusinessHours(businessId, place), anyoneScheduled(staff), whereChoices(businessId, place),
    resources.readNeeds(businessId, { eventTypeId: link?.id, place }),
  ]);
  const ownerToo = await ownerNarrows(businessId, link, hours, staff);
  const blocked = blockedBecause(item, hours, scheduled) || pageBlocked(link) || (link?.is_active && needs.moved ? NEEDS_ELSEWHERE : null);
  const price = oneAmount(item);
  const pay = link ? payOf(link) : price && payouts ? 'full' : 'visit';
  const on = Boolean(link?.is_active);
  const shown = link || { price_cents: price || 0, pay_when: pay === 'full' || item.price_cents === 0 ? 'booking' : 'visit' };
  const ways = await waysInSheet(item, { link, businessId, canChange });
  return {
    on,
    can_change: canChange,
    blocked: blocked && { code: blocked.code, text: blocked.text, fix: blocked.fix },
    pay,
    pay_choices: payChoices(item, Boolean(payouts)),
    // Preview the catalog price and guest card option before saving a new payment choice.
    fixed_price_text: price ? money(price) : null,
    guest_payments_available: Boolean(price && payouts && guestCheckout.available()),
    deposit_cents: link ? depositOf(link) : null,
    deposit_text: link && depositOf(link) ? money(depositOf(link)) : null,
    pay_text: ownerPayText({ owner_type: 'business', ...shown }),
    cancel: link ? cancelOf(link) : FIRST_CANCEL,
    cancel_choices: cancelChoices(link),
    duration_min: bookableMinutes(item.duration_minutes) || link?.default_duration || DEFAULT_DURATION_MIN,
    requires_approval: Boolean(link?.requires_approval),
    staff_user_ids: staff,
    staff_required: needsStaff,
    hours_text: needsStaff ? 'Choose who can do this service.' : hoursText(hours, staff, ownerToo),
    location_id: link?.location_id || null,
    // Null for one its owner made a phone or video call in Scheduling.
    where: link ? whereOf(link) : where.starts,
    where_choices: where.choices,
    book_url: on && !pageBlocked(link) ? bookUrl(link.page.slug, link.slug) : null,
    page_slug: link?.page?.slug || null,
    event_type_slug: link?.slug || null,
    event_type_id: link?.id || null,
    ways,
    add_ons: addOns.inSheet(item, { link, price, canChange }),
    // Several people share one start, each with a seat of their own.
    is_class: link?.assignment_mode === 'group',
    needs,
  };
}

/** What customers can do with a linked service, when it can be booked now: book it, or ask for a time. */
function bookingWay(link, url) {
  return {
    key: link.requires_approval ? 'request_time' : 'book',
    label: link.requires_approval ? 'Request a time' : 'Book',
    detail: link.requires_approval ? 'The business confirms it' : payments.payText(link),
    needs_sign_in: Boolean(payments.chargeNowCents(link)) && !guestCheckout.available(),
    url,
  };
}

/**
 * The other ways of a service in its sheet: what customers see, signed out and signed in, and for someone who may edit, each
 * choice and why one isn't shown. A draft's too, before it is published. Null when it can't be read: the sheet opens without.
 */
async function waysInSheet(item, { link, businessId, canChange }) {
  if (!KINDS.has(item.kind)) return null;
  try {
    const page = await serviceWays.readPage(businessId, { items: [item] });
    const chosen = serviceWays.chosenOf(item);
    const open = link?.is_active && link.visibility === 'public' && !pageBlocked(link);
    const seen = [...(open ? [bookingWay(link, bookUrl(link.page.slug, link.slug))] : []), ...serviceWays.shownWays(item, chosen, page)];
    return {
      chosen: canChange ? chosen : null,
      choices: canChange ? serviceWays.choicesFor(item, page) : null,
      preview: { signed_out: seen, signed_in: seen.map((way) => ({ ...way, needs_sign_in: false })) },
    };
  } catch (err) {
    logger.warn('serviceBooking.ways_unread', { businessId, error: err.message });
    return null;
  }
}

// ── Switching it on and off ──────────────────────────────────

/**
 * The booking page customers land on: the business's one page, put online the first time, where the business is. Only
 * services are opened by it: other kinds of booking the business set up while the page was off are closed first, so
 * switching on one service never opens something its owner isn't looking at.
 * @returns {Promise<{ page: object, closed: string[] }>} closed: the names of those, for the owner
 */
async function livePage({ businessId, actorUserId, timezone }) {
  const owner = { ownerType: 'business', ownerId: businessId, oc: ownerColumns('business', businessId) };
  // Only someone who runs the business's bookings puts its page online, or makes one: asked before a page is made.
  const there = await findPage('business', businessId);
  if (there?.is_live) return { page: there, closed: [] };
  if (!(await canManageOwner('business', businessId, actorUserId, 'edit'))) {
    throw fail(403, 'not_allowed', "Your role on this business's team doesn't allow that.");
  }
  const page = there || await ensurePage(owner, actorUserId);
  if (page.is_live) return { page, closed: [] };
  const { data: others, error: closeError } = await supabaseAdmin.from('EventType').update({ is_active: false, updated_at: new Date().toISOString() })
    .eq('page_id', page.id).eq('is_active', true).is('catalog_item_id', null).select('name');
  if (closeError) throw closeError;
  const closed = others.map((t) => t.name);
  const { data: business } = await supabaseAdmin.from('User').select('name, username').eq('id', businessId).maybeSingle();
  const patch = { is_live: true, title: page.title || business?.name || null, updated_at: new Date().toISOString(), ...(timezone ? { timezone } : {}) };
  // A page nobody has seen yet takes the business's own name in its link, when that is free. One that was changed since
  // it was made (opened, closed, edited) may have had its link given out, and keeps it.
  const named = slugFrom(business?.username || business?.name, '');
  const save = (fields) => supabaseAdmin.from('BookingPage').update(fields).eq('id', page.id).select('*').single();
  const untouched = Date.parse(page.updated_at) === Date.parse(page.created_at);
  if (untouched && /^business-[0-9a-f]{8}(-[a-z0-9]+)?$/.test(page.slug) && named.length >= 3) {
    const first = await save({ ...patch, slug: named });
    if (!first.error) return { page: first.data, closed };
    if (!uniqueViolation(first.error)) throw first.error;
  }
  const { data, error } = await save(patch);
  if (error) throw error;
  return { page: data, closed };
}

/** "Consultation and Intro call stay closed. …", for the owner; null when nothing was closed. */
function closedNote(names) {
  if (!names.length) return null;
  const listed = names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `${listed} ${names.length > 1 ? 'stay' : 'stays'} closed. You can open ${names.length > 1 ? 'them' : 'it'} in Scheduling.`;
}

/** The people who do the service, exactly these: added, kept and let go without starting anyone's rotation over. */
async function setStaff(eventTypeId, userIds) {
  const rows = userIds.map((id, priority) => ({ event_type_id: eventTypeId, subject_id: id, subject_type: 'user', priority, is_active: true }));
  if (rows.length) {
    const { error } = await supabaseAdmin.from('EventTypeAssignee').upsert(rows, { onConflict: 'event_type_id,subject_id' });
    if (error) throw error;
  }
  let gone = supabaseAdmin.from('EventTypeAssignee').delete().eq('event_type_id', eventTypeId);
  if (userIds.length) gone = gone.not('subject_id', 'in', `(${userIds.join(',')})`);
  const { error } = await gone;
  if (error) throw error;
}

// Refuse stale choices before touching the page, service or rotation. In particular,
// losing the last person is not a request to switch the work to the business owner.
async function staffAsked(businessId, link, userIds) {
  const selected = selectedPeople(businessId, link);
  const asked = userIds && [...new Set(userIds.map((id) => id.toLowerCase()))];
  const staff = await onTeam(businessId, asked?.length ? asked : selected);
  if (asked?.length && asked.length !== staff.length) {
    throw fail(422, 'STAFF_INVALID', 'The team has changed. Reopen this service and choose who can take bookings.');
  }
  if (selected.length && !staff.length) {
    throw fail(422, 'STAFF_REQUIRED', 'Choose a team member to take bookings for this service.');
  }
  return asked ?? staff;
}

async function checkLocation(businessId, locationId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id').eq('id', locationId).eq('business_user_id', businessId).eq('is_active', true).maybeSingle();
  if (error) throw error;
  if (!data) throw fail(422, 'LOCATION_INVALID', "Choose one of this business's locations.");
}

/** Saves the link: the service's own event type switched on again, or a new one with a free link on the page. */
async function saveLink({ link, page, item, businessId, fields, open = true }) {
  const update = async (id) => {
    const { data, error } = await supabaseAdmin.from('EventType')
      .update({ ...fields, is_active: open, updated_at: new Date().toISOString() }).eq('id', id).select('id').single();
    if (error) throw error;
    return data.id;
  };
  if (link) return update(link.id);
  const base = slugFrom(item.name, 'service');
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const slug = attempt === 1 ? base : attempt < 6 ? `${base}-${attempt}` : `${base}-${item.id.slice(0, 8)}`;
    const { data, error } = await supabaseAdmin.from('EventType').insert({
      ...ownerColumns('business', businessId), page_id: page.id, catalog_item_id: item.id, slug,
      min_notice_min: 120, slot_interval_min: 30, ...fields, is_active: open,
    }).select('id').single();
    if (!error) return data.id;
    if (!uniqueViolation(error)) throw error;
    // Another tap switched it on first; or the link is another service's, and the next is tried.
    const made = await readLink(item.id);
    if (made) return update(made.id);
  }
  throw new Error('No free link for this service');
}

/**
 * Switches a service's online booking on or off, or changes how it is booked. Doing it twice changes nothing.
 * Throws errors that carry { statusCode, code, safe }.
 * @returns {Promise<{ note: string|null }>} a sentence for the owner about what else happened
 */
async function setServiceBooking({ businessId, itemId, actorUserId, body }) {
  const [item, link] = await Promise.all([readItem(businessId, itemId), readLink(itemId)]);
  if (!body.on) {
    const { data, error } = await supabaseAdmin.from('EventType').update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('catalog_item_id', item.id).eq('is_active', true).select('id');
    if (error) throw error;
    // Switched off on purpose while it was hidden: showing it again leaves it off.
    await keepPaused(item, []);
    if (data.length) void audit({ businessUserId: businessId, actorUserId, action: 'catalog.booking_off', targetType: 'BusinessCatalogItem', targetId: item.id });
    return { note: null };
  }

  const staff = await staffAsked(businessId, link, body.staff_user_ids);
  if (body.location_id) await checkLocation(businessId, body.location_id);
  // Which of its locations: what was asked for, or kept; a new link, the catalog's.
  const place = body.location_id !== undefined ? body.location_id : link ? link.location_id : catalogPlace(item);
  const [hours, scheduled, payouts] = await Promise.all([loadBusinessHours(businessId, place), anyoneScheduled(staff), payoutAccountReady(businessId)]);
  const locationId = body.location_id !== undefined || link ? place : hours?.location_id === place ? place : null;
  const blocked = blockedBecause(item, hours, scheduled);
  if (blocked) throw fail(blocked.status, blocked.code, blocked.text, { fix: blocked.fix });

  const price = oneAmount(item);
  const pay = body.pay || (link ? payOf(link) : price && payouts ? 'full' : 'visit');
  // A deposit kept from before, unless the service is now too cheap for it.
  let deposit = 0;
  if (pay !== 'visit') {
    const choice = payChoices(item, Boolean(payouts)).find((c) => c.key === pay);
    if (!price) throw fail(422, 'PRICE_NEEDED', choice.why_not);
    if (!payouts) throw fail(409, 'PAYOUTS_NOT_READY', choice.why_not, { fix: 'payouts' });
    if (pay === 'deposit') {
      deposit = body.deposit_cents ?? (link ? depositOf(link) : null) ?? 0;
      if (!choice.available || deposit < choice.min_cents || deposit > choice.max_cents) {
        throw fail(422, 'DEPOSIT_INVALID', choice.why_not || `A deposit can be ${money(choice.min_cents)} up to ${money(choice.max_cents)}.`);
      }
    }
  }
  // At the business or the customer's: what was asked for, or kept; a new link, where such a business starts.
  let locationMode = null;
  if (body.where || !link) {
    const { choices, starts } = await whereChoices(businessId, locationId);
    const where = body.where || starts;
    const choice = choices.find((c) => c.key === where);
    if (!choice.available) throw fail(422, 'WHERE_INVALID', choice.why_not, { fix: 'location' });
    locationMode = MODE_OF_WHERE[where];
  }
  // What cancelling gives back: what was asked for, or kept; a new link, the first choice.
  const cancel = CANCEL_RULES[body.cancel] ? body.cancel : link ? null : FIRST_CANCEL;
  const duration = body.duration_min || bookableMinutes(item.duration_minutes) || link?.default_duration || DEFAULT_DURATION_MIN;
  // What it needs is settled first, with the visits it has: refused, nothing else of this is saved either.
  const service = link && { id: link.id, location_id: locationId, assignment_mode: link.assignment_mode };
  if (body.needs && link) await resources.setNeeds({ businessId, actorUserId, service, needs: body.needs });
  else if (link && locationId !== link.location_id && await resources.hasNeeds(businessId, link.id)) {
    throw fail(409, 'NEEDS_ELSEWHERE', 'This service reserves a room or equipment where it is now. Change where it’s offered first, then choose what it needs there.');
  }
  const { page, closed } = await livePage({ businessId, actorUserId, timezone: hours?.timezone });
  // A new one that needs something opens once it has it, so nobody books it without.
  const fields = {
    ...serviceFields(item, { pay, deposit, duration, link }),
    requires_approval: body.requires_approval ?? link?.requires_approval ?? false,
    ...(cancel && !(link && cancelOf(link) === cancel) ? { ...CANCEL_RULES[cancel], allow_invitee_cancel: true } : {}),
    location_id: locationId,
    ...(locationMode ? { location_mode: locationMode } : {}),
    // A place its owner wrote in Scheduling goes when the service is done elsewhere.
    ...(locationMode && link && locationMode !== link.location_mode ? { location_detail: null } : {}),
    // Several people: whoever is free, in turn. A class with seats, or people who come together, keeps its own way.
    ...(link && ['group', 'collective'].includes(link.assignment_mode) ? {} : { assignment_mode: staff.length > 1 ? 'round_robin' : 'one_on_one' }),
  };
  const waits = !link && body.needs?.length > 0;
  const eventTypeId = await saveLink({ link, page, item, businessId, fields, open: !waits });
  if (waits) {
    await resources.setNeeds({ businessId, actorUserId, service: { id: eventTypeId, location_id: locationId, assignment_mode: fields.assignment_mode }, needs: body.needs });
    await saveLink({ link: { id: eventTypeId }, page, item, businessId, fields });
  }
  if (body.staff_user_ids) await setStaff(eventTypeId, staff);
  // The length is the service's own: the catalog shows it, and the next edit there keeps it.
  if (body.duration_min && body.duration_min !== item.duration_minutes) {
    const { error } = await supabaseAdmin.from('BusinessCatalogItem').update({ duration_minutes: body.duration_min }).eq('id', item.id).eq('business_user_id', businessId);
    if (error) throw error;
  }
  if (!link?.is_active) void audit({ businessUserId: businessId, actorUserId, action: 'catalog.booking_on', targetType: 'BusinessCatalogItem', targetId: item.id, metadata: { pay } });
  return { note: closedNote(closed) };
}

/** What an event type takes from the service it books. */
function serviceFields(item, { pay, deposit = 0, duration, link }) {
  const price = oneAmount(item);
  const others = (link?.durations || []).filter((d) => d !== link.default_duration && d !== duration);
  return {
    name: String(item.name).slice(0, 200),
    description: item.description ? String(item.description).slice(0, 2000) : null,
    price_cents: price || 0,
    deposit_cents: deposit,
    currency: 'USD',
    pay_when: pay !== 'visit' || item.price_cents === 0 ? 'booking' : 'visit',
    default_duration: duration,
    durations: [duration, ...others],
  };
}

/** Keeps (or forgets) which bookings a hidden service had on, in the item's own details; its page never carries those. */
async function keepPaused(item, linkIds) {
  if (JSON.stringify(item.details?.booking_paused || []) === JSON.stringify(linkIds)) return;
  // Written on the details as they are by now: its ways or add-ons may have been saved since it was read.
  const { error } = await require('../businessCommerce/itemSaves').saveUnchanged({
    businessUserId: item.business_user_id, itemId: item.id, select: 'id', columns: 'details',
    write: ({ details }) => {
      const { booking_paused: _before, ...rest } = details || {};
      return { details: linkIds.length ? { ...rest, booking_paused: linkIds } : rest };
    },
  });
  if (error) throw error;
}

/**
 * A service was edited: what customers book follows. A draft or archived service, or one made a kind that isn't booked
 * (a product), stops being bookable. One only hidden as a draft is booked again when it is shown again: whoever hides a
 * service for a week and shows it isn't told its booking stayed off. An archived one put back is switched on again by its
 * owner. Throws, so an edit whose price customers wouldn't see is never answered as saved.
 */
async function syncServiceBooking(item) {
  const { data: links, error } = await supabaseAdmin.from('EventType')
    .select('id, owner_type, is_active, location_id, price_cents, deposit_cents, pay_when, default_duration, durations').eq('catalog_item_id', item.id);
  if (error) throw error;
  const shown = isBookedOnline(item);
  const waiting = Array.isArray(item.details?.booking_paused) ? item.details.booking_paused : [];
  const hidden = item.status === 'draft' && KINDS.has(item.kind);
  // Written before anything is switched off: if the rest fails, showing it again still knows what was on.
  if (hidden) await keepPaused(item, (links || []).filter((link) => link.is_active || waiting.includes(link.id)).map((link) => link.id).sort());
  for (const link of links || []) {
    // A price that is no longer one amount can't be charged when it is booked; one a deposit no longer fits is charged whole.
    const price = oneAmount(item);
    const pay = price ? payOf(link) : 'visit';
    const deposit = pay === 'deposit' && price - link.deposit_cents >= MIN_CARD_CENTS ? link.deposit_cents : 0;
    const { error: saveError } = await supabaseAdmin.from('EventType').update({
      ...serviceFields(item, { pay, deposit, duration: bookableMinutes(item.duration_minutes) || link.default_duration, link }),
      ...(!shown ? { is_active: false } : waiting.includes(link.id) ? { is_active: true } : {}),
      location_id: await bookedAt(item, link.location_id),
      updated_at: new Date().toISOString(),
    }).eq('id', link.id);
    if (saveError) throw saveError;
  }
  if (!hidden && waiting.length) await keepPaused(item, []);
}

/** The same for many items at once, as after an import, a bulk change or a register's sync: only those that are booked are written. */
async function syncServiceBookings(items) {
  if (!items.length) return;
  const linked = new Set((await readByIds(items.map((item) => item.id), (ids) => supabaseAdmin.from('EventType')
    .select('catalog_item_id').in('catalog_item_id', ids))).map((link) => link.catalog_item_id));
  for (const item of items) if (linked.has(item.id)) await syncServiceBooking(item);
}

// ── What others see ──────────────────────────────────────────

async function linksByItem(items, columns, businessId = null) {
  const ids = (items || []).map((i) => i.id);
  if (!ids.length || !schedulingOn()) return new Map();
  // A hundred ids at a time: a long catalog's, all in one address, are refused, and no service could be booked.
  const rows = await readByIds(ids, (some) => supabaseAdmin.from('EventType')
    .select(`${columns}, owner_id, catalog_item_id, page:page_id(slug, owner_type, owner_id, is_live, is_paused)`).in('catalog_item_id', some));
  const links = new Map();
  for (const link of rows) {
    // A catalog item and a page are independent references. Neither proves who offers the service.
    if (businessId && (link.owner_type !== 'business' || link.owner_id !== businessId
      || link.page?.owner_type !== 'business' || link.page.owner_id !== businessId)) continue;
    if (!links.has(link.catalog_item_id) || link.is_active) links.set(link.catalog_item_id, link);
  }
  return links;
}

/**
 * The business's public services, each one that can be booked online with its `book_url` and `booking`. One read, none
 * while scheduling is off. Never fails the page: a read that fails leaves the services without a Book button, as does a
 * block between the business and whoever is looking (`viewerId`).
 */
async function attachBooking(items, { businessId, viewerId = null }) {
  if (!businessId) return items;
  try {
    const [links, blocked] = await Promise.all([
      linksByItem(items, 'owner_type, slug, is_active, visibility, default_duration, price_cents, deposit_cents, pay_when', businessId),
      viewerId && schedulingOn() ? require('../blockService').isBlocked(viewerId, businessId) : false,
    ]);
    if (!links.size || blocked) return items;
    return items.map((item) => {
      const link = links.get(item.id);
      if (!link || !link.is_active || link.visibility !== 'public' || !link.page?.is_live || link.page.is_paused) return item;
      return {
        ...item,
        book_url: bookUrl(link.page.slug, link.slug),
        booking: {
          page_slug: link.page.slug, event_type_slug: link.slug, duration_min: link.default_duration,
          // What booking it charges, null for nothing (it may still be paid for after the visit); and what is said of it.
          pay_now_cents: payments.chargeNowCents(link) || null,
          pay_text: payments.payText(link),
        },
      };
    });
  } catch (err) {
    logger.warn('serviceBooking.attach_failed', { error: err.message });
    return items;
  }
}

/**
 * The same services with `ways`: everything a customer can do with one whose business chose more than booking (serviceWays.js).
 * `chosen`: those choices by item, as the page read them (storefront.forPage). `page`: what the page shows of the business, where
 * it was read already. A service without a choice, and every one when something can't be read or across a block, stays as it is.
 */
async function attachWays(items, { businessId, viewerId = null, chosen, page = null }) {
  if (!chosen?.size || !schedulingOn()) return items;
  try {
    const chosenItems = items.filter((item) => chosen.has(item.id));
    const [links, blocked, shown] = await Promise.all([
      linksByItem(chosenItems.filter((item) => item.book_url), 'owner_type, slug, is_active, visibility, requires_approval, price_cents, deposit_cents, pay_when', businessId),
      viewerId ? require('../blockService').isBlocked(viewerId, businessId) : false,
      page || serviceWays.readPage(businessId, { items: chosenItems, viewerId }),
    ]);
    if (blocked) return items;
    return items.map((item) => {
      if (!chosen.has(item.id)) return item;
      const { ways, available_at_location_ids: at } = chosen.get(item.id);
      const link = links.get(item.id);
      return {
        ...item,
        ways: [...(link ? [bookingWay(link, item.book_url)] : []), ...serviceWays.shownWays({ ...item, available_at_location_ids: at }, ways, shown)],
      };
    });
  } catch (err) {
    logger.warn('serviceBooking.ways_unread', { businessId, error: err.message });
    return items;
  }
}

/**
 * The business's booking page as a customer finds it (`booking` on its card and public page, business-discovery-map
 * CONTRACT §11): { enabled: true, slug, bookable_service_count, free_service_count } while public scheduling is on, its
 * page is live and not paused, and the page lists at least one active public event type (what GET /book/:slug lists);
 * `free_service_count` is how many of them take no money to book.
 * Null otherwise, for its own team (who don't book themselves), and across a block between the business and whoever is
 * looking (`viewerId`, null when signed out). Never fails the page: a read that fails answers null.
 */
async function bookingSummary(businessId, { viewerId = null } = {}) {
  if (!businessId || !schedulingOn()) return null;
  try {
    const [page, blocked, insider] = await Promise.all([
      findPage('business', businessId),
      viewerId ? require('../blockService').isBlocked(viewerId, businessId) : false,
      viewerId ? require('../businessMoney/shared').isBusinessInsider(businessId, viewerId) : false,
    ]);
    if (!page?.is_live || page.is_paused || !page.slug || blocked || insider) return null;
    const { data, error } = await supabaseAdmin.from('EventType').select('owner_type, price_cents, deposit_cents, pay_when')
      .eq('page_id', page.id).eq('owner_type', 'business').eq('owner_id', businessId)
      .eq('is_active', true).eq('visibility', 'public');
    if (error) throw error;
    const listed = data || [];
    if (!listed.length) return null;
    return {
      enabled: true,
      slug: page.slug,
      bookable_service_count: listed.length,
      free_service_count: listed.filter((eventType) => !payments.chargeNowCents(eventType)).length,
    };
  } catch (err) {
    logger.warn('serviceBooking.summary_failed', { error: err.message });
    return null;
  }
}

/**
 * Of these businesses, the ones a signed-out visitor can book and where (Map of business id → booking page slug):
 * bookingSummary for a page of them, in two reads. Never fails the page: a read that fails answers none.
 */
async function bookingSlugs(businessIds) {
  if (!businessIds.length || !schedulingOn()) return new Map();
  try {
    const pages = await readByIds(businessIds, (ids) => supabaseAdmin.from('BookingPage').select('id, owner_id, slug, is_live, is_paused')
      .eq('owner_type', 'business').in('owner_id', ids).order('created_at', { ascending: true }));
    const first = new Map();
    for (const page of pages) if (!first.has(page.owner_id)) first.set(page.owner_id, page);
    const live = [...first.values()].filter((page) => page.is_live && !page.is_paused && page.slug);
    const owners = new Map(live.map((page) => [page.id, page.owner_id]));
    const listed = await readByIds([...owners.keys()], (ids) => supabaseAdmin.from('EventType').select('page_id, owner_id')
      .in('page_id', ids).eq('owner_type', 'business').eq('is_active', true).eq('visibility', 'public'));
    const withServices = new Set(listed.filter((et) => owners.get(et.page_id) === et.owner_id).map((et) => et.page_id));
    return new Map(live.filter((page) => withServices.has(page.id)).map((page) => [page.owner_id, page.slug]));
  } catch (err) {
    logger.warn('serviceBooking.summary_failed', { error: err.message });
    return new Map();
  }
}

/** The business's own catalog list, while scheduling is on: whether each service is booked online. Unread, it isn't said. */
async function attachOwnerBooking(items) {
  if (!schedulingOn()) return items;
  let links;
  try {
    links = await linksByItem(items, 'owner_type, slug, is_active, price_cents, deposit_cents, pay_when');
  } catch (err) {
    logger.warn('serviceBooking.attach_failed', { error: err.message });
    return items;
  }
  return items.map((item) => {
    const link = links.get(item.id);
    return {
      ...item,
      booking: link ? { on: link.is_active, pay_text: ownerPayText(link), book_url: link.is_active && !pageBlocked(link) ? bookUrl(link.page.slug, link.slug) : null } : null,
    };
  });
}

module.exports = { readServiceBooking, setServiceBooking, syncServiceBooking, syncServiceBookings, attachBooking, attachWays, attachOwnerBooking, bookingSummary, bookingSlugs, isBookedOnline };
