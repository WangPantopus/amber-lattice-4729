'use strict';

/**
 * One home on a street day, from its first question to a reserved visit (docs/product/crew-day/README.md).
 *
 *  - Asking never books: a question, a request and a quote take no spot and no card. A home is on the route only once it
 *    accepts one quote, exactly as it was shown, and saves a card with consent. The database admits it (the last spot goes
 *    to one home; a conditional day goes ahead once).
 *  - A standard home gets the crew's listed price at once. Anything the crew marked for its own look goes to it, with a
 *    time to answer by.
 *  - Every quote is kept as it was sent (the 'quote_sent' events), with when it was accepted. A message never changes a
 *    price: extra work stands as a proposal until the household approves its new total and the card covers it.
 *  - Leaving is free until the crew starts the work, and nobody else's price moves.
 *
 * `who` is whoever is asking for the household: { userId } signed in, or { token } by the private link.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const guests = require('./guests');
const cards = require('./cards');
const money = require('./money');
const notices = require('./notices');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const bookingNotFound = () => new CrewDayError(404, 'NOT_FOUND', "We couldn't find that visit.");
const dayNotFound = () => new CrewDayError(404, 'NOT_FOUND', "This Crew Day isn't available.");
const nowIso = () => new Date().toISOString();

function text(value, max) {
  if (value == null) return null;
  if (typeof value !== 'string') throw invalid('That has to be text.');
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();
  if (clean.length > max) throw invalid(`Keep it to ${max} characters.`);
  return clean || null;
}

// ── Reading ────────────────────────────────────────────────────

async function loadBooking(bookingId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(bookingId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('id', bookingId).maybeSingle();
  if (error) throw store.unavailable('booking', error);
  return data || null;
}

/** The booking and its day, for its own household only. */
async function householdBooking(bookingId, who) {
  const booking = await loadBooking(bookingId);
  const mine = booking && booking.status !== 'unverified' && ((who.userId && String(booking.household_user_id) === String(who.userId))
    || (who.token && guests.opens(booking, who.token)));
  if (!mine) throw bookingNotFound();
  return { booking, day: await store.getDay(booking.crew_day_id) };
}

/** The booking and its day, for the crew: the people on its route, or `permission`. */
async function crewBooking(bookingId, userId, permission = null) {
  const booking = await loadBooking(bookingId);
  if (!booking || booking.status === 'unverified') throw bookingNotFound();
  const day = await store.getDay(booking.crew_day_id, { kind: 'offer' });
  await (permission ? require('./days').requireCrew(day, userId, permission) : require('./days').requireRoute(day, userId));
  return { booking, day };
}

/** A live day by its share code, or 404 (the public read's rule). */
async function liveDayByCode(code) {
  if (!rules.SHARE_CODE_PATTERN.test(String(code || ''))) throw dayNotFound();
  const day = await store.getDayByCode(String(code));
  if (!day || !rules.LIVE_DAY_STATUSES.includes(day.status)) throw dayNotFound();
  return day;
}

async function committedCount(dayId) {
  const { count, error } = await supabaseAdmin.from('CrewDayBooking').select('id', { count: 'exact', head: true })
    .eq('crew_day_id', dayId).in('status', rules.COMMITTED);
  if (error) throw store.unavailable('committed_count', error);
  return count || 0;
}

/** Moves a booking from one of `from` to new fields. CHANGED when it moved meanwhile; the database's own refusals by code. */
async function transition(booking, from, fields, guard = (q) => q) {
  const { data, error } = await guard(supabaseAdmin.from('CrewDayBooking').update({ ...fields, updated_at: nowIso() }).eq('id', booking.id).in('status', from))
    .select('*').maybeSingle();
  if (error) {
    if (/CREW_DAY_FULL/.test(error.message)) throw new CrewDayError(409, 'DAY_FULL', 'This Crew Day filled up while you were reserving.');
    if (/CREW_DAY_NOT_OPEN/.test(error.message)) throw new CrewDayError(409, 'DAY_NOT_OPEN', "This Crew Day isn't taking homes any more.");
    if (error.code === '23505') {
      throw /one_per_home/.test(error.message)
        ? new CrewDayError(409, 'HOME_TAKEN', 'This home already has a request on this Crew Day, made with another email or account. Open it from there, or ask the crew.')
        : new CrewDayError(409, 'ALREADY_BOOKED', 'You already have a home on this Crew Day.');
    }
    logger.error('crewDay.booking.update_failed', { bookingId: booking.id, error: error.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
  }
  if (!data) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  return data;
}

// ── Prices ─────────────────────────────────────────────────────

/** One home's price from the day's list: the option plus its add-ons, or none yet when the crew looks first at any of it. */
function priceFor(day, optionId, addOnIds = []) {
  const option = (day.price_options || []).find((o) => o.id === optionId);
  if (!option) throw invalid('Pick what fits your home.', 'option_id');
  if (!Array.isArray(addOnIds)) throw invalid('Pick extras from the list.', 'add_on_ids');
  const unique = [...new Set(addOnIds.map(String))];
  const addOns = unique.map((id) => (day.add_ons || []).find((a) => a.id === id));
  if (addOns.some((a) => !a)) throw invalid('Pick extras from the list.', 'add_on_ids');
  const items = [option, ...addOns].map((o, i) => ({ kind: i ? 'add_on' : 'option', id: o.id, label: o.label, price_cents: o.needs_look ? null : o.price_cents }));
  const needsLook = items.some((item) => item.price_cents === null);
  const total = needsLook ? null : items.reduce((sum, item) => sum + item.price_cents, 0);
  return { option_id: option.id, add_on_ids: unique, line_items: items, needs_look: needsLook, price_cents: total,
    tax_cents: total ? rules.taxInside(total, day.tax_rate_bp) : 0 };
}

const outOfArea = (day, line) => `This Crew Day doesn't reach ${line}. It covers homes near ${day.street_label}.`;

function pointOf(body) {
  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  if (body?.latitude == null || body?.longitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw invalid('Pick your address from the list.', 'address');
  }
  return { latitude, longitude };
}

/** POST /public/:code/quote: the price for this home, and whether the day reaches it. Anyone may ask; nothing is kept. */
async function quote(code, body = {}, user = null) {
  const day = await liveDayByCode(code);
  // One of the signed-in person's own homes is known by its id: its point never leaves the server.
  const own = body.home_id && user ? (await store.myHomes(user.id, { pricing: true })).find((h) => String(h.id) === String(body.home_id)) : null;
  const point = own?.point || pointOf(body);
  const price = priceFor(day, body.option_id, body.add_on_ids || []);
  const reaches = rules.inArea(day, point);
  const line = own?.line || text(body.address_line, 120) || 'this address';
  return {
    in_area: reaches,
    price_cents: price.price_cents,
    tax_cents: price.tax_cents,
    needs_look: price.needs_look,
    line_items: price.line_items,
    home_size: own ? { sq_ft: own.sq_ft, lot_sq_ft: own.lot_sq_ft, home_type: own.home_type, hint: own.size_hint } : null,
    message: reaches ? (price.needs_look ? `The crew sets this price itself, within ${day.reply_hours} hours. No card needed to ask.` : null) : outOfArea(day, line),
  };
}

// ── Asking ─────────────────────────────────────────────────────

/** "1420 Maple Street, 2B" and "1420 maple st #2b" are one home. */
function addressKey(address) {
  const words = { street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', court: 'ct', place: 'pl', circle: 'cir', boulevard: 'blvd',
    parkway: 'pkwy', terrace: 'ter', trail: 'trl', highway: 'hwy', north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw',
    southeast: 'se', southwest: 'sw', apartment: '', apt: '', unit: '', suite: '', ste: '' };
  const line = String(address.line).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map((w) => words[w] ?? w).filter(Boolean).join(' ');
  return `${line}|${String(address.zip || address.city || '').toLowerCase().slice(0, 40)}`.slice(0, 240);
}

/** The home a household typed or picked, checked against the day's area. */
async function homeFrom(day, body, userId) {
  let address;
  if (body.home_id && userId) {
    const home = (await store.myHomes(userId, { pricing: true })).find((h) => String(h.id) === String(body.home_id));
    if (!home?.point) throw invalid("We couldn't find that home. Pick your address instead.", 'home_id');
    address = { home_id: home.trusted ? home.id : null, line: home.line, city: home.city, state: home.state, zip: home.zip, ...home.point };
  } else {
    const a = body.address || {};
    const line = text(a.line, 160);
    if (!line || !/^\d/.test(line)) throw invalid('Pick your address from the list, with its house number.', 'address');
    const unit = text(a.unit, 20);
    address = { home_id: null, line: unit ? `${line}, ${/^(unit|apt|#)/i.test(unit) ? unit : `Unit ${unit}`}` : line,
      city: text(a.city, 80), state: text(a.state, 40), zip: text(a.zip, 20), ...pointOf(a) };
  }
  if (!rules.inArea(day, address)) throw new CrewDayError(422, 'OUT_OF_AREA', outOfArea(day, address.line));
  return { home_id: address.home_id, address_line: address.line, address_city: address.city, address_state: address.state, address_zip: address.zip,
    address_key: addressKey(address), latitude: address.latitude, longitude: address.longitude };
}

/** What a home asks for, as it is kept: its address, what fits it, and its note. Empty for a question alone. */
async function detailsFrom(day, body, userId, sameHome = false) {
  if (!body.option_id) return {};
  const price = priceFor(day, body.option_id, body.add_on_ids || []);
  return { ...(sameHome ? {} : await homeFrom(day, body, userId)), option_id: price.option_id, add_on_ids: price.add_on_ids, line_items: price.line_items,
    request_note: text(body.note, 500),
    ...(body.share_address_for_quote !== undefined ? { share_address_for_quote: Boolean(body.share_address_for_quote) } : {}) };
}

/** Whether the day takes homes right now (including walk-ups while the crew is on the street before booking_closes_at). */
function isTaking(day, now = new Date()) {
  return ['open', 'in_progress'].includes(day.status) && now < new Date(day.booking_closes_at)
    && (Boolean(day.confirmed_at) || !day.decide_by || now < new Date(day.decide_by));
}

function mustBeTaking(day) {
  if (isTaking(day)) return;
  const closed = !day.confirmed_at && day.decide_by && Date.parse(day.decide_by) < Date.parse(day.booking_closes_at) ? day.decide_by : day.booking_closes_at;
  throw new CrewDayError(409, 'BOOKING_CLOSED', ['open', 'in_progress'].includes(day.status) ? `Booking closed ${rules.formatDeadline(closed, day.timezone)}.`
    : "This Crew Day isn't taking homes any more.");
}

/** The last moment an answer still helps: the crew's own hours, never past the day's deadline. */
function answerBy(day, hours, now = new Date()) {
  const until = [DateTime.fromJSDate(now).plus({ hours }), DateTime.fromISO(day.booking_closes_at)];
  if (!day.confirmed_at && day.decide_by) until.push(DateTime.fromISO(day.decide_by));
  return DateTime.min(...until).toUTC().toISO();
}

// A home offered a spot from the waitlist has this long before the next one is asked.
const WAITLIST_ANSWER_HOURS = 24;

/** Homes on the waitlist, and homes from it that were offered a spot and haven't answered. Without `booking`'s own place. */
async function inLine(dayId, exceptId = null) {
  const { data: rows, error } = await supabaseAdmin.from('CrewDayBooking').select('id, status').eq('crew_day_id', dayId).in('status', ['waitlisted', ...rules.ASKING]);
  if (error) throw store.unavailable('in_line', error);
  const others = rows.filter((b) => b.id !== exceptId);
  return others.filter((b) => b.status === 'waitlisted').length + await offeredFromLine(others.filter((b) => b.status !== 'waitlisted').map((b) => b.id));
}

async function offeredFromLine(askingIds) {
  if (!askingIds.length) return 0;
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('booking_id').eq('kind', 'waitlisted').in('booking_id', askingIds);
  if (error) throw store.unavailable('offered_spots', error);
  return new Set(data.map((e) => e.booking_id)).size;
}

/** Where a home that has said what it needs goes next: the waitlist, its price, or the crew. */
async function placeFor(day, booking, { spotOpened = false, hasPlace = false } = {}) {
  if (!booking.option_id) return { status: 'question' };
  // Homes already waiting come first: a newcomer gets a price only when a spot is free beyond them.
  const taken = await committedCount(day.id) + (spotOpened || hasPlace ? 0 : await inLine(day.id, booking.id));
  if (taken >= day.capacity) return { status: 'waitlisted', price_cents: null, tax_cents: 0, reply_due_at: null, quote_expires_at: null };
  const price = priceFor(day, booking.option_id, booking.add_on_ids);
  if (price.needs_look) {
    return { status: 'price_pending', price_cents: null, tax_cents: 0, line_items: price.line_items, quote_expires_at: null, quote_scope: null,
      reply_due_at: answerBy(day, day.reply_hours), reply_late_at: null };
  }
  return { status: 'price_offered', price_cents: price.price_cents, tax_cents: price.tax_cents, line_items: price.line_items, reply_due_at: null,
    quote_scope: null, quote_no: (booking.quote_no || 0) + 1, quote_expires_at: answerBy(day, spotOpened ? WAITLIST_ANSWER_HOURS : 24 * rules.HORIZON_DAYS) };
}

/** After a home moved to its next place: what is kept on its timeline, and who hears. */
async function afterPlaced(day, booking, { actorUserId = null, spotOpened = false } = {}) {
  const event = (kind, data = {}, visibleTo = 'both', actorRole = 'household') => store.addEvent({ day, booking, actorUserId, actorRole, kind, data, visibleTo });
  if (booking.status === 'waitlisted') {
    await event('waitlisted');
    await notices.waitlisted(day, booking).catch(() => {});
  } else if (booking.status === 'price_pending') {
    await event('quote_requested', { note: booking.request_note });
    await notices.requested(day, booking, { spotOpened }).catch(() => {});
    await notices.quoteNeeded(day, booking).catch(() => {});
  } else if (booking.status === 'price_offered') {
    await event('quote_sent', { quote_no: booking.quote_no, total_cents: booking.price_cents, tax_cents: booking.tax_cents, items: booking.line_items,
      scope: null, expires_at: booking.quote_expires_at, listed: true }, 'both', 'system');
    await notices.priceReady(day, booking, { spotOpened }).catch(() => {});
  }
}

async function findRepeat(dayId, clientRequestId) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('crew_day_id', dayId).eq('client_request_id', clientRequestId).maybeSingle();
  if (error) throw store.unavailable('client_request', error);
  return data || null;
}

/**
 * What an account or proven email already has going on this day that matches this request:
 * - If `addressKeyValue` is provided, only merges into a booking for the same physical address (or an addressless
 *   open question), so one account/email can book multiple distinct addresses on the same Crew Day.
 * - If `addressKeyValue` is omitted (pure question), returns the newest live booking for that person on this day.
 */
async function liveOneOf(dayId, { userId = null, email = null, addressKeyValue = null }) {
  let query = supabaseAdmin.from('CrewDayBooking').select('*').eq('crew_day_id', dayId).in('status', rules.LIVE)
    .order('created_at', { ascending: false }).limit(20);
  query = userId ? query.eq('household_user_id', userId) : query.eq('contact_email', email).is('household_user_id', null);
  const { data, error } = await query;
  if (error) throw store.unavailable('live_one', error);
  const rows = data || [];
  if (!rows.length) return null;
  if (!addressKeyValue) return rows[0];
  return rows.find((b) => b.address_key === addressKeyValue)
    || rows.find((b) => b.status === 'question' && !b.address_key)
    || null;
}

/** Server-side check: did this signed-in user ask for or join interest on a street request answered by this Crew Day? */
async function wasFromPantopusRequest(dayId, userId) {
  if (!userId) return false;
  const { data: reqs, error } = await supabaseAdmin.from('CrewDay').select('id, created_by')
    .eq('kind', 'request').eq('fulfilled_by', dayId).limit(50);
  if (error || !reqs?.length) return false;
  if (reqs.some((r) => String(r.created_by) === String(userId))) return true;
  const { data: interest } = await supabaseAdmin.from('CrewDayInterest').select('id')
    .in('request_id', reqs.map((r) => r.id)).eq('user_id', userId).limit(1);
  return Boolean(interest?.length);
}

/**
 * First-touch locked attribution (D2):
 * 1. Repeat customer (prior qualifying paid Payment with this crew) → repeat / own (2% + card, 0% founding).
 * 2. Request-origin or operator-origin Crew Day → always pantopus (cannot be downgraded by resending a direct link).
 * 3. User originated/joined a street request answered by this day → pantopus_request / pantopus.
 * 4. Crew-initiated day: Pantopus discovery (pantopus_nearby / pantopus_request) → pantopus;
 *    direct link / QR door hanger / walk-up → own.
 */
async function resolveAttribution(day, { userId = null, email = null, source = null }) {
  const repeat = await money.isRepeatCustomer(day.business_user_id, { userId, email });
  if (repeat) return { booking_source: 'repeat', fee_basis: 'own' };
  const cleanSource = ['direct_link', 'pantopus_nearby', 'pantopus_request', 'walk_up'].includes(source) ? source : null;
  const origin = day.origin_kind || 'crew';
  if (origin === 'request' || origin === 'operator') {
    return { booking_source: cleanSource === 'pantopus_nearby' ? 'pantopus_nearby' : 'pantopus_request', fee_basis: 'pantopus' };
  }
  if (userId && await wasFromPantopusRequest(day.id, userId)) {
    return { booking_source: 'pantopus_request', fee_basis: 'pantopus' };
  }
  if (cleanSource === 'pantopus_nearby' || cleanSource === 'pantopus_request') {
    return { booking_source: cleanSource, fee_basis: 'pantopus' };
  }
  if (cleanSource === 'walk_up') {
    return { booking_source: 'walk_up', fee_basis: 'own' };
  }
  return { booking_source: 'direct_link', fee_basis: 'own' };
}

const codeAnswer = (booking) => ({ code_sent: { booking_id: booking.id, email: booking.contact_email, resend_seconds: guests.RESEND_SECONDS } });

/**
 * POST /public/:code/start: a question, a price or a place in line. Signed in, it is the account's at once. Without an
 * account it waits for the code sent to the email address; until then nobody sees it.
 * Answers { booking } or { code_sent }.
 */
async function start(code, user, body = {}) {
  const day = await liveDayByCode(code);
  const requestId = typeof body.client_request_id === 'string' ? body.client_request_id.trim() : '';
  if (requestId.length < 8 || requestId.length > 100) throw invalid('Reload the page and try again.', 'client_request_id');
  const message = text(body.message, 1000);
  if (!body.option_id && !message) throw invalid('Write your question.', 'message');
  if (body.option_id) mustBeTaking(day);
  const repeat = await findRepeat(day.id, requestId);
  if (repeat?.status === 'unverified') return codeAnswer(repeat);
  if (repeat) {
    if (user && String(repeat.household_user_id) === String(user.id)) return { booking: repeat };
    throw new CrewDayError(409, 'CHANGED', 'This request was already sent. Open the link in your email.');
  }
  const contact = user ? null : guests.contactFrom(body);
  if (user) {
    if ((await require('./days').crewAccess(day.business_user_id, user.id)).hasAccess) {
      throw new CrewDayError(409, 'OWN_CREW', "This is your own Crew Day, so you can't book it.");
    }
    if (await blockService.isBlocked(user.id, day.business_user_id)) throw new CrewDayError(422, 'CANNOT_BOOK', "You can't book this Crew Day.");
  } else {
    await guests.checkStarts(contact.email);
  }
  const details = await detailsFrom(day, body, user?.id);
  if (user) {
    const live = await liveOneOf(day.id, { userId: user.id, addressKeyValue: details.address_key || null });
    if (live) return { booking: await addTo(day, live, { userId: user.id }, details, message) };
  }
  const attribution = await resolveAttribution(day, { userId: user?.id || null, email: contact?.email || null, source: body.source || null });
  const { data: booking, error } = await supabaseAdmin.from('CrewDayBooking').insert({
    crew_day_id: day.id,
    household_user_id: user?.id || null,
    contact_name: contact?.name || null,
    contact_email: contact?.email || null,
    contact_phone: contact?.phone || null,
    ...details,
    ...attribution,
    status: 'unverified',
    service_date: day.service_date,
    window_start: day.window_start,
    window_end: day.window_end,
    client_request_id: requestId,
  }).select('*').single();
  if (error) {
    const again = error.code === '23505' ? await findRepeat(day.id, requestId) : null;
    if (again?.status === 'unverified' && !user) return codeAnswer(again);
    logger.error('crewDay.start_failed', { crewDayId: day.id, error: error.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't send your request. Please try again.");
  }
  if (message) {
    await store.addEvent({ day, booking, actorUserId: user?.id || null, actorRole: 'household', kind: 'message', data: { text: message }, visibleTo: 'both' });
  }
  if (user) return { booking: await settle(day, booking, { message }) };
  await guests.sendCode(booking, day);
  return codeAnswer(booking);
}

/** A request whose household is known takes its place, or goes when it can't (nothing half-made stays). */
async function settle(day, booking, { message = null } = {}) {
  let placed;
  try {
    placed = await transition(booking, ['unverified'], { ...await placeFor(day, booking), contact_verified_at: nowIso(), code_hash: null, code_expires_at: null,
      ...(message ? { last_household_message_at: nowIso() } : {}) });
  } catch (err) {
    if (['HOME_TAKEN', 'ALREADY_BOOKED'].includes(err.code)) await supabaseAdmin.from('CrewDayBooking').delete().eq('id', booking.id).eq('status', 'unverified');
    throw err;
  }
  await afterPlaced(day, placed, { actorUserId: placed.household_user_id });
  if (message) await notices.crewMessage(day, placed, message).catch(() => {});
  if (placed.status === 'question') await notices.linkForGuest(day, placed).catch(() => {});
  return placed;
}

/** Something more from a household already on this day: its question joins the thread, its details fill in what was missing. */
async function addTo(day, live, who, details, message) {
  let booking = live;
  if (details.option_id && ['question', 'waitlisted', ...rules.ASKING].includes(live.status)) booking = await applyDetails(day, live, who, details);
  if (message) booking = await require('./messages').fromHousehold(day, booking, who, message);
  return booking;
}

async function unverified(bookingId) {
  const booking = await loadBooking(bookingId);
  if (!booking || booking.status !== 'unverified' || !booking.contact_email) throw new CrewDayError(404, 'NOT_FOUND', 'Start your request again.');
  const day = await store.getDay(booking.crew_day_id);
  if (!day || !rules.LIVE_DAY_STATUSES.includes(day.status)) throw dayNotFound();
  return { booking, day };
}

/** POST /starts/:id/resend */
async function resend(bookingId) {
  const { booking, day } = await unverified(bookingId);
  return codeAnswer(await guests.sendCode(booking, day));
}

/**
 * POST /starts/:id/verify { code }: the email address is theirs. Someone who already has a home on this day under that
 * address gets it back, with what they just added; the second request is never made.
 */
async function verify(bookingId, code) {
  const { booking, day } = await unverified(bookingId);
  await guests.checkCode(booking, code);
  const live = await liveOneOf(day.id, { email: booking.contact_email, addressKeyValue: booking.address_key || null });
  if (live) {
    const { data: said } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', booking.id).eq('kind', 'message').limit(1);
    const details = booking.option_id ? Object.fromEntries(['home_id', 'address_line', 'address_city', 'address_state', 'address_zip', 'address_key', 'latitude',
      'longitude', 'option_id', 'add_on_ids', 'line_items', 'request_note', 'share_address_for_quote'].map((key) => [key, booking[key]])) : {};
    await supabaseAdmin.from('CrewDayBooking').delete().eq('id', booking.id).eq('status', 'unverified');
    const merged = await addTo(day, live, { userId: null }, details, said?.[0]?.data?.text || null);
    return { booking: merged, existing: true };
  }
  if (booking.option_id) mustBeTaking(day);
  return { booking: await settle(day, booking, { message: await firstMessage(booking.id) }), existing: false };
}

async function firstMessage(bookingId) {
  const { data } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', bookingId).eq('kind', 'message').limit(1);
  return data?.[0]?.data?.text || null;
}

async function applyDetails(day, booking, who, details) {
  mustBeTaking(day);
  const placed = await transition(booking, [booking.status], { ...details, ...await placeFor(day, { ...booking, ...details }, { hasPlace: rules.ASKING.includes(booking.status) }) });
  await afterPlaced(day, placed, { actorUserId: who.userId || null });
  return placed;
}

/** POST /bookings/:id/details: what a home needs, added to a question or corrected before it reserves. Priced again. */
async function details(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (!['question', 'waitlisted', ...rules.ASKING].includes(booking.status)) {
    throw new CrewDayError(409, 'NOT_EDITABLE', 'Your visit is reserved. Message the crew to change what it includes.');
  }
  if (!body.option_id) throw invalid('Pick what fits your home.', 'option_id');
  // Neither an address nor a home named: the one it already gave stays.
  return applyDetails(day, booking, who, await detailsFrom(day, body, booking.household_user_id, Boolean(booking.address_line) && !body.address && !body.home_id));
}

/** PUT /bookings/:id/photos { photo_paths }: up to three photos that help the crew price the home. */
async function requestPhotos(bookingId, who, paths) {
  const { booking } = await householdBooking(bookingId, who);
  if (!rules.LEAVABLE.includes(booking.status)) throw new CrewDayError(409, 'NOT_EDITABLE', "Photos can't be added now.");
  const valid = require('./photos').validPaths(booking, 'request', paths, { min: 0, max: 3 });
  if (!valid) throw invalid('Add up to three photos.', 'photo_paths');
  return transition(booking, [booking.status], { request_photo_paths: valid });
}

// ── The crew answers ───────────────────────────────────────────

function detailsLabel(booking) {
  const lower = (label) => label.charAt(0).toLowerCase() + label.slice(1);
  return (booking.line_items || []).filter((item) => item.kind !== 'credit').map((item, i) => (i ? lower(item.label) : item.label)).join(', ') || 'This visit';
}

/** POST /bookings/:id/quote { total_cents, scope }: the crew's own price for one home, tax included. */
async function sendQuote(bookingId, userId, body = {}) {
  const { booking, day } = await crewBooking(bookingId, userId, 'profile.edit');
  if (!rules.ASKING.includes(booking.status)) {
    throw new CrewDayError(409, 'NO_PRICE_CHECK', booking.status === 'question' ? 'This household has only asked a question so far. Answer it, and it can ask for a price.'
      : 'This home has already agreed to a price. Propose extra work instead.');
  }
  mustBeTaking(day);
  const total = Number(body.total_cents);
  if (!Number.isInteger(total) || total < 100 || total > 1000000) throw invalid('Set a total from $1 to $10,000.', 'total_cents');
  const scope = text(body.scope, 500);
  if (!scope) throw invalid('Say what the price includes.', 'scope');
  const asked = (booking.line_items || []).filter((item) => item.kind !== 'quote' || item.asked);
  const quoted = await transition(booking, rules.ASKING, {
    status: 'price_offered', price_cents: total, tax_cents: rules.taxInside(total, day.tax_rate_bp), quote_scope: scope, quote_no: booking.quote_no + 1,
    line_items: [{ kind: 'quote', id: 'quote', label: detailsLabel({ line_items: asked }).slice(0, 200), price_cents: total }],
    quote_expires_at: answerBy(day, 72), reply_due_at: null, reply_late_at: null, crew_read_at: nowIso(),
  }, (q) => q.eq('quote_no', booking.quote_no));
  await store.addEvent({ day, booking: quoted, actorUserId: userId, actorRole: 'crew', kind: 'quote_sent', visibleTo: 'both',
    data: { quote_no: quoted.quote_no, total_cents: total, tax_cents: quoted.tax_cents, items: quoted.line_items, scope, expires_at: quoted.quote_expires_at } });
  await notices.priceReady(day, quoted, { own: true }).catch(() => {});
  return quoted;
}

/** POST /bookings/:id/decline { note }: the crew can't take this home, before it is reserved. */
async function declineHome(bookingId, userId, body = {}) {
  const { booking, day } = await crewBooking(bookingId, userId, 'profile.edit');
  const from = ['question', 'waitlisted', ...rules.ASKING];
  if (!from.includes(booking.status)) throw new CrewDayError(409, 'NOT_CANCELLABLE', 'This home is reserved already. Release it instead.');
  const note = text(body.note, 500);
  const declined = await transition(booking, from, { status: 'declined', cancelled_by: 'crew', cancelled_at: nowIso(), cancel_reason: note });
  await store.addEvent({ day, booking: declined, actorUserId: userId, actorRole: 'crew', kind: 'home_declined', data: note ? { note } : {}, visibleTo: 'both' });
  await notices.ended(day, declined, 'crew_declined').catch(() => {});
  await offerSpots(day.id).catch((err) => logger.warn('crewDay.waitlist_later', { crewDayId: day.id, error: err.message }));
  return declined;
}

// ── Reserving ──────────────────────────────────────────────────

/**
 * POST /bookings/:id/reserve { quote_no, total_cents, consent, setup_intent_id | payment_method_id }: accepts the quote on
 * the screen and saves the card. For a visit within 48 hours the card is held now, and a refusal leaves the quote as it was.
 * Answers { booking, approve } (`approve`: the bank wants the household to approve the hold itself).
 */
async function reserve(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  // The same tap twice: it is reserved, once.
  if (booking.status === 'booked' && booking.quote_no === Number(body.quote_no)) return { booking, approve: null };
  if (booking.status !== 'price_offered') {
    throw new CrewDayError(409, 'NO_PRICE_OFFER', booking.status === 'price_pending' ? 'The crew is still working out your price.' : 'There is no price to accept.');
  }
  mustBeTaking(day);
  if (Date.parse(booking.quote_expires_at) <= Date.now()) throw new CrewDayError(409, 'QUOTE_EXPIRED', 'This price has expired. Ask the crew for a new one.');
  if (Number(body.quote_no) !== booking.quote_no || Number(body.total_cents) !== booking.price_cents) {
    throw new CrewDayError(409, 'QUOTE_CHANGED', 'The price changed. Check it and reserve again.');
  }
  if (body.consent !== true) throw invalid('Tick the box to agree to the hold and the charge.', 'consent');
  const card = await cards.chosen(booking, body);
  let reserved;
  try {
    reserved = await transition(booking, ['price_offered'], { ...card, status: 'booked', consent_at: nowIso(),
      consent_text: cards.consentText(day, booking.price_cents, day.timezone, booking), quote_accepted_at: nowIso() }, (q) => q.eq('quote_no', booking.quote_no));
  } catch (err) {
    if (err.code !== 'DAY_FULL') throw err;
    // The last spot went to someone else this second: first in line for the next one.
    const waiting = await transition(booking, ['price_offered'], { status: 'waitlisted' });
    await afterPlaced(day, waiting, { actorUserId: who.userId });
    throw new CrewDayError(409, 'DAY_FULL', "The last spot just went. You're on the waitlist, and no card was used.");
  }
  const today = await store.getDay(day.id);
  let approve = null;
  if (today.confirmed_at && rules.hoursUntil(reserved.service_date, reserved.window_start, day.timezone) <= rules.HOLD_WITHIN_HOURS) {
    const held = await money.placeHold(reserved, today, { quiet: true, first: true }).catch((err) => ({ ...reserved, hold_state: null, unread: err }));
    if (held.hold_state === 'failed' && held.hold_failure === 'authentication_required') {
      ({ booking: reserved, approve } = await money.approval(held, today));
    } else if (held.hold_state === 'failed') {
      await transition(held, ['booked'], { status: 'price_offered', quote_accepted_at: null, hold_state: null, hold_failure: null, hold_fix_by: null,
        payment_method_id: null, card_brand: null, card_last4: null });
      throw new CrewDayError(402, 'CARD_DECLINED', `${cards.label(reserved)} was declined. Nothing was charged and your price still stands. Try another card.`);
    } else if (!held.unread) reserved = held;
  }
  await store.addEvent({ day, booking: reserved, actorUserId: who.userId, actorRole: 'household', kind: 'quote_accepted', visibleTo: 'both',
    data: { quote_no: reserved.quote_no, total_cents: reserved.price_cents, consent: reserved.consent_text } });
  await notices.reserved(today, reserved).catch(() => {});
  await notices.homeReserved(today, reserved, await committedCount(day.id)).catch(() => {});
  if (today.confirmed_by === 'minimum') await require('./days').announceConfirmed(today, { except: reserved.id });
  return { booking: reserved, approve };
}

// ── Leaving ────────────────────────────────────────────────────

/** Ends a home that hasn't been worked on: its hold is let go, and the next home in line hears of the spot. */
async function end(day, booking, { by, reason, note = null, actorUserId = null, status = 'cancelled', guard, fields = {} }) {
  const ended = await transition(booking, rules.LEAVABLE, { ...fields, status, cancelled_by: by, cancelled_at: nowIso(), access_note: null,
    // The reason's key, then the words that came with it.
    cancel_reason: note ? `${reason}|${note}` : reason }, guard);
  await money.letGo(ended);
  await store.addEvent({ day, booking: ended, actorUserId, actorRole: by, kind: 'home_ended', data: { reason, ...(note ? { note } : {}) }, visibleTo: 'both' });
  if ([...rules.COMMITTED, ...rules.ASKING].includes(booking.status)) await offerSpots(day.id).catch((err) => logger.warn('crewDay.waitlist_later', { crewDayId: day.id, error: err.message }));
  return ended;
}

/** POST /bookings/:id/leave: the household leaves, free, any time before the crew starts the work. */
async function leave(bookingId, who) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (booking.status === 'cancelled') return booking;
  if (!rules.LEAVABLE.includes(booking.status) || booking.started_at) {
    throw new CrewDayError(409, 'NOT_CANCELLABLE', "The crew has already started, so this can't be cancelled here. Message the crew.");
  }
  const within24h = rules.COMMITTED.includes(booking.status)
    && (rules.hoursUntil(booking.service_date, booking.window_start, day.timezone) ?? 999) <= 24;
  const left = await end(day, booking, {
    by: 'household', reason: 'household', actorUserId: who.userId,
    fields: within24h ? { cancelled_within_24h: true } : {},
    guard: (q) => q.is('started_at', null),
  });
  if (booking.status !== 'question') await notices.homeLeft(day, left, rules.COMMITTED.includes(booking.status)).catch(() => {});
  return left;
}

/**
 * An account is being deleted: its visits the crew hasn't started end free, and nothing of where it lives stays on any of
 * them. (An account with a payment can't be deleted, so a started or finished visit never gets here.)
 */
async function forgetHousehold(userId) {
  const { data: rows, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('household_user_id', userId);
  if (error) throw store.unavailable('forget_household', error);
  for (const booking of rows || []) {
    /* eslint-disable no-await-in-loop -- a person's few visits */
    if (rules.LEAVABLE.includes(booking.status) && !booking.started_at) {
      const day = await store.getDay(booking.crew_day_id);
      const left = await end(day, booking, { by: 'household', reason: 'household', actorUserId: userId, guard: (q) => q.is('started_at', null) });
      if (booking.status !== 'question') await notices.homeLeft(day, left, rules.COMMITTED.includes(booking.status)).catch(() => {});
    }
    const { error: cleared } = await supabaseAdmin.from('CrewDayBooking').update({ home_id: null, address_line: null, address_city: null, address_state: null, address_zip: null,
      address_key: null, latitude: null, longitude: null, access_note: null, request_note: null, request_photo_paths: [], updated_at: nowIso() })
      .eq('id', booking.id).in('status', rules.ENDED);
    if (cleared) throw store.unavailable('forget_address', cleared);
    /* eslint-enable no-await-in-loop */
  }
}

/** POST /bookings/:id/release { note }: the crew lets a reserved home go, at no charge. */
async function release(bookingId, userId, body = {}) {
  const { booking, day } = await crewBooking(bookingId, userId, 'profile.edit');
  if (booking.status === 'cancelled') return booking;
  if (!['booked', 'new_dates', 'on_the_way'].includes(booking.status) || booking.started_at) {
    throw new CrewDayError(409, 'NOT_CANCELLABLE', "This home can't be released now.");
  }
  const released = await end(day, booking, { by: 'crew', reason: 'released', note: text(body.note, 400), actorUserId: userId });
  await notices.ended(day, released, 'crew_released').catch(() => {});
  return released;
}

/** Spots that opened go to the homes that waited longest: each gets its price, or asks the crew for one. */
async function offerSpots(dayId) {
  const day = await store.getDay(dayId);
  if (!day || !isTaking(day)) return 0;
  const { data: waiting, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('crew_day_id', day.id).eq('status', 'waitlisted')
    .order('created_at').limit(rules.CAPACITY.max);
  if (error) throw store.unavailable('waitlist', error);
  if (!waiting?.length) return 0;
  const { data: asking, error: askingError } = await supabaseAdmin.from('CrewDayBooking').select('id').eq('crew_day_id', day.id).in('status', rules.ASKING);
  if (askingError) throw store.unavailable('waitlist_asking', askingError);
  let free = day.capacity - await committedCount(day.id) - await offeredFromLine(asking.map((b) => b.id));
  let offered = 0;
  for (const booking of waiting || []) {
    if (free <= 0) break;
    try {
      const placed = await transition(booking, ['waitlisted'], await placeFor(day, booking, { spotOpened: true })); // eslint-disable-line no-await-in-loop
      await afterPlaced(day, placed, { spotOpened: true }); // eslint-disable-line no-await-in-loop
      free -= 1;
      offered += 1;
    } catch (err) {
      logger.warn('crewDay.waitlist_home_skipped', { bookingId: booking.id, error: err.message });
    }
  }
  return offered;
}

// ── Extra work ─────────────────────────────────────────────────

/** POST /bookings/:id/extra { description, amount_cents, kind?, photo_paths? }: more work or on-site scope adjustment, as a proposal with optional photos. */
async function proposeExtra(bookingId, userId, body = {}) {
  const { booking, day } = await crewBooking(bookingId, userId);
  if (!rules.ON_ROUTE.includes(booking.status)) throw new CrewDayError(409, 'NOT_ON_ROUTE', "Extra work can be proposed until the home's work is reported done.");
  if (booking.extra?.status === 'open') throw new CrewDayError(409, 'EXTRA_OPEN', 'The household is still deciding on the last one.');
  const description = text(body.description, 200);
  if (!description) throw invalid('Say what the extra work or price adjustment is.', 'description');
  const amount = Number(body.amount_cents);
  if (!Number.isInteger(amount) || amount < 100 || booking.price_cents + amount > 1000000) throw invalid('Set a price from $1.', 'amount_cents');
  const kind = body.kind === 'scope_adjustment' ? 'scope_adjustment' : 'extra';
  const photoPaths = body.photo_paths == null ? [] : require('./photos').validPaths(booking, 'extra', body.photo_paths, { min: 0, max: 4 });
  if (!photoPaths) throw invalid('Add up to four photos.', 'photo_paths');
  const extra = { id: crypto.randomUUID(), kind, description, amount_cents: amount, total_cents: booking.price_cents + amount, photo_paths: photoPaths, status: 'open', sent_at: nowIso() };
  const updated = await transition(booking, rules.ON_ROUTE, { extra }, (q) => q.eq('price_cents', booking.price_cents));
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'extra_proposed', data: extra, visibleTo: 'both' });
  await notices.extraProposed(day, updated).catch(() => {});
  return updated;
}

/** DELETE /bookings/:id/extra: the crew takes its proposal back. */
async function withdrawExtra(bookingId, userId) {
  const { booking, day } = await crewBooking(bookingId, userId);
  if (booking.extra?.status !== 'open') return booking;
  const updated = await transition(booking, [booking.status], { extra: { ...booking.extra, status: 'withdrawn', answered_at: nowIso() } }, (q) => q.eq('extra->>id', booking.extra.id).eq('extra->>status', 'open'));
  await store.addEvent({ day, booking: updated, actorUserId: userId, actorRole: 'crew', kind: 'extra_withdrawn', data: { id: booking.extra.id }, visibleTo: 'both' });
  return updated;
}

/** POST /bookings/:id/extra-answer { id, approve, total_cents }: the household's own yes, for exactly the total it saw. */
async function answerExtra(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  const { extra } = booking;
  if (typeof body.approve !== 'boolean') throw invalid('Approve or keep the original.', 'approve');
  if (extra && extra.id === body.id && extra.status === (body.approve ? 'approved' : 'declined')) return booking;
  if (!extra || extra.id !== body.id || extra.status !== 'open' || !rules.ON_ROUTE.includes(booking.status)) {
    throw new CrewDayError(409, 'CHANGED', 'This proposal is no longer open. Refresh to see where it stands.');
  }
  const answered = { ...extra, status: body.approve ? 'approved' : 'declined', answered_at: nowIso() };
  let updated;
  if (body.approve) {
    if (Number(body.total_cents) !== extra.total_cents) throw new CrewDayError(409, 'QUOTE_CHANGED', 'The new total changed. Check it and approve again.');
    updated = await money.changeTotal(booking, day, { price_cents: extra.total_cents, tax_cents: rules.taxInside(extra.total_cents, day.tax_rate_bp), extra: answered,
      line_items: [...booking.line_items, { kind: 'extra', id: extra.id, label: extra.description, price_cents: extra.amount_cents }],
      consent_text: cards.extraConsent(day, booking, extra), consent_at: nowIso() });
    if (!updated) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  } else {
    updated = await transition(booking, rules.ON_ROUTE, { extra: answered }, (q) => q.eq('extra->>id', extra.id).eq('extra->>status', 'open'));
  }
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: body.approve ? 'extra_approved' : 'extra_declined',
    data: { id: extra.id, total_cents: updated.price_cents }, visibleTo: 'both' });
  await notices.extraAnswered(day, updated).catch(() => {});
  return updated;
}

// ── After it is reserved ───────────────────────────────────────

/** PUT /bookings/:id/access { note }: gate codes and the like, asked for only after booking; an empty note takes them back. */
async function access(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (!['booked', 'new_dates', 'on_the_way'].includes(booking.status)) {
    throw new CrewDayError(409, 'NOT_EDITABLE', 'Access instructions can be added once your visit is reserved, until the work is done.');
  }
  const note = text(body.note, 500);
  const updated = await transition(booking, [booking.status], { access_note: note });
  // Never the words themselves: the timeline outlives the visit.
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: note ? 'access_added' : 'access_removed', visibleTo: 'both' });
  return updated;
}

/** PATCH /bookings/:id { remind_next_season?, share_address_for_quote?, contact_phone? } */
async function updatePreferences(bookingId, who, body = {}) {
  const { booking } = await householdBooking(bookingId, who);
  const fields = {};
  if (body.remind_next_season !== undefined) {
    if (booking.status !== 'paid') throw new CrewDayError(409, 'NOT_EDITABLE', 'We can remind you once this visit is paid.');
    fields.remind_next_season = Boolean(body.remind_next_season);
  }
  if (body.share_address_for_quote !== undefined) {
    if (!rules.ASKING.includes(booking.status)) throw new CrewDayError(409, 'NOT_EDITABLE', 'Address sharing for quoting can only be changed while waiting for a quote.');
    fields.share_address_for_quote = Boolean(body.share_address_for_quote);
  }
  if (body.contact_phone !== undefined || body.phone !== undefined) {
    fields.contact_phone = guests.normalizePhone(body.contact_phone ?? body.phone);
  }
  if (!Object.keys(fields).length) throw invalid('Nothing to update.');
  return transition(booking, [booking.status], fields);
}

/** PATCH /bookings/:id { remind_next_season } (backwards-compatible wrapper) */
async function remindNextSeason(bookingId, who, on) {
  return updatePreferences(bookingId, who, { remind_next_season: on });
}

/** POST /bookings/:id/card: another card, tried now for whatever the last one failed. Answers { booking, approve }. */
async function useCard(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (![...rules.ON_ROUTE, 'new_dates', 'payment_failed'].includes(booking.status)) throw new CrewDayError(409, 'NOT_EDITABLE', "This visit doesn't need a card now.");
  const card = await cards.chosen(booking, body);
  const result = await money.useCard(booking, day, card);
  await store.addEvent({ day, booking: result.booking, actorUserId: who.userId, actorRole: 'household', kind: 'card_changed', visibleTo: 'both' });
  return result;
}

/** POST /:id/dismiss: "Not for me" on the Today card hides that day for good. */
async function dismiss(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  if (!day) throw dayNotFound();
  const { data: seen } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('crew_day_id', day.id)
    .eq('kind', 'today_dismissed').eq('actor_user_id', userId).limit(1);
  if (!seen?.length) await store.addEvent({ day, actorUserId: userId, actorRole: 'household', kind: 'today_dismissed', visibleTo: 'operator' });
  return { dismissed: true };
}

module.exports = {
  loadBooking, householdBooking, crewBooking, liveDayByCode, committedCount, transition, priceFor, quote, isTaking, answerBy, start, resend, verify, details,
  requestPhotos, sendQuote, declineHome, reserve, end, leave, release, forgetHousehold, offerSpots, proposeExtra, withdrawExtra, answerExtra, access, updatePreferences, remindNextSeason, useCard,
  dismiss, detailsLabel, text, resolveAttribution,
};
