/** Which open tasks a person never sees: their own, those they dismissed or whose category they hid, and any by someone blocked. */
const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');
const { canonicalGigCategory } = require('../magicTaskService');

/**
 * Fetch a user's dismissed gig IDs and hidden categories.
 * Returns { dismissedGigIds: Set<string>, hiddenCategories: Set<string> }.
 */
async function getUserExclusions(userId) {
  if (!userId) return { dismissedGigIds: new Set(), hiddenCategories: new Set() };

  const [dismissedResult, hiddenResult] = await Promise.all([
    supabaseAdmin.from('dismissed_gigs').select('gig_id').eq('user_id', userId),
    supabaseAdmin.from('user_hidden_categories').select('category').eq('user_id', userId),
  ]);

  const dismissedGigIds = new Set((dismissedResult.data || []).map((r) => String(r.gig_id)));
  const hiddenCategories = new Set((hiddenResult.data || []).map((r) => canonicalGigCategory(r.category)));

  return { dismissedGigIds, hiddenCategories };
}

/**
 * Filter an array of gigs, removing dismissed and hidden-category items.
 */
function applyUserExclusions(gigs, exclusions) {
  const { dismissedGigIds, hiddenCategories } = exclusions;
  if (dismissedGigIds.size === 0 && hiddenCategories.size === 0) return gigs;
  return gigs.filter((g) => {
    if (dismissedGigIds.has(String(g.id))) return false;
    if (g.category && hiddenCategories.has(canonicalGigCategory(g.category))) return false;
    return true;
  });
}

function excludeUserOwnedGigs(gigs, userId) {
  if (!userId) return gigs;
  return gigs.filter((gig) => String(gig?.user_id || '') !== String(userId));
}

/**
 * Leave out tasks from anyone the viewer blocked or who blocked the viewer (UserBlock,
 * both directions), matching the poster (user_id) and whoever created the task
 * (created_by). Anonymous viewers are unaffected. A failed block read throws
 * (blockService's unavailable contract), so a caller never lists unfiltered tasks.
 */
async function excludeBlockedPosters(gigs, viewerId) {
  if (!viewerId || !Array.isArray(gigs) || gigs.length === 0) return gigs;
  const blocked = await blockService.blockedUserIds(viewerId);
  if (blocked.size === 0) return gigs;
  const isBlocked = (id) => id != null && blocked.has(String(id));
  let kept = gigs.filter((gig) => !isBlocked(gig?.user_id) && !isBlocked(gig?.created_by));
  // List RPCs return user_id only; read created_by for the rest.
  const unread = kept.filter((gig) => gig && gig.created_by === undefined && gig.id).map((gig) => gig.id);
  if (unread.length > 0) {
    const { data, error } = await supabaseAdmin.from('Gig').select('id').in('id', unread).in('created_by', [...blocked]);
    if (error) throw blockService.blockCheckUnavailable();
    const drop = new Set((data || []).map((row) => String(row.id)));
    if (drop.size > 0) kept = kept.filter((gig) => !drop.has(String(gig.id)));
  }
  return kept;
}

module.exports = { getUserExclusions, applyUserExclusions, excludeUserOwnedGigs, excludeBlockedPosters };
