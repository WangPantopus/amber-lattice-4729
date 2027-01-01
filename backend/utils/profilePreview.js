/**
 * Preview as (PRF CONTRACT.md SRV-1): the owner of a profile reads it the way one audience would see it.
 *   anyone       a signed-out visitor (anyone with the link)
 *   neighbors    a signed-in person who isn't connected to them, doesn't live with them and has no block with them
 *   connections  one of their connections who doesn't live with them
 * The profile reads (routes/users.js) and the person's posts and pinned posts (routes/posts.js) take `?as=<audience>`.
 */

const supabaseAdmin = require('../config/supabaseAdmin');
const { seeingWhole } = require('./shownNames');

const PREVIEW_AUDIENCES = ['anyone', 'neighbors', 'connections'];

// Stands in for the previewing visitor where a read needs a viewer who isn't the owner (the Local Profile name, how
// precise a post's place is). No account has this id, so nothing is anyone's like, save or repost.
const PREVIEW_VIEWER_ID = '00000000-0000-0000-0000-000000000000';

/**
 * The audience `?as=` asks for. `{ audience: null }` for an ordinary read; `{ refusal: { status, body } }` when the
 * value is unknown or the signed-in viewer isn't `ownerId` (only the owner may preview).
 */
function previewAudience(req, ownerId) {
  const as = req.query?.as;
  if (as === undefined) return { audience: null };
  if (typeof as !== 'string' || !PREVIEW_AUDIENCES.includes(as)) {
    return { refusal: { status: 400, body: {
      error: 'Preview your profile as anyone with the link, people on Pantopus or connections.', code: 'PREVIEW_AUDIENCE_INVALID',
    } } };
  }
  if (!req.user?.id || String(req.user.id) !== String(ownerId)) {
    return { refusal: { status: 403, body: { error: 'Only you can preview your profile.', code: 'PREVIEW_OWNER_ONLY' } } };
  }
  return { audience: as };
}

// Whether that audience could open the profile and see where its owner lives,
// decided from the owner's settings the way canAccessPublicUserProfile and canSeeProfileArea decide for a real viewer.
// A failed settings read throws, like theirs.
async function previewProfileAccess(audience, userData, localProfileRouteMatch) {
  const viewerId = audience === 'anyone' ? null : PREVIEW_VIEWER_ID;
  const { data: settings, error } = await supabaseAdmin
    .from('UserPrivacySettings')
    .select('search_visibility, show_neighborhood')
    .eq('user_id', userData.id)
    .maybeSingle();
  if (error) throw error;
  // "Who can find you" (isSearchable): everyone, only connections, or nobody.
  const findable = (setting) => setting !== 'nobody' && (setting !== 'mutuals' || audience === 'connections');
  const accountVisibility = userData.profile_visibility || 'public';
  let canOpen = (accountVisibility === 'public' || (accountVisibility === 'registered' && Boolean(viewerId)))
    && findable(settings?.search_visibility || 'everyone');
  if (canOpen && localProfileRouteMatch) {
    const visibility = await require('./identityProfiles')
      .localProfileVisibilityFor(localProfileRouteMatch, viewerId, userData);
    canOpen = findable(localProfileRouteMatch.search_visibility || 'everyone') && visibility !== 'private'
      && (!['connections', 'followers'].includes(visibility) || audience === 'connections');
  }
  // "Who sees your city" (canViewProfileField 'neighborhood'): everyone, connections and household (the default), or
  // only the owner. A previewed audience never lives with the owner.
  const area = settings?.show_neighborhood || 'followers';
  const seesArea = userData.account_type === 'business' || area === 'public'
    || (['followers', 'connections'].includes(area) && audience === 'connections');
  return { canOpen, seesArea };
}

/**
 * Middleware, after optionalAuth or verifyToken: a preview (`?as=`, which only the owner may ask for) names people as that
 * audience reads them, the owner whole for a connection and as "Lena H." for anybody else (utils/shownNames.js).
 */
function namesAsPreviewed(req, res, next) {
  const as = req.query?.as;
  if (as === undefined || !req.user?.id) return next();
  return seeingWhole(['connection', 'connections'].includes(as) ? [req.user.id] : [], next);
}

module.exports = { namesAsPreviewed, PREVIEW_AUDIENCES, PREVIEW_VIEWER_ID, previewAudience, previewProfileAccess };
