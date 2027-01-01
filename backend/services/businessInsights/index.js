'use strict';

/**
 * Business Insights v2 (Wave F, spec 4.4 and 4.5): GET /api/businesses/:businessId/insights?period=7d|30d|90d while
 * business_insights_v2 is on. Off, the route answers its earlier payload unchanged (routes/businesses.js).
 *
 * The window. A period is that many calendar days in the business's own time zone (its primary location's, else UTC;
 * named in the payload as `timezone`), today included so far: from local midnight N−1 days ago until now. `by_day` has
 * exactly N entries, oldest first, zero-filled, and sums to the window's total. A trend compares the window with the
 * previous one of equal length (the same stretch N days earlier) and is null when that one counted nothing.
 *
 * Lifetime numbers (customers.total, paid_customers, repeat_customers, followers.total, reviews.total_count) are
 * all-time; everything else is the window's. Money is integer cents and is computed only for staff with finance.view
 * (F-INV-4): for anyone else `revenue` is null.
 *
 * Each section runs on its own with a 1.5 s limit (Promise.allSettled): one that fails or runs out is null in the
 * payload and logged, and the rest still answer. Payloads are cached 60 s per business, period and money view
 * (10 s when a section failed), then a complete one is served up to 5 minutes longer while it is computed again in
 * the background (generated_at is always when it was computed); `?refresh=1` recomputes (at most once every 5 s).
 *
 * `page` is what the website and the apps draw: every card written once, words and all, for this reader (page.js). The
 * other keys stay for the apps already installed. The sections counted for the page alone (cards.js) are never sent as
 * they are: they hold how many people each group is, and money whoever asks.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { rpc, timingStore } = require('./db');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { insightsCache, TtlLru, INSIGHTS_STALE_MS } = require('./cache');
const { viewsSection, funnelSection, trendPct } = require('./funnel');
const { presenceSection } = require('./presence');
const { servicesSection } = require('./services');
const { revenueSection } = require('./revenue');
const { localPotentialSection } = require('./localPotential');
const cardCounts = require('./cards');
const { pageOf } = require('./page');

const FLAG = 'business_insights_v2';
// Wave E's switch: the Digital Mailbox card's button opens Mail & Offers while it is on.
const MAIL_CAMPAIGNS_FLAG = 'business_mail_campaigns';
const PERIODS = Object.freeze({ '7d': 7, '30d': 30, '90d': 90 });
const SECTION_TIMEOUT_MS = 1500;
const CACHE_TTL_MS = 60_000;
const DEGRADED_TTL_MS = 10_000;
const REFRESH_MIN_AGE_MS = 5_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether v2 answers for this business: the switch evaluated for the business (as business_statement is), the same on
 * every Wave F route and in the dashboard's features.insights_v2, so a partial rollout never disagrees between them.
 */
async function v2On(businessId) {
  return isFeatureEnabled(FLAG, String(businessId).toLowerCase());
}

// A business's time zone barely ever changes: held 10 minutes.
const timezones = new TtlLru({ max: 5000, ttlMs: 10 * 60_000 });

/** The business's time zone (its primary active location's), or UTC. */
async function timezoneOf(businessId, { fresh = false } = {}) {
  if (fresh) return readTimezone(businessId);
  const hit = timezones.get(businessId);
  if (hit) return hit.value;
  const zone = await readTimezone(businessId);
  timezones.set(businessId, zone);
  return zone;
}

async function readTimezone(businessId) {
  const { data, error } = await supabaseAdmin.from('BusinessLocation').select('timezone')
    .eq('business_user_id', businessId).eq('is_active', true).order('is_primary', { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  const zone = data?.timezone;
  return zone && DateTime.local().setZone(zone).isValid ? zone : 'UTC';
}

/** The window for a period in a time zone (see the file's notes). Pure. */
function windowFor(period, timezone, now = new Date()) {
  const days = PERIODS[period] || PERIODS['30d'];
  const end = DateTime.fromJSDate(now, { zone: timezone });
  const start = end.startOf('day').minus({ days: days - 1 });
  const dates = [];
  for (let i = 0; i < days; i += 1) dates.push(start.plus({ days: i }).toISODate());
  return {
    days,
    timezone,
    from: start.toUTC().toISO(),
    to: end.toUTC().toISO(),
    prevFrom: start.minus({ days }).toUTC().toISO(),
    prevTo: end.minus({ days }).toUTC().toISO(),
    dates,
  };
}

async function audienceSection(businessId, w) {
  const { data, error } = await rpc('business_insights_audience', {
    p_business_user_id: businessId, p_from: w.from, p_to: w.to, p_prev_from: w.prevFrom, p_prev_to: w.prevTo,
  });
  if (error) throw new Error(error.message);
  // The rating the public page shows: the account's own, kept by the database as reviews come and go.
  const account = { data: data?.account || null };
  const followersNew = Number(data?.followers_new) || 0;
  const followersPct = trendPct(followersNew, data?.followers_previous);
  const r = data?.reviews || {};
  const reviewCount = Number(r.count) || 0;
  const reviewsPct = trendPct(reviewCount, r.previous);
  return {
    followers: {
      total: Number(data?.followers_total) || 0,
      new: followersNew,
      // Older apps read `trend` as a whole number: it stays one, 0 when there is nothing to compare with.
      trend: followersPct === null ? 0 : followersPct,
      trend_pct: followersPct,
    },
    reviews: {
      count: reviewCount,
      trend: reviewsPct === null ? 0 : reviewsPct,
      trend_pct: reviewsPct,
      average_rating: r.average_rating === null || r.average_rating === undefined ? null : Number(r.average_rating),
      total_count: Number(r.total_count) || 0,
      // All-time, as on the public page (User.average_rating); null with no reviews.
      average_rating_all_time: account.data && Number(account.data.review_count) > 0 && account.data.average_rating !== null
        ? Number(account.data.average_rating) : null,
      unreplied_count: Number(r.unreplied_count) || 0,
    },
  };
}

async function customersSection(businessId, w) {
  const { data, error } = await rpc('business_insights_customers', {
    p_business_user_id: businessId, p_from: w.from, p_to: w.to, p_prev_from: w.prevFrom, p_prev_to: w.prevTo,
  });
  if (error) throw new Error(error.message);
  const paid = Number(data?.paid_customers) || 0;
  const repeat = Number(data?.repeat_customers) || 0;
  const fresh = Number(data?.new_in_period) || 0;
  return {
    total: Number(data?.total) || 0,
    new_in_period: fresh,
    trend: trendPct(fresh, data?.new_previous),
    paid_customers: paid,
    repeat_customers: repeat,
    // A share of paying customers (all-time), never of all customers.
    repeat_rate: paid > 0 ? Math.round((repeat / paid) * 100) : null,
    by_source: { pantopus: Number(data?.pantopus) || 0, own: Number(data?.own) || 0 },
  };
}

async function actionQueueSection(businessId) {
  const { data, error } = await rpc('business_insights_action_queue', { p_business_user_id: businessId });
  if (error) throw new Error(error.message);
  const n = (key) => Number(data?.[key]) || 0;
  return {
    unread_messages: n('unread_messages'),
    pending_quotes: n('pending_quotes'),
    // Storefront orders waiting to be accepted (Wave D).
    pending_orders: n('pending_orders'),
    matched_pulse_asks: n('matched_pulse_asks'),
    unreplied_reviews: n('unreplied_reviews'),
    live_moments: n('live_moments'),
  };
}

/** A read that isn't a section, with the same time limit: its value, or `fallback` (logged). Never rejects. */
function withLimit(promise, fallback, name, businessId) {
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(() => {
      logger.warn('businessInsights.read_slow', { read: name, businessId });
      resolve(fallback);
    }, SECTION_TIMEOUT_MS);
  });
  return Promise.race([Promise.resolve(promise).catch((err) => {
    logger.warn('businessInsights.read_failed', { read: name, businessId, error: err.message });
    return fallback;
  }), limit]).finally(() => clearTimeout(timer));
}

/** One section with the time limit: its value, or a rejection (logged), for Promise.allSettled. */
function timed(name, businessId, run, timings = null) {
  let timer;
  const started = performance.now();
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${SECTION_TIMEOUT_MS} ms`)), SECTION_TIMEOUT_MS);
  });
  return Promise.race([Promise.resolve().then(run), limit]).finally(() => {
    clearTimeout(timer);
    if (timings) timings[name] = performance.now() - started;
  }).catch((err) => {
    logger.warn('businessInsights.section_failed', { section: name, businessId, error: err.message });
    throw err;
  });
}

/** The cached part of the payload: every section for this business, period (or `window`, windowFor's shape) and money view. */
async function computePayload(businessId, period, hasFinance, { zone = null, window = null } = {}) {
  const timings = {};
  const tzStarted = performance.now();
  const timezone = await (zone || withLimit(timezoneOf(businessId), 'UTC', 'timezone', businessId));
  timings.timezone = performance.now() - tzStarted;
  const w = window || windowFor(period, timezone);
  const jobs = {
    views: () => viewsSection(businessId, w),
    funnel: () => funnelSection(businessId, w),
    audience: () => audienceSection(businessId, w),
    presence: () => presenceSection(businessId, w),
    services: () => servicesSection(businessId, w),
    customers: () => customersSection(businessId, w),
    revenue: hasFinance ? () => revenueSection(businessId, w) : () => null,
    // Its own cache (5 minutes, then served while recomputed): ?refresh=1 recomputes this payload, not the bands.
    local_potential: () => localPotentialSection(businessId),
    action_queue: () => actionQueueSection(businessId),
    ...cardCounts.jobs(businessId, w),
  };
  const names = Object.keys(jobs);
  const settled = await timingStore.run(timings, () => Promise.allSettled(names.map((name) => timed(name, businessId, jobs[name], timings))));
  const out = {};
  const failed = [];
  names.forEach((name, i) => {
    if (settled[i].status === 'fulfilled') out[name] = settled[i].value;
    else {
      out[name] = null;
      failed.push(name);
    }
  });
  const views = out.views;
  return {
    generated_at: new Date().toISOString(),
    window: w,
    failed,
    timings,
    views,
    followers: out.audience ? out.audience.followers : null,
    reviews: out.audience ? out.audience.reviews : null,
    funnel: out.funnel ? {
      map_card_opens: out.funnel.map_card_opens,
      profile_views: views ? views.total : null,
      action_taps: out.funnel.action_taps,
    } : null,
    presence: out.presence,
    services: out.services,
    customers: out.customers,
    revenue: hasFinance ? out.revenue : null,
    local_potential: out.local_potential,
    action_queue: out.action_queue,
    cards: Object.fromEntries(cardCounts.NAMES.map((name) => [name, out[name]])),
  };
}

/** What the caller's switches show (per caller, so never cached with the payload). */
async function capabilitiesFor(user, hasFinance) {
  const who = user.role === undefined ? user.id : { id: user.id, role: user.role };
  const on = (flag) => isFeatureEnabled(flag, who).catch(() => false);
  const { schedulingOn } = require('../scheduling/schedulingShared');
  const [map, moments, replies, mail] = await Promise.all([
    on('business_map'), on('business_moments'), on('business_pulse_replies'), on(MAIL_CAMPAIGNS_FLAG),
  ]);
  return {
    can_view_finance: hasFinance,
    business_map_on: map,
    business_moments_on: moments,
    business_pulse_replies_on: replies,
    public_scheduling_on: Boolean(schedulingOn()),
    mail_campaigns_on: mail,
  };
}

// What a card can ask of its reader (page.js `needs`).
const PAGE_PERMISSIONS = ['insights.view', 'finance.view', 'ads.manage', 'catalog.edit', 'moments.post', 'inbox.reply', 'reviews.view', 'bookings.manage'];

/**
 * The caller's Insights permissions: { insights, finance, held }, or null when the check couldn't be made. Asked of the
 * database's own business_has_permission (the rule utils/businessPermissions.js mirrors: an active team seat, owners
 * hold everything, a per-person override first, then the role's default), all at once: one round trip. `held`: which of
 * PAGE_PERMISSIONS they have.
 */
async function accessOf(businessId, userId) {
  if (!UUID.test(String(businessId || ''))) return { insights: false, finance: false, held: new Set() };
  try {
    const { data, error } = await rpc('business_permissions_held', {
      p_business_user_id: businessId, p_user_id: userId, p_permissions: PAGE_PERMISSIONS,
    });
    if (error) throw new Error(error.message);
    const held = new Set(data || []);
    return { insights: held.has('insights.view'), finance: held.has('finance.view'), held };
  } catch (err) {
    logger.warn('businessInsights.access_unchecked', { businessId, error: err.message });
    return null;
  }
}

/** GET /:businessId/insights (v2). */
async function respond(req, res) {
  const started = performance.now();
  const marks = {};
  // One spelling of the id everywhere (the cache key, every read): metadata->>business_user_id compares text.
  const businessId = String(req.params.businessId).toLowerCase();
  const access = await accessOf(businessId, req.user.id);
  marks.access = performance.now() - started;
  if (!access) return res.status(503).json({ error: "We couldn't check your access right now. Please try again.", code: 'AUTHORIZATION_UNAVAILABLE' });
  if (!access.insights) return res.status(403).json({ error: 'You do not have permission to view insights' });
  const period = Object.prototype.hasOwnProperty.call(PERIODS, req.query.period) ? req.query.period : '30d';
  const fresh = req.query.refresh === '1';
  const key = `${businessId}:${period}:${access.finance ? 'f' : 'o'}`;
  const [{ value, cached, stale }, capabilities] = await Promise.all([
    // Timezone lookup runs inside computePayload on cache misses only (always after authorization succeeds).
    insightsCache.getOrCompute(key, () => computePayload(businessId, period, access.finance), {
      fresh, minAgeMs: REFRESH_MIN_AGE_MS, ttlOf: (p) => (p.failed.length ? DEGRADED_TTL_MS : CACHE_TTL_MS),
      // A complete payload is served up to 5 minutes past its minute while a fresh one is computed; one with a failed
      // section never is.
      staleOf: (p) => (p.failed.length ? 0 : INSIGHTS_STALE_MS),
    }),
    withLimit(capabilitiesFor(req.user, access.finance), {
      can_view_finance: access.finance, business_map_on: false, business_moments_on: false, business_pulse_replies_on: false,
      public_scheduling_on: false, mail_campaigns_on: false,
    }, 'capabilities', businessId),
  ]);
  const w = value.window;
  res.set('Cache-Control', 'private, no-store');
  // hit, stale (served past its minute while a fresh one is computed; generated_at says when it was) or miss.
  res.set('X-Insights-Cache', stale ? 'stale' : cached ? 'hit' : 'miss');
  // Detailed per-section Server-Timing is non-production only so internal RPC/section names and process metrics are
  // never leaked to clients in production.
  if (process.env.NODE_ENV !== 'production') {
    const parts = [`insights;dur=${(performance.now() - started).toFixed(1)}`, `access;dur=${marks.access.toFixed(1)}`];
    if (!cached) for (const [name, ms] of Object.entries(value.timings || {})) parts.push(`${name};dur=${ms.toFixed(1)}`);
    res.set('Server-Timing', parts.join(', '));
  }
  return res.json({
    period,
    days: w.days,
    generated_at: value.generated_at,
    timezone: w.timezone,
    window: { from: w.from, to: w.to, previous_from: w.prevFrom, previous_to: w.prevTo },
    capabilities,
    views: value.views,
    followers: value.followers,
    reviews: value.reviews,
    funnel: value.funnel,
    presence: value.presence,
    services: value.services,
    customers: value.customers,
    // Never money without finance.view: the payload computed for this caller has none.
    revenue: access.finance ? value.revenue : null,
    local_potential: value.local_potential
      ? { ...value.local_potential, mail_cta: { ...value.local_potential.mail_cta, available: capabilities.mail_campaigns_on } }
      : null,
    action_queue: value.action_queue,
    // What an installed app may say couldn't load is one of the sections it knows.
    unavailable: value.failed.filter((name) => !cardCounts.NAMES.includes(name)),
    page: pageFor(value, { period, capabilities, access, businessId }),
  });
}

/** The page for this reader; null (the apps then draw the sections above) if it ever couldn't be written. */
function pageFor(value, { period, capabilities, access, businessId }) {
  try {
    return pageOf({ value: { ...value, ...value.cards }, period, capabilities, held: access.held, finance: access.finance });
  } catch (err) {
    logger.error('businessInsights.page_not_written', { businessId, period, error: err.message });
    return null;
  }
}

/** GET /:businessId/local-potential (insights.view; 5-minute cache). */
async function respondLocalPotential(req, res) {
  const businessId = String(req.params.businessId).toLowerCase();
  const access = await accessOf(businessId, req.user.id);
  if (!access) return res.status(503).json({ error: "We couldn't check your access right now. Please try again.", code: 'AUTHORIZATION_UNAVAILABLE' });
  if (!access.insights) return res.status(403).json({ error: 'You do not have permission to view insights' });
  const mailOn = await isFeatureEnabled(MAIL_CAMPAIGNS_FLAG, req.user.role === undefined ? req.user.id : { id: req.user.id, role: req.user.role })
    .catch(() => false);
  try {
    const potential = await localPotentialSection(businessId, { mailOn, fresh: req.query.refresh === '1' });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ local_potential: potential });
  } catch (err) {
    logger.warn('businessInsights.local_potential_failed', { businessId, error: err.message });
    return res.status(503).json({ error: "We couldn't load this right now. Please try again.", code: 'UNAVAILABLE' });
  }
}

module.exports = {
  v2On, respond, respondLocalPotential, windowFor, computePayload, timezoneOf, FLAG, PERIODS, SECTION_TIMEOUT_MS, _cache: insightsCache,
};
