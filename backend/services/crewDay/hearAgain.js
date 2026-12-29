'use strict';

/**
 * Past customers a crew may invite to a new Crew Day (docs/product/crew-day/README.md): only those who said they want to hear.
 *
 *  - The yes is given on a paid visit, beside nothing else that has to be answered. Nobody is asked twice, and saying
 *    nothing is a no. It counts for this crew alone, whichever of its visits it was said on, and ends when it is taken
 *    back, by the switch or from any such email, or when the home blocks the crew.
 *  - "Remind me next season" is something else and is no yes here.
 *  - It is kept in the visit's own history, the newest word counts. The crew reads who may be invited as a street, a kind of
 *    work and a date: no name, no house number, no email, and never who said no.
 *  - Each home hears once for each day, however often and by however many the button is tapped.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const guests = require('./guests');

const { CrewDayError } = rules;
const KIND = 'hear_again';
const INVITED = 'invited_past';
// A visit longer ago than this is no reason to write.
const WORKED_WITHIN_DAYS = 400;
const PAGE = 1000;
const IDS_AT_ONCE = 100;
const ON_THE_VISIT = 'id, crew_day_id, household_user_id, contact_email';

/** Who a visit belongs to, the same person on all of them: the account, or a guest's address. */
const personOf = (b) => (b.household_user_id ? `account:${b.household_user_id}` : b.contact_email ? `guest:${b.contact_email}` : null);
const homesText = (n) => `${n} ${n === 1 ? 'home' : 'homes'}`;

// ── The home's yes ─────────────────────────────────────────────

/** What was said to this crew, the newest first: [{ on, person }]. `booking`: only by the person of that visit. */
async function said(businessUserId, booking = null) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    let query = supabaseAdmin.from('CrewDayEvent').select(`id, data, created_at, day:crew_day_id!inner(business_user_id), booking:booking_id!inner(${ON_THE_VISIT})`)
      .eq('kind', KIND).eq('day.business_user_id', businessUserId);
    if (booking) query = booking.household_user_id ? query.eq('booking.household_user_id', booking.household_user_id) : query.is('booking.household_user_id', null).eq('booking.contact_email', booking.contact_email);
    const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + PAGE - 1); // eslint-disable-line no-await-in-loop
    if (error) throw store.unavailable(KIND, error);
    out.push(...(data || []).map((e) => ({ on: e.data?.on === true, booking: e.booking, person: personOf(e.booking) })));
    if (booking || (data || []).length < PAGE) return out;
  }
}

const isOn = async (booking, day) => (await said(day.business_user_id, booking))[0]?.on === true;

/** Written down, or it didn't happen: a no that was lost would go on sending. */
async function write(booking, on, by) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: booking.crew_day_id, booking_id: booking.id, actor_user_id: by === 'household' ? booking.household_user_id : null, actor_role: by, kind: KIND, data: { on }, visible_to: 'household' });
  if (error) throw store.unavailable(KIND, error);
}

/** Nothing else on the visit waits for the household or for its money. */
const mayBeAsked = (booking) => booking.status === 'paid' && Boolean(personOf(booking)) && booking.problem_status !== 'open' && !require('./giveBack').pending(booking);
const blocked = (booking, day) => (booking.household_user_id ? blockService.hasBlocked(booking.household_user_id, day.business_user_id) : false);

/**
 * The switch on the household's page: { on, title, text }, or null. Nobody is asked while something else waits, but a yes
 * can be taken back whatever does. The page never waits for it.
 */
async function view(booking, day, crewName) {
  if (!['paid', 'refunded'].includes(booking.status) || !personOf(booking)) return null;
  try {
    if (await blocked(booking, day)) return null;
    const on = await isOn(booking, day);
    if (!on && !mayBeAsked(booking)) return null;
    return { on, title: `Tell me when ${crewName} is back near you`, text: 'At most one message for each Crew Day. You can stop it any time.' };
  } catch (err) {
    logger.warn('crewDay.hear_again_unread', { error: err.message });
    return null;
  }
}

/** POST /visits/:id/hear-again { on } */
async function set(booking, day, body = {}) {
  if (typeof body.on !== 'boolean') throw new CrewDayError(422, 'VALIDATION', 'Choose yes or no.', { field: 'on' });
  const now = await isOn(booking, day);
  if (now === body.on) return booking;
  // A no always goes through. A yes needs a visit that is paid and settled.
  if (body.on && (!mayBeAsked(booking) || await blocked(booking, day))) throw new CrewDayError(409, 'NOT_EDITABLE', 'You can choose this once the visit is paid and nothing on it is open.');
  await write(booking, body.on, 'household');
  return booking;
}

// ── Stopping from an email ─────────────────────────────────────

/** It only ever stops: it opens no visit and says nothing about one. */
const stopToken = (booking) => guests.tokenOf('hear', booking);

/** What a token of such an email belongs to: { booking, day, name }. Anything else is no link of ours, and nothing more is said. */
async function byToken(given) {
  const gone = () => new CrewDayError(404, 'NOT_FOUND', 'You can turn these emails off on the page of your visit, or write to us.', { title: 'This link doesn\'t work' });
  const id = guests.idFor('hear', given);
  if (!id) throw gone();
  const { data: booking, error } = await supabaseAdmin.from('CrewDayBooking').select(ON_THE_VISIT).eq('id', id).maybeSingle();
  if (error) throw store.unavailable(KIND, error);
  const day = booking && await store.getDay(booking.crew_day_id);
  if (!day) throw gone();
  const facts = (await store.crewFacts([day.business_user_id])).get(String(day.business_user_id));
  return { booking, day, name: facts?.name || 'this crew' };
}
const STILL = 'Emails about visits you\'ve booked still come.';
const stopped = (name) => ({ stopped: true, title: `You won't hear from ${name} about new days`, text: STILL, button: null });

/** GET /hear-again/stop: whose emails these are, before anything is stopped. Reading it changes nothing. */
async function stopView(token) {
  const { booking, day, name } = await byToken(token);
  if (!personOf(booking) || !await isOn(booking, day)) return stopped(name);
  return { stopped: false, title: `Stop hearing from ${name} about new days?`, text: STILL, button: 'Stop these emails' };
}

/** POST /hear-again/stop { token }, no sign-in. The same answer the second time. */
async function stop(token) {
  const { booking, day, name } = await byToken(token);
  if (personOf(booking) && await isOn(booking, day)) await write(booking, false, 'household');
  return stopped(name);
}

// ── The crew's side ────────────────────────────────────────────

/** Everybody who was told of this day already, by person. */
async function toldOf(day) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, data, created_at').eq('crew_day_id', day.id).eq('kind', INVITED).order('created_at').order('id');
  if (error) throw store.unavailable(INVITED, error);
  // Older ones name accounts alone.
  return (data || []).map((e) => ({ id: e.id, people: [...(e.data?.people || []), ...(e.data?.household_user_ids || []).map((id) => `account:${id}`)] }));
}
/** A guest's address isn't written into the day's history a second time. */
const markOf = (person) => (person.startsWith('guest:') ? `guest:${crypto.createHash('sha256').update(person).digest('hex').slice(0, 32)}` : person);

/** Paid visits of these people with this crew, the latest first. */
async function visitsOf(day, people) {
  const since = DateTime.now().minus({ days: WORKED_WITHIN_DAYS }).toISODate();
  const wanted = [['household_user_id', people.filter((p) => p.startsWith('account:'))], ['contact_email', people.filter((p) => p.startsWith('guest:'))]];
  const reads = wanted.flatMap(([column, some]) => {
    const values = some.map((p) => p.slice(p.indexOf(':') + 1));
    return Array.from({ length: Math.ceil(values.length / IDS_AT_ONCE) }, (_, i) => {
      const query = supabaseAdmin.from('CrewDayBooking').select(`${ON_THE_VISIT}, latitude, longitude, service_date, proposal, day:crew_day_id!inner(business_user_id, street_label, service)`)
        .eq('day.business_user_id', day.business_user_id).neq('crew_day_id', day.id).eq('status', 'paid').gte('service_date', since).in(column, values.slice(i * IDS_AT_ONCE, (i + 1) * IDS_AT_ONCE));
      return (column === 'contact_email' ? query.is('household_user_id', null) : query).order('service_date', { ascending: false }).order('id');
    });
  });
  const rows = [];
  for (const { data, error } of await Promise.all(reads)) {
    if (error) throw store.unavailable('past_customers', error);
    rows.push(...(data || []));
  }
  return rows.sort((a, b) => (a.service_date < b.service_date ? 1 : a.service_date > b.service_date ? -1 : 0));
}

/** Of these people, those with a case open with this crew: nobody is invited in the middle of one. */
async function inACase(day, people) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select(`${ON_THE_VISIT}, day:crew_day_id!inner(business_user_id)`).eq('day.business_user_id', day.business_user_id).eq('problem_status', 'open').order('id').limit(PAGE);
  if (error) throw store.unavailable('past_customers_cases', error);
  const wanted = new Set(people);
  return new Set((data || []).map(personOf).filter((person) => wanted.has(person)));
}

/** { homes: the latest visit near here of everybody who may be invited to this day now, heard: how many near here know of it }. */
async function invitable(day) {
  const newest = new Map();
  for (const one of await said(day.business_user_id)) if (one.person && !newest.has(one.person)) newest.set(one.person, one);
  const willing = [...newest.values()].filter((one) => one.on);
  if (!willing.length) return { homes: [], heard: 0 };
  const people = willing.map((one) => one.person);
  const [told, rows, visits, cases] = await Promise.all([toldOf(day), store.bookingsByDay([day.id]), visitsOf(day, people), inACase(day, people)]);
  for (const visit of visits) if (require('./giveBack').pending(visit)) cases.add(personOf(visit));
  const heard = new Set(told.flatMap((e) => e.people));
  const here = new Set(rows.get(String(day.id)).map(personOf));
  const near = new Map();
  const know = new Set();
  for (const visit of visits.filter((one) => rules.inArea(day, one))) {
    const person = personOf(visit);
    if (here.has(person) || heard.has(markOf(person))) know.add(person);
    else if (!near.has(person) && !cases.has(person)) near.set(person, visit);
  }
  const out = [];
  for (const [person, visit] of near) {
    /* eslint-disable no-await-in-loop -- those near one street */
    if (visit.household_user_id && await blockService.isBlocked(visit.household_user_id, day.business_user_id)) {
      // A home that blocked the crew has taken its yes back: it doesn't return when the block goes.
      if (await blockService.hasBlocked(visit.household_user_id, day.business_user_id)) await write(newest.get(person).booking, false, 'system');
    } else out.push(visit);
    /* eslint-enable no-await-in-loop */
  }
  return { homes: out, heard: know.size };
}

async function openDay(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await require('./days').requireCrew(day, userId, 'profile.edit');
  return day;
}
const isTaking = (day) => require('./bookings').isTaking(day);

/** How many could be invited, for the day's page, which never waits for it. */
async function count(day) {
  if (!isTaking(day)) return 0;
  return invitable(day).then(({ homes }) => homes.length, (err) => {
    logger.warn('crewDay.past_customers_unread', { error: err.message });
    return 0;
  });
}

/** GET /:id/past-customers */
async function list(dayId, userId) {
  const day = await openDay(dayId, userId);
  if (!isTaking(day)) return { homes: [], empty_title: 'Booking for this day is closed', empty_text: 'You can invite past customers while a Crew Day is open.' };
  const { homes, heard } = await invitable(day);
  const empty = heard ? ['Everybody nearby who said yes has heard about this day', 'Each home hears once for each Crew Day.']
    : ['Nobody nearby has said yes yet', 'After a paid visit, homes can choose to hear when you\'re back. Those that do show up here.'];
  return { homes: homes.map((visit) => ({ id: visit.id, street_text: visit.day.street_label, service_text: (rules.SERVICES[visit.day.service] || rules.SERVICES.other).label, last_text: `Last visit ${rules.formatDay(visit.service_date)}` })),
    empty_title: homes.length ? null : empty[0], empty_text: homes.length ? null : empty[1] };
}

/** POST /:id/invite-chosen { ids }: at an address of its own, because a server from before the choice would write to everybody. */
const inviteChosen = (dayId, userId, body = {}) => invite(dayId, userId, { ids: body.ids ?? null });

/** POST /:id/invite-past, as older apps send it: everybody in the list. */
async function invite(dayId, userId, body = {}) {
  const day = await openDay(dayId, userId);
  if (body.ids !== undefined && !(Array.isArray(body.ids) && body.ids.length && body.ids.length <= 500 && body.ids.every((id) => typeof id === 'string'))) throw new CrewDayError(422, 'VALIDATION', 'Choose at least one home.', { field: 'ids' });
  if (!isTaking(day)) throw new CrewDayError(409, 'DAY_NOT_OPEN', 'Invite past customers while the Crew Day is open.');
  const chosen = (await invitable(day)).homes.filter((visit) => !body.ids || body.ids.includes(visit.id));
  const nobody = { invited: 0, text: body.ids ? 'Nobody was invited. Those homes already heard of this day, or don\'t want to hear any more.' : 'Nobody nearby has agreed to hear from you yet.' };
  if (!chosen.length) return nobody;
  // Written down before anything is sent. Of two taps at once, the first one tells a home.
  const people = chosen.map((visit) => markOf(personOf(visit)));
  const { data: mine, error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, actor_user_id: userId, actor_role: 'crew', kind: INVITED, data: { people, count: people.length }, visible_to: 'operator' }).select('id').single();
  if (error) throw store.unavailable(INVITED, error);
  const first = new Map();
  for (const e of await toldOf(day)) for (const person of e.people) if (!first.has(person)) first.set(person, e.id);
  const tell = chosen.filter((visit) => first.get(markOf(personOf(visit))) === mine.id);
  for (const visit of tell) await require('./notices').invite(day, visit, stopToken(visit)).catch((err) => logger.warn('crewDay.invite_failed', { error: err.message })); // eslint-disable-line no-await-in-loop
  return tell.length ? { invited: tell.length, text: `${homesText(tell.length)} invited` } : nobody;
}

module.exports = { personOf, view, set, stop, stopView, stopToken, count, list, invite, inviteChosen };
