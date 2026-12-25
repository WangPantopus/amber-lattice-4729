'use strict';
/**
 * "Share how I use Pantopus" (Settings → Privacy; UserPrivacySettings.usage_analytics, off unless the person turned it on).
 *
 * What an app or the website reports about its own use (a session opened, Pulse's list opened, a post begun) is counted
 * either way. Only while the setting is on does the count say whose it was. What the service does for a person (a plan
 * made, a card sent) isn't a report about their use and doesn't go by this setting.
 *
 * @module services/usageAnalytics
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { APP_POSTABLE_EVENT_TYPES } = require('./funnelEvents');

/** Whether a report may carry this person's account. A setting that can't be read counts as off. */
async function sharesUsage(userId) {
  try {
    const { data, error } = await supabaseAdmin.from('UserPrivacySettings')
      .select('usage_analytics').eq('user_id', userId).maybeSingle();
    if (error) {
      logger.warn('usageAnalytics: setting unreadable, counted without the account', { error: error.message });
      return false;
    }
    return data?.usage_analytics === true;
  } catch (err) {
    logger.warn('usageAnalytics: setting unreadable, counted without the account', { error: err.message });
    return false;
  }
}

/** Turned off: what was linked while it was on stays counted, without the account. Throws when that couldn't be done. */
async function unlinkUsage(userId) {
  const { error } = await supabaseAdmin.from('FunnelEvent')
    .update({ user_id: null }).eq('user_id', userId).in('event_type', [...APP_POSTABLE_EVENT_TYPES]);
  if (error) throw new Error(error.message);
}

module.exports = { sharesUsage, unlinkUsage };
