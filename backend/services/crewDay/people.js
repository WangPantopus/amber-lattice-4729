'use strict';

/**
 * Who was given a home's address or its gate note, tries by a second person, private links, and who was on the route: for staff
 * alone (docs/product/crew-day/README.md).
 *
 *  - Recorded is that the server handed something over: the person, the home, the part and the time. Never the address or the note
 *    itself, and not what somebody looked at: a phone without signal shows what it had.
 *  - Once for each person, home and part in an hour, on however many servers. Nobody's page waits for it, and none fails by it.
 *  - The household's own reading isn't recorded, nor where anybody is. The crew reads that a note is kept (`NOTE`).
 *  - A second person who wants the same home is refused without learning of the first. That it happened is kept, and never who it was.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const KINDS = { read: 'address_read', second: 'second_try', team: 'route_team', off: 'links_off' };
const NOTE = 'Pantopus keeps a note of who opened a home\'s address.';
const PARTS = { address: 'Address', access: 'Gate note' };
const ROLES = { planner: 'planner', worker: 'on the route', staff: 'Pantopus' };
const HOUR = 60 * 60 * 1000;
const AT_ONCE = 200;

function idOf(...parts) {
  const h = crypto.createHash('sha256').update(parts.join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/** Written once, whoever comes first. */
async function write(rows) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw store.unavailable('people_write', error);
}

// ── What was handed over ───────────────────────────────────────

let waiting = [];
// What this server wrote in this hour already.
let written = { hour: 0, ids: new Set() };
/** After the answer: everything one page gave goes in one write. */
function flush() {
  const rows = waiting;
  waiting = [];
  (async () => {
    for (let i = 0; i < rows.length; i += AT_ONCE) await write(rows.slice(i, i + AT_ONCE)); // eslint-disable-line no-await-in-loop -- one write for most pages
  })().catch((err) => {
    // Asked again, it is written then.
    for (const row of rows) written.ids.delete(row.id);
    logger.error('crewDay.address_read_unsaved', { reads: rows.length, error: err.message });
  });
}
/** `given`: { address, access }, true for what this reader was given of this home just now. */
function handedOver(day, booking, { userId, role }, given) {
  if (!userId) return;
  const hour = Math.floor(Date.now() / HOUR);
  if (written.hour !== hour) written = { hour, ids: new Set() };
  for (const part of Object.keys(PARTS).filter((one) => given[one])) {
    const id = idOf(KINDS.read, userId, booking.id, part, hour);
    if (written.ids.has(id)) continue; // eslint-disable-line no-continue
    written.ids.add(id);
    if (!waiting.length) setImmediate(flush);
    waiting.push({ id, crew_day_id: day.id, booking_id: booking.id, actor_user_id: userId, actor_role: role === 'staff' ? 'operator' : 'crew', kind: KINDS.read, visible_to: 'operator', data: { part, role } });
  }
}

/** Somebody else wanted a home that has its visit already. Kept with the first visit, once in an hour. */
async function secondTry(refused) {
  if (!refused.address_key) return;
  const { data: first, error } = await supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id').eq('crew_day_id', refused.crew_day_id).eq('address_key', refused.address_key).neq('id', refused.id)
    .not('status', 'in', '(unverified,question,cancelled,declined,refunded)').limit(1).maybeSingle();
  if (error) throw store.unavailable('second_try', error);
  if (first) await write([{ id: idOf(KINDS.second, first.id, Math.floor(Date.now() / HOUR)), crew_day_id: first.crew_day_id, booking_id: first.id, actor_user_id: null, actor_role: 'system', kind: KINDS.second, visible_to: 'operator', data: { signed_in: Boolean(refused.household_user_id) } }]);
}

/** The people on a day's route changed. */
async function teamChanged(day, before, after, userId) {
  const [was, now] = [(before || []).map(String), (after || []).map(String)];
  const [on, off] = [now.filter((id) => !was.includes(id)), was.filter((id) => !now.includes(id))];
  if (on.length || off.length) await write([{ id: crypto.randomUUID(), crew_day_id: day.id, booking_id: null, actor_user_id: userId, actor_role: 'crew', kind: KINDS.team, visible_to: 'operator', data: { on, off } }]);
}

// ── Staff ──────────────────────────────────────────────────────

/** A private link once more, to the address on the visit and no other. The answer is the same whether there is one or not. */
async function linkAgain(userId, body = {}) {
  const answer = require('./links').again(body);
  logger.info('crewDay.link_again_by_staff', { userId });
  return answer;
}

/** Every private link of a guest's visit stops working, and a new one goes to its own address. */
async function linksOff(bookingId, userId, body = {}) {
  const why = String(body.why || '').trim().slice(0, 1000);
  if (why.length < 5) throw new CrewDayError(422, 'VALIDATION', 'Write down why, in a few words.', { field: 'why' });
  const money = require('./money');
  const booking = await money.readBooking(bookingId);
  if (!booking) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  if (booking.household_user_id || !booking.contact_verified_at) throw new CrewDayError(409, 'NOT_A_GUEST', 'This visit is in an account and has no private link.');
  const day = await store.getDay(booking.crew_day_id);
  const off = await money.patch(booking.id, { link_version: require('./guests').pastEveryLink(booking) }, (q) => q.eq('link_version', booking.link_version).is('household_user_id', null));
  if (!off) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  await write([{ id: crypto.randomUUID(), crew_day_id: day.id, booking_id: booking.id, actor_user_id: userId, actor_role: 'operator', kind: KINDS.off, visible_to: 'operator', data: { why } }]);
  await require('./notices').linkAgain(day, off);
  return page(booking.id);
}

/** GET /api/admin/street-days/visits/:id/people */
async function page(bookingId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(bookingId))) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  const booking = await require('./money').readBooking(bookingId);
  if (!booking) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  const day = await store.getDay(booking.crew_day_id);
  const events = () => supabaseAdmin.from('CrewDayEvent').select('id, kind, actor_user_id, actor_role, data, created_at').order('created_at', { ascending: false }).limit(300);
  const [mine, team] = await Promise.all([events().eq('booking_id', booking.id).in('kind', [KINDS.read, KINDS.second, KINDS.off, 'link_again', 'link_sent', 'email_changed']), events().eq('crew_day_id', day.id).is('booking_id', null).eq('kind', KINDS.team)]);
  for (const read of [mine, team]) if (read.error) throw store.unavailable('people_read', read.error);
  const ids = [...new Set([...(day.assigned_user_ids || []), ...mine.data.map((e) => e.actor_user_id), ...team.data.flatMap((e) => [e.actor_user_id, ...e.data.on, ...e.data.off])].filter(Boolean).map(String))];
  const { data: people, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('User').select('id, name, username').in('id', some));
  if (error) throw store.unavailable('people_names', error);
  const names = new Map(people.map((u) => [String(u.id), u.name || u.username || 'Someone']));
  const nameOf = (id) => names.get(String(id)) || 'A deleted account';
  const at = (e) => ({ at: e.created_at, at_text: rules.formatDeadline(e.created_at, day.timezone) });
  const of = (...kinds) => mine.data.filter((e) => kinds.includes(e.kind));
  const reads = of(KINDS.read);
  const lastBy = (id) => reads.find((e) => String(e.actor_user_id) === id) || null;
  const said = { [KINDS.off]: (e) => `Turned off by ${nameOf(e.actor_user_id)}: ${e.data.why}`, link_again: () => 'The guest asked for the link again', link_sent: () => 'A private link was sent', email_changed: () => 'The guest changed the email' };
  const now = (day.assigned_user_ids || []).map(String);
  const gone = new Map();
  for (const e of [...team.data].reverse()) for (const id of e.data.off) gone.set(String(id), e);
  const last = (id) => (lastBy(id) ? ` Last given something ${rules.formatDeadline(lastBy(id).created_at, day.timezone)}.` : ' Was given nothing.');
  return {
    booking_id: booking.id, case_no: require('./caseFile').numberOf(booking), note: 'What the server gave. A phone without signal may show it longer.',
    reads: reads.map((e) => ({ ...at(e), who: `${nameOf(e.actor_user_id)}, ${ROLES[e.data.role] || 'crew'}`, what: PARTS[e.data.part] })),
    tries: of(KINDS.second).map((e) => ({ ...at(e), text: `Somebody else ${e.data.signed_in ? 'with an account' : 'without an account'} wanted this home. They read only that it couldn't be finished online.` })),
    links: { guest: !booking.household_user_id, can_turn_off: !booking.household_user_id && Boolean(booking.contact_verified_at), events: of(KINDS.off, 'link_again', 'link_sent', 'email_changed').map((e) => ({ ...at(e), text: said[e.kind](e) })) },
    team: [...now.map((id) => ({ who: nameOf(id), on: true, text: `On the route.${last(id)}` })),
      ...[...gone].filter(([id]) => !now.includes(id)).map(([id, e]) => ({ who: nameOf(id), on: false, text: `Off the route since ${rules.formatDeadline(e.created_at, day.timezone)}.${last(id)}` }))],
  };
}

module.exports = { NOTE, handedOver, secondTry, teamChanged, linkAgain, linksOff, page };
