'use strict';

/**
 * The shared pool of a street and "Works for me" (docs/product/crew-day/README.md). Free, and off.
 *
 *   CREW_DAY_POOL=on         the founder's yes. Anything else: streets work as they did, one chosen offer for each request
 *   CREW_DAY_POOL_AREAS      the cities it is open in, with commas: "Camas, Washougal". Empty: nowhere
 *   CREW_DAY_POOL_CREWS      the business ids that may offer there. Empty: nobody
 *
 *  - It is there only once its table was seen (`ready`). A server whose switch was set too early works as if it were off.
 *  - Homes that want the same work on one street are one pool, whoever asked first. Each says for itself which offers work for it, as many
 *    as suit, one of them its first choice. The one that asked has one voice like everybody, and nobody decides for anybody.
 *  - A yes books nothing, holds nothing and is no promise. When a crew opens its day, each home is asked to confirm for itself: crew, day,
 *    work, total, card and consent. Nothing turns a yes into a reservation.
 *  - The street stays open when a day opens. Who doesn't join stays in the pool with everything it marked.
 *  - A yes counts for the crew only while its home is free for this work (./fits.js: no visit for it) and has a price it
 *    knows. It is never shown as a number: 2+, 5+, 10+, nothing for one home, and never whose it is.
 *  - A yes is kept 60 days from the home's own last tap, and nothing but that tap renews it.
 *  - A yes belongs to one person in one home. Two people of a home each say, star, take back and read their own (`isOf`), and nobody reads the other's as
 *    theirs. As a number the home is one, however many of it said yes.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const interest = require('./interest');
const fits = require('./fits');
const publicly = require('./publicly');
const streetBlocks = require('./streetBlocks');

const { CrewDayError } = rules;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEPT_DAYS = 60;
const SOON_DAYS = 53;
// How long an offer lives here: long enough that a yes is worth giving, and never past the last moment its day could open.
const OFFER_DAYS = { least: 3, usual: 14 };
// A private price comes with its own step; until then such a yes is kept and not counted.
const COUNTED = ['listed'];
const NO_TABLE = ['42P01', 'PGRST205'];
const nowIso = () => new Date().toISOString();
const refuse = (code, message) => new CrewDayError(409, code, message);
const notThere = () => new CrewDayError(404, 'NOT_FOUND', "We couldn't find that offer.");
const listOf = (name) => new Set(String(process.env[name] || '').toLowerCase().split(',').map((one) => one.trim()).filter(Boolean));
const setting = { on: () => require('./switches').on('pool'), areas: () => listOf('CREW_DAY_POOL_AREAS'), crews: () => listOf('CREW_DAY_POOL_CREWS') };

const EACH_TEXT = 'Each home picks what works for it. You don\'t have to decide for your street.';
const FREE_TEXT = 'Saying yes books nothing and holds nothing. When the crew opens its day, you confirm the day, the work and the total yourself.';
const CLOSED_TEXT = 'You can say what works for you. Booking with this crew isn\'t open yet, and nothing is held or promised.';
const CREW_CLOSED_TEXT = 'Homes can say what works for them. Booking with you isn\'t open yet, so you can\'t open this day, and nothing is held or promised.';

// Whether the table is there: null until it was looked for. Once seen it stays; a missing one is looked for again after a minute.
const table = { there: null, at: 0, looking: null };
function look() {
  table.looking ??= (async () => {
    const { error } = await supabaseAdmin.from('CrewDayAcceptance').select('id').limit(1);
    if (!error || NO_TABLE.includes(error.code)) Object.assign(table, { there: !error, at: Date.now() });
    if (error) logger.warn('crewDay.pool_not_there', { error: error.message });
  })().catch((err) => logger.warn('crewDay.pool_not_there', { error: err.message })).finally(() => { table.looking = null; });
  return table.looking;
}
/** Before anything asks whether a street is a pool: routes/crewDays.js. With the switch off it costs nothing. */
async function ready() {
  if (setting.on() && !table.there && (table.there === null || Date.now() - table.at > 60000)) await look();
}
/** What couldn't be read or written. A table that went away is a pool that isn't there, from the next request on. */
function failed(what, error) {
  if (NO_TABLE.includes(error.code)) Object.assign(table, { there: false, at: Date.now() });
  return store.unavailable(what, error);
}
// A server looks as it starts, so its clock and staff's pages know too.
ready();

/** Whether a street's request belongs to a pool. One that asked a certain crew by name never does. */
const isPooled = (request) => setting.on() && table.there === true && request?.kind === 'request' && request.status === 'requested' && !request.business_user_id && !request.fulfilled_by && request.service !== 'other' && setting.areas().has(String(request.city || '').trim().toLowerCase());
const takesPart = (businessUserId) => setting.on() && setting.crews().has(String(businessUserId || '').toLowerCase());

const pointOf = (r) => ({ latitude: Number(r.center_latitude), longitude: Number(r.center_longitude) });
/** Every request of the same pool, this one first. */
async function street(request) {
  if (!isPooled(request)) return [request];
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('status', 'requested').eq('service', request.service).eq('city', request.city)
    // The street itself, however many others ask in this city. What stands for something in a pattern is only a letter here.
    .ilike('street_label', request.street_label.replace(/[\\%_]/g, (one) => `\\${one}`)).is('business_user_id', null).neq('id', request.id).order('created_at').limit(200);
  if (error) throw store.unavailable('pool_street', error);
  return [request, ...(data || []).filter((one) => isPooled(one) && one.street_label.toLowerCase() === request.street_label.toLowerCase() && rules.distanceMeters(pointOf(one), pointOf(request)) <= rules.RADIUS_M.max)];
}

/** This person's homes in a pool: [{ request_id, home_id, address_key, months, fit, latitude, longitude }]. */
async function homesOf(requests, userId) {
  const [rows, keys] = await Promise.all([interest.rowsOf(requests.map((r) => r.id)), interest.keysOf(requests)]);
  return requests.flatMap((r) => [...(String(r.created_by) === String(userId) && r.request_home_id ? [{ request_id: r.id, home_id: r.request_home_id, address_key: keys.get(String(r.id)), months: r.request_months, fit: r.pilot?.fit, ...pointOf(r) }] : []),
    ...(rows.get(String(r.id)) || []).filter((row) => String(row.user_id) === String(userId)).map((row) => ({ request_id: r.id, home_id: row.home_id, address_key: row.address_key, months: row.months, fit: row.fit, latitude: row.latitude, longitude: row.longitude }))]);
}

/** Every yes to these offers that is still kept, by offer id. */
async function yesesTo(offerIds) {
  const map = new Map(offerIds.map((id) => [String(id), []]));
  if (!offerIds.length) return map;
  const { data, error } = await store.inParts(offerIds, 50, (some) => supabaseAdmin.from('CrewDayAcceptance').select('*').in('proposal_id', some).gt('updated_at', new Date(Date.now() - KEPT_DAYS * DAY_MS).toISOString()).order('created_at').limit(1000));
  if (error) throw failed('pool_yeses', error);
  for (const row of data || []) map.get(String(row.proposal_id)).push(row);
  return map;
}

const placeOf = (offer, request) => ({ ...pointOf(request), center_latitude: request.center_latitude, center_longitude: request.center_longitude, radius_m: offer.radius_m, service_date: offer.service_date, service: request.service, price_options: offer.price_options });
/** The first listed price that is for a home like this. */
const priceFor = (offer, home, service) => (offer.price_options || []).find((option) => fits.priced(home.fit, [option], service)) || null;
const reaches = (offer, request, home) => interest.wants(home.months, offer.service_date) && rules.inArea(placeOf(offer, request), home);

const isOf = (row, userId, key) => String(row.user_id) === String(userId) && row.address_key === key;
/** Those of these yeses whose person is still on the street with that home: one can be saved in the very moment its person leaves, and a server can stop there. */
async function onStreet(yeses) {
  if (!yeses.length) return [];
  const requests = await store.daysById(yeses.map((row) => row.request_id));
  const [rows, keys] = await Promise.all([interest.rowsOf([...requests.keys()]), interest.keysOf([...requests.values()])]);
  return yeses.filter((yes) => { const id = String(yes.request_id); const request = requests.get(id); return isPooled(request) && (isOf(yes, request.created_by, keys.get(id)) || (rows.get(id) || []).some((row) => isOf(yes, row.user_id, row.address_key))); });
}

/** What a person reads of their own yes to an offer, or null. */
function mine(row, offer) {
  if (!row) return null;
  const option = (offer.price_options || []).find((one) => one.id === row.option_id);
  return { yes: true, first: row.first_choice, price_state: row.price_state, price_cents: row.price_cents, ...require('./taxAdded').shown(option), option_label: option?.label || null, since: row.updated_at,
    text: row.price_state === 'asked' ? 'You said that this day works. The crew prices homes like yours in private, once its day is open.' : 'You said that this works for you. Nothing is booked.' };
}

/**
 * POST /offers/:id/works { on?, first?, home_id? }: a home's own yes to one offer, its first choice, or its yes taken back. The same tap again renews
 * it. `found`: { offer, request, live } as ./offers.js read them.
 */
/** What an offer costs this home, before it says anything: { cents, label }, or null when the crew prices it. */
function priceForMe(offer, home, service) {
  const option = home && priceFor(offer, home, service);
  return option ? { cents: option.price_cents, label: option.label, ...require('./taxAdded').shown(option) } : null;
}
/** For a crew's form: how long an offer to a street of a pool may last. */
const forOffers = () => ({ days: { ...OFFER_DAYS }, text: `Your offer stands ${OFFER_DAYS.least} to ${OFFER_DAYS.usual} days. Homes say which days work for them, and you open your day yourself.` });
async function works({ offer, request, live }, userId, body = {}) {
  // A page from before the switch went off, or a server without the table.
  if (!isPooled(request)) throw request.status === 'requested' && !request.fulfilled_by ? refuse('NOT_A_POOL', 'Saying what works for you isn\'t there on this street right now, so nothing was kept. Refresh to see how its offers are answered.') : refuse('REQUEST_CLOSED', 'This street isn\'t looking for a crew any more.');
  const homes = await homesOf(await street(request), userId);
  if (!homes.length) throw notThere();
  const home = body.home_id ? homes.find((one) => String(one.home_id) === String(body.home_id)) : homes.find((one) => reaches(offer, request, one)) || homes[0];
  if (!home) throw new CrewDayError(422, 'VALIDATION', 'Pick one of your homes on this street.', { field: 'home_id' });
  const own = (query) => query.eq('user_id', userId).eq('address_key', home.address_key);
  if (body.on === false) {
    const { error } = await own(supabaseAdmin.from('CrewDayAcceptance').delete().eq('proposal_id', offer.id));
    if (error) throw failed('pool_take_back', error);
    return home.request_id;
  }
  if (!live) throw refuse('OFFER_ENDED', 'This offer has ended.');
  if (!reaches(offer, request, home)) throw refuse('NOT_YOUR_HOME', 'This offer doesn\'t reach your home, or isn\'t in a month you asked for.');
  const option = priceFor(offer, home, request.service);
  const { data: before, error: unread } = await own(supabaseAdmin.from('CrewDayAcceptance').select('first_choice').eq('proposal_id', offer.id)).maybeSingle();
  if (unread) throw failed('pool_yes', unread);
  const first = body.first === undefined ? before?.first_choice === true : body.first === true;
  if (first && !before?.first_choice) {
    // One first choice for a home: the one it had gives way.
    const { error } = await own(supabaseAdmin.from('CrewDayAcceptance').update({ first_choice: false }).eq('request_id', home.request_id).eq('first_choice', true));
    if (error) throw failed('pool_first', error);
  }
  const yes = { proposal_id: offer.id, request_id: home.request_id, user_id: userId, home_id: home.home_id, address_key: home.address_key };
  const { error } = await supabaseAdmin.from('CrewDayAcceptance').upsert({ ...yes, first_choice: first, updated_at: nowIso(),
    ...(option ? { option_id: option.id, price_state: 'listed', price_cents: option.price_cents } : { option_id: null, price_state: 'asked', price_cents: null }) }, { onConflict: 'proposal_id,user_id,address_key' });
  if (error?.code === '23505') throw refuse('CHANGED', 'Your choices just changed. Refresh and look again.');
  // Its request, or the offer, was taken back this very moment.
  if (error?.code === '23503') throw notThere();
  if (error) throw failed('pool_yes', error);
  // Leaving takes the person off the street first and their yeses after. So either that finds this one, or this look finds them gone.
  if (!(await onStreet([yes])).length) {
    const { error: kept } = await own(supabaseAdmin.from('CrewDayAcceptance').delete().eq('proposal_id', offer.id).eq('request_id', home.request_id));
    if (kept) throw failed('pool_yes_left', kept);
    throw notThere();
  }
  return home.request_id;
}

/** How many homes an offer really has: free for this work, in reach, with a price they know, and no more than it can take. { homes, text }. */
async function countFor(offer, requests, yeses, room) {
  const request = requests.find((r) => String(r.id) === String(offer.request_id));
  const [rows, keys] = await Promise.all([interest.rowsOf(requests.map((r) => r.id)), interest.keysOf(requests)]);
  const said = yeses.filter((row) => COUNTED.includes(row.price_state));
  // By whoever said it: another person of the home may have other months. The home is one all the same (fits.count goes by address).
  const saidIt = (userId, key) => said.some((yes) => isOf(yes, userId, key));
  const only = (map) => new Map([...map].map(([id, some]) => [id, some.filter((row) => saidIt(row.user_id, row.address_key))]));
  const askedBy = new Map(requests.map((r) => [String(r.id), r.created_by]));
  return fits.count(placeOf(offer, request), { requests, rows: only(rows), keys: new Map([...keys].map(([id, key]) => [id, saidIt(askedBy.get(id), key) ? key : null])), room });
}

/**
 * The yeses that still stand, by offer: without those of homes that have a block with its crew, whoever blocked whom (./streetBlocks.js). The home itself has no such
 * offer from that moment. For everybody else, the crew too, it shows at the fixed times only. Nothing is deleted: without the block the yes counts again.
 */
function standingYeses(yeses, crewOf, blocks, { viewer = null, timezone }) {
  const at = publicly.lastTime(timezone);
  const stands = (row, crew) => { const since = blocks.since(row.user_id, crew); return !since || (String(row.user_id) !== String(viewer) && !publicly.before(since, at)); };
  return new Map([...yeses].map(([id, rows]) => [id, rows.filter((row) => stands(row, crewOf.get(id)))]));
}
/** The same for a crew's own offers, read anew. `zoneOf`: an offer's timezone. */
async function withoutBlocked(yeses, offers, zoneOf) {
  const blocks = await streetBlocks.between([...yeses.values()].flat().map((row) => row.user_id), offers.map((offer) => offer.business_user_id));
  return new Map(offers.flatMap((offer) => { const id = String(offer.id); return [...standingYeses(new Map([[id, yeses.get(id) || []]]), new Map([[id, offer.business_user_id]]), blocks, { timezone: zoneOf(offer) })]; }));
}

/** "Neighbors recommend this": two other homes on, at the fixed times (./publicly.js). */
function neighborsSay(yeses, own, timezone) {
  const at = publicly.lastTime(timezone);
  return new Set(yeses.filter((row) => !own.has(row.address_key) && publicly.before(row.updated_at, at)).map((row) => row.address_key)).size >= publicly.NEIGHBORS;
}

/** What a home had said is gone with it: it left the street, or took its request back. */
async function forget(requestId, userId, homeId = null) {
  await require('./reservations').leftStreet(requestId, userId, homeId);
  let query = supabaseAdmin.from('CrewDayAcceptance').delete().eq('request_id', requestId).eq('user_id', userId);
  if (homeId) query = query.eq('home_id', homeId);
  const { error } = await query;
  // A database from before the table has none of them.
  if (error && !NO_TABLE.includes(error.code)) throw failed('pool_forget', error);
}

/**
 * The clock's run: a yes that wasn't renewed goes after 60 days, also while the switch is off, and its home hears a week before, while the
 * offer still runs.
 */
async function run(now = Date.now()) {
  const at = (days) => new Date(now - days * DAY_MS).toISOString();
  const { count, error } = await supabaseAdmin.from('CrewDayAcceptance').delete({ count: 'exact' }).lte('updated_at', at(KEPT_DAYS));
  // A database from before the table has none of them.
  if (error && NO_TABLE.includes(error.code)) return { yeses_ended: 0, yeses_told: 0 };
  if (error) throw failed('pool_ended', error);
  const result = { yeses_ended: count || 0, yeses_told: 0 };
  if (!setting.on()) return result;
  const { data: soon, error: unread } = await supabaseAdmin.from('CrewDayAcceptance').select('id, request_id, user_id, address_key, updated_at, proposal:proposal_id!inner(id, request_id, business_user_id, service_date, status, expires_at)').eq('proposal.status', 'pending').gt('proposal.expires_at', new Date(now).toISOString()).lte('updated_at', at(SOON_DAYS)).limit(300);
  if (unread) throw failed('pool_soon', unread);
  const blocks = await streetBlocks.between((soon || []).map((row) => row.user_id), (soon || []).map((row) => row.proposal.business_user_id));
  for (const row of (await onStreet(soon || [])).filter((one) => !blocks.has(one.user_id, one.proposal.business_user_id))) {
    const request = await store.getDay(row.proposal.request_id, { kind: 'request' }); // eslint-disable-line no-await-in-loop -- few
    // Once for each yes, by its key.
    if (request && await require('./notices').yesEnding(request, row, new Date(Date.parse(row.updated_at) + KEPT_DAYS * DAY_MS)).catch((err) => { logger.warn('crewDay.yes_ending_untold', { error: err.message }); return false; })) result.yeses_told += 1; // eslint-disable-line no-await-in-loop
  }
  return result;
}

module.exports = { priceFor, setting, ready, isPooled, takesPart, street, homesOf, yesesTo, isOf, onStreet, reaches, priceForMe, forOffers, mine, works, countFor, standingYeses, withoutBlocked, neighborsSay, forget, run, OFFER_DAYS, KEPT_DAYS, EACH_TEXT, FREE_TEXT, CLOSED_TEXT, CREW_CLOSED_TEXT };
