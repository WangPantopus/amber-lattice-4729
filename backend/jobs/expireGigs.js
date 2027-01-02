// ============================================================
// JOB: Expire Past-Deadline Gigs
// Cancels open gigs whose deadline has passed.
// Runs every 15 minutes. A Need now task is closed to the minute, and its
// poster is told (jobs/needNowRound.js).
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

async function expireGigs() {
  const now = new Date().toISOString();

  const { data: expired, error } = await supabaseAdmin
    .from('Gig')
    .update({
      status: 'cancelled',
      cancelled_at: now,
      updated_at: now,
    })
    .eq('status', 'open')
    .or('engagement_mode.is.null,engagement_mode.neq.instant_accept')
    .not('deadline', 'is', null)
    .lt('deadline', now)
    .select('id, user_id, title, hold_payment_method_id');

  if (error) {
    logger.error('[expireGigs] Failed to cancel expired gigs', { error: error.message });
    return;
  }

  const count = expired ? expired.length : 0;
  if (count === 0) return;

  logger.info('[expireGigs] Cancelled past-deadline gigs', {
    count,
    gig_ids: expired.map((g) => g.id),
  });
  await require('../services/gigNewPrice').tellEnded(expired)
    .catch((err) => logger.error('[expireGigs] Posters of tasks with a new price were not told', { error: err.message }));
}

module.exports = expireGigs;
