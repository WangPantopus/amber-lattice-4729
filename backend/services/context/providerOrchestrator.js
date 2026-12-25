/**
 * Provider Orchestrator — Master Coordinator
 *
 * Top-level coordinator that resolves location, fetches all provider data
 * in parallel, runs the usefulness engine, and composes output for the
 * Hub Today card and daily briefing push notifications.
 */

const logger = require('../../utils/logger');
const { resolveLocation, locationFromCoordinates } = require('./locationResolver');
const { fetchWeather, savedWeather } = require('./weatherProvider');
const { fetchAQI } = require('./aqiProvider');
const { fetchAlerts } = require('./alertsProvider');
const { collectInternalContext } = require('./internalContextCollector');
const { getSeasonalContext } = require('../ai/seasonalEngine');
const { rankSignals, costOfInaction } = require('./usefulnessEngine');
const { composeBriefing, composeTemplate } = require('./briefingComposer');
const { getRecentBriefings } = require('./briefingHistoryService');
const { getLocalUpdateContext } = require('./localUpdateProvider');
const addressCalendarService = require('../addressCalendarService');
const homeAsks = require('../homeAsks');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const syncChangedService = require('../syncChangedService');
const {
  buildTomorrowWeatherIntro, buildTomorrowPickupSignal, selectEveningSignal, getLocalDateKey,
} = require('./eveningBriefingService');

// ── Helpers ─────────────────────────────────────────────────────────

function getLocalHour(timezone = 'UTC', now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const hourPart = parts.find((part) => part.type === 'hour');
    const hour = Number(hourPart?.value);
    if (Number.isFinite(hour)) return hour % 24;
  } catch {
    // Fall back to server-local time.
  }
  return now.getHours();
}

function getTimeOfDay(timezone = 'UTC', now = new Date()) {
  const hour = getLocalHour(timezone, now);
  if (hour < 6) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 14) return 'midday';
  if (hour < 17) return 'afternoon';
  if (hour < 21) return 'evening';
  return 'night';
}

function isWeekend(timezone = 'UTC', now = new Date()) {
  try {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
    }).format(now);
    return weekday === 'Sat' || weekday === 'Sun';
  } catch {
    const day = now.getDay();
    return day === 0 || day === 6;
  }
}

function sentenceCase(text) {
  const s = String(text || '');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function buildSeasonalInput(seasonal) {
  if (!seasonal?.primary_season) return null;
  return {
    primarySeason: seasonal.primary_season,
    seasonLabel: sentenceCase(seasonal.primary_season.replace(/_/g, ' ')),
    tip: seasonal.seasonal_tip,
    homeTip: seasonal.home_specific_tip,
  };
}

function filterHistoryForLocation(recentBriefings, geohash) {
  if (!Array.isArray(recentBriefings) || recentBriefings.length === 0) return [];
  if (!geohash) return recentBriefings;

  const matching = recentBriefings.filter((briefing) =>
    !briefing.location_geohash || briefing.location_geohash === geohash
  );
  return matching.length ? matching : recentBriefings;
}

// The morning push must clear both bars — see the interrupt gate in
// composeMorningBriefing for why one bar was not enough.
const MIN_PUSH_SCORE = 0.20;
const MIN_PUSH_COST = 0.25;

function emptyBriefingResult(skipReason = 'no_location') {
  return {
    text: '',
    mode: 'template',
    tokens_used: 0,
    signals_snapshot: [],
    location_geohash: null,
    // The home the briefing was composed for. Carried so the push can deep
    // link straight to that home's Place dashboard instead of /hub.
    home_id: null,
    should_send: false,
    skip_reason: skipReason,
  };
}

/**
 * Find the first hourly entry with precipitation and return its time.
 */
function findPrecipStart(hourly) {
  if (!hourly?.length) return null;
  const entry = hourly.find((h) => (h.precip_chance_pct || 0) > 50);
  return entry?.datetime_utc || null;
}

/**
 * Check if any hourly entry in next 6h has precipitation.
 */
function hasPrecipNext6h(hourly) {
  if (!hourly?.length) return false;
  return hourly.slice(0, 6).some((h) => (h.precip_chance_pct || 0) > 50);
}

const EMPTY_HUB_RESULT = {
  location: { label: 'Unknown', source: 'none', latitude: null, longitude: null, timezone: 'UTC', confidence: 0 },
  summary: 'Location not available.',
  display_mode: 'hidden',
  weather: null,
  aqi: null,
  alerts: [],
  signals: [],
  seasonal: null,
  actions: [],
  fetched_at: new Date().toISOString(),
  expires_at: new Date().toISOString(),
  meta: { providers_used: [], partial_failures: [], cache_hits: 0, total_latency_ms: 0 },
};

// ── Hub Today ───────────────────────────────────────────────────────

// ── In-memory memo for getHubToday (per user, short TTL) ───────────────
// Keyed by user, shape and place: the `detail` payload is a strict superset
// of the Hub card's, so serving one for the other would either leak forecast
// weight into the Hub card or starve Place of the arrays it needs; and the
// key holds the resolved home (or geohash for a place without one) and that
// place's local date, so a new home anchor, a moved viewing location or local
// midnight never serves another place's or day's copy.
//
// Household rows (tasks, the household's pickup days) require current
// authority on each read. They are memoized only while the database change
// signal is live (services/syncChangedService.js): every task, membership,
// permission, pickup-day, home and preference write, from any process,
// announces itself there and bumps the generations below, which retires every
// entry computed before it. Without the signal only public context is kept.
const _hubTodayCache = new Map(); // Map<cacheKey, { result, expiresAt, generations, household }>
const HUB_TODAY_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const HUB_TODAY_CACHE_MAX = 200;
const _homeGenerations = new Map();
const _userGenerations = new Map();
const GENERATION_MAX = 50_000;
let _globalGeneration = 0;

function bumpGeneration(map, id) {
  const key = String(id).toLowerCase();
  if (!map.has(key) && map.size >= GENERATION_MAX) {
    map.clear();
    _globalGeneration += 1;
  }
  map.set(key, (map.get(key) || 0) + 1);
}

syncChangedService.onChange((change) => {
  // Role templates apply to every home.
  if (change.t === 'HomeRolePermission') _globalGeneration += 1;
  if (typeof change.h === 'string') bumpGeneration(_homeGenerations, change.h);
  if (typeof change.u === 'string') bumpGeneration(_userGenerations, change.u);
});

function memoGenerations(userId, homeId) {
  return [
    syncChangedService.currentEpoch(),
    _globalGeneration,
    homeId ? _homeGenerations.get(String(homeId).toLowerCase()) || 0 : 0,
    _userGenerations.get(String(userId).toLowerCase()) || 0,
  ].join('.');
}

function hubMemoKey(userId, detail, location) {
  const place = [location.source, location.homeId || '', location.geohash || ''].join(',');
  return `${userId}|${detail ? 'detail' : 'card'}|${place}|${getLocalDateKey(new Date(), location.timezone)}`;
}

function memoIsCurrent(memo, userId, homeId) {
  if (Date.now() >= memo.expiresAt || isLaunchFeatureEnabled('household_extras')) return false;
  if (memo.household && !syncChangedService.isLive()) return false;
  return memo.generations === memoGenerations(userId, homeId);
}

function clearHubTodayCache(userId) {
  if (!userId) {
    _hubTodayCache.clear();
    return;
  }
  for (const key of [..._hubTodayCache.keys()]) {
    if (key.startsWith(`${userId}|`)) _hubTodayCache.delete(key);
  }
}

// Settles with the provider's answer, or rejects once `ms` has passed (no
// limit without one). The provider's request itself keeps running; when it
// ends past the limit, the log names the provider and its real time.
function withinProviderBudget(promise, ms, provider) {
  if (!(ms > 0)) return promise;
  const startedAt = Date.now();
  let over = false;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      over = true;
      reject(new Error('provider over budget'));
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  promise.then(
    () => { if (over) logger.warn('orchestrator: provider over budget', { provider, ms: Date.now() - startedAt, budget_ms: ms }); },
    () => {},
  );
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Get the Hub Today card payload for a user.
 *
 * @param {string} userId
 * @param {object}  [options]
 * @param {boolean} [options.detail=false]  Include the fields the Hub card
 *   does not render but Place Intelligence does: the hourly/daily forecast
 *   arrays, feels-like/humidity/UV/dew point, the AQI's dominant pollutant,
 *   and each alert's real headline/description/instruction. These are
 *   already fetched and cached by the providers on every call; without this
 *   flag they are simply dropped on the floor at the block-building step.
 * @param {object} [options.atLocation]  Anchor the payload to EXPLICIT
 *   coordinates ({latitude, longitude, label?, homeId?}) instead of the
 *   user's resolved location. The Place Intelligence path passes the
 *   requested home here — a landlord in Portland opening their Phoenix
 *   rental must get Phoenix weather, freeze guidance, and alerts, not
 *   Portland's. Invalid coordinates fall back to the user's location.
 * @param {Map} [options.countyReads]  A caller's per-request county-rules
 *   read (addressCalendarService.composeForHome), shared with the calendar here.
 * @param {number} [options.providerBudgetMs]  How long weather, air quality and
 *   alerts may each take (Place's share of its section budget). One that runs
 *   past it counts as a failed provider in this payload (meta.partial_failures),
 *   and its request keeps running to fill the provider cache for the next read.
 *   Omitted: each waits for its provider's own timeout.
 * @param {Promise<object|null>} [options.locationRead]  The caller's own resolveLocation(userId), when it started one
 *   already (GET /api/hub/today), so the place isn't read twice.
 * @param {object} [options.weatherOut]  Set to `{}` to get the forecast this read fetched as `weatherOut.weather`
 *   (hourly and daily included); left unset when the answer came from the memo.
 * @param {boolean} [options.householdContext=true]  false for a caller that shows only the providers' blocks (Place
 *   reads weather, air quality, alerts, location, fetched_at and meta): the person's household records and the
 *   address calendar, which only feed the signals and summary, aren't read, nor is the Home anchor rechecked for
 *   that calendar. Such a payload is memoized under its own key, so it never answers a caller that wants them.
 * @returns {Promise<Object>} HubTodayResult
 */
// The address calendar for the location's home (Wedge Phase 2, D6) — null
// when there is no home or the lookup fails; never throws. A saved place is a
// private bookmark, not a home: it gets weather, air and alerts only (pilot
// brief WP2 and section 13), so it never loads public pickup or tax dates.
async function fetchAddressCalendar(location, userId, countyReads) {
  const homeId = location.homeId;
  if (!homeId) return null;
  try {
    return await addressCalendarService.composeForHomeId(homeId, { userId, countyReads });
  } catch (err) {
    logger.warn('orchestrator: address calendar unavailable', { homeId, error: err.message });
    return null;
  }
}

async function getHubToday(userId, options = {}) {
  const detail = options.detail === true;
  const householdContext = options.householdContext !== false;
  const atLocation = options.atLocation ? locationFromCoordinates(options.atLocation) : null;
  const startMs = Date.now();

  try {
  const providersUsed = [];
  const partialFailures = [];
  let cacheHits = 0;

  // 1. Resolve location — an explicit anchor wins outright. It comes before
  // the memo, which is keyed by the place it resolves to.
  const location = atLocation || (options.locationRead && await options.locationRead) || await resolveLocation(userId);

  if (location.source === 'none') {
    return {
      ...EMPTY_HUB_RESULT,
      fetched_at: new Date().toISOString(),
      meta: { ...EMPTY_HUB_RESULT.meta, total_latency_ms: Date.now() - startMs },
    };
  }

  const memoKey = `${hubMemoKey(userId, detail, location)}${householdContext ? '' : '|providers'}`;
  const memo = _hubTodayCache.get(memoKey);
  if (memo) {
    if (memoIsCurrent(memo, userId, location.homeId)) return memo.result;
    _hubTodayCache.delete(memoKey); // evict an expired or retired entry
  }
  // Taken before any read: a change heard while this payload is built retires it.
  const generations = memoGenerations(userId, location.homeId);

  const { latitude, longitude } = location;
  // The calendar is read twice below; its public county rules only once. Place
  // passes its own read in, shared with its address calendar card.
  const countyReads = options.countyReads || new Map();

  // 2. Fetch all data in parallel with per-provider timing
  const fetchStartMs = Date.now();
  const providerMs = options.providerBudgetMs;
  const [weatherResult, aqiResult, alertsResult, internalResult, addressCalendarResult] = await Promise.allSettled([
    withinProviderBudget(fetchWeather(latitude, longitude), providerMs, 'weather'),
    withinProviderBudget(fetchAQI(latitude, longitude), providerMs, 'aqi'),
    withinProviderBudget(fetchAlerts(latitude, longitude), providerMs, 'alerts'),
    householdContext ? collectInternalContext(userId, location.homeId, location.timezone) : defaultInternalContext(),
    householdContext ? fetchAddressCalendar(location, userId, countyReads) : null,
  ]);
  const fetchMs = Date.now() - fetchStartMs;

  // Unwrap results with fallback defaults
  // A forecast past its time: the one saved in the last few hours answers, as it does when the provider fails.
  const weather = weatherResult.status === 'fulfilled' ? weatherResult.value
    : providerMs > 0 ? await savedWeather(latitude, longitude) : null;
  // The whole forecast for a caller that wants it beside this payload (Today's long brief reads the hours ahead), so it
  // isn't read from the provider cache twice. A memoized answer fetched nothing, and leaves it unset.
  if (options.weatherOut && typeof options.weatherOut === 'object') options.weatherOut.weather = weather;
  const aqi = aqiResult.status === 'fulfilled' ? aqiResult.value : null;
  const alerts = alertsResult.status === 'fulfilled' ? alertsResult.value : null;
  let internal = internalResult.status === 'fulfilled' ? internalResult.value : {
    bills_due: [], tasks_due: [], calendar_events: [],
    unread_mail_count: 0, urgent_mail_count: 0,
    active_gigs: [], unread_notifications: 0,
    collected_at: new Date().toISOString(),
  };
  let addressCalendar = addressCalendarResult.status === 'fulfilled' ? addressCalendarResult.value : null;

  // AddressCalendarRule household rows use their own authorized reader, not
  // internal.calendar_events. Refresh that projection after providers too, and
  // drop it if the user's current Home anchor changed during the wait. The
  // anchor and the calendar's authorized read go together, in one round.
  if (householdContext && location.homeId) {
    try {
      const [currentLocation, currentCalendar] = await Promise.all([
        resolveLocation(userId),
        fetchAddressCalendar(location, userId, countyReads),
      ]);
      addressCalendar = currentLocation.homeId === location.homeId ? currentCalendar : null;
    } catch (_) { addressCalendar = null; }
  }

  // The collector may have completed while a slow public provider was still
  // pending. Recollect household records under current authority at this response
  // boundary, after the calendar awaits too, without repeating public providers.
  if (internal.bills_due?.length || internal.tasks_due?.length || internal.calendar_events?.length) {
    try { internal = await collectInternalContext(userId, location.homeId, location.timezone); }
    catch (_) { internal = defaultInternalContext(); }
  }

  // Log per-provider status
  const providerTimings = { fetch_total_ms: fetchMs };
  if (weatherResult.status === 'rejected') providerTimings.weather = 'rejected';
  if (aqiResult.status === 'rejected') providerTimings.aqi = 'rejected';
  if (alertsResult.status === 'rejected') providerTimings.alerts = 'rejected';
  if (internalResult.status === 'rejected') providerTimings.internal = 'rejected';

  logger.debug('orchestrator: providers fetched', providerTimings);

  // Track providers and failures. A provider that didn't answer is a failure, never a source.
  if (weather) {
    if (weather.source === 'cache') cacheHits++;
    if (weather.source === 'error') partialFailures.push('weather');
    else providersUsed.push(weather.provider || 'weather');
  } else {
    partialFailures.push('weather');
  }

  if (aqi) {
    if (aqi.source === 'cache') cacheHits++;
    if (aqi.source === 'error' || aqi.source === 'unavailable') partialFailures.push('aqi');
    else providersUsed.push('AIRNOW');
  } else {
    partialFailures.push('aqi');
  }

  if (alerts) {
    if (alerts.source === 'cache') cacheHits++;
    if (alerts.source === 'error') partialFailures.push('alerts');
    else providersUsed.push(alerts.provider || 'NOAA');
  } else {
    partialFailures.push('alerts');
  }

  // 3. Seasonal context (deterministic, no async)
  const seasonal = getSeasonalContext({ latitude, longitude, state: location.state });

  // 4. Rank signals. Somebody at home may have said they would do this person's bins; not known: they are named.
  const ownCalendar = await homeAsks.withoutTaken(addressCalendar, userId).catch(() => addressCalendar);
  const rankedOutput = rankSignals({
    weather,
    aqi,
    alerts,
    seasonal: buildSeasonalInput(seasonal),
    internal,
    addressCalendar: ownCalendar,
    timeOfDay: getTimeOfDay(location.timezone),
    isWeekend: isWeekend(location.timezone),
    timeZone: location.timezone,
  });

  // 5. Build summary via template (fast path for Hub)
  const summary = composeTemplate(rankedOutput, {
    greeting: false,
    maxWords: 30,
    weather,
    includeWeatherTemperature: false,
  });

  // 6. Build weather block
  const weatherBlock = weather?.current ? {
    current_temp_f: weather.current.temp_f,
    condition_code: weather.current.condition_code,
    condition_label: weather.current.condition_label,
    high_f: weather.daily?.[0]?.high_f ?? null,
    low_f: weather.daily?.[0]?.low_f ?? null,
    // Today's sunrise/sunset (UTC ISO) from the same daily forecast, for the native
    // Today screen's "Sun & sky" card.
    sunrise_utc: weather.daily?.[0]?.sunrise_utc ?? null,
    sunset_utc: weather.daily?.[0]?.sunset_utc ?? null,
    precipitation_next_6h: hasPrecipNext6h(weather.hourly),
    precipitation_start_at: findPrecipStart(weather.hourly),
    ...(detail ? {
      feels_like_f: weather.current.feels_like_f ?? null,
      humidity_pct: weather.current.humidity_pct ?? null,
      uv_index: weather.current.uv_index ?? null,
      dew_point_f: weather.current.dew_point_f ?? null,
      wind_mph: weather.current.wind_mph ?? null,
      wind_direction: weather.current.wind_direction ?? null,
      hourly: weather.hourly || [],
      daily: weather.daily || [],
    } : {}),
  } : null;

  // 7. Build AQI block
  const aqiBlock = aqi?.aqi != null ? {
    index: aqi.aqi,
    category: aqi.category,
    is_noteworthy: aqi.is_noteworthy,
    // Which monitor, or that it's a model estimate (aqiProvider).
    source_label: aqi.source_label ?? null,
    is_estimate: aqi.is_estimate === true,
    ...(detail ? { dominant_pollutant: aqi.pollutant ?? null, observed_at: aqi.observed_at ?? null } : {}),
  } : null;

  // 8. Build alerts list
  const alertsList = (alerts?.alerts || []).map((a) => ({
    id: a.id,
    severity: a.severity,
    title: a.event || a.headline,
    starts_at: a.onset,
    ends_at: a.expires,
    details_url: a.details_url || '',
    source: a.source || '',
    ...(detail ? {
      headline: a.headline || '',
      description: a.description || '',
      instruction: a.instruction || '',
      sent: a.sent || '',
      effective: a.effective || '',
      bulletin_expires: a.bulletin_expires || '',
      sender_name: a.sender_name || '',
      area: a.area || '',
      full_description: a.full_description || '',
      full_instruction: a.full_instruction || '',
    } : {}),
  }));

  // 9. Build signals for client
  const signalsList = rankedOutput.signals.map((s) => ({
    kind: s.kind,
    score: Math.round(s.score * 100) / 100,
    label: s.label,
    detail: s.detail,
    urgency: s.urgency,
    action: s.action,
    data: s.data,
  }));

  // 10. Build seasonal block
  const seasonalBlock = seasonal?.primary_season ? {
    season: seasonal.primary_season,
    tip: seasonal.seasonal_tip || seasonal.home_specific_tip || null,
  } : null;

  // 11. Build actions
  const actions = [];
  if (rankedOutput.display_mode !== 'hidden') {
    actions.push({ label: 'View details', route: '/app/hub/today' });
  }
  if (location.source !== 'none') {
    actions.push({ label: 'Change location', route: '/app/location' });
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000); // 10 minutes
  const totalMs = Date.now() - startMs;

  const result = {
    location: {
      label: location.label,
      source: location.source,
      latitude: location.latitude,
      longitude: location.longitude,
      timezone: location.timezone,
      confidence: location.confidence,
      // The home's town ("Camas, WA") when Today is a home's; a shared alert links to its public page. Null otherwise.
      town: location.town || null,
    },
    summary,
    display_mode: rankedOutput.display_mode,
    weather: weatherBlock,
    aqi: aqiBlock,
    alerts: alertsList,
    signals: signalsList,
    seasonal: seasonalBlock,
    actions,
    fetched_at: now.toISOString(),
    expires_at: expiresAt.toISOString(),
    meta: {
      providers_used: providersUsed,
      // Preserve role-specific provenance with the memoized payload. The
      // aggregate providers_used cannot distinguish weather from alerts,
      // especially when an alert check succeeds with an empty list.
      section_providers: {
        weather: weather?.current && weather.source !== 'error' ? weather.provider || null : null,
        alerts: Array.isArray(alerts?.alerts) && alerts.source !== 'error' ? alerts.provider || null : null,
      },
      partial_failures: partialFailures,
      // When the alert list was read from its provider (cached up to 10 minutes), for "checked at".
      alerts_checked_at: Array.isArray(alerts?.alerts) && alerts.source !== 'error' ? alerts.fetchedAt || null : null,
      cache_hits: cacheHits,
      total_latency_ms: totalMs,
    },
  };

  if (totalMs > 700) {
    logger.warn('orchestrator: getHubToday exceeded 700ms target', {
      total_ms: totalMs,
      fetch_ms: fetchMs,
      partial_failures: partialFailures,
      cache_hits: cacheHits,
    });
  }

  // Household records require current authority on each read: they are
  // memoized only while every write that could change them is heard (see the
  // memo above). Mail and active tasks you're part of aren't signalled, so a
  // payload holding them stays unmemoized. Provider caches remain unchanged.
  const household = Boolean(internal.bills_due?.length || internal.tasks_due?.length
    || internal.calendar_events?.length || (location.homeId && addressCalendar));
  const signalled = syncChangedService.isLive() && !isLaunchFeatureEnabled('mailbox') && !internal.active_gigs?.length;
  // A payload with a provider that didn't answer isn't kept: the apps' Retry (and the next read) asks again
  // instead of getting the same failure back for the memo's lifetime. Nor is one with an earlier forecast in its place.
  const complete = partialFailures.length === 0 && weatherResult.status === 'fulfilled';
  if (!isLaunchFeatureEnabled('household_extras') && complete && (!household || signalled)) {
    _hubTodayCache.set(memoKey, { result, expiresAt: Date.now() + HUB_TODAY_CACHE_TTL_MS, generations, household });
  }
  if (_hubTodayCache.size > HUB_TODAY_CACHE_MAX) {
    const firstKey = _hubTodayCache.keys().next().value;
    _hubTodayCache.delete(firstKey);
  }

  return result;

  } catch (err) {
    logger.error('orchestrator: getHubToday unexpected error', {
      userId,
      error: err.message,
      stack: err.stack?.split('\n').slice(0, 3).join(' | '),
      latency_ms: Date.now() - startMs,
    });
    return {
      ...EMPTY_HUB_RESULT,
      fetched_at: new Date().toISOString(),
      meta: { ...EMPTY_HUB_RESULT.meta, total_latency_ms: Date.now() - startMs },
    };
  }
}

// ── Daily Briefing ──────────────────────────────────────────────────

/**
 * Compose a daily briefing push notification for a user.
 *
 * @param {string} userId
 * @returns {Promise<Object>} DailyBriefingResult
 */
function defaultInternalContext() {
  return {
    bills_due: [], tasks_due: [], calendar_events: [],
    unread_mail_count: 0, urgent_mail_count: 0,
    active_gigs: [], unread_notifications: 0,
    collected_at: new Date().toISOString(),
  };
}

async function composeMorningBriefing(userId, location) {
  const { latitude, longitude } = location;
  const [weatherResult, aqiResult, alertsResult, internalResult, addressCalendarResult, recentBriefingsResult] = await Promise.allSettled([
    fetchWeather(latitude, longitude),
    fetchAQI(latitude, longitude),
    fetchAlerts(latitude, longitude),
    collectInternalContext(userId, location.homeId, location.timezone),
    fetchAddressCalendar(location, userId),
    getRecentBriefings(userId),
  ]);

  const weather = weatherResult.status === 'fulfilled' ? weatherResult.value : null;
  const aqi = aqiResult.status === 'fulfilled' ? aqiResult.value : null;
  const alerts = alertsResult.status === 'fulfilled' ? alertsResult.value : null;
  const recentBriefings = recentBriefingsResult.status === 'fulfilled' ? recentBriefingsResult.value : [];
  let internal = internalResult.status === 'fulfilled' ? internalResult.value : defaultInternalContext();
  const addressCalendar = addressCalendarResult.status === 'fulfilled' ? addressCalendarResult.value : null;

  // Public providers may outlast the original authorized household read.
  if (internal.bills_due?.length || internal.tasks_due?.length || internal.calendar_events?.length) {
    internal = await collectInternalContext(userId, location.homeId, location.timezone);
  }

  const seasonal = getSeasonalContext({ latitude, longitude, state: location.state });
  const briefingHistory = filterHistoryForLocation(recentBriefings, location.geohash);
  const weekend = isWeekend(location.timezone);
  const baseRankInputs = {
    weather,
    aqi,
    alerts,
    seasonal: buildSeasonalInput(seasonal),
    internal,
    addressCalendar: await homeAsks.withoutTaken(addressCalendar, userId).catch(() => addressCalendar),
    timeOfDay: 'morning',
    isWeekend: weekend,
    timeZone: location.timezone,
    recentBriefings: briefingHistory,
  };

  const baselineRankedOutput = rankSignals(baseRankInputs);
  const primarySignalKinds = new Set([
    'alert', 'aqi', 'precipitation', 'temperature',
    'bill_due', 'task_due', 'calendar', 'mail', 'gig', 'address_calendar',
  ]);

  let localUpdates = null;
  let localUpdateTokens = 0;
  let rankedOutput = baselineRankedOutput;

  if (!baselineRankedOutput.signals.some((signal) => primarySignalKinds.has(signal.kind))) {
    localUpdates = await getLocalUpdateContext({
      userId,
      latitude,
      longitude,
      locationLabel: location.label,
      briefingKind: 'morning',
    });
    localUpdateTokens = localUpdates?.tokens_used || 0;

    if (localUpdates) {
      rankedOutput = rankSignals({
        ...baseRankInputs,
        localUpdates,
      });
    }
  }

  // ── The interrupt gate ───────────────────────────────────────────
  //
  // This previously read `topScore < 0.20 && !hasWeather`. Weather is
  // essentially always resolvable, so `!hasWeather` was false and the
  // guard never fired: every user got a push every single day, including
  // days whose entire content was the temperature. Worse, a seasonal tip
  // scores ~0.224 — just over the ranking bar — so a quiet day inside a
  // supported region pushed "clean your gutters".
  //
  // A push now has to earn the interruption on BOTH axes: it must rank
  // well enough to be the day's lead, and not knowing it must actually
  // cost the user something (see COST_OF_INACTION). Weather alone and a
  // seasonal tip both fail the second test, which is the point — the
  // lock screen already shows the temperature, and the gutters will
  // still need clearing tomorrow.
  const pushSignals = rankedOutput.signals.filter(signal =>
    signal.kind !== 'address_calendar' || !['garbage', 'recycling', 'yard_waste', 'bulk_pickup'].includes(signal.data?.kind));
  const top = pushSignals[0] || null;
  const topScore = top?.score || 0;
  const topCost = top?.cost_of_inaction ?? 0;
  if (!top || topScore < MIN_PUSH_SCORE || topCost < MIN_PUSH_COST) {
    return {
      ...emptyBriefingResult('low_signal_day'),
      signals_snapshot: rankedOutput.signals,
      location_geohash: location.geohash,
      home_id: location.homeId || null,
    };
  }

  const briefingSignals = pushSignals.slice(0, 1);
  const briefing = await composeBriefing({
    ...rankedOutput,
    signals: briefingSignals,
    signal_count: briefingSignals.length,
  }, {
    userId,
    targetUse: 'push',
    greeting: true,
    maxWords: 45,
    weather,
    timezone: location.timezone,
  });

  if (briefingSignals.some(signal => ['bill_due', 'task_due', 'calendar'].includes(signal.kind))) {
    const current = await collectInternalContext(userId, location.homeId, location.timezone);
    if (['bills_due', 'tasks_due', 'calendar_events'].some(key => JSON.stringify(current[key] || []) !== JSON.stringify(internal[key] || []))) {
      throw Object.assign(new Error('Home access changed while loading. Please retry.'), { code: 'HOME_LIST_ACCESS_CHANGED', statusCode: 503 });
    }
  }

  return {
    text: briefing.text,
    mode: briefing.mode,
    tokens_used: briefing.tokens_used + localUpdateTokens,
    signals_snapshot: briefingSignals,
    location_geohash: location.geohash,
    home_id: location.homeId || null,
    should_send: true,
    skip_reason: null,
  };
}

async function composeEveningBriefing(userId, location) {
  const { latitude, longitude } = location;
  const [weatherResult, alertsResult, internalResult, addressCalendarResult, recentBriefingsResult] = await Promise.allSettled([
    fetchWeather(latitude, longitude),
    fetchAlerts(latitude, longitude),
    collectInternalContext(userId, location.homeId, location.timezone),
    fetchAddressCalendar(location, userId),
    getRecentBriefings(userId),
  ]);

  const weather = weatherResult.status === 'fulfilled' ? weatherResult.value : null;
  const alerts = alertsResult.status === 'fulfilled' ? alertsResult.value : null;
  const recentBriefings = recentBriefingsResult.status === 'fulfilled' ? recentBriefingsResult.value : [];
  let internal = internalResult.status === 'fulfilled' ? internalResult.value : defaultInternalContext();
  let addressCalendar = addressCalendarResult.status === 'fulfilled' ? addressCalendarResult.value : null;
  if (internal.bills_due?.length || internal.tasks_due?.length || internal.calendar_events?.length) {
    internal = await collectInternalContext(userId, location.homeId, location.timezone);
  }
  const briefingHistory = filterHistoryForLocation(recentBriefings, location.geohash);

  // A confirmed pickup can change while public providers are pending too.
  if (buildTomorrowPickupSignal(addressCalendar, location.timezone, briefingHistory)) {
    addressCalendar = await fetchAddressCalendar(location, userId);
    // Somebody at home said they would do this person's bins. Not known: the reminder goes out.
    addressCalendar = await homeAsks.withoutTaken(addressCalendar, userId).catch((err) => {
      logger.warn('orchestrator: home requests unavailable', { userId, error: err.message });
      return addressCalendar;
    });
  }

  const selectedSignal = selectEveningSignal({
    alerts,
    internal,
    addressCalendar,
    timeZone: location.timezone,
    recentBriefings: briefingHistory,
    includeEveningTip: false,
  });
  if (!selectedSignal || selectedSignal.kind === 'local_update' || costOfInaction(selectedSignal) < MIN_PUSH_COST) {
    return {
      ...emptyBriefingResult('low_signal_day'),
      location_geohash: location.geohash,
      home_id: location.homeId || null,
    };
  }

  const leadIntro = buildTomorrowWeatherIntro(weather);
  const signals = [selectedSignal];

  const briefing = await composeBriefing({
    signals,
    display_mode: signals.length ? 'minimal' : 'hidden',
    top_summary: signals[0]?.detail || '',
    signal_count: signals.length,
  }, {
    targetUse: 'push',
    greeting: true,
    maxWords: 45,
    leadIntro,
    timezone: location.timezone,
    forceTemplate: true,
  });

  if (selectedSignal.kind === 'address_calendar') {
    const current = buildTomorrowPickupSignal(await fetchAddressCalendar(location, userId), location.timezone, briefingHistory);
    if (!current || JSON.stringify(current.data) !== JSON.stringify(selectedSignal.data)) {
      throw Object.assign(new Error('Home access changed while loading. Please retry.'), { code: 'HOME_LIST_ACCESS_CHANGED', statusCode: 503 });
    }
  }

  if (signals.some(signal => ['bill_due', 'task_due', 'calendar'].includes(signal.kind))) {
    const current = await collectInternalContext(userId, location.homeId, location.timezone);
    if (['bills_due', 'tasks_due', 'calendar_events'].some(key => JSON.stringify(current[key] || []) !== JSON.stringify(internal[key] || []))) {
      throw Object.assign(new Error('Home access changed while loading. Please retry.'), { code: 'HOME_LIST_ACCESS_CHANGED', statusCode: 503 });
    }
  }

  return {
    text: briefing.text,
    mode: briefing.mode,
    tokens_used: briefing.tokens_used,
    signals_snapshot: signals,
    location_geohash: location.geohash,
    home_id: location.homeId || null,
    should_send: true,
    skip_reason: null,
  };
}

async function composeScheduledBriefing(userId, options = {}) {
  const { kind = 'morning' } = options;
  const location = await resolveLocation(userId);

  if (location.source === 'none') {
    return emptyBriefingResult('no_location');
  }

  if (kind === 'evening') {
    return composeEveningBriefing(userId, location);
  }

  return composeMorningBriefing(userId, location);
}

async function composeDailyBriefing(userId) {
  return composeScheduledBriefing(userId, { kind: 'morning' });
}

module.exports = { getHubToday, composeDailyBriefing, composeScheduledBriefing, composeEveningBriefing, clearHubTodayCache };
