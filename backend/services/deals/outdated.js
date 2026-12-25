'use strict';

/**
 * A task that asks for something else than when a helper bid (docs/product/deal-agent/02-pilot-contract.md, section 4): each one who waits is told
 * once for each version, and their bid can't be taken until they have sent it again.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { createNotification } = require('../notificationService');
const scope = require('./scope');

async function tellOutdated(gig) {
  const { data, error } = await supabaseAdmin.from('GigBid').select('id, user_id, scope_version').eq('gig_id', gig.id)
    .in('status', ['pending', 'countered']).gt('expires_at', new Date().toISOString());
  if (error) throw new Error(`Waiting bids read failed: ${error.message}`);
  for (const bid of (data || []).filter((one) => Number(one.scope_version || 1) < gig.scope_version)) {
    await createNotification({
      userId: bid.user_id, type: 'bid_task_changed', title: `The task changed. Check your ${scope.offerWord(gig)}.`, body: gig.title, icon: '📝', link: `/gigs/${gig.id}`,
      metadata: { gig_id: gig.id, bid_id: bid.id }, idempotencyKey: `bid:${bid.id}:scope:${gig.scope_version}`,
    });
  }
}

module.exports = { tellOutdated };
