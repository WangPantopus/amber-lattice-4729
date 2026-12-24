'use strict';

/**
 * When somebody is away, by the travel dates they gave in Mail (VacationHold): the only place that says so. The day they leave counts,
 * the day they are back doesn't. **Nobody else may learn any of this:** what is read here goes to the person alone, and into no log.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { homesOf, zoneOr } = require('../ai/assistantKit');
const { resolveHomeTimezone } = require('../../utils/timezone');
const store = require('./store');
const { MORNING_HOUR } = require('../mailDelivery');

const day = (value) => String(value).slice(0, 10);

/** A home with its name and its clock, or null: { id, name, zone }. */
async function homeWithZone(id) {
  if (!id) return null;
  const { data, error } = await supabaseAdmin.from('Home').select('id, name, address, city, state, location, map_center_lat, map_center_lng').eq('id', id).maybeSingle();
  if (error) throw new Error(`Home read failed: ${error.message}`);
  return data ? { id: data.id, name: data.name || String(data.address || '').split(',')[0] || 'Home', zone: zoneOr(resolveHomeTimezone(data, null)) } : null;
}

/**
 * The trip the page is about: the one they are on, else the next; null without dates, or for a home they have left.
 * { id, hold_id, home, zone, now, first, back, mail_until, state }, `first` and `back` being the starts of those days at home, and
 * `mail_until` the day their letters come: a later one when the next trip begins as this one ends (services/mailVacation.js).
 */
async function tripOf(userId, at = new Date()) {
  // Also one that Mail has just closed by the person's own clock, which may be far ahead of the home's.
  const { data: holds, error } = await supabaseAdmin.from('VacationHold').select('id, home_id, start_date, end_date').eq('user_id', userId)
    .in('status', ['scheduled', 'active', 'completed']).gte('end_date', new Date(at.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)).order('start_date').order('id').limit(50);
  if (error) throw new Error(`Travel dates read failed: ${error.message}`);
  if (!holds.length) return null;
  const { homes } = await homesOf(userId, { orThrow: true });
  const mine = new Set(homes.map((home) => home.id));
  const here = holds.filter((hold) => mine.has(hold.home_id));
  const homeOf = new Map(await Promise.all([...new Set(here.map((hold) => hold.home_id))].map(async (id) => [id, await homeWithZone(id)])));
  // By the clock of the home, wherever the person's own clock is.
  const trips = here.filter((hold) => homeOf.get(hold.home_id)).map((hold) => {
    const home = homeOf.get(hold.home_id);
    const start = (value) => DateTime.fromISO(day(value), { zone: home.zone });
    return { hold, home, now: DateTime.fromJSDate(at, { zone: home.zone }), first: start(hold.start_date), back: start(hold.end_date) };
  }).filter(({ now, back }) => now < back.set({ hour: MORNING_HOUR }));
  const chosen = trips.find(({ now, first }) => first <= now) || trips[0];
  if (!chosen) return null;
  const { hold, home, now, first, back } = chosen;
  let until = day(hold.end_date);
  for (const next of holds) if (day(next.start_date) <= until && day(next.end_date) > until) until = day(next.end_date);
  return {
    id: store.recordId(userId, hold.id), hold_id: hold.id, home, zone: home.zone, now, first, back, state: now < first ? 'ahead' : 'away',
    mail_until: DateTime.fromISO(until, { zone: home.zone }),
  };
}

/** Whether this person is away from this home on this local day. */
async function awayOn(userId, homeId, isoDate) {
  const { data, error } = await supabaseAdmin.from('VacationHold').select('id').eq('user_id', userId).eq('home_id', homeId).in('status', ['scheduled', 'active'])
    .lte('start_date', isoDate).gt('end_date', isoDate).limit(1);
  if (error) throw new Error(`Travel dates read failed: ${error.message}`);
  return data.length > 0;
}

/**
 * How the trips of these records stand: record id → { over, since, canceled }. `since` (ms): when they came back, or when the
 * cancellation was seen; null for one that nobody has seen yet.
 */
async function endsOf(records) {
  const ids = [...new Set(records.map((record) => record.subject?.id).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('VacationHold').select('id, home_id, end_date, status').in('id', ids);
  if (error) throw new Error(`Travel dates read failed: ${error.message}`);
  const holds = new Map((data || []).map((hold) => [hold.id, hold]));
  const zones = new Map(await Promise.all([...new Set((data || []).map((hold) => hold.home_id))].map(async (id) => [id, (await homeWithZone(id))?.zone])));
  return new Map(records.map((record) => {
    const hold = holds.get(record.subject?.id);
    if (!hold || hold.status === 'cancelled') return [record.id, { over: true, canceled: true, since: Date.parse(record.outcome.over_at) || null }];
    // The morning their letters come (services/mailVacation.js).
    const since = DateTime.fromISO(day(hold.end_date), { zone: zoneOr(zones.get(hold.home_id)) }).set({ hour: MORNING_HOUR }).toMillis();
    return [record.id, { over: since <= Date.now(), canceled: false, since }];
  }));
}

module.exports = { homeWithZone, tripOf, awayOn, endsOf };
