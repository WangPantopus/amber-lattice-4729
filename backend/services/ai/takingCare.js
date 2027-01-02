'use strict';

/**
 * "Taken care of": what Pantopus does for a person on its own, what it did, what is off and why, and Pause all
 * (docs/product/autopilot-v2/10-first-part-contract.md, sections 4 and 5). Behind the switch `taken_care_of`.
 *
 * Nothing new is stored. The rows are the standing rules (rules.js), check-backs (followUps.js), plan alerts (memory.js)
 * and the person's plans set to repeat (planSeries.js); what was done is their runs, and the cards the person approved.
 * Every sentence is written here, so three apps say the same thing. Only the person's own rows are read.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { nextHouseholdPickup } = require('../addressCalendarService');
const planService = require('../plans/planService');
const planSeries = require('../plans/planSeries');
const planRules = require('../plans/planRules');
const { localDisplayNames } = require('../../utils/identityProfiles');
const { isUuid, clip, homesOf, firstNameOf } = require('./assistantKit');
const { findAction, FEWER_ACTION } = require('./cardState');
const { linkFor } = require('./appGuide');
const pauses = require('./pauses');
const rules = require('./rules');
const followUps = require('./followUps');
const orderReminders = require('./orderReminders');
const pickupPartner = require('./pickupPartner');
const homeAsks = require('../homeAsks');
const orderHelp = require('../businessCommerce/orderHelp');
const { money } = require('../businessMoney/shared');
const planTell = require('../plans/planTell');
const tables = require('../tables');
const dealRows = require('../deals/rows');
const dealStore = require('../deals/store');
const { zoneFor, inZone, iso, monthDay, dayWords, pastDay, capital, dayAndTime, daysFrom, fullClock } = require('./plainTimes');

const PAUSED_LINE = 'Paused. Weekly and repeating plans, pickup reminders, reminders to order again, check-backs, plan alerts and shop watches have stopped. Your briefings stay on.';
// With forecast checks on the page, they stop too.
const PAUSED_WITH_CHECKS = PAUSED_LINE.replace('plan alerts and shop watches', 'plan alerts, forecast checks for your plans and shop watches');
// With a search or a comparison that waits, those too, and that they don't come back by themselves.
const withDeals = (line, deals) => (deals.coming.some((one) => one.state === 'paused')
  ? `${line.replace('Weekly and repeating plans', `Searches, comparisons,${deals.coming.some((one) => one.level === 'negotiate') ? ' negotiations,' : ''} weekly and repeating plans`)} Review each ${deals.coming.some((one) => one.level === 'negotiate') ? 'search, comparison or negotiation' : 'search or comparison'} before it starts again.` : line);
const PAUSED_ROW = 'Paused with everything else';
const PAUSED_NOTE = 'Everything is paused. Resume to start it again.';
const DONE_UNREAD = "We couldn't load what was done.";
const PAGE = { default: 30, max: 50 };
const PICKUP_WORDS = { garbage: 'garbage', recycling: 'recycling', yard_waste: 'yard waste', bulk_pickup: 'bulk items' };
const ALERT_NOUNS = {
  watch_party: 'watch parties', pickup_game: 'pickup games', walk_coffee: 'walks', study_group: 'study groups', playdate: 'playdates',
  food_drinks: 'food and drinks', game_night: 'game nights', outdoors: 'outdoor plans', something_else: 'plans',
};
const ALERT_NUDGE = 'plan_you_like';

const listed = (words) => (words.length <= 1 ? words[0] || '' : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const sentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);

// ─── What there is ─────────────────────────────────────────────────────────

async function alertsOf(userId) {
  const { data, error } = await supabaseAdmin.from('AgentMemoryItem').select('id, home_id, fact, structured')
    .eq('user_id', userId).eq('kind', 'plan_alert').order('created_at', { ascending: true }).limit(100);
  if (error) throw new Error(`Plan alerts read failed: ${error.message}`);
  if (!data || !data.length) return { alerts: [], off: null };
  // They come as suggestions, measured from a home: without either, none can.
  const [{ data: prefs, error: prefsError }, { homes }] = await Promise.all([
    supabaseAdmin.from('UserNotificationPreferences').select('suggestions_enabled, suggestions_muted').eq('user_id', userId).maybeSingle(),
    homesOf(userId, { orThrow: true }),
  ]);
  if (prefsError) throw new Error(`Preferences read failed: ${prefsError.message}`);
  const until = Date.parse(prefs?.suggestions_muted?.[ALERT_NUDGE]);
  const off = prefs?.suggestions_enabled !== true ? { why: 'suggestions_off' }
    : until > Date.now() ? { why: 'fewer', until }
      : homes.length ? null : { why: 'no_home' };
  return { alerts: data, off };
}

/** Everything the page and its count rest on. Throws when any of it can't be read. */
async function facts(userId, now, reader = null, user = null) {
  // Read beside the rest: only the deals have to know it first.
  const pausing = pauses.pausedAt(userId);
  const [paused, ruleRows, waiting, reminders, partners, plans, alerts, asks, refunds, forecasts, checks, tableRows, deals] = await Promise.all([
    pausing, rules.readRules(userId), followUps.listWaiting(userId), orderReminders.list(userId), pickupPartner.list(userId), planSeries.waitingOf(userId), alertsOf(userId),
    homeAsks.mine(userId, new Date(now)), orderHelp.waitingOf(userId, now), planTell.watched(userId, now), planTell.isOn(userId), tables.mine({ id: userId, role: null }, { now, reader, asking: false }),
    // Deals are for people with their own switches (services/deals). Without the person their role isn't known, and there are none.
    user ? pausing.then((since) => dealRows.rowsOf(user, { now: DateTime.fromMillis(now, { zone: reader || 'UTC' }), paused: since })) : { on: false, coming: [], off: [] },
  ]);
  const on = ruleRows.filter((rule) => rule.enabled);
  // A plan on its last date has nothing left to post.
  const series = plans.map((plan) => ({ plan, next: planSeries.nextTimes(plan, now) })).filter(({ next }) => next);
  // One plan is one thing: the forecast for the next date of a weekly or repeating one belongs to its own row.
  const own = new Set([...on.map((rule) => (rule.kind === 'plan_repeat' ? rule.config?.latest_plan_id : null)), ...series.map(({ plan }) => plan.post_id)].filter(Boolean));
  return {
    paused,
    on,
    off: ruleRows.filter((rule) => !rule.enabled),
    waiting,
    reminders,
    // A pickup that somebody at home reminds of: both of them see it.
    partners,
    series,
    alerts: alerts.off ? [] : alerts.alerts,
    alertsOff: alerts.off ? alerts.alerts : [],
    alertsWhy: alerts.off,
    // Asked of someone at home, until they answer or the job is done.
    asks: asks.filter((ask) => ['asked', 'accepted'].includes(ask.state)),
    // Asked of a shop, until it answers or the time is over.
    refunds,
    // Their outdoor plans whose forecast is checked: those that are a row by it alone, and those that have one of their own. `checks`:
    // whether this page lists forecasts at all.
    forecasts: forecasts.filter((plan) => !own.has(plan.post_id)), forecastsOfRows: forecasts.filter((plan) => own.has(plan.post_id)), checks,
    // Asked of a café, held or set, until its day is over.
    tables: tableRows.filter(({ state }) => TABLE_STATES.includes(state)),
    deals,
  };
}

const TABLE_STATES = ['asked', 'held', 'other_time', 'taken'];

const countOf = (found) => found.on.length + found.waiting.length + found.reminders.length + found.partners.length + found.series.length + found.alerts.length + found.asks.length + found.refunds.length + found.forecasts.length + found.tables.length + found.deals.coming.length;

/** The line under Needs you: { count, paused, line }. Throws when it can't be read. */
async function summary(userId, now = new Date(), user = null) {
  const found = await facts(userId, now.getTime(), null, user);
  const count = countOf(found);
  const paused = Boolean(found.paused);
  const line = !count ? null : paused ? 'Everything Pantopus does for you is paused' : `Pantopus is taking care of ${count} ${count === 1 ? 'thing' : 'things'}`;
  return { count, paused, line };
}

// ─── One row ───────────────────────────────────────────────────────────────

const control = (kind, label, { style = 'plain', id = null, link = null, onRow = false, confirm = null } = {}) => ({ kind, label, style, id, link, on_row: onRow, confirm });
const remove = (kind, id, body) => control(kind, 'Delete', { style: 'destructive', id, confirm: { title: 'Delete this?', body, yes: 'Delete', no: 'Keep it' } });

// The rows of a plan, whose picture is the weather's once there is some (contract 10, section 4).
const PLAN_KINDS = ['weekly_plan', 'repeating_plan', 'plan_weather'];

/** `line` and `next` are for a row that runs; a paused one says so instead, and an off one says why. */
function row({ id, kind, title, line, at = null, sentence: said, next = null, note = null, lately = [], controls, weather = null }, { state = 'on', why = null, pausedLine = PAUSED_ROW } = {}) {
  const on = state === 'on';
  return {
    id, kind, title, line: state === 'paused' ? pausedLine : line, next_at: on ? iso(at) : null, state, why, ...(PLAN_KINDS.includes(kind) ? { weather: on ? weather : null } : {}),
    detail: { sentence: said, next: on ? next : null, note: state === 'paused' ? PAUSED_NOTE : note }, lately, controls,
  };
}

const WHY = {
  nobody_came: () => 'Stopped: nobody joined two weeks in a row',
  cannot_post: () => "Stopped: Pantopus couldn't post it",
  ended: () => 'Ended: its 12 weeks are up',
  member_left: (name) => `Stopped: ${name} left your household, or you can't assign tasks there now`,
};

/** The names of the people the pickup reminders are for. */
async function memberNames(ruleRows) {
  const ids = [...new Set(ruleRows.map((rule) => rule.config?.member_user_id).filter(isUuid))];
  const names = ids.length ? await localDisplayNames(ids).catch(() => new Map()) : new Map();
  return (rule) => firstNameOf({ name: names.get(String(rule.config?.member_user_id)) }) || 'someone at home';
}

/** The evening a pickup reminder comes next, and for which day; null when the household has no day coming up. */
async function nextPickup(rule, now) {
  try {
    const [{ days, timeZone }, prefs] = await Promise.all([
      nextHouseholdPickup(rule.home_id, { userId: rule.user_id, now: now.toJSDate() }), rules.memberPrefs(rule.config?.member_user_id),
    ]);
    for (const day of days) {
      const evening = rules.eveningOf(DateTime.fromISO(day.date, { zone: timeZone }).minus({ days: 1 }), prefs);
      if (evening > now) return { at: evening.toMillis(), day: DateTime.fromISO(day.date, { zone: now.zoneName }), kinds: day.kinds };
    }
  } catch (err) {
    // Without the day the row still says what it does, and that it couldn't be looked up.
    if (![403, 404].includes(err?.statusCode)) {
      logger.warn('taking_care.pickup_unread', { ruleId: rule.id, error: err.message });
      return { failed: true };
    }
  }
  return null;
}

/** "Lately": a rule's last runs. */
function latelyOf(kind, runs, now) {
  return (runs || []).map(({ run, plan, going }) => {
    const at = inZone(run.created_at, now.zoneName);
    let line = run.status === 'done' ? `Sent at ${fullClock(at)}` : "Couldn't be sent";
    if (kind === 'plan_repeat') {
      line = run.status !== 'done' ? "Couldn't be posted" : !plan ? 'Posted' : `Posted · ${plan.status === 'cancelled' ? 'cancelled' : `${going} going`}`;
    }
    return { at: iso(run.created_at), day: pastDay(at, now), line, link: plan ? linkFor('plan', plan.post_id) : null };
  });
}

/**
 * "Keep it going until June 3": the last date it would have, turned on for 12 weeks more from now (rules.js, changeRule). Null when it
 * goes on until then already. `ends`: its last date now.
 */
function keepsOn(rule, now, ends) {
  const last = rules.extendedTo(rule.config, now.toMillis());
  if (!last) return 'Keep it going 12 more weeks';
  return ends && last <= ends.toMillis() ? null : `Keep it going until ${monthDay(inZone(last, now.zoneName), now)}`;
}

function weeklyRow(rule, { plan, runs, now, state }) {
  const title = clip(plan?.post?.title, 80) || 'A weekly plan';
  const ends = rule.ends_at && rules.validSlot(rule.config) ? rules.lastBy(rule.config, Date.parse(rule.ends_at)) : null;
  const at = rule.next_run_at ? inZone(Math.max(Date.parse(rule.next_run_at), now.toMillis()), now.zoneName) : null;
  const soon = at && at.toMillis() - now.toMillis() < 60 * 1000;
  // Its next date would start after its last one: the coming run ends it (rules.js).
  const last = at && ends && rules.occurrenceAfter(rule.config, at.toMillis() + rules.NOTICE_AHEAD_MS).toMillis() > Date.parse(rule.ends_at);
  const when = soon ? 'in a few minutes' : at && dayAndTime(at, now);
  const keepOn = keepsOn(rule, now, ends);
  return row({
    id: `rule:${rule.id}`, kind: 'weekly_plan', title, at: last ? null : rule.next_run_at,
    line: last ? `Its last week. It ends ${dayWords(at, now)}` : `Posts again ${when}`,
    sentence: `${rule.summary}${state !== 'off' && ends ? `, until ${monthDay(ends, now)}` : ''}.`,
    next: last ? null : `Next: ${when}`,
    note: state === 'off' ? 'Turned on again, it goes on for up to 12 weeks.' : "Once this week's plan has ended, next week's goes up. People nearby will see it.",
    lately: latelyOf(rule.kind, runs, now),
    controls: [
      ...(state === 'off' ? [control('turn_on', 'Turn on', { id: rule.id, onRow: true })]
        : [control('pause', 'Pause', { id: rule.id }), ...(keepOn ? [control('extend', keepOn, { id: rule.id })] : [])]),
      remove('delete_rule', rule.id, 'Pantopus stops posting it and forgets what it did here. Plans already posted stay up.'),
    ],
  }, { state });
}

function pickupRow(rule, { name, next: found, runs, now, state }) {
  const next = found?.failed ? null : found;
  const day = next && dayWords(next.day, now);
  // A day that needs its date is said by its evening: "Wednesday evening, December 30".
  const evening = next && day.includes(',') ? inZone(next.at, now.zoneName) : null;
  const when = evening && `${evening.toFormat('cccc')} evening, ${monthDay(evening, now)}`;
  // Tomorrow's pickup is this evening's reminder.
  const tonight = day === 'tomorrow';
  const kinds = next && listed(next.kinds.map((kind) => PICKUP_WORDS[kind]));
  return row({
    id: `rule:${rule.id}`, kind: 'pickup_reminder', title: `Pickup reminder for ${name}`, at: next?.at || null,
    line: !next ? 'The evening before each pickup day' : tonight ? 'This evening' : when || `The evening before ${day}'s pickup`,
    sentence: sentence(rule.summary),
    next: !next ? null : tonight ? `Next: this evening, for ${kinds}` : when ? `Next: ${when}, for ${kinds}` : `Next: the evening before ${day}, ${kinds}`,
    note: `${capital(name)} gets a notification and sees that you set it. Only days your household set count.`,
    lately: latelyOf(rule.kind, runs, now),
    controls: [
      state === 'off' ? control('turn_on', 'Turn on', { id: rule.id, onRow: true }) : control('pause', 'Pause', { id: rule.id }),
      remove('delete_rule', rule.id, `Pantopus stops reminding ${name} and forgets what it did here.`),
    ],
  }, { state });
}

function seriesRow({ plan, next }, { now, state }) {
  const starts = Date.parse(plan.post.event_date);
  const at = inZone(plan.status === 'open' && starts > now.toMillis() ? starts : next.startsAt, now.zoneName);
  const zone = planRules.timezoneForPlan(plan);
  const ends = DateTime.fromISO(planSeries.lastOn(plan.repeat, zone), { zone: now.zoneName });
  return row({
    id: `plan:${plan.post_id}`, kind: 'repeating_plan', title: clip(plan.post.title, 80) || 'A plan that repeats', at: at.toMillis(),
    line: `Next: ${dayAndTime(at, now)}`, sentence: `${planSeries.patternText(plan.repeat)}, until ${monthDay(ends, now)}.`, next: `Next: ${dayAndTime(at, now)}`,
    note: 'When one ends, Pantopus posts the next and invites the people who came.',
    controls: [control('open', 'Open the plan', { link: linkFor('plan', plan.post_id) })],
  }, { state });
}

function checkBackRow(item, { now, state }) {
  const at = inZone(item.due_at, now.zoneName);
  const when = dayAndTime(at, now);
  return row({
    id: `follow_up:${item.id}`, kind: 'check_back', title: `Check back: ${clip(item.summary, 140)}`, at: item.due_at, line: capital(when),
    sentence: sentence(`You asked Pantopus to look at this again: ${item.summary}`), next: `Next: ${when}`, note: 'You get one notification. Nobody else sees it.',
    controls: [control('cancel_check_back', 'Cancel it', {
      style: 'destructive', id: item.id, confirm: { title: 'Cancel the check-back?', body: "Pantopus won't look at this again.", yes: 'Cancel it', no: 'Keep it' },
    })],
  }, { state, pausedLine: at < now ? `Paused. It was set for ${when}.` : PAUSED_ROW });
}

/** "Remind me to order this again": skipping, pausing and changing one are on the order's own page. */
function reminderRow(one, { state }) {
  // Two orders at one shop are told apart by what they were.
  const about = (line) => [one.what, line].filter(Boolean).join(' · ');
  return row({
    id: `order_reminder:${one.id}`, kind: 'check_back', title: `Order again at ${clip(one.shop_name, 80)}`, at: one.next_on && `${one.next_on}T12:00:00Z`,
    line: about(one.next_line), sentence: `${about(one.line)}.`, next: one.next_line, note: 'One notice on that day, when it can be ordered. Nothing is ordered by itself.',
    controls: [
      control('open', 'Open the order', { link: `pantopus://order/${one.order_id}` }),
      control('cancel_check_back', 'End it', { style: 'destructive', id: one.id, confirm: { title: 'End this reminder?', body: "Pantopus won't remind you to order this again.", yes: 'End it', no: 'Keep it' } }),
    ],
  }, { state, pausedLine: about(PAUSED_ROW) });
}

/** "My partner can remind me" (pickupPartner.js), as the buyer has it and as the one who was asked does: never what was ordered or what it cost. */
function partnerRow(one, { state }) {
  const shop = clip(one.shop, 80);
  const end = (label, confirm) => control('cancel_check_back', label, { style: 'destructive', id: one.id, confirm });
  return row({
    id: `pickup_partner:${one.id}`, kind: 'check_back', title: one.mine ? `${one.name} reminds you: pickup at ${shop}` : `Pickup at ${shop}, for ${one.name}`, at: one.at, line: one.when,
    sentence: one.mine ? `Pantopus reminds ${one.name} of your pickup at ${shop}.` : `${one.name} asked Pantopus to remind you of a pickup at ${shop}${one.where ? `, ${one.where}` : ''}.`, next: one.when,
    note: one.mine ? `${one.name} sees the shop, where it is and until when. Not what you ordered or what it cost.` : 'One reminder. You can say no, and they hear that you did.',
    controls: one.mine ? [
      control('open', 'Open the order', { link: `pantopus://order/${one.order_id}` }),
      end('Take it back', { title: 'Take this back?', body: `Pantopus won't remind ${one.name} of this pickup.`, yes: 'Take it back', no: 'Keep it' }),
    ] : [end('No, not me', { title: 'Say no?', body: `Pantopus won't remind you, and tells ${one.name}.`, yes: 'Say no', no: 'Keep it' })],
  }, { state });
}

function alertRow(alert, { now, state, off }) {
  const kinds = (alert.structured?.plan_kinds || []).map((kind) => ALERT_NOUNS[kind]).filter(Boolean);
  const why = {
    suggestions_off: 'Off while Suggestions from Pantopus is off',
    fewer: off?.until ? `Off until ${monthDay(inZone(off.until, now.zoneName), now)}: you asked for fewer like this` : null,
    no_home: 'Off: it measures from your home, and you have none here now',
  }[off?.why];
  return row({
    id: `alert:${alert.id}`, kind: 'plan_alert', title: `${capital(listed(kinds.length ? kinds : ['plans']))} near you`, line: why || 'Whenever one is posted',
    sentence: sentence(alert.fact), note: 'At most one a day. Nobody else sees it.',
    controls: [
      ...(state === 'off' && off.why !== 'no_home' ? [control('open', 'Open notification settings', { link: linkFor('notification_settings'), onRow: true })] : []),
      remove('delete_alert', alert.id, 'Pantopus stops telling you about these plans.'),
    ],
  }, { state, why: off?.why || null });
}

/**
 * "Recycling, Wednesday": asked of someone at home (services/homeAsks.js). It goes on while everything else is paused, since the other
 * person was told when it ends. Taking it back is the chat card's own `cancel`.
 */
function askRow(ask, { now }) {
  const due = inZone(ask.due_at, now.zoneName);
  const answerBy = inZone(ask.answer_by, now.zoneName);
  const day = capital(dayWords(due, now));
  const has = ask.state === 'accepted';
  const until = dayAndTime(answerBy, now);
  const by = daysFrom(answerBy, now) === 0 ? fullClock(answerBy) : until;
  const what = `the ${homeAsks.binWords(ask.kinds)}`;
  return row({
    id: `home_ask:${ask.id}`, kind: 'home_ask', title: `${homeAsks.binTitle(ask.kinds)}, ${day.toLowerCase() === 'today' ? 'tonight' : day}`, at: has ? ask.due_at : ask.answer_by,
    line: has ? (ask.gave ? `On ${ask.name}'s list` : `${ask.name} said yes`) : `Waiting for ${ask.name}. Still yours unless ${ask.name} says yes by ${by}.`,
    sentence: !has ? `You asked ${ask.name} to put ${what} out, just this once.` : `${ask.gave || ask.name} said yes to putting ${what} out, just this once.`,
    next: has ? `By ${dayAndTime(due, now)}` : `${ask.name} can answer until ${until}`,
    note: ask.gave ? `${ask.gave} gave it to ${ask.name}.` : has ? `If ${ask.name} can't after all, you get a message.` : 'After that the request closes and the bins are yours.',
    controls: [
      ...(has ? [] : [control('take_back_ask', 'Take it back', { id: ask.message_id })]),
      control('open', 'Open the chat', { link: linkFor('chat', ask.room_id) }),
    ],
  });
}

/**
 * "Refund requested": asked of a shop (services/businessCommerce/orderHelp.js). It goes on while everything else is paused, since
 * the shop was told when it ends.
 */
function refundRow({ order, request, m, name, after }, { now }) {
  const until = dayAndTime(inZone(request.due_at, now.zoneName), now);
  const amount = money(m.left);
  return row({
    id: `refund_ask:${order.id}`, kind: 'refund_ask', title: 'Refund requested', at: request.due_at, line: after ? `${amount}. Waiting for ${name} until ${until}.` : `${amount}. ${name} is refunding it right now.`,
    sentence: `You asked ${name} for your ${amount} back.`, next: after ? `${name} can answer until ${until}` : `${name} is refunding it right now`,
    note: after ? `Nothing has been refunded yet. You get a message when they answer. ${after}.` : 'Nothing has been refunded yet.',
    controls: [control('open', 'See the order', { link: `pantopus://order/${order.id}` }), ...(after ? [control('take_back_refund', 'Take it back', { id: order.id })] : [])],
  });
}

/**
 * "Table at Alder Cup" (services/tables). It goes on while everything else is paused: the café was told when it ends. While it doesn't fit
 * its plan any more, and nobody has said that it stays, the row says that too.
 */
function tableRow({ row: request, state, view, unfit }, { now }) {
  const { outcome } = request;
  const at = state === 'asked' ? outcome.answer_by : state === 'taken' ? outcome.at : outcome.hold_until;
  // By the café's clock, like everything else that is said of it.
  const when = tables.clockOf(outcome.zone, now.toMillis(), now.zoneName).when(at);
  const name = view.business.name;
  return row({
    id: `table:${request.id}`, kind: 'table', title: `Table at ${name}`, at,
    line: `${{ asked: `Waiting for their answer until ${when}`, held: `They're holding it until ${when}`, other_time: `They offer another time, until ${when}`, taken: `Set for ${when}` }[state]}${unfit && !unfit.kept ? `. ${unfit.why}.` : ''}`,
    sentence: `${view.title}.`, next: view.line, note: state === 'taken' ? view.facts[view.facts.length - 1] : 'Asking is free, and you decide.',
    controls: [control('open', 'See it', { link: `pantopus://tables/${request.id}` }),
      ...view.actions.filter((action) => ['table_withdraw', 'table_let_go'].includes(action.kind)).map((action) => control(action.kind, action.label, { id: request.id }))],
  });
}

const tellControl = (planId) => ({ ...control('plan_tell_open', 'Tell the group', { id: planId }), plan_id: planId, about: 'weather' });

/** "Saturday walk": the forecast Pantopus checks for a plan of theirs (services/plans/planTell.js). */
function forecastRow({ plan, words }, { now, state }) {
  const at = inZone(plan.post.event_date, now.zoneName);
  return row({
    id: `plan_weather:${plan.post_id}`, kind: 'plan_weather', title: words.title, at: words.at, line: words.line, sentence: words.sentence, next: `The plan starts ${dayAndTime(at, now)}`,
    // Right under "You told them at 2:06 AM" the second sentence wouldn't be so.
    note: `Only you see these suggestions.${words.untold ? ' Nobody else is told anything.' : ''}`, weather: words.weather,
    controls: [control('open', 'Open the plan', { link: linkFor('plan', plan.post_id) }), ...(words.tell && state === 'on' ? [tellControl(plan.post_id)] : [])],
  }, { state });
}

/**
 * The row of a weekly or repeating plan with the forecast for its next date: while that says something, it is the row's line, and the
 * page about it has both. The row stays the plan's own, with its buttons.
 */
function withForecast(one, found) {
  if (!found || one.state !== 'on') return one;
  const { plan, words } = found;
  const { detail } = one;
  const note = `${detail.note} Pantopus also checks the forecast in the last two days before each one. Only you see that.`;
  if (!words.says) return { ...one, detail: { ...detail, note } };
  return {
    ...one, line: words.line, weather: words.weather, next_at: iso(Math.min(Date.parse(one.next_at) || Infinity, Date.parse(words.at))),
    detail: { sentence: `${words.says} ${detail.sentence}`, next: one.line, note }, controls: [...(words.tell ? [tellControl(plan.post_id)] : []), ...one.controls],
  };
}

// ─── When it was looked at ─────────────────────────────────────────────────

const LATE_MS = 10 * 60 * 1000;
// A search looks every 30 minutes and takes 15 for itself before it starts (services/deals/job.js). One whose next look is later than that
// began a look and never got to write down what came of it.
const DEAL_LOOK_MS = 32 * 60 * 1000;
const DEAL_LEASE_MS = 15 * 60 * 1000;

/**
 * The last look that went well and the last one that didn't, as a line: "Checked at 7:00 PM.", or "We couldn't check at 7:00 PM. We'll
 * try again." with the last good one after it. Paused with everything else, a row keeps its last good look: none is tried meanwhile. One
 * that is off or that nobody checks says nothing. New fields, which an older app leaves alone.
 */
function withCheck(one, { ok = null, failed = null } = {}, now, { what = '' } = {}) {
  const [good, bad] = [ok, one.state === 'on' ? failed : null].map((at) => (typeof at === 'number' ? at : Date.parse(at)) || null);
  if (!['on', 'paused'].includes(one.state) || (!good && !bad)) return one;
  const at = (ms) => { const then = inZone(ms, now.zoneName); return daysFrom(then, now) === 0 ? `at ${fullClock(then)}` : dayAndTime(then, now); };
  const didNot = Boolean(bad) && !(good >= bad);
  return {
    ...one, checked_at: iso(good), check_failed_at: didNot ? iso(bad) : null,
    check_line: didNot ? `We couldn’t check ${what}${at(bad)}. We’ll try again.${good ? ` Last checked ${at(good)}.` : ''}` : `Checked ${what}${at(good)}.`,
  };
}

/**
 * What a rule keeps of its looks (rules.js, noteLook). A notice that went out was a look too. One that failed is tried again within the
 * hour or the next evening: an older one is about something that is over.
 */
const looksOf = (rule, now) => {
  const failed = Date.parse(rule.config?.check_failed_at);
  return { ok: Math.max(Date.parse(rule.config?.checked_at) || 0, Date.parse(rule.last_run_at) || 0) || null, failed: failed > now.minus({ days: 2 }).toMillis() ? failed : null };
};

/** The deals' looks, from what their job keeps: Map(rule id → { ok, failed }). Unread, their rows say nothing of it. */
async function dealLooks(deals, userId, now) {
  const rows = deals.filter((one) => one.deal_id && ['on', 'paused'].includes(one.state));
  if (!rows.length) return new Map();
  try {
    return new Map((await dealStore.mine(userId)).map((rule) => {
      const [changed, next] = [Date.parse(rule.updated_at), Date.parse(rule.next_run_at)];
      const began = next - changed > DEAL_LOOK_MS && !rule.config?.quiet && next !== Date.parse(rule.ends_at) ? next - DEAL_LEASE_MS : null;
      return [rule.id, { ok: rule.config?.compared_at || null, failed: began && began < now.toMillis() - LATE_MS ? began : null }];
    }));
  } catch (err) {
    logger.warn('taking_care.looks_unread', { userId, error: err.message });
    return new Map();
  }
}

// ─── What was done ─────────────────────────────────────────────────────────

// The cards a person approved, in the past tense: a card's own title is a question, or only a name. `of`: what it was
// about follows. Cards that only set something up aren't here, so they aren't listed.
const CARD_WORDS = {
  plan_create: { said: 'Posted a plan', of: true }, plan_edit: { said: 'Changed a plan', of: true }, plan_cancel: { said: 'Cancelled a plan', of: true },
  plan_requests: { said: 'Answered who can join', of: true }, plan_ask: { said: 'Asked to join', of: true }, plan_message: { said: 'Sent a message to', of: true },
  post_reply: { said: 'Replied to a post' }, post_solve: { said: 'Marked your question solved' },
  home_task: { said: 'Added a task', of: true }, home_task_update: { said: 'Updated a task', of: true }, home_year: { said: 'Added a year of upkeep' },
  home_system: { said: 'Saved to your home', of: true }, home_asset: { said: 'Saved to your home', of: true },
  dispatch_draft: { dispatch: true }, dispatch_route: { dispatch: true }, dispatch_rebook: { dispatch: true },
  dispatch_crew_day: { dispatch: true }, dispatch_item_offers: { said: 'Answered an offer', of: true },
};
const DONE_RULES = ['plan_repeat', 'pickup_reminder'];

// A "done" report closes a card, not a booking. Resolve the chosen action from the
// stored proposal. Never take a request id or a destination from the client's link.
async function dispatchReceipts(userId, page) {
  const actions = new Map();
  const drafts = new Set();
  const routes = new Set();
  for (const { card } of page) {
    if (!CARD_WORDS[card?.name]?.dispatch || !Array.isArray(card.result?.done)) continue;
    const done = card.result.done.find((entry) => entry?.item_id == null && entry?.action_id && entry.action_id !== FEWER_ACTION);
    if (!done) continue;
    const action = findAction(card, null, done.action_id);
    const request = action?.request;
    if (request?.method !== 'POST') continue;
    if (request.path === '/api/dispatch/draft') {
      const id = request.body?.client_request_id;
      if (!isUuid(id)) continue;
      drafts.add(id.toLowerCase());
      actions.set(card.id, { draft: id.toLowerCase() });
    } else {
      const id = /^\/api\/dispatch\/([^/]+)\/route$/.exec(request.path)?.[1];
      if (!isUuid(id)) continue;
      routes.add(id.toLowerCase());
      actions.set(card.id, { id: id.toLowerCase() });
    }
  }
  const receipts = new Map();
  if (!actions.size || !await require('../dispatch').v1.enabledFor(userId)) return receipts;
  const filters = [];
  if (drafts.size) filters.push(`client_request_id.in.(${[...drafts].join(',')})`);
  if (routes.size) filters.push(`id.in.(${[...routes].join(',')})`);
  const { data, error } = await supabaseAdmin.from('Dispatch')
    .select('id, client_request_id')
    .eq('origin_user_id', userId).eq('origin_type', 'user').eq('dispatch_kind', 'service').or(filters.join(','));
  if (error) {
    // An unavailable request must not hide unrelated receipts on the same page.
    logger.warn('taking_care.dispatch_unread');
    return receipts;
  }
  for (const { card } of page) {
    const action = actions.get(card?.id);
    if (!action) continue;
    const dispatch = data.find((row) => action.draft ? row.client_request_id === action.draft : row.id === action.id);
    if (!dispatch) continue;
    // The draft's request ID ties that step to this card. A route has no such receipt.
    // An offline completion report can arrive after a manual send to the very same business.
    const title = action.draft ? 'Prepared a request' : 'Request status unconfirmed';
    receipts.set(card.id, { title, link: linkFor('dispatch', dispatch.id) });
  }
  return receipts;
}

/** What a card was about: the words in its title's quotes, else the title. */
function aboutOf(title, { drop }) {
  const text = clip(title, 120);
  if (!text) return null;
  const quoted = /"([^"]+)"/.exec(text);
  if (quoted) return quoted[1];
  if (!drop) return text;
  const inside = drop.exec(text);
  return inside && inside[1] ? inside[1] : text.replace(drop, '');
}

// A place in the list is a time exactly as the database wrote it, then the table and the row's id: many things can be done
// at one moment (resuming closes every missed check-back at once), and none may be skipped or shown twice.
const cursorOf = (item) => Buffer.from(JSON.stringify([item.exact, item.table, item.id])).toString('base64url');
class CursorError extends Error {}
const EXACT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
function cursorFrom(value) {
  if (value == null || value === '') return null;
  try {
    const [exact, table, id] = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
    if (EXACT.test(exact) && Number.isFinite(Date.parse(exact)) && TABLES.includes(table) && isUuid(id)) return { exact, table, id: id.toLowerCase() };
  } catch { /* below */ }
  throw new CursorError('Start this list again.');
}
const exactOf = (value) => String(value).replace(' ', 'T').replace(/\+00(?::00)?$/, 'Z');
// At one moment, what Pantopus did comes before the cards.
const TABLES = ['request', 'card'];
/** Newest first; at one moment by table, then by id from the end. The database orders each table the same way. */
function newestFirst(a, b) {
  if (a.exact !== b.exact) return a.exact < b.exact ? 1 : -1;
  if (a.table !== b.table) return TABLES.indexOf(a.table) - TABLES.indexOf(b.table);
  return a.id < b.id ? 1 : -1;
}

/** Newest first: what was done in [from, to), after the cursor, at most `limit`, and whether there is more. */
async function receipts(userId, { from = null, to = null, after = null, limit, now }) {
  const between = (query, column, table) => {
    let q = query;
    if (from) q = q.gte(column, from);
    if (to) q = q.lt(column, to);
    if (after) {
      const [mine, theirs] = [TABLES.indexOf(table), TABLES.indexOf(after.table)];
      if (mine < theirs) q = q.lt(column, after.exact);
      else if (mine > theirs) q = q.lte(column, after.exact);
      else q = q.or(`${column}.lt."${after.exact}",and(${column}.eq."${after.exact}",id.lt.${after.id})`);
    }
    // One more than the page from each: together they say whether there is more.
    return q.order(column, { ascending: false }).order('id', { ascending: false }).limit(limit + 1);
  };
  const [runs, cards] = await Promise.all([
    between(supabaseAdmin.from('AgentRequest').select('id, origin, kind, status, summary, subject, outcome, closed_at, rule_id, rule:rule_id(kind, config)')
      .eq('user_id', userId).in('status', ['done', 'couldnt'])
      .or(`origin.eq.follow_up,and(origin.eq.rule,kind.in.(${[...DONE_RULES, ...dealRows.RUN_KINDS].join(',')})),and(origin.eq.nudge,kind.eq.${ALERT_NUDGE}),and(kind.eq.${homeAsks.KIND},status.eq.done)`), 'closed_at', 'request'),
    between(supabaseAdmin.from('AgentStep').select('id, name, title:payload->>title, actions:payload->actions, result, done_at')
      .eq('user_id', userId).eq('type', 'proposal').eq('status', 'done').in('name', Object.keys(CARD_WORDS)), 'done_at', 'card'),
  ]);
  if (runs.error || cards.error) throw new Error(`What was done couldn't be read: ${(runs.error || cards.error).message}`);
  const all = [
    ...(runs.data || []).map((run) => ({ table: 'request', id: run.id, exact: exactOf(run.closed_at), at: iso(run.closed_at), run })),
    ...(cards.data || []).map((card) => ({ table: 'card', id: card.id, exact: exactOf(card.done_at), at: iso(card.done_at), card })),
  ].sort(newestFirst);
  const page = all.slice(0, limit);
  return { items: await worded(page, now, userId), more: all.length > limit, last: page[page.length - 1] || null };
}

async function worded(page, now, userId) {
  const ran = page.map((item) => item.run).filter(Boolean);
  const planIds = [...new Set(ran.flatMap((run) => (run.origin === 'rule' && run.kind === 'plan_repeat' ? [run.outcome?.plan_id || run.rule?.config?.latest_plan_id] : [])).filter(isUuid))];
  const noticeIds = ran.filter((run) => run.origin === 'nudge').map((run) => run.outcome?.notification_id).filter(isUuid);
  const [plans, notices, nameFor, dispatch] = await Promise.all([
    planIds.length ? planService.loadPlanRows(planIds) : [],
    noticeIds.length ? supabaseAdmin.from('Notification').select('id, title').in('id', noticeIds) : { data: [] },
    memberNames(ran.map((run) => run.rule).filter(Boolean)),
    dispatchReceipts(userId, page),
  ]);
  if (notices.error) throw new Error(`Notices read failed: ${notices.error.message}`);
  const planOf = new Map(plans.map((plan) => [plan.post_id, plan]));
  const titleOf = new Map((notices.data || []).map((notice) => [notice.id, notice.title]));
  return page.map((item) => {
    const at = inZone(item.at, now.zoneName);
    const time = fullClock(at);
    const out = (kind, title, line, link = null) => ({ id: `${item.table}:${item.id}`, kind, title, line, at: item.at, day: pastDay(at, now), link });
    if (item.card) {
      const words = CARD_WORDS[item.card.name];
      if (words.dispatch) {
        const receipt = dispatch.get(item.card.id);
        return out('card', receipt?.title || 'Request status unconfirmed', time, receipt?.link ?? null);
      }
      const about = words.of ? aboutOf(item.card.title, words) : null;
      const link = (Array.isArray(item.card.result?.done) ? item.card.result.done : []).map((done) => done?.link).find((one) => typeof one === 'string') || null;
      return out('card', about ? `${words.said}: ${about}` : words.said, time, link);
    }
    const { run } = item;
    const done = run.status === 'done';
    const opened = isUuid(run.outcome?.notification_id) ? `${linkFor('assistant')}?nudge=${run.outcome.notification_id}` : null;
    // Who ticked it off isn't known, so nobody is named.
    if (run.kind === homeAsks.KIND) return out(run.kind, 'The bins are out', time);
    if (run.origin === 'follow_up') {
      const about = clip(run.summary, 140);
      if (done) return out('check_back', `Checked back: ${about}`, `You got a notification at ${time}`, opened);
      return out('check_back', `Check back: ${about}`, run.outcome?.error === 'paused' ? 'Not checked. You had paused.' : "Couldn't be checked");
    }
    if (dealRows.RUN_KINDS.includes(run.kind)) {
      const said = dealRows.receiptOf(run, time);
      return out(said.kind, said.title, said.line, said.link);
    }
    if (run.origin === 'nudge') return out('plan_alert', clip(titleOf.get(run.outcome?.notification_id), 80) || 'A plan near you', `You got a notification at ${time}`, opened);
    if (run.kind === 'pickup_reminder') return out('pickup_reminder', `Pickup reminder for ${nameFor(run.rule || {})}`, done ? `Sent at ${time}` : "Couldn't be sent");
    const posted = planOf.get(run.outcome?.plan_id);
    const plan = posted || planOf.get(run.rule?.config?.latest_plan_id);
    const title = clip(plan?.post?.title, 80) || 'A weekly plan';
    if (!done) return out('weekly_plan', title, "Couldn't be posted");
    const day = posted ? DateTime.fromISO(new Date(posted.post.event_date).toISOString(), { zone: 'utc' }).setZone(planRules.timezoneForPlan(posted)) : null;
    return out('weekly_plan', title, day ? `Posted for ${day.toFormat('cccc')}, ${monthDay(day, now)}` : 'Posted', posted ? linkFor('plan', posted.post_id) : null);
  });
}

// ─── The page ──────────────────────────────────────────────────────────────

const clockIn = (zone, now) => DateTime.fromJSDate(now, { zone });
const byNext = (a, b) => (Date.parse(a.next_at) || Infinity) - (Date.parse(b.next_at) || Infinity) || 0;
// What waits for this person's decision stands first, a reservation before the rest: only rows of the deal agent have a badge (services/deals/rows.js).
const waits = (one) => ({ reserved: 0, approval: 1 }[one.badge?.key] ?? 2);
const byDecision = (a, b) => waits(a) - waits(b) || byNext(a, b);

/**
 * What Pantopus does for this person, as rows: what is coming up, soonest first, and what is off. `found` is what they are made
 * from. Also for "Home while you're away" (services/away), which shows no forecasts and doesn't wait for them (`weather`).
 */
async function rowsNow(user, now, { weather = true } = {}) {
  const found = await facts(user.id, now.toMillis(), now.zoneName, user);
  const both = [...found.on, ...found.off];
  // A paused one says only that.
  const said = (list) => Promise.all(list.map(async (plan) => ({ plan, words: await planTell.watchedWords(plan, now, { read: weather && !found.paused }) })));
  const [runs, plans, nameFor, pickups, forecasts, ofRows, looks] = await Promise.all([
    both.length ? rules.runDetails(both) : new Map(),
    planService.loadPlanRows(both.map((rule) => rule.config?.latest_plan_id).filter(isUuid)),
    memberNames(both),
    Promise.all(found.on.map(async (rule) => [rule.id, rule.kind === 'pickup_reminder' && !found.paused ? await nextPickup(rule, now) : null])),
    said(found.forecasts),
    weather ? said(found.forecastsOfRows) : [],
    dealLooks(found.deals.coming, user.id, now),
  ]);
  const planOf = new Map(plans.map((plan) => [plan.post_id, plan]));
  const pickupOf = new Map(pickups);
  const state = found.paused ? 'paused' : 'on';
  const forecastOf = new Map(ofRows.map((one) => [one.plan.post_id, one]));
  // A plan that is weekly and set to repeat has two rows until one of them ends: the forecast stands on the first.
  const weekly = new Set(found.on.map((rule) => rule.config?.latest_plan_id));
  const FORECAST = { what: 'the forecast ' };
  // The plan's row says when its forecast was looked at, while there is one; a post that failed comes first.
  const withLooks = (one, looks, forecast) => (forecast && !(looks.failed > (looks.ok || 0)) && (forecast.words.looked.ok || forecast.words.looked.failed)
    ? withCheck(one, forecast.words.looked, now, FORECAST) : withCheck(one, looks, now));
  const ruleRow = (rule, as) => (rule.kind === 'plan_repeat'
    ? withLooks(withForecast(weeklyRow(rule, { plan: planOf.get(rule.config?.latest_plan_id), runs: runs.get(rule.id), now, state: as }), forecastOf.get(rule.config?.latest_plan_id)), looksOf(rule, now), forecastOf.get(rule.config?.latest_plan_id))
    : withCheck(pickupRow(rule, { name: nameFor(rule), next: pickupOf.get(rule.id), runs: runs.get(rule.id), now, state: as }), { ...looksOf(rule, now), ...(pickupOf.get(rule.id)?.failed ? { failed: now.toMillis() } : {}) }, now));
  // Asked for a moment that is over, and still waiting: what runs it couldn't (followUps.js tries for three days).
  const checkBack = (item) => withCheck(checkBackRow(item, { now, state }), { failed: Date.parse(item.due_at) < now.toMillis() - LATE_MS ? item.due_at : null }, now);
  const series = (one) => {
    const forecast = weekly.has(one.plan.post_id) ? null : forecastOf.get(one.plan.post_id);
    const shown = withLooks(withForecast(seriesRow(one, { now, state }), forecast), {}, forecast);
    // Over, and the next date isn't up: the job that posts it runs every few minutes (planSeries.js).
    const late = one.plan.status === 'ended' && Date.parse(one.plan.post.event_end_date) < now.toMillis() - LATE_MS;
    return late && state === 'on' ? { ...shown, checked_at: null, check_failed_at: null, check_line: 'The next one isn’t posted yet. We keep trying.' } : shown;
  };
  // Its own line says already that the forecast couldn't be read.
  const weatherRow = (one) => {
    const shown = withCheck(forecastRow(one, { now, state }), one.words.looked, now, FORECAST);
    return shown.check_failed_at ? { ...shown, check_line: 'We’ll try again.' } : shown;
  };
  const dealRow = (one) => withCheck(one, one.deal_id ? { ok: looks.get(one.deal_id)?.ok || one.progress?.as_of, failed: looks.get(one.deal_id)?.failed } : {}, now);
  const comingUp = [
    ...[...found.on.map((rule) => ruleRow(rule, state)), ...found.waiting.map(checkBack), ...found.reminders.map((one) => reminderRow(one, { state })), ...found.partners.map((one) => partnerRow(one, { state })), ...found.series.map(series), ...found.asks.map((ask) => askRow(ask, { now })),
      ...found.refunds.map((one) => refundRow(one, { now })), ...forecasts.map(weatherRow),
      ...found.tables.map((one) => tableRow(one, { now })), ...found.deals.coming.map(dealRow)].sort(byDecision),
    ...found.alerts.map((alert) => alertRow(alert, { now, state })),
  ];
  const off = [
    ...found.off.map((rule) => ({
      ...ruleRow(rule, 'off'), why: rule.paused_reason || 'you', line: WHY[rule.paused_reason]?.(nameFor(rule)) || 'You paused it',
    })),
    ...found.alertsOff.map((alert) => alertRow(alert, { now, state: 'off', off: found.alertsWhy })),
    ...found.deals.off,
  ];
  return { found, comingUp, off };
}

// The way to the page about being away (16-home-while-away-contract.md, section 4). Always these words: whether somebody gave travel
// dates is for that page alone.
const AWAY_ROW = { title: 'Going away?', line: 'See what falls in those days at home.', link: 'pantopus://away' };

/** GET /api/ai/taken-care-of. Throws when what is coming up can't be read; what was done may be missing (`done_problem`). */
async function page(user, { deviceZone = null, now: at = new Date() } = {}) {
  const zone = await zoneFor(user.id, deviceZone);
  const now = clockIn(zone, at);
  const midnight = now.startOf('day').toUTC().toISO();
  const [{ found, comingUp, off }, away, learning, done, recap] = await Promise.all([
    rowsNow(user, now),
    require('../away').isOn(user).catch(() => false),
    // A question about something finished and a preference to remember, for people with that switch (services/deals/learn).
    require('../deals/learn').forTakenCareOf(user, now).catch((err) => { logger.warn('taking_care.learning_unread', { userId: user.id, error: err.message }); return null; }),
    Promise.all([receipts(user.id, { from: midnight, limit: PAGE.max, now }), receipts(user.id, { to: midnight, limit: 1, now })])
      .catch((err) => {
        logger.warn('taking_care.done_unread', { userId: user.id, error: err.message });
        return null;
      }),
    // The month before, once something was completed in it (services/deals/recap.js).
    require('../deals/recap').rowFor(user, now).catch((err) => { if (!err.status) logger.warn('taking_care.recap_unread', { userId: user.id, error: err.message }); return null; }),
  ]);
  const doneToday = done ? done[0].items : [];
  const hasEarlier = Boolean(done && done[1].items.length);
  return {
    as_of: iso(at),
    time_zone: zone,
    paused: found.paused ? { since: iso(found.paused), line: withDeals(found.checks ? PAUSED_WITH_CHECKS : PAUSED_LINE, found.deals) } : null,
    count: countOf(found),
    // Never while everything is paused: the button that resumes it stands on this page alone, also for what isn't on it (shop watches).
    empty: Boolean(done) && !found.paused && !comingUp.length && !off.length && !doneToday.length && !hasEarlier,
    coming_up: comingUp,
    done_today: doneToday,
    done_problem: done ? null : DONE_UNREAD,
    has_earlier: hasEarlier,
    off,
    ...(away ? { away_row: AWAY_ROW } : {}),
    // Only for people with the deal switches: the app then asks for the question before Pause all (pausePreview).
    ...(found.deals.on ? { deals: true } : {}),
    ...(learning ? { learning } : {}),
    ...(recap ? { recap } : {}),
  };
}

/** GET /api/ai/taken-care-of/pause-preview: what would stop, for people with deals. */
async function pausePreview(user, { deviceZone = null, now: at = new Date() } = {}) {
  const now = clockIn(await zoneFor(user.id, deviceZone), at);
  const found = await facts(user.id, at.getTime(), now.zoneName, user);
  const others = found.on.length + found.waiting.length + found.reminders.length + found.partners.length + found.series.length + found.alerts.length + found.forecasts.length;
  return dealRows.pausePreview(user, { others, now });
}

/** GET /api/ai/taken-care-of/earlier: what was done before today, newest first. */
async function earlier(user, { before = null, limit = null, deviceZone = null, now: at = new Date() } = {}) {
  const after = cursorFrom(before);
  const size = Math.min(PAGE.max, Math.max(1, parseInt(limit, 10) || PAGE.default));
  const now = clockIn(await zoneFor(user.id, deviceZone), at);
  const found = await receipts(user.id, { to: now.startOf('day').toUTC().toISO(), after, limit: size, now });
  return { items: found.items, next_before: found.more && found.last ? cursorOf(found.last) : null };
}

module.exports = { summary, page, pausePreview, rowsNow, earlier, CursorError };
