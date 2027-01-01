'use strict';

/**
 * "Home while you're away" (docs/product/autopilot-v2/16-home-while-away-contract.md), behind the switch `home_while_away`: what falls
 * at home in the days somebody gave in Mail, who has it, and what nobody has yet.
 *
 * **That a home is empty is told to nobody but the person themself.** The page goes to them alone, into no log, no notification and no
 * language model. Whoever is asked gets the words, the time and the data of any other request (services/homeAsks.js). Nothing is sent
 * before a tap. When a part can't be read the page says so, and never that everything has someone.
 */

const { DateTime } = require('luxon');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const planService = require('../plans/planService');
const { loadViewer } = require('../plans/planViewer');
const homeAsks = require('../homeAsks');
const rules = require('../ai/rules');
const takingCare = require('../ai/takingCare');
const { clip, zoneOr } = require('../ai/assistantKit');
const { validTimezone } = require('../../utils/timezone');
const { iso, monthDay, dayWords } = require('../ai/plainTimes');
const { within } = require('../ideas/words');
const { tripsOf, oneForEachHome, awayOn, homeWithZone } = require('./trip');
const { rowsFor, pickupsIn, keyOf, listed, ROW_ID, NO_NAME } = require('./rows');
const { goesOn, turnOn, ruleToPause, tidy } = require('./goesOn');
const store = require('./store');

const SWITCH = 'home_while_away';
const LINK = 'pantopus://away';
const DATES_LINK = 'pantopus://mailbox/vacation';
// The page answers within 1.5 seconds: a part that takes longer is said to be missing.
const PART_MS = 1300;
const READY_DAYS = 2;

class AwayError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const gone = () => new AwayError(404, 'AWAY_GONE', 'Those travel dates are over or were changed.');
const changed = () => new AwayError(409, 'CANT_ASK_NOW', "This can't be asked any more. The page has been brought up to date.");
const words = (title, line) => ({ title, line });
const open = (label, link) => ({ kind: 'open', label, style: 'plain', link });
/**
 * What is open, in one sentence: "2 things on the list have nobody yet, and 1 from Wednesday isn't ticked off". Two parts at most: what
 * nobody has, what went by without a tick, and what is the person's own, in that order. Null when nothing is. `said`: something else is
 * open too, and stands beside this line.
 */
function openWords({ nobody, mine, undone, said }, now, list = 'on the list') {
  const things = (n) => `${n} ${said ? 'other ' : ''}${n === 1 ? 'thing' : 'things'}`;
  const gone = undone.length && undone.every((one) => one.hasSame(undone[0], 'day')) ? `from ${dayWords(undone[0], now)}` : 'from the last days';
  const parts = [
    nobody && [`${things(nobody)} ${list} ${nobody === 1 ? 'has' : 'have'} nobody yet`, null],
    undone.length && [`${things(undone.length)} ${gone} ${undone.length === 1 ? "isn't" : "aren't"} ticked off`, `${undone.length} ${gone} ${undone.length === 1 ? "isn't" : "aren't"} ticked off`],
    mine && [`${things(mine)} ${list} ${mine === 1 ? 'is' : 'are'} yours`, `${mine} ${mine === 1 ? 'is' : 'are'} yours`],
  ].filter(Boolean);
  return parts.length ? parts.slice(0, 2).map(([first, next], i) => (i ? next : first)).join(', and ') : null;
}

/** Is it on for this person (or their id)? Only with the simpler Today, and where Mail, which has the dates, is on. */
async function isOn(user) {
  if (!isLaunchFeatureEnabled('mailbox')) return false;
  const person = typeof user === 'string' ? user : { id: user.id, role: user.role || null };
  const [on, today] = await Promise.all([isFeatureEnabled(SWITCH, person), isFeatureEnabled('taken_care_of', person)]);
  return on && today;
}

/** The page about this trip. Without its id it is about the first one. */
const linkTo = (trip, trips) => (trip.id === trips[0].id ? LINK : `${LINK}?id=${trip.id}`);

/** Whether this person is away from this home on this local day, by a page they have. */
const awayAt = async (userId, homeId, isoDate) => (await isOn(String(userId))) && awayOn(userId, homeId, isoDate);

/**
 * Whether the bins may be asked for from here: only for somebody who could ask the same from Your week. Without that, every such request
 * would come from this page, and so tell whoever gets it where the asker is.
 */
const canAsk = (user) => isFeatureEnabled('your_week', { id: user.id, role: user.role || null });

/** Only apps with the simpler Today open this page, and they draw every kind of plan (needsYouToday.js says the same). */
const readerOf = (user) => ({ id: user.id, role: user.role || null, plansBiz: true, plansMore: true, plansGuests: true, plansExtras: true });

// ─── The page ──────────────────────────────────────────────────────────────

/** "March 9 to 12", "March 30 to April 2", "March 9". The day they are back is in it, as they gave it. */
function spanWords({ first, back }) {
  if (+first === +back) return first.toFormat('LLLL d');
  return `${first.toFormat('LLLL d')} to ${back.hasSame(first, 'month') ? back.toFormat('d') : back.toFormat('LLLL d')}`;
}

/** Their own plans that start in those days, also when they are away already. */
const cardsOf = ({ hosting, going }) => [...hosting, ...going];
/** This person's own plans, as cards: { hosting, going }. None with Plans off. */
const plansOf = async (user) => (await isFeatureEnabled('plans', user) ? planService.listMine(await loadViewer(user)) : { hosting: [], going: [] });

async function plansIn({ hosting, going }, trip) {
  const from = Math.max(trip.first.toMillis(), trip.now.toMillis());
  const rows = (cards, say) => cards.filter((card) => ['upcoming', 'live'].includes(card.state) && !card.dates && card.starts_at
    && Date.parse(card.starts_at) >= from && Date.parse(card.starts_at) < trip.back.toMillis())
    .map((card) => {
      const at = DateTime.fromISO(card.starts_at, { zone: 'utc' }).setZone(trip.zone);
      return { at: at.toMillis(), title: clip(card.title, 80), line: say(monthDay(at, trip.now)), link: `pantopus://plans/${card.id}` };
    });
  return [
    ...rows(hosting, (day) => `You host it on ${day}. Change or cancel it?`),
    ...rows(going, (day) => `You said you'd come, on ${day}. Tell them if you can't?`),
  ].sort((a, b) => a.at - b.at).map(({ at: _at, ...plan }) => plan);
}

const blank = (now, zone) => ({
  state: 'none', id: null, title: 'Going away?', line: 'Give the days, and see what falls in them at home.', as_of: iso(now.getTime()), time_zone: zone, home: null, others: [], rows: [], asked_line: null,
  mail_line: null, plans: [], goes_on: [], turn_on: null, nothing_line: null, alone: null, problem: null, actions: [open('Give the dates', DATES_LINK)],
});

/** `turn_on` as the apps read it. */
const turnOnView = (found) => found && { id: found.id, title: found.title, rows: found.rows };

/** The rows of Taken care of, read once for the whole answer, and by the home's clock when there is a trip. */
function careOf(user, trip, at) {
  let read = null;
  return () => (read ||= takingCare.rowsNow(user, trip ? trip.now : DateTime.fromJSDate(at, { zone: zoneOr(null) }), { weather: false }));
}

/** GET /api/ai/away: the whole page. It changes nothing. `id`: the trip it is about, when they have given dates for two homes. */
async function page(person, { id = null, now: at = new Date() } = {}) {
  const user = readerOf(person);
  const [on, trips, records] = await Promise.all([isOn(user), tripsOf(user.id, at), store.listFor(user.id)]);
  const trip = trips.find((one) => one.id === id) || trips[0] || null;
  const care = careOf(user, trip, at);
  const late = [];
  const part = (name, run, otherwise) => within(PART_MS, run()).catch((err) => {
    // Not whose: most parts are read only for somebody with travel dates.
    logger.warn('away.part_unread', { part: name, error: err.message });
    late.push(name);
    return otherwise;
  });
  if (!on) {
    // Only what was paused from here is left of it: it can still be turned on again.
    const back = await turnOn({ records, care });
    if (!back) throw new AwayError(404, 'AWAY_OFF', 'Not found');
    return { ...blank(at, null), title: 'What you paused', line: 'You paused these for the days you were away.', turn_on: turnOnView(back), actions: [] };
  }
  // On the first page alone: it is about an earlier trip, whichever home this one is for.
  const back = trip && trip !== trips[0] ? null : part('turn_on', () => turnOn({ records, care }), null);
  if (!trip) return { ...blank(at, null), turn_on: turnOnView(await back), problem: late.length ? words("We couldn't check everything", 'Try again in a while.') : null };
  const record = records.find((one) => one.id === trip.id) || null;
  const own = plansOf(user);
  own.catch(() => null);
  const [found, plans, going, again] = await Promise.all([
    // Without the plans nobody can be asked: whoever is out with them that evening would be, and Your week never asks them.
    part('rows', async () => { const cards = await own.then(cardsOf, () => null); return rowsFor({ userId: user.id, trip, record, canAsk: Boolean(cards) && await canAsk(user), plans: cards || [] }); }, null), part('plans', async () => plansIn(await own, trip), []),
    part('goes_on', async () => goesOn({ userId: user.id, trip, record, care: await care() }), []), back,
  ]);
  return {
    ...blank(at, trip.zone), state: trip.state, id: trip.id, title: `Away ${spanWords(trip)}`, line: 'Only you can see this page.', home: { id: trip.home.id, name: trip.home.name, line: trip.home.line },
    // Dates for another home too: what falls there is on a page of its own.
    others: oneForEachHome([trip, ...trips]).slice(1).map((one) => ({ id: one.id, title: `Away ${spanWords(one)}`, line: one.home.line, link: linkTo(one, trips) })),
    rows: found?.rows || [],
    asked_line: !found ? null : found.asked.length ? `You asked ${listed(found.asked)} about the bins. We didn't say why.` : "You haven't asked anyone.",
    mail_line: `Your letters wait until the morning of ${trip.mail_until.toFormat('LLLL d')}.`,
    plans, goes_on: going, turn_on: turnOnView(again),
    nothing_line: !found ? null : found.unseen ? UNSEEN[found.unseen] : found.rows.length ? null : "Nothing is on the household's list for those days.",
    alone: found?.alone ? { line: 'Nobody else is in your household on Pantopus. You can ask someone you know in a chat.', label: 'Open Messages', link: 'pantopus://chat' } : null,
    problem: late.length ? words("We couldn't check everything", 'Try again in a while.') : null,
    actions: [open('Change the dates', DATES_LINK), open('Add something', `pantopus://homes/${trip.home.id}/tasks`)],
  };
}

// ─── The taps ──────────────────────────────────────────────────────────────

/** The trip a tap is about, still the one on the screen. */
async function tripFor(user, id, at) {
  if (!(await isOn(user))) throw new AwayError(404, 'AWAY_OFF', 'Not found');
  const trip = (await tripsOf(user.id, at)).find((one) => one.id === id);
  if (!trip) throw gone();
  return trip;
}

/** "Ask Sam": the same request as from Your week, if what was on the screen is still true. */
async function ask(user, { id, row_id: rowId, user_id: to }, { io, now: at = new Date() }) {
  const trip = await tripFor(user, id, at);
  const [kind, date] = rowId.split(':');
  const me = String(user.id);
  const there = kind === 'bins' && (await pickupsIn(trip, me) || []).find((pickup) => pickup.date === date);
  if (!there || !(await canAsk(user))) throw changed();
  const [before, people] = await Promise.all([homeAsks.asksFor(trip.home.id, date), homeAsks.peopleAtHome(trip.home.id, me)]);
  // The same tap again finds its request sent.
  if (before.some((one) => one.user_id === me && one.asked === to && ['asked', 'accepted', 'done'].includes(one.state))) return page(user, { id, now: at });
  const question = await homeAsks.questionFor({
    homeId: trip.home.id, userId: me, now: trip.now, date, kinds: there.kinds, before,
    people: people.filter((one) => one.may_ask).map(homeAsks.faceOf), plans: cardsOf(await plansOf(user)),
  });
  // Its words change from day to day, and the row's id with them: only what was on the screen is ever sent.
  if (question?.id !== rowId || !question.people.some((one) => one.user_id === to)) throw changed();
  await homeAsks.send({ userId: me, homeId: trip.home.id, question, to, io }).catch((err) => { throw err.code === 'CANT_ASK_NOW' ? changed() : err; });
  return page(user, { id, now: at });
}

/** "It can wait" and its undo. The task stays as it is. */
async function hide(user, { id, row_id: rowId }, { now: at = new Date(), back = false }) {
  const trip = await tripFor(user, id, at);
  const mark = store.fingerprint(id, keyOf(rowId));
  await store.change(user.id, trip.hold_id, (outcome) => {
    const others = outcome.hidden.filter((one) => one !== mark);
    if (back) return others.length === outcome.hidden.length ? null : { ...outcome, hidden: others };
    return others.length < outcome.hidden.length || others.length >= store.MOST_HIDDEN ? null : { ...outcome, hidden: [...others, mark] };
  });
  return page(user, { id, now: at });
}

/** "Pause": what the button on Taken care of does, and remembered, so that it is asked about when they are back. */
async function pause(user, { id, rule_id: ruleId }, { now: at = new Date() }) {
  const trip = await tripFor(user, id, at);
  const none = () => new AwayError(409, 'RULE_GONE', "That isn't there any more. The page has been brought up to date.");
  const rule = await ruleToPause(user.id, ruleId);
  if (rule.gone) throw none();
  if (!rule.off) {
    // Remembered first: one that is remembered and still on isn't asked about, and one that is off would never be.
    await store.change(user.id, trip.hold_id, (outcome) => ({ ...outcome, done: false, paused: [...outcome.paused.filter((one) => one !== ruleId), ruleId].slice(-20) }));
    await store.forget(user.id, ruleId, { exceptHold: trip.hold_id });
    await rules.changeRule(user, ruleId, { enabled: false }).catch((err) => { throw err.code === 'RULE_NOT_FOUND' ? none() : err; });
  }
  return page(user, { id, now: at });
}

/** "Leave them off", also after the switch went off. */
async function done(user, { id }, { now: at = new Date() }) {
  const record = await store.byId(user.id, id);
  if (!record) throw gone();
  await store.change(user.id, record.subject.id, (outcome) => (outcome.done ? null : { ...outcome, done: true }));
  return page(user, { now: at }).catch((err) => {
    // With the switch off nothing is left of the page.
    if (err.code === 'AWAY_OFF') return { ...blank(at, null), title: 'What you paused', line: 'It stays off.', actions: [] };
    throw err;
  });
}

// ─── On Today ──────────────────────────────────────────────────────────────

// What somebody may not look up, said on the page.
const UNSEEN = {
  tasks: "You can't see the household's tasks, so only the bins would be here.",
  bins: "You can't see the household's pickup days, so the bins aren't here.",
  both: "You can't see the household's tasks or its pickup days.",
};

/** One line about home for someone who is away (contract, section 7): what is on the list, never what somebody will do. */
function todayLine({ rows, open, unseen }, trip) {
  const said = openWords(open, trip.now);
  // What is open stands beside it already (needsYouToday.js).
  if (said || open.said) return said;
  const waiting = rows.find((row) => row.state === 'waiting');
  if (waiting) return `${waiting.who === NO_NAME ? waiting.who : `${waiting.who}'s answer`} about the bins`;
  // Of what they may not see nothing is said.
  if (unseen) return null;
  return rows.length ? 'Nothing on the list is open' : `Nothing is on the list until ${dayWords(trip.back, trip.now)}`;
}

/**
 * The bins of one pickup day for whoever won't be there that evening: { link, hidden }, else null. `hidden`: they said it can wait.
 * For the person alone: an error says nothing of a trip, because it goes into a log beside their id.
 */
const binsAway = (...asked) => readBinsAway(...asked).catch(() => { throw new Error('Requests at home could not be checked'); });
async function readBinsAway(userId, homeId, date, at = new Date()) {
  if (!(await isOn(String(userId)))) return null;
  const trips = await tripsOf(String(userId), at);
  const trip = trips.find(({ home, zone, first, back }) => { const evening = DateTime.fromISO(date, { zone }).minus({ days: 1 }); return home.id === homeId && evening >= first && evening < back; });
  if (!trip) return null;
  const record = await store.byId(String(userId), trip.id);
  return { link: linkTo(trip, trips), hidden: Boolean(record?.outcome.hidden?.includes(store.fingerprint(trip.id, `bins:${date}`))) };
}

/**
 * For GET /api/ai/needs-you?view=today: { away, items, gone }. `items` are for the person's own screen alone (`private`); `away.open`:
 * something at home is open, so Today doesn't say that all is well; `gone`: they are away now from the home Today shows.
 * Only for an app that says it opens this page: another one is told nothing at all.
 * @param {Set<string>|null} o.opens  What the app says it opens.
 * @param {string|null} o.homeId      The home Today shows.
 * @param {{ home: string, date: string }[]} o.said  Pickup days whose bins have an item of their own there: said once.
 */
async function today({ user, opens, homeId = null, said = [], now: at = new Date() }) {
  if (!opens?.has('away')) return { away: null, items: [], gone: false };
  const [on, records] = await Promise.all([isOn(user), store.listFor(user.id)]);
  const all = on ? await tripsOf(user.id, at) : [];
  const trips = oneForEachHome(all);
  const care = careOf(user, trips[0] || null, at);
  const items = [];
  const item = (id, type, title, subtitle, hideAfter, link = LINK) => items.push({ id: `${type}:${id}`, type, title, subtitle, hide_after: hideAfter, link });
  const near = trips.filter((trip) => trip.state === 'away' || trip.first.diff(trip.now.startOf('day'), 'days').days <= READY_DAYS);
  const [found, back] = await Promise.all([
    Promise.all(near.map((trip) => rowsFor({
      userId: String(user.id), trip, record: records.find((one) => one.id === trip.id) || null, canAsk: false, plans: [],
      said: new Set(said.filter(({ home }) => home === trip.home.id).map(({ date }) => `bins:${date}`)),
    }))),
    turnOn({ records, care }),
  ]);
  if (back && back.until > at.getTime()) {
    const [first, ...more] = back.rows;
    item(back.id, 'away_back', 'Turn these back on?', more.length ? `${first.title}, and ${more.length} more` : first.title, back.until);
  }
  // With two homes it is always said which.
  const lines = near.map((trip, i) => {
    const loose = openWords(found[i].open, trip.now, `on the list at ${trip.several ? trip.home.street : 'home'}`);
    if (trip.state === 'ahead' && loose) item(trip.id, 'away_ready', 'Before you go', loose, trip.first.toMillis(), linkTo(trip, all));
    // On the morning they are back they are at home again, and there is no day left to say anything about.
    const gone = trip.state === 'away' && trip.now < trip.back;
    return { gone, home: trip.home.id, open: gone && Boolean(loose), title: trip.several ? `At ${trip.home.street}` : 'At home', line: gone ? todayLine(found[i], trip) : null, link: linkTo(trip, all) };
  });
  // One line: about the home where something is open, if there is one.
  const shown = lines.find((one) => one.open) || lines.find((one) => one.line);
  return {
    away: shown ? { title: shown.title, line: shown.line, link: shown.link, private: true, open: shown.open } : null, items,
    gone: lines.some((one) => one.gone && (!homeId || one.home === homeId)),
  };
}

/** "7:02 AM at home", when the phone tells another time than home's: { time_zone, label, times_line }, else null. */
async function homeClock({ homeId, deviceZone, zone, now }) {
  const device = validTimezone(typeof deviceZone === 'string' ? deviceZone : null);
  if (!device || !homeId) return null;
  const home = await homeWithZone(homeId);
  const offset = (name) => now.setZone(name).offset;
  if (!home || offset(device) === offset(home.zone)) return null;
  // The times beside it are written for the zone of this answer: only then are they home's.
  return { time_zone: home.zone, label: 'at home', times_line: offset(zone) === offset(home.zone) ? 'Times here are the time at home.' : null };
}

module.exports = { SWITCH, AwayError, ROW_ID, isOn, awayAt, binsAway, page, ask, hide, pause, done, today, homeClock, tidy };
