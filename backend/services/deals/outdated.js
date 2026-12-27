'use strict';

/**
 * A task that asks for something else than when a helper bid (docs/product/deal-agent/02-pilot-contract.md, section 4): each one who waits is told
 * once for each version, and their bid can't be taken until they have sent it again. One that Pantopus sent for them is withdrawn instead, at once, and
 * they hear that alone (09-commitment-contract.md, section 3).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { createNotification } = require('../notificationService');
const { DealError } = require('./switches');
const scope = require('./scope');

/** Whether a bid of Pantopus's own is still theirs to confirm. Withdrawn, its helper has been told; unread, the next round (accept.js) looks at it again. */
async function stillStands(bid) {
  try {
    await require('./accept').assertStands(bid.id);
    return true;
  } catch (err) {
    if (!(err instanceof DealError)) logger.warn('deals.changed_task_yes_not_checked', { bidId: bid.id, error: err.message });
    return false;
  }
}

async function tellOutdated(gig) {
  const { data, error } = await supabaseAdmin.from('GigBid').select('id, user_id, scope_version, sent_by_rule, by_hand_at').eq('gig_id', gig.id)
    .in('status', ['pending', 'countered']).gt('expires_at', new Date().toISOString());
  if (error) throw new Error(`Waiting bids read failed: ${error.message}`);
  for (const bid of (data || []).filter((one) => Number(one.scope_version || 1) < gig.scope_version)) {
    if (bid.sent_by_rule && !bid.by_hand_at && !(await stillStands(bid))) continue;
    await createNotification({
      userId: bid.user_id, type: 'bid_task_changed', title: `The task changed. Check your ${scope.offerWord(gig)}.`, body: gig.title, icon: '📝', link: `/gigs/${gig.id}`,
      metadata: { gig_id: gig.id, bid_id: bid.id }, idempotencyKey: `bid:${bid.id}:scope:${gig.scope_version}`,
    });
  }
}

module.exports = { tellOutdated };
