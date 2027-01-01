// ============================================================
// JOB: Expire Listings
// Archives active listings whose expires_at has passed.
// Runs every 15 minutes.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');

async function expireListings() {
  const now = new Date().toISOString();

  const { data: expired, error } = await supabaseAdmin
    .from('Listing')
    .update({
      status: 'archived',
      archived_at: now,
      updated_at: now,
    })
    .eq('status', 'active')
    .not('expires_at', 'is', null)
    .lt('expires_at', now)
    .select('id, user_id, layer, listing_type, home_id, is_address_attached');

  if (error) {
    logger.error('[expireListings] Failed to archive expired listings', { error: error.message });
    return;
  }

  const count = expired ? expired.length : 0;
  if (count === 0) return;

  logger.info('[expireListings] Archived expired listings', { count });

  // Decrement inventory slot counts for address-attached listings
  const attachedListings = (expired || []).filter(l => l.home_id && l.is_address_attached);
  for (const listing of attachedListings) {
    // One step in the database: read here and written back, a place that is claimed in between would be lost.
    const { error: slotErr } = await Promise.resolve(supabaseAdmin.rpc('release_inventory_slot', {
      p_home_id: listing.home_id,
      p_layer: listing.layer,
    })).catch(err => ({ error: err }));
    if (slotErr) {
      logger.warn('[expireListings] Failed to decrement inventory slot', {
        error: slotErr.message,
        listingId: listing.id,
        homeId: listing.home_id,
      });
    }
  }
}

module.exports = expireListings;
