'use strict';

/**
 * A difference in the money that two people settle in writing (docs/product/crew-day/README.md), for when the records will never agree by themselves.
 *
 *  - One person of finance writes the cause, what proves it and how much is gone for good. The founder, who has to be somebody else, confirms
 *    exactly that. One of them alone changes nothing, and both type the sum.
 *  - The difference stays in the report, as settled, with both people, the cents and the date. It holds for what it was: when a sum of it moves,
 *    it is open again (./moneyCheck.js, markOf).
 *  - What is gone counts as a loss of the pilot, and stays one whatever becomes of the difference later: `losses`.
 *  - No money moves by it. Kept in the history of the day it is about, or the newest one, for staff alone. Nothing here changes or deletes a word of it.
 *
 * Settings, both the founder's: CREW_DAY_FINANCE=<user ids, commas>, CREW_DAY_FOUNDER=<user id>. Without them nobody can.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const clock = require('./clock');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const KINDS = { cause: 'money_cause', settled: 'money_settled' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ids = (name) => String(process.env[name] || '').toLowerCase().split(',').map((id) => id.trim()).filter((id) => UUID.test(id));
const isFinance = (userId) => ids('CREW_DAY_FINANCE').includes(String(userId).toLowerCase());
// One person. Two names there are a mistake, and then it is nobody.
const isFounder = (userId) => { const named = ids('CREW_DAY_FOUNDER'); return named.length === 1 && named[0] === String(userId).toLowerCase(); };
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const GONE = () => new CrewDayError(409, 'CHANGED', 'This difference isn\'t what it was. Refresh and look at it again.');

async function events(kind) {
  const rows = await clock.everyRow(() => supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, data, actor_user_id, created_at').eq('kind', kind), kind);
  return rows.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}
/** Map of a difference's mark → who settled it: { cents, lost_cents, cause, proof, written_by, written_at, confirmed_by, confirmed_at }. */
async function settled() {
  return new Map((await events(KINDS.settled)).map(({ data: { mark, key: _key, what: _what, cause_id: _cause, payment_id: _payment, booking_id: _booking, day_id: _day, ...said }, created_at: at }) => [mark, { ...said, confirmed_at: at }]));
}
/** What is gone for good, for the pilot's sum of losses: [{ key, payment_id, booking_id, day_id, cents }]. Settled anew, a difference counts once, at the most that was ever said of it. */
async function losses() {
  const most = new Map();
  for (const { data } of await events(KINDS.settled)) if (data.lost_cents > (most.get(data.key)?.cents || 0)) most.set(data.key, { key: data.key, payment_id: data.payment_id, booking_id: data.booking_id, day_id: data.day_id, cents: data.lost_cents });
  return [...most.values()];
}
/** Causes that wait for the founder, the newest for each difference. */
async function written() {
  const [causes, done] = await Promise.all([events(KINDS.cause), settled()]);
  return [...new Map(causes.map((one) => [one.data.mark, one])).values()].filter((one) => !done.has(one.data.mark)).reverse()
    .map((one) => ({ cause_id: one.id, mark: one.data.mark, what: one.data.what, cents: one.data.cents, lost_cents: one.data.lost_cents, cause: one.data.cause, proof: one.data.proof, payment_id: one.data.payment_id, booking_id: one.data.booking_id, written_by: one.data.written_by, written_at: one.created_at }));
}
const openOne = async (mark) => (await require('./moneyCheck').openNow()).open.find((one) => one.mark === mark) || null;

async function dayFor(dayId) {
  if (dayId && await store.getDay(dayId, { kind: 'offer' })) return dayId;
  const { data, error } = await supabaseAdmin.from('CrewDay').select('id').eq('kind', 'offer').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable('money_settled_day', error);
  if (!data) throw new CrewDayError(409, 'NO_DAY', 'There is no Crew Day yet to keep it with.');
  return data.id;
}

/** POST /money-check/cause { mark, cents, lost_cents, cause, proof }: finance. It settles nothing by itself. */
async function write(userId, body = {}) {
  if (!isFinance(userId)) throw new CrewDayError(403, 'NOT_FINANCE', 'Only the people named for finance can write this.');
  const said = Object.fromEntries(['cause', 'proof'].map((key) => [key, String(body[key] || '').trim().slice(0, 2000)]));
  if (said.cause.length < 20) throw invalid('Write what happened, and why the records will never agree.', 'cause');
  if (said.proof.length < 10) throw invalid('Write what proves it, such as the bank\'s number of the payment.', 'proof');
  const one = await openOne(String(body.mark || ''));
  if (!one) throw GONE();
  if (body.cents !== one.cents) throw invalid('Type the difference as it stands in the report.', 'cents');
  if (!Number.isInteger(body.lost_cents) || body.lost_cents < 0 || body.lost_cents > one.cents) throw invalid('Say how much of it is gone for good, from nothing to all of it.', 'lost_cents');
  const id = crypto.randomUUID();
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ id, crew_day_id: await dayFor(one.day_id), actor_user_id: userId, actor_role: 'operator', kind: KINDS.cause, visible_to: 'operator',
    data: { mark: one.mark, key: one.key, what: one.what, cents: one.cents, lost_cents: body.lost_cents, ...said, payment_id: one.payment_id, booking_id: one.booking_id, day_id: one.day_id || null, written_by: userId } });
  if (error) throw store.unavailable(KINDS.cause, error);
  return { cause_id: id };
}

/** POST /money-check/confirm { cause_id, cents, lost_cents }: the founder, for exactly what was written and still stands. */
async function confirm(userId, body = {}) {
  if (!isFounder(userId)) throw new CrewDayError(403, 'NOT_FOUNDER', 'Only the founder can confirm this.');
  const causes = await events(KINDS.cause);
  const cause = causes.find((one) => one.id === String(body.cause_id || ''));
  if (!cause) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find what was written.');
  if (String(cause.data.written_by).toLowerCase() === String(userId).toLowerCase()) throw new CrewDayError(409, 'SAME_PERSON', 'It takes two people. Somebody else has to write the cause.');
  // Written anew meanwhile: the founder reads that one first.
  if (causes.filter((one) => one.data.mark === cause.data.mark).pop().id !== cause.id) throw GONE();
  if (body.cents !== cause.data.cents) throw invalid('Type the difference as it stands in the report.', 'cents');
  if (body.lost_cents !== cause.data.lost_cents) throw invalid('Type how much is gone for good, as it was written.', 'lost_cents');
  if ((await settled()).has(cause.data.mark)) return { settled: true };
  if (!(await openOne(cause.data.mark))) {
    // Tapped twice, and the first of the two settled it while this one looked.
    if ((await settled()).has(cause.data.mark)) return { settled: true };
    throw GONE();
  }
  const h = crypto.createHash('sha256').update(`${KINDS.settled}|${cause.id}`).digest('hex');
  const { error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`, crew_day_id: cause.crew_day_id, actor_user_id: userId, actor_role: 'operator', kind: KINDS.settled, visible_to: 'operator',
    data: { ...cause.data, cause_id: cause.id, written_at: cause.created_at, confirmed_by: userId } }], { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw store.unavailable(KINDS.settled, error);
  require('./moneyCheck').forget();
  return { settled: true };
}

module.exports = { settled, losses, written, write, confirm };
