'use strict';

/**
 * An account is being deleted (routes/users.js): nothing of the person stays on its street visits, its requests and their history. S0's rules of January 1, 2027:
 *
 *  - First everything is read, and nothing is changed while one visit isn't settled: a report that is open, work that began, money that is still on its way. Then the account stays, and its
 *    person reads that it has records to keep.
 *  - What is still to come ends as if they had left, and the crew hears of it once.
 *  - What is over keeps its date, its amounts and what the crew wrote and photographed. Whatever the person gave goes: who they are, where they live, their words, their pictures, their card.
 *  - Of each visit its history goes first, then its pictures, and last its own row, which says in that same write that it was cleared (`household_cleared_at`). Whatever fails ends the deletion with
 *    the account as it is. Said again, it goes on where it stopped.
 *
 * What stays elsewhere: bills and payments are the business's books, and a payment of the account's own keeps the account anyway (PAYMENT_HISTORY_RETAINED).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const store = require('./store');
const rules = require('./rules');
const photos = require('./photos');

const { CrewDayError } = rules;
const { everyRow } = require('./clock');

const TURNS = 5;
const PAID = ['paid', 'refunded'];
const SETTLED = [...rules.ENDED, 'paid', 'unverified'];
/** What stands in place of the person's own words, where a page shows a line for them. */
const GONE = 'Deleted together with its account.';
const nowIso = () => new Date().toISOString();
const keeps = () => new CrewDayError(409, 'ACCOUNT_RECORDS_RETAINED', "Your account has records we need to keep, so it can't be deleted in the app yet. Contact support to close it.");

const visitsOf = (userId) => everyRow(() => supabaseAdmin.from('CrewDayBooking').select('*').eq('household_user_id', userId), 'forget_visits');
const leavable = (b) => rules.LEAVABLE.includes(b.status) && !b.started_at;

/** Whether a bank still has something to say about this visit, or money of it is held. */
const moneyOpen = (b) => Boolean((b.hold_state === 'placed' && !PAID.includes(b.status)) || b.proposal?.letting_go || b.proposal?.late_holds?.length || b.proposal?.claim || b.extra?.claim
  || (!PAID.includes(b.status) && rules.extraHolds(b).length));
/** Whether this visit keeps its account for now. One that can still be left doesn't: leaving lets its hold go. */
function unsettled(b, debit) {
  const { claimLive } = require('./money');
  if (b.household_cleared_at) return false;
  if (b.problem_status === 'open' || require('./giveBack').pending(b) || require('./debits').busy(debit) || claimLive(b.hold_claimed_at) || claimLive(b.charge_claimed_at)) return true;
  return !leavable(b) && (!SETTLED.includes(b.status) || moneyOpen(b));
}
/** The person's visits as they are now; throws where one of them isn't settled. */
async function settledVisits(userId) {
  const visits = await visitsOf(userId);
  const debits = await require('./debits').ofMany(visits.map((b) => b.id));
  if (visits.some((b) => unsettled(b, debits.get(String(b.id))))) throw keeps();
  return visits;
}

// ── What is the person's, in JSON ──────────────────────────────

const CARD = ['payment_method_id', 'refused_card', 'card', 'card_brand', 'card_last4', 'wallet_setup'];
const WORDS = ['text', 'note', 'consent', 'name', 'email', 'phone', 'address'];
/** `value` without these keys, however deep they are. */
function without(value, keys) {
  if (Array.isArray(value)) return value.map((one) => without(one, keys));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)).map(([key, one]) => [key, without(one, keys)]));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** One line of the history that the household wrote, without what it gave. The line itself stays: what happened, and when. */
function lineWithout({ kind, data }) {
  const left = without(data || {}, [...CARD, ...WORDS, ...(kind === 'email_changed' ? ['from', 'to'] : [])]);
  return { ...left, ...(kind === 'message' ? { text: GONE } : kind === 'problem_note' ? { note: GONE } : {}) };
}
/** What the visit was to become: the crew's own words stay. */
function proposalWithout(proposal) {
  if (!proposal) return proposal;
  const { new_card: _card, share_address: _share, try: _try, ...rest } = without(proposal, CARD);
  const ask = rest.date_ask && { ...rest.date_ask, note: null };
  const mine = rest.case?.appeals?.household;
  const left = { ...rest, ...(ask ? { date_ask: ask } : {}), ...(mine ? { case: { ...rest.case, appeals: { ...rest.case.appeals, household: { ...mine, note: null } } } } : {}) };
  return Object.keys(left).length ? left : null;
}

// ── One visit ──────────────────────────────────────────────────

const history = (query, where) => everyRow(() => query(supabaseAdmin.from('CrewDayEvent').select('id, kind, data, crew_day_id, actor_role')), where);
async function writeLine(id, data) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').update({ data }).eq('id', id);
  if (error) throw store.unavailable('forget_history', error);
}
/** Takes the person's words out of these lines. */
async function clearLines(lines) {
  for (const line of lines.filter((one) => one.actor_role === 'household')) {
    const left = lineWithout(line);
    if (!same(left, line.data || {})) await writeLine(line.id, left); // eslint-disable-line no-await-in-loop -- one visit's lines
  }
}

/** Deletes every picture that the household sent for this visit, also one it never used. They lie under the day they were sent on, and only this visit can name them (photos.nameIn). */
async function clearPictures(booking, lines) {
  const theirs = (path) => /\/(request|problem)-[^/]+$/.test(path);
  const paths = new Set([...(booking.request_photo_paths || []), ...(booking.problem_photo_paths || [])].filter(theirs));
  if (photos.stores()) {
    for (const day of new Set([booking.crew_day_id, ...lines.map((line) => line.crew_day_id)].filter(Boolean).map(String))) {
      const folder = `crew-day/${day}/${booking.id}`;
      for (const file of await photos.inFolder(folder)) if (theirs(`/${file.name}`)) paths.add(`${folder}/${file.name}`); // eslint-disable-line no-await-in-loop -- one or two days
    }
  }
  // One that the storage doesn't have any more is as good as deleted. The visit names the others until all are gone, and the person presses again.
  let left = 0;
  for (const path of paths) await photos.remove(path).catch((err) => { if (![404, '404'].includes(err.statusCode) && !/not.?found/i.test(err.message)) left += 1; }); // eslint-disable-line no-await-in-loop -- a few
  if (left) { logger.error('crewDay.forget_pictures_left', { bookingId: booking.id, count: left }); throw store.unavailable('forget_picture', new Error(`${left} left`)); }
}

const NOWHERE = { home_id: null, address_line: null, address_city: null, address_state: null, address_zip: null, address_key: null, latitude: null, longitude: null };
/** The row's own fields, without the person. Written together with the mark, never apart from it: a row that carries it may be without a home in every state. */
function cleared(b) {
  return { ...NOWHERE, ...require('./accessNote').NONE, request_note: null, request_photo_paths: [], problem_note: null, problem_photo_paths: [],
    contact_name: null, contact_email: null, contact_verified_at: null, code_hash: null, code_sent_at: null, code_expires_at: null, link_version: require('./guests').pastEveryLink(b),
    payment_method_id: null, card_customer_id: null, card_brand: null, card_last4: null, consent_text: null, remind_next_season: false,
    ...(b.cancelled_by === 'household' && b.cancel_reason ? { cancel_reason: b.cancel_reason.split('|')[0] } : {}),
    proposal: proposalWithout(b.proposal), ...(b.extra ? { extra: without(b.extra, [...CARD, 'on']) } : {}), household_cleared_at: nowIso(), updated_at: nowIso() };
}
async function clearVisit(id) {
  for (let turn = 0; turn < TURNS; turn += 1) {
    /* eslint-disable no-await-in-loop -- the next turn only when something else changed the visit */
    const now = await require('./money').readBooking(id);
    if (!now || now.household_cleared_at) return;
    if (!SETTLED.includes(now.status) || unsettled(now, await require('./debits').of(id))) throw keeps();
    const lines = await history((q) => q.eq('booking_id', id), 'forget_history');
    await clearLines(lines);
    await clearPictures(now, lines);
    const { data, error } = await supabaseAdmin.from('CrewDayBooking').update(cleared(now)).eq('id', id).eq('updated_at', now.updated_at).is('household_cleared_at', null).select('id');
    if (error) throw store.unavailable('forget_visit', error);
    if (data.length) return;
    /* eslint-enable no-await-in-loop */
  }
  throw store.unavailable('forget_visit', new Error('it kept changing'));
}

// ── Requests, and other people's visits ────────────────────────

const OPEN_REQUEST = ['requested', 'offer_ready'];
// About half a mile: which part of town it was, and no home.
const coarse = (degrees) => Math.round(degrees * 100) / 100;
/** What crews and neighbors were told about a request names its street. */
async function clearNotices(requestId) {
  const { error } = await supabaseAdmin.from('Notification').delete().eq('metadata->>crew_day_id', String(requestId));
  if (error) throw store.unavailable('forget_notices', error);
}
/** One that waits is taken back, or goes on for the next home that joined it. One that is over keeps its service, its months and its city: neither its street nor its home. */
async function clearRequests(userId) {
  const requests = await everyRow(() => supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').eq('created_by', userId), 'forget_requests');
  for (const one of requests) {
    /* eslint-disable no-await-in-loop -- a person's few */
    if (OPEN_REQUEST.includes(one.status)) {
      await require('./requests').withdraw(one.id, userId);
      // On the same street its words stay true for whoever goes on with it.
      if ((await store.getDay(one.id, { kind: 'request' }))?.street_label !== one.street_label) await clearNotices(one.id);
      continue; // eslint-disable-line no-continue
    }
    await clearNotices(one.id);
    const { fit: _fit, ...pilot } = one.pilot || {};
    const { error } = await supabaseAdmin.from('CrewDay').update({ request_note: null, request_home_id: null, center_latitude: coarse(one.center_latitude), center_longitude: coarse(one.center_longitude), pilot,
      street_label: one.city.slice(0, 80), title: `${rules.SERVICES[one.service].label} in ${one.city}`.slice(0, 80), updated_at: nowIso() }).eq('id', one.id).eq('kind', 'request');
    if (error) throw store.unavailable('forget_request', error);
    /* eslint-enable no-await-in-loop */
  }
}
/** Who wanted a home that had its visit already (./people.js) stands beside somebody else's visit: that somebody tried stays, and no longer who. */
async function clearTries(userId, emails) {
  const second = (key, value) => history((q) => q.eq('kind', 'second_try').eq(`data->who->>${key}`, value), 'forget_tries');
  const found = [...await second('user_id', userId)];
  for (const email of emails) found.push(...await second('email', email)); // eslint-disable-line no-await-in-loop -- one or two
  for (const { id, data: { who: _who, ...rest } } of found) await writeLine(id, rest); // eslint-disable-line no-await-in-loop -- few
}

/** Everything of this person goes. Throws, with the account as it is, where something has to stay or can't be cleared now; `ended` on the error: how many coming visits were canceled before that. Answers that number. */
async function person(userId) {
  const before = await settledVisits(userId);
  // First, so that no place that gets free here goes to a reservation of the same person.
  await require('./reservations').forgetPerson(userId);
  let ended = 0;
  try {
    for (const visit of before.filter(leavable)) { await require('./bookings').leaveFor(userId, visit); ended += 1; } // eslint-disable-line no-await-in-loop -- a person's few visits
    await clearAll(userId, before);
    return ended;
  } catch (err) {
    // The account stays, and a visit that was still to come is canceled all the same: its person reads both.
    throw Object.assign(err, { ended });
  }
}
async function clearAll(userId, before) {
  // Read again: where a bank hasn't said that a hold is gone, its visit keeps the account until it has.
  const visits = await settledVisits(userId);
  await clearRequests(userId);
  await clearTries(userId, new Set(before.map((b) => b.contact_email).filter(Boolean)));
  for (const visit of visits) await clearVisit(visit.id); // eslint-disable-line no-await-in-loop
  await clearLines(await history((q) => q.eq('actor_user_id', userId).is('booking_id', null), 'forget_history'));
}

module.exports = { person, settled: settledVisits, lineWithout, proposalWithout };
