'use strict';

/**
 * Shared business team notification fan-out (Wave B).
 *
 * A business account has no sign-in of its own, so notifications meant for the
 * business (e.g., a neighbor replying to the business's Pulse comment or
 * Business Moment) are fanned out to active team members holding at least one
 * of the requested IAM permissions — never addressed to the business User row.
 *
 * Non-blocking: logs errors and returns the list of notified user IDs so
 * callers never fail a user action over a notification lookup error.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { getTeamMembersWithPermissions } = require('../utils/businessPermissions');
const notificationService = require('./notificationService');

/**
 * Fan out an in-app (and optionally push) notification to a business's
 * authorized team members.
 *
 * @param {string} businessUserId
 * @param {object} opts
 * @param {string[]} opts.permissions - IAM permissions eligible to receive this notice (e.g. ['pulse.reply'])
 * @param {string|null} [opts.excludeUserId] - Optional actor user ID to exclude (never notify the sender)
 * @param {string} opts.type - Notification type (e.g. 'comment_replied')
 * @param {string|((businessName: string) => string)} opts.title - Notification title. A function is given the business's
 *   name: "your comment" reads as the member's own, and they may be on several teams.
 * @param {string|null} [opts.body] - Notification body
 * @param {string} [opts.icon] - Emoji icon
 * @param {string|null} [opts.link] - In-app link
 * @param {object} [opts.metadata] - Extra notification metadata
 * @param {string|null} [opts.idempotencyKeyPrefix] - Optional prefix; combined with recipient user ID
 * @param {boolean} [opts.sendPush] - Forwarded to createNotification (defaults to true)
 * @returns {Promise<string[]>} Notified recipient user IDs
 */
async function notifyBusinessTeam(businessUserId, {
  permissions = ['profile.view'],
  excludeUserId = null,
  type,
  title,
  body = null,
  icon = '💬',
  link = null,
  metadata = {},
  idempotencyKeyPrefix = null,
  sendPush = true,
  /** Throw when someone's notice couldn't be saved, after everyone was tried: for a caller that tries again. */
  orThrow = false,
} = {}) {
  if (!businessUserId || !type || !title) return [];

  try {
    const recipients = await getTeamMembersWithPermissions(
      businessUserId,
      Array.isArray(permissions) && permissions.length > 0 ? permissions : ['profile.view'],
      excludeUserId,
    );

    const uniqueRecipients = [...new Set(recipients.map(String))]
      .filter((uid) => uid && uid !== String(businessUserId));

    if (uniqueRecipients.length === 0) return [];

    let shownTitle = title;
    if (typeof title === 'function') {
      const { data: business } = await supabaseAdmin.from('User').select('name').eq('id', businessUserId).maybeSingle();
      shownTitle = title(business?.name || 'your business');
    }

    let unsaved = null;
    const results = await Promise.all(uniqueRecipients.map(async (recipientId) => {
      try {
        await notificationService.createNotification({
          userId: recipientId,
          type,
          title: shownTitle,
          body,
          icon,
          link,
          metadata: {
            ...metadata,
            business_user_id: String(businessUserId),
          },
          contextType: 'business',
          contextId: String(businessUserId),
          ...(idempotencyKeyPrefix ? { idempotencyKey: `${idempotencyKeyPrefix}:${recipientId}` } : {}),
          sendPush,
          ...(orThrow ? { orThrow } : {}),
        });
        return recipientId;
      } catch (err) {
        unsaved = err;
        logger.warn('businessNotifications.notify_member_failed', {
          businessUserId,
          recipientId,
          type,
          error: err.message,
        });
        return null;
      }
    }));

    if (orThrow && unsaved) throw unsaved;
    return results.filter(Boolean);
  } catch (err) {
    logger.warn('businessNotifications.fanout_failed', {
      businessUserId,
      type,
      error: err.message,
    });
    if (orThrow) throw err;
    return [];
  }
}

module.exports = {
  notifyBusinessTeam,
};
