'use strict';

/**
 * Telling the group (docs/product/autopilot-v2/15-friends-and-plans-contract.md, section 4): what the forecast says for a plan
 * the person hosts, a message for its chat they can change, and who it reaches. Behind the switch `plan_messages`, read for
 * the host.
 *
 * Nothing is sent here. The app sends the host's own words as an ordinary chat message, after their tap. Who it reaches is
 * counted from the chat itself, and whoever answered without an account is named too.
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
const { daysFrom } = require('../ai/plainTimes');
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
const GROUPS = { walk: 'walking group', 'dog walk': 'dog walking group', 'stroller walk': 'walking group', hike: 'hiking group', run: 'running group', 'bike ride': 'cycling group' };

const isOn = (userId) => isFeatureEnabled(SWITCH, String(userId)).catch(() => false);
const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const people = (count) => `${count} ${count === 1 ? 'person' : 'people'}`;
const weather = () => require('../ai/nudges/plans');

/** "Saturday at 9:00 AM", "tomorrow at 9:00 AM". */
const whenOf = (plan, at = plan.post.event_date) => planNotify.whenText(new Date(at).toISOString(), rules.timezoneForPlan(plan), { long: true, at: true });
/** "on Saturday at 9:00 AM", "tomorrow at 9:00 AM". */
const onDay = (words) => (/^(today|tomorrow)\b/.test(words) ? words : `on ${words}`);

// ─── What the forecast says ────────────────────────────────────────────────

/** The lines about what looks likely, the worst first: what is dangerous, then what spoils it, then what may. */
function likely(found, when, day) {
  return [
    found.rain && [found.rain.chance >= 70 ? 1 : 2, `${found.rain.chance}% chance of ${found.rain.snow ? 'snow' : 'rain'} ${onDay(when)}`],
    found.wind && [found.wind.mph >= 35 ? 0 : 2, `Wind up to ${found.wind.mph} mph ${onDay(when)}`],
    found.heat && [0, found.heat.tempF != null ? `Up to ${found.heat.tempF}°F ${onDay(day)}` : `High heat risk ${onDay(day)}`],
    found.air && [0, 'The air is unhealthy right now'],
  ].filter(Boolean).sort(([a], [b]) => a - b).map(([, line]) => line);
}

/**
 * How it stands for this plan now: { state, line, said, present, facts, better }. `said`: the hour or the day the numbers are for. `state`: `early` (the check hasn't begun), `unread`,
 * `dry` or `likely`. It reads the copy of the forecast the check itself keeps, so it is true also when no suggestion went out.
 */
async function forecastFor(plan, now = Date.now()) {
  const startMs = Date.parse(plan.post.event_date);
  const zone = rules.timezoneForPlan(plan);
  const when = whenOf(plan);
  const none = { present: [], facts: [], better: null };
  if (startMs - now > CHECKED_MS) {
    return { ...none, state: 'early', line: `We start checking the forecast ${planNotify.whenText(new Date(startMs - CHECKED_MS).toISOString(), zone, { long: true, at: true })}` };
  }
  const read = await within(FORECAST_MS, weather().conditionsNow(plan, now)).catch((err) => {
    logger.warn('plan_tell.forecast_unread', { planId: plan.post_id, error: err.message });
    return null;
  });
  if (!read) return { ...none, state: 'unread', line: "We couldn't check the forecast just now." };
  const { found, present, better } = read;
  // With the hour only when it is the hour's own number.
  const day = when.split(' at ')[0];
  const said = found.hourly ? when : day;
  if (present.length) {
    return { state: 'likely', said, present, facts: weather().factsOf(found, { guests: true }), better, line: likely(found, said, day).slice(0, 2).join(' · ') };
  }
  const chance = found.rainChance;
  // A forecast that says nothing of rain is no dry one.
  if (chance == null) return { ...none, state: 'unread', line: "We couldn't check the forecast just now." };
  return { ...none, state: 'dry', said, line: chance >= 30 ? `${chance}% chance of ${found.snow ? 'snow' : 'rain'} ${onDay(said)}` : `It looks dry for ${said}` };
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

const chatIsOver = (plan, now) => plan.status !== 'open' || Boolean(plan.chat_closed_at) || Date.parse(plan.post.event_end_date) <= now;

/** The person's own plan, not a business's. */
async function hostedPlan(userId, planId) {
  const [plan] = planService.isUuid(planId) ? await planService.loadPlanRows([planId]) : [];
  if (!plan || String(plan.host_user_id) !== String(userId) || plan.business_user_id) throw fail(404, 'NOT_FOUND', "This plan isn't available.");
  return plan;
}

const groupWords = (plan) => {
  const noun = planNotify.noun(plan);
  return GROUPS[noun] ? `your ${GROUPS[noun]}` : `everyone in your ${noun}`;
};

/**
 * GET /api/plans/{id}/tell. Throws { statusCode, code, message }.
 * @param {'weather'|'table'} about  `table`: a table that fell through (services/tables), `requestId` naming which
 */
async function sheet(user, planId, about, { requestId = null, now = Date.now() } = {}) {
  const plan = await hostedPlan(user.id, planId);
  if (!(await isOn(user.id)) && about !== 'table') throw fail(404, 'NOT_FOUND', "This plan isn't available.");
  const lost = about === 'table' ? await require('../tables').lostFor(user.id, plan, requestId, now) : null;
  if (about === 'table' && !lost) throw fail(404, 'NOT_FOUND', 'There is no table to tell them about.');
  if (chatIsOver(plan, now)) throw fail(409, 'CHAT_CLOSED', 'This plan is over, so its chat is closed.');
  const [members, outside, said, kept] = await Promise.all([inChat(plan), outsideChat(plan), about === 'weather' ? weatherWords(plan, now) : lost,
    require('../tables').keptLine(user.id, plan, now).catch((err) => { logger.warn('plan_tell.table_unread', { planId: plan.post_id, error: err.message }); return null; })]);
  const count = members.length;
  const names = count ? some(await firstNames(members)) : null;
  const change = { kind: 'plan_change', label: about === 'table' ? 'Find another place first' : 'Change the plan', style: 'plain', plan_id: plan.post_id };
  return {
    plan_id: plan.post_id, about, title: `Tell ${groupWords(plan)}?`, line: said.line, text: said.text,
    goes_to: count ? { count, line: `Goes to ${people(count)} in the plan's chat`, names } : { count: 0, line: 'Nobody is in yet, so there is no one to tell.', names: null },
    not_reached: outside.length ? {
      line: `Not to ${some(outside)}, who answered without an account. ${outside.length === 1 ? 'Their page shows' : 'Their pages show'} changes to the plan.`,
    } : null,
    nothing_line: `If you do nothing, no one is told and the plan stays as it is.${kept ? ` ${kept}` : ''}`,
    better_time: said.better || null,
    actions: [
      ...(count ? [{ kind: 'plan_tell', label: `Send to ${people(count)}`, style: 'filled', plan_id: plan.post_id, room_id: plan.chat_room_id, client_message_id: crypto.randomUUID() }] : []),
      about === 'table' ? { ...change, place: true } : { ...change, starts_at: said.better?.starts_at || null },
    ],
  };
}

async function weatherWords(plan, now) {
  const { state, line, said, facts, present, better } = await forecastFor(plan, now);
  if (state === 'likely') {
    const at = better && new Date(better.startMs).toISOString();
    const then = better && (better.found.hourly ? whenOf(plan, at) : whenOf(plan, at).split(' at ')[0]);
    return {
      line, text: `Heads up: the forecast shows ${listText(facts)} for ${said}. I'll post here if we move it.`,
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

/** What the page says of one of them: { title, line, sentence, at, tell }. */
async function watchedWords(plan, now = Date.now(), { read = true } = {}) {
  const { state, line } = read ? await forecastFor(plan, now) : { state: null, line: null };
  const noun = planNotify.noun(plan);
  return {
    title: clip(plan.post.title, 80) || capitalized(noun), line, at: plan.post.event_date, tell: state === 'likely',
    sentence: `Pantopus watches the forecast during the last two days before your ${noun}. If rain, wind or heat looks likely, it suggests what you could do.`,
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
/** A plan's day where it is: { day, far }, "Saturday", and with its date from a week away on. */
function dayOf(plan, now = Date.now()) {
  const at = dateOf(plan);
  const far = daysFrom(at, DateTime.fromMillis(now, { zone: at.zone })) > 6;
  return { day: at.toFormat(far ? 'cccc, LLLL d' : 'cccc'), far };
}

module.exports = { SWITCH, isOn, sheet, forecastFor, watched, watchedWords, pausedHosts, chatCount, hostedPlan, whenOf, onDay, dateOf, dayOf };
