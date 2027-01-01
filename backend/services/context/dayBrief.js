/**
 * Today's long brief (founder, December 4, 2026): the brief in At home's top card, about the household's day, built
 * from facts we already read. GET /api/hub/today carries it as `morning_brief`; apps from before it never read it.
 *
 * The rules, held here in code:
 * - Every line is one fetched fact, written from a template: the weather and alerts providers, the household's own
 *   pickup days and Today's signals, and Around you's calendar events, road work, alerts and school districts' stories
 *   (services/aroundYouService.js dayItems). No model writes a line, so nothing is added to a fact.
 * - Every line names its source, and a line from Around you links to its page.
 * - Absence is never a fact: no line says there are no alerts or that a school is open.
 * - A group shows only when it has a line; a group the household didn't ask for is left out.
 *
 * What the household cares about is asked once per account (UserNotificationPreferences.brief_interests): `question`
 * is set the first time Around you has an event, road or school story for the place, and its `choices` let the apps
 * open it again from the card.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const homeListService = require('../homeListService');
const { fetchWeather } = require('./weatherProvider');

const BRIEF_KIDS = ['under_5', 'school_age', 'teens'];
// The brief is read beside Today's own reads and may finish this long after them; past it, Today shows its summary as
// before.
const GRACE_MS = 400;
const MAX_EVENTS_TODAY = 3;
const MAX_LATER = 2;
const MAX_ROADS = 3;
const MAX_SCHOOL = 2;
const MAX_QUESTION_ROADS = 4;
const SCHOOL_HOURS = 24;
const LATER_DAYS = 6;
const DESCRIPTION_SENTENCE = 150;
const HOUR_MS = 3_600_000;

const WEATHER_NAMES = { OPEN_METEO: 'Open-Meteo', WEATHERKIT: 'Apple Weather', NOAA: 'National Weather Service', NWS: 'National Weather Service' };
const ALERT_NAMES = { NOAA: 'National Weather Service', WEATHERKIT: 'Apple Weather' };
const PICKUP_KINDS = new Set(['garbage', 'recycling', 'yard_waste', 'bulk_pickup']);
// What says an event is for children: whole words in its name or the calendar's description.
const KID_WORDS = /\b(kids?|kid's|children|children's|famil(y|ies)|family-friendly|story ?time|toddlers?|preschool(ers)?|bab(y|ies)|tweens?|teens?|youth|santa|all ages|grades? k|elementary)\b/i;

// ── Time in the place's zone ────────────────────────────────────────────────────────────────────────────────────

function parts(at, zone) {
  const out = {};
  for (const part of new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(at))) out[part.type] = part.value;
  return { date: `${out.year}-${out.month}-${out.day}`, hour: Number(out.hour) % 24 };
}
const dateIn = (at, zone) => parts(at, zone).date;
const hourIn = (at, zone) => parts(at, zone).hour;

function clock(at, zone) {
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(at))
    .replace(':00', '').replace(/ /g, ' ');
}
function weekdayDate(at, zone) {
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'short', day: 'numeric' }).format(new Date(at));
}
function addDays(date, days) {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

function sentenceCase(text) {
  const s = String(text || '').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
function lower(text) {
  return String(text || '').trim().toLowerCase();
}
function clip(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}
// The description's first sentence, when it is a short one.
function firstSentence(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const match = /^(.{12,}?[.!?])(\s|$)/.exec(s);
  const sentence = match ? match[1] : s;
  return sentence.length <= DESCRIPTION_SENTENCE ? sentence : null;
}

function line(id, text, source) {
  return { id, text, source };
}

// ── Interests ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The saved answer, cleaned; `asked` is whether the question was ever answered (Not now included), `chose` whether
 * anything was chosen. */
function interestsOf(saved) {
  const value = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : null;
  const kids = Array.isArray(value?.kids) ? value.kids.filter((kid) => BRIEF_KIDS.includes(kid)) : [];
  const roads = Array.isArray(value?.roads) ? value.roads.filter((road) => typeof road === 'string' && road.trim()) : [];
  const picked = {
    kids,
    roads,
    outdoors: value?.outdoors === true,
    pets: value?.pets === true,
    government: value?.government === true,
  };
  return {
    ...picked,
    asked: Boolean(value?.asked_at),
    // Something was chosen: "Not now" (asked, nothing chosen) keeps the brief everyone gets.
    chose: Boolean(value?.asked_at) && (kids.length > 0 || roads.length > 0 || picked.outdoors || picked.pets || picked.government),
  };
}

// ── Weather ─────────────────────────────────────────────────────────────────────────────────────────────────────

function hoursOn(weather, date, zone) {
  return (weather?.hourly || []).filter((hour) => hour?.datetime_utc && dateIn(hour.datetime_utc, zone) === date);
}

// A day's condition that names rain or snow.
const WET_SKY = /rain|drizzle|shower|snow|sleet|hail|storm|thunder/;

// "an 87% chance", "a 60% chance": by how the number is said.
function chanceOf(pct) {
  const n = Math.round(pct);
  return `${n === 8 || n === 11 || n === 18 || (n >= 80 && n < 90) ? 'an' : 'a'} ${n}% chance`;
}

function precipWord(type) {
  return type === 'snow' ? 'snow' : type === 'sleet' ? 'sleet' : 'rain';
}

/** What a sky's words say falls: 'snow', 'sleet' or 'rain'; null for a dry sky. */
function falls(sky) {
  if (/snow/.test(sky)) return 'snow';
  if (/sleet|freezing/.test(sky)) return 'sleet';
  return WET_SKY.test(sky) ? 'rain' : null;
}

/**
 * The day's sky beside its wettest hour. The forecast words the day by its heaviest kind, so a day of rain with a flake in it
 * reads "Slight snowfall today, … with a 94% chance of rain": it is then "Rain and snow" while snow is still ahead, else that
 * hour's own sky.
 */
function skyWith(sky, wet, ahead) {
  const [day, hour] = [falls(sky), precipWord(wet.precip_type)];
  if (!day || day === hour) return sky;
  const both = ahead.some((h) => h.precip_type === day && (h.precip_chance_pct || 0) >= 20);
  return both ? `${hour} and ${day}` : lower(wet.condition_label) || hour;
}

function weatherLines(weather, { zone, now, today }) {
  if (!weather || weather.source === 'error' || !weather.current) return [];
  const source = { kind: 'feed', label: WEATHER_NAMES[weather.provider] || 'Weather forecast', url: null };
  const day = (weather.daily || []).find((entry) => entry?.date === today) || weather.daily?.[0];
  const ahead = hoursOn(weather, today, zone).filter((hour) => Date.parse(hour.datetime_utc) >= now - HOUR_MS);
  const out = [];
  if (day && day.high_f != null && day.low_f != null) {
    const wet = ahead.find((hour) => (hour.precip_chance_pct || 0) >= 40);
    const daySky = lower(day.condition_label || weather.current.condition_label);
    const sky = wet ? skyWith(daySky, wet, ahead) : daySky;
    const range = `${Math.round(day.low_f)} to ${Math.round(day.high_f)}°F`;
    const dryAhead = !wet && ahead.length >= 3 && ahead.every((hour) => (hour.precip_chance_pct || 0) < 20);
    let text = `${sky ? `${sentenceCase(sky)} today` : 'Today'}, ${range}`;
    if (wet) {
      text += `, with ${chanceOf(wet.precip_chance_pct)} of ${precipWord(wet.precip_type)} around ${clock(wet.datetime_utc, zone)}`;
    } else if (dryAhead) {
      // A day the forecast calls wet whose hours ahead are dry: "Moderate rain today, … and dry" would contradict itself.
      text = WET_SKY.test(sky) ? `${sentenceCase(sky)} earlier today, dry from now on, ${range}` : `${text}, and dry`;
    }
    out.push(line('weather', `${text}.`, source));
  }
  // Tonight: the 7 PM hour, while it is still ahead.
  const evening = ahead.find((hour) => hourIn(hour.datetime_utc, zone) === 19 && Date.parse(hour.datetime_utc) > now);
  if (evening && evening.temp_f != null) {
    const wet = (evening.precip_chance_pct || 0) >= 40 ? `, ${Math.round(evening.precip_chance_pct)}% chance of ${precipWord(evening.precip_type)}` : '';
    out.push(line('tonight', `Tonight about ${Math.round(evening.temp_f)}°F and ${lower(evening.condition_label) || 'clear'}${wet}.`, source));
  }
  return out;
}

// Active weather alerts only. "None" is left to the Alerts card right under the brief, which says so with its own check.
function alertLines(hub, { zone }) {
  const provider = hub?.meta?.section_providers?.alerts || null;
  const label = ALERT_NAMES[provider] || 'National Weather Service';
  const alerts = Array.isArray(hub?.alerts) ? hub.alerts : [];
  return alerts.slice(0, 2).map((alert, index) => line(`alert_${index}`,
    `${alert.title}${alert.ends_at ? ` until ${clock(alert.ends_at, zone)} ${weekdayDate(alert.ends_at, zone).split(',')[0]}` : ''}.`,
    { kind: 'feed', label, url: alert.details_url || null }));
}

/**
 * "Best stretch outside": the longest run of daylight hours still ahead with little chance of rain or snow, at least
 * two hours, from the hourly forecast. The air quality is read too: an unhealthy day has no such line.
 */
function outsideLine(weather, hub, { zone, now, today }) {
  if (!weather || weather.source === 'error') return null;
  if (hub?.aqi?.index != null && hub.aqi.index > 100) return null;
  const day = (weather.daily || []).find((entry) => entry?.date === today) || weather.daily?.[0];
  const sunrise = Date.parse(day?.sunrise_utc || '');
  const sunset = Date.parse(day?.sunset_utc || '');
  if (!Number.isFinite(sunrise) || !Number.isFinite(sunset) || now >= sunset - HOUR_MS) return null;
  const hours = hoursOn(weather, today, zone)
    .map((hour) => ({ ...hour, at: Date.parse(hour.datetime_utc) }))
    .filter((hour) => hour.at >= Math.max(sunrise, now - HOUR_MS) - HOUR_MS / 2 && hour.at + HOUR_MS <= sunset + HOUR_MS / 2)
    .sort((a, b) => a.at - b.at);
  if (hours.length < 2) return null;
  const good = (hour) => (hour.precip_chance_pct || 0) < 25 && hour.temp_f != null && hour.temp_f >= 25 && hour.temp_f <= 95;
  let best = null;
  let run = [];
  for (const hour of [...hours, null]) {
    if (hour && good(hour) && (!run.length || hour.at - run[run.length - 1].at === HOUR_MS)) {
      run.push(hour);
      continue;
    }
    if (run.length >= 2 && (!best || run.length > best.length)) best = run;
    run = hour && good(hour) ? [hour] : [];
  }
  if (!best) return null;
  const top = Math.round(Math.max(...best.map((hour) => hour.temp_f)));
  const source = { kind: 'feed', label: `Hourly forecast · ${WEATHER_NAMES[weather.provider] || 'weather'}`, url: null };
  const start = Math.max(best[0].at, now);
  const end = Math.min(best[best.length - 1].at + HOUR_MS, sunset);
  if (end - start < HOUR_MS) return null;
  if (best.length === hours.length) {
    return line('outside', `Dry until sunset at ${clock(sunset, zone)}, up to ${top}°F.`, source);
  }
  const from = start > now ? clock(best[0].at, zone) : 'now';
  return line('outside', `Best stretch outside: ${from} to ${clock(end, zone)}, dry, up to ${top}°F.`, source);
}

// ── Around you ──────────────────────────────────────────────────────────────────────────────────────────────────

function aySource(item) {
  return { kind: 'around_you', label: item.source || 'Around you', url: item.url };
}

function kidEvent(item) {
  return KID_WORDS.test(item.name || '') || KID_WORDS.test(item.description || '');
}

function eventText(item, zone, { today }) {
  const starts = Date.parse(item.starts_at || '');
  let when = '';
  if (item.under_way && item.ends_at) when = `through ${weekdayDate(item.ends_at, zone)}`;
  else if (Number.isFinite(starts)) {
    const sameDay = dateIn(starts, zone) === today;
    if (item.all_day) when = sameDay ? 'all day' : weekdayDate(starts, zone);
    else when = sameDay ? clock(starts, zone) : `${weekdayDate(starts, zone)}, ${clock(starts, zone)}`;
  }
  const place = item.place ? ` at ${clip(item.place, 70)}` : '';
  const more = item.description ? firstSentence(item.description) : null;
  return `${clip(item.name, 100)}${when ? `, ${when}` : ''}${place}.${more ? ` ${more}` : ''}`;
}

function eventsOn(items, { zone, now, today }) {
  return items.filter((item) => {
    if (item.section !== 'events') return false;
    if (item.under_way) return !item.ends_at || Date.parse(item.ends_at) >= now;
    const starts = Date.parse(item.starts_at || '');
    if (!Number.isFinite(starts) || dateIn(starts, zone) !== today) return false;
    // A timed event that started over two hours ago is done for the brief.
    return item.all_day || starts >= now - 2 * HOUR_MS;
  });
}

function laterEvents(items, { zone, today }) {
  const last = addDays(today, LATER_DAYS);
  return items.filter((item) => {
    if (item.section !== 'events' || item.under_way) return false;
    const starts = Date.parse(item.starts_at || '');
    if (!Number.isFinite(starts)) return false;
    const date = dateIn(starts, zone);
    return date > today && date <= last;
  });
}

function roadToday(item, { zone, today }) {
  if (item.section !== 'roads') return false;
  const starts = Date.parse(item.starts_at || '');
  const ends = Date.parse(item.ends_at || '');
  if (Number.isFinite(starts) && dateIn(starts, zone) > today) return false;
  if (Number.isFinite(ends) && dateIn(ends, zone) < today) return false;
  return true;
}

// Began before today: an event under way, or road work that started on an earlier day (or gives no start). The push
// ranks such a line below today's new things, so one closure doesn't lead every morning for weeks.
function startedBefore(item, { zone, today }) {
  if (item.section === 'events') {
    if (item.under_way) return true;
    const starts = Date.parse(item.starts_at || '');
    return Number.isFinite(starts) && dateIn(starts, zone) < today;
  }
  if (item.section === 'roads') {
    const starts = Date.parse(item.starts_at || '');
    return !Number.isFinite(starts) || dateIn(starts, zone) < today;
  }
  return false;
}

function roadName(item) {
  return clip(item.route || item.name, 40);
}

function roadText(item) {
  const what = item.impact ? `${item.impact.toLowerCase()}` : 'road work';
  return `${clip(item.name, 110)}: ${what}${item.window ? ` (${item.window})` : ''}.`;
}

// A chosen road matches a road item's route or a whole name in its title: "I-5" is not "I-505", "US 2" not "US 20".
function matchesRoad(item, roads) {
  const route = String(item.route || '').toLowerCase();
  const name = String(item.name || '');
  return roads.some((road) => {
    const wanted = String(road || '').trim().toLowerCase();
    if (!wanted) return false;
    if (route === wanted) return true;
    const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9-])${escaped}($|[^a-z0-9-])`, 'i').test(name);
  });
}

// ── The household ───────────────────────────────────────────────────────────────────────────────────────────────

// The household's own pickups today or tomorrow, from Today's signals (the address calendar's dates inside their lead,
// services/context/usefulnessEngine.js), so no second calendar read: only the household's schedule ('home' scope),
// never a city's date nobody confirmed. Later pickups are in "Coming up at home" just below the card.
const PICKUP_WORDS = { garbage: 'garbage', recycling: 'recycling', yard_waste: 'yard waste', bulk_pickup: 'bulk item' };

function pickupLines(hub, { today }) {
  const last = addDays(today, 1);
  const days = new Map();
  for (const signal of hub?.signals || []) {
    const data = signal?.data || {};
    if (signal.kind !== 'address_calendar' || data.scope !== 'home' || !PICKUP_KINDS.has(data.kind)) continue;
    if (!data.date || data.date < today || data.date > last) continue;
    if (!days.has(data.date)) days.set(data.date, []);
    const name = PICKUP_WORDS[data.kind];
    if (!days.get(data.date).includes(name)) days.get(data.date).push(name);
  }
  return [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 2).map(([date, names]) => {
    const when = date === today ? 'today' : 'tomorrow';
    const what = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    return line(`pickup_${date}`, `${sentenceCase(what)} pickup ${when}.`, { kind: 'home', label: 'Your pickup days', url: null });
  });
}

function dueLines(hub) {
  return (hub?.signals || [])
    .filter((signal) => ['bill_due', 'task_due'].includes(signal.kind) && (signal.detail || signal.label))
    .slice(0, 2)
    .map((signal, index) => line(`due_${index}`, clip(signal.detail || signal.label, 140), {
      kind: 'home', label: signal.kind === 'bill_due' ? 'Your bills' : 'Your tasks', url: null,
    }));
}

// ── Reads ───────────────────────────────────────────────────────────────────────────────────────────────────────

async function savedInterests(userId) {
  const { data, error } = await supabaseAdmin.from('UserNotificationPreferences')
    .select('brief_interests').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data?.brief_interests ?? null;
}

// Whether the home has a pet, for somebody who can open the home, as its pets page (GET /api/homes/:id/pets) decides it.
async function homeHasPet(homeId, userId) {
  if (!homeId) return false;
  const [{ count, error }, { mode }] = await Promise.all([
    supabaseAdmin.from('HomePet').select('id', { count: 'exact', head: true }).eq('home_id', homeId),
    homeListService.readAccessState(homeId, userId),
  ]);
  return mode === 'shared' && !error && (count || 0) > 0;
}

// ── The brief ───────────────────────────────────────────────────────────────────────────────────────────────────

function questionFor(interests, { roadNames, pets }) {
  const chosen = (value) => interests.asked && value;
  return {
    ask: !interests.asked,
    choices: [
      { id: 'kids:under_5', label: 'Little kids', selected: chosen(interests.kids.includes('under_5')) },
      { id: 'kids:school_age', label: 'School-age kids', selected: chosen(interests.kids.includes('school_age')) },
      { id: 'kids:teens', label: 'Teens', selected: chosen(interests.kids.includes('teens')) },
      ...[...new Set([...interests.roads, ...roadNames])].slice(0, MAX_QUESTION_ROADS + interests.roads.length)
        .map((road) => ({ id: `roads:${road}`, label: road, selected: interests.roads.includes(road) })),
      { id: 'outdoors', label: 'Parks & outdoors', selected: chosen(interests.outdoors) },
      // A pet in the home's records starts chosen.
      { id: 'pets', label: 'Pets', selected: interests.chose ? interests.pets : pets },
      { id: 'government', label: 'Local government', selected: chosen(interests.government) },
    ],
  };
}

/**
 * The long brief for Today's At home, or null (no weather and nothing else to say, or a read failed).
 * @param {object} p
 * @param {string} p.userId
 * @param {object} p.location  resolveLocation()'s answer (latitude, longitude, timezone, homeId).
 * @param {object|Promise<object>} p.hub  getHubToday()'s answer for the same place (alerts, signals, aqi, meta), or the
 *   promise of it: the brief's own reads run while Today's do.
 */
async function composeDayBrief({ userId, location, hub: hubRead, around: aroundRead, weather: weatherRead, now = Date.now() }) {
  const zone = location.timezone || 'UTC';
  const today = dateIn(now, zone);
  const { dayItems } = require('../aroundYouService');
  // The answer rides the location's own preferences read; read here only when that read failed or for a caller without
  // it (the push's facts).
  const known = location.briefInterests !== undefined;
  // Whether the home has a pet, which starts Pets chosen: read only until the question is answered, and beside the
  // reads below when the location already brought the answers.
  const petsRead = known && !interestsOf(location.briefInterests).asked ? homeHasPet(location.homeId, userId).catch(() => false) : null;
  const [around, saved, hub, shared] = await Promise.all([
    aroundRead !== undefined ? Promise.resolve(aroundRead).catch(() => null)
      : dayItems({ latitude: location.latitude, longitude: location.longitude, userId }).catch(() => null),
    known ? location.briefInterests : savedInterests(userId),
    Promise.resolve(hubRead),
    Promise.resolve(weatherRead).catch(() => null),
  ]);
  // Today's own read hands over the forecast it fetched, or `false` when it got none in its time; only a memoized Today
  // (or the push) reads it here.
  const weather = shared === false ? null : shared || await fetchWeather(location.latitude, location.longitude).catch(() => null);
  const interests = interestsOf(saved);
  const pets = interests.asked ? false : await (petsRead || homeHasPet(location.homeId, userId).catch(() => false));
  const items = around?.items || [];
  const at = { zone, now, today };
  const kidsChosen = interests.kids.length > 0;
  const groups = [];
  const group = (id, title, lines) => {
    const kept = lines.filter(Boolean);
    if (kept.length) groups.push({ id, title, lines: kept });
  };
  // An Around you line, with what the push's facts and Today's "Top local briefs" need to know of it (dropped before
  // the brief is sent): its story, its kind, whether the household chose it, and whether it began before today.
  const ayLine = (id, text, item, kind, chosen) => ({
    ...line(id, text, aySource(item)),
    _story: item.story_id || null,
    _fact: { kind, chosen, ongoing: startedBefore(item, at) },
  });

  group('today', 'Today', [...weatherLines(weather, at), ...alertLines(hub, at)]);

  // Events today: Legistar meetings only for those who chose local government.
  const todays = eventsOn(items, at).filter((item) => item.kind !== 'legistar' || interests.government);
  const forKids = kidsChosen ? todays.filter(kidEvent) : [];
  group('kids', 'For the kids', forKids.slice(0, MAX_EVENTS_TODAY)
    .map((item) => ayLine(`event_${item.id}`, eventText(item, zone, at), item, 'event', true)));
  group('nearby', 'Around you today', todays.filter((item) => !forKids.includes(item))
    .slice(0, Math.max(1, MAX_EVENTS_TODAY - Math.min(forKids.length, 2)))
    .map((item) => ayLine(`event_${item.id}`, eventText(item, zone, at), item, 'event', item.kind === 'legistar')));

  const outdoorsAsked = !interests.chose || kidsChosen || interests.outdoors || interests.pets;
  group('outside', 'Outside', [outdoorsAsked ? outsideLine(weather, hub, at) : null]);

  // Roads: the ones chosen; before the question, the nearest few; after a "no roads" answer, none.
  const roadsToday = items.filter((item) => roadToday(item, at));
  const roadsChosen = interests.roads.length > 0;
  const roads = roadsChosen ? roadsToday.filter((item) => matchesRoad(item, interests.roads))
    : interests.chose ? [] : roadsToday;
  group('roads', 'Roads', roads.slice(0, MAX_ROADS)
    .map((item) => ayLine(`road_${item.id}`, roadText(item), item, 'road', roadsChosen)));

  // Schools: the districts' own stories from the last day, for a household with school-age kids or teens. Never a line
  // that says a school is open: only what a district posted.
  const schoolKids = interests.kids.includes('school_age') || interests.kids.includes('teens');
  group('schools', 'Schools', schoolKids ? items
    .filter((item) => item.section !== 'events' && item.section !== 'roads' && item.section !== 'alerts'
      && now - Date.parse(item.published_at || item.seen_at || 0) <= SCHOOL_HOURS * HOUR_MS)
    .slice(0, MAX_SCHOOL)
    .map((item) => ayLine(`school_${item.id}`, `${clip(item.name, 140).replace(/[.\s]+$/, '')}.`, item, 'school', true)) : []);

  group('home', 'At home', [...pickupLines(hub, at), ...dueLines(hub)]);

  const later = laterEvents(items, at).filter((item) => (item.kind !== 'legistar' || interests.government)
    && (!kidsChosen || kidEvent(item)));
  group('later', 'Later this week', later.slice(0, MAX_LATER)
    .map((item) => ayLine(`later_${item.id}`, eventText(item, zone, at), item, 'event', kidsChosen)));

  if (!groups.length) return null;
  const roadNames = [...new Set(items.filter((item) => item.section === 'roads').map(roadName).filter(Boolean))].slice(0, MAX_QUESTION_ROADS);
  const question = questionFor(interests, { roadNames, pets });
  // Asked in context: the first time Around you has something the answer would pick from.
  const hasContext = items.some((item) => item.section === 'events' || item.section === 'roads')
    || items.some((item) => !['events', 'roads', 'alerts'].includes(item.section));
  return {
    title: 'Your day',
    date: today,
    as_of: new Date(now).toISOString(),
    groups,
    question: { ...question, ask: question.ask && hasContext },
  };
}

/** The brief as the apps get it: each line's internal fields (`_story`, `_fact`) left out. */
function publicBrief(brief) {
  if (!brief) return null;
  return {
    ...brief,
    groups: brief.groups.map((group) => ({
      ...group,
      lines: group.lines.map((entry) => Object.fromEntries(Object.entries(entry).filter(([key]) => !key.startsWith('_')))),
    })),
  };
}

/** The stories the brief lists, so "Top local briefs around you" under it doesn't show one twice. */
function briefStoryIds(brief) {
  return new Set((brief?.groups || []).flatMap((group) => group.lines.map((entry) => entry._story).filter(Boolean)));
}

/**
 * composeDayBrief, waited for at most GRACE_MS after Today's own reads (`args.hub`) finish; null when it runs past that
 * or fails, and Today shows its summary as before.
 */
async function dayBriefWithin(args, graceMs = GRACE_MS) {
  let timer;
  const late = Promise.resolve(args.hub).catch(() => null)
    .then(() => new Promise((resolve) => { timer = setTimeout(() => resolve(null), graceMs); }));
  const built = composeDayBrief(args).catch((err) => {
    logger.warn('dayBrief: not composed', { error: err.message });
    return null;
  });
  const brief = await Promise.race([built, late]);
  clearTimeout(timer);
  return brief;
}

module.exports = { composeDayBrief, dayBriefWithin, publicBrief, briefStoryIds, interestsOf, BRIEF_KIDS };
