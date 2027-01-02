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
 *    price: extra work is a proposal of its own (./extras.js).
 *  - Leaving is free until the crew starts the work, and nobody else's price moves.
 *
 * `who` is whoever is asking for the household: { userId } signed in, or { token } by the private link.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const guests = require('./guests');
const lengths = require('./lengths');
const packages = require('./packages');
const taxAdded = require('./taxAdded');
const cards = require('./cards');
const again = require('./again');
const money = require('./money');
const notices = require('./notices');
const access = require('./access');
const asks = require('./asks');
const paidRoutes = require('./paidRoutes');
const pilot = require('./pilot');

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
  if (!data) return null;
  await require('./debits').mark([data]);
  return data;
}
/** The visit as it is after something that is already done. When it can't be read, twice, the row that was written: whoever waits for the news still gets it. */
async function readAfter(row) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const now = await loadBooking(row.id).catch((err) => { logger.warn('crewDay.read_after', { bookingId: row.id, error: err.message }); return null; }); // eslint-disable-line no-await-in-loop -- once more, when the first one failed
    if (now) return now;
  }
  // Something was held, so its bank may have taken it while this was written: nobody is told that they owe nothing (./again.js, owes).
  return { ...row, unread: Boolean(row.invoice_id || row.hold_state || rules.extraHolds(row).length || row.proposal?.letting_go || row.proposal?.late_holds) };
}

/** The booking and its day, for its own household only. */
async function householdBooking(bookingId, who, { readOnly = false } = {}) {
  let booking = await loadBooking(bookingId);
  if (who.token && booking && booking.status !== 'unverified') {
    // Which of its links this is: the one in use, or the next one, opened for the first time.
    const version = guests.opens(booking, who.token) ? booking.link_version : guests.opens(guests.withNext(booking), who.token) ? booking.link_version + 1 : null;
    if (version && !booking.household_user_id) await require('./linkEnd').mustLast(booking, await store.getDay(booking.crew_day_id), version);
    if (!readOnly) booking = await guests.startNext(booking, who.token) || booking;
  }
  const mine = booking && booking.status !== 'unverified' && ((who.userId && String(booking.household_user_id) === String(who.userId))
    || (who.token && guests.opens(booking, who.token)));
  if (!mine) throw (who.token && booking?.status !== 'unverified' && guests.closed(booking, who.token)) || bookingNotFound();
  return { booking, day: await store.getDay(booking.crew_day_id) };
}

/** The booking and its day, for the crew: the people on its route, or `permission`. */
async function crewBooking(bookingId, userId, permission = null) {
  const booking = await loadBooking(bookingId);
  if (!booking || booking.status === 'unverified') throw bookingNotFound();
  const day = await store.getDay(booking.crew_day_id, { kind: 'offer' });
  await (permission ? require('./days').requireCrew(day, userId, permission) : require('./days').requireRoute(day, userId));
  if (rules.asking(booking)) throw bookingNotFound();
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
  await require('./moved').ready();
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('status, service_date, proposal, new_date_choice, day:crew_day_id(service_date, confirmed_at, proposed_dates, pilot)')
    .eq('crew_day_id', dayId).in('status', rules.COMMITTED);
  if (error) throw store.unavailable('committed_count', error);
  return data.filter((b) => require('./moved').holds(b, b.day)).length;
}

/** Moves a booking from one of `from` to new fields. CHANGED when it moved meanwhile; the database's own refusals by code. */
async function transition(booking, from, given, also = (q) => q) {
  // Whoever writes `proposal` anew takes along what its bank is still asked about, and never writes over a hold that got lost since the visit was read.
  const marks = given.proposal === undefined ? {} : money.marksOf(booking);
  const { fields, still, wrote } = require('./tries').fenced(booking.id, Object.keys(marks).length ? { ...given, proposal: { ...marks, ...given.proposal } } : given);
  const guard = given.proposal === undefined || marks.letting_go ? also : (q) => also(q).is('proposal->letting_go', null);
  const { data, error } = await still(guard(supabaseAdmin.from('CrewDayBooking').update({ ...fields, updated_at: nowIso() }).eq('id', booking.id).in('status', from)))
    .select('*').maybeSingle();
  if (error) {
    // A home that is reserved and picked a new date, on a day that mixes lengths (./lengths.js).
    if (given.service_date && /CREW_DAY_FULL/.test(error.message)) throw new CrewDayError(409, 'TIME_TAKEN', 'That date just filled up. Pick another one, or cancel free.', { field: 'choice' });
    if (/CREW_DAY_FULL/.test(error.message)) throw new CrewDayError(409, 'DAY_FULL', 'This Crew Day filled up while you were reserving.');
    if (/CREW_DAY_NOT_OPEN/.test(error.message)) throw new CrewDayError(409, 'DAY_NOT_OPEN', "This Crew Day isn't taking homes any more.");
    // The database's own word about a home that reserved before its day was open (./reservations.js).
    if (/CREW_DAY_NOT_AGREED/.test(error.message)) throw new CrewDayError(409, 'NOT_AGREED', 'This isn\'t what the home agreed to.');
    if (error.code === '23505' || /CREW_DAY_HOME_COUNTED/.test(error.message)) {
      throw /one_per_home|CREW_DAY_HOME_COUNTED/.test(error.message)
        // The same words whoever is behind it: nobody learns that someone else asked for this home.
        ? new CrewDayError(409, 'HOME_TAKEN', "We couldn't finish this online. Sign in or open the link in your email if you asked before, or write to the crew for help.")
        : new CrewDayError(409, 'ALREADY_BOOKED', 'You already have a question open on this Crew Day.');
    }
    // The crew's team, or something it brings, is somewhere else at the time this visit would move to (./teams.js).
    if (error.code === '23P01') throw new CrewDayError(409, 'TIME_TAKEN', 'The crew has other work then. Nothing was changed. Pick another time.');
    logger.error('crewDay.booking.update_failed', { bookingId: booking.id, error: error.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't save that. Please try again.");
  }
  if (!data) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  wrote(data);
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
  const added = taxAdded.isAdded(option);
  // Before tax: no home has its total yet, and what stands here is the day's estimate.
  if (added) return { option_id: option.id, add_on_ids: [], line_items: [taxAdded.lineOf(option)], needs_look: false, added, pretax_cents: option.pretax_cents, price_cents: option.price_cents, tax_cents: (option.price_cents ?? option.pretax_cents) - option.pretax_cents };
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
  const { fit, ...chosen } = packages.chosen(day, body, { half: true });
  if (fit && !fit.option_id) return { in_area: rules.inArea(day, point), price_cents: null, tax_cents: 0, needs_look: false, line_items: [], message: null, fit };
  const price = priceFor(day, chosen.option_id, body.add_on_ids || []);
  const reaches = rules.inArea(day, point);
  const line = own?.line || text(body.address_line, 120) || 'this address';
  return {
    in_area: reaches,
    price_cents: price.price_cents,
    tax_cents: price.tax_cents,
    needs_look: price.needs_look,
    line_items: price.line_items,
    ...(price.added ? { price_convention: taxAdded.KIND, pretax_cents: price.pretax_cents, estimate: true } : {}),
    ...(fit ? { fit } : {}),
    message: reaches ? (price.needs_look ? `The crew sets this price itself, within ${day.reply_hours} hours. No card needed to ask.` : null) : outOfArea(day, line),
  };
}

// ── Asking ─────────────────────────────────────────────────────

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
    address_key: rules.addressKey(address), latitude: address.latitude, longitude: address.longitude };
}

/** The household lets the crew read its address while it works out a price. Kept in `proposal`, beside what the crew asked (./asks.js). */
const sharedAddress = (on) => (on ? { share_address: true } : null);

/** What a home asks for, as it is kept: its address, what fits it, and its note. Empty for a question alone. */
async function detailsFrom(day, body, userId, sameHome = false, place = null) {
  if (!body.option_id) return {};
  const price = priceFor(day, body.option_id, body.add_on_ids || []);
  // Sharing the address for a price is the household's own choice, for the address it is made for: another one starts closed.
  const sharing = body.share_address === undefined && sameHome ? {} : { proposal: sharedAddress(body.share_address === true) };
  return { ...(sameHome ? {} : place || await homeFrom(day, body, userId)), ...sharing, option_id: price.option_id, add_on_ids: price.add_on_ids, line_items: packages.withScope(price.line_items, body.scope),
    request_note: text(body.note, 500) };
}

const walkUp = () => require('./walkUp');
const claims = () => require('./claims');
/** Whether the day takes homes right now. */
function isTaking(day, now = new Date()) {
  return day.status === 'open' && now < new Date(day.booking_closes_at) && (Boolean(day.confirmed_at) || !day.decide_by || now < new Date(day.decide_by));
}

function mustBeTaking(day) {
  if (isTaking(day)) return;
  const closed = !day.confirmed_at && day.decide_by && Date.parse(day.decide_by) < Date.parse(day.booking_closes_at) ? day.decide_by : day.booking_closes_at;
  throw new CrewDayError(409, 'BOOKING_CLOSED', day.status === 'open' ? `Booking closed ${rules.formatDeadline(closed, day.timezone)}.`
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

const offeredFromLine = async (askingIds) => (await lengths.askedFromLine(askingIds)).size;

/** Where a home that has said what it needs goes next: the waitlist, its price, or the crew. */
async function placeFor(given, booking, { spotOpened = false, hasPlace = false } = {}) {
  const day = await require('./places').keep(given);
  if (!booking.option_id) return { status: 'question' };
  const walking = !isTaking(day) && !spotOpened && walkUp().applies(day) && await walkUp().mustTake(day, { exceptId: booking.id, optionId: booking.option_id });
  // Homes already waiting come first: a newcomer gets a price only when a spot is free beyond them.
  const fits = lengths.kept(day) ? await lengths.takes(day, booking, spotOpened || hasPlace ? {} : { asked: true, line: true })
    : require('./places').leftOf(day, await committedCount(day.id) + (spotOpened || hasPlace ? 0 : await inLine(day.id, booking.id)));
  if (!fits && !walking) return { status: 'waitlisted', price_cents: null, tax_cents: 0, reply_due_at: null, quote_expires_at: null };
  const price = priceFor(day, booking.option_id, booking.add_on_ids);
  if (price.needs_look) {
    return { status: 'price_pending', price_cents: null, tax_cents: 0, line_items: packages.keep(booking, price.line_items), quote_expires_at: null, quote_scope: null,
      reply_due_at: answerBy(day, day.reply_hours), reply_late_at: null };
  }
  const until = walking ? walkUp().priceUntil(day) : answerBy(day, spotOpened ? WAITLIST_ANSWER_HOURS : 24 * rules.HORIZON_DAYS);
  // Its own total is looked up as soon as it is saved (withTotal): no crew is asked, and nobody waits for one.
  if (price.added) return { status: 'price_pending', price_cents: null, tax_cents: 0, line_items: price.line_items, reply_due_at: null, reply_late_at: null, quote_scope: null, quote_expires_at: until };
  return { status: 'price_offered', price_cents: price.price_cents, tax_cents: price.tax_cents, line_items: packages.keep(booking, price.line_items), reply_due_at: null,
    quote_scope: null, quote_no: (booking.quote_no || 0) + 1, quote_expires_at: until };
}

/** A home just saved, with its exact total where its price is before tax (./taxAdded.js). Any other as it is. */
const withTotal = (day, booking) => (taxAdded.waits(booking) ? taxAdded.price(day, booking) : booking);

/** After a home moved to its next place: what is kept on its timeline, and who hears. */
async function afterPlaced(day, booking, { actorUserId = null, spotOpened = false } = {}) {
  const event = (kind, data = {}, visibleTo = 'both', actorRole = 'household') => store.addEvent({ day, booking, actorUserId, actorRole, kind, data, visibleTo });
  if (booking.status === 'waitlisted') {
    await event('waitlisted');
    await notices.waitlisted(day, booking).catch(() => {});
  } else if (booking.status === 'price_pending' && !taxAdded.waits(booking)) {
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
 * What an account or a proven email already has going on this day that this belongs to, or null: the same home (`addressKey`),
 * else a question that named no home yet. With no home named, the newest. Someone can book two homes on one day.
 */
async function liveOneOf(dayId, { userId = null, email = null, addressKey = null }) {
  let query = supabaseAdmin.from('CrewDayBooking').select('*').eq('crew_day_id', dayId).in('status', rules.LIVE);
  query = userId ? query.eq('household_user_id', userId) : query.eq('contact_email', email).is('household_user_id', null);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(20);
  if (error) throw store.unavailable('live_one', error);
  if (!addressKey) return data[0] || null;
  return data.find((b) => b.address_key === addressKey) || data.find((b) => !b.address_key) || null;
}

/** The account's own request with this id, once it has taken its place: looked for a few times, over about two seconds. */
async function placedRepeat(dayId, requestId, userId) {
  for (const wait of [100, 200, 400, 600, 800]) {
    await new Promise((resolve) => { setTimeout(resolve, wait); }); // eslint-disable-line no-await-in-loop -- the other tap is working
    const found = await findRepeat(dayId, requestId); // eslint-disable-line no-await-in-loop
    if (!found || String(found.household_user_id) !== String(userId)) return null;
    if (found.status !== 'unverified') return found;
  }
  return null;
}

const codeAnswer = (booking) => ({ code_sent: { booking_id: booking.id, email: booking.contact_email, resend_seconds: guests.RESEND_SECONDS } });

/**
 * POST /public/:code/start: a question, a price or a place in line. Signed in, it is the account's at once. Without an
 * account it waits for the code sent to the email address; until then nobody sees it.
 * Answers { booking } or { code_sent }.
 */
async function start(code, user, sent = {}) {
  const day = await liveDayByCode(code);
  const body = packages.chosen(day, sent);
  const requestId = typeof body.client_request_id === 'string' ? body.client_request_id.trim() : '';
  if (requestId.length < 8 || requestId.length > 100) throw invalid('Reload the page and try again.', 'client_request_id');
  const message = text(body.message, 1000);
  if (!body.option_id && !message) throw invalid('Write your question.', 'message');
  if (body.option_id) await walkUp().mustTake(day, { optionId: body.option_id });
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
    const live = await liveOneOf(day.id, { userId: user.id, addressKey: details.address_key });
    // The same home once more, from an app that asks no questions: what it answered still holds.
    const more = live && sent.answers === undefined ? packages.chosen(day, sent, { before: packages.saidFor(live, details) }) : body;
    if (live) return { booking: await addTo(day, live, { userId: user.id }, more.option_id === body.option_id ? details : await detailsFrom(day, more, user.id, false, details), message) };
  }
  const { data: booking, error } = await supabaseAdmin.from('CrewDayBooking').insert({
    crew_day_id: day.id,
    household_user_id: user?.id || null,
    contact_name: contact?.name || null,
    contact_email: contact?.email || null,
    ...details,
    status: 'unverified',
    service_date: day.service_date,
    window_start: day.window_start,
    window_end: day.window_end,
    client_request_id: requestId,
  }).select('*').single();
  if (error) {
    const again = error.code === '23505' ? await findRepeat(day.id, requestId) : null;
    if (again?.status === 'unverified' && !user) return codeAnswer(again);
    if (user && again) {
      // The same tap twice at once: the first is taking its place right now, and both get its answer.
      const placed = await placedRepeat(day.id, requestId, user.id);
      if (placed) return { booking: placed };
    }
    logger.error('crewDay.start_failed', { crewDayId: day.id, error: error.message });
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't send your request. Please try again.");
  }
  require('./brought').came(day, booking, body);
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
    // That it happened, never who it was (./people.js).
    if (err.code === 'HOME_TAKEN') await require('./people').secondTry(booking).catch((e) => logger.warn('crewDay.second_try_unsaved', { error: e.message }));
    if (['HOME_TAKEN', 'ALREADY_BOOKED', 'NO_TIME_TODAY', 'NEEDS_LOOK', 'BOOKING_CLOSED'].includes(err.code)) await supabaseAdmin.from('CrewDayBooking').delete().eq('id', booking.id).eq('status', 'unverified');
    throw err;
  }
  placed = await withTotal(day, placed);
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

// Whoever's answer to the code got lost has a visit, and its link in their email. One sentence for every id, known or not, so that nobody learns from it whether there is one.
const AFTER_CODE = 'No request waits for this code. If your code went through before, your visit is there: open the link in our email. If not, start your request again.';
async function unverified(bookingId) {
  const booking = await loadBooking(bookingId);
  if (!booking || booking.status !== 'unverified' || !booking.contact_email) throw new CrewDayError(404, 'NOT_FOUND', AFTER_CODE);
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
  const live = await liveOneOf(day.id, { email: booking.contact_email, addressKey: booking.address_key });
  if (live) {
    const { data: said } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', booking.id).eq('kind', 'message').limit(1);
    const details = booking.option_id ? Object.fromEntries(['home_id', 'address_line', 'address_city', 'address_state', 'address_zip', 'address_key', 'latitude',
      'longitude', 'option_id', 'add_on_ids', 'line_items', 'request_note', 'proposal'].map((key) => [key, booking[key]])) : {};
    await supabaseAdmin.from('CrewDayBooking').delete().eq('id', booking.id).eq('status', 'unverified');
    const merged = await addTo(day, live, { userId: null }, details, said?.[0]?.data?.text || null);
    return { booking: merged, existing: true };
  }
  if (booking.option_id) await walkUp().mustTake(day, { exceptId: booking.id, optionId: booking.option_id });
  return { booking: await settle(day, booking, { message: await firstMessage(booking.id) }), existing: false };
}

async function firstMessage(bookingId) {
  const { data } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', bookingId).eq('kind', 'message').limit(1);
  return data?.[0]?.data?.text || null;
}

/** The first end that a home from the line was told for its place, or null. Asking for the private price in between and coming back gives no new day. */
async function toldUntil(bookingId) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('kind, data').eq('booking_id', bookingId).in('kind', ['waitlisted', 'quote_sent']).order('created_at', { ascending: false }).order('id').limit(500);
  if (error) throw store.unavailable('told_until', error);
  const since = data.findIndex((e) => e.kind === 'waitlisted');
  const ends = (since < 0 ? data : data.slice(0, since)).map((e) => e.data?.expires_at).filter(Boolean);
  return ends.sort((x, y) => Date.parse(x) - Date.parse(y))[0] || null;
}
async function applyDetails(day, booking, who, details, turns = 4) {
  mustBeTaking(day);
  // What the crew asked goes on: only the sharing is said anew here, for this address.
  const asked = details.proposal === undefined ? {} : { proposal: asks.carried(booking, details.proposal?.share_address === true, !details.address_key || details.address_key === booking.address_key) };
  const place = await placeFor(day, { ...booking, ...details }, { hasPlace: rules.ASKING.includes(booking.status) });
  // A place from the line is kept for a day, however often its home scans the code or sends the form again: others wait behind it.
  if (['price_offered', 'price_pending'].includes(place.status) && await offeredFromLine([booking.id])) {
    const sooner = (...times) => times.filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    if (place.quote_expires_at) place.quote_expires_at = sooner(place.quote_expires_at, booking.quote_expires_at, answerBy(day, WAITLIST_ANSWER_HOURS), await toldUntil(booking.id));
    if (place.reply_due_at) place.reply_due_at = sooner(place.reply_due_at, booking.reply_due_at);
  }
  const placed = await transition(booking, [booking.status], { ...details, ...asked, ...place },
    q => packages.applies(booking, day) || asked.proposal !== undefined ? q.eq('updated_at', booking.updated_at) : q).catch(async (err) => {
    // The crew asked something at the same moment: its question stays, and these details are written beside it.
    const now = err.code === 'CHANGED' && turns > 1 && !packages.applies(booking, day) ? await loadBooking(booking.id) : null;
    if (!now || now.status !== booking.status || now.quote_no !== booking.quote_no || now.address_key !== booking.address_key) throw err;
    return { again: now };
  });
  if (placed.again) return applyDetails(day, placed.again, who, details, turns - 1);
  const priced = await withTotal(day, placed);
  await afterPlaced(day, priced, { actorUserId: who.userId || null });
  return priced;
}

/** POST /visits/:id/price-again: looks up the sales tax of a visit that waits for its total once more. */
async function priceAgain(bookingId, who) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (!taxAdded.mayAsk(booking)) return booking;
  const priced = await taxAdded.price(day, booking);
  if (priced.status === 'price_offered') await afterPlaced(day, priced, { actorUserId: who.userId || null });
  return priced;
}

/** POST /visits/:id/use-address { version }: the home says that its address is the one the lookup wrote, as its page showed it (`price_state.version`). Then its total is looked up. */
async function useAddress(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (typeof body.version !== 'string' || !body.version) throw invalid('Refresh and look at the address again.', 'version');
  // The same tap twice: it has that address, once.
  if (taxAdded.itemOf(booking) && body.version === require('./guests').placeMark(booking)) return priceAgain(bookingId, who);
  const gone = () => new CrewDayError(409, 'CHANGED', 'This address just changed. Refresh and look at it again.');
  if (!taxAdded.waits(booking)) throw gone();
  mustBeTaking(day);
  const seen = await taxAdded.look(day, booking);
  if (!seen?.fields || seen.version !== body.version) throw gone();
  const { tax_state: _state, ...item } = taxAdded.itemOf(booking);
  const placed = await transition(booking, ['price_pending'], { ...seen.fields, line_items: [item] }, (q) => q.eq('updated_at', booking.updated_at));
  const priced = await taxAdded.price(day, placed);
  if (priced.status === 'price_offered') await afterPlaced(day, priced, { actorUserId: who.userId || null });
  return priced;
}

/** POST /bookings/:id/details: what a home needs, added to a question or corrected before it reserves. Priced again. */
async function details(bookingId, who, sent = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (!['question', 'waitlisted', ...rules.ASKING].includes(booking.status)) {
    throw new CrewDayError(409, 'NOT_EDITABLE', 'Your visit is reserved. Message the crew to change what it includes.');
  }
  if (!sent.option_id && (sent.answers === undefined || !packages.has(day.price_options))) throw invalid('Pick what fits your home.', 'option_id');
  // Neither an address nor a home named: the one it already gave stays.
  const sameHome = Boolean(booking.address_line) && !sent.address && !sent.home_id;
  const place = sameHome ? null : await homeFrom(day, sent, booking.household_user_id);
  const body = packages.chosen(day, sent, { before: packages.saidFor(booking, place) });
  return applyDetails(day, booking, who, await detailsFrom(day, body, booking.household_user_id, sameHome, place));
}

/**
 * PUT /bookings/:id/photos { photo_paths, covered? }: up to three photos that help the crew price the home. `covered`: a new one only takes the place
 * of the same photo without what was covered, so it doesn't answer a crew that asked for one more. With another new one beside it, it does.
 */
async function requestPhotos(bookingId, who, paths, covered = false) {
  const { booking } = await householdBooking(bookingId, who);
  if (!rules.LEAVABLE.includes(booking.status)) throw new CrewDayError(409, 'NOT_EDITABLE', "Photos can't be added now.");
  const valid = require('./photos').validPaths(booking, 'request', paths, { min: 0, max: 3 });
  if (!valid) throw invalid('Add up to three photos.', 'photo_paths');
  return asks.change(booking, (now) => {
    if (!rules.LEAVABLE.includes(now.status)) throw new CrewDayError(409, 'NOT_EDITABLE', "Photos can't be added now.");
    const had = now.request_photo_paths || [];
    const onlyCovered = covered && valid.filter((path) => !had.includes(path)).length <= had.filter((path) => !valid.includes(path)).length;
    return { request_photo_paths: valid, ...(onlyCovered ? {} : asks.withPhotos(now, valid)) };
  });
}

/** POST /bookings/:id/share-address { on }: whether the crew may read the address while it works out this home's price. */
async function shareAddress(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (typeof body.on !== 'boolean') throw invalid('Say whether to share your address.', 'on');
  if (!access.pricedByCrew(booking)) throw new CrewDayError(409, 'NOT_EDITABLE', "The crew isn't working out a price for you now, so your address stays closed.");
  if (access.shared(booking) === body.on) return booking;
  // The crew may be asking something this very moment: its question stays.
  const updated = await asks.change(booking, (now) => {
    if (!access.pricedByCrew(now)) throw new CrewDayError(409, 'NOT_EDITABLE', "The crew isn't working out a price for you now, so your address stays closed.");
    return { proposal: asks.sharing(now, body.on) };
  });
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: body.on ? 'address_shared' : 'address_closed', visibleTo: 'both' });
  return updated;
}

// ── The crew answers ───────────────────────────────────────────

function detailsLabel(booking) {
  const lower = (label) => label.charAt(0).toLowerCase() + label.slice(1);
  return (booking.line_items || []).filter((item) => !['credit', 'given_back'].includes(item.kind)).map((item, i) => (i ? lower(item.label) : item.label)).join(', ') || 'This visit';
}

/** POST /bookings/:id/quote { total_cents, scope, minutes? }: the crew's own price for one home, tax included. `minutes`: what it takes, for the crew alone. */
async function sendQuote(bookingId, userId, body = {}) {
  const { booking, day } = await crewBooking(bookingId, userId, 'profile.edit');
  if (!rules.ASKING.includes(booking.status)) {
    throw new CrewDayError(409, 'NO_PRICE_CHECK', booking.status === 'question' ? 'This household has only asked a question so far. Answer it, and it can ask for a price.'
      : 'This home has already agreed to a price. Propose extra work instead.');
  }
  mustBeTaking(day);
  const total = Number(body.total_cents);
  if (!Number.isInteger(total) || total < 100 || total > 1000000) throw invalid('Set a total from $1 to $10,000.', 'total_cents');
  const minutes = lengths.minutesFor(body.minutes, day, booking);
  const scope = text(body.scope, 500);
  if (!scope) throw invalid('Say what the price includes.', 'scope');
  if (taxAdded.itemOf(booking)) throw new CrewDayError(409, 'NOT_EDITABLE', 'This home\'s price is on your list, before tax. A private price isn\'t possible with it yet.');
  await lengths.mustFitNow(day, booking, minutes);
  const asked = (booking.line_items || []).filter((item) => item.kind !== 'quote' || item.asked);
  // Its price is for what was read. A word between the two meanwhile, or whether the address is shared, stays; another kind of work is priced anew.
  const meant = (b) => JSON.stringify([b.status, b.quote_no, b.option_id, b.address_key, b.line_items]);
  const quoted = await asks.change(booking, (now) => {
    if (meant(now) !== meant(booking)) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
    return {
      status: 'price_offered', price_cents: total, tax_cents: rules.taxInside(total, day.tax_rate_bp), quote_scope: scope, quote_no: booking.quote_no + 1,
      line_items: [{ kind: 'quote', id: 'quote', label: detailsLabel({ line_items: asked }).slice(0, 200), price_cents: total, ...(minutes ? { minutes } : {}), ...(packages.scopeOf(booking) ? { scope: packages.scopeOf(booking) } : {}) }],
      quote_expires_at: answerBy(day, 72), reply_due_at: null, reply_late_at: null, crew_read_at: nowIso(), proposal: asks.ended(now),
    };
  }, { once: packages.applies(booking, day) });
  await store.addEvent({ day, booking: quoted, actorUserId: userId, actorRole: 'crew', kind: 'quote_sent', visibleTo: 'both',
    data: { quote_no: quoted.quote_no, total_cents: total, tax_cents: quoted.tax_cents, items: lengths.forHome(quoted.line_items), scope, expires_at: quoted.quote_expires_at } });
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
  taxAdded.mustNameIt(day, booking, body);
  if (['price_offered', 'booked'].includes(booking.status)) packages.checkRevision(booking, day, body);
  // The same tap twice: it is reserved, once.
  if (booking.status === 'booked' && booking.quote_no === Number(body.quote_no)) return { booking, approve: null };
  if (taxAdded.waits(booking)) throw taxAdded.notKnown(taxAdded.itemOf(booking).tax_state?.code);
  if (booking.status !== 'price_offered') {
    throw new CrewDayError(409, 'NO_PRICE_OFFER', booking.status === 'price_pending' ? 'The crew is still working out your price.' : 'There is no price to accept.');
  }
  const walking = await walkUp().mustTake(day, { exceptId: booking.id, optionId: booking.option_id });
  if (Date.parse(booking.quote_expires_at) <= Date.now()) throw new CrewDayError(409, 'QUOTE_EXPIRED', 'This price has expired. Ask the crew for a new one.');
  if (Number(body.quote_no) !== booking.quote_no || Number(body.total_cents) !== booking.price_cents) {
    throw new CrewDayError(409, 'QUOTE_CHANGED', 'The price changed. Check it and reserve again.');
  }
  if (body.consent !== true) throw invalid('Tick the box to agree to the hold and the charge.', 'consent');
  // An app made before this was asked sends nothing, and nothing is kept as said.
  if (body.may_arrange === false) throw invalid('Tick this to go on, or ask the owner to book.', 'may_arrange');
  if (walking) await walkUp().mustBeKnown(booking);
  return place(booking, day, { body, who, walking, arrange: body.may_arrange === true });
}

const sameOffer = (now, was) => now.status === 'price_offered' && now.quote_no === was.quote_no && now.price_cents === was.price_cents;
/** A home's offer as it stands now, with nothing left that a bank was asked at the truck: whoever isn't sure of that asks it first, on every way in. */
async function asAgreed(given) {
  const read = async () => {
    const now = await loadBooking(given.id);
    if (!now || !sameOffer(now, given)) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
    return now;
  };
  const now = await read();
  if (!now.proposal?.walk_unsure) return now;
  await walkUp().mustBeKnown(now);
  return read();
}

// What a home loses that goes back to its price before anything was held.
const NOT_RESERVED = { status: 'price_offered', quote_accepted_at: null, consent_at: null, hold_state: null, hold_failure: null, hold_fix_by: null, payment_method_id: null, card_brand: null, card_last4: null };
/** The same for a home that lost its place the moment it got it: false where a card is being asked already, and then it keeps its place. */
async function placeLost(reserved) {
  try {
    await transition(reserved, ['booked'], NOT_RESERVED, (q) => q.eq('quote_accepted_at', reserved.quote_accepted_at).is('hold_state', null).is('hold_claimed_at', null).is('invoice_id', null).is('started_at', null));
  } catch (err) {
    // Its card is being asked, or only the answer to this write is lost: the visit says it.
    if ((await loadBooking(reserved.id))?.status !== 'price_offered') return false;
    if (err.code !== 'CHANGED') logger.warn('crewDay.place_lost_answer', { bookingId: reserved.id, error: err.message });
  }
  // The day's number is right again at once, not at the clock's next run.
  await store.getDay(reserved.crew_day_id).then((day) => require('./places').keep(day)).catch((err) => logger.warn('crewDay.places_later', { crewDayId: reserved.crew_day_id, error: err.message }));
  return true;
}

/**
 * A home whose price is settled takes its place: { booking, approve }. Its package, address and tax are looked at again before any card. `agreed`: { consent_text, consent_at } of a
 * home that said yes to exactly this before its day was open (./reservations.js), with the `card` it chose then. It hears so in its own words, and is never put on a waitlist. Such a
 * yes names no version of a package's price, so on a day with packages it is refused here, before a card is used.
 */
async function place(given, day, { card: savedCard, body = {}, who, walking = false, arrange = false, agreed = null }) {
  // First what an earlier try of this home left: settling it changes the row, and everything below is asked of the row as it is then.
  // One of the same home that still runs is another tap: that one goes on, and this one hears so.
  await claims().mustBeSettled(given.id, 'home');
  const booking = await asAgreed(given);
  const checked = await packages.mustStillStand(booking, day, body);
  const card = agreed ? savedCard : await cards.chosen(checked, body);
  const letGo = (mark) => claims().giveBack(booking.id, 'home', mark);
  // Its claim and the room for it, in one step that no other commitment can come between (./paidRoutes.js).
  const mark = await paidRoutes.take({ kind: 'home', visit: checked, cents: booking.price_cents, about: { day, booking }, same: (now) => sameOffer(now, booking) });
  try {
    // Read again: whoever was on duty may have withdrawn since this page was opened.
    const now = await store.getDay(day.id);
    pilot.mustTake('household', now, booking);
    // And the crew may have saved another list.
    packages.mustBeListed(booking, now);
  } catch (err) {
    await letGo(mark);
    if (err.gate) require('./checks').refused({ day, booking, gate: err.gate });
    throw err;
  }
  let reserved;
  try {
    // Another job may have come onto the crew's calendar since the price was given.
    if (!walking && !require('./places').leftOf(await require('./places').keep(await store.getDay(day.id)), await committedCount(day.id))) throw new CrewDayError(409, 'DAY_FULL', 'This Crew Day filled up while you were reserving.');
    const fresh = checked !== booking ? await packages.current(checked, day, { claimed: true }) : await loadBooking(booking.id);
    reserved = await transition(fresh, ['price_offered'], { ...card, status: 'booked', proposal: walking ? walkUp().asked(fresh) : fresh.proposal?.walk_unsure ? { walk_unsure: fresh.proposal.walk_unsure } : null, consent_at: agreed?.consent_at || nowIso(),
      consent_text: agreed ? agreed.consent_text : walking ? walkUp().consentText(booking) : cards.consentText(day, booking.price_cents, day.timezone, booking), quote_accepted_at: nowIso() }, (q) => claims().stands('home', mark)((checked !== booking ? q.eq('updated_at', fresh.updated_at) : q).eq('quote_no', booking.quote_no)));
    // Once more now that it stands, before any card or anybody is told: a job can have come in between. A walk-up is looked at again once its card holds (./walkUp.js, keep).
    if (!walking && !await require('./places').stillFits(day.id, reserved) && await placeLost(reserved)) throw new CrewDayError(409, 'DAY_FULL', 'This Crew Day filled up while you were reserving.');
  } catch (err) {
    if (err.code !== 'DAY_FULL' || agreed) {
      await letGo(mark);
      // Whoever typed an address learns nothing (./people.js). A home's own account may read that it is its own visit.
      const own = err.code === 'HOME_TAKEN' && !agreed ? await require('./reservations').theirsIs(booking.address_key, day.service, who.userId) : null;
      if (own === 'assigned') throw new CrewDayError(409, 'BEING_CHECKED', 'A crew is checking your reservation right now. Leave it first if you want this day.');
      if (own) throw new CrewDayError(409, 'HAS_VISIT', 'This home has a visit for this work already.');
      throw err;
    }
    if (walking) {
      await letGo(mark);
      throw new CrewDayError(409, 'TIME_TAKEN', 'Another home just took the last opening today. Nothing was charged.');
    }
    // The last spot went to someone else this second: first in line for the next one.
    await letGo(mark);
    const waiting = await transition(booking, ['price_offered'], { status: 'waitlisted' });
    await afterPlaced(day, waiting, { actorUserId: who.userId });
    throw new CrewDayError(409, 'DAY_FULL', "The last spot just went. You're on the waitlist, and no card was used.");
  }
  const today = await store.getDay(day.id);
  if (walking) return walkUp().finish(reserved, today, who);
  let approve = null;
  if (await money.enoughHomes(today) && rules.hoursUntil(reserved.service_date, reserved.window_start, day.timezone) <= rules.holdHours(today)) {
    const held = await money.placeHold(reserved, today, { quiet: true, first: true }).catch((err) => ({ ...reserved, hold_state: null, unread: err }));
    if (held.hold_state === 'failed' && held.hold_failure === 'authentication_required') {
      ({ booking: reserved, approve } = await money.approval(held, today));
    } else if (held.hold_state === 'failed') {
      await transition(held, ['booked'], NOT_RESERVED);
      throw new CrewDayError(402, 'CARD_DECLINED', `${cards.label(reserved)} was declined. Nothing was charged and your price still stands. Try another card.`);
    } else if (!held.unread) reserved = held;
  }
  await store.addEvent({ day, booking: reserved, actorUserId: who.userId, actorRole: 'household', kind: 'quote_accepted', visibleTo: 'both',
    data: { quote_no: reserved.quote_no, total_cents: reserved.price_cents, consent: reserved.consent_text, ...(arrange ? { permission: require('./steps').PERMISSION } : {}), ...(agreed ? { agreed_at: agreed.consent_at } : {}) } });
  if (!agreed) await notices.reserved(today, reserved).catch(() => {});
  if (!agreed) await notices.homeReserved(today, reserved, await committedCount(day.id)).catch(() => {});
  if (today.confirmed_by === 'minimum') await require('./days').announceConfirmed(today, { except: reserved.id });
  if (!agreed) await require('./reservations').bookedElsewhere(reserved, day).catch((err) => logger.warn('crewDay.reservation_later', { bookingId: reserved.id, error: err.message }));
  await require('./orBusiness').reserved(reserved, day);
  // With this home the trip has enough: the others' cards are asked now too. Whatever is lost here, the next run finds.
  if (rules.byHeldCards(today) && !today.confirmed_at) money.holdDay(today).catch((err) => logger.warn('crewDay.holds_next_run', { crewDayId: day.id, error: err.message }));
  await require('./funds').reserved(today, reserved);
  return { booking: reserved, approve };
}

// ── Leaving ────────────────────────────────────────────────────

/** Ends a home that hasn't been worked on: its hold is let go, and the next home in line hears of the spot. */
async function end(day, booking, { by, reason, note = null, actorUserId = null, status = 'cancelled', guard, fields = {} }) {
  const over = await transition(booking, rules.LEAVABLE, { ...fields, status, cancelled_by: by, cancelled_at: nowIso(), access_note: null,
    // The reason's key, then the words that came with it.
    cancel_reason: note ? `${reason}|${note}` : reason }, guard);
  await money.letGo(over);
  // Read again: letting go may have found that its bank took the money, or hasn't said. Whoever is told now hears that.
  const ended = await readAfter(over);
  await store.addEvent({ day, booking: ended, actorUserId, actorRole: by, kind: 'home_ended', data: { reason, ...(note ? { note } : {}) }, visibleTo: require('./words').ofItsCard(reason, note) ? 'household' : 'both' });
  if (ended.reservation_id) await require('./reservations').visitEnded(ended, day).catch((err) => logger.warn('crewDay.reservation_later', { bookingId: ended.id, error: err.message }));
  // A home that reserved this very day goes before whoever waits on its list: it has agreed to everything already.
  if (rules.COMMITTED.includes(booking.status)) await require('./reservations').fill(day).catch((err) => logger.warn('crewDay.reservation_later', { crewDayId: day.id, error: err.message }));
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
  const left = await end(day, booking, { by: 'household', reason: 'household', actorUserId: who.userId, guard: (q) => q.is('started_at', null) });
  if (booking.status !== 'question') await notices.homeLeft(day, left, rules.COMMITTED.includes(booking.status)).catch(() => {});
  return left;
}

/**
 * An account is being deleted: its visits the crew hasn't started end free, and nothing of where it lives stays on any of
 * them. (An account with a payment can't be deleted, so a started or finished visit never gets here.)
 */
async function forgetHousehold(userId) {
  // First, so that no place that gets free here goes to a reservation of the same person.
  await require('./reservations').forgetPerson(userId);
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

/** Places for somebody new beside whoever reserved and whoever was asked from the line. */
async function placeLeft(day) {
  const { data: asking, error } = await supabaseAdmin.from('CrewDayBooking').select('id').eq('crew_day_id', day.id).in('status', rules.ASKING);
  if (error) throw store.unavailable('waitlist_asking', error);
  const asked = await offeredFromLine(asking.map((b) => b.id));
  return require('./places').leftOf(day, asked + await committedCount(day.id));
}
/**
 * Spots that opened go to the homes that waited longest: each gets its price, or asks the crew for one.
 *
 * One home at a time, and everything is read anew for each: first the line, then who was asked from it, then who has a place. So two that look at
 * once never ask two homes about one spot: whoever loses the first in line finds it among those that were asked, and stops.
 */
async function offerSpots(dayId) {
  const passed = new Set();
  let offered = 0;
  /* eslint-disable no-await-in-loop -- each step stands on what the one before left */
  for (let left = 3 * rules.CAPACITY.max; left > 0; left -= 1) {
    const day = await require('./places').keep(await store.getDay(dayId));
    if (!day || !isTaking(day)) return offered;
    // Not while a calendar of the crew's can't be read: what stands in it may take the very time (./calendars.js).
    if (!await require('./calendars').known(day)) return offered;
    const { data: waiting, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('crew_day_id', day.id).eq('status', 'waitlisted')
      .order('created_at').order('id').limit(rules.CAPACITY.max + passed.size);
    if (error) throw store.unavailable('waitlist', error);
    // Whoever staff put first, for a reason on record, comes before those that waited longer (./line.js).
    const first = await require('./line').firstOnes(day.id);
    const next = [...first, ...waiting].find((b) => !passed.has(b.id));
    if (!next) return offered;
    const mixed = lengths.kept(day);
    if (mixed ? !await lengths.takes(day, next, { asked: true }) : !await placeLeft(day)) {
      if (!mixed) return offered;
      // One that needs a longer place than is free keeps its rank, and the next is looked at.
      passed.add(next.id);
      left += 1;
      continue;
    }
    try {
      const placed = await withTotal(day, await transition(next, ['waitlisted'], await placeFor(day, next, { spotOpened: true })));
      offered += placed.status === 'waitlisted' ? 0 : 1;
      if (placed.status === 'waitlisted') passed.add(next.id);
      else {
        await afterPlaced(day, placed, { spotOpened: true });
        if (first.some((b) => b.id === next.id)) await require('./line').used(day, placed);
      }
    } catch (err) {
      // Somebody else asked it, or it just changed: looked at again. Any other fault is its own, and the next in line has its turn.
      if (err.code !== 'CHANGED') { passed.add(next.id); logger.warn('crewDay.waitlist_home_skipped', { bookingId: next.id, error: err.message }); }
    }
  }
  /* eslint-enable no-await-in-loop */
  return offered;
}

// ── After it is reserved ───────────────────────────────────────

/** PUT /bookings/:id/access { note }: gate codes and the like, asked for only after booking; an empty note takes them back. */
async function setAccess(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  if (!['booked', 'new_dates', 'on_the_way'].includes(booking.status) && !access.returning(booking)) {
    throw new CrewDayError(409, 'NOT_EDITABLE', 'Access instructions can be added once your visit is reserved, until the work is done.');
  }
  const note = text(body.note, 500);
  const updated = await transition(booking, [booking.status], { access_note: note });
  // Never the words themselves: the timeline outlives the visit.
  await store.addEvent({ day, booking: updated, actorUserId: who.userId, actorRole: 'household', kind: note ? 'access_added' : 'access_removed', visibleTo: 'both' });
  return updated;
}

/** For a card that came after the visit was paid: what the page says of the card that paid. Null where that one isn't certainly the visit's own, or is the very card that came. */
async function paidBefore(booking, choose) {
  try {
    const card = await choose();
    if (card.statusOnly || card.payment_method_id === booking.payment_method_id || !booking.invoice_id || rules.extraHolds(booking).length) return null;
    const { data } = await supabaseAdmin.from('BusinessInvoice').select('payment:payment_id(stripe_payment_method_id)').eq('id', booking.invoice_id).maybeSingle();
    return data?.payment?.stripe_payment_method_id && data.payment.stripe_payment_method_id === booking.payment_method_id ? again.firstView(booking) : null;
  } catch {
    return null;
  }
}

/** POST /bookings/:id/card: another card, tried now for whatever the last one failed. Answers { booking, approve }. */
async function useCard(bookingId, who, body = {}) {
  const { booking: seen, day } = await householdBooking(bookingId, who);
  let booking = seen;
  const needsNone = ![...rules.ON_ROUTE, 'new_dates', 'payment_failed'].includes(booking.status);
  const stays = rules.ON_ROUTE.includes(booking.status) && booking.hold_state === 'placed' && (booking.status !== 'booked' || booking.started_at);
  // A wallet consent alone cannot say how its card change ended.
  const choose = () => cards.chosen(booking, body, { readRepeat: true });
  const statusOnly = async () => {
    const { booking: current } = await householdBooking(bookingId, who, { readOnly: true });
    throw Object.assign(new CrewDayError(409, 'CARD_STATUS_ONLY', "We can't confirm this card change. Check the visit before doing anything else."), { now: current });
  };
  if ((needsNone || stays) && body.yes) {
    const card = await choose().catch(() => null);
    if (card?.statusOnly) return statusOnly();
    if (card && !card.walletSetup && await require('./paymentYes').doneBefore(booking, 'card', body.yes.shown, card)) return { booking, approve: null };
  }
  // Every refusal here has the visit as it is now with it. Paid a moment before this card came, it also says which card paid.
  if (needsNone) {
    const first = body.yes && booking.status === 'paid' ? await paidBefore(booking, choose) : null;
    throw Object.assign(new CrewDayError(409, 'NOT_EDITABLE', first?.text || "This visit doesn't need a card now.", first ? { first_payment: first } : {}), { now: first ? { ...booking, first_told: true } : booking });
  }
  if (stays) throw Object.assign(money.holdStays(booking), { now: booking });
  if (require('./taxAdded').hasNoTotal(booking)) throw Object.assign(require('./taxAdded').noTotalYet(), { now: booking });
  const { statusOnly: seenBefore, walletSetup, ...card } = await choose();
  if (seenBefore) return statusOnly();
  // The home's yes to this sum on this card, as the visit is right now, and on record before its bank is asked.
  const agreed = await require('./paymentYes').take('card', { booking, day, who, card, walletSetup, body });
  if (agreed.statusOnly) return statusOnly();
  ({ booking } = agreed);
  if (agreed.repeated) return { booking, approve: null };
  if (rules.asking(booking)) return walkUp().anotherCard(booking, day, card, who);
  const result = await money.useCard(booking, day, card, { checked: Boolean(body.setup_intent_id), agreed });
  if (!again.firstPaid(result.booking)) await store.addEvent({ day, booking: result.booking, actorUserId: who.userId, actorRole: 'household', kind: 'card_changed', visibleTo: 'both' });
  return result;
}

/** POST /visits/:id/pay { charge_ok: { total_cents, card_last4 } }: a payment that waits, approved on the card that is saved. */
async function payAgain(bookingId, who, body = {}) {
  const { booking, day } = await householdBooking(bookingId, who);
  const result = await money.payAgain(booking, day, body.charge_ok);
  // The same tap once more, its first answer lost: what was approved then is on record already, and its bank's page only opens again.
  if (booking.status === 'paid' || (again.bankAsks(booking) && result.approve)) return result;
  await store.addEvent({ day, booking: result.booking, actorUserId: who.userId, actorRole: 'household', kind: 'payment_approved', visibleTo: 'operator' });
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
  readAfter, place, detailsFrom, loadBooking, householdBooking, crewBooking, liveDayByCode, committedCount, transition, priceFor, quote, isTaking, mustBeTaking, offeredFromLine, answerBy, start, resend, verify, details,
  requestPhotos, priceAgain, useAddress, afterPlaced, sendQuote, declineHome, reserve, end, leave, release, forgetHousehold, offerSpots, access: setAccess, shareAddress, useCard, payAgain,
  dismiss, detailsLabel, text,
};
