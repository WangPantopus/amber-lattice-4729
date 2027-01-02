'use strict';

/**
 * Telling the group (docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 4): what the forecast says for a plan
 * the person hosts, a message for its chat they can change, and who it reaches. Behind the switch `plan_messages`, read for
 * the host.
 *
 * Nothing is sent here. The app sends the host's own words as an ordinary chat message, after their tap. Who it reaches is
 * counted from the chat itself, and whoever answered without an account is named too.
 *
 * Whether they have been told isn't stored either: the number of that message is made from the plan, its time and what it is about,
 * so the message itself says it. The chat takes a number once, so a sheet that is opened again can't send the same thing twice.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { localDisplayNames } = require('../../utils/identityProfiles');
const { firstNameOf, clip } = require('../ai/assistantKit');
const { listText, capitalized } = require('../ai/nudges/words');
const { within } = require('../ideas/words');
const { knownZoneFor, inZone, iso, daysFrom, dayAndTime, fullClock } = require('../ai/plainTimes');
const planService = require('./planService');
const planNotify = require('./planNotifications');
const rules = require('./planRules');

const SWITCH = 'plan_messages';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// The check looks at a plan during its last two days; Taken care of names it a week ahead.
const CHECKED_MS = 48 * HOUR_MS;
const LISTED_MS = 7 * DAY_MS;
const MOST_LISTED = 5;
// Nobody waits longer than this for the weather service.
const FORECAST_MS = 2500;
const NAMED = 8;
const WEATHER_KIND = 'plan_weather';

const isOn = (userId) => isFeatureEnabled(SWITCH, String(userId)).catch(() => false);
const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const people = (count) => `${count} ${count === 1 ? 'person' : 'people'}`;
const weather = () => require('../ai/nudges/plans');

/** "Saturday at 9:00 AM", "tomorrow at 9:00 AM". */
const whenOf = (plan, at = plan.post.event_date) => planNotify.whenText(new Date(at).toISOString(), rules.timezoneForPlan(plan), { long: true, at: true });
/** "on Saturday at 9:00 AM", "tomorrow at 9:00 AM". */
const onDay = (words) => (/^(today|tomorrow)\b/.test(words) ? words : `on ${words}`);

// ─── What the forecast says ────────────────────────────────────────────────

/** How strong each kind of weather is that looks likely: 2 is the worse half of what is likely. */
const STRONGEST = { rain: 2, wind: 2, heat: 1, air: 1 };
const strengthOf = (found) => ({
  ...(found.rain ? { rain: found.rain.chance >= 70 ? 2 : 1 } : {}), ...(found.wind ? { wind: found.wind.mph >= 35 ? 2 : 1 } : {}),
  ...(found.heat ? { heat: 1 } : {}), ...(found.air ? { air: 1 } : {}),
});

/** The lines about what looks likely, the worst first: what is dangerous, then what spoils it, then what may. */
function likely(found, when, day) {
  return [
    found.rain && [strengthOf(found).rain === 2 ? 1 : 2, `${found.rain.chance}% chance of ${found.rain.snow ? 'snow' : 'rain'} ${onDay(when)}`],
    found.wind && [strengthOf(found).wind === 2 ? 0 : 2, `Wind up to ${found.wind.mph} mph ${onDay(when)}`],
    found.heat && [0, found.heat.tempF != null ? `Up to ${found.heat.tempF}°F ${onDay(day)}` : `High heat risk ${onDay(day)}`],
    found.air && [0, 'The air is unhealthy right now'],
  ].filter(Boolean).sort(([a], [b]) => a - b).map(([, line]) => line);
}

/**
 * How it stands for this plan now: { state, line, said, present, facts, better, strength, weather }. `said`: the hour or the day the
 * numbers are for, by its name. `state`: `early` (the check hasn't begun), `unread`, `dry` or `likely`. `weather`: the picture for it,
 * `dry`, `likely` (rain or snow) or null. It reads the copy of the forecast the check itself keeps, so it is true also when no suggestion went out.
 */
async function forecastFor(plan, now = Date.now()) {
  const startMs = Date.parse(plan.post.event_date);
  const zone = rules.timezoneForPlan(plan);
  const when = whenOf(plan);
  const none = { present: [], facts: [], better: null, strength: null, weather: null };
  if (startMs - now > CHECKED_MS) {
    return { ...none, state: 'early', line: `We start checking the forecast ${planNotify.whenText(new Date(startMs - CHECKED_MS).toISOString(), zone, { long: true, at: true })}` };
  }
  const read = await within(FORECAST_MS, weather().conditionsNow(plan, now)).catch((err) => {
    logger.warn('plan_tell.forecast_unread', { planId: plan.post_id, error: err.message });
    return null;
  });
  if (!read) return { ...none, state: 'unread', line: "We couldn't check the forecast just now." };
  const { found, present, better, read_at: readAt } = read;
  // With the hour only when it is the hour's own number.
  const day = when.split(' at ')[0];
  const at = found.hourly ? when : day;
  const said = namedWhen(plan, { hourly: found.hourly, now });
  if (present.length) {
    return { state: 'likely', read_at: readAt, said, present, facts: weather().factsOf(found, { guests: true }), better, strength: strengthOf(found), weather: found.rain ? 'likely' : null, line: likely(found, at, day).slice(0, 2).join(' · ') };
  }
  const chance = found.rainChance;
  // A forecast that says nothing of rain is no dry one.
  if (chance == null) return { ...none, state: 'unread', line: "We couldn't check the forecast just now." };
  return chance >= 30 ? { ...none, state: 'dry', read_at: readAt, said, line: `${chance}% chance of ${found.snow ? 'snow' : 'rain'} ${onDay(at)}` } : { ...none, state: 'dry', read_at: readAt, said, weather: 'dry', line: `It looks dry for ${at}` };
}

// ─── Who hears it ──────────────────────────────────────────────────────────

const firstNames = async (ids) => {
  const names = await localDisplayNames(ids);
  return ids.map((id) => firstNameOf({ name: names.get(id) }) || 'Someone').sort((a, b) => a.localeCompare(b));
};
const some = (names) => (names.length > NAMED ? `${names.slice(0, NAMED).join(', ')} and ${names.length - NAMED} more` : listText(names));

/** The people who find a message in the plan's chat, without the host. */
async function inChat(plan) {
  if (!plan.chat_room_id) return [];
  const { data, error } = await supabaseAdmin.from('ChatParticipant').select('user_id').eq('room_id', plan.chat_room_id).eq('is_active', true).limit(500);
  if (error) throw new Error(`The plan's chat could not be read: ${error.message}`);
  return (data || []).map((row) => String(row.user_id)).filter((id) => id !== String(plan.host_user_id));
}

/** First names of those who are in without an account: the chat doesn't reach them. */
async function outsideChat(plan) {
  const rows = (await require('./planGuests').guestRows([plan.post_id])).get(plan.post_id) || [];
  return rows.filter((row) => row.status === 'accepted' && !row.needs_host_ok).map((row) => firstNameOf({ name: row.guest_name }) || 'Someone').sort((a, b) => a.localeCompare(b));
}

// ─── Whether they have been told ───────────────────────────────────────────

// So many messages about the same thing can still be told apart; after that each one is new.
const MOST_TOLD = 3;
// The host's own messages in one plan's chat that are looked through, newest first.
const LOOKED_THROUGH = 500;

/**
 * The number of the nth message about this: nobody else can work it out, so nobody can use it up. The sheet and the card that comes
 * with the suggestion count apart: they may say different things, and what is sent from one must never be taken for the other's.
 */
function messageId(plan, about, n, from = 'sheet') {
  const h = crypto.createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY || '')
    .update(`pantopus:plan-tell:v1:${plan.host_user_id}:${plan.post_id}:${iso(plan.post.event_date)}:${from}:${about}:${n}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const numbersOf = (plan, about, from) => Array.from({ length: MOST_TOLD }, (_, n) => messageId(plan, about, n, from));

/** "rain2.wind0.heat0.air0", and every weather that is at least as bad: who was told of that knows of this. */
const aboutWeather = (strength) => Object.keys(STRONGEST).map((kind) => `${kind}${strength[kind] || 0}`).join('.');
const atLeast = (strength) => Object.keys(STRONGEST).reduce((all, kind) => all.flatMap((so) => {
  const from = strength[kind] || 0;
  return Array.from({ length: STRONGEST[kind] - from + 1 }, (_, i) => ({ ...so, [kind]: from + i }));
}), [{}]).map(aboutWeather);
// Without likely weather: good news, or the host's own words. Whatever they told of it before is told then.
const DRY = 'dry';
const OWN_WORDS = 'own words';
const ANY_WEATHER = [...atLeast({}), DRY, OWN_WORDS];

/**
 * When the host last told the group about any of `abouts`, from the sheet or from the card: { at, used }. `at` is null when they
 * haven't; `used`: the numbers that are taken, also by a message they deleted since.
 */
async function toldOf(plan, abouts) {
  if (!plan.chat_room_id || !abouts.length) return { at: null, used: new Set() };
  const { data, error } = await supabaseAdmin.from('ChatMessage').select('client_message_id, created_at, deleted').eq('room_id', plan.chat_room_id)
    .eq('user_id', String(plan.host_user_id)).not('client_message_id', 'is', null).order('created_at', { ascending: false }).limit(LOOKED_THROUGH);
  if (error) throw new Error(`Whether the group was told could not be read: ${error.message}`);
  const used = new Set((data || []).map((one) => one.client_message_id));
  if (!used.size) return { at: null, used };
  const about = new Set(abouts.flatMap((one) => [...numbersOf(plan, one, 'sheet'), ...numbersOf(plan, one, 'card')]));
  const there = (data || []).filter((one) => about.has(one.client_message_id) && !one.deleted).map((one) => Date.parse(one.created_at));
  return { at: there.length ? Math.max(...there) : null, used };
}
const nextId = (plan, about, used, from = 'sheet') => numbersOf(plan, about, from).find((id) => !used.has(id)) || crypto.randomUUID();
/** A free number for the message on the card that comes with a suggestion (ai/nudges/plans.js), so that it counts as told as well. */
const idForCard = async (plan, found) => nextId(plan, aboutWeather(strengthOf(found)), (await toldOf(plan, [DRY])).used, 'card');

/** "You told them at 10:38 PM", "You told them yesterday at 10:38 PM", by the host's clock. */
function toldLine(at, now) {
  const when = inZone(at, now.zoneName);
  return `You told them ${daysFrom(when, now) === 0 ? `at ${fullClock(when)}` : `${daysFrom(when, now) < -1 ? 'on ' : ''}${dayAndTime(when, now)}`}`;
}

/**
 * Whether the host told the group of these kinds of weather at their strongest, for the plan's time: for a notice that names only its
 * kinds, and so may be about more than they told.
 */
async function toldOfKinds(plan, kinds) {
  if (!kinds.length) return false;
  return (await toldOf(plan, atLeast(Object.fromEntries(kinds.map((kind) => [kind, STRONGEST[kind]]))))).at !== null;
}

const chatIsOver = (plan, now) => plan.status !== 'open' || Boolean(plan.chat_closed_at) || Date.parse(plan.post.event_end_date) <= now;

/** The person's own plan, not a business's. */
async function hostedPlan(userId, planId) {
  const [plan] = planService.isUuid(planId) ? await planService.loadPlanRows([planId]) : [];
  if (!plan || String(plan.host_user_id) !== String(userId) || plan.business_user_id) throw fail(404, 'NOT_FOUND', "This plan isn't available.");
  return plan;
}

/** A plan goes by its own name here: by its kind, a coffee is a walk. */
const nameOf = (plan) => clip(plan.post.title, 80) || capitalized(planNotify.noun(plan));

/**
 * GET /api/plans/{id}/tell. Throws { statusCode, code, message }.
 * @param {'weather'|'table'} about  `table`: a table that fell through (services/tables), `requestId` naming which
 */
async function sheet(user, planId, about, { requestId = null, deviceZone = null, now = Date.now() } = {}) {
  const plan = await hostedPlan(user.id, planId);
  if (!(await isOn(user.id)) && about !== 'table') throw fail(404, 'NOT_FOUND', "This plan isn't available.");
  const lost = about === 'table' ? await require('../tables').lostFor(user.id, plan, requestId, now) : null;
  if (about === 'table' && !lost) throw fail(404, 'NOT_FOUND', 'There is no table to tell them about.');
  if (chatIsOver(plan, now)) throw fail(409, 'CHAT_CLOSED', 'This plan is over, so its chat is closed.');
  const [members, outside, said, kept] = await Promise.all([inChat(plan), outsideChat(plan), about === 'weather' ? weatherWords(plan, now) : lost,
    require('../tables').keptLine(user.id, plan, now).catch((err) => { logger.warn('plan_tell.table_unread', { planId: plan.post_id, error: err.message }); return null; })]);
  const count = members.length;
  // What it is about, for its number: this table, or weather like this. When nothing looks likely just now, or the forecast can't be
  // read, whatever they told of this date's weather is told: nobody may read "no one is told" then.
  const topic = about === 'table' ? `table:${lost.id}` : said.strength ? aboutWeather(said.strength) : said.text ? DRY : OWN_WORDS;
  const [names, told, zone] = await Promise.all([
    count ? firstNames(members).then(some) : null, toldOf(plan, about === 'table' ? [topic] : said.strength ? atLeast(said.strength) : ANY_WEATHER),
    // Their own clock, else the plan's.
    knownZoneFor(user.id, deviceZone).then((known) => known || rules.timezoneForPlan(plan)),
  ]);
  const change = { kind: 'plan_change', label: about === 'table' ? 'Find another place first' : 'Change the plan', style: 'plain', plan_id: plan.post_id };
  return {
    plan_id: plan.post_id, about, title: `Tell the group${told.at ? ' again' : ''}?`, line: `${nameOf(plan)} · ${said.line}`, text: said.text,
    told: told.at ? { at: iso(told.at), line: toldLine(told.at, inZone(now, zone)) } : null,
    goes_to: count ? { count, line: `Goes to ${people(count)} in the plan's chat`, names } : { count: 0, line: 'Nobody is in yet, so there is no one to tell.', names: null },
    not_reached: outside.length ? {
      line: `Not to ${some(outside)}, who answered without an account. ${outside.length === 1 ? 'Their page shows' : 'Their pages show'} changes to the plan.`,
    } : null,
    nothing_line: `${told.at ? 'If you do nothing, nothing more is sent.' : 'If you do nothing, no one is told and the plan stays as it is.'}${kept ? ` ${kept}` : ''}`,
    better_time: said.better || null,
    actions: [
      ...(count ? [{ kind: 'plan_tell', label: `Send to ${people(count)}`, style: 'filled', plan_id: plan.post_id, room_id: plan.chat_room_id, client_message_id: nextId(plan, topic, told.used) }] : []),
      about === 'table' ? { ...change, place: true } : { ...change, starts_at: said.better?.starts_at || null },
    ],
  };
}

async function weatherWords(plan, now) {
  const { state, line, said, facts, present, better, strength } = await forecastFor(plan, now);
  if (state === 'likely') {
    const at = better && new Date(better.startMs).toISOString();
    const then = better && (better.found.hourly ? whenOf(plan, at) : whenOf(plan, at).split(' at ')[0]);
    return {
      line, strength, text: headsUp(facts, said),
      better: better ? { line: `${present.every((one) => one === 'rain') ? 'Dry' : 'Better'} ${onDay(then)}`, starts_at: at } : null,
    };
  }
  // The forecast may have changed since the suggestion: what it says now is all there is to tell, and the rest is the host's.
  return { line, text: state === 'dry' && /^It looks dry/.test(line) ? `Good news: the forecast looks dry for ${said}.` : '', better: null };
}

// ─── The row on Taken care of ──────────────────────────────────────────────

/** Whether Pantopus checks the forecast for this person at all: Suggestions on, and no "Fewer like this" for these. */
async function checksFor(userId, now) {
  const { data, error } = await supabaseAdmin.from('UserNotificationPreferences').select('suggestions_enabled, suggestions_muted').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`Preferences read failed: ${error.message}`);
  return data?.suggestions_enabled === true && !(Date.parse(data.suggestions_muted?.[WEATHER_KIND]) > now);
}

/** The person's plans whose forecast is checked, in the next seven days, soonest first. None with the switch off. */
async function watched(userId, now = Date.now()) {
  if (!(await isOn(userId)) || !(await checksFor(userId, now))) return [];
  const { data, error } = await supabaseAdmin.from('Plan').select(planService.PLAN_SELECT).eq('host_user_id', userId).eq('status', 'open').is('business_user_id', null)
    .in('kind', weather().OUTDOOR_KINDS).gt('post.event_date', new Date(now).toISOString()).lte('post.event_date', new Date(now + LISTED_MS).toISOString()).limit(50);
  if (error) throw new Error(`Plans read failed: ${error.message}`);
  // One that still picks its date has no time to check.
  return (data || []).filter((plan) => weather().isOutdoor(plan) && !require('./planDates').isPicking(plan))
    .sort((a, b) => Date.parse(a.post.event_date) - Date.parse(b.post.event_date)).slice(0, MOST_LISTED);
}

/**
 * What the page says of one of them: { title, line, says, weather, tell, untold, sentence, at }. `now`: the person's clock. `says`: what the
 * forecast says now and whether they told the group of it, in sentences, or null while it says nothing. `line`: the shorter one of it,
 * for the row. `untold`: nobody was told of this forecast, as far as we looked; not said when it couldn't be read, nor once it looks dry
 * (they may have been told while it didn't).
 */
async function watchedWords(plan, now, { read = true } = {}) {
  const { state, line: forecast, strength, weather: look, read_at: readAt } = read ? await forecastFor(plan, now.toMillis()) : { state: null, line: null, weather: null };
  // Unread, the row says nothing of it and keeps its button; the same message still can't go out twice.
  let unread = false;
  const told = strength ? await toldOf(plan, atLeast(strength)).then(({ at }) => at, (err) => { logger.warn('plan_tell.told_unread', { planId: plan.post_id, error: err.message }); unread = true; return null; }) : null;
  const line = told ? toldLine(told, now) : forecast;
  const says = ['dry', 'likely'].includes(state) ? `${forecast}.${told ? ` ${line}.` : ''}` : null;
  return {
    title: nameOf(plan), line, says, weather: look, looked: { ok: readAt || null, failed: state === 'unread' ? now.toMillis() : null }, at: plan.post.event_date, tell: state === 'likely' && !told, untold: !told && !unread && state !== 'dry',
    sentence: `${says ? `${says} ` : ''}Pantopus watches the forecast during the last two days before your plan. If rain, wind or heat looks likely, it suggests what you could do.`,
  };
}

/**
 * Of these hosts, those whose forecast checks stop with Pause all: the ones whose page lists them. Everybody else's go on whatever
 * happens here; when it can't be read who has paused, only the hosts it would hold for are left out of this round.
 */
async function pausedHosts(hostIds) {
  const ids = [...new Set(hostIds.map(String))];
  const paused = new Set();
  for (let i = 0; i < ids.length; i += 100) {
    const these = ids.slice(i, i + 100);
    // eslint-disable-next-line no-await-in-loop -- three rounds at most
    const on = await Promise.all(these.map(isOn));
    const some = these.filter((_, k) => on[k]);
    // eslint-disable-next-line no-await-in-loop
    const found = await require('../ai/pauses').pausedAmong(some).catch((err) => {
      logger.warn('plan_tell.pauses_unread', { hosts: some.length, error: err.message });
      return some;
    });
    for (const id of found) paused.add(id);
  }
  return paused;
}

/** The count for a message drafted in Ask Pantopus: the people in the chat, without the host. Null with the switch off. */
async function chatCount(userId, plan) {
  if (!(await isOn(userId))) return null;
  const { data, error } = await supabaseAdmin.from('ChatParticipant').select('user_id').eq('room_id', plan.chat_room_id).eq('is_active', true).neq('user_id', String(userId)).limit(500);
  if (error) throw new Error(`The plan's chat could not be read: ${error.message}`);
  return (data || []).length;
}

const dateOf = (plan) => DateTime.fromISO(plan.post.event_date, { zone: rules.timezoneForPlan(plan) });
/** "Saturday at 9:00 AM", never "tomorrow": for what the group reads, maybe the next morning. */
const namedWhen = (plan, { hourly = true, now = Date.now() } = {}) => `${dayOf(plan, now).day}${hourly ? ` at ${fullClock(dateOf(plan))}` : ''}`;
/** What the host may send, in their own voice. `when`: namedWhen's. */
const headsUp = (facts, when) => `Heads up: the forecast shows ${listText(facts)} for ${when}. I'll post here if we move it.`;
/** A plan's day where it is: { day, far }, "Saturday", and with its date from a week away on. */
function dayOf(plan, now = Date.now()) {
  const at = dateOf(plan);
  const far = daysFrom(at, DateTime.fromMillis(now, { zone: at.zone })) > 6;
  return { day: at.toFormat(far ? 'cccc, LLLL d' : 'cccc'), far };
}

module.exports = { SWITCH, isOn, sheet, forecastFor, watched, watchedWords, toldOfKinds, namedWhen, headsUp, idForCard, pausedHosts, chatCount, hostedPlan, whenOf, onDay, dateOf, dayOf };
