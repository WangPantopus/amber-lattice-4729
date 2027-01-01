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
const worthwhile = require('./worthwhile');

const { CrewDayError } = rules;
const DAY_MS = 24 * 60 * 60 * 1000;
// A crew is asked between these hours of the street, and nothing it has to answer ends later than 8 PM.
const ASKED = { from: 8, to: 18 };
const LAST_HOUR = 20;
const SHORT_HOURS = 2;
// A crew that let a group wait without a word isn't asked for this street again for this long.
const QUIET_DAYS = 14;
const KINDS = { sent: 'group_sent', changed: 'group_changed', unanswered: 'group_unanswered', over: 'group_over' };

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
const isStaffed = (now, timezone) => { const { hour } = DateTime.fromJSDate(now).setZone(timezone); return hour >= ASKED.from && hour < ASKED.to; };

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
async function canBeAsked(offer, asked, quiet, now) {
  const { timezone } = asked;
  if (offers().standing(offer) !== 'pending' || quiet.has(String(offer.business_user_id)) || !isStaffed(now, timezone) || offers().lacksDuty(offer, asked)) return false;
  if (!offers().fits(offer, timezone, offers().confirmBy(now, timezone))) return false;
  return !(await offers().check(offer, asked)).clash;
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

// Unknown travel is not zero. One home needs no travel between stops.
function roomOf(offer) {
  const free = offers().windowMinutes(offer);
  if (!worthwhile.specified(offer)) return fits.roomFor(offer.capacity, free, offer.minutes_per_home);
  if (!Number.isSafeInteger(free) || free < 1 || !Number.isInteger(offer.capacity)) return 0;
  const w = offer.worth;
  const controls = require('./days').worthControls().worth_controls;
  if (!controls || (worthwhile.byProceeds(offer) && !controls.least_proceeds) || (w.accepts_itself && !controls.accepts_itself)) return 0;
  if (worthwhile.byProceeds(offer) && (offer.commitment !== 'conditional' || !Number.isInteger(w.min_proceeds_cents) || w.min_proceeds_cents < 1)) return 0;
  const places = Math.min(offer.capacity, w.max_stops ?? offer.capacity);
  if (w.minutes && (!Number.isInteger(offer.minutes_per_home) || offer.minutes_per_home <= 0)) return 0;
  let room = fits.roomFor(places, Math.min(free, w.minutes ?? free), offer.minutes_per_home);
  if (w.travel_minutes != null) {
    const between = require('./packages').crewOf(offer.price_options)?.between;
    room = Math.min(room, Number.isInteger(between) && between > 0 ? 1 + Math.floor(w.travel_minutes / between) : 1);
  }
  return room;
}

async function proposalOf(offer, member) {
  const { option, reservation } = member;
  const age = Date.now() - Date.parse(reservation.consent_at);
  if (!(age >= 0 && age < reservations().KEPT_DAYS * DAY_MS)) return null;
  if (!roomOf(offer) || !reservation.user_id || !reservation.home_id || !reservation.address_key || option.proposal_id !== offer.id ||
      option.reservation_id !== reservation.id || Date.parse(option.consent_at) !== Date.parse(reservation.consent_at) ||
      !option.consent_text || !reservation.payment_method_id || !reservation.consent_text) return null;
  if (!await pointOf(reservation)) return null;
  let stories;
  if (offer.worth.stories) {
    const request = await store.getDay(reservation.request_id, { kind: 'request' });
    const homes = await pool.homesOf([request], reservation.user_id);
    const mine = homes.filter((h) => h.home_id === reservation.home_id && h.address_key === reservation.address_key);
    if (mine.length !== 1) return null;
    stories = mine[0].fit?.stories;
  }
  if (!worthwhile.fitsHome(offer, option.option_id, stories)) return null;
  // A reservation doesn't have a private package revision or a verified
  // breakdown for add-ons. Never manufacture either to fill a group.
  if (option.add_on_ids?.length || require('./packages').applies(option, offer) ||
      !Number.isSafeInteger(offer.tax_rate_bp) || !Number.isSafeInteger(option.tax_cents)) return null;
  const now = require('./bookings').priceFor(offer, option.option_id, option.add_on_ids);
  if (now.needs_look || now.price_cents !== option.price_cents || now.tax_cents !== option.tax_cents ||
      !require('node:util').isDeepStrictEqual(option.line_items, now.line_items)) return null;
  // A queued option has no accepted visit tax or bound processing terms.
  // It can prove fit for a manual count, never an amount left for the crew.
  return worthwhile.byProceeds(offer) ? null : { option_id: option.option_id, stories };
}

async function checkedGroup(offer, members) {
  if (!worthwhile.specified(offer)) return null;
  const unknown = { enough: false, cents: null };
  if (!members.length || !(members.length <= roomOf(offer)) || new Set(members.map((m) => m.reservation.address_key)).size !== members.length) return unknown;
  const each = await Promise.all(members.map((m) => proposalOf(offer, m).catch(() => null)));
  if (each.includes(null)) return unknown;
  // Only proposalOf can supply a home here. Never read pricing evidence
  // from an option, a group total or the request body.
  const trip = { homes: each, min_homes: needsOf(offer),
    protectedUntil: Math.min(...members.map(({ reservation }) => Date.parse(reservation.protected_until))),
    minutes: offer.minutes_per_home ? members.length * offer.minutes_per_home : null,
    travel_minutes: members.length === 1 ? 0 : null };
  const seen = worthwhile.reached({ worth: offer.worth, ...trip });
  return { enough: seen.enough, cents: seen.cents, trip };
}

/** Looks at one street and asks the crews whose offers have what they need. Answers how many were asked. */
async function form(request, now = new Date()) {
  if (!isOn() || !pool.isPooled(request)) return 0;
  const street = await pool.street(request);
  const rows = await offers().rowsOf(street.map((one) => one.id));
  const all = street.flatMap((asked) => (rows.get(String(asked.id)) || []).map((offer) => ({ offer, asked })));
  const alone = !switches.on('routes_at_once');
  if (alone && all.some(({ offer }) => isGroup(offer))) return 0;
  if (!all.some(({ offer }) => offers().standing(offer) === 'pending')) return 0;
  const quiet = await quietCrews(street.map((one) => one.id));
  const could = [];
  for (const one of all) if (await canBeAsked(one.offer, one.asked, quiet, now)) could.push(one); // eslint-disable-line no-await-in-loop -- three offers for a request at most
  const waiting = (await Promise.all(could.map(({ offer }) => reservations().waitingFor(offer.id)))).flat().filter(({ reservation }) => reservation.status === 'open');
  if (!waiting.length) return 0;
  const homes = new Map();
  const options = new Map(could.map(({ offer }) => [offer.id, offer]));
  const fitsOffer = new Map();
  await require('./clock').lanes(waiting.filter(({ option }) => worthwhile.specified(options.get(option.proposal_id))), async (member) => {
    fitsOffer.set(member.option.id, await proposalOf(options.get(member.option.proposal_id), member).catch(() => null));
  }, { atOnce: 4, ms: Infinity });
  for (const { reservation, option } of waiting) {
    const proposal = fitsOffer.get(option.id);
    if (worthwhile.specified(options.get(option.proposal_id)) && !proposal) continue; // eslint-disable-line no-continue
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
    room: roomOf(offer), min_proceeds_cents: offer.worth?.min_proceeds_cents, ...(needsOf(offer) > 1 ? { min_homes: needsOf(offer) } : {}) })) });
  let sent = 0;
  // The fullest first: without several routes at once it is the only one for now.
  for (const trip of [...trips].sort((a, b) => b.homes.length - a.homes.length)) {
    const { offer, asked } = could.find((one) => String(one.offer.id) === String(trip.offer));
    const members = trip.homes.map((key) => ({ reservation: homes.get(key).reservation, option: homes.get(key).accepts.find((yes) => String(yes.offer) === String(offer.id)).option }));
    if (await send(offer, asked, members, now)) sent += 1; // eslint-disable-line no-await-in-loop -- one crew after the other
    if (sent && alone) break;
  }
  return sent;
}

/** Asks one crew about these homes, or leaves everything as it was. */
async function send(offer, asked, members, now) {
  const cents = sum(members, ({ option }) => option.price_cents);
  try {
    await require('./paidRoutes').mustBeOpen('crew', { about: { day: asked }, cents, charges: members.length, business: offer.business_user_id });
  } catch (err) {
    if (err instanceof CrewDayError) return false;
    throw err;
  }
  if (!await stillTogether(offer, asked, members) || (await checkedGroup(offer, members))?.enough === false) return false;
  const by = offers().confirmBy(now, asked.timezone).toUTC().toISO();
  // From here on it is this server's: the offer is with its crew once.
  const chosen = await offers().move(offer, ['pending'], { status: 'chosen', pooled: true, chosen_by: null, chosen_at: nowIso(), confirm_by: by }, (q) => {
    const live = q.gt('expires_at', nowIso());
    return worthwhile.specified(offer) ? live.eq('updated_at', offer.updated_at) : live;
  });
  if (!chosen) return false;
  const inIt = [];
  for (const { reservation, option } of members) {
    try {
      inIt.push(await reservations().assign(reservation, option, by)); // eslint-disable-line no-await-in-loop -- eight at most
    } catch (err) {
      logger.info('crewDay.group_without', { offerId: offer.id, reservationId: reservation.id, code: err.code });
    }
  }
  if (inIt.length < needsOf(offer) || (worthwhile.specified(offer) && inIt.length !== members.length)) {
    // Somebody changed in this very moment. Nobody was told anything.
    for (const one of inIt) await reservations().back(one, ['assigned']); // eslint-disable-line no-await-in-loop
    await offers().move(chosen, ['chosen'], { status: 'pending', pooled: false, chosen_at: null, confirm_by: null });
    return false;
  }
  await store.addEvent({ day: asked, actorRole: 'system', kind: KINDS.sent, data: { offer_id: offer.id, business_user_id: offer.business_user_id, homes: inIt.length }, visibleTo: 'operator' });
  await notices().groupForCrew(asked, chosen, 'ready', { homes: inIt.length }).catch(() => {});
  const name = (await store.crewFacts([offer.business_user_id])).get(String(offer.business_user_id))?.name || 'The crew';
  for (const one of inIt) await notices().reservationAssigned(asked, one, chosen, name).catch(() => {}); // eslint-disable-line no-await-in-loop
  return true;
}

// ── While the crew checks ──────────────────────────────────────

/** Homes of this group that have a block with its crew by now are given back before the crew's yes counts for them. Nobody is told why: to the crew it is a home that left. */
async function withoutBlocked(offer) {
  const members = await membersOf(offer);
  const blocks = await streetBlocks.between(members.map(({ reservation }) => reservation.user_id), [offer.business_user_id]);
  let gone = 0;
  for (const { reservation, option } of members.filter((one) => blocks.has(one.reservation.user_id, offer.business_user_id))) {
    // eslint-disable-next-line no-await-in-loop -- hardly ever one
    await reservations().release(reservation, { tell: false, from: ['assigned'], tried: [String(offer.id)], without: option.id });
    gone += 1;
  }
  if (gone) await homeLeft(offer.id);
}

/** A home left this group. Another that agreed to this very offer takes its place, or the crew hears that it is short. */
async function homeLeft(offerId) {
  const offer = await offers().load(offerId);
  if (!offer || !isGroup(offer)) return;
  const request = await store.getDay(offer.request_id, { kind: 'request' });
  let members = await membersOf(offer);
  let replaced = false;
  if (switches.on('replacements') && isOn()) {
    for (const { reservation, option } of (await reservations().waitingFor(offer.id)).filter((one) => one.reservation.status === 'open')) {
      try {
        // A replacement is checked against everyone who stayed.
        if (!await stillTogether(offer, request, [...members, { reservation }])) continue; // eslint-disable-line no-await-in-loop, no-continue
        if ((await checkedGroup(offer, [...members, { reservation, option }]))?.enough === false) continue; // eslint-disable-line no-await-in-loop, no-continue
        const theirs = await reservations().assign(reservation, option, offer.confirm_by); // eslint-disable-line no-await-in-loop -- the first that can
        replaced = true;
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
  if (!members.length) {
    await over(offer, request, 'left');
    return;
  }
  if (members.length >= needsOf(offer) && (await checkedGroup(offer, members))?.enough !== false) return;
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

/** The offer isn't with its crew any more: its homes wait again, each with what became of it. `why`: a sentence after the crew's name, or null. */
async function giveBack(offer, why) {
  const facts = await store.crewFacts([offer.business_user_id]);
  const name = facts.get(String(offer.business_user_id))?.name || 'The crew';
  const text = why ? `${name} ${why}` : `Too few homes were left for ${name} on ${rules.formatDay(offer.service_date, { long: true })}.`;
  for (const { reservation } of await membersOf(offer)) {
    // eslint-disable-next-line no-await-in-loop -- eight at most
    await reservations().release(reservation, { from: ['assigned'], tried: [String(offer.id)], text }).catch((err) => logger.warn('crewDay.reservation_not_released', { reservationId: reservation.id, error: err.message }));
  }
  const request = await store.getDay(offer.request_id, { kind: 'request' });
  if (request) await form(request).catch((err) => logger.warn('crewDay.groups_later', { requestId: request.id, error: err.message }));
}

/** The crew's time was moved (./offers.js, dutyChanged): its homes are kept for it as long. */
async function timeChanged(offer) {
  for (const { reservation } of await membersOf(offer)) await reservations().protect(reservation, offer.confirm_by); // eslint-disable-line no-await-in-loop -- eight at most
}
/** Its time to answer ran out (./offers.js, end): after silence it isn't asked for this street for a while, a short group just ends. */
async function ranOut(offer, request, { ours = false } = {}) {
  if (ours) {
    // Pantopus had nobody that day. That is never the crew's silence, and it may be asked again.
    await store.addEvent({ day: request, actorRole: 'system', kind: KINDS.over, data: { offer_id: offer.id, reason: 'no_duty' }, visibleTo: 'operator' });
    await notices().offerForCrew(request, offer, 'no_duty').catch(() => {});
    await giveBack(offer, `can't come on ${rules.formatDay(offer.service_date, { long: true })}: Pantopus had nobody on duty.`);
    return;
  }
  const members = await membersOf(offer);
  const short = members.length < needsOf(offer) || (await checkedGroup(offer, members))?.enough === false;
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

// Only the digest goes to the editor. Picking a different route or
// changing its members or equipment requires a fresh look at the group.
function assignment(team) {
  return team?.team_id ? [team.team_id, teams.idsOf(team.assigned_user_ids).sort(), teams.idsOf(team.equipment_ids).sort()] : null;
}

/** The group as its crew reads it. */
async function view(offer, request, { changed = false, known = null, draft = null } = {}) {
  const members = known || await membersOf(offer);
  const [homes, needs] = [members.length, needsOf(offer)];
  const short = homes < needs;
  const by = rules.formatDeadline(offer.confirm_by, request.timezone);
  const minutes = offer.minutes_per_home ? homes * offer.minutes_per_home : null;
  const work = new Map();
  for (const { option } of members) for (const item of option.line_items) work.set(item.label, (work.get(item.label) || 0) + 1);
  const checked = await checkedGroup(offer, members);
  const team = checked?.enough && offer.team_id
    ? await teams.pick(offer.business_user_id, { team_id: offer.team_id }).catch(() => null) : null;
  const blocked = Boolean(checked && (!checked.enough || (offer.team_id && !team) ||
    !(Date.now() < Date.parse(offer.confirm_by)) ||
    members.some(({ reservation }) => !(Date.now() < Date.parse(reservation.protected_until))) ||
    (draft && !require('node:util').isDeepStrictEqual(assignment(team), assignment(draft)))));
  const net = checked ? checked.cents : await keepsOf(offer, request, members);
  const version = checked ? require('./tries').digest('crew-group-v2', [
    offer, net, assignment(team), request.id, request.service, request.timezone, request.street_label, request.city, request.state,
    request.center_latitude, request.center_longitude, request.pilot?.barriers,
    members.map(({ reservation: r, option }) => [r.id, r.updated_at, r.user_id, r.home_id, r.address_key, r.payment_method_id,
      r.assigned_option_id, r.protected_until, r.consent_at, r.consent_text, option]),
  ]).slice(0, 16) : versionOf(members);
  // Somebody at Pantopus dropped out while the crew checked: its time doesn't run, and nothing can be said yes to.
  const waits = offers().lacksDuty(offer, request);
  // This is an editor read, never a request to open the day. A preference
  // without accepted per-visit terms still needs the crew's own answer.
  const manual = !blocked && !waits && offer.worth?.accepts_itself === true &&
    !await offers().advanceAllowed(offer, request, checked?.trip).catch(() => false);
  const day = rules.formatDay(offer.service_date, { long: true });
  return {
    state: blocked || short ? 'short' : 'checking', version,
    title: blocked ? 'This trip needs another check' : short ? `Homes left. ${count(homes, 'is', 'are')} still ready.` : `${count(homes, 'home is', 'homes are')} ready for ${day}`,
    waits_for_pantopus: waits,
    text: blocked ? 'The group no longer meets the trip conditions or a price could not be checked. Nobody is charged.' : waits ? `Pantopus looks for somebody on duty that day again. Your time to answer goes on once somebody is there, and we tell you. ${homes === 1 ? 'The home stays' : 'The homes stay'} ready.` : short ? `You said you come for ${needs}. You can come for ${homes} all the same, or let it go. Nobody is charged.` : `${manual ? 'This group needs your confirmation. ' : ''}Check your calendar, phone jobs too. Say yes and the day opens with ${homes === 1 ? 'this home' : 'these homes'} on it.`,
    stops: homes, minutes, minutes_text: minutes ? `About ${lastsText(minutes)} of work` : null,
    work: [...work].map(([label, n]) => ({ label, homes: n })), total_cents: sum(members, ({ option }) => option.price_cents), net_cents: net, net_text: net === null ? null : `${m(net)} is left for you after fees`,
    answer_by: waits ? null : offer.confirm_by, answer_by_text: waits ? null : `Answer by ${by}`, short: short ? { needs: needs - homes, until: waits ? null : offer.confirm_by, until_text: waits ? null : `Decide by ${by}` } : null,
    changed_text: changed && !short ? 'One home left and another took its place.' : null, can: { accept: !blocked && !short && !waits, guarantee: !checked && short && !waits, decline: true },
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
    } else out.set(String(offer.id), { group: null, ...(told?.kind === KINDS.over && told.data.reason !== 'no_duty' ? { title: 'The group fell apart', text: 'Too few homes were left. Nobody was booked.' } : {}) });
  }
  return out;
}

/** The crew's yes is to exactly the group it read. Answers whether it comes for fewer than it said. */
async function mustBeRead(offer, request, body = {}) {
  await withoutBlocked(offer);
  const members = await membersOf(offer);
  if (!members.length || !await stillTogether(offer, request, members)) throw refuse('GROUP_CHANGED', 'Check the homes and the area again before accepting this group.');
  const now = await view(offer, request, { known: members });
  if (worthwhile.specified(offer) && !now.can.accept) throw refuse('GROUP_CHANGED', now.text, { group: now });
  if (body.version !== now.version || body.stops !== now.stops || body.total_cents !== now.total_cents) throw refuse('GROUP_CHANGED', 'Look at the homes once more before you say yes.', { group: now });
  if (now.state === 'short' && body.guarantee !== true) throw refuse('GROUP_SHORT', now.text, { group: now });
  return now.state === 'short';
}

// The same protected group must still be there inside the route claim. No
// reassignment or release from this check. A different group needs a new yes.
async function stillAgreed(offer, request, body, draft) {
  if (!draft || draft.status !== 'draft' || draft.business_user_id !== offer.business_user_id ||
      !isOn() || !pool.isPooled(request) || !isGroup(offer) || !roomOf(offer)) return false;
  const members = await membersOf(offer);
  if (!members.length || members.some(({ reservation }) => !(Date.now() < Date.parse(reservation.protected_until))) ||
      !await stillTogether(offer, request, members)) return false;
  const blocks = await streetBlocks.between(members.map(m => m.reservation.user_id), [offer.business_user_id]);
  if (members.some(m => blocks.has(m.reservation.user_id, offer.business_user_id))) return false;
  const now = await view(offer, request, { known: members, draft });
  const at = Date.now();
  return at < Date.parse(offer.confirm_by) && members.every(({ reservation }) => at < Date.parse(reservation.protected_until)) &&
    now.can.accept && now.version === body.version && now.stops === body.stops && now.total_cents === body.total_cents;
}

// ── The clock ──────────────────────────────────────────────────

/** A group a server left behind: one that was never told to its crew is undone, and one with nobody in it any more is over. */
async function settle(offer) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('kind', KINDS.sent).eq('data->>offer_id', String(offer.id)).gte('created_at', offer.chosen_at).limit(1);
  if (error) throw store.unavailable('groups_sent', error);
  await withoutBlocked(offer);
  const members = await membersOf(offer);
  if (data.length) {
    if (!members.length) await over(offer, await store.getDay(offer.request_id, { kind: 'request' }), 'left');
    return;
  }
  for (const { reservation } of members) await reservations().back(reservation, ['assigned']); // eslint-disable-line no-await-in-loop -- eight at most
  await offers().move(offer, ['chosen'], { status: 'pending', pooled: false, chosen_at: null, confirm_by: null });
}
/** Goes on where a server stopped, and asks crews whose offers have their homes by now, also in the morning after a night. */
async function run(now = new Date()) {
  const result = { groups_sent: 0 };
  if (!isOn()) return result;
  const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('status', 'chosen').eq('pooled', true).gt('confirm_by', nowIso()).lt('updated_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString()).limit(200);
  if (error) throw store.unavailable('groups_checking', error);
  for (const offer of data) await settle(offer).catch((err) => logger.warn('crewDay.group_later', { offerId: offer.id, error: err.message })); // eslint-disable-line no-await-in-loop -- few are with a crew at a time
  const waiting = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayReservation').select('id, request_id').eq('status', 'open'), 'groups_run');
  const requests = await store.daysById([...new Set(waiting.map((one) => one.request_id).filter(Boolean))]);
  const seen = new Set();
  for (const request of requests.values()) {
    const key = `${request.service}|${request.city}|${String(request.street_label).toLowerCase()}`;
    if (seen.has(key)) continue; // eslint-disable-line no-continue -- its street was looked at
    seen.add(key);
    result.groups_sent += await form(request, now).catch((err) => { logger.warn('crewDay.groups_later', { requestId: request.id, error: err.message }); return 0; }); // eslint-disable-line no-await-in-loop
  }
  return result;
}

module.exports = { stillAgreed, roomOf, proposalOf, stillTogether, isOn, isGroup, form, homeLeft, giveBack, ranOut, timeChanged, view, forCrew, mustBeRead, run };
