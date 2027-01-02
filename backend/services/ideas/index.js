'use strict';

/**
 * Finding things: one good idea at a time (docs/product/autopilot-v2/11-finding-things-contract.md), behind the switch
 * `finding_things`. POST /api/ideas answers with one real row that fits this hour and this place (a plan, an event, a
 * place that is open, a park, a task at home), or says plainly that nothing does. The order and the words are written in
 * code, never by the model, and nothing is stored: the app sends back what it has already shown.
 */

const { DateTime } = require('luxon');
const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');
const { isFeatureEnabled } = require('../featureFlagService');
const { zoneFor } = require('../ai/plainTimes');
const { money } = require('../businessMoney/shared');
const { placeFor } = require('./where');
const { within } = require('./words');
const { toEat, toWalk, toRead } = require('./places');
const { outdoors } = require('./weather');
const { upcomingEvents } = require('./events');
const { plansToJoin, plansOn } = require('./plans');
const { tasksToDo } = require('./tasks');
const { toOrder, orderPage, shopsTakingOrders, ordersOn } = require('./orders');

const SWITCH = 'finding_things';
// `order` is another switch's (orders.js); the route asks for it.
const WANTS = ['eat', 'do', 'done', 'friends', 'around', 'order'];
const SIGNED_OUT = new Set(['eat', 'do']);
// The whole answer takes at most four seconds. A source that hasn't answered by its time couldn't be read; the first look
// at a new area's places takes the longest.
const ANSWER_MS = 3900;
const SOURCE_MS = 1500;
const PLACES_MS = 3500;
const WEATHER_MS = 2500;
// Whether something could be ordered is only a way on: from this very shop beside its card, or nearby where nothing is open. Where no
// shop takes orders it is known at once. Else it is priced for this person, as the order itself is: a place that is ready waits this
// long for it at most, "nothing" a little longer.
const FROM_THEM_MS = 700;
const INSTEAD_MS = 2500;
// A plan or an event: time to get there, and still this part of the day.
const STARTS_FROM = { minutes: 30 };
const STARTS_TO = { hours: 6 };
const NEXT_WITHIN = { hours: 36 };
const NIGHT_FROM = 22;
const NIGHT_TO = 5;

/** Is Finding things on? For someone signed out only when it is on for everyone. */
const ideasOn = (user) => isFeatureEnabled(SWITCH, user ? { id: user.id, role: user.role } : null);

const minutesOf = (now) => now.hour * 60 + now.minute;
const isNight = (now) => now.hour >= NIGHT_FROM || now.hour < NIGHT_TO;

function mealHeading(now) {
  const at = minutesOf(now);
  if (at >= 300 && at < 630) return 'Breakfast nearby';
  if (at >= 630 && at < 900) return 'Lunch nearby';
  if (at >= 1020 && at < 1290) return 'Dinner nearby';
  return 'Something to eat nearby';
}
const isMealtime = (now) => { const at = minutesOf(now); return (at >= 630 && at < 840) || (at >= 1020 && at < 1200); };

const HEADINGS = { do: 'Something to do', done: 'Get something done', friends: 'See friends', around: 'Right now' };
const headingOf = (want, now) => (['eat', 'order'].includes(want) ? mealHeading(now) : HEADINGS[want]);

const button = (kind, label, style = 'plain', more = {}) => ({ kind, label, style, ...more });
const TRY_ELSE = button('change', 'Try something else');
const TYPE_PLACE = button('type_place', 'Type a place');
const NOT_THERE = 'Not here? Type the state too, or a ZIP code.';
const say = (title, line = null, note = null) => ({ title, line, note });
const FORGOTTEN = 'Used for this answer, then forgotten.';

// ─── The sources, each read on its own ─────────────────────────────────────

/**
 * Runs the sources of a choice side by side: { of: name → result or null, failed: names that couldn't be read }.
 * @param {Record<string, [number, () => Promise<any>]>} sources  Each with its own time.
 * @param {number} until  When the answer must be on its way.
 */
async function readAll(sources, until) {
  const names = Object.keys(sources);
  const results = await Promise.allSettled(names.map((name) => within(Math.min(sources[name][0], Math.max(0, until - Date.now())), Promise.resolve().then(sources[name][1]))));
  const of = {};
  const failed = [];
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') of[names[i]] = result.value;
    else {
      of[names[i]] = null;
      failed.push(names[i]);
      // Never the place, nor anything that names it.
      logger.warn('ideas.source_failed', { source: names[i], error: result.reason?.message });
    }
  });
  return { of, failed };
}

const timed = (read, from, to) => (read || []).filter(({ at }) => at >= from && at <= to);

function thingsOn({ user, where, now, opens, reader }) {
  const read = { user, where, now, from: now, to: now.plus(NEXT_WITHIN), opens, reader };
  const canOpenPlans = !opens || opens.has('plan');
  return {
    plans: [SOURCE_MS, () => (canOpenPlans ? plansToJoin(read) : [])],
    events: [PLACES_MS, () => upcomingEvents(read)],
  };
}

/** What there is time to get to in the next hours, and the first other thing. At night that is all there is to say. */
function onNow({ plans, events }, now) {
  const all = [...(plans || []), ...(events || [])].sort((a, b) => a.at - b.at);
  const from = now.plus(STARTS_FROM);
  const to = now.plus(STARTS_TO);
  const fits = ({ at }) => !isNight(now) && at >= from && at <= to;
  return { plans: (plans || []).filter(fits), events: (events || []).filter(fits), next: all.find((one) => one.at > now && !fits(one)) || null };
}

const nextLine = (next, now) => `The next thing nearby is ${next.idea.title}, ${next.at.hasSame(now, 'day') ? 'today' : next.at.hasSame(now.plus({ days: 1 }), 'day') ? 'tomorrow' : next.at.toFormat('cccc')} at ${next.at.toFormat('h:mm a')}.`;

const WHY_NOT = {
  wet: 'Rain or snow is likely in the next 2 hours, and nothing else is on nearby.',
  cold: "It's close to freezing or below, and nothing else is on nearby.",
  hot: "It's very hot out, and nothing else is on nearby.",
  alert: "There's a severe weather alert, so we're not sending you outdoors.",
  dark: "It's dark or getting dark, and nothing else is on nearby.",
};

/** Where this person could order right now, at these shops alone: a link, or null. Late or failed, it is as if they couldn't. */
const orderLink = (ask, shops, ms, only = null) => within(Math.min(ms, Math.max(0, ask.until - Date.now())), orderPage(ask, shops, only)).catch(() => null);

/** What hasn't been shown yet, and still holds. */
const stillGood = (ideas, { shown, now }) => ideas.filter((idea) => Date.parse(idea.hide_after) > now.toMillis() && !shown.includes(idea.id));

// ─── The choices ───────────────────────────────────────────────────────────

const CHOICES = {
  async eat(ask) {
    // The shops that take orders are looked up meanwhile. Unread, it is as if there were none.
    const shops = ask.user ? ordersOn(ask.user).then((on) => (on ? shopsTakingOrders(ask) : [])).catch(() => []) : [];
    const { of, failed } = await readAll({ eat: [PLACES_MS, () => toEat(ask)] }, ask.until);
    if (failed.length) return { failed };
    const { ideas, nearest, known, unread } = of.eat;
    const left = stillGood(ideas, ask);
    // Under a shop's card only its own orders: "Order something to pick up" there would sound like this shop.
    const from = left[0]?.kind === 'business' ? await orderLink(ask, shops, FROM_THEM_MS, left[0].id.replace(/^business:/, '')) : null;
    if (from) left[0].actions = [...left[0].actions, button('order_from', 'Order from them', 'plain', { link: from })];
    const instead = !left.length && !unread && (await orderLink(ask, shops, INSTEAD_MS)) ? [button('order_instead', 'Order something to pick up')] : [];
    const sure = isNight(ask.now) ? "Nothing we're sure is open right now" : "Nothing we're sure is open nearby";
    return {
      ideas, failed: unread ? ['eat'] : [], nearest: nearest?.idea || null,
      nothing: () => say(sure, nearest?.why || (known ? null : "We don't know a place to eat within 10 miles.")), actions: [...instead, TRY_ELSE],
    };
  },

  /** One order to look at. A place to eat is looked for beside it: in most towns that is the answer. */
  async order(ask) {
    const eat = within(Math.min(PLACES_MS, Math.max(0, ask.until - Date.now())), toEat({ ...ask, shown: [] })).catch(() => null);
    const { of, failed } = await readAll({ order: [PLACES_MS, () => toOrder(ask)] }, ask.until);
    if (failed.length) return { failed };
    const { ideas, more, seen, late, why, meal, day } = of.order;
    const nothing = () => (late ? say('That time has passed today', 'Try a later one.') : why ? say(why.title, why.line)
      : say('Nothing we can order for you nearby', `No shop near you takes orders on Pantopus for that${ask.order.most_cents ? ` at ${money(ask.order.most_cents)} or less with tax` : ''} ${day || 'right now'}.`));
    const change = [button('change', 'Change my ask')];
    if (ideas.length) {
      // For a pickup time later today, the meal is that one's. On another day it is whatever they wanted for then.
      const at = ideas[0].starts_at ? DateTime.fromISO(ideas[0].starts_at, { zone: ask.now.zoneName }) : ask.now;
      return { ideas, more, failed: [], nothing, actions: change, heading: meal && !day ? mealHeading(at) : 'Something to pick up nearby' };
    }
    // Somewhere to eat is no answer to a jar of jam that is sold out.
    // Nor is one that is open now an answer for another day.
    const place = seen || day || (why && !why.dish) ? null : await eat;
    return { ideas, seen, failed: [], nearest: place?.ideas[0] || place?.nearest?.idea || null, actions: change, nothing };
  },

  async do(ask) {
    const night = isNight(ask.now);
    const { of, failed } = await readAll({
      ...thingsOn(ask),
      // Weather first: without it nobody is sent outdoors.
      walk: [WEATHER_MS + PLACES_MS, async () => {
        const weather = await within(WEATHER_MS, outdoors(ask.where, { now: ask.now, takeNew: ask.takeNew }));
        return weather.fits ? toWalk({ where: ask.where, now: ask.now, weather, shown: ask.shown, until: ask.until }) : { ideas: [], why: weather.why };
      }],
      ...(night ? {} : { read: [PLACES_MS, () => toRead(ask)] }),
    }, ask.until);
    const { plans, events, next } = onNow(of, ask.now);
    const ideas = [...plans, ...events].map(({ idea }) => idea);
    if (!night) ideas.push(...(of.walk?.ideas || []), ...(of.read || []));
    if (of.walk?.unread) failed.push('walk');
    const line = () => {
      if (next) return nextLine(next, ask.now);
      if (night) return null;
      return WHY_NOT[of.walk?.why] || `We don't know a park or an event near ${ask.where.town || 'here'}.`;
    };
    return {
      ideas, failed, nearest: next?.idea || null, actions: [TRY_ELSE],
      nothing: () => say(night ? "Nothing we'd send you out for at this hour" : 'Nothing fits right now', line()),
    };
  },

  async friends(ask) {
    const { of, failed } = await readAll({
      plans: thingsOn(ask).plans,
      on: [SOURCE_MS, () => plansOn(ask.user)],
    }, ask.until);
    const { plans, next } = onNow({ plans: of.plans }, ask.now);
    // A friend's plan first, however much sooner somebody else's starts.
    const ideas = [...plans.filter(({ friend }) => friend), ...plans.filter(({ friend }) => !friend)].map(({ idea }) => idea);
    const start = of.on && (!ask.opens || ask.opens.has('start_plan')) ? [button('start_plan', 'Start a plan', 'filled')] : [];
    return {
      ideas, failed, nearest: next?.idea || null, actions: [...start, TRY_ELSE],
      nothing: () => say(next?.at.hasSame(ask.now, 'day') ? 'No plans near you just yet'
        : ask.now.hour >= 17 || ask.now.hour < NIGHT_TO ? 'No plans near you tonight' : 'No plans near you today',
        next ? nextLine(next, ask.now).replace('The next thing nearby', 'The next one') : start.length ? 'You could start one. Nobody is asked until you post it.' : null),
    };
  },

  async done(ask) {
    const { of, failed } = await readAll({ tasks: [SOURCE_MS, () => (!ask.opens || ask.opens.has('task') ? tasksToDo(ask) : [])] }, ask.until);
    if (failed.length) return { failed };
    return { ideas: of.tasks, ask: say('What needs doing?', 'Say it in your own words. Nothing is sent or booked until you say yes.') };
  },

  /** The card on Around you: no card at all unless something fits. */
  async around(ask) {
    if (isNight(ask.now)) return { ideas: [], failed: [], nothing: () => say('Nothing fits right now'), actions: [] };
    const { of, failed } = await readAll({
      ...thingsOn(ask),
      ...(isMealtime(ask.now) ? { eat: [PLACES_MS, () => toEat(ask)] } : {}),
      walk: [WEATHER_MS + PLACES_MS, async () => {
        const weather = await within(WEATHER_MS, outdoors(ask.where, { now: ask.now, takeNew: ask.takeNew }));
        return weather.fits ? toWalk({ where: ask.where, now: ask.now, weather, shown: ask.shown, until: ask.until }) : { ideas: [] };
      }],
    }, ask.until);
    const { plans, events } = onNow(of, ask.now);
    if (of.eat?.unread) failed.push('eat');
    return {
      ideas: [...[...plans, ...events].sort((a, b) => a.at - b.at).map(({ idea }) => idea), ...(of.eat?.ideas || []), ...(of.walk?.ideas || [])],
      failed, nothing: () => say('Nothing fits right now'), actions: [],
    };
  },
};

// ─── The answer ────────────────────────────────────────────────────────────

/** What was looked for, exactly as it was used, so that the next one is looked for in the same way. Null when nothing was said. */
function askedOf({ words = null, by = null, most_cents = null, avoid = null }) {
  return words || by || most_cents || avoid?.length ? { words, by, most_cents, avoid: avoid?.length ? avoid : null } : null;
}

const EMPTY = { near: null, idea: null, another: false, message: null, nearest: null, places: [], places_line: null, actions: [] };
const NEEDS_ACCOUNT = {
  friends: say('Sign in to see plans near you', 'Plans are only for people on Pantopus.'),
  done: say('Sign in to get something done', 'Then you can use your own lists, or ask in your own words.'),
  around: say('Sign in to see what is around you'),
  order: say('Sign in to order something', 'Your orders are kept with your account.'),
};

const whereQuestion = (want, unknown = false) => {
  // Plans can be joined from a real location, a home or a saved place, not from a town somebody typed.
  const typed = want !== 'friends';
  return {
    state: 'where',
    message: unknown ? say("We couldn't find that town", 'Try a town with its state, or a ZIP code.', FORGOTTEN) : say('Where are you?', 'So we can find something close.', FORGOTTEN),
    actions: [button('use_location', 'Use my location', 'filled'), ...(typed ? [TYPE_PLACE] : [])],
  };
};

const couldntLook = () => ({
  state: 'unavailable', message: say("We couldn't look just now", 'It may be your connection, or it may be us.'), actions: [button('try_again', 'Try again')],
});

/**
 * One idea.
 * @param {object} request
 * @param {{ id: string, role?: string }|null} request.user  null: signed out
 * @param {string} request.want  WANTS
 * @param {object|null} [request.where]  { kind: 'point'|'typed'|'picked', … }, as the route checked it
 * @param {string[]} [request.shown]  ids already shown
 * @param {string[]|null} [request.opens]  what the app can open; null: everything
 * @param {string|null} [request.deviceZone]
 * @param {object} [request.order]  want `order`: { words, by, most_cents, avoid }, as the route checked it
 * @param {() => boolean} [request.takeNew]  whether the weather of one more new square may be looked up
 * @param {Date} [request.now]
 */
async function oneIdea({ user, want, where = null, shown = [], opens = null, deviceZone = null, order = {}, takeNew, now: at = new Date() }) {
  let zone = null;
  let place = null;
  const answer = (part) => {
    const now = DateTime.fromJSDate(at, { zone });
    metrics.countIdea(want, part.state);
    return { as_of: at.toISOString(), time_zone: zone, want, heading: headingOf(want, now), ...(want === 'order' ? { asked: askedOf(order) } : {}), ...EMPTY, near: place?.label ? { label: place.label, basis: place.basis } : null, ...part };
  };
  const ownZone = () => (user ? zoneFor(user.id, deviceZone) : zoneFor(null, deviceZone));
  const until = Date.now() + ANSWER_MS;
  if (!user && !SIGNED_OUT.has(want)) {
    zone = await ownZone();
    return answer({ state: 'sign_in', message: NEEDS_ACCOUNT[want], actions: [button('sign_in', 'Sign in', 'filled')] });
  }
  if (want !== 'done') {
    try {
      place = await within(SOURCE_MS, placeFor(user, where));
    } catch (err) {
      logger.warn('ideas.source_failed', { source: 'where', error: err.message });
      zone = await ownZone();
      return answer(couldntLook());
    }
  }
  zone = place?.timeZone || await ownZone();
  if (place?.missing || place?.unknown) return answer(whereQuestion(want, place.unknown));
  // A town somebody typed doesn't let them ask to join a plan (planViewer.js), so there would be nothing to show.
  if (want === 'friends' && (place?.basis === 'town' || place?.towns)) return answer({ ...whereQuestion(want), near: null });
  if (place?.towns) {
    return answer({ state: 'which', message: say(`Which ${place.towns.every((town) => town.label.split(',')[0] === place.towns[0].label.split(',')[0]) ? place.towns[0].label.split(',')[0] : 'one'}?`, null, FORGOTTEN), places: place.towns, places_line: NOT_THERE, actions: [TYPE_PLACE] });
  }
  if (place?.outside) return answer({ state: 'nothing', message: say("Pantopus doesn't know places here yet", 'For now it knows the United States.'), actions: [TRY_ELSE] });

  const now = DateTime.fromJSDate(at, { zone });
  const names = opens ? new Set(opens) : null;
  const found = await CHOICES[want]({ user, where: place, now, opens: names, takeNew, until, shown, order });
  const left = stillGood(found.ideas || [], { shown, now });
  if (left.length) {
    return answer({ state: 'idea', idea: left[0], another: left.length > 1 || Boolean(found.more), ...(found.heading ? { heading: found.heading } : {}) });
  }
  // Nothing found while something couldn't be read is not "nothing".
  if (found.failed?.length) return answer(couldntLook());
  // With nothing shown before, the app goes to Ask Pantopus directly: a page with that one button would only be a step more.
  if (found.ask) return answer({ state: 'ask', message: found.ask, at_once: !shown.length, actions: [button('ask', 'Ask Pantopus', 'filled', { text: null })] });
  if (stillGood(found.ideas || [], { shown: [], now }).length || found.seen) return answer({ state: 'nothing', message: say("That's all we have for now", 'You have seen everything that fits right now.'), actions: found.actions });
  return answer({ state: 'nothing', message: found.nothing(), nearest: found.nearest || null, actions: found.actions });
}

// ─── Today ─────────────────────────────────────────────────────────────────

const TODAY_FROM = { minutes: 45 };
const TODAY_TO = { hours: 4 };

/**
 * The one timely idea for a Today on which nothing needs the person: a plan or an event with a start of its own, soon and
 * at a decent hour, near the place Today shows. Never a café: one is open every day, and that would only fill the space.
 * Null when there is none, and when anything couldn't be read: a missing idea is nothing to report.
 */
async function todaysIdea({ user, opens: names = null, now: at = new Date(), reader = null }) {
  try {
    const where = await placeFor(user, null);
    if (!where.point) return null;
    const now = DateTime.fromJSDate(at, { zone: where.timeZone });
    const { of } = await readAll(thingsOn({ user, where, now, opens: names, reader }), Date.now() + SOURCE_MS);
    const soon = timed([...(of.plans || []), ...(of.events || [])], now.plus(TODAY_FROM), now.plus(TODAY_TO))
      .filter((one) => one.at.hasSame(now, 'day') && one.at.hour >= 7 && (one.at.hour < 21 || (one.at.hour === 21 && one.at.minute === 0)))
      .sort((a, b) => a.at - b.at || Number(Boolean(b.friend)) - Number(Boolean(a.friend)));
    return soon[0]?.idea || null;
  } catch (err) {
    logger.warn('ideas.today_failed', { userId: user.id, error: err.message });
    return null;
  }
}

module.exports = { oneIdea, todaysIdea, ideasOn, SWITCH, WANTS };
