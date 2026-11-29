'use strict';

// Pulse, reinvented, phase 4: places you follow (coord CONTRACT 9c), such as a hometown or Kyoto, which bring far things
// into Explore. One of the person's own choices, kept in "PersonChoice" (`followed_places`), private to them: nobody else
// is told or shown what someone follows. Today's place follows (PulseFollow) belong to the paused Pulse redesign and name
// only its open areas, so a far place can't ride them.

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { haversineMeters } = require('../../utils/trustState');

const CHOICE = 'followed_places';
const MAX_PLACES = 5;
const SAME_PLACE_M = 5000;
const NEAR_M = 30000;

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

const round = (v) => Math.round(v * 100) / 100;

function cleanPlace(place) {
  // A place sent without its point is no place: Number(null) and Number('') are 0, a spot in the sea.
  const sent = (value) => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN);
  const latitude = sent(place?.latitude);
  const longitude = sent(place?.longitude);
  const label = typeof place?.label === 'string' ? place.label.trim().replace(/\s+/g, ' ') : '';
  if (!label || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { id: typeof place.id === 'string' ? place.id : null, label: label.slice(0, 60), latitude: round(latitude), longitude: round(longitude) };
}

const placesIn = (value) => (Array.isArray(value?.places) ? value.places : []).map(cleanPlace).filter((p) => p && p.id);

/** The kept row: its places and when it was last written (`at`, null when there is no row yet). */
async function kept(userId) {
  const { data, error } = await supabaseAdmin.from('PersonChoice').select('value, updated_at')
    .eq('user_id', userId).eq('choice', CHOICE).maybeSingle();
  if (error) throw new Error(`Failed to load the places you follow: ${error.message}`);
  return { places: placesIn(data?.value), at: data ? data.updated_at : null };
}

/** The places this person follows, as kept; [] when none or when the choice can't be read (Explore then lists as before). */
async function placesOf(userId, { orThrow = false } = {}) {
  try {
    return (await kept(userId)).places;
  } catch (error) {
    if (orThrow) throw error;
    return [];
  }
}

/**
 * Writes the list only if the row is still as it was read (`at`): the whole list is one value, so two changes at the
 * same moment (a place followed on the phone and another on the web) each wrote the list it had read, and the first
 * one's place was lost. False when the row changed first: the caller reads again and works its change out again.
 */
async function keep(userId, places, at) {
  const value = { places };
  const now = new Date().toISOString();
  if (at == null) {
    if (!places.length) return true;
    const { error } = await supabaseAdmin.from('PersonChoice').insert({ user_id: userId, choice: CHOICE, value, updated_at: now });
    if (error && error.code === '23505') return false;
    if (error) throw new Error(`Failed to keep the places you follow: ${error.message}`);
    return true;
  }
  const mine = (query) => query.eq('user_id', userId).eq('choice', CHOICE).eq('updated_at', at).select('user_id');
  const { data, error } = places.length
    ? await mine(supabaseAdmin.from('PersonChoice').update({ value, updated_at: now }))
    : await mine(supabaseAdmin.from('PersonChoice').delete());
  if (error) throw new Error(`Failed to keep the places you follow: ${error.message}`);
  return (data || []).length > 0;
}

/** Reads the list, works out `change(places)` (a new list, or a value to answer with as it is), and writes it; again when another write came first. */
async function changing(userId, change) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const now = await kept(userId);
    const next = change(now.places);
    if (!next.places) return next.answer;
    // eslint-disable-next-line no-await-in-loop
    if (await keep(userId, next.places, now.at)) return next.answer;
  }
  throw fail(409, 'PLACES_BUSY', 'Your places are changing right now. Try again in a moment.');
}

/** GET /places — the places the reader follows. */
async function list(userId) {
  return { places: await placesOf(userId, { orThrow: true }) };
}

/** POST /places — follow a place picked by name. The same place again answers the one kept. */
async function add(userId, body) {
  const place = cleanPlace(body);
  if (!place || String(body?.label || '').trim().length > 60) {
    throw fail(400, 'PLACE_INVALID', 'Pick a place by name (up to 60 characters) with its point.');
  }
  return changing(userId, (places) => {
    const same = places.find((p) => haversineMeters(p.latitude, p.longitude, place.latitude, place.longitude) <= SAME_PLACE_M);
    if (same) return { answer: { place: same, added: false } };
    if (places.length >= MAX_PLACES) throw fail(409, 'PLACES_FULL', `You can follow up to ${MAX_PLACES} places. Let one go to add another.`);
    const followed = { ...place, id: crypto.randomUUID() };
    return { places: [...places, followed], answer: { place: followed, added: true } };
  });
}

/** DELETE /places/:id — stop following it (nothing when it isn't followed). */
async function remove(userId, id) {
  await changing(userId, (places) => {
    const left = places.filter((p) => p.id !== id);
    return left.length !== places.length ? { places: left } : {};
  });
}

/** The followed place an item's shown point is near (within NEAR_M), or null. */
function nearOf(places, point) {
  if (!places.length || point?.latitude == null || point?.longitude == null) return null;
  let best = null;
  for (const p of places) {
    const m = haversineMeters(point.latitude, point.longitude, p.latitude, p.longitude);
    if (m <= NEAR_M && (!best || m < best.m)) best = { place: p, m };
  }
  return best ? best.place : null;
}

module.exports = { list, add, remove, placesOf, nearOf, CHOICE, MAX_PLACES, NEAR_M };
