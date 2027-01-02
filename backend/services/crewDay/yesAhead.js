'use strict';

/**
 * A crew's yes given beforehand to one offer of its own on a street's pool (docs/product/crew-day/README.md). Two kinds, each off behind its own switch, and never in the pilot:
 *
 *   CREW_DAY_ACCEPTS_ITSELF=on   once the homes it needs have reserved, from 8 AM to 6 PM
 *   CREW_DAY_INSTANT=on          `at_once`: in a home's own tap, at any hour, on a day that comes in any case. The clock never opens one by it.
 *                                Opened at `night`, only that home hears at once: the clock tells the others and the crew from 8 AM on, once
 *
 *  - It only presses the crew's own button, offers.confirm, once for a group, with exactly the homes that stand in it then. Every check of a tap is made there, and nothing is decided, closed, booked or released here.
 *  - The day takes no more homes than the yes named, also those that book later. The crew can raise that itself, as on any day.
 *  - It belongs to what was on the screen when it was said (`seen`): another date, work, price, number or crew, whoever changed it, and it is over. It is never carried to another offer.
 *  - Anything that isn't known means that the crew is asked as always: no calendar, one that doesn't answer, a right that can't be read.
 *  - It stands in the offer's own `worth.yes_ahead`: { id, by, at, seen, more, most_homes, calendars, used, opened, night, told, at_once }. Homes never read of it, but for `at_once`: what their tap does (HOME_TEXT), and that is part of their yes. `opened` is written in the very step that opens the offer by it, so a day that
 *    somebody tapped open is never told as one that opened by itself, and the clock finishes what a server that stopped left undone.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const calendars = require('./calendars');
const days = require('./days');
const pool = require('./pool');
const rules = require('./rules');
const store = require('./store');
const switches = require('./switches');

const { CrewDayError } = rules;
const TABLE = 'CrewDayProposal';
const MINE = 'worth->yes_ahead->>id';
const USED = 'worth->yes_ahead->>used';
const [OPENED, TOLD] = ['worth->yes_ahead->>opened', 'worth->yes_ahead->>told'];
// A day that isn't open to homes yet.
const NOT_YET = ['draft', 'declined', 'pending_review', 'awaiting_crew'];
// A server that stopped while it pressed: after this long the yes may be used, or taken back, again.
const PRESS_MS = 2 * 60 * 1000;
/** All of an offer that a crew says yes to. `expires_at` too: a longer offer is another one. */
const TERMS = ['id', 'business_user_id', 'request_id', 'team_id', 'service_date', 'window_start', 'window_end', 'rain_date', 'capacity', 'radius_m', 'commitment', 'min_homes', 'minutes_per_home', 'tax_rate_bp',
  'price_options', 'add_ons', 'included', 'excluded', 'outside_only', 'prep_note', 'note', 'expires_at'];
/** And of the street it is for: when whoever asked leaves, the same request goes on around another home (./requests.js, handOn). */
const PLACE = ['service', 'street_label', 'city', 'state', 'center_latitude', 'center_longitude'];

const offers = () => require('./offers');
const tripGroups = () => require('./tripGroups');
const nowIso = () => new Date().toISOString();
const refuse = (code, message, extra = {}) => new CrewDayError(409, code, message, extra);
const count = (n) => (n === 1 ? '1 home' : `${n} homes`);

const on = (atOnce = false) => switches.on(atOnce ? 'instant' : 'accepts_itself') && calendars.on() && tripGroups().isOn();
const yesOf = (offer) => offer.worth?.yes_ahead || null;
const onFor = (yes) => on(Boolean(yes?.at_once));
/** What a home reads, and agrees to, before it taps. */
const HOME_TEXT = 'If the crew\'s calendar is free, you\'re booked right away. If it isn\'t, or we can\'t tell, the crew is asked first.';
const needsOf = (offer) => (offer.commitment === 'conditional' ? offer.min_homes || 1 : 1);
const hashOf = (what) => crypto.createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 20);
const versionOf = (offer, request) => hashOf([TERMS.map((key) => offer[key] ?? null), PLACE.map((key) => request[key] ?? null)]);
/** What stands behind the screen: what is left for the crew of each price, and what lies between the homes. */
async function moreOf(offer, request) {
  const left = await Promise.all((offer.price_options || []).filter((option) => option.price_cents > 0)
    .map(async (option) => (await require('./money').shareOf({ business_user_id: offer.business_user_id }, option.price_cents, rules.taxInside(option.price_cents, offer.tax_rate_bp))).net_cents));
  return hashOf([left, await require('./teams').groupArea(offer, request)]);
}
/**
 * Whether a home's tap may open this very day at once, and its crew can still be asked where it doesn't: both are what the home reads. Not while as many others wait for that day as it
 * has room for: then it could open without this home. `tapped`: the reservation it is making this very moment.
 */
const atOnce = async (offer, request, now = new Date(), tapped = null) => mayOpen(offer, request) && await tripGroups().stillAsked(offer, request, now) === true
  && (await require('./reservations').waitingFor(offer.id)).filter(({ reservation }) => String(reservation.id) !== String(tapped)).length < tripGroups().roomOf(offer);
const mayOpen = (offer, request) => Boolean(yesOf(offer)?.at_once) && on(true) && offers().standing(offer) === 'pending' && offer.commitment !== 'conditional' && yesOf(offer).seen === versionOf(offer, request) && !Object.hasOwn(offer.worth, 'min_proceeds_cents');
/** Whether the crew hasn't heard of this day: it opened by itself at night. In the morning it hears how many homes there are then, and how many left. */
async function unheard(day) {
  const { data, error } = await supabaseAdmin.from(TABLE).select('worth').eq('crew_day_id', day.id).eq('status', 'opened').not('worth->yes_ahead->>night', 'is', null).is(TOLD, null).limit(1);
  if (error) throw store.unavailable('yes_ahead_unheard', error);
  return data.length > 0;
}
/** Opened at night, and only the home that did it knows so far. */
const waits = (offer, timezone) => Boolean(yesOf(offer)?.night) && !yesOf(offer).told && !tripGroups().mayHear(new Date(), timezone);
const without = ({ yes_ahead: _gone, ...worth }) => worth;
const pressing = (yes) => Boolean(yes?.used) && Date.now() - Date.parse(yes.used) < PRESS_MS;
/** While it is being opened by a yes: for how many homes at most. Else null. */
const pressingFor = (offer) => (pressing(yesOf(offer)) ? yesOf(offer).most_homes : null);
/** The calendars that say something about this trip, each with the mark of that connection: one that went and came back has another. */
const calendarsOf = async (offer, request) => (await calendars.saying(await offers().dayThatGoes(offer, request))).map((row) => `${row.calendar_id}|${row.finished || ''}`).sort();

/** Whether this person may still answer for the business: an owner or editor of it, whose place in the team is as it was at `since`, with an account that is open. Throws when it can't be read. */
async function mayStill(businessUserId, userId, since) {
  if (!(await days.crewAccess(businessUserId, userId, 'profile.edit')).hasAccess) return false;
  const { data: seats, error: unread } = await supabaseAdmin.from('BusinessTeam').select('updated_at').eq('business_user_id', businessUserId).eq('user_id', userId);
  if (unread) throw store.unavailable('yes_ahead_team', unread);
  if (seats.some((seat) => Date.parse(seat.updated_at) > Date.parse(since))) return false;
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(String(userId));
  if (error) { if (error.status === 404) return false; throw store.unavailable('yes_ahead_person', error); }
  // A block that ended since counts too: it was there after the yes.
  return Boolean(data?.user) && !data.user.deleted_at && !(Date.parse(data.user.banned_until) > Date.parse(since));
}

/** Why the yes doesn't count for this offer any more, in a word for our own log, or null. What can't be read throws. */
async function over(offer, request, yes = yesOf(offer)) {
  if (!onFor(yes)) return 'off';
  if (Object.hasOwn(offer.worth, 'min_proceeds_cents')) return 'least_sum';
  if (yes.seen !== versionOf(offer, request)) return 'changed';
  if (!(Date.parse(offer.expires_at) > Date.now())) return 'ended';
  if (!await mayStill(offer.business_user_id, yes.by, yes.at)) return 'person';
  if (yes.more !== await moreOf(offer, request)) return 'changed';
  const now = await calendarsOf(offer, request);
  return now.length && now.join() === (yes.calendars || []).join() ? null : 'calendar';
}

// ── What the crew reads, says and takes back ───────────────────

const AT_ONCE = 'Homes can reserve this at once while your calendar is free. You hear it at once, at night from 8 AM.';
const mayAtOnce = (offer) => on(true) && offer.commitment !== 'conditional';
/** For a crew's list and its calendar page: Map of offer id → { yes_ahead } for each of its offers that has such a yes or could get one. `given`: null, or who said it and for how many homes. */
async function forCrew(list, requestOf) {
  const out = new Map();
  const some = list.filter((offer) => pool.isPooled(requestOf.get(String(offer.request_id))) && offers().isLive(offer) && (yesOf(offer) || on() || mayAtOnce(offer)));
  if (!some.length) return out;
  const ids = [...new Set(some.map((offer) => yesOf(offer)?.by).filter(Boolean))];
  const { data, error } = ids.length ? await supabaseAdmin.from('User').select('id, first_name, name').in('id', ids) : { data: [] };
  if (error) throw store.unavailable('yes_ahead_names', error);
  const names = new Map(data.map((u) => [String(u.id), u.first_name || u.name]));
  for (const offer of some) {
    const [yes, request] = [yesOf(offer), requestOf.get(String(offer.request_id))];
    let stands = Boolean(yes) && onFor(yes) && yes.seen === versionOf(offer, request);
    try {
      if (stands) stands = yes.more === await moreOf(offer, request); // eslint-disable-line no-await-in-loop -- the few that have such a yes
    } catch (err) {
      // Nobody can say whether it stands: the crew reads its offers all the same, and nothing about this yes.
      logger.warn('crewDay.yes_ahead_unread', { offerId: offer.id, error: err.message });
      continue; // eslint-disable-line no-continue
    }
    const open = offers().standing(offer) === 'pending' && !yes;
    const opens = on(true) ? { at_once: open && mayAtOnce(offer) } : {};
    out.set(String(offer.id), { yes_ahead: {
      version: versionOf(offer, request), least_homes: needsOf(offer), most_homes: offer.capacity,
      given: yes ? { by_name: names.get(String(yes.by)) || 'Somebody on your team', at_text: rules.formatDeadline(yes.at, request.timezone), most_homes: yes.most_homes, stands, ...(yes.at_once ? { at_once: true } : {}) } : null,
      text: !yes && !on() ? AT_ONCE : !yes ? `Say yes now, and this day opens by itself once ${needsOf(offer) > 1 ? `${count(needsOf(offer))} have` : 'a home has'} reserved and your calendar is free. You hear it at once.`
        : stands && yes.at_once ? 'A home that reserves this opens the day at once while your calendar is free. Otherwise we ask you. You hear it at once, at night from 8 AM.'
        : stands ? `This day opens by itself with ${yes.most_homes === needsOf(offer) ? count(yes.most_homes) : `${needsOf(offer)} to ${count(yes.most_homes)}`} while your calendar is free. Otherwise we ask you.` : 'This yes doesn\'t count any more. We ask you.',
      ...(opens.at_once ? { at_once_text: AT_ONCE } : {}),
      can: { say: open && on(), take_back: Boolean(yes), ...opens },
    } });
  }
  return out;
}
const viewOf = async (offer, request) => ({ ...offers().forItsCrew(offer, request), ...(await forCrew([offer], new Map([[String(request.id), request]]))).get(String(offer.id)) });

/** POST /offers/:id/yes-ahead { version, most_homes }, or { version, at_once: true }: an owner's or editor's yes to this very offer, as its page showed it. */
async function say(offerId, userId, { version, most_homes: homes, at_once: once = false } = {}) {
  const { offer, request } = await offers().forCrew(offerId, userId);
  if (!on(once === true)) throw new CrewDayError(404, 'NOT_FOUND', 'This isn\'t open yet.');
  if (!pool.isPooled(request)) throw refuse('NOT_POOLED', 'Here one home chooses for the street, and then we ask you.');
  if (offers().standing(offer) !== 'pending') throw refuse('OFFER_ENDED', offer.status === 'chosen' ? 'Homes are ready. Answer them now.' : 'This offer has ended. Send a fresh one.');
  if (once === true && !mayAtOnce(offer)) throw refuse('NEEDS_HOMES', 'This day needs several homes, so one alone can\'t open it.');
  if (version !== versionOf(offer, request)) throw refuse('CHANGED', 'This offer just changed. Refresh and look again.');
  if (Object.hasOwn(offer.worth, 'min_proceeds_cents')) throw refuse('NOT_BY_ITSELF', 'We ask you about this day.');
  const most = once === true ? offer.capacity : homes;
  if (!Number.isInteger(most) || most < needsOf(offer) || most > offer.capacity) throw new CrewDayError(422, 'VALIDATION', `Enter ${needsOf(offer)} to ${count(offer.capacity)}.`, { field: 'most_homes' });
  const before = yesOf(offer);
  if (before?.seen === version && before.most_homes === most && Boolean(before.at_once) === (once === true) && String(before.by) === String(userId)) return viewOf(offer, request);
  if (before && before.seen === version) throw refuse('SAID_ALREADY', 'Somebody on your team said yes already. Take that back first.');
  const counted = await calendarsOf(offer, request);
  if (!counted.length) throw refuse('NEEDS_CALENDAR', 'Connect the calendar of whoever goes first. Without it we can\'t tell whether that time is free.');
  const yes = { id: crypto.randomUUID(), by: String(userId), at: nowIso(), seen: version, more: await moreOf(offer, request), most_homes: most, calendars: counted, used: null, ...(once === true ? { at_once: true } : {}) };
  const said = await offers().move(offer, ['pending'], { worth: { ...offer.worth, yes_ahead: yes } }, (q) => q.eq('updated_at', offer.updated_at));
  if (!said) throw refuse('CHANGED', 'This offer just changed. Refresh and look again.');
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'crew', kind: 'yes_ahead_said', data: { offer_id: offer.id, yes_id: yes.id, most_homes: most, ...(yes.at_once ? { at_once: true } : {}) }, visibleTo: 'operator' });
  // The homes may be there already.
  await tripGroups().form(request).catch((err) => logger.warn('crewDay.groups_later', { requestId: request.id, error: err.message }));
  return viewOf(await offers().load(offer.id), request);
}

/** Takes this very yes off its offer, unless it is being used this moment. Null when it is, or is gone. */
async function remove(offer, yes) {
  const { data, error } = await supabaseAdmin.from(TABLE).update({ worth: without(offer.worth), updated_at: nowIso() }).eq('id', offer.id).eq(MINE, yes.id)
    .or(`${USED}.is.null,${USED}.lt.${new Date(Date.now() - PRESS_MS).toISOString()}`).in('status', ['pending', 'chosen']).select('*').maybeSingle();
  if (error) throw store.unavailable('yes_ahead_remove', error);
  return data;
}
/** POST /offers/:id/yes-ahead/take-back: any owner or editor, at any time, also while it is switched off. What is open stays open. */
async function takeBack(offerId, userId) {
  const { offer, request } = await offers().forCrew(offerId, userId);
  const yes = yesOf(offer);
  if (offer.status === 'opened' && offer.crew_day_id && yes) throw refuse('DAY_OPEN', 'This day is open already. You find it in your Crew Days.', { crew_day_id: offer.crew_day_id });
  if (!yes) return viewOf(offer, request);
  const now = await remove(offer, yes);
  if (now) {
    await store.addEvent({ day: request, actorUserId: userId, actorRole: 'crew', kind: 'yes_ahead_over', data: { offer_id: offer.id, yes_id: yes.id, why: 'taken_back' }, visibleTo: 'operator' });
    return viewOf(now, request);
  }
  const newest = await offers().load(offer.id);
  if (yesOf(newest) && offers().isLive(newest) && !pressing(yesOf(newest))) return viewOf(newest, request);
  if (!yesOf(newest)) return viewOf(newest, request);
  throw refuse('OPENING', 'This day is being opened right now. Look again in a moment.');
}

// ── When a group is ready ──────────────────────────────────────

/** Whether this crew is being asked about another offer on that date. Its own yes there is still to come, and at night nothing may take that from its homes. */
async function askedElsewhere(offer) {
  const { data, error } = await supabaseAdmin.from(TABLE).select('id').eq('business_user_id', offer.business_user_id).eq('service_date', offer.service_date).eq('status', 'chosen').neq('id', offer.id).gt('confirm_by', nowIso()).limit(1);
  if (error) throw store.unavailable('yes_ahead_elsewhere', error);
  return data.length > 0;
}
/** One server and one try for this group: whoever took the yes back before this is the first. */
async function claim(offer, yes) {
  const { data, error } = await supabaseAdmin.from(TABLE).update({ worth: { ...offer.worth, yes_ahead: { ...yes, used: nowIso(), opened: undefined, night: undefined, told: undefined } }, updated_at: nowIso() }).eq('id', offer.id).eq('status', 'chosen').eq('updated_at', offer.updated_at).eq(MINE, yes.id)
    .or(`${USED}.is.null,${USED}.lt.${new Date(Date.now() - PRESS_MS).toISOString()}`).select('*').maybeSingle();
  if (error) throw store.unavailable('yes_ahead_claim', error);
  return data;
}
async function unclaim(offerId, yes) {
  const now = await offers().load(offerId);
  if (!now || yesOf(now)?.id !== yes.id) return;
  await offers().move(now, ['pending', 'chosen'], { worth: { ...now.worth, yes_ahead: { ...yesOf(now), used: null } } }, (q) => q.eq('updated_at', now.updated_at).eq(MINE, yes.id));
}

/**
 * This offer has its group, and nobody has heard of it yet (./tripGroups.js, send). Answers the id of the day when the crew's yes from before opened it, else null: then the crew is asked.
 * `tapped`: the reservation a home is making this very moment. It never throws. The calendars are read before anything is claimed, so nothing waits for them.
 */
async function press(offer, request, now = new Date(), tapped = null) {
  const yes = yesOf(offer);
  if (!yes) return null;
  const no = (why) => { logger.info('crewDay.yes_ahead_asks', { offerId: offer.id, why }); return null; };
  let mine = null;
  // By the time it is then: a run that began before six opens nothing after it.
  const at = tripGroups().runningFrom(now);
  const late = () => !yes.at_once && !tripGroups().isStaffed(at(), request.timezone);
  try {
    const why = await over(offer, request, yes);
    if (why) { await remove(offer, yes); return no(why); }
    // At once only for a home that read so and agreed to it. Everybody else, and the clock, asks the crew.
    if (yes.at_once && (tapped?.mode !== 'this_crew' || !String(tapped.consent_text).includes(HOME_TEXT))) return no('not_tapped');
    if (late()) return no('night');
    // Without them the day would wait for Pantopus, and that isn't what was said yes to.
    if (!(await store.readiness(offer.business_user_id)).documents_verified) return no('documents');
    if (!await calendars.readAnew(await offers().dayThatGoes(offer, request))) return no('calendar_unread');
    if (late()) return no('night');
    // The homes' own yes was to what the crew sent. Changed since, by whatever: it is asked.
    if (!await offers().asSent(offer)) return no('not_as_sent');
    const night = !tripGroups().mayHear(at(), request.timezone);
    if (night && await askedElsewhere(offer)) return no('asked_elsewhere');
    mine = await claim(offer, yes);
    if (!mine) return no('claimed');
    await tripGroups().onlyAgreed(mine, { night });
    const group = await tripGroups().view(mine, request);
    if (group.state !== 'checking' || group.waits_for_pantopus || group.stops < needsOf(mine) || group.stops > yes.most_homes) { await unclaim(mine.id, yes); return no('homes'); }
    const dayId = await offers().confirm(mine.id, yes.by, { version: group.version, stops: group.stops, total_cents: group.total_cents }, { ahead: yesOf(mine), tapped: tapped?.id, night });
    await tell(mine.id, request, group.stops);
    return dayId;
  } catch (err) {
    // Its answer got lost, or something after the opening failed: the day is open all the same.
    const newest = mine && await offers().load(offer.id).catch(() => null);
    if (newest?.status === 'opened' && newest.crew_day_id && yesOf(newest)?.opened) { await tell(offer.id, request); return newest.crew_day_id; }
    if (mine) await unclaim(offer.id, yes).catch((again) => logger.warn('crewDay.yes_ahead_kept', { offerId: offer.id, error: again.message }));
    return no(err.code || err.message);
  }
}
/** The crew hears that its day opened by itself, once (the notice's own key), and that is written down. Nothing while the day isn't open to homes, wasn't opened by this yes, or opened at night. */
async function tell(offerId, request, homes = null) {
  try {
    const offer = await offers().load(offerId);
    const yes = yesOf(offer);
    if (offer?.status !== 'opened' || !offer.crew_day_id || !yes?.opened || yes.told || waits(offer, request.timezone)) return;
    const day = await store.getDay(offer.crew_day_id, { kind: 'offer' });
    if (day && NOT_YET.includes(day.status)) return;
    if (day && day.status !== 'cancelled') {
      const all = homes ? [] : (await store.bookingsByDay([day.id])).get(String(day.id)) || [];
      const left = all.filter((b) => b.consent_at && b.cancelled_by === 'household' && Date.parse(b.cancelled_at) >= Date.parse(yes.opened)).length;
      const many = homes || all.filter((b) => rules.COMMITTED.includes(b.status)).length;
      await require('./notices').openedAhead(request, offer, day.id, { homes: many || left ? many : null, left, said: yes.at, most: yes.most_homes });
    }
    await offers().move(offer, ['opened'], { worth: { ...offer.worth, yes_ahead: { ...yes, told: nowIso() } } }, (q) => q.eq(MINE, yes.id));
  } catch (err) { logger.warn('crewDay.yes_ahead_untold', { offerId, error: err.message }); }
}
/** In the morning after: the homes that came along, and the street, hear what they hear after a crew's own yes. Each notice has its own key, so nobody hears it twice, and the home that tapped not again. */
async function tellMorning(offer, request, day) {
  const homes = (await store.bookingsByDay([day.id])).get(String(day.id)) || [];
  for (const home of homes.filter((b) => b.reservation_id && rules.COMMITTED.includes(b.status))) await require('./notices').reservationVisit(day, home, { id: home.reservation_id }); // eslint-disable-line no-await-in-loop -- one day's homes
  if (day.status === 'open') await offers().tellPool(offer, request, day);
}
/** What is still to do after an opening: the record of whose yes it was, where a server stopped, and the notices of a night. */
async function finishOpened() {
  const data = await require('./clock').everyRow(() => supabaseAdmin.from(TABLE).select('*').eq('status', 'opened').not('crew_day_id', 'is', null).not(OPENED, 'is', null).is(TOLD, null).lt('updated_at', new Date(Date.now() - PRESS_MS).toISOString()), 'yes_ahead_opened');
  for (const offer of data) {
    /* eslint-disable no-await-in-loop -- hardly ever one */
    try {
      const [day, request] = [await store.getDay(offer.crew_day_id, { kind: 'offer' }), await store.getDay(offer.request_id, { kind: 'request' })];
      if (!day || !request || NOT_YET.includes(day.status)) continue;
      const { data: said, error: unread } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('kind', 'offer_opened').eq('data->>offer_id', String(offer.id)).eq('data->>crew_day_id', String(day.id)).limit(1);
      if (unread) throw store.unavailable('yes_ahead_record', unread);
      if (!said.length) await offers().finish(offer, request, day, yesOf(offer));
      if (waits(offer, request.timezone)) continue;
      if (yesOf(offer).night && day.status !== 'cancelled') await tellMorning(offer, request, day);
      await tell(offer.id, request);
    } catch (err) { logger.warn('crewDay.yes_ahead_later', { offerId: offer.id, error: err.message }); }
    /* eslint-enable no-await-in-loop */
  }
}

// ── The clock ──────────────────────────────────────────────────

/** Ends every yes that doesn't count any more, so that none comes back with a switch, a right or a calendar. What can't be read waits for the next run. */
async function run() {
  await finishOpened();
  const live = await require('./clock').everyRow(() => supabaseAdmin.from(TABLE).select('*').in('status', ['pending', 'chosen']).not(MINE, 'is', null), 'yes_ahead');
  const requestOf = await store.daysById([...new Set(live.map((offer) => offer.request_id))]);
  let ended = 0;
  for (const offer of live) {
    /* eslint-disable no-await-in-loop -- a few offers at most */
    try {
      const [yes, request] = [yesOf(offer), requestOf.get(String(offer.request_id))];
      const why = request && await over(offer, request, yes);
      if (why && await remove(offer, yes)) {
        ended += 1;
        await store.addEvent({ day: request, actorRole: 'system', kind: 'yes_ahead_over', data: { offer_id: offer.id, yes_id: yes.id, why }, visibleTo: 'operator' });
      }
    } catch (err) { logger.warn('crewDay.yes_ahead_later', { offerId: offer.id, error: err.message }); }
    /* eslint-enable no-await-in-loop */
  }
  return { yes_ahead_ended: ended };
}

module.exports = { HOME_TEXT, on, atOnce, waits, unheard, pressingFor, forCrew, say, takeBack, press, run, versionOf };
