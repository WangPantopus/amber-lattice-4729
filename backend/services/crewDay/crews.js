'use strict';

/**
 * Which local businesses a street's request belongs to, when it names no crew: published ones within 25 miles whose own
 * categories, name, description or catalog say they do this work, or work that goes with it. Read both ways with the same
 * words, so a business that hears about a request also finds it in its Crew Days, and one that joins later finds it too.
 *
 * Between crews that are equal in work, distance and rating, whoever was asked longest ago comes first, then whoever was asked less often: they take turns.
 * Nobody can pay to be told first. A business the asker blocked (or that blocked them), and their own, never sees it.
 */

const { createHash } = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const { blockedUserIds } = require('../blockService');
const parsePostGISPoint = require('../../utils/parsePostGISPoint');
const candidates = require('../dispatch/candidates');
const trades = require('../dispatch/trades');
const rules = require('./rules');
const store = require('./store');

const MILE = 1609.344;
const RADIUS_MILES = candidates.RADIUS_MILES;
// The most crews one request is told to: the ones that say they do exactly this first, then the nearest.
const TOLD_AT_ONCE = 12;

// own: a business that says so does this very work. trades: kinds of work (dispatch/trades.js) whose crews often do it too.
const WORK = {
  gutter_cleaning: { own: /gutter|downspout/i, trades: ['roofing', 'pressure_washing', 'handyman'] },
  leaf_cleanup: { own: /leaf|leaves|yard (work|care|clean)|landscap|lawn/i, trades: ['landscaping', 'gutters'] },
  roof_moss: { own: /moss|roof (clean|wash|treat|care|maint)/i, trades: ['roofing', 'gutters', 'pressure_washing'] },
  holiday_lights: { own: /(holiday|christmas) light|light(s|ing)? (install|hang)/i, trades: ['gutters', 'landscaping', 'handyman'], also: /window (clean|wash)/i },
  window_washing: { own: /window (clean|wash)|(clean|wash)\w* windows/i, trades: ['pressure_washing', 'gutters'], also: /janitor|exterior clean/i },
  pressure_washing: { own: /(pressure|power|soft) ?wash/i, trades: ['gutters'], also: /window (clean|wash)|exterior clean/i },
};

/** 2: it says it does this very work. 1: work that goes with it. 0: neither. */
function fit(service, note, texts) {
  const said = texts.map((text) => String(text || '').replace(/[_-]+/g, ' ')).filter(Boolean);
  const work = WORK[service];
  if (!work) {
    // "Something else": what the note says, when it names a kind of work.
    const kind = trades.classify(note || '', { asked: 'service' }).category;
    return kind !== 'home_other' && trades.businessDoes(kind, said) ? 2 : 0;
  }
  if (said.some((text) => work.own.test(text))) return 2;
  return work.trades.some((key) => trades.businessDoes(key, said)) || (work.also && said.some((text) => work.also.test(text))) ? 1 : 0;
}

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** What each business sells as a service, by name: business id → names. */
async function servicesOf(businessIds) {
  const names = new Map();
  const pages = await Promise.all(chunks(businessIds, 100).map((ids) => supabaseAdmin.from('BusinessCatalogItem').select('business_user_id, name')
    .in('business_user_id', ids).eq('kind', 'service').eq('status', 'active').limit(1000)));
  for (const { data, error } of pages) {
    if (error) throw store.unavailable('crew_services', error);
    for (const row of data || []) names.set(String(row.business_user_id), [...(names.get(String(row.business_user_id)) || []), row.name]);
  }
  return names;
}

const saysOf = (profile, services = []) => [...(profile.categories || []), profile.name, String(profile.description || '').slice(0, 300), ...services];

// How far back a turn is remembered. Whoever wasn't asked since is as one never asked.
const TURNS_DAYS = 90;
/** When each business was last asked about any other street, and how often: business id → { at, times }. */
async function lastAsked(request) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data, created_at').eq('kind', 'request_sent').neq('crew_day_id', request.id)
    .gte('created_at', new Date(Date.now() - TURNS_DAYS * 86400000).toISOString()).order('created_at', { ascending: false }).limit(1000);
  if (error) throw store.unavailable('crew_turns', error);
  const at = new Map();
  for (const row of data || []) for (const id of row.data?.business_user_ids || []) at.set(String(id), { at: at.get(String(id))?.at || new Date(row.created_at).toISOString(), times: (at.get(String(id))?.times || 0) + 1 });
  return at;
}

/** Equal crews take turns. Among those never asked the order differs from street to street, and stays the same for one street. */
async function inTurn(list, equal, request) {
  if (!list.some((crew, i) => i > 0 && equal(list[i - 1], crew) === 0)) return list;
  const at = await lastAsked(request);
  const draw = (crew) => createHash('sha256').update(`${request.id}:${crew.id}`).digest('hex');
  return [...list].sort((a, b) => equal(a, b) || (at.get(a.id)?.at || '').localeCompare(at.get(b.id)?.at || '') || (at.get(a.id)?.times || 0) - (at.get(b.id)?.times || 0) || draw(a).localeCompare(draw(b)));
}

/** The businesses to tell about a request that names none, best first: [{ id, meters }]. */
async function forRequest(request, { limit = TOLD_AT_ONCE } = {}) {
  // By the main place, as placeOf and mayAnswer go by: a crew with only a branch near this street couldn't answer.
  const near = await candidates.nearby({ lat: request.center_latitude, lon: request.center_longitude }, RADIUS_MILES, undefined, { mainOnly: true });
  if (!near.length) return [];
  const ids = near.map((row) => String(row.business_user_id));
  const [blocked, own, services] = await Promise.all([blockedUserIds(request.created_by), candidates.ownBusinesses(request.created_by, ids), servicesOf(ids)]);
  const hidden = new Set([...[...blocked].map((id) => String(id).toLowerCase()), ...own]);
  // Half-mile bands, so the better rated of two that are about as near comes first.
  const order = (a, b) => b.fit - a.fit || Math.round(a.meters / MILE * 2) - Math.round(b.meters / MILE * 2) || b.rating - a.rating;
  const best = (await inTurn(near.map((row) => ({ id: String(row.business_user_id), meters: Number(row.distance_meters) || 0, rating: Number(row.average_rating) || 0,
    fit: hidden.has(String(row.business_user_id).toLowerCase()) ? 0 : fit(request.service, request.request_note, saysOf(row, services.get(String(row.business_user_id)))) }))
    .filter((row) => row.fit > 0).sort(order), order, request)).slice(0, limit);
  // A business that keeps its address private is placed roughly for everyone else; it reads its own real distance.
  const here = { latitude: Number(request.center_latitude), longitude: Number(request.center_longitude) };
  return Promise.all(best.map(async (crew) => {
    const place = await placeOf(crew.id);
    return place ? { ...crew, meters: rules.distanceMeters(place, here) } : crew;
  }));
}

/** Where a business works from; null without a place on the map. */
async function placeOf(businessUserId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('location').eq('business_user_id', businessUserId).eq('is_primary', true).eq('is_active', true)
    .limit(1).maybeSingle();
  if (error) throw store.unavailable('crew_place', error);
  return parsePostGISPoint(data?.location);
}

async function saysItself(businessUserId) {
  const [user, profile, services] = await Promise.all([
    supabaseAdmin.from('User').select('name').eq('id', businessUserId).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('categories, description').eq('business_user_id', businessUserId).maybeSingle(), servicesOf([String(businessUserId)])]);
  for (const result of [user, profile]) if (result.error) throw store.unavailable('crew_says', result.error);
  return saysOf({ ...profile.data, name: user.data?.name }, services.get(String(businessUserId)));
}

/** What keeps a business from hearing about streets: 'place' (none on the map), 'work' (its page names nothing a street asks for), or null. */
async function unheard(businessUserId) {
  if (!await placeOf(businessUserId)) return 'place';
  const says = await saysItself(businessUserId);
  return Object.keys(WORK).some((service) => fit(service, null, says) > 0) ? null : 'work';
}

/** Which of these open requests are this business's to answer: [{ request, meters }], nearest first. */
async function mayAnswer(businessUserId, point, requests) {
  if (!point || !requests.length) return [];
  const says = await saysItself(businessUserId);
  const fits = requests.map((request) => ({ request, meters: rules.distanceMeters(point, { latitude: Number(request.center_latitude), longitude: Number(request.center_longitude) }) }))
    .filter(({ request, meters }) => meters <= RADIUS_MILES * MILE && fit(request.service, request.request_note, says) > 0);
  if (!fits.length) return [];
  const askers = [...new Set(fits.map(({ request }) => request.created_by).filter(Boolean).map(String))];
  const [blocked, team] = await Promise.all([blockedUserIds(businessUserId),
    askers.length ? supabaseAdmin.from('BusinessTeam').select('user_id').eq('business_user_id', businessUserId).eq('is_active', true).in('user_id', askers) : { data: [] }]);
  if (team.error) throw store.unavailable('crew_team', team.error);
  const hidden = new Set([...[...blocked].map(String), ...(team.data || []).map((row) => String(row.user_id)), String(businessUserId)]);
  return fits.filter(({ request }) => request.created_by && !hidden.has(String(request.created_by))).sort((a, b) => a.meters - b.meters);
}

/** Narrows a read of requests to a box that holds everything within reach of a point. */
function inReach(query, point) {
  const lat = (RADIUS_MILES * MILE) / 111000;
  const lon = lat / Math.max(0.2, Math.cos((point.latitude * Math.PI) / 180));
  return query.gte('center_latitude', point.latitude - lat).lte('center_latitude', point.latitude + lat)
    .gte('center_longitude', point.longitude - lon).lte('center_longitude', point.longitude + lon);
}

module.exports = { chunks, fit, forRequest, placeOf, unheard, mayAnswer, inReach, distanceText: (meters) => candidates.distanceOf(meters).text, RADIUS_MILES };
