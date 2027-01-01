'use strict';

/**
 * "What it usually costs here" (docs/product/crew-day/README.md, D33): a range for one kind of work and home, for a resident who thinks about asking. No quote, no page of prices:
 * a home reads its real price before it chooses.
 *
 * Which prices count:
 *  - What crews showed to everybody and no more: listed prices of Crew Days that people could find and that opened in the sixty days before the week began. Never an offer,
 *    a private quote, a template, a draft or a day by link only, and none of a day that was called off.
 *  - Of published crews whose documents Pantopus has checked, near here. A crew that withdraws is gone from the next week's range.
 *  - Comparable ones: for just this kind of home, and otherwise for a usual one. Without the tax inside them and without add-ons. One price for each crew, of its newest day.
 *  - Of crews that are independent of each other: two with anybody in common, or the same phone, are one.
 *
 * It names no crew and no crew's price, which is less than anonymity: with three crews each end is within forty dollars of a listed price, that is public on its day. So:
 *  - Three at least, said as "at least 3", "at least 5" or "at least 10".
 *  - Both ends always go past the price, to the next twenty dollars, with forty between them at least.
 *  - The same for a whole square of about seven miles, worked out once for each week, Monday at nine, and fixed until the next.
 *  - Whoever is on the team of a crew that does this work reads what everybody reads where there are too few. No page ever says why, or how many are missing.
 *
 * It is kept as an event for staff: two rounded numbers and the band, no crew, no price, no home. It stands in no timeline, export or link (./store.js, eventsFor), and at a
 * day that opened once: a draft can be deleted, and its events with it, and a second range in the same week would tell what changed. Only what is kept is ever said.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const crews = require('./crews');
const fits = require('./fits');
const rules = require('./rules');
const scopes = require('./scopes');
const store = require('./store');

const { CrewDayError } = rules;
const KIND = 'usual_price';
const LEAST = 3;
const STEP = 2000;
const NARROWEST = 4000;
const DAYS_BACK = 60;
const [CELL_LAT, CELL_LNG] = [0.1, 0.14];
const BANDS = [10, 5, 3];
// The one question that tells the kinds of home apart, and its smallest answer.
const BY = { gutter_cleaning: ['stories', 1], roof_moss: ['stories', 1], window_washing: ['stories', 1], holiday_lights: ['stories', 1], pressure_washing: ['size', 'to_600'], leaf_cleanup: ['volume', 'to_5'] };
const STORIES = { 1: 'one-story homes', 2: 'two-story homes', 3: 'homes with three stories or more' };
const PENDING = { usual: null, pending: { title: 'Prices pending', text: 'Not enough recent prices near you yet. You\'ll see real ones before you choose.' } };

const dollars = (cents) => `$${(cents / 100).toLocaleString('en-US')}`;
const kindText = (service, key, value) => (key === 'stories' ? STORIES[value] : key === 'size' ? `driveways ${scopes.words(service, key, value)}` : scopes.words(service, key, value));

/** The square a home is in, and its middle. */
function squareOf({ latitude, longitude }) {
  const [row, column] = [Math.floor(latitude / CELL_LAT), Math.floor(longitude / CELL_LNG)];
  return { key: `${row}:${column}`, latitude: (row + 0.5) * CELL_LAT, longitude: (column + 0.5) * CELL_LNG };
}
/** The Monday whose range stands now there, and the moment it is of. */
function weekOf(square, now = DateTime.now()) {
  const here = now.setZone(rules.timezoneFor(square.latitude, square.longitude));
  const monday = here.startOf('week').set({ hour: 9 });
  const from = here < monday ? monday.minus({ weeks: 1 }) : monday;
  return { date: from.toISODate(), from };
}

/** Pure. Both ends past the prices, on steps of twenty dollars: { low_cents, high_cents }, or null where that would begin at nothing. */
function around(prices) {
  let low = (Math.ceil(Math.min(...prices) / STEP) - 1) * STEP;
  const high = (Math.floor(Math.max(...prices) / STEP) + 1) * STEP;
  if (high - low < NARROWEST) low -= STEP;
  return low > 0 ? { low_cents: low, high_cents: high } : null;
}

/** What a day asks for just this kind of home, before tax, or null. */
function priceOf(day, [key, value]) {
  const usual = (option) => Object.entries(fits.takesOf(option, day.service) || {}).every(([other, values]) => other === key || scopes.usual(day.service, other).some((one) => values.includes(one)));
  const mine = (day.price_options || []).filter((option) => !option.needs_look && option.price_cents > 0 && JSON.stringify(fits.takesOf(option, day.service)?.[key]) === JSON.stringify([value]) && usual(option)).map((option) => option.price_cents - rules.taxInside(option.price_cents, day.tax_rate_bp));
  return mine.length ? Math.min(...mine) : null;
}

/** Crews that share anybody, or a phone, are one: business id → the name of its group. */
async function groupsOf(ids) {
  const [teams, profiles] = await Promise.all([
    store.inParts(ids, 50, (some) => supabaseAdmin.from('BusinessTeam').select('business_user_id, user_id').in('business_user_id', some).eq('is_active', true).limit(1000)),
    store.inParts(ids, 100, (some) => supabaseAdmin.from('BusinessProfile').select('business_user_id, public_phone').in('business_user_id', some))]);
  if (teams.error || profiles.error) throw store.unavailable('price_groups', teams.error || profiles.error);
  const group = new Map(ids.map((id) => [id, id]));
  const root = (id) => { let at = id; while (group.get(at) !== at) at = group.get(at); return at; };
  const seen = new Map();
  const phone = (text) => String(text || '').replace(/\D/g, '').slice(-10);
  for (const [mark, id] of [...teams.data.map((t) => [`person ${t.user_id}`, String(t.business_user_id)]), ...profiles.data.filter((p) => phone(p.public_phone)).map((p) => [`phone ${phone(p.public_phone)}`, String(p.business_user_id)])]) {
    if (seen.has(mark)) group.set(root(id), root(seen.get(mark))); else seen.set(mark, id);
  }
  return new Map(ids.map((id) => [id, root(id)]));
}

/** This week's range for the square, worked out: { low_cents, high_cents, band } or { none: true }. */
async function workOut(service, by, square, from) {
  const rows = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDay').select('id, business_user_id, service, price_options, tax_rate_bp, submitted_at, center_latitude, center_longitude').eq('kind', 'offer').eq('service', service).eq('discoverable', true)
    .in('status', ['open', 'in_progress', 'done']).gte('submitted_at', from.minus({ days: DAYS_BACK }).toUTC().toISO()).lt('submitted_at', from.toUTC().toISO())
    .gte('center_latitude', square.latitude - 0.6).lte('center_latitude', square.latitude + 0.6), KIND);
  const near = rows.filter((day) => rules.distanceMeters({ latitude: day.center_latitude, longitude: day.center_longitude }, square) <= crews.RADIUS_MILES * 1609.344)
    .map((day) => ({ id: String(day.business_user_id), at: Date.parse(day.submitted_at), cents: priceOf(day, by) })).filter((one) => one.cents > 0).sort((a, b) => b.at - a.at);
  const facts = await store.crewFacts(near.map((one) => one.id));
  const standing = near.filter(({ id }) => facts.get(id)?.published && facts.get(id)?.verified);
  if (!standing.length) return { none: true };
  const groups = await groupsOf([...new Set(standing.map((one) => one.id))]);
  const newest = new Map();
  for (const one of standing) if (!newest.has(groups.get(one.id))) newest.set(groups.get(one.id), one.cents);
  const range = newest.size >= LEAST ? around([...newest.values()]) : null;
  return range ? { ...range, band: BANDS.find((n) => newest.size >= n) } : { none: true };
}

const idOf = (...parts) => { const h = crypto.createHash('sha256').update([KIND, ...parts].join('|')).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
/** The range that is fixed for this week. Whoever asks first works it out; of any number of servers at once one is written, and all read that one. */
async function fixed(service, by, square, week) {
  const id = idOf(service, ...by, square.key, week.date);
  const read = async () => { const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('id', id).maybeSingle(); if (error) throw store.unavailable(KIND, error); return data?.data || null; };
  const kept = await read();
  if (kept) return kept;
  // An event needs a day to stand at: the oldest that ever opened, whoever's it is. It says nothing about it, and such a day is never deleted or a draft again.
  const { data: day, error } = await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').not('status', 'in', `(${rules.NOT_OPENED.join(',')})`).order('created_at').order('id').limit(1).maybeSingle();
  if (error) throw store.unavailable(KIND, error);
  if (!day) return { none: true };
  const data = { service, kind: by, square: square.key, week: week.date, ...await workOut(service, by, square, week.from) };
  const { error: unsaved } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id, crew_day_id: day.id, actor_role: 'system', kind: KIND, visible_to: 'operator', data }], { onConflict: 'id', ignoreDuplicates: true });
  if (unsaved) throw store.unavailable(KIND, unsaved);
  return await read() || { none: true };
}

/** Whether this person is on the team of a crew that does this work: it could tell the others' prices from its own. */
async function doesThisWork(userId, service) {
  const teams = await require('./clock').everyRow(() => supabaseAdmin.from('BusinessTeam').select('id, business_user_id').eq('user_id', userId).eq('is_active', true), 'price_reader');
  const ids = [...new Set([String(userId), ...teams.map((t) => String(t.business_user_id))])];
  const [days, profiles] = await Promise.all([store.inParts(ids, 100, (some) => supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').eq('service', service).in('business_user_id', some).limit(1)),
    store.inParts(ids, 100, (some) => supabaseAdmin.from('BusinessProfile').select('business_user_id, categories, description').in('business_user_id', some))]);
  if (days.error || profiles.error) throw store.unavailable('price_reader', days.error || profiles.error);
  return days.data.length > 0 || profiles.data.some((p) => crews.fit(service, null, [...(p.categories || []), String(p.description || '').slice(0, 300)]) > 0);
}

/** POST /prices { service, home_id, fit? }: { usual, pending }, one of the two. Whatever is missing reads the same. */
async function usual(userId, body = {}) {
  const { service, fit } = body;
  if (!rules.SERVICE_KEYS.includes(service)) throw new CrewDayError(422, 'VALIDATION', 'Pick a service.', { field: 'service' });
  const [key, smallest] = BY[service] || [];
  const said = fit && typeof fit === 'object' && !Array.isArray(fit) ? fit : {};
  // "Not sure", and gutter guards, are priced in private.
  if (!key || said[key] === null || said.guards === true || said.guards === null) return PENDING;
  const value = said[key] === undefined ? smallest : said[key];
  if (!(key === 'stories' ? [1, 2, 3].includes(value) : scopes.isAnswer(service, key, value))) throw new CrewDayError(422, 'VALIDATION', 'Pick one of the answers.', { field: `fit.${key}` });
  const home = (await store.myHomes(userId)).find((one) => one.point && String(one.id) === String(body.home_id));
  if (!home || await doesThisWork(userId, service)) return PENDING;
  const square = squareOf(home.point);
  const week = weekOf(square);
  const range = await fixed(service, [key, value], square, week);
  if (range.none) return PENDING;
  return { usual: { low_cents: range.low_cents, high_cents: range.high_cents, text: `${dollars(range.low_cents)} to ${dollars(range.high_cents)}`, for_text: `before tax, ${kindText(service, key, value)}`,
    from_text: `From at least ${range.band} local crews' prices, week of ${week.from.toFormat('LLL d, yyyy')}. Each crew sets its own.`, week: week.date }, pending: null };
}

module.exports = { KIND, squareOf, weekOf, around, priceOf, usual };
