'use strict';

/**
 * How many pieces of mail wait unopened in a box: the Mailbox's drawers and the Mail tab's badge
 * (GET /api/mailbox/v2/drawers), and "You have mail" in Needs you (ai/needsYouToday.js).
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const mailDelivery = require('./mailDelivery');
const { onlyDelivered, homesMailFilter, visibleMailFilter, trustedHomeIdsOrThrow } = require('../utils/homeMailAccess');

// The boxes the badge counts: Me, Home and Biz (Earn stays hidden with mail_extras).
const BADGE_DRAWERS = ['personal', 'home', 'business'];

/**
 * One drawer's unopened pieces. Only incoming mail counts (the Incoming tab's filter): dismissed, filed and archived
 * letters left it, and a piece waiting for its morning round isn't there yet. A bundle counts once, as Incoming shows
 * it, while any of its pieces is unopened (SRV-5). Throws when it can't be read.
 * @param {'personal'|'home'|'business'|'earn'} drawer
 * @param {{ userId: string, homeIds: string[], now?: Date }} who  homeIds: the homes whose mail they may read.
 */
async function countDrawer(drawer, { userId, homeIds, now = new Date() }) {
  if (drawer === 'home' && homeIds.length === 0) return { unread_count: 0, urgent_count: 0, last_item_at: null };
  const unopened = (select, options) => {
    let query = onlyDelivered(supabaseAdmin
      .from('Mail')
      .select(select, options)
      .eq('drawer', drawer)
      .eq('viewed', false)
      .in('lifecycle', ['delivered', 'opened'])
      .eq('archived', false)
      .is('deleted_at', null)
      // A bundle is a wrapper: it counts through its pieces.
      .or('mail_object_type.is.null,mail_object_type.neq.bundle'), now);
    if (drawer === 'personal' || drawer === 'earn') {
      query = query.eq('recipient_user_id', userId);
    } else if (drawer === 'home') {
      // Only Home letters the Home mail rule shows this member (M01).
      query = query.or(homesMailFilter(homeIds, userId));
    } else if (drawer === 'business') {
      // The Business list's rule (the caller's own letters, or Home letters filed there that they may read).
      query = query.or(visibleMailFilter(userId, homeIds));
    }
    return query;
  };

  // The newest unopened pieces. When that is all of them (fewer than asked for came back), they give the
  // count too; a fuller drawer is counted.
  const { data, error } = await unopened('priority, delivered_at, bundle_id')
    .order('delivered_at', { ascending: false }).limit(mailDelivery.LISTED_PIECES_MAX);
  if (error) throw new Error(error.message);
  const unreadCount = (data || []).length < mailDelivery.LISTED_PIECES_MAX
    ? mailDelivery.countListedPieces(data || []) : await mailDelivery.countPieces(unopened);
  const urgent = (data || []).filter(m => m.priority === 'urgent' || m.priority === 'high');
  const urgentCount = urgent.filter(m => !m.bundle_id).length
    + new Set(urgent.filter(m => m.bundle_id).map(m => m.bundle_id)).size;
  return { unread_count: unreadCount, urgent_count: urgentCount, last_item_at: data?.[0]?.delivered_at || null };
}

/** The Mail tab's badge: unopened, delivered pieces in Me, Home and Biz that this person can read. Throws when unread. */
async function unopenedMail(userId, now = new Date()) {
  const homeIds = await trustedHomeIdsOrThrow(userId);
  const counts = await Promise.all(BADGE_DRAWERS.map((drawer) => countDrawer(drawer, { userId, homeIds, now })));
  return counts.reduce((sum, count) => sum + count.unread_count, 0);
}

module.exports = { countDrawer, unopenedMail };
