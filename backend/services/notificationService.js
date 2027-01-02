/**
 * Notification Service
 *
 * Creates in-app notifications. Used by other routes/services
 * when events happen (invites, task assignments, bids, etc.).
 *
 * All methods are non-blocking — they log errors but don't throw,
 * so callers don't need try/catch.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { lookAs } = require('../utils/shownNames');
const badgeService = require('./badgeService');
const pushService = require('./pushService');
const { readableNotifications } = require('./pulse/notificationAccess');
const { runLimited } = require('../utils/runLimited');
const { isLaunchNotificationHidden } = require('../utils/featureFlags');
const {
  CONTEXTS: NOTIFICATION_CONTEXT_LIST,
  registerTemplate,
} = require('./notificationTemplateRegistry');

// Set lookup for createNotification's `context` arg validation. The full
// allowed set comes from the registry so additions there flow here for free.
const NOTIFICATION_CONTEXTS = new Set(NOTIFICATION_CONTEXT_LIST);

// ============================================================
//  P0.6 — TEMPLATE REGISTRY
// ============================================================
// Every existing notification fires from one of the imperative notifyX
// helpers below. The registry pairs each one with a declared template that
// documents the placeholders the body MAY use, tagged with the firewall
// context. The imperative helpers still build their bodies with template
// literals (we are not refactoring user-visible behavior at P0.6); the
// registry exists so that:
//   1. A unit test can assert every template validates against its
//      context's field allowlist (catches cross-context placeholders
//      before deployment).
//   2. Phase 1 audience-side notifications can be added by registering
//      a new template + calling renderTemplate() — the firewall is
//      enforced by construction.
// Existing personal-side notifications remain context: 'personal'. Public
// Profile follower notifications are registered separately with audience
// context because the actor shown to the creator is a PersonaMembership fan
// identity, not the follower's private Local Profile identity.
const PERSONAL_TEMPLATES = [
  { name: 'home_invite', pushTitle: '{actor.displayName} invited you to join a home', pushBody: "You've been invited to {home.name} as a household member." },
  { name: 'home_invite_accepted', pushTitle: '{actor.displayName} joined your home', pushBody: '{actor.displayName} accepted your invitation to {home.name}.' },
  { name: 'task_assigned', pushTitle: '{actor.displayName} assigned you a task', pushBody: '{task.title}' },
  { name: 'task_completed', pushTitle: '{actor.displayName} completed a task', pushBody: '{task.title}' },
  { name: 'bid_received', pushTitle: 'New bid on "{gig.title}"', pushBody: '{actor.displayName} placed a bid on your gig.' },
  { name: 'first_bid_received', pushTitle: 'Your first response! 🎉', pushBody: "{actor.displayName} wants to help with '{gig.title}'" },
  { name: 'bid_accepted', pushTitle: 'Your bid was accepted!', pushBody: 'Your bid on "{gig.title}" was accepted. You can start a chat to coordinate.' },
  { name: 'bid_rejected', pushTitle: 'Your bid was not selected', pushBody: 'Your bid on "{gig.title}" was declined.' },
  { name: 'bid_withdrawn', pushTitle: '{actor.displayName} withdrew their bid', pushBody: 'A bid on "{gig.title}" was withdrawn.' },
  { name: 'address_revealed', pushTitle: 'Address shared with you', pushBody: 'The seller shared their pickup address for "{listing.title}".' },
  { name: 'gig_started', pushTitle: 'Gig started: {gig.title}', pushBody: '{actor.displayName} has started your gig.' },
  { name: 'gig_completed', pushTitle: 'Gig completed: {gig.title}', pushBody: '{actor.displayName} marked the gig as completed.' },
  { name: 'gig_confirmed', pushTitle: 'Gig completion confirmed', pushBody: 'Your gig "{gig.title}" was confirmed complete.' },
  { name: 'payment_auth_failed', pushTitle: 'Payment failed for "{gig.title}"', pushBody: 'Please update your payment method to continue.' },
  { name: 'payment_captured', pushTitle: 'Payment captured', pushBody: '{amount} captured for "{gig.title}".' },
  { name: 'transfer_completed', pushTitle: 'Transfer completed', pushBody: '{amount} for "{gig.title}" has been transferred.' },
  { name: 'dispute_created', pushTitle: 'Dispute opened on "{gig.title}"', pushBody: 'A dispute was opened on your gig.' },
  { name: 'dispute_resolved', pushTitle: 'Dispute resolved on "{gig.title}"', pushBody: 'The dispute on your gig has been resolved.' },
  { name: 'gig_auto_cancelled', pushTitle: 'Gig auto-cancelled: "{gig.title}"', pushBody: '{reason}' },
  { name: 'setup_failed', pushTitle: 'Setup failed for "{gig.title}"', pushBody: 'We could not finish setting up your gig.' },
  { name: 'connection_request', pushTitle: 'New connection request', pushBody: '{actor.displayName} wants to connect with you.' },
  { name: 'connection_accepted', pushTitle: 'Connection accepted', pushBody: '{actor.displayName} accepted your connection request.' },
  { name: 'residency_claim', pushTitle: '{actor.displayName} asked to join your home', pushBody: 'They say they live at {home.name}.' },
  { name: 'residency_approved', pushTitle: 'Residency approved at {home.name}', pushBody: 'Your residency claim was approved.' },
  { name: 'residency_rejected', pushTitle: 'Residency claim not approved', pushBody: '{reason}' },
  { name: 'ownership_verification_needed', pushTitle: 'Verify ownership of {home.name}', pushBody: 'Provide a proof document to continue.' },
  { name: 'ownership_claim_approved', pushTitle: 'Home verification approved', pushBody: 'Your home verification request was approved.' },
  { name: 'ownership_claim_rejected', pushTitle: 'Home verification not approved', pushBody: '{reason}' },
  { name: 'ownership_claim_needs_more_info', pushTitle: 'Pantopus needs one more thing', pushBody: 'For {home.name}: {reason}' },
  { name: 'new_ownership_claim', pushTitle: 'New ownership claim', pushBody: 'Someone submitted an ownership claim for {home.name}.' },
  { name: 'ownership_dispute', pushTitle: 'Ownership dispute', pushBody: 'Someone filed ownership documents that dispute who owns {home.name}. Pantopus will review them.' },
  { name: 'mail_delivered', pushTitle: 'Mail delivered', pushBody: 'New mail at {mailbox.id}.' },
  { name: 'density_milestone', pushTitle: 'Milestone near you', pushBody: '{message}' },
  { name: 'household_access_request', pushTitle: 'Household access request', pushBody: '{actor.displayName} requested access to your home.' },
  { name: 'household_access_request_rejected', pushTitle: 'Household request not approved', pushBody: 'Your request for {home.name} was not approved.' },
  { name: 'home_member_removed', pushTitle: 'Removed from a household', pushBody: "You're no longer a member of {home.name} on Pantopus." },
  { name: 'home_access_end', pushTitle: 'Your access to {home.name} has a last day', pushBody: '{message}' },
  { name: 'business_verification_approved', pushTitle: 'Your business is verified', pushBody: '{business.displayName} is now verified on Pantopus.' },
  { name: 'business_verification_rejected', pushTitle: 'Verification document not accepted', pushBody: '{reason}' },
  { name: 'nonprofit_verified', pushTitle: 'Your nonprofit is verified', pushBody: 'We checked its 501(c)(3) status.' },
];

for (const tpl of PERSONAL_TEMPLATES) {
  registerTemplate({ ...tpl, context: 'personal', type: tpl.name });
}

const AUDIENCE_TEMPLATES = [
  { name: 'persona_follow', pushTitle: 'New follower', pushBody: '{fan.displayName} joined your Beacon.' },
  { name: 'persona_follow_request', pushTitle: 'Review a new audience request', pushBody: '{fan.displayName} wants to join your Beacon.' },
  { name: 'persona_follow_approved', pushTitle: 'Beacon request approved', pushBody: '{persona.displayName} approved your request.' },
  { name: 'persona_broadcast', pushTitle: 'Beacon update', pushBody: 'A Beacon shared an update.' },
  // P1.12 — DM lifecycle. Notifications consume the audience-side
  // identity allowlist only (fan.handle, persona.displayName, etc.);
  // never the personal-side display name or user_id of either party.
  {
    name: 'persona_dm_received_creator',
    pushTitle: 'New message from {fan.handle}',
    pushBody: '{message}',
    title: 'New message from {fan.handle}',
    body: '{message}',
    link: '/app/audience/inbox/{membership.id}',
  },
  {
    name: 'persona_dm_reply_fan',
    pushTitle: '{persona.displayName} replied',
    pushBody: '{message}',
    title: '{persona.displayName} replied',
    body: '{message}',
    link: '/app/audience/membership/{persona.id}/inbox',
  },
  {
    name: 'persona_member_joined',
    pushTitle: 'New {membership.tierName}: {fan.handle}',
    pushBody: 'Welcome them in your dashboard',
    title: '{fan.handle} joined as {membership.tierName}',
    link: '/app/audience/fans/{membership.id}',
  },
];

for (const tpl of AUDIENCE_TEMPLATES) {
  registerTemplate({ ...tpl, context: 'audience', type: tpl.name });
}

// P1.12 — platform-context billing notifications. Carry no identity
// of either side; only billing primitives (periodEnd, amount, etc.).
const PLATFORM_TEMPLATES = [
  {
    name: 'persona_subscription_canceled',
    pushTitle: 'Your subscription was canceled',
    pushBody: 'You can keep your access until {periodEnd}',
    title: 'Subscription canceled',
    body: 'Your access continues until {periodEnd}.',
  },
  {
    name: 'persona_payment_failed',
    pushTitle: 'Payment failed',
    pushBody: 'Update your payment method to keep your subscription',
  },
];

for (const tpl of PLATFORM_TEMPLATES) {
  registerTemplate({ ...tpl, context: 'platform', type: tpl.name });
}

// Socket.IO references — set by chatSocketio.js after connection
// The account every made-up-name post and reply is stored under (services/penName/owner.js, which this file can't
// require at load: it would close a require loop).
const PEN_NAME_SYSTEM_ACCOUNT_ID = '5ea1ed00-0000-4000-8000-000000000001';

let _io = null;
let _connectedUsers = null;

/**
 * Initialize notification service with Socket.IO references
 * so we can push notification:new events to connected users.
 */
function init(io, connectedUsers) {
  _io = io;
  _connectedUsers = connectedUsers;
}

function getUserSocketIds(userId) {
  const entry = _connectedUsers?.get(userId);
  if (!entry) return [];
  if (entry instanceof Set) return Array.from(entry);
  return [entry];
}

// In-app events deliberately ignore push preferences. Browser OS alerts must
// use this separate event, emitted only after the push eligibility checks.
function emitDesktopAlert(notification) {
  if (!_io || !_connectedUsers) return;
  for (const socketId of getUserSocketIds(notification.user_id)) {
    _io.to(socketId).emit('notification:alert', notification);
  }
}

/**
 * Check whether a user has push notifications enabled in their preferences.
 * Returns false if the preference row doesn't exist or push is disabled.
 */
// The account-level Push Notifications switch. An account with no
// MailPreferences row never changed it, so the column default (on) applies;
// only an explicit opt-out suppresses. A device can register its token through
// /api/auth/devices/register, which creates no row, and treating "no row" as
// "off" silenced every push for those accounts. A read error fails closed.
function pushSwitchOn(row) {
  return !row || row.push_notifications !== false;
}

async function isPushEnabled(userId) {
  try {
    const { data, error } = await supabaseAdmin
      .from('MailPreferences')
      .select('push_notifications')
      .eq('user_id', userId)
      .maybeSingle();
    return !error && pushSwitchOn(data);
  } catch {
    return false;
  }
}

// Notification types that map to each preference toggle: what the toggle's words on the settings pages say, nothing more.
// Types NOT in any set fall through to always-allowed (social, system, etc.). So does what needs the person whatever
// they turned off: money that failed or waits for them (GIG_NEEDS_PERSON), and who lives in or owns their home (an
// invitation, a request, a claim, a review, a vote). The push switch of the account still stops all of them.
const GIG_NEEDS_PERSON = new Set([
  'payment_auth_failed', 'payment_action_required', 'payment_setup_failed', 'payment_auth_expiring',
  'payout_failed', 'payout_reversed',
  // Somebody suggests ending a task under way, and an answer is waited for (services/gigEnding.js).
  'gig_ending',
  // A new time for a booked task: the old one stands until somebody answers (services/gigNewTime.js).
  'gig_new_time',
  'dispute_created', 'dispute_resolved', 'dispute_evidence_failed',
]);
const GIG_TYPES = new Set([
  // Bidding
  'bid_received', 'bid_accepted', 'bid_rejected', 'bid_withdrawn',
  'bid_on_standby', 'bid_reopened',
  'bid_countered', 'counter_accepted', 'counter_declined', 'counter_withdrawn', 'bid_reserved',
  'gig_offer', 'gig_request',
  // Gig lifecycle
  'gig_started', 'gig_completed', 'gig_confirmed',
  'gig_cancelled', 'gig_auto_cancelled', 'gig_reminder', 'gig_start_reminder',
  'task_accepted', 'worker_starting', 'worker_running_late', 'review_received',
  'gig_question', 'gig_question_answered', 'bid_task_changed', 'deal_talk',
  'no_show_reported', 'urgent_status_update',
  // P6 — saved-search alerts ("new task matches your saved search").
  'gig_saved_search_match',
  // P6 — poster moved an assigned gig's start time.
  'gig_rescheduled',
  // Change orders
  'change_order', 'change_order_approved', 'change_order_rejected',
  // Payments that went through
  'payment_captured', 'payment_released',
  'payout_sent', 'payout_onboarding_nudge', 'payment_completed',
  // Worker coordination
  'worker_cant_make_it',
  // Retention nudges
  'no_bid_gig_nudge',
]);
const HOME_TYPES = new Set([
  // Tasks
  'task_assigned', 'task_completed', 'task_repeat_stopped',
  'bill_reminder', 'home_update',
  // Home Record Watch (Wave 2b) — governed by the home-reminders toggle.
  'rate_watch',
  // The Home Money Check's yearly watch (services/propertyTaxWatch.js): the county values a home above similar homes, or above what they sold for.
  'property_tax_check',
  // A household letter another member deleted or dismissed (with Restore).
  'home_mail_removed',
]);
const MAIL_TYPES = new Set(['mail_summary']);

function prefFieldForType(type, contextType = null) {
  // A review of a business, told to its team, isn't a task of theirs: their Gig Updates switch says nothing about it.
  if (type === 'review_received' && contextType === 'business') return null;
  if (GIG_TYPES.has(type)) return 'gig_updates_enabled';
  if (HOME_TYPES.has(type)) return 'home_reminders_enabled';
  if (MAIL_TYPES.has(type)) return 'mail_summary_enabled';
  if (type === 'persona_broadcast') return 'beacon_push_enabled';
  return null;
}

/**
 * Check whether a specific notification type is enabled for the user
 * via granular UserNotificationPreferences toggles.
 * Returns true by default if no preferences row exists.
 */
async function isTypeEnabled(userId, type, contextType = null) {
  try {
    const prefField = prefFieldForType(type, contextType);

    // If not a categorized type, allow by default
    if (!prefField) return true;

    const { data, error } = await supabaseAdmin
      .from('UserNotificationPreferences')
      .select(prefField)
      .eq('user_id', userId)
      .maybeSingle();

    // A read failure cannot establish that a saved opt-out is absent.
    // Only transport uses this check; the in-app row already exists.
    if (error) return false;
    // Default to enabled if no row exists
    if (!data) return true;
    return data[prefField] !== false;
  } catch {
    return false;
  }
}

async function shouldSuppressAudienceNotification(userId, type, metadata) {
  if (!metadata?.persona_id) return false;
  try {
    const personaBlockService = require('./personaBlockService');
    const isBlocked = await personaBlockService.isFanBlockedFromPersona(
      metadata.persona_id, userId,
    );
    if (isBlocked) {
      logger.info('notification.suppressed_blocked', {
        userId, type, personaId: metadata.persona_id,
      });
      return true;
    }
  } catch (err) {
    // Suppression is a defense-in-depth check; an error reading the
    // block table should not block the notification entirely because
    // route/service gates already prevent new blocked-fan actions.
    logger.warn('notification.block_check_failed', {
      userId, type, personaId: metadata.persona_id, error: err.message,
    });
  }
  return false;
}

async function publishStoredNotification(data) {
  const userId = data.user_id;
  // Stored references remain subject to current access on every inbox read.
  // A quote the recipient cannot read must not leave through a live channel.
  if (!(await readableNotifications([data])).length) return false;

  // Push updated badge counts to the user in real-time
  badgeService.emitBadgeUpdate(userId);

  // Push the notification itself so frontends can prepend it instantly
  if (_io && _connectedUsers) {
    const socketIds = getUserSocketIds(userId);
    for (const socketId of socketIds) {
      _io.to(socketId).emit('notification:new', data);
    }
  }

  return true;
}

/**
 * Create a notification for a user.
 * @param {Object} opts
 * @param {string} opts.userId - recipient user ID
 * @param {string} opts.type - notification type (see migration for types)
 * @param {string} opts.title - short title
 * @param {string} [opts.body] - longer description
 * @param {string} [opts.icon] - emoji icon
 * @param {string} [opts.link] - in-app link to navigate to
 * @param {Object} [opts.metadata] - extra data (home_id, gig_id, etc.)
 * @param {string} [opts.idempotencyKey] - stable event identity; existing notices are never re-emitted
 * @param {string|null} [opts.notAfter] - an ISO time after which it isn't stored any more
 * @param {boolean} [opts.orThrow] - throw when the notice couldn't be saved, for a caller that tries again
 * @param {boolean} [opts.sendPush] - false leaves transport to the caller's durable quiet-hours queue
 * @param {string} [opts.id] - the row's id, for a caller whose link or metadata names it (assistant nudges)
 * @param {string} [opts.contextType] - 'personal' or 'business' (Identity Firewall)
 * @param {string} [opts.contextId] - business_user_id when contextType='business'
 * @param {string} [opts.context] - 'personal' | 'audience' | 'platform'
 *   (P0.6 Notification firewall — defaults to 'personal'; every existing
 *   notifyX is personal-side and Phase 1 audience-side notifications must
 *   pass `context: 'audience'` explicitly).
 * @param {{title: string, body?: string}} [opts.pushText] - what the phone and browser alert say when it is more
 *   than the stored row may keep: content read for this recipient now (homeTaskPushText). The bell row keeps title/body.
 * @returns {Promise<Object|null>} notification or null on error
 */
async function createNotification({ id, userId: addressedTo, type, title, body, icon, link, metadata, contextType, contextId, context, idempotencyKey, notAfter = null, sendPush = true, pushText = null, orThrow = false }) {
  // A notice to the account a made-up-name post or reply is stored under goes to the person who wrote it, or to
  // nobody (services/penName/notices.js). Lazy-required: this file is loaded everywhere.
  // eslint-disable-next-line global-require
  const penNameNotices = addressedTo === PEN_NAME_SYSTEM_ACCOUNT_ID ? require('./penName/notices') : null;
  const userId = penNameNotices ? await penNameNotices.recipientFor({ type, metadata }) : addressedTo;
  if (penNameNotices && !userId) return null;
  if (!userId || !type || !title) {
    logger.warn('createNotification called with missing required fields', { userId, type, title });
    return null;
  }
  const resolvedContext = NOTIFICATION_CONTEXTS.has(context) ? context : 'personal';
  // Launch cuts: a notification that only a hidden feature produces is not sent.
  if (isLaunchNotificationHidden(type, resolvedContext)) return null;

  // P1.14 — audience-context notifications are suppressed when the
  // recipient is currently blocked from the originating persona. Per
  // audience-profile §9 + §6.2: a blocked fan must not receive a
  // "@personahandle replied to your message" push the moment they
  // get blocked. Lazy-required to avoid a circular dependency
  // (personaBlockService imports the lifecycle service which has
  // shared utilities; notificationService is loaded everywhere).
  if (resolvedContext === 'audience' && metadata?.persona_id) {
    if (await shouldSuppressAudienceNotification(userId, type, metadata)) return null;
  }

  // Asked last, right where it is stored: whoever was held up too long doesn't store it any more.
  if (notAfter && Date.now() > Date.parse(notAfter)) return null;

  try {
    const { data, error } = await supabaseAdmin
      .from('Notification')
      .insert({
        ...(id ? { id } : {}),
        user_id: userId,
        type,
        title,
        body: body || null,
        icon: icon || '🔔',
        link: link || null,
        metadata: metadata || {},
        context_type: contextType || 'personal',
        context_id: contextId || null,
        context: resolvedContext,
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      })
      .select()
      .single();

    if (error) {
      // The existing unique index is the concurrency boundary. A retry must
      // preserve read state and cannot repeat badge, socket or push emission.
      if (idempotencyKey && error.code === '23505') return null;
      if (orThrow) throw new Error(error.message);
      logger.error('Failed to create notification', { error: error.message, userId, type });
      return null;
    }

    if (!(await publishStoredNotification(data))) return null;

    // Send push notification only if:
    // 1. User has global push enabled (MailPreferences.push_notifications)
    // 2. User hasn't disabled this specific notification type (UserNotificationPreferences)
    if (sendPush) Promise.all([isPushEnabled(userId), isTypeEnabled(userId, type, contextType)])
      .then(async ([pushEnabled, typeEnabled]) => {
        if (!pushEnabled || !typeEnabled) return;
        if (!(await readableNotifications([data])).length) return;
        const alert = pushText?.title ? { ...data, title: pushText.title, body: pushText.body ?? data.body } : data;
        emitDesktopAlert(alert);
        return pushService.sendToUser(userId, {
          title: alert.title,
          body: alert.body || '',
          // recipient_user_id: the apps show and route a push only for the account it was sent to (Android's
          // chat channel, which every *_message type uses, drops one without it).
          data: { notificationId: data.id, type, link: link || null, ...(metadata || {}), recipient_user_id: userId },
        });
      })
      .catch((err) => {
        logger.warn('Push delivery failed (non-blocking)', { error: err.message, userId });
      });

    return data;
  } catch (err) {
    logger.error('Notification creation error', { error: err.message, userId, type });
    if (orThrow) throw err;
    return null;
  }
}

/**
 * Create notifications for multiple users at once.
 */
async function createBulkNotifications(notifications, { sendPush = true } = {}) {
  try {
    const rows = [];
    for (const n of notifications) {
      const resolvedContext = NOTIFICATION_CONTEXTS.has(n.context) ? n.context : 'personal';
      // The account made-up-name rows are stored under reads nothing: a bulk notice never goes to it.
      if (n.userId === PEN_NAME_SYSTEM_ACCOUNT_ID) continue;
      // Launch cuts: a notification that only a hidden feature produces is not sent.
      if (isLaunchNotificationHidden(n.type, resolvedContext)) continue;
      if (resolvedContext === 'audience'
          && await shouldSuppressAudienceNotification(n.userId, n.type, n.metadata || {})) {
        continue;
      }
      rows.push({
        user_id: n.userId,
        type: n.type,
        title: n.title,
        body: n.body || null,
        icon: n.icon || '🔔',
        link: n.link || null,
        metadata: n.metadata || {},
        context_type: n.contextType || 'personal',
        context_id: n.contextId || null,
        // P0.6: every row is tagged with the new firewall context. Existing
        // notifyX call sites are personal-side and inherit the default.
        context: resolvedContext,
      });
    }

    if (rows.length === 0) return [];

    const { data, error } = await supabaseAdmin
      .from('Notification')
      .insert(rows)
      .select();

    if (error) {
      logger.error('Failed to create bulk notifications', { error: error.message });
      return [];
    }

    const readable = await readableNotifications(data || []);

    // Push updated badge counts to all affected users
    const uniqueUserIds = [...new Set(readable.map((n) => n.user_id))];
    badgeService.emitBadgeUpdateToMany(uniqueUserIds);

    // Push each notification to its recipient if they're connected
    if (_io && _connectedUsers) {
      for (const notif of readable) {
        const socketIds = getUserSocketIds(notif.user_id);
        for (const socketId of socketIds) {
          _io.to(socketId).emit('notification:new', notif);
        }
      }
    }

    // Send push notifications to all affected users' devices (respecting preferences).
    // Batch preference lookups in chunks of 100 and dispatch with bounded concurrency
    // instead of firing 3*N individual DB queries and unbounded parallel pushes.
    if (sendPush && readable.length > 0) {
      const CHUNK_SIZE = 100;
      const PUSH_CONCURRENCY = 25;
      (async () => {
        const pushEnabledByUser = new Map();
        const typePrefsByUser = new Map();
        const neededPrefFields = new Set(readable.map((n) => prefFieldForType(n.type, n.context_type)).filter(Boolean));
        const typePrefSelect = ['user_id', ...neededPrefFields].join(', ');

        for (let i = 0; i < uniqueUserIds.length; i += CHUNK_SIZE) {
          const idChunk = uniqueUserIds.slice(i, i + CHUNK_SIZE);
          const [mailRes, typeRes] = await Promise.all([
            supabaseAdmin
              .from('MailPreferences')
              .select('user_id, push_notifications')
              .in('user_id', idChunk),
            neededPrefFields.size > 0
              ? supabaseAdmin
                .from('UserNotificationPreferences')
                .select(typePrefSelect)
                .in('user_id', idChunk)
              : Promise.resolve({ data: [], error: null }),
          ]);

          if (mailRes.error) {
            // Fail closed on read failure so opted-out users are never pushed.
            for (const uid of idChunk) pushEnabledByUser.set(String(uid), false);
          } else {
            const rowByUser = new Map((mailRes.data || []).map((r) => [String(r.user_id), r]));
            for (const uid of idChunk) pushEnabledByUser.set(String(uid), pushSwitchOn(rowByUser.get(String(uid))));
          }

          if (neededPrefFields.size > 0) {
            if (typeRes.error) {
              for (const uid of idChunk) typePrefsByUser.set(String(uid), null);
            } else {
              const rowByUser = new Map((typeRes.data || []).map((r) => [String(r.user_id), r]));
              for (const uid of idChunk) typePrefsByUser.set(String(uid), rowByUser.get(String(uid)) || {});
            }
          }
        }

        const eligible = readable.filter((notif) => {
          const uid = String(notif.user_id);
          if (!pushEnabledByUser.get(uid)) return false;
          const prefField = prefFieldForType(notif.type, notif.context_type);
          if (!prefField) return true;
          const prefRow = typePrefsByUser.get(uid);
          if (prefRow === null) return false; // fail closed on read error
          return !prefRow || prefRow[prefField] !== false;
        });

        // PUSH_CONCURRENCY at a time; a push that waits on Apple or Google holds back its own slot only.
        await runLimited(eligible, PUSH_CONCURRENCY, async (notif) => {
          try {
            // The last pushes leave seconds after the inbox check above, so a post-linked notice is checked again
            // right before it leaves (docs/product/pulse-build/02-contract.md §5); one with no post reads nothing.
            if (!(await readableNotifications([notif])).length) return;
            emitDesktopAlert(notif);
            await pushService.sendToUser(notif.user_id, {
              title: notif.title,
              body: notif.body || '',
              data: {
                notificationId: notif.id,
                type: notif.type,
                link: notif.link || null,
                ...(notif.metadata || {}),
                recipient_user_id: notif.user_id,
              },
            });
          } catch (err) {
            logger.warn('Bulk push delivery failed (non-blocking)', { error: err.message });
          }
        });
      })().catch((err) => {
        logger.warn('Bulk push delivery batch failed (non-blocking)', { error: err.message });
      });
    }

    return readable;
  } catch (err) {
    logger.error('Bulk notification error', { error: err.message });
    return [];
  }
}

// ============================================================
//  CONVENIENCE METHODS — specific notification types
// ============================================================

/**
 * Notify a user they've been invited to a home. An invitation emailed before the person had an account passes
 * an idempotencyKey (one notice per invitation) and no push (homeInvitationService.deliverEmailInvitations).
 */
async function notifyHomeInvite({ inviteeUserId, inviterName, homeName, homeId, inviteToken, idempotencyKey, sendPush = true }) {
  return createNotification({
    userId: inviteeUserId,
    type: 'home_invite',
    title: `${inviterName} invited you to join a home`,
    body: `You've been invited to ${homeName} as a household member.`,
    icon: '🏠',
    link: `/invite/${inviteToken}`,
    metadata: { home_id: homeId, inviter_name: inviterName },
    ...(idempotencyKey ? { idempotencyKey } : {}),
    sendPush,
  });
}

/**
 * Notify the inviter that their invite was accepted.
 */
async function notifyHomeInviteAccepted({ inviterUserId, accepterId, accepterName, homeName, homeId }) {
  return createNotification({
    userId: inviterUserId,
    type: 'home_invite_accepted',
    title: `${accepterName} joined your home`,
    // A home without a name of its own arrives as "A home": the title says which home already.
    body: `${accepterName} accepted your invitation${homeName && homeName !== 'A home' ? ` to ${homeName}` : ''}.`,
    icon: '🎉',
    link: `/app/homes/${homeId}/dashboard?tab=members`,
    metadata: { home_id: homeId, accepter_name: accepterName, ...(accepterId ? { accepter_id: accepterId } : {}) },
  });
}

/**
 * Notify a user that a task was assigned to them.
 */
async function notifyTaskAssigned({ assigneeUserId, assignerName, taskTitle, homeId, taskId }) {
  return createNotification({
    userId: assigneeUserId,
    type: 'task_assigned',
    title: `${assignerName} assigned you a task`,
    body: taskTitle,
    icon: '📋',
    link: `/app/homes/${homeId}/dashboard?tab=tasks`,
    metadata: { home_id: homeId, task_id: taskId },
  });
}

/**
 * What a Home task notice's phone notification says: who acted, as the Home names its members, and the task's title as
 * `recipientId` may read it now ("Sam R. completed a task" / "Test for radon"). The founder chose on November 5 that
 * notifications show their content, as other apps do, and the phone hides it while locked (iOS Show Previews, Android's
 * sensitive-content setting). The bell row stays generic: it outlives the recipient's access to the Home, and only an
 * authorized task read shows a task. Null when the task can't be read for them now; the push then says what the bell says.
 */
async function homeTaskPushText({ homeId, taskId, recipientId, actorId, action }) {
  try {
    const { records } = await require('./homeRecordService').list({ homeId, actorId: recipientId, kind: 'task', recordId: taskId });
    const task = String(records[0]?.title || '').trim();
    if (!task) return null;
    const name = actorId ? await lookAs(recipientId, async () => (await require('../utils/identityProfiles').localDisplayNames([actorId])).get(String(actorId))) : null;
    return { title: `${name || 'A household member'} ${action}`, body: task };
  } catch {
    return null;
  }
}

/**
 * Task notices in the person's own list say who and which task, read for them now: the stored rows stay generic, so
 * nothing about a task outlives somebody's place in the home. At most `limit` tasks a page; a task they can't read any
 * more, and every row on a failed read, keeps the generic words.
 */
async function withHomeTaskWords(rows, userId, limit = 8) {
  const named = (rows || []).filter((row) => ['task_assigned', 'task_completed'].includes(row.type)
    && row.metadata?.home_id && row.metadata?.task_id).slice(0, limit);
  if (!named.length) return rows;
  const words = new Map();
  try {
    const events = named.map((row) => row.metadata.assignment_event_id).filter(Boolean);
    const { data: assigned } = events.length
      ? await supabaseAdmin.from('HomeTaskAssignmentDelivery').select('id, actor_id').in('id', events) : { data: [] };
    const byWhom = new Map((assigned || []).map((row) => [String(row.id), row.actor_id]));
    await Promise.all(named.map(async (row) => {
      const text = await homeTaskPushText({ homeId: row.metadata.home_id, taskId: row.metadata.task_id, recipientId: userId,
        actorId: row.type === 'task_assigned' ? byWhom.get(String(row.metadata.assignment_event_id)) : row.metadata.completed_by,
        action: row.type === 'task_assigned' ? 'assigned you a task' : 'completed a task' });
      if (text) words.set(row.id, text);
    }));
  } catch (error) {
    logger.warn('Task notices kept their generic words', { userId, error: error.message });
  }
  return rows.map((row) => (words.has(row.id) ? { ...row, ...words.get(row.id) } : row));
}

/**
 * Notify the task creator that someone else completed it.
 */
async function notifyTaskCompleted({ creatorUserId, homeId, taskId, completedAt, completedById = null }) {
  if (!creatorUserId || !homeId || !taskId || !completedAt || !Number.isFinite(Date.parse(completedAt))) return null;
  return createNotification({
    userId: creatorUserId,
    type: 'task_completed',
    title: 'A Home task was completed',
    icon: '✅',
    link: `/app/homes/${homeId}/dashboard?tab=tasks`,
    metadata: { home_id: homeId, task_id: taskId, ...(completedById ? { completed_by: completedById } : {}) },
    idempotencyKey: `home-task-completed:${taskId}:${completedAt}`,
    pushText: await homeTaskPushText({ homeId, taskId, recipientId: creatorUserId, actorId: completedById, action: 'completed a task' }),
  });
}

/**
 * Notify the gig owner that they received a bid.
 */
async function notifyBidReceived({ gigOwnerId, bidderName, gigTitle, gigId, isFirstBid, idempotencyKey = null }) {
  const title = isFirstBid
    ? 'Your first response! 🎉'
    : `New bid on "${gigTitle}"`;
  const body = isFirstBid
    ? `${bidderName} wants to help with '${gigTitle}'`
    : `${bidderName} placed a bid on your gig.`;

  return require('./gigSides').tellPoster({ id: gigId, user_id: gigOwnerId }, {
    type: isFirstBid ? 'first_bid_received' : 'bid_received',
    title,
    body,
    icon: isFirstBid ? '🎉' : '💰',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId, bidder_name: bidderName, is_first_bid: !!isFirstBid },
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

/**
 * Notify the bidder that their bid was accepted.
 */
async function notifyBidAccepted({ bidderId, gigTitle, gigId, gigOwnerId, address }) {
  return createNotification({
    userId: bidderId,
    type: 'bid_accepted',
    title: `Your bid was accepted!`,
    body: address
      ? `Your bid on "${gigTitle}" was accepted. Open the gig to view the unlocked address.`
      : `Your bid on "${gigTitle}" was accepted. You can start a chat to coordinate.`,
    icon: '🎉',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId, address_unlocked: !!address },
  });
}

/**
 * Notify the bidder that their bid was rejected.
 */
async function notifyBidRejected({ bidderId, gigTitle, gigId }) {
  return createNotification({
    userId: bidderId,
    type: 'bid_rejected',
    title: 'Your bid was not selected',
    body: `Your bid on "${gigTitle}" was declined.`,
    icon: '😔',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId },
  });
}

/**
 * Notify a buyer that the listing seller shared their pickup address.
 */
async function notifyAddressRevealed({ granteeUserId, listingId, listingTitle }) {
  return createNotification({
    userId: granteeUserId,
    type: 'address_revealed',
    title: 'Address shared with you',
    body: `The seller shared their pickup address for "${listingTitle}".`,
    icon: '📍',
    link: `/marketplace/${listingId}`,
    metadata: { listing_id: listingId },
  });
}

/**
 * Notify the gig poster that a bidder withdrew their bid.
 */
async function notifyBidWithdrawn({ gigOwnerId, bidderName, gigTitle, gigId }) {
  return createNotification({
    userId: gigOwnerId,
    type: 'bid_withdrawn',
    title: `Bid withdrawn on "${gigTitle}"`,
    body: `${bidderName} withdrew their bid.`,
    icon: '↩️',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId },
  });
}

/**
 * Notify the gig poster that the worker started.
 */
async function notifyGigStarted({ gigOwnerId, workerName, gigTitle, gigId }) {
  return createNotification({
    userId: gigOwnerId,
    type: 'gig_started',
    title: `Work started on "${gigTitle}"`,
    body: `${workerName} has started working on your gig.`,
    icon: '🚀',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId },
  });
}

/**
 * Notify the gig poster that the worker marked it complete.
 */
async function notifyGigCompleted({ gigOwnerId, workerName, gigTitle, gigId }) {
  return createNotification({
    userId: gigOwnerId,
    type: 'gig_completed',
    title: `"${gigTitle}" marked as completed`,
    body: `${workerName} marked the gig as done. Please review and confirm completion.`,
    icon: '✅',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId },
  });
}

/**
 * Notify the worker that the gig owner confirmed completion.
 */
async function notifyGigConfirmed({ workerId, gigTitle, gigId }) {
  return createNotification({
    userId: workerId,
    type: 'gig_confirmed',
    title: `Gig "${gigTitle}" confirmed!`,
    body: 'The gig owner confirmed your work is complete. Great job!',
    icon: '🎉',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId },
  });
}

// ============================================================
//  PAYMENT NOTIFICATION HELPERS
// ============================================================

/**
 * Notify user that off-session payment authorization failed (SCA required).
 */
async function notifyPaymentAuthFailed({ userId, gigId, gigTitle }) {
  return createNotification({
    userId,
    type: 'payment_auth_failed',
    title: 'Payment authorization failed',
    body: `Your payment for "${gigTitle || 'a gig'}" requires your attention. Please update your payment to keep your booking.`,
    icon: '⚠️',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId },
  });
}

/**
 * Notify user that payment was captured (funds held). `about`: what it was for (services/paymentSubject.js).
 */
async function notifyPaymentCaptured({ userId, about, amount }) {
  if (!userId) return null; // paid by a guest: no account to notify
  const amountFormatted = amount ? `$${(amount / 100).toFixed(2)}` : '';
  return createNotification({
    userId,
    type: 'payment_captured',
    title: `Payment captured${amountFormatted ? ': ' + amountFormatted : ''}`,
    body: `Payment for ${about.words} has been captured. Provider payout will follow after the review period.`,
    icon: '💳',
    link: about.link,
    metadata: { ...about.ids, amount },
  });
}

/**
 * Notify provider that transfer (payout) was completed.
 */
async function notifyTransferCompleted({ userId, gigId, gigTitle, amount }) {
  const amountFormatted = amount ? `$${(amount / 100).toFixed(2)}` : '';
  return createNotification({
    userId,
    type: 'payout_sent',
    title: `Payout complete${amountFormatted ? ': ' + amountFormatted : ''}`,
    body: `Your payout for "${gigTitle || 'a gig'}" has been sent to your bank account.`,
    icon: '💰',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId, amount },
  });
}

/**
 * Notify user about a dispute on their payment. `about`: what it was for (services/paymentSubject.js). Whoever was paid
 * for anything but a task opens their wallet. A guest who paid has no account, so there is nobody to notify.
 */
async function notifyDisputeCreated({ userId, about, role, walletLink = '/app/wallet', idempotencyKey }) {
  if (!userId) return null;
  const isProvider = role === 'provider';
  const { words: subject, link, ids } = about;
  return createNotification({
    userId,
    type: 'dispute_created',
    title: 'Payment dispute opened',
    body: isProvider
      ? `A dispute has been filed for ${subject}. Funds are frozen while we investigate.`
      : `Your payment for ${subject} is under dispute. We'll keep you updated.`,
    icon: '⚖️',
    link: isProvider && !ids.gig_id ? walletLink : link,
    metadata: { ...ids, role },
    idempotencyKey,
  });
}

/**
 * Notify user about a dispute resolution.
 */
async function notifyDisputeResolved({
  userId, about, won, isProvider, owedCents = 0, collectedCents = 0, unpaid = null, walletLink = '/app/wallet', idempotencyKey,
}) {
  if (!userId) return null; // paid by a guest: no account to notify
  const { words: subject, link, ids } = about;
  // A lost dispute the payee's wallet couldn't cover: they owe the rest, paid from their next earnings.
  const owed = !won && isProvider && owedCents > 0 ? `$${(owedCents / 100).toFixed(2)}` : null;
  // `unpaid`: the payment's id, when it was won after it was lost and the payee's share did not come back with that.
  const taken = collectedCents > 0 ? `$${(collectedCents / 100).toFixed(2)} came out of your wallet and ` : '';
  return createNotification({
    userId,
    type: 'dispute_resolved',
    title: won ? 'Dispute resolved in your favor' : 'Dispute resolved',
    body: won && unpaid
      ? `The payer's bank decided for you about ${subject}. ${DISPUTE_UNPAID}`
      : won
      ? `The dispute for ${subject} was resolved in your favor.`
      : owed
        ? `The payer's bank kept the money for ${subject}. ${taken}${owed} is still owed; it comes out of your next `
          + 'earnings, and withdrawals wait until it is paid.'
        : `The dispute for ${subject} has been resolved. Funds have been adjusted.`,
    icon: won ? '✅' : '📋',
    link: isProvider && !ids.gig_id ? walletLink : link,
    metadata: { ...ids, won, ...(won && unpaid ? { unpaid_payment_id: unpaid } : {}) },
    idempotencyKey,
  });
}

const DISPUTE_UNPAID = "You don't have the money for it back yet: Pantopus has to look at it.";
/**
 * The payee has their money back after a dispute that was won late (disputeDesk.givenBack): the line that said "not yet" says so now, and they
 * hear of it once (`key`). `inWallet`: all of it is in their wallet.
 */
async function notifyDisputePaidBack({ paymentId, cents, inWallet, key }) {
  const { data: lines, error } = await supabaseAdmin.from('Notification').select('id, user_id, body, link, metadata')
    .eq('type', 'dispute_resolved').eq('metadata->>unpaid_payment_id', paymentId).order('created_at', { ascending: false }).limit(20);
  if (error) throw new Error(`Dispute notice read failed: ${error.message}`);
  if (!lines?.length) return null;
  const now = `$${(cents / 100).toFixed(2)} ${inWallet ? 'is back in your wallet.' : 'was given back to you.'}`;
  for (const line of lines.filter((one) => one.body?.includes(DISPUTE_UNPAID))) {
    // eslint-disable-next-line no-await-in-loop -- one or two lines
    const { error: saveError } = await supabaseAdmin.from('Notification').update({ body: line.body.replace(DISPUTE_UNPAID, now) }).eq('id', line.id);
    if (saveError) throw new Error(`Dispute notice update failed: ${saveError.message}`);
  }
  const [{ user_id: userId, body, link, metadata }] = lines;
  const { unpaid_payment_id: _paid, ...rest } = metadata;
  return createNotification({ userId, type: 'dispute_resolved', title: 'You have your money back', body: body.replace(DISPUTE_UNPAID, now), icon: '✅', link, metadata: rest, idempotencyKey: `dispute_paid_back:${key}` });
}

/**
 * Notify user that a gig was auto-cancelled due to payment failure.
 */
async function notifyGigAutoCancelled({ userId, gigId, gigTitle, reason }) {
  return createNotification({
    userId,
    type: 'gig_auto_cancelled',
    title: `"${gigTitle || 'Your gig'}" was auto-cancelled`,
    body: reason || 'This gig was cancelled due to a payment issue.',
    icon: '🚫',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId, reason: reason || 'payment_failed' },
  });
}

/**
 * Notify user that their card setup failed.
 */
async function notifySetupFailed({ userId, gigId, gigTitle }) {
  return createNotification({
    userId,
    type: 'payment_setup_failed',
    title: 'Card setup failed',
    body: `We couldn't save your card for "${gigTitle || 'a gig'}". Please try again with a different payment method.`,
    icon: '❌',
    link: `/gigs/${gigId}`,
    metadata: { gig_id: gigId },
  });
}

// ============================================================
//  CONNECTION / RELATIONSHIP NOTIFICATION HELPERS
// ============================================================

/**
 * Notify a user they received a connection request.
 */
async function notifyConnectionRequest({ addresseeUserId, requesterName, requesterId }) {
  return createNotification({
    userId: addresseeUserId,
    type: 'connection_request',
    title: `${requesterName} wants to connect with you`,
    icon: '🤝',
    link: '/app/connections?tab=requests',
    metadata: { requester_id: requesterId },
  });
}

/**
 * Where an "accepted your connection request" notice opens: the accepter's profile, or the requester's Connections
 * when that profile won't open for them (its owner chose "Only you", or "Who can find you: Nobody"). Decided by the
 * profile's own rule (routes/users.js canAccessPublicUserProfile), so the tap never lands on "This profile is
 * private"; Connections lists the accepter with a Message button. A failed read opens Connections too.
 */
async function connectionAcceptedLink(requesterUserId, accepterId) {
  const connections = '/app/connections';
  try {
    const { data, error } = await supabaseAdmin
      .from('User')
      .select('profile_visibility')
      .eq('id', accepterId)
      .maybeSingle();
    if (error || !data) return connections;
    // Lazy-required: routes/users.js loads this file.
    // eslint-disable-next-line global-require
    const { canAccessPublicUserProfile } = require('../routes/users').profileReads;
    const opens = await canAccessPublicUserProfile(requesterUserId, accepterId, data.profile_visibility || 'public');
    // By id: a username may be one the server made up (part of an email address), and it can change.
    return opens ? `/${accepterId}` : connections;
  } catch (err) {
    logger.warn('Connection accepted link: profile access unreadable', { error: err.message });
    return connections;
  }
}

/**
 * Notify a user their connection request was accepted. Never throws: callers don't wait on it.
 */
async function notifyConnectionAccepted({ requesterUserId, accepterName, accepterId, relationshipId = null }) {
  try {
    return await createNotification({
      userId: requesterUserId,
      type: 'connection_accepted',
      title: `${accepterName} accepted your connection request`,
      icon: '🤝',
      link: await connectionAcceptedLink(requesterUserId, accepterId),
      metadata: { ...(relationshipId ? { relationship_id: relationshipId } : {}), user_id: accepterId },
    });
  } catch (err) {
    logger.error('Connection accepted notice failed', { error: err.message });
    return null;
  }
}

/**
 * Notify a Beacon owner when someone follows or requests access.
 */
async function notifyPersonaFollow({
  ownerUserId,
  fanDisplayName,
  fanHandle,
  membershipId,
  personaId,
  personaHandle,
  personaDisplayName,
  followId,
  followStatus,
}) {
  const isPending = followStatus === 'pending';
  const handle = String(personaHandle || '').replace(/^@/, '');
  const safeFanName = fanDisplayName || fanHandle || 'Someone';
  return createNotification({
    userId: ownerUserId,
    type: isPending ? 'persona_follow_request' : 'persona_follow',
    title: isPending
      ? `Review a new audience request`
      : `New follower`,
    body: isPending
      ? `${safeFanName} wants to join ${personaDisplayName || 'your Beacon'}. Approve, remove, or block them from Audience settings.`
      : `${safeFanName} joined ${personaDisplayName || 'your Beacon'}. You can manage followers from Audience settings.`,
    icon: '📣',
    link: '/app/persona?tab=followers',
    context: 'audience',
    metadata: {
      persona_id: personaId,
      persona_handle: handle || null,
      membership_id: membershipId || followId || null,
      fan_handle: fanHandle || null,
      follow_id: followId || null,
      follow_status: followStatus,
    },
  });
}

/**
 * Notify a fan that a Beacon owner approved their follow request.
 */
async function notifyPersonaFollowApproved({
  fanUserId,
  personaId,
  personaHandle,
  personaDisplayName,
  membershipId,
}) {
  const handle = String(personaHandle || '').replace(/^@/, '');
  const displayName = personaDisplayName || (handle ? `@${handle}` : 'A Beacon');
  return createNotification({
    userId: fanUserId,
    type: 'persona_follow_approved',
    title: 'Beacon request approved',
    body: `${displayName} approved your request. You can now view follower posts.`,
    icon: '📣',
    link: handle ? `/@${handle}` : null,
    context: 'audience',
    metadata: {
      persona_id: personaId,
      persona_handle: handle || null,
      membership_id: membershipId || null,
      follow_status: 'active',
    },
  });
}

/**
 * Notify Beacon followers about a new one-way broadcast.
 */
async function notifyPersonaBroadcast({
  recipientUserIds,
  personaId,
  personaHandle,
  personaDisplayName,
  messageId,
  postId,
  visibility,
  bodyPreview,
}) {
  const uniqueRecipientIds = [...new Set((recipientUserIds || []).filter(Boolean))];
  if (uniqueRecipientIds.length === 0) return [];

  const handle = String(personaHandle || '').replace(/^@/, '');
  const body = bodyPreview
    ? String(bodyPreview).slice(0, 180)
    : 'Open the Beacon to read the latest update.';

  return createBulkNotifications(uniqueRecipientIds.map((userId) => ({
    userId,
    type: 'persona_broadcast',
    title: `${personaDisplayName || 'A Beacon'} shared an update`,
    body,
    icon: '📣',
    link: postId ? `/post/${postId}` : (handle ? `/@${handle}` : null),
    context: 'audience',
    metadata: {
      persona_id: personaId,
      persona_handle: handle || null,
      broadcast_message_id: messageId,
      post_id: postId || null,
      visibility,
    },
  })));
}

/**
 * Tell someone who can approve a household-review residency request that it is waiting. The claimant goes by the
 * name they show neighbors (services/chatPeople.js). The link opens the review's Residency tab: the web reads ?tab=
 * and the apps open that tab for this path.
 */
async function notifyResidencyClaim({ authorityUserId, claimantName, homeName, homeId, claimantId, claimedRole, claimId, idempotencyKey }) {
  const roleLabel = { renter: 'a renter', household: 'a household member' }[claimedRole] || 'a resident';
  return createNotification({
    userId: authorityUserId,
    type: 'residency_claim',
    title: `${claimantName || 'Someone'} asked to join your home`,
    body: `They say they live at ${homeName || 'your home'} as ${roleLabel}. Open the request to approve it if they do or turn it down if they don't.`,
    icon: '📩',
    link: `/homes/${homeId}/owners/review-claim?tab=residency`,
    metadata: { home_id: homeId, claimant_id: claimantId, claimed_role: claimedRole || null, claim_id: claimId || null },
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

/**
 * Notify a user their residency claim was approved.
 */
async function notifyResidencyApproved({ userId, homeName, homeId }) {
  return createNotification({
    userId,
    type: 'residency_approved',
    title: 'Welcome home!',
    body: `You've been verified at ${homeName || 'your home'}.`,
    icon: '🏡',
    link: `/homes/${homeId}/dashboard`,
    metadata: { home_id: homeId },
  });
}

/**
 * Notify a user their residency claim was rejected (generic — silent deny).
 */
async function notifyResidencyRejected({ userId, homeName, homeId, reason }) {
  return createNotification({
    userId,
    type: 'residency_rejected',
    title: 'Claim update',
    body: `We couldn't verify you for ${homeName || 'this home'}. If you believe this is a mistake, verify using a mailed code.`,
    icon: '📋',
    link: `/homes/${homeId}/waiting-room`,
    metadata: { home_id: homeId },
  });
}

// ============================================================
//  OWNERSHIP NOTIFICATION HELPERS
// ============================================================

/**
 * Notify user to upload ownership verification documents after home creation.
 */
async function notifyOwnershipVerificationNeeded({ userId, homeName, homeId, claimId }) {
  return createNotification({
    userId,
    type: 'ownership_verification_needed',
    title: 'Verify your home ownership',
    body: `Upload a deed, closing disclosure, or property tax bill for ${homeName || 'your home'} to complete ownership verification.`,
    icon: '🏠',
    link: `/homes/${homeId}/claim-owner/evidence${claimId ? `?claimId=${claimId}` : ''}`,
    metadata: { home_id: homeId, claim_id: claimId },
  });
}

/**
 * Notify user that their ownership claim was approved.
 */
async function notifyOwnershipClaimApproved({ userId, homeName, homeId }) {
  return createNotification({
    userId,
    type: 'ownership_claim_approved',
    title: 'Home verification approved',
    body: `Your verification request for ${homeName || 'your home'} was approved. Open the home to check your current access.`,
    icon: '✅',
    link: `/app/homes/${homeId}/dashboard?tab=members`,
    metadata: { home_id: homeId },
  });
}

/**
 * Notify user that their ownership claim was rejected.
 */
async function notifyOwnershipClaimRejected({ userId, homeName, homeId, reason }) {
  return createNotification({
    userId,
    type: 'ownership_claim_rejected',
    title: 'Home verification not approved',
    body: `Your verification request for ${homeName || 'your home'} was not approved.${reason ? ` ${reason}` : ''}`,
    icon: '📋',
    // The iOS and Android routers need a Home id in the link; the web
    // resolves this type to My Homes (lib/notificationRoutes.ts).
    link: `/app/homes/${homeId}/dashboard`,
    metadata: { home_id: homeId },
  });
}

// A reviewer's note quoted in a notice; the claim's own screen shows all of it.
const NOTICE_NOTE_MAX = 240;
function quotedNote(note) {
  const text = typeof note === 'string' ? note.trim() : '';
  if (!text) return null;
  return `“${text.length > NOTICE_NOTE_MAX ? `${text.slice(0, NOTICE_NOTE_MAX - 1).trimEnd()}…` : text}”`;
}

/**
 * Tell a claimant that a Pantopus reviewer asked for more (Request info), quoting the reviewer's note. The link opens
 * the claim's waiting room in the apps, where they upload; the web opens the claim's upload page from the metadata
 * (lib/notificationRoutes.ts).
 */
async function notifyOwnershipClaimNeedsMoreInfo({ userId, homeName, homeId, claimId, claimType, note }) {
  const where = homeName || 'your home';
  const quote = quotedNote(note);
  return createNotification({
    userId,
    type: 'ownership_claim_needs_more_info',
    title: 'Pantopus needs one more thing',
    body: `${quote ? `For ${where}: ${quote}` : `A Pantopus reviewer needs more from you for ${where}.`} Open your claim to respond.`,
    icon: '📋',
    link: `/homes/${homeId}/waiting-room`,
    metadata: { home_id: homeId, ...(claimId ? { claim_id: claimId } : {}), ...(claimType ? { claim_type: claimType } : {}) },
  });
}

/**
 * Tell a current owner that someone filed an ownership claim for their home. Owners see claimants masked
 * (GET /:id/ownership-claims), so the notice names nobody. The link opens the review's Ownership tab on the web;
 * the apps open their claim review, whose Ownership tab lists it.
 */
async function notifyNewOwnershipClaim({ ownerUserId, homeName, homeId, claimId }) {
  return createNotification({
    userId: ownerUserId,
    type: 'new_ownership_claim',
    title: 'New ownership claim',
    body: `Someone submitted an ownership claim for ${homeName || 'your home'}. Open Review claims to see it.`,
    icon: '⚠️',
    link: `/homes/${homeId}/owners/review-claim?tab=ownership`,
    metadata: { home_id: homeId, claim_id: claimId },
    idempotencyKey: `new-ownership-claim:${claimId}:${ownerUserId}`,
  });
}

/**
 * Tell a current owner that someone filed documents disputing ownership; the documents still need review.
 * Pantopus reviews it in the admin claims queue. Dispute escalation is off (routes/homeOwnership.js
 * markHomeSecurityDisputed), so nothing at the home is restricted meanwhile; the dispute center page only redirects,
 * so the link opens the claim review, which marks the claim as needing admin review.
 */
async function notifyOwnershipDispute({ userId, homeName, homeId, claimId }) {
  return createNotification({
    userId,
    type: 'ownership_dispute',
    title: 'Ownership dispute',
    body: `Someone filed ownership documents that dispute who owns ${homeName || 'your home'}. Pantopus will review them. Your access hasn't changed.`,
    icon: '⚖️',
    link: `/homes/${homeId}/owners/review-claim?tab=ownership`,
    metadata: { home_id: homeId, claim_id: claimId },
    idempotencyKey: `ownership-dispute:${claimId}:${userId}`,
  });
}

/**
 * Tell a person that someone else removed them from a household. It doesn't say who, and it has no link: they can no
 * longer open the Home. The way back is the one a removed member's residency request is told
 * (MEMBERSHIP_RENEWAL_REQUIRED): an invitation from the household.
 */
async function notifyHomeMemberRemoved({ userId, homeName, homeId, idempotencyKey }) {
  return createNotification({
    userId,
    type: 'home_member_removed',
    title: 'Removed from a household',
    body: `You're no longer a member of ${homeName || 'a home'} on Pantopus. If you still live there, ask someone in the household to invite you again.`,
    icon: '🏠',
    metadata: { home_id: homeId },
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

// ============================================================
//  BUSINESS VERIFICATION NOTIFICATION HELPERS
// ============================================================

/**
 * Tell a business's active owners that Pantopus approved or turned down a verification document. A turn-down quotes
 * the reviewer's note so they know what to send instead; an approved 501(c)(3) document says the fee is now 0%. The
 * link opens the business's Legal tab on the web, where documents are uploaded; the apps open the business.
 */
async function notifyBusinessVerificationDecision({ businessId, businessName, approved, note, nonprofit = false }) {
  const { data: owners, error } = await supabaseAdmin
    .from('BusinessTeam')
    .select('user_id')
    .eq('business_user_id', businessId)
    .eq('role_base', 'owner')
    .eq('is_active', true);
  if (error) {
    logger.warn('Business verification notice: owners unavailable', { businessId, error: error.message });
    return [];
  }
  const name = businessName || 'Your business';
  const quote = quotedNote(note);
  const notices = [];
  const notice = nonprofit && approved
    ? { type: 'nonprofit_verified', title: 'Your nonprofit is verified',
      body: 'We checked its 501(c)(3) status. Its Pantopus fee is 0% from now on.', icon: '✅',
      metadata: { business_user_id: businessId, fee_override_pct: 0 } }
    : { type: approved ? 'business_verification_approved' : 'business_verification_rejected',
      title: approved ? 'Your business is verified' : 'Verification document not accepted',
      body: approved
        ? `${name} is now verified on Pantopus.`
        : `Pantopus couldn't verify ${name} from the document you sent.${quote ? ` Reviewer's note: ${quote}` : ''} You can upload another one.`,
      icon: approved ? '✅' : '📋', metadata: { business_user_id: businessId } };
  for (const userId of new Set((owners || []).map((row) => row.user_id).filter(Boolean))) {
    notices.push(await createNotification({ userId, ...notice, link: `/app/businesses/${businessId}/dashboard?tab=legal` }));
  }
  return notices;
}

// ============================================================
//  MAIL DELIVERY NOTIFICATION HELPERS
// ============================================================

/**
 * Build mail-type-specific notification title and body.
 * Uses the compose flow's mailIntent (from tracking metadata)
 * to select the correct template.
 *
 * @param {Object} opts
 * @param {string} opts.mailIntent - compose intent (personal_note, bill_request, etc.)
 * @param {string} opts.senderName - display name of the sender
 * @param {string} [opts.address] - recipient home address (city, state)
 * @param {number} [opts.amount] - bill amount (for bill_request)
 * @param {string} [opts.vendorName] - sender/vendor for packages
 */
function buildMailNotificationCopy({ mailIntent, senderName, address, amount, vendorName }) {
  const loc = address || 'your address';

  switch (mailIntent) {
    case 'personal_note':
      return {
        title: 'New mail arrived',
        body: `${senderName} left something for you at your door. Open it.`,
        icon: '✉️',
      };

    case 'bill_request': {
      const amountStr = amount ? `$${Number(amount).toFixed(2)}` : 'a bill';
      return {
        title: 'Bill received',
        body: `${senderName} sent you a bill for ${amountStr}. It's waiting at your address.`,
        icon: '💵',
      };
    }

    case 'certified_signature':
      return {
        title: 'Certified mail',
        body: `${senderName} sent you certified mail. Your signature is required.`,
        icon: '📜',
      };

    case 'household_notice':
      return {
        title: 'Household notice',
        body: address ? `A notice just arrived for your home at ${address}.` : 'A notice just arrived for your home.',
        icon: '📢',
      };

    case 'package_pickup': {
      const from = vendorName ? ` from ${vendorName}` : '';
      return {
        title: 'Package notice',
        body: `A package notice arrived at ${loc}${from}.`,
        icon: '📦',
      };
    }

    case 'document':
      return {
        title: 'Document received',
        body: `${senderName} sent a document to your home. Review it.`,
        icon: '📄',
      };

    case 'offer_promotion':
      return {
        title: 'New offer',
        body: `${senderName} sent you an offer at ${loc}.`,
        icon: '🏷️',
      };

    default:
      return {
        title: 'New mail',
        body: `${senderName} sent you mail. Check your mailbox.`,
        icon: '📬',
      };
  }
}

/**
 * Notify a recipient that mail has been delivered to them.
 * Generates mail-type-specific notification copy.
 *
 * @param {Object} opts
 * @param {string} opts.recipientUserId - recipient to notify
 * @param {string} opts.senderName - display name of sender
 * @param {string} opts.mailId - the created mail ID
 * @param {string} [opts.mailIntent] - compose intent (personal_note, bill_request, etc.)
 * @param {string} [opts.mailType] - backend envelope type (letter, bill, notice, etc.)
 * @param {string} [opts.address] - recipient home address
 * @param {number} [opts.amount] - bill amount
 * @param {string} [opts.vendorName] - sender/vendor for packages
 */
async function notifyMailDelivered({
  recipientUserId,
  senderName,
  mailId,
  mailIntent,
  mailType,
  address,
  amount,
  vendorName,
  special = false,
  // For a caller that keeps the notice once per piece and sends its push itself (services/cardNotice): the notice's
  // key, `sendPush: false`, and what it keeps on the row beside the piece's id.
  idempotencyKey = undefined,
  sendPush = true,
  metadata: more = null,
}) {
  // Determine the intent — prefer the compose flow's mailIntent,
  // fall back to mapping backend mail_type to an intent
  const intent = mailIntent || mapMailTypeToIntent(mailType);

  const { title, body, icon } = buildMailNotificationCopy({
    mailIntent: intent,
    senderName,
    address,
    amount,
    vendorName,
  });

  // A special delivery came on its own, outside the morning round (services/mailDelivery), and says so.
  return createNotification({
    userId: recipientUserId,
    type: 'mail_delivered',
    title: special ? 'Special delivery' : title,
    body,
    icon,
    link: `/app/mailbox/${mailId}`,
    metadata: {
      mail_id: mailId,
      mail_intent: intent,
      sender_name: senderName,
      ...(more || {}),
    },
    ...(idempotencyKey ? { idempotencyKey } : {}),
    ...(sendPush ? {} : { sendPush: false }),
  });
}

/**
 * The push of a notification row that was stored with `sendPush: false`, for the caller that held it (quiet hours;
 * services/cardNotice): the checks and the alert createNotification makes, from the stored row. The marks a held
 * push keeps on the row (push_deferred_until, push_sent_at, push_skipped) stay out of what the phone gets. Answers
 * whether a push was asked for. Throws when it can't be sent.
 * A caller whose permission can change while these reads run can check it again just before either alert.
 */
async function pushStoredNotification(row, { canSend } = {}) {
  const [pushEnabled, typeEnabled] = await Promise.all([isPushEnabled(row.user_id), isTypeEnabled(row.user_id, row.type, row.context_type)]);
  if (!pushEnabled || !typeEnabled) return false;
  if (!(await readableNotifications([row])).length) return false;
  if (canSend && !(await canSend())) return false;
  emitDesktopAlert(row);
  const { push_deferred_until: _until, push_sent_at: _sent, push_skipped: _skipped, ...metadata } = row.metadata || {};
  await pushService.sendToUser(row.user_id, {
    title: row.title,
    body: row.body || '',
    data: { notificationId: row.id, type: row.type, link: row.link || null, ...metadata, recipient_user_id: row.user_id },
  });
  return true;
}

/**
 * Tell the other members who could see a Home letter that it was deleted or
 * dismissed. The link opens the letter, which offers Restore.
 */
async function notifyHomeMailRemoved({ userIds, mailId, homeId, letterTitle, actorName, action, restoreDays }) {
  const who = actorName || 'A member';
  const what = letterTitle || 'a letter';
  const title = action === 'deleted' ? 'A Home letter was deleted' : 'A Home letter was dismissed';
  const body = action === 'deleted'
    ? `${who} deleted "${what}". You can restore it for ${restoreDays} days.`
    : `${who} dismissed "${what}" for the household. You can restore it.`;
  return Promise.all((userIds || []).map((userId) => createNotification({
    userId,
    type: 'home_mail_removed',
    title,
    body,
    icon: '🗑️',
    link: `/app/mailbox/${mailId}`,
    metadata: { mail_id: mailId, home_id: homeId, action },
  })));
}

/**
 * Map backend envelope type to compose intent.
 * Used as fallback when tracking.mailIntent is not available.
 */
function mapMailTypeToIntent(mailType) {
  switch (mailType) {
    case 'letter': return 'personal_note';
    case 'bill': return 'bill_request';
    case 'notice': return 'household_notice';
    case 'package': return 'package_pickup';
    case 'document': return 'document';
    case 'certified_signature': return 'certified_signature';
    case 'promotion': return 'offer_promotion';
    default: return null;
  }
}

// ============================================================
//  DENSITY MILESTONE NOTIFICATION
// ============================================================

/**
 * Notify a user that their neighborhood crossed a density milestone.
 */
async function notifyDensityMilestone({ userId, milestone, geohash }) {
  return createNotification({
    userId,
    type: 'density_milestone',
    title: '🎉 Milestone near you!',
    body: `${milestone} homes near you are now verified!`,
    icon: '🎉',
    link: '/',
    metadata: { milestone, geohash },
  });
}

/**
 * Someone asked verified owner(s) to add them to the household (claim flow).
 */
async function notifyHouseholdAccessRequestRejected({ requesterUserId, homeLabel }) {
  // Someone outside the home sees neither who lives there nor the name the household gave it, so the notice names
  // neither: the address they asked about (homeLabel), or none.
  return createNotification({
    userId: requesterUserId,
    type: 'home_access_request_rejected',
    title: 'Request not approved',
    body: homeLabel ? `Your request to join the home at ${homeLabel} wasn't approved.` : "Your request to join a home wasn't approved.",
    icon: '🏠',
    metadata: {},
  });
}

async function notifyHouseholdAccessRequest({
  ownerUserIds,
  requesterName,
  homeLabel,
  homeId,
  requesterUserId,
  requestedIdentity,
  requestId,
}) {
  const roleLabels = {
    owner: 'an owner',
    resident: 'a resident',
    household_member: 'a household member',
    guest: 'a guest',
  };
  const label = roleLabels[requestedIdentity] || 'a member';
  const link = `/app/homes/${homeId}/members?tab=requests&access_requester=${encodeURIComponent(requesterUserId)}`;
  for (const uid of ownerUserIds) {
    await createNotification({
      userId: uid,
      type: 'home_access_request',
      title: `${requesterName} asked to join your home`,
      body: `They want to be added as ${label} at ${homeLabel}. Open Members to add or invite them.`,
      icon: '🏠',
      link,
      metadata: {
        home_id: homeId,
        requester_user_id: requesterUserId,
        requested_identity: requestedIdentity,
      },
      // A repeat of the same pending request (a re-sent request or a second tap) tells each owner once; a request that
      // changes the asked-for role tells them again.
      ...(requestId ? { idempotencyKey: `home-access-request:${requestId}:${requestedIdentity}:${uid}` } : {}),
    });
  }
}


/**
 * A durable relay's send (`delivery` is its kind and lease, as merge_delivery_device_receipts takes them). A device an
 * earlier attempt settled is skipped, a device added since or still unknown is sent to, and a device this attempt settled
 * is saved at once, before anything else can fail. The retry another device's unknown outcome causes never repeats the
 * push here. A save that fails or is refused (a stale worker's lease) can only repeat a push, never miss one.
 */
async function sendUnsettledPush(userId, message, delivery) {
  const merge = async (accepted) => supabaseAdmin.rpc('merge_delivery_device_receipts', { ...delivery, p_accepted: accepted });
  const { data: settled, error } = await merge([]);
  if (error || !Array.isArray(settled)) throw new Error('Delivery lease unavailable');
  const receipt = await pushService.sendToUserWithReceipt(userId, message, { settledRegistrationIds: settled });
  if (receipt?.acceptedRegistrationIds?.length) {
    const saved = await merge(receipt.acceptedRegistrationIds).catch((saveError) => ({ error: saveError }));
    if (saved.error) logger.warn('delivery_receipts_deferred', { kind: delivery.p_kind });
  }
  return receipt;
}

/** Deliver an already-committed paid-gig notification without inserting again. */
async function deliverStoredGigNotification(notification, { pushAllowedAtCapture, pushAllowedAtCompletion, delivery } = {}) {
  if (!notification?.id || !['bid_accepted', 'bid_on_standby', 'payout_onboarding_nudge', 'payout_sent', 'payment_completed', 'gig_auto_cancelled', 'payment_auth_expiring', 'gig_cancelled', 'bid_reopened', 'bid_rejected', 'worker_cant_make_it', 'tip_received', 'gig_confirmed', 'gig_completed'].includes(notification.type)) {
    throw new Error('Unsupported stored gig notification');
  }
  if (notification.type === 'tip_received' && typeof pushAllowedAtCapture !== 'boolean') {
    throw new Error('Tip capture preference receipt unavailable');
  }
  if (pushAllowedAtCompletion !== undefined && (typeof pushAllowedAtCompletion !== 'boolean'
    || !['gig_completed', 'gig_confirmed', 'bid_rejected'].includes(notification.type))) {
    throw new Error('Completion preference receipt unavailable');
  }
  const userId = notification.user_id;
  const [global, granular] = await Promise.all([
    supabaseAdmin.from('MailPreferences').select('push_notifications').eq('user_id', userId).maybeSingle(),
    supabaseAdmin.from('UserNotificationPreferences').select('gig_updates_enabled').eq('user_id', userId).maybeSingle(),
  ]);
  if (global.error || granular.error) throw new Error('Notification preferences unavailable');
  // A suppressed event stays in-app and is never replayed when push is enabled.
  const suppressed = (notification.type === 'tip_received' && !pushAllowedAtCapture)
    || pushAllowedAtCompletion === false
    || !pushSwitchOn(global.data)
    || (granular.data?.gig_updates_enabled === false && !GIG_NEEDS_PERSON.has(notification.type));
  if (!suppressed) emitDesktopAlert(notification);
  const result = suppressed ? { acceptedCount: 0, unresolvedCount: 0 }
    : await sendUnsettledPush(userId, {
      title: notification.title, body: notification.body || '',
      data: { ...(notification.metadata || {}), notificationId: notification.id,
        type: notification.type, link: notification.link || null, recipient_user_id: userId },
    }, delivery);
  badgeService.emitBadgeUpdate(userId);
  if (_io && _connectedUsers) {
    for (const socketId of getUserSocketIds(userId)) _io.to(socketId).emit('notification:new', notification);
  }
  if (_io && typeof pushAllowedAtCompletion === 'boolean'
    && ['gig_completed', 'gig_confirmed'].includes(notification.type)) {
    const gigId = notification.metadata?.gig_id;
    const events = notification.type === 'gig_confirmed'
      ? ['completion-update', 'status-change', 'payment-update'] : ['completion-update', 'status-change'];
    for (const eventType of events) _io.to(`gig:${gigId}`).emit(`gig:${eventType}`, { gigId, eventType, timestamp: Date.now() });
  }
  return { ...result, suppressed };
}

/** Tells open screens of a task to read it again, from a service or a job; a process without sockets says nothing. */
function emitGigChanged(gigId, eventType) {
  if (_io) _io.to(`gig:${gigId}`).emit(`gig:${eventType}`, { gigId, eventType, timestamp: Date.now() });
}

/** The same for one person alone, on every screen they have open: for what the others of the task may not know of. */
function emitGigChangedTo(userId, gigId, eventType) {
  if (!_io || !_connectedUsers) return;
  for (const socketId of getUserSocketIds(userId)) _io.to(socketId).emit(`gig:${eventType}`, { gigId, eventType, timestamp: Date.now() });
}

/** Deliver an existing exact assignment notice; never insert a second one. */
async function deliverStoredHomeTaskNotification(notification, { pushAllowedAtAssignment, delivery } = {}) {
  if (!notification?.id || !notification.user_id || notification.type !== 'task_assigned'
    || notification.context !== 'personal' || notification.context_type !== 'personal'
    || notification.context_id != null || !notification.metadata?.assignment_event_id
    || typeof pushAllowedAtAssignment !== 'boolean') {
    throw new Error('Unsupported stored Home task notification');
  }
  const userId = notification.user_id;
  const [global, granular] = await Promise.all([
    supabaseAdmin.from('MailPreferences').select('push_notifications').eq('user_id', userId).maybeSingle(),
    supabaseAdmin.from('UserNotificationPreferences').select('home_reminders_enabled').eq('user_id', userId).maybeSingle(),
  ]);
  if (global.error || granular.error) throw new Error('Home notification preferences unavailable');
  // A notice created while disabled stays in-app even if push is later enabled.
  const suppressed = !pushAllowedAtAssignment || !pushSwitchOn(global.data)
    || granular.data?.home_reminders_enabled === false;
  let alert = notification;
  if (!suppressed) {
    // The phone says who assigned which task (homeTaskPushText); the stored row stays generic.
    const { data: event, error: eventError } = await supabaseAdmin.from('HomeTaskAssignmentDelivery').select('actor_id')
      .eq('id', notification.metadata.assignment_event_id).maybeSingle();
    const pushText = eventError ? null : await homeTaskPushText({ homeId: notification.metadata.home_id,
      taskId: notification.metadata.task_id, recipientId: userId, actorId: event?.actor_id, action: 'assigned you a task' });
    if (pushText) alert = { ...notification, ...pushText };
    emitDesktopAlert(alert);
  }
  const result = suppressed ? { acceptedCount: 0, unresolvedCount: 0 }
    : await sendUnsettledPush(userId, {
      title: alert.title, body: alert.body || '',
      data: { ...notification.metadata, notificationId: notification.id,
        type: notification.type, link: notification.link || null, recipient_user_id: userId },
    }, delivery);
  badgeService.emitBadgeUpdate(userId);
  if (_io && _connectedUsers) {
    for (const socketId of getUserSocketIds(userId)) _io.to(socketId).emit('notification:new', notification);
  }
  return { ...result, suppressed };
}

module.exports = {
  init,
  createNotification,
  publishStoredNotification,
  pushStoredNotification,
  emitDesktopAlert,
  isPushEnabled,
  deliverStoredGigNotification,
  emitGigChanged,
  emitGigChangedTo,
  deliverStoredHomeTaskNotification,
  createBulkNotifications,
  notifyHomeInvite,
  notifyHomeInviteAccepted,
  notifyTaskAssigned,
  notifyTaskCompleted,
  withHomeTaskWords,
  notifyBidReceived,
  notifyBidAccepted,
  notifyBidRejected,
  notifyBidWithdrawn,
  notifyAddressRevealed,
  notifyGigStarted,
  notifyGigCompleted,
  notifyGigConfirmed,
  // Payment notifications
  notifyPaymentAuthFailed,
  notifyPaymentCaptured,
  notifyTransferCompleted,
  notifyDisputeCreated,
  notifyDisputeResolved,
  notifyDisputePaidBack,
  notifyGigAutoCancelled,
  notifySetupFailed,
  // Connection/relationship notifications
  notifyConnectionRequest,
  notifyConnectionAccepted,
  notifyPersonaFollow,
  notifyPersonaFollowApproved,
  notifyPersonaBroadcast,
  // Residency notifications
  notifyResidencyClaim,
  notifyResidencyApproved,
  notifyResidencyRejected,
  // Ownership notifications
  notifyOwnershipVerificationNeeded,
  notifyOwnershipClaimApproved,
  notifyOwnershipClaimRejected,
  notifyOwnershipClaimNeedsMoreInfo,
  notifyNewOwnershipClaim,
  notifyOwnershipDispute,
  notifyHomeMemberRemoved,
  // Business verification notifications
  notifyBusinessVerificationDecision,
  // Mail delivery notifications
  notifyMailDelivered,
  notifyHomeMailRemoved,
  // Density milestone
  notifyDensityMilestone,
  notifyHouseholdAccessRequest,
  notifyHouseholdAccessRequestRejected,
};
