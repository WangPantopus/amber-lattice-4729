'use strict';

/**
 * Homes that reserved, as a group for one crew's offer (docs/product/crew-day/README.md). Off, and never in the pilot.
 *
 *   CREW_DAY_GROUPS=on           once an offer has the homes it needs, its crew is asked about exactly these
 *   CREW_DAY_REPLACEMENTS=on     a home that agreed to this very offer takes the place of one that left
 *   CREW_DAY_ROUTES_AT_ONCE=on   more than one crew of a street is asked at a time
 *
 *  - Which homes go with which offer is decided in one place, ./groups.js. A home only goes where it said yes (./reservations.js).
 *  - While a crew checks, its group stays as it is: nobody is taken out and no other trip is made of it. A home may leave at any time, free.
 *  - The crew says yes to what it read: how many homes, their sum and their work, by `version`. Anything else is shown again and asked again.
 *  - A group that got too small isn't lost: the crew has two hours at least to come all the same, or to let it go.
 *  - No name, no address and no note of a home stands in any of it before the day is open.
 */

const crypto = require('crypto');

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const fits = require('./fits');
const groups = require('./groups');
const pool = require('./pool');
const rules = require('./rules');
const store = require('./store');
const streetBlocks = require('./streetBlocks');
const switches = require('./switches');
const teams = require('./teams');

const { CrewDayError } = rules;
const DAY_MS = 24 * 60 * 60 * 1000;
// A crew is asked between these hours of the street, and nothing it has to answer ends later than 8 PM.
const ASKED = { from: 8, to: 18 };
const LAST_HOUR = 20;
const SHORT_HOURS = 2;
// A crew that let a group wait without a word isn't asked for this street again for this long.
const QUIET_DAYS = 14;
const KINDS = { sent: 'group_sent', changed: 'group_changed', unanswered: 'group_unanswered', over: 'group_over', refused: 'group_refused' };

const nowIso = () => new Date().toISOString();
const offers = () => require('./offers');
const reservations = () => require('./reservations');
const notices = () => require('./notices');
const refuse = (code, message, extra) => new CrewDayError(409, code, message, extra);
const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);
const m = (cents) => rules.formatMoney(cents);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const lastsText = (minutes) => [minutes >= 60 ? count(Math.floor(minutes / 60), 'hour') : null, minutes % 60 ? count(minutes % 60, 'minute') : null].filter(Boolean).join(' ');

const isOn = () => switches.on('groups') && switches.on('reserve_first');
/** An offer that is with its crew as a group. */
const isGroup = (offer) => offer.pooled === true && offers().standing(offer) === 'chosen';
const needsOf = (offer) => (offer.commitment === 'conditional' ? offer.min_homes || 1 : 1);
const membersOf = async (offer) => (await reservations().waitingFor(offer.id)).filter(({ reservation }) => reservation.status === 'assigned');
/** What the homes of a group come to, at their own prices: { cents, charges }, as the group was asked for (send). */
const sumOf = (members) => ({ cents: sum(members, ({ option }) => option.price_cents), charges: members.length });
/** The same of the group that a day waiting for Pantopus's check came of, or null for any other day: its homes are kept for it until it opens. */
async function homesOf(day) {
  const offer = await offers().pooledOf(day);
  const members = offer ? await membersOf(offer) : [];
  return members.length ? sumOf(members) : null;
}
/** The time that runs on from `now`: a long run of the clock doesn't stay at the minute it began. */
const runningFrom = (now) => { const from = Date.now(); return () => new Date(now.getTime() + Date.now() - from); };
const hourOf = (now, timezone) => DateTime.fromJSDate(now).setZone(timezone).hour;
const isStaffed = (now, timezone) => hourOf(now, timezone) >= ASKED.from && hourOf(now, timezone) < ASKED.to;
/** Whether people may be told of something that they didn't just do themselves. At night it waits for the morning. */
const mayHear = (now, timezone) => hourOf(now, timezone) >= ASKED.from && hourOf(now, timezone) < LAST_HOUR;
/** The next 8 AM there. */
function nextMorning(now, timezone) {
  const here = DateTime.fromJSDate(now).setZone(timezone);
  const morning = here.set({ hour: ASKED.from, minute: 0, second: 0, millisecond: 0 });
  return here < morning ? morning : morning.plus({ days: 1 });
}
/** Whether a crew of this street is checking already, and no other is asked meanwhile. */
const isBusy = (theirs) => !switches.on('routes_at_once') && theirs.some(isGroup);

/** What the crew read, in a few letters: another home, another work or another sum is another group. */
const versionOf = (members) => crypto.createHash('sha256').update(JSON.stringify(members.map(({ reservation, option }) => [reservation.id, option.id, option.price_cents, option.consent_at]).sort())).digest('hex').slice(0, 16);

// ── Which groups there are ─────────────────────────────────────

/** The crews that didn't answer for this street lately. */
async function quietCrews(requestIds) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('kind', KINDS.unanswered).in('crew_day_id', requestIds).gte('created_at', new Date(Date.now() - QUIET_DAYS * DAY_MS).toISOString()).limit(200);
  if (error) throw store.unavailable('groups_quiet', error);
  return new Set(data.map((e) => String(e.data.business_user_id)));
}

/** Whether this offer could go to its crew now, with time to answer and for homes to be served. */
async function canBeAsked(offer, asked, quiet, now, tapped) {
  if (offers().standing(offer) !== 'pending' || quiet.has(String(offer.business_user_id))) return false;
  return isStaffed(now, asked.timezone) ? hasTime(offer, asked, now) : Boolean(tapped) && require('./yesAhead').atOnce(offer, asked, now, tapped);
}
async function hasTime(offer, asked, at) {
  if (offers().lacksDuty(offer, asked) || !offers().fits(offer, asked.timezone, offers().confirmBy(at, asked.timezone))) return false;
  return !(await offers().check(offer, asked)).clash;
}
/** How many homes one trip of this offer takes. */
const roomOf = (offer) => Math.min(offer.capacity, fits.roomFor(offer.capacity, offers().windowMinutes(offer), offer.minutes_per_home));
/** Whether this crew can still be asked, now or from 8 AM on: only then may a home read that it is. */
async function stillAsked(offer, asked, now = new Date()) {
  const open = isStaffed(now, asked.timezone);
  const at = open ? DateTime.fromJSDate(now) : nextMorning(now, asked.timezone);
  // In the morning the clock needs a moment for it.
  if (Date.parse(offer.expires_at) <= at.plus({ hours: open ? 0 : 1 }).toMillis()) return false;
  const street = (await pool.street(asked)).map((one) => one.id);
  if (isBusy([...(await offers().rowsOf(street)).values()].flat())) return false;
  return !(await quietCrews(street)).has(String(offer.business_user_id)) && hasTime(offer, asked, at.toJSDate());
}

// Only the current home of the person who reserved, at the same address.
// Points stay in this calculation. They never become part of a group view.
async function pointOf(reservation) {
  if (!reservation?.user_id || !reservation.home_id || !reservation.address_key) return null;
  const homes = await store.myHomes(reservation.user_id, { strictPoint: true });
  return homes.find(home => home.id === reservation.home_id && rules.addressKey(home) === reservation.address_key)?.point || null;
}

async function stillTogether(offer, request, members) {
  const area = await teams.groupArea(offer, request);
  if (!area) return false;
  return groups.together(area, await Promise.all(members.map(({ reservation }) => pointOf(reservation))));
}

/** Looks at one street and asks the crews whose offers have what they need. Answers how many were asked. `tapped`: the reservation a home is making this very moment (./yesAhead.js, at once). */
async function form(request, now = new Date(), tapped = null) {
  if (!isOn() || !pool.isPooled(request)) return 0;
  const street = await pool.street(request);
  const rows = await offers().rowsOf(street.map((one) => one.id));
  const all = street.flatMap((asked) => (rows.get(String(asked.id)) || []).map((offer) => ({ offer, asked })));
  const alone = !switches.on('routes_at_once');
  if (isBusy(all.map(({ offer }) => offer))) return 0;
  if (!all.some(({ offer }) => offers().standing(offer) === 'pending')) return 0;
  const at = runningFrom(now);
  const quiet = await quietCrews(street.map((one) => one.id));
  const could = [];
  for (const one of all) if (await canBeAsked(one.offer, one.asked, quiet, now, tapped)) could.push(one); // eslint-disable-line no-await-in-loop -- three offers for a request at most
  const waiting = (await Promise.all(could.map(({ offer }) => reservations().waitingFor(offer.id)))).flat().filter(({ reservation }) => reservation.status === 'open');
  if (!waiting.length) return 0;
  const homes = new Map();
  for (const { reservation, option } of waiting) {
    const home = homes.get(reservation.id) || { key: reservation.id, reservation, accepts: [] };
    home.accepts.push({ offer: option.proposal_id, option, first: option.first_choice, price_cents: option.price_cents });
    homes.set(reservation.id, home);
  }
  // A street can have many requests. Keep the number of simultaneous home reads bounded.
  await require('./clock').lanes([...homes.values()], async home => {
    home.point = await pointOf(home.reservation); // eslint-disable-line no-param-reassign
  }, { atOnce: 4, ms: Infinity });
  const areas = await Promise.all(could.map(({ offer, asked }) => teams.groupArea(offer, asked)));
  const { trips } = groups.match({ homes: [...homes.values()], offers: could.map(({ offer }, i) => ({ id: offer.id, area: areas[i], crew: String(offer.business_user_id), date: offer.service_date, from: rules.hhmm(offer.window_start), to: rules.hhmm(offer.window_end),
    room: roomOf(offer), ...(needsOf(offer) > 1 ? { min_homes: needsOf(offer) } : {}) })) });
  let sent = 0;
  // The fullest first: without several routes at once it is the only one for now.
  for (const trip of [...trips].sort((a, b) => b.homes.length - a.homes.length)) {
    const { offer, asked } = could.find((one) => String(one.offer.id) === String(trip.offer));
    const members = trip.homes.map((key) => ({ reservation: homes.get(key).reservation, option: homes.get(key).accepts.find((yes) => String(yes.offer) === String(offer.id)).option }));
    if (await send(offer, asked, members, at(), tapped)) sent += 1; // eslint-disable-line no-await-in-loop -- one crew after the other
    if (sent && alone) break;
  }
  return sent;
}

/** As it was before these homes were put together. Nobody was told anything. The offer is first: once its crew's own yes opened the day, its homes are on it and stay. Answers whether the day is open. */
async function undo(chosen, inIt) {
  const waits = await offers().move(chosen, ['chosen'], { status: 'pending', pooled: false, chosen_at: null, confirm_by: null }, (q) => q.eq('chosen_at', chosen.chosen_at));
  for (const one of waits ? inIt : []) {
    /* eslint-disable no-await-in-loop -- eight at most */
    // The crew can say yes to it again from that moment on, and then these homes are being booked.
    if ((await offers().load(chosen.id))?.status === 'opened') return true;
    await reservations().back(one, ['assigned'], { since: one.assigned_at });
    /* eslint-enable no-await-in-loop */
  }
  return (await offers().load(chosen.id))?.status === 'opened';
}
/** Whether the crew was told of this group. */
async function wasSent(offer) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('kind', KINDS.sent).eq('data->>offer_id', String(offer.id)).gte('created_at', offer.chosen_at).limit(1);
  if (error) throw store.unavailable('groups_sent', error);
  return data.length > 0;
}
/** Asks one crew about these homes, or leaves everything as it was. */
async function send(offer, asked, members, now, tapped = null) {
  const mine = members.find(({ reservation }) => tapped && String(reservation.id) === String(tapped))?.reservation || null;
  const night = !isStaffed(now, asked.timezone);
  if (night && !mine) return false;
  const cents = sum(members, ({ option }) => option.price_cents);
  try {
    await require('./paidRoutes').mustBeOpen('crew', { about: { day: asked }, cents, charges: members.length, business: offer.business_user_id });
  } catch (err) {
    if (err instanceof CrewDayError) return false;
    throw err;
  }
  if (!await stillTogether(offer, asked, members)) return false;
  const by = offers().confirmBy(now, asked.timezone).toUTC().toISO();
  // From here on it is this server's: the offer is with its crew once.
  const chosen = await offers().move(offer, ['pending'], { status: 'chosen', pooled: true, chosen_by: null, chosen_at: nowIso(), confirm_by: by }, (q) => q.gt('expires_at', nowIso()));
  if (!chosen) return false;
  const inIt = [];
  for (const { reservation, option } of members) {
    try {
      inIt.push(await reservations().assign(reservation, option, by)); // eslint-disable-line no-await-in-loop -- eight at most
    } catch (err) {
      logger.info('crewDay.group_without', { offerId: offer.id, reservationId: reservation.id, code: err.code });
    }
  }
  // Somebody changed in this very moment.
  if (inIt.length < needsOf(offer)) return undo(chosen, inIt);
  // A yes that the crew gave beforehand opens the day now, and the homes hear what they hear after its tap. Else it is asked.
  let [stands, there] = [chosen, inIt];
  if (chosen.worth?.yes_ahead) {
    if (await require('./yesAhead').press(chosen, asked, now, mine)) return true;
    // That took its time. Only what stands now is told, and only to who is still in it: a home may have left, and somebody of the crew may have answered.
    stands = await offers().load(offer.id);
    if (!stands || !isGroup(stands)) return stands?.status === 'opened';
    there = (await membersOf(stands)).map(({ reservation }) => reservation);
    // It couldn't open at once: at night the crew is asked in the morning, as always. And of homes that left meanwhile it never heard.
    if (night || there.length < needsOf(stands)) return undo(stands, there);
  }
  await store.addEvent({ day: asked, actorRole: 'system', kind: KINDS.sent, data: { offer_id: offer.id, business_user_id: offer.business_user_id, homes: there.length }, visibleTo: 'operator' });
  await notices().groupForCrew(asked, stands, 'ready', { homes: there.length }).catch(() => {});
  const name = (await store.crewFacts([offer.business_user_id])).get(String(offer.business_user_id))?.name || 'The crew';
  for (const one of there) await notices().reservationAssigned(asked, one, stands, name).catch(() => {}); // eslint-disable-line no-await-in-loop
  return true;
}

// ── While the crew checks ──────────────────────────────────────

/** Homes of this group that have a block with its crew by now are given back before the crew's yes counts for them. Nobody is told why: to the crew it is a home that left. `later`: what such a home hears waits for the morning. */
async function withoutBlocked(offer, { later = false } = {}) {
  const members = await membersOf(offer);
  const blocks = await streetBlocks.between(members.map(({ reservation }) => reservation.user_id), [offer.business_user_id]);
  let gone = 0;
  for (const { reservation, option } of members.filter((one) => blocks.has(one.reservation.user_id, offer.business_user_id))) {
    // eslint-disable-next-line no-await-in-loop -- hardly ever one
    await reservations().release(reservation, { tell: false, from: ['assigned'], tried: [String(offer.id)], without: option.id, said: reservations().GONE, later });
    gone += 1;
  }
  if (gone) await homeLeft(offer.id);
}
/** For a day that opens by a yes given beforehand: only homes without a block that agreed to this work at this price. The others just wait again. Only an open day takes this choice from them (./reservations.js, takeAll). */
async function onlyAgreed(offer, { night = false } = {}) {
  await withoutBlocked(offer, { later: night });
  const other = (await membersOf(offer)).filter(({ option }) => !reservations().agreedTo(offer, option));
  for (const { reservation } of other) await reservations().back(reservation, ['assigned'], { since: reservation.assigned_at }); // eslint-disable-line no-await-in-loop -- hardly ever one
  if (other.length) await homeLeft(offer.id);
}

/** A home left this group. Another that agreed to this very offer takes its place, or the crew hears that it is short. */
async function homeLeft(offerId) {
  const offer = await offers().load(offerId);
  if (!offer || !isGroup(offer)) return;
  const request = await store.getDay(offer.request_id, { kind: 'request' });
  let members = await membersOf(offer);
  let replaced = false;
  // While a yes from beforehand is being used, the crew and the homes haven't heard of this group: whoever put it together goes on (send).
  const untold = Boolean(offer.worth?.yes_ahead) && !await wasSent(offer);
  if (switches.on('replacements') && isOn()) {
    for (const { reservation, option } of (await reservations().waitingFor(offer.id)).filter((one) => one.reservation.status === 'open' && (!untold || reservations().agreedTo(offer, one.option)))) {
      try {
        // A replacement is checked against everyone who stayed.
        if (!await stillTogether(offer, request, [...members, { reservation }])) continue; // eslint-disable-line no-await-in-loop, no-continue
        const theirs = await reservations().assign(reservation, option, offer.confirm_by); // eslint-disable-line no-await-in-loop -- the first that can
        replaced = true;
        if (untold) break;
        const name = (await store.crewFacts([offer.business_user_id])).get(String(offer.business_user_id))?.name || 'The crew'; // eslint-disable-line no-await-in-loop
        await notices().reservationAssigned(request, theirs, offer, name).catch(() => {}); // eslint-disable-line no-await-in-loop
        break;
      } catch (err) {
        logger.info('crewDay.group_no_replacement', { offerId, reservationId: reservation.id, code: err.code });
      }
    }
    if (replaced) members = await membersOf(offer);
  }
  await store.addEvent({ day: request, actorRole: 'system', kind: KINDS.changed, data: { offer_id: offer.id, replaced }, visibleTo: 'operator' });
  if (untold) return;
  if (!members.length) {
    await over(offer, request, 'left');
    return;
  }
  if (members.length >= needsOf(offer)) return;
  // Two hours at least to decide, and never past 8 PM.
  const now = DateTime.now().setZone(request.timezone);
  const until = DateTime.max(DateTime.fromISO(offer.confirm_by), DateTime.min(now.plus({ hours: SHORT_HOURS }), now.set({ hour: LAST_HOUR, minute: 0, second: 0, millisecond: 0 }))).toUTC().toISO();
  const longer = await offers().move(offer, ['chosen'], { confirm_by: until });
  if (!longer) return;
  for (const { reservation } of members) await reservations().protect(reservation, until); // eslint-disable-line no-await-in-loop -- seven at most
  await notices().groupForCrew(request, longer, 'short', { homes: members.length }).catch(() => {});
}

/** Nobody is left in it, or it stayed too small: it ends free, and nobody is blamed. */
async function over(offer, request, reason) {
  const ended = await offers().move(offer, ['chosen'], { status: 'expired', ended_at: nowIso() });
  if (!ended) return;
  await store.addEvent({ day: request, actorRole: 'system', kind: KINDS.over, data: { offer_id: offer.id, reason }, visibleTo: 'operator' });
  await notices().groupForCrew(request, ended, 'over').catch(() => {});
  await giveBack(ended, null);
}

/** The offer isn't with its crew any more: its homes wait again, each with what became of it. `why`: a sentence after the crew's name, or null. `later`: they hear in the morning. */
async function giveBack(offer, why, { later = false } = {}) {
  const facts = await store.crewFacts([offer.business_user_id]);
  const name = facts.get(String(offer.business_user_id))?.name || 'The crew';
  const text = why ? `${name} ${why}` : `Too few homes were left for ${name} on ${rules.formatDay(offer.service_date, { long: true })}.`;
  for (const { reservation } of await membersOf(offer)) {
    // eslint-disable-next-line no-await-in-loop -- eight at most
    await reservations().release(reservation, { from: ['assigned'], tried: [String(offer.id)], text, later }).catch((err) => logger.warn('crewDay.reservation_not_released', { reservationId: reservation.id, error: err.message }));
  }
  const request = await store.getDay(offer.request_id, { kind: 'request' });
  if (request) await form(request).catch((err) => logger.warn('crewDay.groups_later', { requestId: request.id, error: err.message }));
}

/** The crew's time was moved (./offers.js, dutyChanged): its homes are kept for it as long. */
async function timeChanged(offer) {
  for (const { reservation } of await membersOf(offer)) await reservations().protect(reservation, offer.confirm_by); // eslint-disable-line no-await-in-loop -- eight at most
}
/** Its crew said yes, and Pantopus took nothing new just then, or something failed on our side (./offers.js, confirm): `why` is one of OURS. Written down once for this group: if its time runs out now, the crew wasn't silent. */
async function refusedByUs(offerId, why) {
  const offer = await offers().load(offerId);
  if (!offer || !isGroup(offer) || await saidYes(offer)) return;
  await store.addEvent({ day: await store.getDay(offer.request_id, { kind: 'request' }), actorRole: 'system', kind: KINDS.refused, data: { offer_id: offer.id, why }, visibleTo: 'operator' });
}
/** What kept its yes from counting, or null where it gave none. */
async function saidYes(offer) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('kind', KINDS.refused).eq('data->>offer_id', String(offer.id)).gte('created_at', offer.chosen_at).limit(1);
  if (error) throw store.unavailable('groups_refused', error);
  return data[0]?.data.why || null;
}
/** Whether its page has no button for its yes just now, because Pantopus takes nothing new (./offers.js, calendar). What can't be read closes that page too. */
const keptFromIt = async (offer, request) => !require('./pilot').within(await require('./paidRoutes').view('crew'), 'crew', offers().dayOf(offer, request), null, { duty: false }).open;
/** Of these offers those that ended as a group because of Pantopus: Map(id => 'no_room' | 'went_wrong'). */
async function endedByUs(list) {
  const ids = list.filter((offer) => offer.pooled === true).map((offer) => String(offer.id));
  if (!ids.length) return new Map();
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('kind', KINDS.over).in('data->>reason', ['no_room', 'went_wrong']).in('data->>offer_id', ids).limit(1000);
  if (error) throw store.unavailable('groups_paused', error);
  return new Map(data.map((e) => [e.data.offer_id, e.data.reason]));
}
// What was missing at Pantopus: that is never the crew's silence, and it may be asked again.
const OURS = { no_duty: 'Pantopus had nobody on duty.', no_room: 'new paid visits were paused at Pantopus.', went_wrong: 'something went wrong at Pantopus.' };
/** Its time to answer ran out (./offers.js, end): after silence it isn't asked for this street for a while, a short group just ends. */
async function ranOut(offer, request, { ours = false } = {}) {
  const short = (await membersOf(offer)).length < needsOf(offer);
  const missing = ours ? 'no_duty' : await saidYes(offer) || (!short && await keptFromIt(offer, request) ? 'no_room' : null);
  if (missing) {
    await store.addEvent({ day: request, actorRole: 'system', kind: KINDS.over, data: { offer_id: offer.id, reason: missing }, visibleTo: 'operator' });
    await notices().offerForCrew(request, offer, missing).catch(() => {});
    await giveBack(offer, `can't come on ${rules.formatDay(offer.service_date, { long: true })}: ${OURS[missing]}`);
    return;
  }
  if (short) await store.addEvent({ day: request, actorRole: 'system', kind: KINDS.over, data: { offer_id: offer.id, reason: 'short' }, visibleTo: 'operator' });
  else await store.addEvent({ day: request, actorRole: 'system', kind: KINDS.unanswered, data: { offer_id: offer.id, business_user_id: offer.business_user_id }, visibleTo: 'operator' });
  await notices()[short ? 'groupForCrew' : 'offerForCrew'](request, offer, short ? 'over' : 'ran_out').catch(() => {});
  await giveBack(offer, short ? null : 'didn\'t answer in time.');
}

// ── What the crew reads, and its yes ───────────────────────────

/** What is left of these homes for the crew after the fees, or null where one of them isn't known. There is no visit and no invoice yet: each is priced as its first one will be. */
async function keepsOf(offer, request, members) {
  const day = { ...offers().dayOf(offer, request), tax_rate_bp: offer.tax_rate_bp, pilot: {} };
  const each = await Promise.all(members.map(({ reservation, option }) => require('./money').keeps(day, { id: option.id, household_user_id: reservation.user_id, price_cents: option.price_cents, tax_cents: option.tax_cents }, option.price_cents, option.tax_cents).catch(() => null)));
  return each.every((cents) => Number.isInteger(cents)) ? sum(each, (cents) => cents) : null;
}

/** The group as its crew reads it. */
async function view(offer, request, { changed = false, known = null } = {}) {
  const members = known || await membersOf(offer);
  const [homes, needs] = [members.length, needsOf(offer)];
  const short = homes < needs;
  const by = rules.formatDeadline(offer.confirm_by, request.timezone);
  const minutes = offer.minutes_per_home ? homes * offer.minutes_per_home : null;
  const work = new Map();
  for (const { option } of members) for (const item of option.line_items) work.set(item.label, (work.get(item.label) || 0) + 1);
  const net = await keepsOf(offer, request, members);
  // Somebody at Pantopus dropped out while the crew checked: its time doesn't run, and nothing can be said yes to.
  const waits = offers().lacksDuty(offer, request);
  const day = rules.formatDay(offer.service_date, { long: true });
  return {
    state: short ? 'short' : 'checking', version: versionOf(members),
    title: short ? `Homes left. ${count(homes, 'is', 'are')} still ready.` : `${count(homes, 'home is', 'homes are')} ready for ${day}`,
    waits_for_pantopus: waits,
    text: waits ? `Pantopus looks for somebody on duty that day again. Your time to answer goes on once somebody is there, and we tell you. ${homes === 1 ? 'The home stays' : 'The homes stay'} ready.` : short ? `You said you come for ${needs}. You can come for ${homes} all the same, or let it go. Nobody is charged.` : `Check your calendar, phone jobs too. Say yes and the day opens with ${homes === 1 ? 'this home' : 'these homes'} on it.`,
    stops: homes, minutes, minutes_text: minutes ? `About ${lastsText(minutes)} of work` : null,
    work: [...work].map(([label, n]) => ({ label, homes: n })), total_cents: sum(members, ({ option }) => option.price_cents), net_cents: net, net_text: net === null ? null : `${m(net)} is left for you after fees`,
    answer_by: waits ? null : offer.confirm_by, answer_by_text: waits ? null : `Answer by ${by}`, short: short ? { needs: needs - homes, until: waits ? null : offer.confirm_by, until_text: waits ? null : `Decide by ${by}` } : null,
    changed_text: changed && !short ? 'One home left and another took its place.' : null, can: { accept: !short && !waits, guarantee: short && !waits, decline: true },
  };
}

/** For a crew's list and its calendar page: Map of offer id → { group, title, text } for each of its offers that is or was a group. */
async function forCrew(list, requestOf) {
  const out = new Map();
  const mine = list.filter((offer) => offer.pooled === true);
  if (!mine.length) return out;
  const story = () => supabaseAdmin.from('CrewDayEvent').select('id, kind, data, created_at').in('kind', [KINDS.changed, KINDS.over]).in('data->>offer_id', mine.map((offer) => String(offer.id)));
  const data = (await require('./clock').everyRow(story, 'groups_story')).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const offer of mine) {
    const told = data.filter((e) => e.data.offer_id === String(offer.id)).pop();
    if (isGroup(offer)) {
      const group = await view(offer, requestOf.get(String(offer.request_id)), { changed: told?.data.replaced === true }); // eslint-disable-line no-await-in-loop -- a few offers of one crew
      out.set(String(offer.id), { group, title: group.title, text: [group.text, group.answer_by_text && `${group.answer_by_text}.`].filter(Boolean).join(' ') });
    } else out.set(String(offer.id), { group: null, ...(told?.kind === KINDS.over && ['no_room', 'went_wrong'].includes(told.data.reason) ? { title: `${told.data.reason === 'no_room' ? 'New paid visits were paused' : 'Something went wrong'} at Pantopus`, text: 'So the day couldn\'t open. It doesn\'t count against you. You can offer another day.' } : told?.kind === KINDS.over && !OURS[told.data.reason] ? { title: 'The group fell apart', text: 'Too few homes were left. Nobody was booked.' } : {}) });
  }
  return out;
}

/** The crew's yes is to exactly the group it read. Answers { fewer, homes }: whether it comes for fewer than it said, and what these very homes come to (sumOf). */
async function mustBeRead(offer, request, body = {}) {
  await withoutBlocked(offer);
  const members = await membersOf(offer);
  if (!members.length || !await stillTogether(offer, request, members)) throw refuse('GROUP_CHANGED', 'Check the homes and the area again before accepting this group.');
  const now = await view(offer, request, { known: members });
  if (body.version !== now.version || body.stops !== now.stops || body.total_cents !== now.total_cents) throw refuse('GROUP_CHANGED', 'Look at the homes once more before you say yes.', { group: now });
  if (now.state === 'short' && body.guarantee !== true) throw refuse('GROUP_SHORT', now.text, { group: now });
  return { fewer: now.state === 'short', homes: sumOf(members) };
}

// ── The clock ──────────────────────────────────────────────────

/** A group a server left behind: one that was never told to its crew is undone, and one with nobody in it any more is over. */
async function settle(offer) {
  const sent = await wasSent(offer);
  await withoutBlocked(offer);
  const members = await membersOf(offer);
  if (sent) {
    if (!members.length) await over(offer, await store.getDay(offer.request_id, { kind: 'request' }), 'left');
    return;
  }
  await undo(offer, members.map(({ reservation }) => reservation));
}
/** Goes on where a server stopped, and asks crews whose offers have their homes by now, also in the morning after a night. */
async function run(now = new Date()) {
  const result = { groups_sent: 0 };
  if (!isOn()) return result;
  const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('status', 'chosen').eq('pooled', true).gt('confirm_by', nowIso()).lt('updated_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString()).limit(200);
  if (error) throw store.unavailable('groups_checking', error);
  for (const offer of data) await settle(offer).catch((err) => logger.warn('crewDay.group_later', { offerId: offer.id, error: err.message })); // eslint-disable-line no-await-in-loop -- few are with a crew at a time
  const at = runningFrom(now);
  const waiting = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayReservation').select('id, request_id').eq('status', 'open'), 'groups_run');
  const requests = await store.daysById([...new Set(waiting.map((one) => one.request_id).filter(Boolean))]);
  const seen = new Set();
  for (const request of requests.values()) {
    const key = `${request.service}|${request.city}|${String(request.street_label).toLowerCase()}`;
    if (seen.has(key)) continue; // eslint-disable-line no-continue -- its street was looked at
    seen.add(key);
    result.groups_sent += await form(request, at()).catch((err) => { logger.warn('crewDay.groups_later', { requestId: request.id, error: err.message }); return 0; }); // eslint-disable-line no-await-in-loop
  }
  return result;
}

module.exports = { stillTogether, isOn, isStaffed, mayHear, nextMorning, roomOf, stillAsked, onlyAgreed, runningFrom, isGroup, homesOf, form, homeLeft, giveBack, ranOut, timeChanged, refusedByUs, endedByUs, view, forCrew, mustBeRead, run };
