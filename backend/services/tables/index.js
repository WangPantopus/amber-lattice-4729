'use strict';

/**
 * Asking a café on Pantopus for a table (docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 6). Behind the switch
 * `table_requests`, read for the person who asks, never for the café. Off, nobody can ask for a new one; what is open goes on.
 *
 * Nothing is sent before a tap, asking binds nobody, and no money moves. "Held" only once the café has pressed a button that says
 * so, with an end. The sheet and the request are checked by the same rules, and again when it is sent.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { INTENT_TO_TYPE } = require('../../utils/businessConstants');
const { namesAgree } = require('../../utils/businessTieRule');
const { groupOf } = require('../businessCatalog/groups');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
const { placeName } = require('../businessCommerce/soldAt');
const settingsOf = require('../businessCommerce/settings');
const shared = require('../businessMoney/shared');
const { loadBusinessHours, openWindows, locationZone } = require('../scheduling/businessHours');
const { holidayOn } = require('../plans/listedHours');
const planService = require('../plans/planService');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { knownZoneFor, iso } = require('../ai/plainTimes');
const { clip } = require('../ai/assistantKit');
const { metersBetween } = require('../ideas/where');
const { within } = require('../ideas/words');
const store = require('./store');
const words = require('./words');

const { KIND, ACTIVE, HELD, DAY_MS, isOn, stateAt, ranOut, move } = store;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FOOD_GROUPS = new Set(['food_drink', 'coffee']);
const NOT_VISITED = new Set([INTENT_TO_TYPE.HOME_BASED_PRIVATE, INTENT_TO_TYPE.SERVICE_AREA_ONLY, INTENT_TO_TYPE.MAILING_ONLY]);
const PEOPLE = { least: 2, most: 20 };
const AHEAD = { least: 4 * HOUR_MS, most: 30 * DAY_MS };
const TO_ANSWER_MS = 2 * DAY_MS;
// A café needs this much opening time to see a request, and nobody holds a table for less.
const LEAST_OPEN_MS = HOUR_MS;
const LEAST_HOLD_MS = HOUR_MS;
const REMIND_MS = HOUR_MS;
const MOST = { waiting: 3, aDay: 5, atOneCafe: 20 };
const STEP_MS = 15 * MINUTE_MS;
const SAME_PLACE_M = 120;
// What a request may still have to do after it was made: the job looks from a minute later, when nobody is at it any more.
const UNFINISHED_MS = { from: MINUTE_MS, to: 15 * MINUTE_MS };
// A plan's page doesn't wait longer for the row about its table.
const ROW_MS = 1500;
const PERMISSIONS = ['orders.manage', 'bookings.manage'];

const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const cant = (message) => fail(409, 'CANT_ASK_NOW', message);
const invalid = (message = 'This request could not be read.') => fail(400, 'INVALID_REQUEST', message);
const notFound = () => fail(404, 'NOT_FOUND', "We couldn't find that request.");
const floorTo = (ms, step) => Math.floor(ms / step) * step;

// ─── The café ──────────────────────────────────────────────────────────────

/** A café with the places people come to: { id, name, food, off, published, locations: [{ id, name, zone, … }] }, or null. */
async function cafeOf(businessId) {
  const [user, profile, locations] = await Promise.all([
    store.read(supabaseAdmin.from('User').select('id, name, username, account_type').eq('id', businessId).limit(1)),
    store.read(supabaseAdmin.from('BusinessProfile').select('business_user_id, categories, is_published, commerce_settings').eq('business_user_id', businessId).limit(1)),
    store.read(supabaseAdmin.from('BusinessLocation').select(PUBLIC_LOCATION_COLUMNS).eq('business_user_id', businessId).eq('is_active', true).limit(500)),
  ]);
  if (!user[0] || user[0].account_type !== 'business' || !profile[0]) return null;
  const open = locations.filter((row) => !NOT_VISITED.has(row.location_type)).map((row) => ({ row, pub: toPublicBusinessLocation(row) })).filter(({ pub }) => pub.address);
  const name = (user[0].name || user[0].username || 'This place').trim();
  return {
    id: user[0].id, name, published: profile[0].is_published === true, food: [].concat(profile[0].categories || []).some((one) => FOOD_GROUPS.has(groupOf([one]))),
    off: settingsOf.resolve(profile[0].commerce_settings).table_requests_off === true,
    locations: open.map(({ row, pub }) => ({ id: row.id, name: open.length > 1 ? placeName(pub) : name, zone: locationZone(row), main: row.is_primary, point: pub.location, city: pub.city })),
  };
}

/** The times it is open in [from, to), by its own hours; a holiday counts only when it set hours for that day. */
function openTimes(hours, from, to) {
  // From the day before: the hours after midnight belong to the day they began on, and so does its holiday.
  return openWindows(hours, from - DAY_MS, to).filter(({ start }) => {
    const day = DateTime.fromMillis(start, { zone: hours.timezone });
    const special = hours.special.get(day.toISODate());
    return !(holidayOn(day)?.everyone && !(special && special.open_time && special.close_time));
  }).map(({ start, end }) => ({ start: Math.max(start, from), end })).filter(({ start, end }) => end > start);
}

/** A time that ends at midnight reads as the day after, so it ends a quarter of an hour before. */
const beforeMidnight = (ms, zone) => (+DateTime.fromMillis(ms, { zone }).startOf('day') === ms ? ms - STEP_MS : ms);

/**
 * Until when the café may answer: two days from now or a day before the table, whichever comes first; for a table sooner than
 * that, half the time that is left. While it is closed then, its closing time before it. Null without an hour of opening time.
 */
function answerBy(hours, at, now) {
  const left = at - now;
  const wanted = left >= TO_ANSWER_MS ? Math.min(now + TO_ANSWER_MS, at - DAY_MS) : now + left / 2;
  const open = openTimes(hours, now, wanted);
  const last = open[open.length - 1];
  if (!last) return null;
  const by = beforeMidnight(floorTo(last.end, STEP_MS), hours.timezone);
  const time = open.reduce((sum, { start, end }) => sum + Math.max(0, Math.min(end, by) - start), 0);
  return time >= LEAST_OPEN_MS ? by : null;
}

/** The end of a hold the café is offered: a day before the table, or when that is too soon, halfway there. */
function holdUntil(at, now, zone) {
  const dayBefore = at - DAY_MS;
  const until = floorTo(dayBefore >= now + 3 * HOUR_MS ? dayBefore : now + (at - now) / 2, 2 * STEP_MS);
  return Math.min(at, Math.max(beforeMidnight(until, zone), Math.ceil((now + LEAST_HOLD_MS) / STEP_MS) * STEP_MS));
}

// ─── Whether it can be asked ───────────────────────────────────────────────

/** The hours of one place of a café, or null when they aren't known: then it can't be asked here. */
async function hoursAt(cafe, place) {
  const hours = await loadBusinessHours(cafe.id, place.id);
  return hours && hours.location_id === place.id && hours.timezone ? hours : null;
}

/**
 * GET /api/table-requests/places: where this person could ask at all, for the button on a café's page: { places: [{ id, name, time_zone }] }.
 * Empty when they can't, without saying why. The day, the time and the group are the sheet's to check (`preview`).
 */
async function places(user, input) {
  const businessId = String(input.business_id || '').toLowerCase();
  if (!UUID.test(businessId)) throw invalid();
  const [cafe, blocked] = await Promise.all([cafeOf(businessId), require('../blockService').isBlocked(user.id, businessId)]);
  if (!cafe || blocked || !cafe.published || !cafe.food || cafe.off || !cafe.locations.length || await isTheirs(cafe, user)) return { places: [] };
  const hours = await Promise.all(cafe.locations.map((place) => hoursAt(cafe, place)));
  return { places: cafe.locations.map((place, i) => hours[i] && { id: place.id, name: place.name, time_zone: hours[i].timezone }).filter(Boolean) };
}

/** Whether it is this person's own business. The check's own error speaks of a payment. */
const isTheirs = (cafe, user) => shared.isBusinessInsider(cafe.id, user.id).catch((err) => { throw new Error(err.message); });

/** What the app sent, checked for shape: { businessId, locationId, at, people, planId }. */
function asked(input) {
  const businessId = String(input.business_id || '').toLowerCase();
  const locationId = input.location_id ? String(input.location_id).toLowerCase() : null;
  const planId = input.plan_id ? String(input.plan_id).toLowerCase() : null;
  const at = typeof input.at === 'string' && input.at.length <= 40 ? Date.parse(input.at) : NaN;
  const people = Number(input.people);
  if (!UUID.test(businessId) || (locationId && !UUID.test(locationId)) || (planId && !UUID.test(planId)) || !Number.isFinite(at) || !Number.isSafeInteger(people)) throw invalid();
  return { businessId, locationId, at, people, planId };
}

/** What this person asked for that still counts: open requests, and all of the last day. */
const askedLately = (userId, now) => store.read(store.rows().eq('user_id', userId).or(`status.eq.waiting,created_at.gte.${new Date(now - DAY_MS).toISOString()}`).limit(100));
/** The oldest requests waiting at a café, as many as it may have. */
const waitingThere = (cafeId) => store.read(store.rows().eq('status', 'waiting').eq('subject->>id', cafeId).eq('outcome->>state', 'asked')
  .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(MOST.atOneCafe));

/** Which limit one more request would go over, in a sentence, or null. `instead`: the request it takes the place of, which counts only as one of the day's. */
function overLimit(mine, waiting, { name, cafeId, at, zone, now, instead = null }) {
  const active = mine.filter((row) => row.id !== instead?.id && ACTIVE.includes(stateAt(row, now)));
  const day = (value) => DateTime.fromMillis(new Date(value).getTime(), { zone }).toISODate();
  if (active.some((row) => row.subject.id === cafeId && day(row.outcome.at) === day(at))) return `You already asked ${name} for a table that day.`;
  if (active.filter((row) => row.outcome.state === 'asked').length >= MOST.waiting) return `You have ${MOST.waiting} requests waiting. Wait for an answer, or take one back.`;
  if (mine.filter((row) => Date.parse(row.created_at) > now - DAY_MS).length >= MOST.aDay) return "You've asked for a few tables in the last day. Try again a little later.";
  return waiting.filter((row) => row.id !== instead?.id).length >= MOST.atOneCafe ? `${name} has many requests right now. Try calling them.` : null;
}

/**
 * Everything section 6.1 asks, in the order a person can act on it. Throws CANT_ASK_NOW with one sentence. `instead`: the request this
 * one would take the place of, which doesn't stand in its way.
 */
async function check(user, wanted, now, { instead = null } = {}) {
  const [cafe, blocked, mine] = await Promise.all([
    cafeOf(wanted.businessId), require('../blockService').isBlocked(user.id, wanted.businessId), askedLately(user.id, now),
  ]);
  // Blocked either way, not published, or not a place to eat: it says no more than that.
  if (!cafe || blocked || !cafe.published || !cafe.food) throw cant("This place can't be asked for a table here.");
  const { name } = cafe;
  if (await isTheirs(cafe, user)) throw cant('This is your own business.');
  if (cafe.off) throw cant(`${name} doesn't take requests for tables here.`);
  const place = wanted.locationId ? cafe.locations.find((one) => one.id === wanted.locationId) : cafe.locations.length === 1 ? cafe.locations[0] : cafe.locations.find((one) => one.main);
  if (!place) throw cant(cafe.locations.length ? 'Choose which one to ask.' : "This place can't be asked for a table here.");
  if (wanted.people < PEOPLE.least || wanted.people > PEOPLE.most) throw cant(`You can ask for a table for ${PEOPLE.least} to ${PEOPLE.most} people.`);
  if (wanted.at <= now) throw cant('That time has passed.');
  if (wanted.at < now + AHEAD.least) throw cant("It's too soon for a request. Try calling them.");
  if (wanted.at > now + AHEAD.most) throw cant('You can ask up to 30 days ahead.');
  const hours = await hoursAt(cafe, place);
  if (!hours) throw cant(`We don't know ${name}'s hours, so it can't be asked here. Try calling them.`);
  if (!openTimes(hours, wanted.at, wanted.at + MINUTE_MS).length) throw cant(`${name} isn't open then, as far as we know.`);
  const by = answerBy(hours, wanted.at, now);
  if (!by) throw cant(wanted.at - now >= TO_ANSWER_MS ? `${name} is closed until shortly before that, so nobody could answer in time. Try calling them.` : "It's too soon for a request. Try calling them.");
  const over = overLimit(mine, await waitingThere(cafe.id), { name, cafeId: cafe.id, at: wanted.at, zone: hours.timezone, now, instead });
  if (over) throw cant(over);
  const plan = wanted.planId ? await require('../plans/planTell').hostedPlan(user.id, wanted.planId).catch(() => { throw invalid(); }) : null;
  return { cafe, place, zone: hours.timezone, by, plan };
}

/** GET /api/table-requests/preview: the sheet. It sends nothing. */
async function preview(user, input, now = Date.now()) {
  const wanted = asked(input);
  const { cafe, place, zone, by } = await check(user, wanted, now);
  const say = words.clockOf(zone, now, await readerOf(user.id, input.device_time_zone));
  return {
    title: `Ask ${cafe.name} for a table?`, line: `${say.When(wanted.at && new Date(wanted.at).toISOString())}${cafe.locations.length > 1 ? words.whichOf(cafe.name, place.name) : ''}`,
    sees_line: `${cafe.name} sees your first name and your group's size (${wanted.people}). Nothing else about you or your friends.`,
    answer_line: `They have until ${say.beside(new Date(by).toISOString(), new Date(wanted.at).toISOString())} to answer`, then_line: 'Then you decide. Asking is free.', nothing_line: 'If you do nothing, no one is asked.',
    business: { id: cafe.id, name: cafe.name }, location: { id: place.id, name: place.name }, at: new Date(wanted.at).toISOString(), people: wanted.people, plan_id: wanted.planId,
    actions: [{ kind: 'table_ask', label: `Ask ${cafe.name}`, style: 'filled' }],
  };
}

// One person's requests are asked one after the other, so that each sees the ones before it.
const turns = new Map();
async function inTurn(key, run) {
  const before = turns.get(key) || Promise.resolve();
  const mine = before.catch(() => {}).then(run);
  turns.set(key, mine);
  try {
    return await mine;
  } finally {
    if (turns.get(key) === mine) turns.delete(key);
  }
}

/** POST /api/table-requests. Pressing twice asks once, and tells the café once. */
const ask = (user, input, now = Date.now()) => inTurn(String(user.id), async () => {
  const row = await askNow(user, input, now);
  if (stateAt(row, now) === 'asked') await tellAsked(row);
  return row;
});

/** The café hears of a request, once for each: the notice has its number. */
const tellAsked = async (row) => tell(await teamOf(row.subject.id), { type: 'table_request', title: 'Someone asks for a table', body: `For ${row.outcome.people} people. Open Pantopus to answer.`, row, key: 'asked', cafe: true });

/** Makes the request, or brings the one this number has made. It tells nobody. */
async function askNow(user, input, now, { instead = null } = {}) {
  const wanted = asked(input);
  if (!UUID.test(String(input.client_request_id || ''))) throw invalid();
  const id = store.requestId(user.id, input.client_request_id);
  const before = await store.byId(id);
  if (before) return before;
  const { cafe, place, zone, by, plan } = await check(user, wanted, now, { instead });
  const at = new Date(now).toISOString();
  const outcome = { state: 'asked', location_id: place.id, zone, at: new Date(wanted.at).toISOString(), people: wanted.people, plan_id: wanted.planId, answer_by: new Date(by).toISOString(), ...(plan ? { plan_was: howOf(plan) } : {}),
    // Read by the café beside the request: the table that goes back for it.
    ...(instead ? { instead: { id: instead.id, at: instead.outcome.state === 'other_time' ? instead.outcome.offered : instead.outcome.at, held: instead.outcome.state !== 'asked' } } : {}) };
  const { data, error } = await supabaseAdmin.from('AgentRequest').insert({
    id, user_id: user.id, origin: 'nudge', kind: KIND, status: 'waiting', subject: { type: 'business', id: cafe.id }, due_at: store.dueAt(outcome), outcome, created_at: at, updated_at: at,
  }).select(store.FIELDS);
  if (error?.code === '23505') return store.byId(id);
  if (error) throw new Error(`Table request save failed: ${error.message}`);
  // Several sent at the same moment to two of our servers, or by several people to one café, didn't see each other above: whatever
  // came after the limit goes again, before anybody is told.
  const [row] = data;
  const earlier = (one) => Date.parse(one.created_at) - Date.parse(row.created_at) || (one.id < row.id ? -1 : 1);
  const [mine, waiting] = await Promise.all([askedLately(user.id, now), waitingThere(cafe.id)]);
  const over = overLimit(mine.filter((one) => one.id !== row.id && earlier(one) < 0), waiting.filter((one) => one.id !== row.id && earlier(one) < 0), { name: cafe.name, cafeId: cafe.id, at: wanted.at, zone, now, instead });
  if (over) {
    await store.read(supabaseAdmin.from('AgentRequest').delete().eq('id', row.id).eq('status', 'waiting').select('id'));
    throw cant(over);
  }
  return row;
}

// ─── What follows ──────────────────────────────────────────────────────────

/** Somebody was faster, or the time is over. The sentence is written where it is known who reads it (`whyPerson`, `whyCafe`). */
const movedOn = (row) => fail(409, 'REQUEST_MOVED_ON', 'This has moved on. It has been brought up to date.', { row });

/** The same error for the person who asked, saying what is so; with `confirm` when the café has just said yes. */
async function whyPerson(err, what, { now, reader }) {
  if (err?.code !== 'REQUEST_MOVED_ON' || !err.row) return err;
  const names = (await namesFor([err.row])).get(err.row.id);
  const said = words.personMovedOn(err.row, { state: stateAt(err.row, now), what, name: names.name, ranOut: ranOut(err.row, now), now, reader });
  return Object.assign(err, { message: said.message }, said.confirm ? { confirm: said.confirm } : {});
}

/** The same for the café's team: who answered first, by name where this colleague may see who is on the team. */
async function whyCafe(err, businessId, actor, now) {
  if (err?.code !== 'REQUEST_MOVED_ON' || !err.row) return err;
  const { answered_by: by } = err.row.outcome;
  const state = stateAt(err.row, now);
  let who = null;
  if (by && String(by) === String(actor)) who = 'You';
  else if (by) {
    const may = await require('../../utils/businessPermissions').checkBusinessPermission(businessId, actor, 'team.view').catch(() => null);
    who = (may?.hasAccess === true && (await shared.personNames([by])).get(String(by))?.first) || 'Somebody on your team';
  }
  const firstName = (await shared.personNames([err.row.user_id])).get(String(err.row.user_id))?.first || 'The customer';
  return Object.assign(err, { message: words.cafeMovedOn(err.row, { state, firstName, who, ranOut: ranOut(err.row, now), now }) });
}

/** One step, once: `step` answers the change for the state it finds, or throws. The first of two wins, the other gets the request. */
async function stepOn(row, step, now) {
  let current = row;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const changes = await step(current, stateAt(current, now));
    if (!changes) return { row: current, moved: false };
    const saved = await move(current, changes, now);
    if (saved) return { row: saved, moved: true };
    current = await store.byId(row.id);
    if (!current) throw notFound();
  }
  throw movedOn(current);
}

/** The person's own request, or 404. */
async function ofPerson(userId, id) {
  const row = UUID.test(String(id)) ? await store.byId(String(id).toLowerCase()) : null;
  if (!row || row.user_id !== userId) throw notFound();
  return row;
}

const ANSWERS = {
  take: { from: HELD, state: 'taken' }, let_go: { from: [...HELD, 'taken'], state: 'let_go' }, withdraw: { from: ['asked'], state: 'withdrawn' },
};

/** `take`, `let_go` or `withdraw`, by the person who asked. */
async function act(user, id, what, { now = Date.now(), deviceZone = null, change = null } = {}) {
  try {
    return await actNow(user, id, what, now, change);
  } catch (err) {
    throw await whyPerson(err, what, { now, reader: await readerOf(user.id, deviceZone) }).catch(() => err);
  }
}

async function actNow(user, id, what, now, change) {
  const { from, state: to } = ANSWERS[what];
  const done = await stepOn(await ofPerson(user.id, id), async (row, state) => {
    // The same tap again.
    if (state === to && row.outcome.state === to) return null;
    // Once its time has come there is nothing left to give back.
    if (!from.includes(state) || (state === 'taken' && Date.parse(row.outcome.at) <= now)) throw movedOn(row);
    const took = what === 'take' && row.outcome.state === 'other_time';
    // "Take it for 10:00 AM", beside the change of the plan: then nobody asks about that change again.
    const knew = what === 'take' && CHANGE.test(String(change)) && (await unfitOfRow(row, now))?.change === change;
    return { state: to, answered_at: new Date(now).toISOString(), ...(took ? { was_at: row.outcome.at, at: row.outcome.offered } : {}), ...(knew ? { kept_for: change } : {}) };
  }, now);
  if (done.moved && what === 'let_go') await freed(done.row);
  return done.row;
}

/**
 * "Keep it": the table stays although its plan has changed (contract, 6.8). `change` is the one they have read: when the plan has
 * changed once more since, it counts for nothing, and they read how it stands.
 */
async function keep(user, id, input, { now = Date.now(), deviceZone = null } = {}) {
  const { change } = input;
  if (typeof change !== 'string' || !CHANGE.test(change)) throw invalid();
  try {
    return (await stepOn(await ofPerson(user.id, id), async (row, state) => {
      if (row.outcome.kept_for === change) return null;
      if (!ACTIVE.includes(state)) throw movedOn(row);
      const unfit = await unfitOfRow(row, now);
      // It fits again: there is nothing to keep it for.
      if (!unfit) return null;
      if (unfit.change !== change) throw movedOn(row);
      return { kept_for: change };
    }, now)).row;
  } catch (err) {
    throw await whyPerson(err, 'keep', { now, reader: await readerOf(user.id, deviceZone) }).catch(() => err);
  }
}

/** The old table goes back for the request `row`. One that has ended by itself meanwhile needs nothing more. */
const giveBack = (old, row, now) => stepOn(old, (current, state) => (ACTIVE.includes(state)
  ? { state: state === 'asked' ? 'withdrawn' : 'let_go', answered_at: new Date(now).toISOString(), replaced_by: row.id } : null), now);

/**
 * What asking again has to do once the new request is there: the old table goes back, and the café hears of the new one. A step that fails
 * doesn't undo it: the same tap again finishes it, any other tap on the old one too, and the job does within minutes.
 */
async function finishAgain(old, row, now) {
  // One that has ended meanwhile takes nobody's place: then the old one stays.
  if (ACTIVE.includes(stateAt(row, now))) await giveBack(old, row, now).catch((err) => logger.warn('tables.old_one_stays', { id: old.id, instead: row.id, error: err.message }));
  if (stateAt(row, now) === 'asked') await tellAsked(row).catch((err) => logger.warn('tables.not_told', { id: row.id, error: err.message }));
  return row;
}

/**
 * "Ask for noon instead" (contract, 6.3): the same café, for the same group, at the time its plan is at now. The new request first, and
 * only then the old table goes back: when it can't be made, the old one stays. The café hears of it once, and reads both in the new request.
 */
const askAgain = (user, id, input, { now = Date.now(), deviceZone = null } = {}) => inTurn(String(user.id), async () => {
  const old = await ofPerson(user.id, id);
  const at = typeof input.at === 'string' && input.at.length <= 40 ? Date.parse(input.at) : NaN;
  if (!Number.isFinite(at) || !UUID.test(String(input.client_request_id || ''))) throw invalid();
  const { outcome } = old;
  const before = await store.byId(store.requestId(user.id, input.client_request_id)) || await store.insteadOf(user.id, old.id);
  if (before) {
    // The number of another request is none for this one: it would give the table back for nothing.
    if (before.outcome.instead?.id !== old.id) throw invalid();
    return finishAgain(old, before, now);
  }
  if (!ACTIVE.includes(stateAt(old, now))) throw await whyPerson(movedOn(old), 'ask_again', { now, reader: await readerOf(user.id, deviceZone) });
  const moved = await movedFor(user, old, { now, look: false });
  if (!moved || Date.parse(moved.at) !== at) throw fail(409, 'CANT_ASK_NOW', 'Your plan has changed again. It has been brought up to date.', { row: old });
  let row;
  try {
    row = await askNow(user, {
      business_id: old.subject.id, location_id: outcome.location_id, at: input.at, people: outcome.people, plan_id: outcome.plan_id, client_request_id: input.client_request_id,
    }, now, { instead: old });
  } catch (err) {
    throw err.statusCode ? Object.assign(err, { row: old }) : err;
  }
  return finishAgain(old, row, now);
});

/** The café's answer: { answer: hold|other_time|no|take_back|stop, until?, at? }. */
async function answer(businessId, id, actor, input, may, now = Date.now()) {
  try {
    return await answerNow(businessId, id, actor, input, may, now);
  } catch (err) {
    throw await whyCafe(err, businessId, actor, now).catch(() => err);
  }
}

async function answerNow(businessId, id, actor, input, { mayStop }, now) {
  const found = UUID.test(String(id)) ? await store.byId(String(id).toLowerCase()) : null;
  if (!found || found.subject.id !== businessId) throw notFound();
  const { answer: said } = input;
  if (!['hold', 'other_time', 'no', 'take_back', 'stop'].includes(said)) throw invalid();
  if (said === 'stop') {
    if (!mayStop) throw fail(403, 'not_allowed', 'Whoever manages your page can turn these off.');
    return stop(businessId, found, actor, now);
  }
  const time = (value) => { const ms = typeof value === 'string' && value.length <= 40 ? Date.parse(value) : NaN; if (!Number.isFinite(ms)) throw invalid('Choose a time.'); return ms; };
  const done = await stepOn(found, async (row, state) => {
    const { outcome } = row;
    const by = { answered_at: new Date(now).toISOString(), answered_by: actor };
    if (said === 'take_back') {
      // Once its time has come there is nothing left to hold.
      if (Date.parse(outcome.at) <= now) throw movedOn(row);
      if (['held', 'taken'].includes(state)) return { state: 'fell_through', ...by, plan_there: await wasThere(row) };
      // Another time nobody has said yes to yet: without it, the answer is a no.
      if (state === 'other_time') return { state: 'said_no', ...by };
      throw movedOn(row);
    }
    if (state !== 'asked') throw movedOn(row);
    if (said === 'no') return { state: 'said_no', ...by };
    const at = said === 'other_time' ? time(input.at) : Date.parse(outcome.at);
    if (said === 'other_time') {
      const sameDay = DateTime.fromMillis(at, { zone: outcome.zone }).hasSame(DateTime.fromISO(outcome.at, { zone: outcome.zone }), 'day');
      if (!sameDay || at <= now + LEAST_HOLD_MS || at === Date.parse(outcome.at)) throw invalid('Choose another time on the same day.');
    }
    const until = input.until === undefined || input.until === null ? holdUntil(at, now, outcome.zone) : time(input.until);
    if (until < now + LEAST_HOLD_MS - MINUTE_MS || until > at) throw invalid('Hold it for at least an hour, and no later than the table itself.');
    return { state: said === 'hold' ? 'held' : 'other_time', hold_until: new Date(until).toISOString(), ...(said === 'other_time' ? { offered: new Date(at).toISOString() } : {}), ...by };
  }, now);
  if (done.moved) await tellPerson(done.row, said);
  return done.row;
}

/** "Stop getting requests like this": off for the café, and whoever waits hears a no. */
async function stop(businessId, row, actor, now) {
  await settingsOf.patch(businessId, { table_requests_off: true }, { manage: true });
  const waiting = await store.read(store.rows().eq('subject->>id', businessId).eq('status', 'waiting').eq('outcome->>state', 'asked').limit(200));
  for (const one of waiting) {
    // eslint-disable-next-line no-await-in-loop -- twenty at most
    const saved = await move(one, { state: 'said_no', answered_at: new Date(now).toISOString(), answered_by: actor }, now);
    // eslint-disable-next-line no-await-in-loop
    if (saved) await tellPerson(saved, 'no');
  }
  return store.byId(row.id);
}

/** What the café reads after its own no, beside a card that is gone: { note }, else {}. Never fails the answer that was given. */
async function noteAfterNo(row) {
  if (row?.outcome.state !== 'said_no') return {};
  const who = await shared.personNames([row.user_id]).catch(() => new Map());
  return { note: words.afterNo(who.get(String(row.user_id))?.first || 'The customer') };
}

// ─── Telling ───────────────────────────────────────────────────────────────

const teamOf = (businessId) => require('../../utils/businessPermissions').getTeamMembersWithPermissions(businessId, PERMISSIONS);

/** Notices say no place and no time: they show on a locked phone. Never fails the step that was made. */
async function tell(userIds, { type, title, body, row, key, cafe = false, quiet = false }) {
  const asleep = cafe ? await closedNow(row) : false;
  const link = cafe ? `pantopus://business/${row.subject.id}/tables/${row.id}` : `pantopus://tables/${row.id}`;
  await Promise.all([...new Set(userIds)].map(async (userId) => require('../notificationService').createNotification({
    userId, type, title, body, icon: '🪑', context: 'personal', link: cafe ? `/app/businesses/${row.subject.id}/tables/${row.id}` : `/app/tables/${row.id}`,
    metadata: { request_id: row.id, ...(cafe ? { business_id: row.subject.id } : {}), deep_link: link }, idempotencyKey: `${type}:${key}:${row.id}:${userId}`, sendPush: !quiet && !(asleep && await isQuiet(userId, row.outcome.zone)),
  }).catch((err) => logger.warn('tables.notice_skipped', { type, id: row.id, error: err.message }))));
}

/** Whether it is one of this person's quiet hours, by their own clock, or the café's when theirs isn't known. */
async function isQuiet(userId, zone) {
  const { quietHoursOf, inQuietHours } = require('../plans/planNotifications');
  return quietHoursOf(userId, zone).then((hours) => inQuietHours(hours, new Date())).catch(() => false);
}

/** Whether the café is closed at this moment: its team is told then without a sound, in their own quiet hours. */
async function closedNow(row, now = Date.now()) {
  const hours = await loadBusinessHours(row.subject.id, row.outcome.location_id).catch(() => null);
  return Boolean(hours) && !openTimes(hours, now, now + MINUTE_MS).length;
}

async function tellPerson(row, key, { quiet: silent = false } = {}) {
  const quiet = silent || await isQuiet(row.user_id, row.outcome.zone);
  await tell([row.user_id], { type: 'table_answer', title: 'About your table', body: 'Open Pantopus to see it.', row, key, quiet });
}

/** The café may give the table to somebody else. */
const freed = async (row) => tell(await teamOf(row.subject.id), { type: 'table_let_go', title: 'A table is free again', body: 'Open Pantopus to see which.', row, key: 'free', cafe: true });

// ─── What each side sees ───────────────────────────────────────────────────

/** The names of these cafés and of the places asked: request id → { name, place }. */
async function namesFor(rows) {
  const cafes = new Map(await Promise.all([...new Set(rows.map((row) => row.subject.id))].map(async (id) => [id, await cafeOf(id)])));
  return new Map(rows.map((row) => {
    const cafe = cafes.get(row.subject.id);
    const place = cafe?.locations.find((one) => one.id === row.outcome.location_id) || null;
    return [row.id, { name: cafe?.name || 'The café', place: place?.name || cafe?.name || 'The café', point: place?.point || null }];
  }));
}

/** Whether a plan is at this café, by its own name and spot. */
const isThere = (plan, { name, point }) => plan.place_kind === 'public' && Boolean(point) && namesAgree(plan.place_name || '', name)
  && metersBetween({ latitude: Number(plan.place_latitude), longitude: Number(plan.place_longitude) }, point) <= SAME_PLACE_M;

/** The plan a table was asked for, whatever became of it: its row, `{ gone: true }` when it isn't there any more, or null without one. */
async function anyPlanOf(row) {
  if (!row.outcome.plan_id) return null;
  const [plan] = await planService.loadPlanRows([row.outcome.plan_id]);
  return plan || { gone: true };
}

/**
 * The person's plan a table was asked for, while it goes on: { id, starts_at, there, friends }, else null. `there`: it is at that café.
 * `loaded`: what `anyPlanOf` answered, when it was read already.
 */
async function planOf(row, names, loaded) {
  const plan = loaded === undefined ? await anyPlanOf(row) : loaded;
  if (!plan || plan.gone || plan.status !== 'open') return null;
  const [requests, guests] = await Promise.all([require('../plans/planActions').activeRequests(plan.post_id), require('../plans/planGuests').guestRows([plan.post_id])]);
  const friends = requests.filter((one) => one.status === 'accepted').length + (guests.get(plan.post_id) || []).filter((one) => one.status === 'accepted' && !one.needs_host_ok).length;
  return { id: plan.post_id, starts_at: plan.post.event_date, there: isThere(plan, names), friends, room: plan.chat_room_id || null };
}

/** Whether the plan was at this café when its table was lost: once it is somewhere else, the loss has been dealt with. */
async function wasThere(row) {
  const plan = await planOf(row, (await namesFor([row])).get(row.id));
  return plan?.there === true;
}

/** Whose clock the person reads by: their own, else the one their app names. Null when nobody knows: then no time is "their time". */
const readerOf = (userId, deviceZone) => knownZoneFor(userId, deviceZone).catch(() => null);

/** Whether another café can be found and asked: the search for businesses is a launch key of its own. */
const canLook = async (user) => isLaunchFeatureEnabled('business_directory') && isOn(user);

/**
 * Whether the plan of this table is at another time now, at the same café: { line, note, at, ask } (words.movedOf), else null. `look`: also
 * whether the café can be asked for that time, by the same rules as when it is sent.
 */
async function movedFor(user, row, { plan = undefined, names = null, now, reader = null, look = true }) {
  const state = stateAt(row, now);
  if (!ACTIVE.includes(state)) return null;
  const found = plan === undefined ? await planOf(row, names || (await namesFor([row])).get(row.id)) : plan;
  if (!found?.there) return null;
  const { outcome } = row;
  const table = state === 'other_time' ? outcome.offered : outcome.at;
  const starts = Date.parse(found.starts_at);
  // At the time that was asked for, an offered or taken other time is no move of the plan.
  if (starts === Date.parse(table) || (state === 'other_time' && starts === Date.parse(outcome.at)) || (state === 'taken' && outcome.was_at && starts === Date.parse(outcome.was_at)) || starts <= now) return null;
  let cant = null;
  let may = false;
  if (look && await isOn(user)) {
    may = await check(user, { businessId: row.subject.id, locationId: outcome.location_id, at: starts, people: outcome.people, planId: outcome.plan_id }, now, { instead: row })
      .then(() => true, (err) => { if (err.code !== 'CANT_ASK_NOW') throw err; cant = err.message; return false; });
  }
  return words.movedOf({ state, table, plan: iso(found.starts_at), say: words.clockOf(outcome.zone, now, reader), may, cant });
}

// `change` of a table that doesn't fit its plan: `howOf` that plan, with an s where they took another time and the plan still says the old one.
const CHANGE = /^[0-9a-f]{24}s?$/;

/** How a plan stands, as a fingerprint of 24 signs: its time, then its place, also once it is over; or that it was canceled or is gone. */
function howOf(plan) {
  const print = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
  if (plan.gone || plan.status === 'cancelled') return print('gone').repeat(2);
  const [starts, ...place] = spotOf(plan).split('|');
  return `${print(starts)}${print(place.join('|'))}`;
}

/** "at Crown Park": where a plan meets now, for its host. */
function whereOf(plan, name) {
  if (plan.place_kind === 'online') return 'online';
  if (plan.place_kind === 'home') return 'at your home';
  return plan.place_name && !namesAgree(plan.place_name, name) ? `at ${clip(plan.place_name, 50)}` : 'somewhere else';
}

/**
 * Whether this table doesn't fit its plan any more (contract, 6.8): what `words.unfitOf` says, with `kind`, `change` (the fingerprint of
 * this change), `kept` (they have said "Keep it" for it) and `keep`, that button; null when it fits, or when the plan is as it was when this was asked.
 */
function unfitFor(row, { loaded, names, reader = null, now }) {
  const state = stateAt(row, now);
  const { outcome } = row;
  const table = state === 'other_time' ? outcome.offered : outcome.at;
  if (!loaded || !ACTIVE.includes(state) || Date.parse(table) <= now) return null;
  const gone = loaded.gone || loaded.status === 'cancelled';
  const starts = gone ? null : Date.parse(loaded.post.event_date);
  // Its time has come: "is at noon now" is no longer so.
  const begun = !gone && (starts <= now || loaded.status !== 'open');
  const how = howOf(loaded);
  // What is as it was when this was asked. A row from before doesn't know, and counts as a table where the plan met.
  const same = { time: outcome.plan_was?.slice(0, 12) === how.slice(0, 12), place: outcome.plan_was?.slice(12) === how.slice(12) };
  const there = !gone && isThere(loaded, names);
  let kind = null;
  if (gone) kind = 'gone';
  else if (!there && !same.place) kind = begun ? 'began' : 'place';
  // Also for a table somewhere else than the plan: the plan was asked for at this time, and still says it.
  else if (state === 'taken' && outcome.was_at && starts === Date.parse(outcome.was_at)) kind = begun ? null : 'still';
  // At the time that was asked for, an offered other time is no move of the plan.
  else if (!same.time && starts !== Date.parse(table) && !(state === 'other_time' && starts === Date.parse(outcome.at))) kind = begun ? 'began' : 'time';
  if (!kind) return null;
  const change = kind === 'still' ? `${how}s` : how;
  return {
    kind, change, kept: outcome.kept_for === change, keep: words.keepButton(row.id, change),
    ...words.unfitOf({
      kind, title: clip(loaded.post?.title, 50) || 'Your plan', where: gone ? null : whereOf(loaded, names.name), name: names.name, spot: words.whichOf(names.name, names.place),
      people: outcome.people, table, plan: gone ? null : iso(loaded.post.event_date), say: words.clockOf(outcome.zone, now, reader),
    }),
  };
}

const unfitOfRow = async (row, now) => unfitFor(row, { loaded: await anyPlanOf(row), names: (await namesFor([row])).get(row.id), now });

/** How a request and its plan stand together: { state, names, plan, moved, unfit }. `moved` also says that the plan was canceled, or meets elsewhere. */
async function togetherOf(row, user, { now, reader, look = true }) {
  const state = stateAt(row, now);
  const names = (await namesFor([row])).get(row.id);
  const loaded = [...ACTIVE, 'fell_through'].includes(state) || ranOut(row, now) ? await anyPlanOf(row) : null;
  const plan = loaded ? await planOf(row, names, loaded) : null;
  const unfit = unfitFor(row, { loaded, names, reader, now });
  const table = state === 'other_time' ? row.outcome.offered : row.outcome.at;
  const moved = (plan ? await movedFor(user, row, { plan, names, now, reader, look }) : null)
    || (unfit && unfit.kind !== 'still' ? words.awayOf({ state, why: unfit.why, name: names.name, table, say: words.clockOf(row.outcome.zone, now, reader) }) : null);
  return { state, names, plan, moved, unfit };
}

/** One request as the person who asked reads it. */
async function viewForPerson(row, user, { now = Date.now(), deviceZone = null, reader = undefined } = {}) {
  const [zone, look] = await Promise.all([reader === undefined ? readerOf(row.user_id, deviceZone) : reader, canLook(user)]);
  const { state, names, plan, moved, unfit } = await togetherOf(row, user, { now, reader: zone });
  return words.forPerson(row, { state, ...names, plan, moved, unfit, look, reader: zone, ranOut: ranOut(row, now), now });
}

/** These requests as the café reads them; the ones it has nothing left to do with are left out. */
async function viewsForCafe(rows, { may = {}, now = Date.now() } = {}) {
  if (!rows.length) return [];
  const [names, people] = await Promise.all([namesFor(rows), shared.personNames(rows.map((row) => row.user_id))]);
  return rows.map((row) => words.forCafe(row, {
    state: stateAt(row, now), firstName: people.get(String(row.user_id))?.first || 'A customer', place: names.get(row.id).place, hold: new Date(holdUntil(Date.parse(row.outcome.at), now, row.outcome.zone)).toISOString(), may, ranOut: ranOut(row, now), now,
  })).filter(Boolean);
}

/** GET /api/businesses/{id}/table-requests: what waits first, then what is coming. */
async function listForCafe(businessId, { may, now = Date.now() }) {
  const views = await viewsForCafe(await store.at([businessId], now), { may, now });
  const first = (view) => (view.state === 'asked' ? 0 : ACTIVE.includes(view.state) ? 1 : 2);
  return { requests: views.sort((a, b) => first(a) - first(b) || Date.parse(a.at) - Date.parse(b.at)), as_of: new Date(now).toISOString() };
}

/** What waits for an answer at these cafés: business id → rows, the first to end first. */
async function waitingAt(businessIds, now = Date.now()) {
  const out = new Map();
  if (!businessIds.length) return out;
  for (const row of (await store.at(businessIds, now)).filter((one) => stateAt(one, now) === 'asked')) out.set(row.subject.id, [...(out.get(row.subject.id) || []), row]);
  return out;
}

/** "A table for 7 on Saturday?", or "3 table requests". */
function countWords(rows, now = Date.now()) {
  if (rows.length > 1) return `${rows.length} table requests`;
  const { outcome } = rows[0];
  return `A table for ${outcome.people} ${words.clockOf(outcome.zone, now).onDay(outcome.at)}?`;
}

/** Whether a table that fell through has another in its stead: a newer one for the same plan, or without one for the same day. */
const replaced = (row, rows, now) => rows.some((one) => Date.parse(one.created_at) > Date.parse(row.created_at) && [...HELD, 'taken'].includes(stateAt(one, now))
  && (one.outcome.plan_id || null) === (row.outcome.plan_id || null) && (row.outcome.plan_id || one.outcome.at.slice(0, 10) === row.outcome.at.slice(0, 10)));

/** Whether the host wrote to the plan's group since its table was lost: "Tell them" sends a message of theirs, in the group's own chat. */
async function toldSince(userId, plan, lostAt) {
  if (!plan?.room || !lostAt) return false;
  const said = await store.read(supabaseAdmin.from('ChatMessage').select('id').eq('room_id', plan.room).eq('user_id', userId).eq('type', 'text').gt('created_at', lostAt).limit(1));
  return said.length > 0;
}

/**
 * Everything of this person's that still matters, as they read it: [{ row, state, view, settled, moved, unfit }]. `settled`: a lost table that
 * has been dealt with. `unfit`: how it doesn't fit its plan any more (`unfitFor`), or null. `reader`: their time zone. `planId`: of that plan alone. `asking`: false where nobody is offered to ask again, which
 * saves looking whether the café can be asked.
 */
async function mine(user, { now = Date.now(), reader = null, planId = null, asking = true } = {}) {
  const userId = String(user.id);
  const [all, look] = await Promise.all([store.mine(userId, now), canLook(user)]);
  const rows = planId ? all.filter((row) => row.outcome.plan_id === planId) : all;
  return Promise.all(rows.map(async (row) => {
    const { state, names, plan, moved, unfit } = await togetherOf(row, user, { now, reader, look: asking });
    const done = () => replaced(row, rows, now) || (row.outcome.plan_there === true && !plan?.there);
    return {
      row, state, moved, unfit, say: words.clockOf(row.outcome.zone, now, reader), view: words.forPerson(row, { state, ...names, plan, moved, unfit, look, reader, ranOut: ranOut(row, now), now }),
      settled: state === 'fell_through' && (done() || await toldSince(userId, plan, row.outcome.answered_at)),
    };
  }));
}

// ─── A plan and its table ──────────────────────────────────────────────────

const forPlan = async (hostId, planId) => store.read(store.rows().eq('user_id', hostId).eq('status', 'waiting').eq('outcome->>plan_id', planId).order('created_at', { ascending: false }).limit(5));

/** For the sheet that tells the group (plans/planTell.js): the table of this plan that fell through (`requestId`, or the last), in words, or null. */
async function lostFor(userId, plan, requestId = null, now = Date.now()) {
  const rows = await forPlan(userId, plan.post_id);
  const row = rows.find((one) => stateAt(one, now) === 'fell_through' && (!requestId || one.id === requestId) && !replaced(one, rows, now));
  if (!row) return null;
  const { name } = (await namesFor([row])).get(row.id);
  const say = words.clockOf(row.outcome.zone, now);
  return { id: row.id, line: `${name} can't hold your table`, text: `${name} can't hold our table ${say.onNamedDay(row.outcome.at)} after all. I'll post here where we meet instead.` };
}

/** "Mill Café is holding a table.", for the plan's own place and time only; else null. */
async function heldLine(plan, now = Date.now()) {
  const rows = (await forPlan(plan.host_user_id, plan.post_id)).filter((one) => ['held', 'taken'].includes(stateAt(one, now)) && Date.parse(one.outcome.at) === Date.parse(plan.post.event_date));
  if (!rows.length) return null;
  const names = await namesFor(rows);
  const row = rows.find((one) => isThere(plan, names.get(one.id)));
  return row ? `${names.get(row.id).name} is holding a table.` : null;
}

/** What becomes of this plan's table while nobody is told anything: "Alder Cup holds the table until Friday at noon.", or null without one. */
async function keptLine(userId, plan, now = Date.now()) {
  const [row] = (await activeFor(String(userId), plan.post_id, now)).filter((one) => stateAt(one, now) !== 'asked');
  if (!row) return null;
  const [names, reader] = await Promise.all([namesFor([row]), readerOf(userId, null)]);
  const { name } = names.get(row.id);
  return stateAt(row, now) === 'taken' ? `Your table at ${name} stays set.` : `${name} holds the table until ${words.clockOf(row.outcome.zone, now, reader).when(row.outcome.hold_until)}.`;
}

/** The tables of this plan that are asked for, held or set: what a café keeps for it first. A host may have asked at several. */
const activeFor = async (hostId, planId, now) => (await forPlan(hostId, planId)).filter((one) => ACTIVE.includes(stateAt(one, now)))
  .sort((a, b) => (stateAt(a, now) === 'asked') - (stateAt(b, now) === 'asked'));
const spotOf = (plan) => [Date.parse(plan.post.event_date), plan.place_kind, plan.place_name, plan.place_latitude, plan.place_longitude].join('|');

/** Before the host changes a plan that has a table: its time and place, for `questionAfter`. Null without a table, or when it can't be read. */
async function beforeChange(hostId, planId, now = Date.now()) {
  if (!UUID.test(String(planId)) || !(await activeFor(hostId, String(planId).toLowerCase(), now)).length) return null;
  const [plan] = await planService.loadPlanRows([planId]);
  return plan ? spotOf(plan) : null;
}

/**
 * After the host moved or canceled a plan: whether its table should go too. Null when there is none, or it still fits. `before`:
 * what `beforeChange` said; a change of something else asks nothing. With tables at several cafés, `next` is the next question.
 */
async function questionAfter(hostId, planId, before, now = Date.now()) {
  const rows = await activeFor(hostId, String(planId).toLowerCase(), now);
  const [plan] = rows.length ? await planService.loadPlanRows([planId]) : [];
  if (!plan || (plan.status === 'open' && before === spotOf(plan))) return null;
  const [names, reader] = await Promise.all([namesFor(rows), readerOf(hostId, null)]);
  // "Keep it" was for one change. The next one ends it, so that it is asked again if the plan comes back to where it was then. The same
  // change twice, like a second cancel, asks nothing.
  const kept = (row) => Boolean(row.outcome.kept_for) && unfitFor(row, { loaded: plan, names: names.get(row.id), reader, now })?.change === row.outcome.kept_for;
  await Promise.all(rows.filter((row) => row.outcome.kept_for && !kept(row)).map((row) => stepOn(row, (current) => (current.outcome.kept_for === row.outcome.kept_for ? { kept_for: null } : null), now)
    .catch((err) => logger.warn('tables.still_kept', { id: row.id, error: err.message }))));
  return rows.filter((row) => !kept(row)).map((row) => questionOf(row, plan, names.get(row.id), now, reader)).filter(Boolean).reduceRight((next, one) => ({ ...one, next }), null);
}

function questionOf(row, plan, names, now, reader) {
  // The same rule as in Needs you, so that "Keep it" here ends it there, and nobody is asked about a table that fits.
  const unfit = unfitFor(row, { loaded: plan, names, reader, now });
  if (!unfit) return null;
  const state = stateAt(row, now);
  // One they offered at another time is held for that one.
  const at = state === 'other_time' ? row.outcome.offered : row.outcome.at;
  const say = words.clockOf(row.outcome.zone, now, reader);
  const what = `for ${row.outcome.people}, ${say.when(at)}`;
  return {
    title: state === 'asked' ? 'Take the request back too?' : 'Let the table go too?', line: state === 'asked' ? `You asked ${names.name} for a table ${what}.` : `${names.name} is holding a table ${what}.`,
    actions: [{ kind: state === 'asked' ? 'table_withdraw' : 'table_let_go', label: state === 'asked' ? 'Take it back' : 'Let it go', style: 'filled', request_id: row.id }, { kind: 'keep', label: 'Keep it', style: 'plain', request_id: row.id, change: unfit.change }],
  };
}

// ─── The row on the plan's own page ────────────────────────────────────────

/** The café on Pantopus this plan meets at, by its spot and its name: { cafe, place }, or null. */
async function cafeAt(plan) {
  const box = planService.boundingBox({ latitude: Number(plan.place_latitude), longitude: Number(plan.place_longitude) }, SAME_PLACE_M);
  const { data, error } = await supabaseAdmin.rpc('find_businesses_in_bounds', { p_south: box.south, p_west: box.west, p_north: box.north, p_east: box.east, p_limit: 60 });
  if (error) throw new Error(`Cafés read failed: ${error.message}`);
  const near = [...new Set((data || []).filter((row) => namesAgree(plan.place_name || '', row.name || row.username || '')).map((row) => row.business_user_id))].slice(0, 3);
  for (const id of near) {
    // eslint-disable-next-line no-await-in-loop -- mostly one
    const cafe = await cafeOf(id);
    const place = cafe?.locations.find((one) => isThere(plan, { name: cafe.name, point: one.point }));
    if (place) return { cafe, place };
  }
  return null;
}

const ROW_TITLES = {
  asked: (name, say, outcome) => `Waiting for ${name} until ${say.when(outcome.answer_by)}`, held: (name, say, outcome) => `${name} is holding a table until ${say.when(outcome.hold_until)}`,
  other_time: (name, say, outcome) => `${name} offers ${say.time(outcome.offered)} instead`, taken: () => 'Your table is set', fell_through: (name) => `${name} can't hold your table`,
};

/**
 * `table_row` of a plan, for its host (contract, 6.7): how its table stands, else whether the café it meets at can be asked for one, else
 * null. Undefined with the switch off, or for somebody else: then the plan has no such key.
 */
async function rowForPlan(user, planId, { now = Date.now(), deviceZone = null } = {}) {
  if (!(await isOn(user))) return undefined;
  return within(ROW_MS, rowOf(user, planId, { now, deviceZone }));
}

async function rowOf(user, planId, { now, deviceZone }) {
  const [plan] = await planService.loadPlanRows([planId]);
  if (!plan || String(plan.host_user_id) !== String(user.id)) return undefined;
  const at = Date.parse(plan.post.event_date);
  if (plan.business_user_id || plan.status !== 'open' || !(at > now)) return null;
  const reader = await readerOf(user.id, deviceZone);
  const own = (await mine(user, { now, reader, planId: plan.post_id, asking: false })).filter(({ state, settled }) => ROW_TITLES[state] && !settled);
  // What a café keeps comes before what waits for its answer, and that before a table that is lost.
  const rank = ({ state }) => (['held', 'other_time', 'taken'].includes(state) ? 0 : state === 'asked' ? 1 : 2);
  const [found] = own.sort((a, b) => rank(a) - rank(b));
  if (found) {
    const { row, state, moved, say, view } = found;
    return {
      state, title: ROW_TITLES[state](view.business.name, say, row.outcome),
      line: moved ? moved.line : `${say.When(state === 'other_time' ? row.outcome.offered : row.outcome.at)}, for ${row.outcome.people}`, link: `pantopus://tables/${row.id}`, ask: null,
    };
  }
  if (plan.place_kind !== 'public' || require('../plans/planDates').isPicking(plan)) return null;
  const there = await cafeAt(plan);
  if (!there) return null;
  const planGuests = require('../plans/planGuests');
  const [requests, guests, before] = await Promise.all([require('../plans/planActions').activeRequests(plan.post_id), planGuests.guestRows([plan.post_id]),
    store.read(store.rows().eq('user_id', user.id).eq('status', 'done').eq('outcome->>plan_id', plan.post_id).eq('outcome->>state', 'said_no').limit(20))]);
  // It has said no to this already.
  if (before.some((row) => row.subject.id === there.cafe.id && Date.parse(row.outcome.at) === at)) return null;
  const { adults, kids } = planGuests.headcountOf(plan, requests, guests.get(plan.post_id) || []);
  const wanted = { businessId: there.cafe.id, locationId: there.place.id, at, people: Math.max(PEOPLE.least, adults + kids + 1), planId: plan.post_id };
  const asked = await check(user, wanted, now).catch((err) => { if (err.code === 'CANT_ASK_NOW') return null; throw err; });
  if (!asked) return null;
  return {
    state: 'can_ask', title: `Ask ${there.cafe.name} for a table`, line: `For ${wanted.people}, ${words.clockOf(asked.zone, now, reader).when(iso(plan.post.event_date))}`, link: null,
    ask: { business_id: there.cafe.id, business_name: there.cafe.name, location_id: there.place.id, time_zone: asked.zone, plan_id: plan.post_id, at: iso(plan.post.event_date), people: wanted.people },
  };
}

// ─── The job, every five minutes ───────────────────────────────────────────

async function follow(row, now) {
  const { outcome } = row;
  const state = stateAt(row, now);
  // Asking stopped halfway: what was left is done now.
  const age = now - Date.parse(row.created_at);
  if (age >= UNFINISHED_MS.from && ACTIVE.includes(state) && outcome.instead) {
    const old = await store.byId(outcome.instead.id);
    if (old && old.user_id === row.user_id) await giveBack(old, row, now);
  }
  if (age >= UNFINISHED_MS.from && age <= UNFINISHED_MS.to && state === 'asked') await tellAsked(row);
  if (state !== outcome.state) {
    const saved = await move(row, { state, ...(state === 'let_go' ? { ran_out: true } : {}) }, now);
    if (saved && state === 'let_go') {
      await freed(saved);
      // They did nothing, and the table is gone: said once, in the app, without a push.
      await tellPerson(saved, 'ran_out', { quiet: true });
    }
    return;
  }
  // A café that has left Pantopus holds nothing, and can't say so itself.
  if (ACTIVE.includes(state) && !(await cafeOf(row.subject.id))) {
    const saved = await move(row, { state: ['held', 'taken'].includes(state) ? 'fell_through' : 'said_no', answered_at: new Date(now).toISOString() }, now);
    if (saved) await tellPerson(saved, 'gone');
    return;
  }
  if (HELD.includes(state) && !outcome.reminded_at && Date.parse(outcome.hold_until) - now <= REMIND_MS && Date.parse(outcome.hold_until) - Date.parse(outcome.answered_at) > 2 * REMIND_MS) {
    const saved = await move(row, { reminded_at: new Date(now).toISOString() }, now);
    if (saved) await tellPerson(saved, 'reminder');
  }
}

/** Ends requests and holds whose time has come, and reminds an hour before a hold ends. It runs whatever the switch says. */
async function runTables({ now = Date.now() } = {}) {
  const rows = await store.read(store.rows().eq('status', 'waiting').order('due_at', { ascending: true }).limit(500));
  let failed = 0;
  for (const row of rows) {
    try {
      // eslint-disable-next-line no-await-in-loop -- a handful at a time
      await follow(row, now);
    } catch (err) {
      failed += 1;
      logger.warn('tables.follow_failed', { id: row.id, error: err.message });
    }
  }
  return { open: rows.length, failed };
}

module.exports = {
  KIND, PERMISSIONS, isOn, places, preview, ask, askAgain, act, keep, answer, noteAfterNo, ofPerson, viewForPerson, viewsForCafe, listForCafe, waitingAt, countWords, mine, lostFor, heldLine, keptLine, toldSince, rowForPlan, beforeChange, questionAfter, runTables, stateAt, clockOf: words.clockOf,
  // For the checks of this module alone.
  _internals: { answerBy, holdUntil, openTimes },
};
