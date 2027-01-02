'use strict';

/**
 * Page views and the discovery funnel (Wave F, spec 4.1 and 4.4), and the public events that feed it.
 *
 * The funnel's steps are independent counts over the same window, not a nested funnel: a page can be opened without a
 * map card (a link, a search), so page views may exceed map-card opens. No step-to-step rate is computed.
 *
 * Public events (POST /:businessId/public-events) are stored as AnalyticsEvent rows keyed by the business
 * (user_id = business id), never by the person who acted (F-INV-2): only the event's name and an allowlisted source.
 */

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { rpc } = require('./db');
const {
  VIEW_SOURCE_LABELS, reportedViewSource, PUBLIC_EVENTS, PUBLIC_EVENT_SOURCES, PUBLIC_EVENT_PREFIX, CTA_EVENTS,
} = require('./sources');
const { TtlLru } = require('./cache');

// A Task inquiry is a personal message to one published, quotable business.
// This evidence never supplies a discovery source or changes an agreed price.
async function taskInquirySnapshot(request, customerId, question) {
  const { gigId, scopeVersion, businessUserId } = request;
  if (!require('../../utils/featureFlags').isLaunchFeatureEnabled('open_gigs')) return null;
  const eligibility = require('../gigEligibility');
  const { clinicalDirectoryOnly } = require('../../utils/clinicalDirectory');
  const [task, profile, actor] = await Promise.all([
    supabaseAdmin.from('Gig').select([
      'id, updated_at, title', eligibility.LICENCE_COLUMNS, 'beneficiary_user_id, source_flow, undo_expires_at',
      'deadline, scheduled_start, schedule_end_at, time_window_start, time_window_end, event_details',
    ].join(', '))
      .eq('id', gigId).eq('scope_version', scopeVersion).eq('status', 'open')
      .eq('user_id', customerId).eq('created_by', customerId)
      .is('accepted_by', null).is('cancelled_at', null).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('business_type')
      .eq('business_user_id', businessUserId).eq('is_published', true).maybeSingle(),
    supabaseAdmin.from('User').select('id').eq('id', customerId).eq('account_type', 'individual').maybeSingle(),
  ]);
  if (task.error || profile.error || actor.error) throw new Error('Unable to check inquiry');
  const gig = task.data;
  if (!gig?.updated_at || !profile.data || !actor.data
    || (gig.beneficiary_user_id && gig.beneficiary_user_id !== customerId)) return null;
  const released = gig.undo_expires_at == null ? gig.source_flow === 'classic'
    : Date.parse(gig.undo_expires_at) <= Date.now();
  const ends = [gig.deadline, gig.scheduled_start, gig.schedule_end_at, gig.time_window_end ?? gig.time_window_start,
    gig.event_details?.shiftStart, gig.event_details?.shiftEnd];
  const words = [gig.title, gig.description, gig.scope_description, gig.category];
  if (!released || ends.some(at => at != null && !(Date.parse(at) > Date.now()))
    || clinicalDirectoryOnly(...words) || words.some(word => clinicalDirectoryOnly(word))) return null;
  const needed = eligibility.licencesNeeded(gig);
  if (needed && !(await require('../dispatch/candidates').licenceForAll(businessUserId, needed)).active) return null;
  if (await eligibility.adultRefusal(customerId, 'post a task')) return null;
  const allowed = await require('../quotes/askForQuote').canAskQuote({
    businessId: businessUserId, businessType: profile.data.business_type, viewerId: customerId,
  });
  if (!allowed) return null;
  // Use the same nearby businesses as the Task page, with the actual words
  // about to be sent (or the stored text when recording the receipt).
  const { mayAskBusiness } = require('../gig/outreach');
  const asked = await mayAskBusiness(request, customerId, question);
  return asked ? { gig, locationId: asked.locationId } : null;
}

function inquiryKey({ gigId, scopeVersion, businessUserId }, customerId) {
  const key = ['task-inquiry-v1', customerId, businessUserId, gigId, scopeVersion].join(':');
  return createHash('sha256').update(key).digest('hex').slice(0, 32);
}

// A receipt is historical. A later edit or closure of the Task cannot turn a
// different message into the original inquiry or undo its confirmed send.
async function taskInquiryReceipt(request, customerId, message) {
  const { data, error } = await supabaseAdmin.from('BusinessAuditLog').select('metadata, created_at')
    .eq('id', inquiryKey(request, customerId)).eq('actor_user_id', customerId)
    .eq('business_user_id', request.businessUserId).eq('action', 'quote.request_sent')
    .eq('target_type', 'ChatMessage').eq('target_id', message.id).maybeSingle();
  if (error) throw error;
  if (data?.metadata?.gig_id !== request.gigId || data.metadata.scope_version !== request.scopeVersion
    || data.metadata.room_id !== message.room_id || data.created_at !== message.created_at) return null;
  return { sent: true, messageId: message.id, sentAt: message.created_at };
}

/** Only the confirmed insertion may record a request. A later retry cannot attach a Task to an old text. */
async function recordTaskInquiry({ request, snapshot, customerId, roomId, message, members }) {
  const { gigId, businessUserId, scopeVersion } = request;
  if (!message?.id || message.type !== 'text' || message.user_id !== customerId || message.actor_user_id
    || message.room_id !== roomId || members.length !== 2
    || !members.some(m => m.user_id === customerId && m.user?.account_type === 'individual')
    || !members.some(m => m.user_id === businessUserId && m.user?.account_type === 'business')) return;
  const latest = await taskInquirySnapshot(request, customerId, message.message);
  // The business may have opened or closed a location in between: that changes where it is recorded, not whether.
  if (!latest || !isDeepStrictEqual(latest.gig, snapshot.gig)) return;

  // The audit primary key arbitrates concurrent sends from multiple devices.
  const id = inquiryKey(request, customerId);
  const { error } = await supabaseAdmin.from('BusinessAuditLog').insert({
    id, actor_user_id: customerId, business_user_id: businessUserId, action: 'quote.request_sent',
    target_type: 'ChatMessage', target_id: message.id, created_at: message.created_at,
    metadata: { gig_id: gigId, scope_version: scopeVersion, gig_updated_at: snapshot.gig.updated_at, room_id: roomId,
      ...(latest.locationId && { location_id: latest.locationId }) },
  });
  if (error && error.code !== '23505') throw error;
}

const FUNNEL_EVENTS = Object.freeze(PUBLIC_EVENTS.map((e) => `${PUBLIC_EVENT_PREFIX}${e}`));

/** A percentage change against the previous window, or null when it had nothing to compare with. */
function trendPct(current, previous) {
  const prev = Number(previous) || 0;
  if (prev <= 0) return null;
  return Math.round(((Number(current) - prev) / prev) * 100);
}

/** The views section: total, trend, every day of the window (zero-filled), and where people found the page. */
async function viewsSection(businessId, w) {
  const { data, error } = await rpc('business_insights_views', {
    p_business_user_id: businessId, p_from: w.from, p_to: w.to, p_prev_from: w.prevFrom, p_prev_to: w.prevTo, p_tz: w.timezone,
  });
  if (error) throw new Error(error.message);
  const total = Number(data?.total) || 0;
  const previous = Number(data?.previous_total) || 0;
  const byDay = data?.by_day || {};
  const bySource = new Map();
  for (const [stored, n] of Object.entries(data?.by_source || {})) {
    const source = reportedViewSource(stored);
    bySource.set(source, (bySource.get(source) || 0) + (Number(n) || 0));
  }
  const pct = trendPct(total, previous);
  return {
    total,
    // Older apps read `trend` as a whole number: it stays one, 0 when there is nothing to compare with.
    trend: pct === null ? 0 : pct,
    trend_pct: pct,
    by_day: w.dates.map((date) => ({ date, count: Number(byDay[date]) || 0 })),
    by_source: [...bySource.entries()]
      .map(([source, count]) => ({ source, label: VIEW_SOURCE_LABELS[source], count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}

/** The funnel's event counts: map-card opens and call / directions / website / message / quote / book taps. */
async function funnelSection(businessId, w) {
  const { data, error } = await rpc('business_insights_events', {
    p_business_user_id: businessId, p_events: FUNNEL_EVENTS, p_from: w.from, p_to: w.to, p_prev_from: w.prevFrom, p_prev_to: w.prevTo,
  });
  if (error) throw new Error(error.message);
  const cur = data?.current || {};
  const prev = data?.previous || {};
  const n = (counts, event) => Number(counts[`${PUBLIC_EVENT_PREFIX}${event}`]) || 0;
  const taps = Object.fromEntries(CTA_EVENTS.map((e) => [e.slice(4), n(cur, e)]));
  const total = CTA_EVENTS.reduce((sum, e) => sum + n(cur, e), 0);
  const previousTotal = CTA_EVENTS.reduce((sum, e) => sum + n(prev, e), 0);
  return {
    map_card_opens: n(cur, 'map_card_open'),
    action_taps: { total, trend: trendPct(total, previousTotal), ...taps },
  };
}

// ── Recording public events ────────────────────────────────────

// Opening the same page from the same place again within this time is one visit: a refresh, a back and forward, a page
// that was put away for a minute. Longer than a tap's window, because a visit is.
const ONE_VISIT_MS = 30 * 60_000;
// The same person tapping the same thing again within this window is one tap. Held in memory only, never stored, and
// keyed by a hash so not even this process keeps who tapped.
const DUPLICATE_WINDOW_MS = 10_000;
const recentTaps = new TtlLru({ max: 20_000, ttlMs: DUPLICATE_WINDOW_MS });
// Whether a business may be counted (a published business page): asked once a minute per business.
const countable = new TtlLru({ max: 20_000, ttlMs: 60_000 });

async function isCountableBusiness(businessId) {
  const key = String(businessId || '').toLowerCase();
  const hit = countable.get(key);
  if (hit) return hit.value;
  const [{ data: user, error: userError }, { data: profile, error: profileError }] = await Promise.all([
    supabaseAdmin.from('User').select('id, account_type').eq('id', key).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('is_published').eq('business_user_id', key).maybeSingle(),
  ]);
  if (userError || profileError) throw new Error((userError || profileError).message);
  const ok = Boolean(user && user.account_type === 'business' && profile?.is_published === true);
  countable.set(key, ok);
  return ok;
}

/**
 * Counts one public event for a business. Answers why it wasn't counted ('not_published', 'team', 'duplicate') or
 * 'counted'. Throws only when it couldn't tell (a read failed): nothing is counted then.
 * @param {{ businessId: string, event: string, source: string, viewerId?: string|null, viewerKey: string }} input
 */
async function recordPublicEvent({ businessId, event, source, viewerId = null, viewerKey }) {
  if (!PUBLIC_EVENTS.includes(event) || !PUBLIC_EVENT_SOURCES.includes(source)) return 'invalid';
  if (!(await isCountableBusiness(businessId))) return 'not_published';
  if (viewerId) {
    // The business's own account and team don't count toward its numbers.
    if (String(viewerId).toLowerCase() === String(businessId).toLowerCase()) return 'team';
    const { isBusinessInsider } = require('../businessMoney/shared');
    if (await isBusinessInsider(businessId, viewerId)) return 'team';
  }
  const key = createHash('sha256').update(`${viewerKey}|${businessId}|${event}|${source}`).digest('base64url');
  if (recentTaps.get(key)) return 'duplicate';
  recentTaps.set(key, true);
  const { error } = await supabaseAdmin.from('AnalyticsEvent').insert({
    event: `${PUBLIC_EVENT_PREFIX}${event}`,
    user_id: businessId,
    properties: { source },
  });
  if (error) {
    recentTaps.delete(key);
    throw new Error(error.message);
  }
  return 'counted';
}

/** True when the same thing (any string; hashed, kept in memory only) was seen within `withinMs`; notes it. */
function seenRecently(what, withinMs = DUPLICATE_WINDOW_MS) {
  const key = createHash('sha256').update(String(what)).digest('base64url');
  if (recentTaps.get(key)) return true;
  recentTaps.set(key, true, withinMs);
  return false;
}

/**
 * True when this reader already opened this business's page from this place within half an hour: one visit, counted
 * once whichever route the page was read by. `readerKey` says who, for this process's memory only.
 */
function sameVisit(readerKey, businessId, source) {
  return seenRecently(`view|${readerKey}|${String(businessId).toLowerCase()}|${source}`, ONE_VISIT_MS);
}

function _resetForTests() {
  recentTaps.clear();
  countable.clear();
}

module.exports = {
  viewsSection, funnelSection, recordPublicEvent, isCountableBusiness, seenRecently, sameVisit,
  trendPct, FUNNEL_EVENTS, DUPLICATE_WINDOW_MS, _resetForTests, taskInquirySnapshot, recordTaskInquiry, taskInquiryReceipt,
};
