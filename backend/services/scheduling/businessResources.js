'use strict';

// ============================================================
// A business's rooms, chairs and equipment, and what each of its services needs. Kept in the business's own private record
// (BusinessPrivate.booking_resources); migration 20261231130622 says how, and decides in the database who holds what:
// a booking takes its person and everything the service needs together, or nothing (BusinessResourceClaim).
// The business's own team reads it. Customers only ever see that a time isn't offered: no name, no reason, no id.
// ============================================================

const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { audit } = require('../businessActing');
const { readByIds } = require('../businessMoney/shared');
const { locationZone } = require('./businessHours');

const KINDS = [
  { key: 'room', label: 'Room' },
  { key: 'chair', label: 'Chair or station' },
  { key: 'bay', label: 'Bay' },
  { key: 'equipment', label: 'Equipment' },
  { key: 'vehicle', label: 'Vehicle' },
];
const MAX_THINGS = 60;
const MAX_COUNT = 50;
const MAX_NEEDS = 8;
const TRIES = 4;

const fail = (statusCode, code, error, extra = {}) => Object.assign(new Error(error), { statusCode, code, safe: true, ...extra });
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// ── What is written down ─────────────────────────────────────

async function read(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessPrivate').select('booking_resources, updated_at').eq('business_user_id', businessId).maybeSingle();
  if (error) throw error;
  const { things = {}, units = {}, services = {} } = data?.booking_resources || {};
  return { there: Boolean(data), version: data?.updated_at, list: { things, units, services } };
}

const unitsOf = (list, thingId) => Object.entries(list.units).filter(([, unit]) => unit.thing === thingId && unit.enabled)
  .map(([id, unit]) => ({ id, n: unit.n })).sort((a, b) => a.n - b.n);
const needsOf = (list, eventTypeId) => list.services[eventTypeId]?.needs || [];

async function placesOf(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('id, label, address, city, is_primary, timezone, location')
    .eq('business_user_id', businessId).eq('is_active', true).order('is_primary', { ascending: false }).order('sort_order').order('created_at');
  if (error) throw error;
  return data;
}
const placeName = (place) => place.label || [place.address, place.city].filter(Boolean).join(', ');

/** The names of these services, by id; one that is gone is missing. */
async function servicesNamed(businessId, ids) {
  const rows = await readByIds(ids, (some) => supabaseAdmin.from('EventType').select('id, name').in('id', some).eq('owner_type', 'business').eq('owner_id', businessId));
  return new Map(rows.map((row) => [row.id, row.name]));
}

// ── Saving ───────────────────────────────────────────────────

/** The visits a change can't be made because of, each so that its business can open it: { id, service, when, start_at }. */
async function visitsInTheWay(businessId, ids, places) {
  const rows = await readByIds(ids, (some) => supabaseAdmin.from('Booking').select('id, start_at, event_type_id')
    .in('id', some).eq('owner_type', 'business').eq('owner_id', businessId));
  const names = await servicesNamed(businessId, [...new Set(rows.map((row) => row.event_type_id).filter(Boolean))]);
  const zone = places.map(locationZone).find(Boolean) || 'America/Los_Angeles';
  return rows.sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)).map((row) => ({
    id: row.id, start_at: row.start_at, service: names.get(row.event_type_id) || null,
    when: DateTime.fromISO(row.start_at, { zone }).toFormat('ccc, LLL d, h:mm a'),
  }));
}

/** What the database said no to, in words, with the visits it is about. Anything else is thrown as it came. */
async function refusal(businessId, error) {
  const inUse = /RESOURCE_IN_USE/.test(error.message || '');
  if (!inUse && !/RESOURCE_VISITS_CROSS/.test(error.message || '')) return error;
  const visits = await visitsInTheWay(businessId, String(error.details || '').split(',').filter(Boolean), await placesOf(businessId));
  if (inUse) {
    const words = visits.length ? `${visits.length === 1 ? 'A visit still needs' : `${visits.length} visits still need`} it, and no other one is free then. Move or cancel ${visits.length === 1 ? 'that visit' : 'them'} first.`
      : 'One of your Crew Days still needs it. Take it off that day first.';
    return fail(409, 'IN_USE', words, { visits });
  }
  return fail(409, 'VISITS_CROSS', `You don't have enough for ${visits.length === 1 ? 'a visit' : `${visits.length} visits`} you already booked. Add more, or move ${visits.length === 1 ? 'that visit' : 'those visits'} first.`, { visits });
}

/**
 * Changes the list. `edit(list)` changes a copy or throws a refusal; it runs again when somebody else saved in between,
 * so nobody's change is lost. The visits to come are settled by the database in the same step.
 */
async function change(businessId, edit) {
  for (let attempt = 1; attempt <= TRIES; attempt += 1) {
    const now = await read(businessId);
    const list = structuredClone(now.list);
    await edit(list);
    // A service that was deleted needs nothing any more; the database refuses a list that names one.
    const there = await servicesNamed(businessId, Object.keys(list.services));
    for (const id of Object.keys(list.services)) if (!there.has(id)) delete list.services[id];
    if (isDeepStrictEqual(list, now.list)) return list;
    const booking_resources = Object.keys(list.things).length ? list : null;
    const save = now.there
      ? supabaseAdmin.from('BusinessPrivate').update({ booking_resources }).eq('business_user_id', businessId).eq('updated_at', now.version)
      : supabaseAdmin.from('BusinessPrivate').insert({ business_user_id: businessId, booking_resources });
    const { data, error } = await save.select('business_user_id');
    if (!error && data.length) return list;
    // Somebody else saved first (or made the record), or a visit is being changed at this moment.
    if (error && !['23505', '55P03', '40P01'].includes(error.code)) throw await refusal(businessId, error);
    await wait(120 * attempt);
  }
  throw fail(409, 'CHANGING', 'Somebody is changing this, or a visit, right now. Try again in a moment.');
}

// ── The list ─────────────────────────────────────────────────

/** How many visits to come hold each unit, and the first of them. */
async function comingByUnit(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessResourceClaim').select('unit_id, booking_id, guard_start')
    .eq('business_id', businessId).is('released_at', null).gt('guard_end', new Date().toISOString()).order('guard_start').limit(1000);
  if (error) throw error;
  return data;
}

/** Everything the business has: what each is, how many, where, which services need it and how many visits to come hold it. */
async function listResources(businessId, { canChange }) {
  const [{ list }, places, claims] = await Promise.all([read(businessId), placesOf(businessId), comingByUnit(businessId)]);
  const names = await servicesNamed(businessId, Object.keys(list.services));
  const resources = Object.entries(list.things).map(([id, thing]) => {
    const units = unitsOf(list, id);
    const held = claims.filter((claim) => units.some((unit) => unit.id === claim.unit_id));
    return {
      id, name: thing.name, kind: thing.kind, kind_label: KINDS.find((kind) => kind.key === thing.kind)?.label || null, count: units.length,
      location_id: thing.location_id, place: placeName(places.find((place) => place.id === thing.location_id) || {}) || null,
      needed_by: Object.keys(list.services).filter((service) => names.has(service) && needsOf(list, service).some((need) => need.thing === id))
        .map((service) => ({ event_type_id: service, name: names.get(service) })),
      coming_visits: new Set(held.map((claim) => claim.booking_id || claim.guard_start)).size,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return { resources, kinds: KINDS, places: places.map((place) => ({ id: place.id, name: placeName(place) })), can_change: canChange, max_count: MAX_COUNT };
}

/** Gives a thing this many units: more at the end, fewer from the end. The database moves the visits of one that goes. */
function setCount(list, thingId, count) {
  const thing = list.things[thingId];
  const units = unitsOf(list, thingId);
  for (const unit of units.slice(count)) delete list.units[unit.id];
  for (const unit of units.slice(0, count)) Object.assign(list.units[unit.id], { kind: thing.kind, location_id: thing.location_id });
  const last = units.at(-1)?.n || 0;
  for (let more = 1; more <= count - units.length; more += 1) {
    list.units[randomUUID()] = { thing: thingId, n: last + more, kind: thing.kind, location_id: thing.location_id, enabled: true };
  }
}

const neededBy = (list, thingId, enough = 0) => Object.keys(list.services).filter((service) => needsOf(list, service).some((need) => need.thing === thingId && need.count > enough));

/** Adds one, or changes `thingId`. A field left out keeps its value. */
async function saveResource({ businessId, actorUserId, thingId = null, body }) {
  const places = await placesOf(businessId);
  if (body.location_id && !places.some((place) => place.id === body.location_id)) throw fail(422, 'LOCATION_INVALID', "Choose one of this business's locations.");
  const id = thingId || randomUUID();
  await change(businessId, async (list) => {
    const before = list.things[id];
    if (thingId && !before) throw fail(404, 'RESOURCE_NOT_FOUND', "That isn't on your list any more.");
    if (!before && Object.keys(list.things).length >= MAX_THINGS) throw fail(422, 'TOO_MANY', `You can list up to ${MAX_THINGS}.`);
    const location_id = body.location_id || before?.location_id || places[0]?.id;
    if (!location_id) throw fail(409, 'ADDRESS_NEEDED', "Add your business's address first.");
    const thing = { name: body.name || before.name, kind: body.kind || before.kind, location_id };
    const same = Object.entries(list.things).some(([other, one]) => other !== id && one.location_id === location_id && one.name.toLowerCase() === thing.name.toLowerCase());
    if (same) throw fail(409, 'NAME_TAKEN', `You already have “${thing.name}” there. If you have more than one, change how many.`);
    const count = body.count || (before ? unitsOf(list, id).length : 1);
    if (before && before.location_id !== location_id && neededBy(list, id).length) {
      throw fail(409, 'NEEDED', `${await named(businessId, neededBy(list, id))} it at ${placeName(places.find((place) => place.id === before.location_id) || {}) || 'its place'}. Change what ${neededBy(list, id).length > 1 ? 'they need' : 'it needs'} first.`);
    }
    const short = before ? neededBy(list, id, count) : [];
    if (short.length) throw fail(409, 'NEEDED', `${await named(businessId, short)} more than ${count} of it at a time. Change what ${short.length > 1 ? 'they need' : 'it needs'} first.`);
    list.things[id] = thing;
    setCount(list, id, count);
  });
  void audit({ businessUserId: businessId, actorUserId, action: thingId ? 'resource.change' : 'resource.add', targetType: 'BusinessResource', targetId: id });
  return id;
}

/** "Haircut needs" or "Haircut and Color need". */
async function named(businessId, services) {
  const names = await servicesNamed(businessId, services);
  const known = services.map((id) => names.get(id)).filter(Boolean);
  return known.length > 1 ? `${listed(known)} need` : `${known[0] || 'A service'} needs`;
}

async function removeResource({ businessId, actorUserId, thingId }) {
  await change(businessId, async (list) => {
    if (!list.things[thingId]) return; // asked again after the answer was lost
    const needed = neededBy(list, thingId);
    if (needed.length) throw fail(409, 'NEEDED', `${await named(businessId, needed)} it. Change what ${needed.length > 1 ? 'they need' : 'it needs'} first.`);
    setCount(list, thingId, 0);
    delete list.things[thingId];
  });
  void audit({ businessUserId: businessId, actorUserId, action: 'resource.remove', targetType: 'BusinessResource', targetId: thingId });
}

// ── What a service needs ─────────────────────────────────────

/**
 * What a service needs, and what it can: { needs: [{ id, count }], resources: [{ id, name, kind, count }], available,
 * why_not, moved }. `place`: where the service is done (null: wherever its things are). `moved`: it needs things of another
 * place than that, so no times are offered until the business chooses again.
 */
async function readNeeds(businessId, { eventTypeId = null, place = null }) {
  const [{ list }, places] = await Promise.all([read(businessId), placesOf(businessId)]);
  const rule = eventTypeId ? list.services[eventTypeId] : null;
  const moved = Boolean(rule && place && rule.location_id !== place);
  const several = new Set(Object.values(list.things).map((thing) => thing.location_id)).size > 1;
  const resources = Object.entries(list.things).filter(([, thing]) => !place || thing.location_id === place)
    .map(([id, thing]) => ({ id, name: thing.name, kind: thing.kind, count: unitsOf(list, id).length, location_id: thing.location_id,
      place: several && !place ? placeName(places.find((one) => one.id === thing.location_id) || {}) || null : null }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return { needs: moved ? [] : needsOf(list, eventTypeId).map((need) => ({ id: need.thing, count: need.count })), resources, available: true, why_not: null, moved };
}

/** True when the service needs anything. */
const hasNeeds = async (businessId, eventTypeId) => needsOf((await read(businessId)).list, eventTypeId).length > 0;

/**
 * Says what a service needs; an empty list, nothing. Its visits to come get it in the same step, or it is refused and
 * names those that don't fit. Doing it twice changes nothing.
 * @param {{ id: string, location_id: string|null, assignment_mode: string }} service  as it is after this change
 * @param {Array<{ id: string, count: number }>} needs
 */
async function setNeeds({ businessId, actorUserId, service, needs }) {
  if (new Set(needs.map((need) => need.id)).size !== needs.length) throw fail(422, 'NEEDS_INVALID', 'Choose each one once.');
  let changed = false;
  await change(businessId, (list) => {
    const before = list.services[service.id];
    if (!needs.length) {
      changed = Boolean(before);
      delete list.services[service.id];
      return;
    }
    const things = needs.map((need) => ({ ...need, thing: list.things[need.id] }));
    if (things.some((need) => !need.thing)) throw fail(409, 'RESOURCE_NOT_FOUND', 'Something you chose isn’t on your list any more. Choose again.');
    const location_id = service.location_id || things[0].thing.location_id;
    if (things.some((need) => need.thing.location_id !== location_id)) throw fail(422, 'NEEDS_INVALID', 'Choose things from the place where this service is done.');
    const short = things.find((need) => need.count > unitsOf(list, need.id).length);
    if (short) throw fail(422, 'NEEDS_INVALID', `You have ${unitsOf(list, short.id).length} of “${short.thing.name}”.`);
    const next = { location_id, needs: needs.map((need) => ({ thing: need.id, count: need.count })).sort((a, b) => a.thing.localeCompare(b.thing)) };
    changed = !isDeepStrictEqual(before, next);
    list.services[service.id] = next;
  });
  if (changed) void audit({ businessUserId: businessId, actorUserId, action: 'resource.needs', targetType: 'EventType', targetId: service.id });
}

// ── What a visit holds ───────────────────────────────────────

/** What a visit holds, for its business: "Room 2 and Hot stones"; null for nothing. Never for a customer. */
async function heldText(booking) {
  const businessId = booking.owner_id;
  let ids = [booking.id];
  // The seats of a class share its room, and one of them holds it for all.
  if (booking.enforce_exclusive === false && ['pending', 'confirmed'].includes(booking.status)) {
    const { data: seats, error } = await supabaseAdmin.from('Booking').select('id').eq('event_type_id', booking.event_type_id)
      .eq('start_at', booking.start_at).eq('end_at', booking.end_at).in('status', ['pending', 'confirmed']).limit(500);
    if (error) throw error;
    ids = seats.map((seat) => seat.id);
  }
  const data = await readByIds(ids, (some) => supabaseAdmin.from('BusinessResourceClaim').select('unit_id')
    .eq('business_id', businessId).in('booking_id', some).is('released_at', null));
  if (!data.length) return null;
  const { list } = await read(businessId);
  const names = data.map(({ unit_id: unitId }) => {
    const unit = list.units[unitId];
    const thing = unit && list.things[unit.thing];
    return thing && (unitsOf(list, unit.thing).length > 1 ? `${thing.name} ${unit.n}` : thing.name);
  }).filter(Boolean).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return names.length ? listed(names) : null;
}

module.exports = { placesOf, placeName, KINDS, MAX_COUNT, MAX_NEEDS, listResources, saveResource, removeResource, readNeeds, hasNeeds, setNeeds, heldText };
