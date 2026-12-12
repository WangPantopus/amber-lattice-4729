'use strict';

/**
 * Pulse and Moments (Wave B) in a business's Insights: its Business Moments posted in the window, how many people
 * outside its team saw them, Action Chip taps, its best Moment, and its Pulse replies (spec 4.4 `presence`).
 */

const { rpc } = require('./db');
const logger = require('../../utils/logger');
const { TtlLru } = require('./cache');

// The top Moment's chip label, as the viewers' lists hydrate it: held a minute per Moment and action.
const labels = new TtlLru({ max: 5000, ttlMs: 60_000 });

async function topMomentLabel(businessId, top) {
  if (!top?.action) return null;
  const key = `${top.id}:${JSON.stringify(top.action)}`;
  const hit = labels.get(key);
  if (hit) return hit.value;
  const label = await hydrateLabel(businessId, top);
  if (label !== null) labels.set(key, label);
  return label;
}

async function hydrateLabel(businessId, top) {
  try {
    const { hydrateBusinessMoments } = require('../moments/businessMoments');
    const hydrated = await hydrateBusinessMoments([{
      id: top.id, post_as: 'business', business_author_id: businessId, identity_context_type: 'business',
      identity_context_id: businessId, user_id: businessId, post_metadata: { moment: { business: { action: top.action } } },
    }]);
    return hydrated.get(top.id)?.action?.label || null;
  } catch (err) {
    logger.warn('businessInsights.moment_label_unread', { businessId, error: err.message });
    return null;
  }
}

async function presenceSection(businessId, w) {
  const { getWeeklyReplyQuota } = require('../businessPulseReplies');
  const [{ data, error }, quota] = await Promise.all([
    rpc('business_insights_presence', { p_business_user_id: businessId, p_from: w.from, p_to: w.to }),
    getWeeklyReplyQuota(businessId).catch((err) => {
      logger.warn('businessInsights.reply_quota_unread', { businessId, error: err.message });
      return null;
    }),
  ]);
  if (error) throw new Error(error.message);
  const top = data?.top_moment || null;
  return {
    moments: {
      posted_count: Number(data?.posted_count) || 0,
      live_now_count: Number(data?.live_now_count) || 0,
      total_views: Number(data?.total_views) || 0,
      action_taps: Number(data?.action_taps) || 0,
      top_moment: top ? {
        id: top.id,
        caption: top.caption || '',
        views: Number(top.views) || 0,
        action_taps: Number(top.action_taps) || 0,
        action_label: await topMomentLabel(businessId, top),
        expires_at: top.expires_at || null,
      } : null,
    },
    pulse_replies: {
      replies_sent: Number(data?.replies_sent) || 0,
      helpful_count: Number(data?.helpful_count) || 0,
      // The rolling 7 days, whatever the window: what the business may still send unasked this week.
      unsolicited_quota: quota ? { used: quota.used, limit: quota.limit, remaining: quota.remaining } : null,
      matched_asks_open: Number(data?.matched_asks_open) || 0,
    },
  };
}

module.exports = { presenceSection };
