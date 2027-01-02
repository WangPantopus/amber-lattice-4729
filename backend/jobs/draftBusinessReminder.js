/**
 * draftBusinessReminder
 *
 * Runs daily. Finds draft businesses created within the last 7 days with
 * incomplete profiles. Sends in-app notification and email reminders.
 * Caps at 3 reminders per business. None while the business has paused Pantopus's help, or when that can't be read.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { getPublishRequirements } = require('../utils/businessConstants');
const { getBusinessMemberIdsByRole } = require('../utils/businessPermissions');
const notificationService = require('../services/notificationService');
const { sendClaimNoticeEmail } = require('../services/emailService');
const { isInternalBusinessEmail } = require('../services/businessClaim/internalEmail');
const { businessPaused } = require('../services/ai/businessPause');

const MAX_REMINDERS = 3;

async function draftBusinessReminder() {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  // Find draft businesses created within last 7 days
  const { data: draftProfiles, error } = await supabaseAdmin
    .from('BusinessProfile')
    .select('business_user_id, business_type, profile_completeness, reminder_count, description, categories')
    .eq('is_published', false)
    .gte('created_at', sevenDaysAgo)
    .or('reminder_count.is.null,reminder_count.lt.3');

  if (error) {
    logger.error('draftBusinessReminder: query error', { error: error.message });
    return;
  }

  if (!draftProfiles || draftProfiles.length === 0) {
    return;
  }

  logger.info(`draftBusinessReminder: found ${draftProfiles.length} draft business(es) to remind`);

  for (const profile of draftProfiles) {
    const businessId = profile.business_user_id;
    const currentCount = profile.reminder_count || 0;

    if (currentCount >= MAX_REMINDERS) continue;
    const quiet = await businessPaused(businessId).catch((err) => {
      logger.warn('draftBusinessReminder: pause not read', { businessId, error: err.message });
      return true;
    });
    if (quiet) continue;

    // Get business name and owner email
    const { data: bizUser } = await supabaseAdmin
      .from('User')
      .select('name, email')
      .eq('id', businessId)
      .single();

    if (!bizUser) continue;

    // Build missing requirements list
    const missing = [];
    if (!profile.description || profile.description.length < 50) {
      missing.push('Write a description (50+ characters)');
    }
    if (!Array.isArray(profile.categories) || profile.categories.length === 0) {
      missing.push('Add at least one category');
    }

    // Check for location
    const { count: locCount } = await supabaseAdmin
      .from('BusinessLocation')
      .select('id', { count: 'exact', head: true })
      .eq('business_user_id', businessId)
      .eq('is_active', true);

    if ((locCount || 0) === 0) {
      missing.push('Add a location');
    }

    const completeness = profile.profile_completeness || 0;
    const missingText = missing.length > 0
      ? `Complete these steps to go live: ${missing.join(', ')}.`
      : 'Your profile is ready — just hit Publish!';

    const notifBody = `Your ${bizUser.name} profile is almost ready! ${missingText} It only takes a few minutes.`;

    // In-app notification. The business account has no sign-in, so its
    // owners and admins get it, with a link to the business dashboard.
    let recipients = [];
    try {
      recipients = await getBusinessMemberIdsByRole(businessId, ['owner', 'admin']);
      for (const userId of recipients) {
        await notificationService.createNotification({
          userId,
          type: 'draft_business_reminder',
          title: `${bizUser.name} is ${completeness}% complete`,
          body: notifBody,
          link: `/app/businesses/${businessId}/dashboard`,
          metadata: { business_id: businessId, completeness, missing },
          context: 'personal',
        });
      }
    } catch (notifErr) {
      logger.warn('draftBusinessReminder: notification failed', { businessId, error: notifErr.message });
    }

    // The same reminder by email, to the same owners and admins at their own sign-in addresses. The business
    // account's own address is an internal one nothing is sent to (emailService refuses it).
    await emailOwners(recipients, {
      heading: `Your ${bizUser.name} profile is almost ready`,
      paragraphs: [missingText, 'It only takes a few minutes.'],
      path: `/app/businesses/${businessId}/dashboard`,
    }, businessId);

    // Increment reminder count
    await supabaseAdmin
      .from('BusinessProfile')
      .update({ reminder_count: currentCount + 1 })
      .eq('business_user_id', businessId);

    logger.info('draftBusinessReminder: sent reminder', { businessId, name: bizUser.name, count: currentCount + 1 });
  }
}

/**
 * Emails each person at their own sign-in address, unless they turned off email notifications (web Settings); a
 * preference that can't be read is not a yes. One failure never stops the others or the job.
 */
async function emailOwners(userIds, { heading, paragraphs, path }, businessId) {
  if (!userIds.length) return;
  try {
    const [{ data: people, error: peopleError }, { data: prefs, error: prefsError }] = await Promise.all([
      supabaseAdmin.from('User').select('id, email').in('id', userIds),
      supabaseAdmin.from('MailPreferences').select('user_id, email_notifications').in('user_id', userIds),
    ]);
    if (peopleError) throw peopleError;
    if (prefsError) throw prefsError;
    const optedOut = new Set((prefs || []).filter((p) => p.email_notifications === false).map((p) => p.user_id));
    for (const person of people || []) {
      if (!person.email || optedOut.has(person.id) || isInternalBusinessEmail(person.email)) continue;
      const sent = await sendClaimNoticeEmail({ toEmail: person.email, heading, paragraphs, buttonLabel: 'Finish your page', path });
      if (!sent?.success) logger.warn('draftBusinessReminder: email not sent', { businessId, error: sent?.error });
    }
  } catch (emailErr) {
    logger.warn('draftBusinessReminder: email failed', { businessId, error: emailErr.message });
  }
}

module.exports = draftBusinessReminder;
