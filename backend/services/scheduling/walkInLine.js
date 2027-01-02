'use strict';

// ============================================================
// The walk-in line of a shop: who is waiting, in order, at one of its places. A person in it is a row of the waiting list
// with a place in the line (SchedulingWaitlist.line_at); migration 20261231130708 says what is stored.
// A line lasts from 4 AM to 4 AM on the place's clock. Every row carries that end (desired_to), so a new day starts empty.
// Calling somebody books them through createBooking, with the row's own id: nobody can be called twice.
// Names are for the team members who manage bookings; the routes ask for that right, for reading too. A first name stands in
// its row and nowhere else: the booking, and all that is made from it (notices, receipts, bills), says "Walk-in". The row
// goes the morning its line's day has ended (forgetNames).
// ============================================================

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { readByIds } = require('../businessMoney/shared');
const { minutesText } = require('../deals/words');
const availabilityService = require('./availabilityService');
const bookingService = require('./bookingService');
const { whereOf } = require('./bookingPlace');
const { locationZone } = require('./businessHours');
const { isVisitType } = require('./quoteVisits');
const { placesOf, placeName } = require('./businessResources');

const MIN_MS = 60000;
const DAY_STARTS_AT = 4; // o'clock
const MAX_WAITING = 100;
const NAME = 'Walk-in';
const KEPT_MS = 0; // after the end of the line's day
const LATE_MS = 24 * 60 * MIN_MS; // names still here after this: a daily run was missed

const walkInLineOn = (env = process.env) => String(env.WALK_IN_LINE || '').trim() === '1';
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
const notInLine = () => fail(404, 'NOT_IN_LINE', "They aren't in the line any more.");
const alreadyCalled = (name) => fail(409, 'ALREADY_CALLED', `${name} was already called.`);
const clock = (at, zone) => DateTime.fromMillis(at, { zone }).toFormat('h:mm a');
const shortClock = (at, zone) => DateTime.fromMillis(at, { zone }).toFormat('h:mm');

// ── The place, its day and its services ──────────────────────

/** The day a line belongs to, and when it ends. */
function lineDay(zone, now = Date.now()) {
  const day = DateTime.fromMillis(now, { zone }).minus({ hours: DAY_STARTS_AT }).startOf('day');
  return { day: day.toISODate(), endMs: day.plus({ days: 1 }).set({ hour: DAY_STARTS_AT }).toMillis() };
}

/** Somebody can wait for it: switched on, done at the business, for one customer at a time. */
const canWaitFor = (service) => service.is_active && service.assignment_mode !== 'group' && whereOf(service) === 'business' && !isVisitType(service);

async function shopAt(businessId, locationId) {
  const [places, pages, services] = await Promise.all([
    placesOf(businessId),
    supabaseAdmin.from('BookingPage').select('id, timezone, walk_in_line').eq('owner_type', 'business').eq('owner_id', businessId).order('created_at').limit(1),
    supabaseAdmin.from('EventType').select('*').eq('owner_type', 'business').eq('owner_id', businessId).order('name'),
  ]);
  if (pages.error || services.error) throw pages.error || services.error;
  if (!places.length) throw fail(409, 'ADDRESS_NEEDED', "Add your business's address first.");
  const place = locationId ? places.find((one) => one.id === locationId) : places[0];
  if (!place) throw fail(422, 'LOCATION_INVALID', "Choose one of this business's locations.");
  const page = pages.data[0] || null;
  const zone = locationZone(place) || page?.timezone || 'America/Los_Angeles';
  const today = lineDay(zone);
  const saved = page?.walk_in_line?.[place.id];
  // A service that names no place, or one that is closed since, is done at the main one.
  const here = services.data.filter((service) => (places.some((one) => one.id === service.location_id) ? service.location_id : places[0].id) === place.id);
  return { businessId, places, place, page, zone, ...today, settings: saved?.day === today.day ? saved : {}, services: here };
}

/** Who waits at this place, in order. A row whose booking exists was called, whatever its status says. */
async function waitingAt(shop) {
  const ids = shop.services.map((service) => service.id);
  const rows = (await readByIds(ids, (some) => supabaseAdmin.from('SchedulingWaitlist').select('id, event_type_id, invitee_name, line_at, created_at, status')
    .in('event_type_id', some).eq('owner_type', 'business').eq('owner_id', shop.businessId).not('line_at', 'is', null)
    .in('status', ['waiting', 'promoted']).gt('desired_to', new Date().toISOString())));
  const called = new Set((await readByIds(rows.map((row) => row.id), (some) => supabaseAdmin.from('Booking').select('id').in('id', some))).map((row) => row.id));
  return rows.filter((row) => !called.has(row.id)).sort((a, b) => Date.parse(a.line_at) - Date.parse(b.line_at) || (a.id < b.id ? -1 : 1));
}

// ── Free times ───────────────────────────────────────────────

const SOON_MS = 5000; // the booking is checked again when it is made: a start must still be ahead then
const fromTheDoor = (service) => ({ ...service, min_notice_min: 0, slot_interval_min: 1 });

/** Every minute from now to the end of the line's day at which this service could start, with who is free for it. */
const freeStarts = (shop, service) => availabilityService.computeSlots({
  ownerType: 'business', ownerId: shop.businessId, eventType: fromTheDoor(service),
  from: new Date(Date.now() + SOON_MS).toISOString(), to: new Date(shop.endMs).toISOString(), viewerTimezone: shop.zone,
});

/**
 * In how many minutes somebody who joins now would start: everybody waiting is set into today's free times in order, then
 * the newcomer with the shortest service. Null when today has no room left. A guess: rooms shared by two of them aren't counted.
 */
async function guessWait(shop, people) {
  const offered = shop.services.filter(canWaitFor);
  if (!offered.length) return null;
  const shortest = offered.reduce((a, b) => (b.default_duration < a.default_duration ? b : a));
  const byId = new Map(shop.services.map((service) => [service.id, service]));
  const wanted = [...people.map((person) => byId.get(person.event_type_id)).filter((service) => service?.is_active), shortest];
  const starts = new Map();
  for (const service of new Set(wanted)) starts.set(service.id, await freeStarts(shop, service));
  const taken = new Map();
  const isFree = (host, from, to) => !(taken.get(host) || []).some(([start, end]) => start < to && end > from);
  let at = null;
  for (const service of wanted) {
    at = null;
    for (const slot of starts.get(service.id)) {
      const [from, to] = [Date.parse(slot.start), Date.parse(slot.end)];
      const together = service.assignment_mode === 'collective';
      const hosts = together ? slot.eligibleHosts : slot.eligibleHosts.filter((host) => isFree(host, from, to)).slice(0, 1);
      if (hosts.length && hosts.every((host) => isFree(host, from, to))) {
        hosts.forEach((host) => taken.set(host, [...(taken.get(host) || []), [from, to]]));
        at = from;
        break;
      }
    }
  }
  if (at === null) return null;
  const minutes = (at - Date.now()) / MIN_MS;
  return minutes <= 1 ? 0 : Math.ceil(minutes / 5) * 5;
}

// ── The line ─────────────────────────────────────────────────

/** The visits going on at this place right now: "With Ines: Drew, since 1:58". */
async function servedNow(shop) {
  const now = new Date().toISOString();
  const rows = await readByIds(shop.services.map((service) => service.id), (some) => supabaseAdmin.from('Booking')
    .select('id, event_type_id, host_user_id, invitee_name, start_at, end_at').in('event_type_id', some).eq('owner_type', 'business').eq('owner_id', shop.businessId)
    .eq('status', 'confirmed').is('cohost_of_booking_id', null).gt('end_at', now).lte('start_at', new Date(Date.now() + 2 * MIN_MS).toISOString()));
  const hosts = new Map((await readByIds([...new Set(rows.map((row) => row.host_user_id).filter(Boolean))],
    (some) => supabaseAdmin.from('User').select('id, first_name, name, username').in('id', some))).map((user) => [user.id, user.first_name || user.name || user.username]));
  const names = new Map(shop.services.map((service) => [service.id, service.name]));
  // Somebody called from the line: their first name is in their row, which has the booking's id.
  const called = new Map((await readByIds(rows.map((row) => row.id), (some) => supabaseAdmin.from('SchedulingWaitlist').select('id, invitee_name')
    .in('id', some).eq('owner_type', 'business').eq('owner_id', shop.businessId).not('line_at', 'is', null))).map((row) => [row.id, row.invitee_name]));
  return rows.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)).map((row) => ({
    booking_id: row.id, host: hosts.get(row.host_user_id) || null, name: called.get(row.id) || row.invitee_name || 'A customer', service: names.get(row.event_type_id) || null,
    since_text: shortClock(Date.parse(row.start_at), shop.zone), until_text: shortClock(Date.parse(row.end_at), shop.zone),
  }));
}

async function readLine(businessId, { locationId = null } = {}) {
  const shop = await shopAt(businessId, locationId);
  const people = await waitingAt(shop);
  const setByShop = Number.isInteger(shop.settings.wait_min);
  const [minutes, served] = await Promise.all([setByShop ? shop.settings.wait_min : guessWait(shop, people), servedNow(shop)]);
  const waitText = minutes === null ? 'no time left today' : minutes ? `about ${minutesText(minutes)}` : 'no wait';
  const names = new Map(shop.services.map((service) => [service.id, service.name]));
  const now = DateTime.now().setZone(shop.zone);
  return {
    place: { id: shop.place.id, name: placeName(shop.place) },
    places: shop.places.map((place) => ({ id: place.id, name: placeName(place) })),
    day_text: now.toFormat('ccc, LLL d'),
    now_text: now.toFormat('h:mm a'),
    open: !shop.settings.closed,
    waiting: people.length,
    headline: `${people.length || 'Nobody'} waiting, ${waitText}`,
    wait: { minutes, set_by_shop: setByShop, text: waitText[0].toUpperCase() + waitText.slice(1) },
    with: served,
    people: people.map((person, i) => ({
      id: person.id, line_at: person.line_at, number: i + 1, name: person.invitee_name, service: names.get(person.event_type_id), event_type_id: person.event_type_id,
      joined_text: shortClock(Date.parse(person.created_at), shop.zone), state: 'here',
    })),
    services: shop.services.filter(canWaitFor).map((service) => ({ id: service.id, name: service.name, minutes: service.default_duration })),
  };
}

// ── Changing it ──────────────────────────────────────────────

async function addAtTheDoor(businessId, { locationId, eventTypeId, name }) {
  const shop = await shopAt(businessId, locationId);
  if (shop.settings.closed) throw fail(409, 'LINE_CLOSED', 'The line is closed for today. Open it again to add somebody.');
  const service = shop.services.find((one) => one.id === eventTypeId);
  if (!service || !canWaitFor(service)) throw fail(422, 'SERVICE_INVALID', 'People can’t wait in line for this service here. Choose another one.');
  if ((await waitingAt(shop)).length >= MAX_WAITING) throw fail(409, 'LINE_FULL', `The line is full: ${MAX_WAITING} people are waiting.`);
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from('SchedulingWaitlist').insert({
    event_type_id: service.id, owner_type: 'business', owner_id: businessId, invitee_name: name,
    desired_from: now, desired_to: new Date(shop.endMs).toISOString(), status: 'waiting', line_at: now,
  });
  if (error) throw error;
  return shop.place.id;
}

/** This person's row and the shop they wait at. Somebody of another business, of the ordinary waiting list or of another day isn't there. */
async function inLine(businessId, id) {
  const { data: entry, error } = await supabaseAdmin.from('SchedulingWaitlist').select('id, event_type_id, invitee_name, line_at, status, desired_to')
    .eq('id', id).eq('owner_type', 'business').eq('owner_id', businessId).not('line_at', 'is', null).maybeSingle();
  if (error) throw error;
  if (!entry || Date.parse(entry.desired_to) <= Date.now()) throw notInLine();
  const { data: service, error: serviceError } = await supabaseAdmin.from('EventType').select('location_id').eq('id', entry.event_type_id).single();
  if (serviceError) throw serviceError;
  const places = await placesOf(businessId);
  const shop = await shopAt(businessId, places.some((place) => place.id === service.location_id) ? service.location_id : null);
  return { entry, shop };
}

async function bookingMade(id) {
  const { data, error } = await supabaseAdmin.from('Booking').select('id').eq('id', id).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/** Changes the row's status, only from `from`. @returns {Promise<boolean>} whether it did */
async function turn(id, from, status) {
  const { data, error } = await supabaseAdmin.from('SchedulingWaitlist').update({ status }).eq('id', id).in('status', from).select('id');
  if (error) throw error;
  return data.length > 0;
}

/** Books this person from the next full minute, with whoever is free. `book(service)` makes of it a booking by hand. */
async function callPerson(businessId, id, { actorUserId, book }) {
  const { entry, shop } = await inLine(businessId, id);
  const name = entry.invitee_name;
  if (await bookingMade(id)) throw alreadyCalled(name);
  if (entry.status === 'cancelled') throw notInLine();
  const service = shop.services.find((one) => one.id === entry.event_type_id);
  if (!canWaitFor(service)) throw fail(409, 'SERVICE_OFF', `${service.name} can’t be done from the line any more. Take ${name} off, and add them for another service.`);

  const [first] = await freeStarts(shop, service);
  const at = first && Date.parse(first.start);
  if (!first) throw fail(409, 'NOBODY_FREE', `There's no time left today for ${service.name}.`);
  if (at > Date.now() + SOON_MS + MIN_MS) throw fail(409, 'NOBODY_FREE', `Nobody is free for ${service.name} before ${clock(at, shop.zone)}.`);

  // Theirs from here on: taking them off the line at the same moment finds them called, or this finds them gone. A row left
  // "promoted" by a server that stopped halfway has no booking, and is called again; the id still allows only one.
  if (!(await turn(id, ['waiting', 'promoted'], 'promoted'))) throw notInLine();
  try {
    await bookingService.createBooking({
      id, eventType: book(fromTheDoor(service)), startIso: first.start, invitee: { name: NAME, timezone: shop.zone }, createdVia: 'manual', actorUserId, walkIn: true,
    });
  } catch (err) {
    if (await bookingMade(id)) throw alreadyCalled(name);
    await turn(id, ['promoted'], 'waiting');
    if (['SLOT_UNAVAILABLE', 'SLOT_TAKEN', 'NO_HOST'].includes(err.code)) throw fail(409, 'NOBODY_FREE', `That time was just taken. ${name} keeps their place: try again.`);
    throw err;
  }
  return shop.place.id;
}

/** Puts them behind the next person. `seen`: where they stood on the screen, so that two presses don't send them back twice. */
async function skipPerson(businessId, id, { seen }) {
  const { entry, shop } = await inLine(businessId, id);
  const people = await waitingAt(shop);
  const now = people.findIndex((person) => person.id === id);
  if (now < 0) throw (entry.status === 'cancelled' ? notInLine() : alreadyCalled(entry.invitee_name));
  const changed = () => fail(409, 'CHANGED', 'The line just changed. Look again.');
  if (Date.parse(seen) !== Date.parse(people[now].line_at)) throw changed();
  const next = people[now + 1];
  if (!next) return shop.place.id; // nobody behind them
  const after = people[now + 2];
  const [low, high] = [Date.parse(next.line_at), after ? Date.parse(after.line_at) : Infinity];
  const { data, error } = await supabaseAdmin.from('SchedulingWaitlist').update({ line_at: new Date(Math.max(low + 1, Math.min(low + 1000, Math.floor((low + high) / 2)))).toISOString() })
    .eq('id', id).eq('status', people[now].status).eq('line_at', people[now].line_at).select('id');
  if (error) throw error;
  if (!data.length) throw changed();
  return shop.place.id;
}

async function removePerson(businessId, id) {
  const { entry, shop } = await inLine(businessId, id);
  if (await bookingMade(id)) throw alreadyCalled(entry.invitee_name);
  if (entry.status !== 'cancelled' && !(await turn(id, ['waiting'], 'cancelled'))) throw fail(409, 'CHANGED', `${entry.invitee_name} is being called right now. Look again.`);
  return shop.place.id;
}

/** Opens or closes the line for today, or sets today's wait (null: worked out again). */
async function setLine(businessId, { locationId, open, waitMin }) {
  const shop = await shopAt(businessId, locationId);
  if (!shop.page) throw fail(409, 'SERVICE_INVALID', 'Add a service first.');
  const patch = { ...(open === undefined ? {} : { closed: !open }), ...(waitMin === undefined ? {} : { wait_min: waitMin }) };
  const { error } = await supabaseAdmin.rpc('set_walk_in_line', { p_page_id: shop.page.id, p_place: shop.place.id, p_day: shop.day, p_patch: patch });
  if (error) throw error;
  return shop.place.id;
}

/**
 * Deletes the rows of every line whose day is over, on the place's clock (desired_to), with the names in them: whether the
 * line is switched on or not. Runs daily in sweepOverdueInvoices, at 17:05 UTC, a batch at a time, and says how many a missed run had left. Never throws.
 */
async function forgetNames({ now = Date.now(), batch = 200, batches = 50 } = {}) {
  const before = new Date(now - KEPT_MS).toISOString();
  const old = (query) => query.not('line_at', 'is', null).lt('desired_to', before);
  const lateBefore = now - KEPT_MS - LATE_MS;
  let gone = 0;
  let late = 0;
  try {
    for (let i = 0; i < batches; i += 1) {
      const { data, error } = await old(supabaseAdmin.from('SchedulingWaitlist').select('id')).order('desired_to').limit(batch);
      if (error) throw error;
      if (!data.length) break;
      const done = await old(supabaseAdmin.from('SchedulingWaitlist').delete().in('id', data.map((row) => row.id))).select('id, desired_to');
      if (done.error) throw done.error;
      gone += done.data.length;
      late += done.data.filter((row) => Date.parse(row.desired_to) < lateBefore).length;
      if (data.length < batch) break;
    }
    if (gone) logger.info('[walkInLine] old rows deleted', { count: gone });
  } catch {
    logger.error('[walkInLine] old rows not deleted', { deletedBefore: gone });
  }
  if (late) logger.warn('[walkInLine] names stayed more than a day too long: a daily run was missed', { count: late });
  return gone;
}

module.exports = { forgetNames, walkInLineOn, lineDay, readLine, addAtTheDoor, callPerson, skipPerson, removePerson, setLine };
