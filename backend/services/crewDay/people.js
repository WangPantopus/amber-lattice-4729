'use strict';

/**
 * Who was given somebody else's address or the way in, tries by a second person, private links, and who was on the route
 * (docs/product/crew-day/README.md). For investigators at Pantopus alone.
 *
 *  - Each time the server hands over a home's exact address or its access note to anybody but its own household: who, as what, for
 *    which business and home, when, which part, and why it was allowed. Never the address, a code or the note itself.
 *  - Nobody's page waits for it and none fails by it. It says what the server gave: a phone without signal may show it longer.
 *  - The crew reads that a note is kept (`NOTE`), on the day's page and in a notice and an email when a day opens, so that it doesn't
 *    depend on the app. Where anybody is isn't recorded.
 *  - Reading it needs a name on the founder's list (CREW_DAY_INVESTIGATORS, user ids with commas; empty means nobody) and is
 *    recorded itself.
 *  - A second person who wants the same home is refused without learning of the first, and nobody learns of the second. An
 *    investigator can have the least that is needed to settle a conflict between two proven contacts, with a reason that is
 *    written down first. No home, crew or person who types an address ever does.
 *  - It is forgotten in time (`KEPT_DAYS`): what a dispute about a visit can still need outlives the 120 days a bank has.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const KINDS = { read: 'address_read', second: 'second_try', team: 'route_team', off: 'links_off', viewed: 'people_viewed', revealed: 'identity_revealed' };
const KEPT_DAYS = { [KINDS.read]: 180, [KINDS.team]: 180, [KINDS.viewed]: 365, [KINDS.revealed]: 365, identity: 90 };
const NOTE = 'Pantopus keeps a note of who opened a home\'s address.';
const PARTS = { address: 'Address', access: 'Gate note' };
const REASONS = { price: 'the home shared it for its price', planning: 'plans the route, from 48 hours before', route: 'works the route, from the evening before', at_work: 'work had begun', return_visit: 'agreed return visit', staff: 'support' };
const ROLES = { planner: 'planner', worker: 'on the route', staff: 'Pantopus' };
const HOUR = 60 * 60 * 1000;
const AT_ONCE = 200;
// A page that stays open asks again every 30 seconds. One row stands for everything one reader was given in these ten minutes.
const SLOT_MINUTES = 10;
const slotOf = (ms) => Math.floor(ms / (SLOT_MINUTES * 60 * 1000));
const MOST = 50000;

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
// Who was told by this server that a note is kept. The notice itself goes to each person once.
const told = new Set();
/** After the answer: everything one page gave goes in one write, and once more when that failed. */
function flush() {
  const rows = waiting;
  waiting = [];
  (async () => {
    for (let i = 0; i < rows.length; i += AT_ONCE) {
      const some = rows.slice(i, i + AT_ONCE);
      /* eslint-disable no-await-in-loop -- one write for most pages */
      await write(some).catch(async () => { await new Promise((resolve) => { setTimeout(resolve, 2000); }); await write(some); });
      /* eslint-enable no-await-in-loop */
    }
  })().catch((err) => logger.error('crewDay.address_read_unsaved', { reads: rows.length, error: err.message }));
}
/** `given`: { address, access }, true for what this reader was given of this home just now. `reason`: a key of REASONS. */
function handedOver(day, booking, { userId, role, reason }, given) {
  if (!userId) return;
  // Everybody hears it when a day opens or when they are put on its route; whoever joined the team since then hears it now.
  if (role !== 'staff' && (given.address || given.access) && !told.has(String(userId))) {
    told.add(String(userId));
    setImmediate(() => require('./notices').addressNote(day, [String(userId)]).catch(() => told.delete(String(userId))));
  }
  const now = Date.now();
  for (const part of Object.keys(PARTS).filter((one) => given[one])) {
    if (!waiting.length) setImmediate(flush);
    // Its id is its slot's, so the database keeps the first and nothing here remembers one: when a write failed, the next refresh makes it good.
    const id = idOf(KINDS.read, booking.id, userId, role, part, reason, day.business_user_id, slotOf(now));
    waiting.push({ id, crew_day_id: day.id, booking_id: booking.id, actor_user_id: userId, actor_role: role === 'staff' ? 'operator' : 'crew', kind: KINDS.read, visible_to: 'operator', created_at: new Date(now).toISOString(), data: { part, role, reason, business_id: day.business_user_id } });
  }
}

/** Somebody else, whose contact is proven, wanted a home that has its visit already. Kept with the first visit, once for each person and day. */
async function secondTry(refused) {
  if (!refused.address_key) return;
  const { data: first, error } = await supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id').eq('crew_day_id', refused.crew_day_id).eq('address_key', refused.address_key).neq('id', refused.id)
    .not('status', 'in', '(unverified,question,cancelled,declined,refunded)').limit(1).maybeSingle();
  if (error) throw store.unavailable('second_try', error);
  if (first) await write([{ id: idOf(KINDS.second, first.id, refused.household_user_id || refused.contact_email, Math.floor(Date.now() / (24 * HOUR))), crew_day_id: first.crew_day_id, booking_id: first.id, actor_user_id: null, actor_role: 'system', kind: KINDS.second, visible_to: 'operator', 
    // Kept apart from everything a page reads, for `reveal` alone, and forgotten first.
    data: { signed_in: Boolean(refused.household_user_id), who: refused.household_user_id ? { user_id: refused.household_user_id } : { name: refused.contact_name, email: refused.contact_email } } }]);
}

/** The people on a day's route changed. */
async function teamChanged(day, before, after, userId) {
  const [was, now] = [(before || []).map(String), (after || []).map(String)];
  const [on, off] = [now.filter((id) => !was.includes(id)), was.filter((id) => !now.includes(id))];
  if (on.length) await require('./notices').addressNote(day, on).catch((err) => logger.warn('crewDay.address_note_untold', { crewDayId: day.id, error: err.message }));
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
  // On record before it counts, and taken back when nothing was turned off.
  const id = crypto.randomUUID();
  await write([{ id, crew_day_id: day.id, booking_id: booking.id, actor_user_id: userId, actor_role: 'operator', kind: KINDS.off, visible_to: 'operator', data: { why } }]);
  const undo = async () => { await supabaseAdmin.from('CrewDayEvent').delete().eq('id', id); };
  const off = await money.patch(booking.id, { link_version: require('./guests').pastEveryLink(booking) }, (q) => q.eq('link_version', booking.link_version).is('household_user_id', null)).catch(async (err) => { await undo(); throw err; });
  if (!off) { await undo(); throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.'); }
  const sent = await require('./notices').linkRenewed(day, off).catch((err) => { logger.warn('crewDay.new_link_unsent', { bookingId, error: err.message }); return false; });
  return { sent, text: sent ? 'The old links are off. A new one is on its way to the address on the visit.' : 'The old links are off, but the new one couldn\'t be sent, so the guest has none that works. Do this once more to send another.' };
}

const investigators = () => new Set(String(process.env.CREW_DAY_INVESTIGATORS || '').toLowerCase().split(',').map((id) => id.trim()).filter(Boolean));
const mayInvestigate = (userId) => investigators().has(String(userId).toLowerCase());
function mustInvestigate(userId) {
  if (!mayInvestigate(userId)) throw new CrewDayError(403, 'NOT_INVESTIGATOR', 'Only people the founder named may open this. Ask one of them.');
}

/**
 * POST /visits/:id/tries/:tryId/reveal { why }: the name and the contact of the second person, once, for a conflict between two
 * proven contacts. Written down first: what can't be written isn't shown.
 */
async function reveal(bookingId, tryId, userId, body = {}) {
  mustInvestigate(userId);
  const why = String(body.why || '').trim().slice(0, 1000);
  if (why.length < 10) throw new CrewDayError(422, 'VALIDATION', 'Write down why you need to know, in a sentence.', { field: 'why' });
  const uuid = /^[0-9a-f-]{36}$/i;
  const booking = uuid.test(String(bookingId)) ? await require('./money').readBooking(bookingId) : null;
  const { data: tried, error } = booking && uuid.test(String(tryId)) ? await supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, data').eq('id', tryId).eq('booking_id', booking.id).eq('kind', KINDS.second).maybeSingle() : { data: null };
  if (error) throw store.unavailable('reveal_read', error);
  if (!tried) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that try.');
  if (!booking.household_user_id && !booking.contact_verified_at) throw new CrewDayError(409, 'NOT_VERIFIED', 'The first contact isn\'t proven, so there is no conflict to settle.');
  if (!tried.data.who) throw new CrewDayError(410, 'FORGOTTEN', 'This is no longer kept.');
  await write([{ id: crypto.randomUUID(), crew_day_id: tried.crew_day_id, booking_id: booking.id, actor_user_id: userId, actor_role: 'operator', kind: KINDS.revealed, visible_to: 'operator', data: { try_id: tried.id, why } }]);
  let { who } = tried.data;
  if (who.user_id) {
    const { data: user, error: unread } = await supabaseAdmin.from('User').select('name, email').eq('id', who.user_id).maybeSingle();
    if (unread) throw store.unavailable('reveal_user', unread);
    who = user;
  }
  return { who: who ? { name: who.name || null, email: who.email || null } : null, text: who ? 'Write to each of them alone, and never mention the other or their booking.' : 'This account doesn\'t exist any more.' };
}

/** Once a day: what has been kept long enough goes. Answers how many. */
async function forget(now = Date.now()) {
  let gone = 0;
  const before = (days) => new Date(now - days * 24 * HOUR).toISOString();
  for (const kind of [KINDS.read, KINDS.team, KINDS.viewed, KINDS.revealed]) {
    const { count, error } = await supabaseAdmin.from('CrewDayEvent').delete({ count: 'exact' }).eq('kind', kind).lt('created_at', before(KEPT_DAYS[kind])); // eslint-disable-line no-await-in-loop -- four
    if (error) throw store.unavailable('people_forget', error);
    gone += count || 0;
  }
  const { data: tries, error } = await supabaseAdmin.from('CrewDayEvent').select('id, data').eq('kind', KINDS.second).not('data->who', 'is', null).lt('created_at', before(KEPT_DAYS.identity)).limit(500);
  if (error) throw store.unavailable('people_forget', error);
  for (const one of tries) {
    const { who: _who, ...rest } = one.data;
    const { error: kept } = await supabaseAdmin.from('CrewDayEvent').update({ data: rest }).eq('id', one.id); // eslint-disable-line no-await-in-loop -- few
    if (kept) throw store.unavailable('people_forget', kept);
    gone += 1;
  }
  return gone;
}

/** Every row of a kind, the newest first, however many: { rows, more }. */
async function everything(query) {
  const rows = [];
  for (let from = 0; from < MOST; from += 1000) {
    const { data, error } = await query().order('created_at', { ascending: false }).order('id').range(from, from + 999); // eslint-disable-line no-await-in-loop -- one page after the other
    if (error) throw store.unavailable('people_read', error);
    rows.push(...data);
    if (data.length < 1000) return { rows, more: false };
  }
  return { rows, more: true };
}
/** "Tue, Dec 29 at 4:51 PM, until at least 5:22 PM" */
function rangeText(from, to, timezone) {
  const [start, end] = [rules.formatDeadline(from, timezone), rules.formatDeadline(to, timezone)];
  return start === end ? start : `${start}, until at least ${start.split(' at ')[0] === end.split(' at ')[0] ? rules.formatTime(to, timezone) : end}`;
}
/**
 * The same person, role, part, reason and business in the same slot or the next is one stretch: [{ from, to, e }], the latest first. By
 * slot and not by minutes: the first reads of two slots side by side can be almost twenty minutes apart. `to` is the first read of its
 * last slot, so it went on at least until then. Rows from before the slots, one for every read, join by the same rule.
 */
function stretches(rows) {
  const open = new Map();
  const out = [];
  for (const e of [...rows].reverse()) {
    const key = [e.actor_user_id, e.data.role, e.data.part, e.data.reason, e.data.business_id].join('|');
    const last = open.get(key);
    if (last && slotOf(Date.parse(e.created_at)) - slotOf(Date.parse(last.to)) <= 1) { last.to = e.created_at; continue; } // eslint-disable-line no-continue
    const one = { from: e.created_at, to: e.created_at, e };
    open.set(key, one);
    out.push(one);
  }
  return out.sort((a, b) => Date.parse(b.to) - Date.parse(a.to));
}

/** GET /api/admin/street-days/visits/:id/people */
async function page(bookingId, userId) {
  mustInvestigate(userId);
  if (!/^[0-9a-f-]{36}$/i.test(String(bookingId))) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  const booking = await require('./money').readBooking(bookingId);
  if (!booking) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  const day = await store.getDay(booking.crew_day_id);
  // That somebody reads it is kept too, before anything is shown.
  await write([{ id: crypto.randomUUID(), crew_day_id: day.id, booking_id: booking.id, actor_user_id: userId, actor_role: 'operator', kind: KINDS.viewed, visible_to: 'operator', data: {} }]);
  const events = () => supabaseAdmin.from('CrewDayEvent').select('id, kind, actor_user_id, actor_role, data, created_at');
  const [given, rest, changes] = await Promise.all([everything(() => events().eq('booking_id', booking.id).eq('kind', KINDS.read)),
    everything(() => events().eq('booking_id', booking.id).in('kind', [KINDS.second, KINDS.off, KINDS.viewed, KINDS.revealed, 'link_again', 'link_sent', 'email_changed'])), everything(() => events().eq('crew_day_id', day.id).is('booking_id', null).eq('kind', KINDS.team))]);
  const mine = { data: [...given.rows, ...rest.rows] };
  const team = { data: changes.rows };
  const ids = [...new Set([...(day.assigned_user_ids || []), ...mine.data.map((e) => e.actor_user_id), ...team.data.flatMap((e) => [e.actor_user_id, ...e.data.on, ...e.data.off])].filter(Boolean).map(String))];
  const { data: people, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('User').select('id, name, username').in('id', some));
  if (error) throw store.unavailable('people_names', error);
  const names = new Map(people.map((u) => [String(u.id), u.name || u.username || 'Someone']));
  const nameOf = (id) => names.get(String(id)) || 'A deleted account';
  const at = (e) => ({ at: e.created_at, at_text: rules.formatDeadline(e.created_at, day.timezone) });
  const of = (...kinds) => mine.data.filter((e) => kinds.includes(e.kind));
  const reads = of(KINDS.read);
  const lastBy = (id) => reads.find((e) => String(e.actor_user_id) === id) || null;
  const { masked } = require('./links');
  const said = { [KINDS.off]: (e) => `Turned off by ${nameOf(e.actor_user_id)}: ${e.data.why}`, link_again: () => 'Somebody asked for the link again with this email', link_sent: () => 'A private link was sent', email_changed: (e) => `Somebody with the link changed the email to ${masked(e.data.to)}` };
  const moved = of('email_changed')[0];
  const { data: owner, error: unnamed } = booking.household_user_id ? await supabaseAdmin.from('User').select('name, email').eq('id', booking.household_user_id).maybeSingle() : { data: { name: booking.contact_name, email: booking.contact_email } };
  if (unnamed) throw store.unavailable('people_owner', unnamed);
  const now = (day.assigned_user_ids || []).map(String);
  const gone = new Map();
  for (const e of [...team.data].reverse()) for (const id of e.data.off) gone.set(String(id), e);
  const last = (id) => (lastBy(id) ? ` Last on record ${rules.formatDeadline(lastBy(id).created_at, day.timezone)}.` : ' Nothing is on record.');
  return {
    booking_id: booking.id, case_no: require('./caseFile').numberOf(booking), who_text: booking.household_cleared_at ? 'A deleted account' : owner?.name || null, day_text: `${day.title}, ${rules.formatDay(booking.service_date)}`, email_masked: masked(owner?.email) || null, note: `What the server gave. A phone without signal may show it longer. It is written down once for every ${SLOT_MINUTES} minutes, so somebody may have been given it up to ${SLOT_MINUTES} minutes after the last time shown. A page that stays open asks again by itself.${given.more || rest.more || changes.more ? ' There are older records that don\'t fit here.' : ''}`,
    reads: stretches(reads).map(({ from, to, e }) => ({ at: from, until_at_least: to, at_text: rangeText(from, to, day.timezone), who: `${nameOf(e.actor_user_id)}, ${ROLES[e.data.role] || 'crew'}`, what: PARTS[e.data.part], why: REASONS[e.data.reason] || null, business_id: e.data.business_id || null })),
    tries: of(KINDS.second).map((e) => ({ id: e.id, ...at(e), can_reveal: Boolean(e.data.who) && Boolean(booking.household_user_id || booking.contact_verified_at), text: `Another person, or the same household with another email, wanted this home ${e.data.signed_in ? 'with an account' : 'without an account'}. They read only that it couldn't be finished online.` })),
    links: { guest: !booking.household_user_id, can_turn_off: !booking.household_user_id && Boolean(booking.contact_verified_at),
      email_changed_text: moved && !booking.household_user_id ? `Somebody with the link changed the email to ${masked(moved.data.to)}, ${rules.formatDeadline(moved.created_at, day.timezone)}. A new link goes there.` : null, events: of(KINDS.off, 'link_again', 'link_sent', 'email_changed').map((e) => ({ ...at(e), text: said[e.kind](e) })) },
    staff: of(KINDS.viewed, KINDS.revealed).map((e) => ({ ...at(e), text: e.kind === KINDS.viewed ? `${nameOf(e.actor_user_id)} opened this page` : `${nameOf(e.actor_user_id)} was told who the second person was: ${e.data.why}` })),
    // An ordinary opening is written down after the answer, with one more try: nobody may read this list as complete.
    kept_text: `Openings are recorded as well as we can; one can be missing. Kept ${KEPT_DAYS[KINDS.read]} days, a second person's contact ${KEPT_DAYS.identity}.`,
    team: [...now.map((id) => ({ who: nameOf(id), on: true, text: `On the route.${last(id)}` })),
      ...[...gone].filter(([id]) => !now.includes(id)).map(([id, e]) => ({ who: nameOf(id), on: false, text: `Off the route since ${rules.formatDeadline(e.created_at, day.timezone)}.${last(id)}` }))],
  };
}

module.exports = { NOTE, KEPT_DAYS, mayInvestigate, reveal, forget, handedOver, secondTry, teamChanged, linkAgain, linksOff, page };
