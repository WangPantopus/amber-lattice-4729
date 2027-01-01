'use strict';

/**
 * "Count me in": homes near a street's request that want the same work (docs/product/crew-day/README.md). It books nothing,
 * holds nothing and charges nothing, and can be taken back any time.
 *
 *  - Neighbors see a request only when its household said they may, within 400 meters, and never who asked, which house, or
 *    its note. One home shows no number; then 2+, 5+ and 10+.
 *  - Homes are counted by address: two residents of one home are one home, and neither is told that the other joined.
 *  - An offer can be recommended by a home that joined. That chooses nothing for anyone.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const scopes = require('./scopes');

const publicly = require('./publicly');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const notHere = () => new CrewDayError(404, 'NOT_FOUND', "This request isn't open to neighbors.");
const NEAR_M = 400;
const MONTHS_AHEAD = 6;

const pointOf = (row) => ({ latitude: Number(row.center_latitude ?? row.latitude), longitude: Number(row.center_longitude ?? row.longitude) });
const labelOf = (service) => (rules.SERVICES[service] || rules.SERVICES.other).label;
const openToNeighbors = (request) => request?.pilot?.neighbors === true && request.service !== 'other' && !request.business_user_id;

/** 10, 5, 2 or 1: how many homes are ever said, to a neighbor or a crew. */
const band = (homes) => [10, 5, 2].find((n) => homes >= n) || 1;
/** "5+ homes", or null for one home alone. */
const bandText = (homes) => (homes >= 2 ? `${band(homes)}+ homes` : null);
const monthsText = (months) => ((months || []).includes('any') || !months?.length ? 'any month' : months.map((month) => rules.formatMonth(month).split(' ')[0]).join(', '));

/** The months a home asked for: up to six from this one, or ['any']. */
function monthsFrom(value, timezone, fallback = ['any']) {
  const months = Array.isArray(value) && value.length ? [...new Set(value.map(String))] : fallback;
  if (months.length === 1 && months[0] === 'any') return months;
  const first = DateTime.now().setZone(timezone).startOf('month');
  const allowed = new Set(Array.from({ length: MONTHS_AHEAD }, (_, i) => first.plus({ months: i }).toFormat('yyyy-LL')));
  if (!months.every((month) => allowed.has(month))) throw invalid('Pick months in the next six, or any time.', 'months');
  return months.sort();
}

// The work whose price a home's height, or its gutter guards, changes. Asked of no other, and never read out for another.
const ASKED = { stories: ['gutter_cleaning', 'roof_moss', 'window_washing', 'holiday_lights'], guards: ['gutter_cleaning'] };
const asks = (service, key) => ASKED[key].includes(service);

/**
 * What helps a crew tell which visits go together: the days, and the answers to the questions of this kind of work (scopes).
 * "Not sure" is kept as null: that home gets a private price. What isn't sent keeps the answer it had (`before`).
 */
function fitFrom(value, service, before = {}) {
  if (value == null) return before || {};
  const said = (key, none) => (value[key] !== undefined ? value[key] : before?.[key] ?? none);
  const [stories, guards, days] = [said('stories', null), said('guards', null), said('days', 'any')];
  if (![null, 1, 2, 3].includes(stories)) throw invalid('Say how many stories, or that you\'re not sure.', 'fit.stories');
  if (![null, true, false].includes(guards)) throw invalid('Say whether there are gutter guards, or that you\'re not sure.', 'fit.guards');
  if (!['any', 'weekday', 'weekend'].includes(days)) throw invalid('Pick any day, weekdays or weekends.', 'fit.days');
  const answers = {};
  for (const { key, ask } of scopes.questions(service).filter((one) => !['stories', 'guards'].includes(one.key))) {
    const answer = said(key);
    if (answer === undefined) continue;
    if (!scopes.isAnswer(service, key, answer)) throw invalid(`Answer "${ask}", or say that you're not sure.`, `fit.${key}`);
    answers[key] = answer;
  }
  return { stories: asks(service, 'stories') ? stories : null, guards: asks(service, 'guards') ? guards : null, days, ...answers };
}

const STORIES = { 1: 'one story', 2: 'two stories', 3: 'three stories' };
/**
 * What the homes of a street said about themselves, for a crew: together and without a number of homes, so nobody is told
 * apart. Null when nobody said anything.
 */
function fitText(fits, service) {
  const said = fits.filter((fit) => fit && Object.keys(fit).length);
  const stories = asks(service, 'stories') ? [...new Set(said.map((fit) => fit.stories).filter(Boolean))].sort() : [];
  const guards = !asks(service, 'guards') ? [] : [...new Set(said.map((fit) => fit.guards).filter((one) => one !== null && one !== undefined))];
  const days = [...new Set(said.map((fit) => fit.days || 'any'))];
  const parts = [
    stories.map((n) => STORIES[n]).join(' and '),
    guards.length === 2 ? 'gutter guards on some' : guards.length ? (guards[0] ? 'gutter guards' : 'no gutter guards') : '',
    ...scopes.together(service, said, ['stories', 'guards']),
    days.length === 1 && days[0] !== 'any' ? { weekday: 'weekdays suit them', weekend: 'weekends suit them' }[days[0]] : '',
  ].filter(Boolean).join(', ');
  return parts ? `${parts[0].toUpperCase()}${parts.slice(1)}` : null;
}

// ── Counting homes ─────────────────────────────────────────────

/** Interest rows by request id, oldest first. */
async function rowsOf(requestIds) {
  const map = new Map(requestIds.map((id) => [String(id), []]));
  for (let i = 0; i < requestIds.length; i += 100) {
    // eslint-disable-next-line no-await-in-loop -- a page or two
    const { data, error } = await supabaseAdmin.from('CrewDayInterest').select('*').in('request_id', requestIds.slice(i, i + 100)).order('created_at').limit(1000);
    if (error) throw store.unavailable('interest', error);
    for (const row of data) map.get(String(row.request_id)).push(row);
  }
  return map;
}

/** The address of each request's own home, as the key homes are counted by. */
async function keysOf(requests) {
  const ids = [...new Set(requests.map((r) => r.request_home_id).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('Home').select('id, address, address2, city, zipcode').in('id', ids);
  if (error) throw store.unavailable('interest_homes', error);
  const keyOf = new Map(data.map((home) => [String(home.id), rules.addressKey(homeAddress(home))]));
  return new Map(requests.map((r) => [String(r.id), keyOf.get(String(r.request_home_id)) || `home:${r.request_home_id || r.id}`]));
}
const homeAddress = (home) => ({ line: home.address2 ? `${home.address}, ${home.address2}` : home.address, city: home.city, zip: home.zipcode });

/** Every home behind these requests, told apart by address. */
function homesOf(requests, rows, keys) {
  return new Set(requests.flatMap((r) => [keys.get(String(r.id)), ...(rows.get(String(r.id)) || []).map((row) => row.address_key)]));
}
async function countFor(request) {
  const [rows, keys] = await Promise.all([rowsOf([request.id]), keysOf([request])]);
  return homesOf([request], rows, keys).size;
}

// ── A neighbor ─────────────────────────────────────────────────

const homeReaches = (home, request) => home.point && rules.distanceMeters(home.point, pointOf(request)) <= NEAR_M;

/** The request, for someone with a home near it. The same answer whether it doesn't exist, is closed, or isn't theirs to see. */
async function forNeighbor(requestId, userId) {
  const request = await store.getDay(requestId, { kind: 'request' });
  if (!request || request.status !== 'requested' || !openToNeighbors(request) || String(request.created_by) === String(userId)) throw notHere();
  if (request.created_by && await blockService.isBlocked(userId, request.created_by)) throw notHere();
  const homes = (await store.myHomes(userId)).filter((home) => homeReaches(home, request));
  if (!homes.length) throw notHere();
  return { request, homes };
}

/** Who had joined at the last of the fixed times (./publicly.js), so that a number never moves the moment somebody joins. */
const seenRows = (request, rows) => new Map([...rows].map(([id, some]) => [id, some.filter((row) => publicly.before(row.created_at, publicly.lastTime(request.timezone)))]));

/** One request as a neighbor reads it: the work, roughly where and when, and how many homes as a band. */
function nearbyCard(request, homeCount, myRows, homes) {
  const work = labelOf(request.service).toLowerCase();
  const said = bandText(homeCount);
  return {
    id: request.id, service: request.service, service_label: labelOf(request.service), area_text: `${request.street_label}, ${request.city}`,
    title: said ? `${labelOf(request.service)} near ${request.street_label}` : `Interested in ${work} near ${request.street_label}?`,
    line: said ? `${said} nearby are interested in ${monthsText(request.request_months)}.` : 'Join to hear when a crew can come.',
    homes_text: said, months: request.request_months || ['any'], joined: myRows.length > 0,
    my_homes: homes.map((home) => ({ id: home.id, line: home.line, joined: myRows.some((row) => String(row.home_id) === String(home.id)) })),
    joined_text: myRows.length ? 'You\'re in. Nothing is booked. We\'ll tell you when a crew answers.' : null,
  };
}

/** GET /nearby-requests: what homes near this person's own want, and may be shown. Passive: nobody is sent this. */
async function nearby(userId) {
  const homes = (await store.myHomes(userId)).filter((home) => home.point);
  if (!homes.length) return [];
  const pad = 0.02;
  const lats = homes.map((h) => h.point.latitude); const lngs = homes.map((h) => h.point.longitude);
  const [{ data, error }, hidden, blocked] = await Promise.all([
    supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').is('business_user_id', null).eq('pilot->>neighbors', 'true').neq('service', 'other')
      .gte('center_latitude', Math.min(...lats) - pad).lte('center_latitude', Math.max(...lats) + pad).gte('center_longitude', Math.min(...lngs) - pad).lte('center_longitude', Math.max(...lngs) + pad)
      .order('created_at', { ascending: false }).limit(300),
    supabaseAdmin.from('CrewDayEvent').select('crew_day_id').eq('kind', 'interest_dismissed').eq('actor_user_id', userId).limit(500),
    blockService.blockedUserIds(userId)]);
  if (error || hidden.error) throw store.unavailable('nearby_requests', error || hidden.error);
  const dismissed = new Set(hidden.data.map((e) => String(e.crew_day_id)));
  const near = data.filter((r) => String(r.created_by) !== String(userId) && !blocked.has(String(r.created_by)) && !dismissed.has(String(r.id)) && homes.some((home) => homeReaches(home, r)));
  const [rows, keys] = await Promise.all([rowsOf(near.map((r) => r.id)), keysOf(near)]);
  return near.slice(0, 20).map((r) => nearbyCard(r, homesOf([r], seenRows(r, rows), keys).size, rows.get(String(r.id)).filter((row) => String(row.user_id) === String(userId)), homes.filter((home) => homeReaches(home, r))));
}

/** GET /requests/:id/nearby: one of them, also from a link its household shared. */
async function read(requestId, userId) {
  const { request, homes } = await forNeighbor(requestId, userId);
  const [rows, keys] = await Promise.all([rowsOf([request.id]), keysOf([request])]);
  return nearbyCard(request, homesOf([request], seenRows(request, rows), keys).size, rows.get(String(request.id)).filter((row) => String(row.user_id) === String(userId)), homes);
}

/** POST /requests/:id/interest { home_id?, months?, fit? }: "Count me in", for one home; again changes what it said. */
async function join(requestId, userId, body = {}) {
  const { request, homes } = await forNeighbor(requestId, userId);
  const home = body.home_id ? homes.find((h) => String(h.id) === String(body.home_id)) : homes[0];
  if (!home) throw invalid('Pick one of your homes near this street.', 'home_id');
  const key = rules.addressKey(home);
  const [before, rows] = await Promise.all([countFor(request), rowsOf([request.id])]);
  const mine = rows.get(String(request.id)).find((row) => String(row.user_id) === String(userId) && row.address_key === key);
  const fit = fitFrom(body.fit, request.service, mine?.fit);
  if (mine) await require('./reservations').mustStillFit(request.service, key, userId, fit);
  const { error } = await supabaseAdmin.from('CrewDayInterest').upsert({ request_id: request.id, user_id: userId, home_id: home.id, address_key: key,
    latitude: home.point.latitude, longitude: home.point.longitude, months: monthsFrom(body.months, request.timezone, request.request_months || ['any']), fit, updated_at: new Date().toISOString() },
  { onConflict: 'request_id,user_id,address_key' });
  if (error) throw store.unavailable('interest_join', error);
  // The second home makes it a street: crews hear once.
  if (before < 2 && await countFor(request) >= 2) await require('./requests').secondHome(request).catch(() => {});
  return read(requestId, userId);
}

/** DELETE /requests/:id/interest { home_id? }: out again, for one home or all of theirs. Always answers the same. */
async function leave(requestId, userId, homeId = null) {
  if (!/^[0-9a-f-]{36}$/i.test(String(requestId || ''))) return { left: true };
  let query = supabaseAdmin.from('CrewDayInterest').delete().eq('request_id', requestId).eq('user_id', userId);
  if (homeId) query = query.eq('home_id', homeId);
  const { error } = await query;
  if (error) throw store.unavailable('interest_leave', error);
  await require('./pool').forget(requestId, userId, homeId);
  return { left: true };
}

/** POST /requests/:id/not-interested: hidden from this person for good. */
async function dismiss(requestId, userId) {
  const { request } = await forNeighbor(requestId, userId);
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'household', kind: 'interest_dismissed', visibleTo: 'operator' });
  return { dismissed: true };
}

const wants = (months, serviceDate) => (months || ['any']).some((month) => month === 'any' || month === String(serviceDate).slice(0, 7));
/** Whether a day or an offer reaches a home that joined, in a month it asked for. */
const suits = (row, place) => rules.inArea(place, row) && wants(row.months, place.service_date);

module.exports = { STORIES, asks, fitText, NEAR_M, openToNeighbors, band, bandText, monthsText, monthsFrom, fitFrom, rowsOf, keysOf, homesOf, seenRows, countFor, nearby, read, join, leave, dismiss, wants, suits };
