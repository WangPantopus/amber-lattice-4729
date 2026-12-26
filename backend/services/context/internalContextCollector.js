const { DateTime } = require('luxon');
const { validTimezone } = require('../../utils/timezone');
/**
 * Internal Context Collector
 *
 * Gathers Pantopus-internal context for a user: bills due, tasks due,
 * calendar events, unread mail, active gigs, and unread notifications.
 * Used by the briefing composer and Hub Today card.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const homeRecordService = require('../homeRecordService');
const homeListService = require('../homeListService');
const mailDelivery = require('../mailDelivery');
const logger = require('../../utils/logger');
const { quietFor } = require('../week/quiet');
const { isLaunchFeatureEnabled } = require('../../utils/featureFlags');
const { notEndedYet } = require('../../utils/homeAccessPolicy');

/**
 * @typedef {Object} InternalContext
 * @property {Array<{id: string, provider_name: string, amount: number, currency: string, due_date: string, status: string}>} bills_due
 * @property {Array<{id: string, title: string, due_at: string, priority: string, status: string}>} tasks_due
 * @property {Array<{id: string, title: string, start_at: string, end_at: string, event_type: string}>} calendar_events
 * @property {number} unread_mail_count
 * @property {number} urgent_mail_count
 * @property {{last_at: string|null, last_unopened: number, needs_you_today: number, time_zone: string}|null} mail_today
 * @property {Array<{id: string, title: string, status: string, scheduled_date: string}>} active_gigs
 * @property {number} unread_notifications
 * @property {string} collected_at
 */

/**
 * Resolve the home IDs to query against.
 * If homeId is provided, use it. Otherwise, find all active homes for the user.
 */
async function resolveHomeIds(userId, homeId) {
  if (homeId) return [homeId];

  const { data, error } = await supabaseAdmin
    .from('HomeOccupancy')
    .select('home_id')
    .eq('user_id', userId)
    .eq('is_active', true).or(notEndedYet());

  if (error) {
    logger.warn('internalContextCollector: HomeOccupancy query failed', { userId, error: error.message });
    return [];
  }

  return (data || []).map((o) => o.home_id);
}

/**
 * Collect all internal Pantopus context for a user.
 *
 * @param {string} userId
 * @param {string|null} [homeId=null] - Specific home to scope to, or null for all active homes
 * @returns {Promise<InternalContext>}
 */
async function collectInternalContext(userId, homeId = null, timezone = 'UTC') {
  const now = new Date();
  const twoDaysOut = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);

  const localToday = DateTime.fromJSDate(now, { zone: validTimezone(timezone) || 'UTC' }).startOf('day');
  const startOfToday = localToday.toJSDate();
  const endOfTomorrow = localToday.plus({ days: 2 }).toJSDate();

  const homeIds = await resolveHomeIds(userId, homeId);
  const hasHomes = homeIds.length > 0;
  // Launch cut #7 (Household extras): bills and the family calendar stay out of
  // the Hub Today card and the briefings for the first launch.
  const householdExtras = isLaunchFeatureEnabled('household_extras');
  const mailbox = isLaunchFeatureEnabled('mailbox');
  // The service-role query bypasses RLS. Active membership and an explicit
  // Hub anchor never substitute for the bills route's finance read permission.
  const financeAccess = hasHomes && householdExtras
    ? await Promise.all(homeIds.map(async id => ({ id, state: await homeListService.readAccessState(id, userId) })))
    : [];
  const financeHomeIds = financeAccess
    .filter(({ state }) => state.mode === 'shared' && state.access.permissions.includes('finance.view'))
    .map(({ id }) => id);

  // ── Build all queries, run with Promise.allSettled ──
  const queries = {
    bills: financeHomeIds.length > 0
      ? supabaseAdmin
          .from('HomeBill')
          .select('id, provider_name, amount, currency, due_date, status')
          .in('home_id', financeHomeIds)
          .neq('status', 'paid')
          .gte('due_date', localToday.toISODate())
          .lte('due_date', localToday.plus({ days: 3 }).toISODate())
          .order('due_date', { ascending: true })
          .limit(10)
      : Promise.resolve({ data: [] }),

    tasks: hasHomes
      ? Promise.all(homeIds.map(id => homeRecordService.visibleRecords({ homeId: id, actorId: userId, kind: 'task' })))
          .then(groups => ({ data: groups.flat().filter(t => !['done', 'canceled'].includes(t.status)
            && t.due_at && Date.parse(t.due_at) >= now.getTime() && Date.parse(t.due_at) <= twoDaysOut.getTime()
            && !quietFor(t, userId))
            .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at)).slice(0, 10)
            .map(({ id, title, due_at, priority, status, details }) => ({ id, title, due_at, priority, status,
              is_suggestion: Boolean(details?.suggestion) })) }))
      : Promise.resolve({ data: [] }),

    calendarEvents: hasHomes && householdExtras
      ? Promise.all(homeIds.map(id => homeRecordService.visibleRecords({ homeId: id, actorId: userId, kind: 'event',
          startAfter: startOfToday.toISOString(), startBefore: endOfTomorrow.toISOString() })))
          .then(groups => ({ data: groups.flat().filter(e => Date.parse(e.start_at) < endOfTomorrow.getTime())
            .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at)).slice(0, 10)
            .map(({ id, title, start_at, end_at, event_type }) => ({ id, title, start_at, end_at, event_type })) }))
      : Promise.resolve({ data: [] }),

    // Launch cut #10 (Mailbox): no mail in the Hub Today card or the briefings
    // while the mailbox is off.
    // A piece waiting for its morning round isn't there yet (SRV-1).
    unreadMail: !mailbox ? Promise.resolve({ count: 0 }) : supabaseAdmin
      .from('Mail')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_user_id', userId)
      .in('lifecycle', ['delivered', 'opened'])
      .eq('archived', false)
      .is('deleted_at', null)
      .lte('delivered_at', now.toISOString()),

    urgentMail: !mailbox ? Promise.resolve({ count: 0 }) : supabaseAdmin
      .from('Mail')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_user_id', userId)
      .in('lifecycle', ['delivered', 'opened'])
      .eq('archived', false)
      .is('deleted_at', null)
      .lte('delivered_at', now.toISOString())
      .neq('urgency', 'none'),

    // Today's mail line (Mail tab): this morning's round and what needs the person today, as the Mailbox counts them;
    // Home mail only after the address is proven.
    mailToday: !mailbox ? Promise.resolve({ data: null })
      : mailDelivery.todaySummary({ userId, now }).then((data) => ({ data })),

    activeGigs: supabaseAdmin
      .from('Gig')
      .select('id, title, status, scheduled_start')
      .or(`user_id.eq.${userId},accepted_by.eq.${userId}`)
      // Launch cut #4 (Open Gigs): open (unassigned) tasks are hidden for the first launch.
      .in('status', isLaunchFeatureEnabled('open_gigs') ? ['open', 'assigned', 'in_progress'] : ['assigned', 'in_progress'])
      .order('created_at', { ascending: false })
      .limit(5),

    unreadNotifications: supabaseAdmin
      .from('Notification')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('is_read', false),
  };

  const keys = Object.keys(queries);
  const results = await Promise.allSettled(Object.values(queries));
  for (const key of ['tasks', 'calendarEvents']) {
    const result = results[keys.indexOf(key)];
    if (result.status === 'rejected') throw result.reason;
  }

  // Map results back to keys
  const resolved = {};
  keys.forEach((key, i) => {
    const result = results[i];
    if (result.status === 'fulfilled') {
      resolved[key] = result.value;
    } else {
      logger.warn('internalContextCollector: query failed', { key, userId, error: result.reason?.message });
      resolved[key] = { data: null, count: 0 };
    }
  });

  // Log any DB-level errors from fulfilled-but-errored queries
  for (const key of keys) {
    const r = resolved[key];
    if (r.error) {
      logger.warn('internalContextCollector: DB error', { key, userId, error: r.error.message });
    }
  }

  // Do not emit a bill fetched under authority that changed while queries
  // were pending. Failed policy reads likewise refuse the context result.
  await Promise.all(financeAccess.filter(({ id }) => financeHomeIds.includes(id)).map(async ({ id, state }) => {
    const current = await homeListService.readAccessState(id, userId);
    if (JSON.stringify(current) !== JSON.stringify(state)) {
      throw Object.assign(new Error('Home access changed while loading. Please retry.'), { code: 'HOME_LIST_ACCESS_CHANGED', statusCode: 503 });
    }
  }));

  return {
    bills_due: (resolved.bills.data || []).map((b) => ({
      id: b.id,
      provider_name: b.provider_name || 'Bill',
      amount: b.amount != null ? Number(b.amount) : 0,
      currency: b.currency || 'USD',
      due_date: b.due_date,
      status: b.status,
    })),
    tasks_due: (resolved.tasks.data || []).map((t) => ({
      id: t.id,
      title: t.title,
      due_at: t.due_at,
      priority: t.priority || 'medium',
      status: t.status,
      is_suggestion: t.is_suggestion,
    })),
    calendar_events: (resolved.calendarEvents.data || []).map((e) => ({
      id: e.id,
      title: e.title,
      start_at: e.start_at,
      end_at: e.end_at || null,
      event_type: e.event_type || 'general',
    })),
    unread_mail_count: resolved.unreadMail.count || 0,
    urgent_mail_count: resolved.urgentMail.count || 0,
    mail_today: resolved.mailToday.data || null,
    active_gigs: (resolved.activeGigs.data || []).map((g) => ({
      id: g.id,
      title: g.title,
      status: g.status,
      scheduled_date: g.scheduled_start || null,
    })),
    unread_notifications: resolved.unreadNotifications.count || 0,
    collected_at: now.toISOString(),
  };
}

module.exports = { collectInternalContext };
