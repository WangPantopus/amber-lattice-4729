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

// Search, maps and recommendation queries can return older projections
// without a creator or Undo deadline. Check the current row before returning
// any candidate, including to guests. Preserve the caller's order and shape.
async function excludeBlockedPosters(gigs, viewerId) {
  if (!Array.isArray(gigs) || gigs.length === 0) return gigs;
  const blocked = viewerId ? await blockService.blockedUserIds(viewerId) : new Set();
  const visible = new Map();
  const ids = [...new Set(gigs.map((gig) => gig?.id).filter(Boolean))];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await supabaseAdmin.from('Gig')
      .select('id, user_id, created_by, status')
      .in('id', ids.slice(offset, offset + 100))
      .neq('status', 'draft')
      .or('undo_expires_at.is.null,undo_expires_at.lte.now');
    if (error || !Array.isArray(data)) throw blockService.blockCheckUnavailable();
    for (const row of data) {
      if (!blocked.has(String(row.user_id)) && !blocked.has(String(row.created_by))) visible.set(row.id, row.status);
    }
  }
  return gigs.filter((gig) => gig && gig.status !== 'draft' && visible.has(gig.id)
    && (gig.status === undefined || gig.status === visible.get(gig.id))
    && !blocked.has(String(gig.user_id)) && !blocked.has(String(gig.created_by)));
}

module.exports = { getUserExclusions, applyUserExclusions, excludeUserOwnedGigs, excludeBlockedPosters };
