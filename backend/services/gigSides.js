'use strict';

/**
 * Who may act for the poster of a task, and which side of it somebody is on: one answer for every route of a task
 * (routes/gigs.js, routes/gigsV2.js, routes/upload.js). A business has no login of its own, so its poster is whoever
 * manages or posts its tasks. The other side always reads the business, never the person who pressed for it.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { hasPermission } = require('../utils/businessPermissions');

/**
 * Check whether actor can operate as gig owner.
 * Supports direct owner access and business team delegation.
 */
async function getGigOwnerAccess(ownerUserId, actorUserId, permission = 'gigs.manage') {
  if (String(ownerUserId) === String(actorUserId)) {
    return { allowed: true, viaBusiness: false, ownerUserId };
  }

  const { data: owner } = await supabaseAdmin
    .from('User')
    .select('id, account_type')
    .eq('id', ownerUserId)
    .maybeSingle();

  if (!owner || owner.account_type !== 'business') {
    return { allowed: false, viaBusiness: false, ownerUserId };
  }

  let allowed = await hasPermission(ownerUserId, actorUserId, permission);
  // For gig ownership actions, allow posting teams to act when manage isn't explicitly granted.
  if (!allowed && permission === 'gigs.manage') {
    allowed = await hasPermission(ownerUserId, actorUserId, 'gigs.post');
  }

  return { allowed, viaBusiness: allowed, ownerUserId };
}

/** `shownAs`: whose name the other side reads. */
async function sideOf(gig, userId) {
  const isWorker = Boolean(gig.accepted_by) && String(gig.accepted_by) === String(userId);
  const isPoster = !isWorker && Boolean(userId) && (await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage')).allowed;
  return { isPoster, isWorker, shownAs: isPoster ? gig.user_id : userId };
}

module.exports = { getGigOwnerAccess, sideOf };
