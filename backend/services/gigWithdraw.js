'use strict';

/** A helper takes their offer back: written, and its poster is told. From their own tap, or right after a booking by itself was given up because of it (services/deals/spend/taskBooking.js). */

const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
const { tellPoster } = require('./gigSides');
const { emitGigChanged } = require('./notificationService');

const REASONS = ['schedule_conflict', 'underpriced', 'mistake', 'other'];

/** Answers whether it was there to be withdrawn: asked twice, the second does nothing. */
async function withdraw(bidId, reason = null) {
  const at = new Date().toISOString();
  const { data: bid, error } = await supabaseAdmin.from('GigBid').update({ status: 'withdrawn', withdrawal_reason: REASONS.includes(reason) ? reason : null, withdrawn_at: at, updated_at: at })
    .eq('id', bidId).in('status', ['pending', 'countered']).select('id, gig_id, user_id').maybeSingle();
  if (error) throw new Error(`Offer not withdrawn: ${error.message}`);
  if (!bid) return false;
  const { data: gig } = await supabaseAdmin.from('Gig').select('*').eq('id', bid.gig_id).maybeSingle();
  if (gig) {
    tellPoster(gig, {
      type: 'bid_withdrawn', title: `Bid withdrawn on "${gig.title || 'your gig'}"`, body: `${await loadTaskPersonName(bid.user_id, 'A bidder', gig.user_id)} withdrew their bid.`,
      icon: '↩️', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id },
    });
  }
  logger.info('Bid withdrawn', { bidId, gigId: bid.gig_id });
  emitGigChanged(bid.gig_id, 'bid-update');
  return true;
}

module.exports = { withdraw };
