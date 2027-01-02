'use strict';

/**
 * A crew's yes given beforehand to one offer of its own on a street's pool (docs/product/crew-day/README.md). Two kinds, each off behind its own switch, and never in the pilot:
 *
 *   CREW_DAY_ACCEPTS_ITSELF=on   once the homes it needs have reserved, from 8 AM to 6 PM
 *   CREW_DAY_INSTANT=on          `at_once`: in a home's own tap, at any hour, on a day that comes in any case. The clock never opens one by it
 *
 *  - It only presses the crew's own button, offers.confirm, once for a group, with exactly the homes that stand in it then. Every check of a tap is made there, and nothing is decided, closed, booked or released here.
 *  - It belongs to what was on the screen when it was said (`seen`): another date, work, price, number or crew, whoever changed it, and it is over. It is never carried to another offer.
 *  - Anything that isn't known means that the crew is asked as always: no calendar, one that doesn't answer, a right that can't be read.
 *  - It stands in the offer's own `worth.yes_ahead`: { id, by, at, seen, most_homes, calendars, used, at_once }. Homes never read of it. Of `at_once` they read what their tap does (HOME_TEXT), and it is part of their yes.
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
// A server that stopped while it pressed: after this long the yes may be used, or taken back, again.
const PRESS_MS = 2 * 60 * 1000;
/** All of an offer that a crew says yes to. `expires_at` too: a longer offer is another one. */
const TERMS = ['id', 'business_user_id', 'request_id', 'team_id', 'service_date', 'window_start', 'window_end', 'rain_date', 'capacity', 'radius_m', 'commitment', 'min_homes', 'minutes_per_home', 'tax_rate_bp',
  'price_options', 'add_ons', 'included', 'excluded', 'outside_only', 'prep_note', 'note', 'expires_at'];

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
const versionOf = (offer) => crypto.createHash('sha256').update(JSON.stringify(TERMS.map((key) => offer[key] ?? null))).digest('hex').slice(0, 20);
/** Whether a home's tap may open this very day at once. */
const atOnce = (offer) => Boolean(yesOf(offer)?.at_once) && on(true) && offers().standing(offer) === 'pending' && offer.commitment !== 'conditional' && yesOf(offer).seen === versionOf(offer) && !Object.hasOwn(offer.worth, 'min_proceeds_cents');
const without = ({ yes_ahead: _gone, ...worth }) => worth;
const pressing = (yes) => Boolean(yes?.used) && Date.now() - Date.parse(yes.used) < PRESS_MS;
/** The calendars that say something about this trip: their ids, in order. */
const calendarsOf = async (offer, request) => (await calendars.saying(await offers().dayThatGoes(offer, request))).map((row) => row.calendar_id).sort();

/** Whether this person may still answer for the business: an owner or editor of it, with an account that is open. Throws when it can't be read. */
async function mayStill(businessUserId, userId) {
  if (!(await days.crewAccess(businessUserId, userId, 'profile.edit')).hasAccess) return false;
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(String(userId));
  if (error) { if (error.status === 404) return false; throw store.unavailable('yes_ahead_person', error); }
  return Boolean(data?.user) && !data.user.deleted_at && !(Date.parse(data.user.banned_until) > Date.now());
}

/** Why the yes doesn't count for this offer any more, in a word for our own log, or null. What can't be read throws. */
async function over(offer, request, yes = yesOf(offer)) {
  if (!onFor(yes)) return 'off';
  if (Object.hasOwn(offer.worth, 'min_proceeds_cents')) return 'least_sum';
  if (yes.seen !== versionOf(offer)) return 'changed';
  if (!(Date.parse(offer.expires_at) > Date.now())) return 'ended';
  if (!await mayStill(offer.business_user_id, yes.by)) return 'person';
  const now = await calendarsOf(offer, request);
  return now.length && now.join() === (yes.calendars || []).join() ? null : 'calendar';
}

// ── What the crew reads, says and takes back ───────────────────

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
    const stands = Boolean(yes) && onFor(yes) && yes.seen === versionOf(offer);
    const open = offers().standing(offer) === 'pending' && !yes;
    const opens = on(true) ? { at_once: open && mayAtOnce(offer) } : {};
    out.set(String(offer.id), { yes_ahead: {
      version: versionOf(offer), least_homes: needsOf(offer), most_homes: offer.capacity,
      given: yes ? { by_name: names.get(String(yes.by)) || 'Somebody on your team', at_text: rules.formatDeadline(yes.at, request.timezone), most_homes: yes.most_homes, stands, ...(yes.at_once ? { at_once: true } : {}) } : null,
      text: !yes && !on() ? 'Homes can reserve this at once while your calendar is free. You hear it at once.' : !yes ? `Say yes now, and this day opens by itself once ${needsOf(offer) > 1 ? `${count(needsOf(offer))} have` : 'a home has'} reserved and your calendar is free. You hear it at once.`
        : stands && yes.at_once ? 'A home that reserves this opens the day at once while your calendar is free. Otherwise we ask you.'
        : stands ? `This day opens by itself with ${yes.most_homes === needsOf(offer) ? count(yes.most_homes) : `${needsOf(offer)} to ${count(yes.most_homes)}`} while your calendar is free. Otherwise we ask you.` : 'This yes doesn\'t count any more. We ask you.',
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
  if (version !== versionOf(offer)) throw refuse('CHANGED', 'This offer just changed. Refresh and look again.');
  if (Object.hasOwn(offer.worth, 'min_proceeds_cents')) throw refuse('NOT_BY_ITSELF', 'We ask you about this day.');
  if (once === true && !mayAtOnce(offer)) throw refuse('NEEDS_HOMES', 'This day needs several homes, so one alone can\'t open it.');
  const most = once === true ? offer.capacity : homes;
  if (!Number.isInteger(most) || most < needsOf(offer) || most > offer.capacity) throw new CrewDayError(422, 'VALIDATION', `Enter ${needsOf(offer)} to ${count(offer.capacity)}.`, { field: 'most_homes' });
  const before = yesOf(offer);
  if (before?.seen === version && before.most_homes === most && Boolean(before.at_once) === (once === true) && String(before.by) === String(userId)) return viewOf(offer, request);
  if (before && before.seen === version) throw refuse('SAID_ALREADY', 'Somebody on your team said yes already. Take that back first.');
  const counted = await calendarsOf(offer, request);
  if (!counted.length) throw refuse('NEEDS_CALENDAR', 'Connect the calendar of whoever goes first. Without it we can\'t tell whether that time is free.');
  const yes = { id: crypto.randomUUID(), by: String(userId), at: nowIso(), seen: version, most_homes: most, calendars: counted, used: null, ...(once === true ? { at_once: true } : {}) };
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

/** One server and one try for this group: whoever took the yes back before this is the first. */
async function claim(offer, yes) {
  const { data, error } = await supabaseAdmin.from(TABLE).update({ worth: { ...offer.worth, yes_ahead: { ...yes, used: nowIso() } }, updated_at: nowIso() }).eq('id', offer.id).eq('status', 'chosen').eq('updated_at', offer.updated_at).eq(MINE, yes.id)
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
  try {
    const why = await over(offer, request, yes);
    if (why) { await remove(offer, yes); return no(why); }
    // At once only for a home that read so and agreed to it. Everybody else, and the clock, asks the crew.
    if (yes.at_once ? tapped?.mode !== 'this_crew' || !String(tapped.consent_text).includes(HOME_TEXT) : !tripGroups().isStaffed(now, request.timezone)) return no(yes.at_once ? 'not_tapped' : 'night');
    if (!await calendars.readAnew(await offers().dayThatGoes(offer, request))) return no('calendar_unread');
    mine = await claim(offer, yes);
    if (!mine) return no('claimed');
    const group = await tripGroups().view(mine, request);
    if (group.state !== 'checking' || group.waits_for_pantopus || group.stops < needsOf(mine) || group.stops > yes.most_homes) { await unclaim(mine.id, yes); return no('homes'); }
    const dayId = await offers().confirm(mine.id, yes.by, { version: group.version, stops: group.stops, total_cents: group.total_cents }, { ahead: yes });
    await told(mine, request, dayId, yes, group.stops);
    return dayId;
  } catch (err) {
    // Its answer got lost, or something after the opening failed: the day is open all the same.
    const newest = mine && await offers().load(offer.id).catch(() => null);
    if (newest?.status === 'opened' && newest.crew_day_id) { await told(newest, request, newest.crew_day_id, yes, null); return newest.crew_day_id; }
    if (mine) await unclaim(offer.id, yes).catch((again) => logger.warn('crewDay.yes_ahead_kept', { offerId: offer.id, error: again.message }));
    return no(err.code || err.message);
  }
}
const told = (offer, request, dayId, yes, homes) => require('./notices').openedAhead(request, offer, dayId, { homes, said: yes.at }).catch((err) => logger.warn('crewDay.yes_ahead_untold', { offerId: offer.id, error: err.message }));

// ── The clock ──────────────────────────────────────────────────

/** Ends every yes that doesn't count any more, so that none comes back with a switch, a right or a calendar. What can't be read waits for the next run. */
async function run() {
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

module.exports = { HOME_TEXT, on, atOnce, forCrew, say, takeBack, press, run, versionOf };
