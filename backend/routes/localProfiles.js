const express = require('express');
const Joi = require('joi');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const { openToAll, withoutRequests } = require('../services/gigSides');
const validate = require('../middleware/validate');
const logger = require('../utils/logger');
const {
  ensureLocalProfile,
  getLocalProfileByHandle,
  getActivePersonaForUser,
  getBridgeSetting,
  ownLocalProfileView,
  localProfileVisibilityFor,
  withAccountNames,
} = require('../utils/identityProfiles');
const {
  serializeLocalProfileForViewer,
  serializeAudienceProfileForViewer,
  serializePostAuthorForViewer,
} = require('../serializers/identitySerializers');
const { applyLocationPrecision, leastPrecise } = require('../utils/locationPrivacy');
const { applyLocationPrivacy } = require('../services/marketplace/locationPrivacy');
const { smallOnes } = require('../services/marketplace/listingPhotos');
const { requireIdentityFirewallEnabled } = require('../utils/featureFlags');
const { isSearchable, isScopedBlocked, isUnpublishedBusiness } = require('../utils/visibilityPolicy');
const { hasBlocked } = require('../services/blockService');
const { writeIdentityAuditLog } = require('../utils/identityAudit');
const { isKnownMadeUpUsername } = require('../utils/personalUsername');
const { withBudget } = require('../utils/wantedBudget');
const { readablePosts, postScopeAccess } = require('../services/pulse/readAccess');

router.use(requireIdentityFirewallEnabled);

const LOCAL_ACTIVITY_POST_SELECT = [
  'id',
  'user_id',
  'author_user_id',
  'identity_context_type',
  'identity_context_id',
  'title',
  'content',
  'media_urls',
  'media_types',
  'media_thumbnails',
  'media_live_urls',
  'post_type',
  'post_format',
  'visibility',
  'visibility_scope',
  'location_precision',
  'tags',
  'like_count',
  'comment_count',
  'share_count',
  'save_count',
  'is_pinned',
  'is_global_pin',
  'is_edited',
  'created_at',
  'updated_at',
  'latitude',
  'longitude',
  'location_name',
  'location_address',
  'post_as',
  'audience',
  'distribution_targets',
  'resolved_at',
  'archived_at',
  'is_story',
  'story_expires_at',
  'event_date',
  'event_end_date',
  'event_venue',
  'purpose',
  'show_on_profile',
  'profile_visibility_scope',
  'state',
  'topic',
  'post_metadata',
  'origin',
  // The rest of the columns the read check reads (services/pulse/readAccess.js).
  'archive_reason',
  'target_tier_rank',
  'allow_external_share',
  'radius_miles',
  'moderation_state',
  'read_scope',
  'area_id',
].join(', ');

const LOCAL_PROFILE_PUBLIC_POST_FIELDS = [
  'id',
  'title',
  'content',
  'media_urls',
  'media_types',
  'media_thumbnails',
  'media_live_urls',
  'post_type',
  'post_format',
  'visibility',
  'visibility_scope',
  'location_precision',
  'tags',
  'like_count',
  'comment_count',
  'share_count',
  'save_count',
  'is_pinned',
  'is_global_pin',
  'is_edited',
  'created_at',
  'updated_at',
  'location_name',
  'post_as',
  'audience',
  'distribution_targets',
  'resolved_at',
  'is_story',
  'story_expires_at',
  'event_date',
  'event_end_date',
  'event_venue',
  'purpose',
  'profile_visibility_scope',
  'state',
  'topic',
  'post_metadata',
  'origin',
];

const RAW_IDENTITY_RECORD_FIELDS = [
  'user_id',
  'owner_id',
  'poster_id',
  'author_user_id',
  'created_by',
  'beneficiary_user_id',
  'accepted_by',
  'creator',
  'owner',
  'poster',
  'author',
  'user',
  'acceptedBy',
  'accepted_by_user',
  'User',
];

const PRIVATE_LOCATION_RECORD_FIELDS = [
  'home_id',
  'home',
  'location_address',
  'exact_address',
  'address',
  'street_address',
  'pickup_address',
  'dropoff_address',
  'service_address',
  'gps_timestamp',
  'gps_latitude',
  'gps_longitude',
];

const FORBIDDEN_PUBLIC_METADATA_KEY = /(^|_)(user|author|actor|owner|email|phone|address|home|legal|private|token|session|ip)(_|$)/i;

// What a task shows on a person's profile: named one by one, so that a new column on the table is never public by itself.
const PROFILE_GIG_FIELDS = 'id, user_id, title, description, price, category, status, deadline, estimated_duration, created_at, attachments, is_urgent, tags, '
  + 'engagement_mode, schedule_type, pay_type, task_archetype, starts_asap, requires_license, scope_description, location_precision';
// And a listing: what its card shows, with what its place is decided from. The address is only read for that (applyLocationPrivacy) and never sent.
const PROFILE_LISTING_FIELDS = 'id, user_id, title, description, price, is_free, category, subcategory, condition, quantity, status, media_urls, media_types, media_thumbnails, tags, '
  + 'layer, listing_type, is_wanted, budget_max, open_to_trades, meetup_preference, delivery_available, available_from, available_until, created_at, updated_at, expires_at, '
  + 'latitude, longitude, location_name, location_address, location_precision, reveal_policy';

function parseLimit(value, fallback = 20, max = 50) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

function sanitizePublicMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {};
  return Object.fromEntries(
    Object.entries(metadata).filter(([key, value]) => {
      if (FORBIDDEN_PUBLIC_METADATA_KEY.test(key)) return false;
      return value == null || ['string', 'number', 'boolean'].includes(typeof value);
    })
  );
}

async function getLocalProfileViewerContext(profile, viewerId) {
  const isOwner = !!viewerId && viewerId === profile.user_id;
  if (!viewerId || isOwner) {
    return {
      viewerId: viewerId || null,
      isOwner,
      isConnection: false,
    };
  }

  const { data: connectionResult } = await supabaseAdmin
    .from('Relationship')
    .select('id')
    .eq('status', 'accepted')
    .or(`and(requester_id.eq.${viewerId},addressee_id.eq.${profile.user_id}),and(requester_id.eq.${profile.user_id},addressee_id.eq.${viewerId})`)
    .maybeSingle();

  return {
    viewerId,
    isOwner: false,
    isConnection: !!connectionResult,
  };
}

async function canViewLocalProfile(profile, context) {
  if (!profile?.user_id) return false;
  if (profile.deleted_at || profile.archived_at) return false;
  if (profile.status && profile.status !== 'active' && !context.isOwner) return false;
  if (context.isOwner) return true;
  // Someone the owner blocked doesn't see their profile, as on /api/users/:username.
  if (context.viewerId && await hasBlocked(profile.user_id, context.viewerId)) return false;

  const searchVisibility = profile.search_visibility || 'everyone';
  if (searchVisibility === 'nobody') return false;
  if (searchVisibility === 'mutuals' && !context.isConnection) return false;

  if (!(await isSearchable(context.viewerId, profile.user_id))) return false;
  if (context.viewerId && await isScopedBlocked(context.viewerId, profile.user_id, 'search_only')) return false;

  const profileVisibility = await localProfileVisibilityFor(profile, context.viewerId);
  if (profileVisibility === 'private') return false;
  if (profileVisibility === 'connections') return context.isConnection;
  // Legacy 'followers' value is treated as 'connections' after peer-follow
  // removal — narrow to connections rather than expanding the audience.
  if (profileVisibility === 'followers') return context.isConnection;
  return true;
}

// A profile, block or privacy read that fails refuses the profile with 503 (try again), never a guess.
async function resolveViewableLocalProfile(handle, viewerId) {
  try {
    const profile = await getLocalProfileByHandle(handle);
    if (!profile || await isUnpublishedBusiness(profile.user_id)) {
      return { errorStatus: 404, error: 'Local profile not found' };
    }
    const viewerContext = await getLocalProfileViewerContext(profile, viewerId);
    if (!(await canViewLocalProfile(profile, viewerContext))) {
      return { errorStatus: 404, error: 'Local profile not found' };
    }
    return { profile: await withAccountNames(profile), viewerContext };
  } catch (err) {
    logger.warn('localProfiles.resolve_unavailable', { errorCode: err.code || null, error: err.message });
    return { errorStatus: 503, error: 'This profile can\'t be loaded right now. Please try again.' };
  }
}

async function getLocalProfileBridgePersona(profile) {
  const persona = await getActivePersonaForUser(profile.user_id);
  if (!persona) return null;
  const bridge = await getBridgeSetting(profile.user_id, persona.id);
  if (!bridge?.show_persona_on_local) return null;
  return serializeAudienceProfileForViewer(persona);
}

function isNetworkOnlyTarget(target) {
  return ['connections', 'persona_followers', 'household'].includes(target);
}

function canShowOnLocalProfile(post, context) {
  if (!post) return false;
  if ((post.identity_context_type || 'local') === 'persona' || post.post_as === 'persona') return false;
  if (post.archived_at) return false;

  if (context.isOwner) return true;

  if (post.show_on_profile !== true) return false;
  const scope = post.profile_visibility_scope || 'public';
  if (scope === 'hidden') return false;
  // Legacy 'followers' scope is treated as 'connections' after peer-follow removal.
  if (scope === 'followers' && !context.isConnection) return false;
  if (scope === 'connections' && !context.isConnection) return false;

  if (post.audience === 'household' || post.visibility === 'household') return false;

  const targets = Array.isArray(post.distribution_targets)
    ? post.distribution_targets.filter(Boolean)
    : [];

  if (targets.includes('persona_followers') || targets.includes('household')) return false;

  if (targets.length > 0 && targets.every(isNetworkOnlyTarget)) {
    return targets.includes('connections') && context.isConnection;
  }

  if ((post.visibility === 'followers' || post.audience === 'followers') && !context.isConnection) return false;
  if ((post.visibility === 'connections' || post.audience === 'connections') && !context.isConnection) return false;

  return true;
}

function serializeLocalProfilePostForViewer(post, profile, viewerUserId) {
  const isOwner = !!viewerUserId && viewerUserId === profile.user_id;
  const locationSafePost = { ...post };
  const precision = isOwner
    ? (locationSafePost.location_precision || 'approx_area')
    : leastPrecise(locationSafePost.location_precision || 'approx_area', 'approx_area');
  applyLocationPrecision(locationSafePost, precision, isOwner);

  const safe = {};
  for (const field of LOCAL_PROFILE_PUBLIC_POST_FIELDS) {
    safe[field] = locationSafePost[field] ?? null;
  }
  safe.post_metadata = sanitizePublicMetadata(locationSafePost.post_metadata);

  safe.latitude = locationSafePost.latitude ?? null;
  safe.longitude = locationSafePost.longitude ?? null;
  safe.location_precision = precision;
  safe.locationUnlocked = !!locationSafePost.locationUnlocked;
  if (isOwner && locationSafePost.locationUnlocked) {
    safe.location_address = locationSafePost.location_address || null;
  }

  const author = serializePostAuthorForViewer({
    ...locationSafePost,
    local_profile: profile,
  });

  // P0.4 follow-up: the legacy `creator` slot used to fabricate a
  // {username, name, profile_picture_url} shape. New code reads
  // post.author. The creator slot now mirrors author with the new keys
  // (handle / displayName / avatarUrl); legacy aliases are gone.
  return {
    ...safe,
    author,
    creator: author ? {
      type: author.type,
      id: profile.id,
      handle: author.handle || null,
      displayName: author.displayName,
      avatarUrl: author.avatarUrl || null,
    } : null,
  };
}

function serializeLocalOwnedRecord(record, profile, authorField = 'author', viewerUserId = null) {
  if (!record) return null;
  const isOwner = !!viewerUserId && viewerUserId === profile.user_id;
  const locationSafeRecord = { ...record };
  const precision = isOwner
    ? (locationSafeRecord.location_precision || 'approx_area')
    : leastPrecise(locationSafeRecord.location_precision || 'approx_area', 'approx_area');
  applyLocationPrecision(locationSafeRecord, precision, isOwner);

  const safe = { ...locationSafeRecord };
  for (const field of RAW_IDENTITY_RECORD_FIELDS) {
    delete safe[field];
  }
  for (const field of PRIVATE_LOCATION_RECORD_FIELDS) {
    delete safe[field];
  }
  safe.location_precision = precision;
  safe.locationUnlocked = !!locationSafeRecord.locationUnlocked;
  if (safe.metadata) safe.metadata = sanitizePublicMetadata(safe.metadata);
  if (safe.post_metadata) safe.post_metadata = sanitizePublicMetadata(safe.post_metadata);

  const author = serializePostAuthorForViewer({
    ...record,
    local_profile: profile,
  });
  return {
    ...safe,
    local_profile_id: profile.id,
    [authorField]: author,
  };
}

/** A listing's place is shown here as on the Marketplace: the same blurred point, or none for one whose seller shows only its area. */
function serializeProfileListing(listing, profile, viewerUserId) {
  const safe = serializeLocalOwnedRecord(listing, profile, 'author', viewerUserId);
  const place = applyLocationPrivacy({ ...listing, location_precision: safe.location_precision }, viewerUserId);
  const { reveal_policy: _policy, ...shown } = safe;
  return { ...withBudget(shown), media_thumbnails: smallOnes(shown.media_urls, shown.media_thumbnails), latitude: place.latitude, longitude: place.longitude, location_name: place.location_name, locationUnlocked: place.locationUnlocked };
}

// How neighbors see you: the name and photo a person shows on posts, comments, chats, tasks and notices. The rest of
// the Local Profile follows other settings, so it isn't set here: the handle is the username (Edit profile), the place
// follows the Neighborhood privacy setting and visibility the account's Profile visibility.
const updateLocalProfileSchema = Joi.object({
  // The account name rules (users.js updateProfileSchema): required once sent, at most 255 characters.
  display_name: Joi.string().trim().min(1).max(255).optional(),
  // null: no photo. A new photo is uploaded (POST /api/upload/local-profile-picture).
  avatar_url: Joi.string().uri().allow(null).optional(),
}).min(1);

router.get('/me', verifyToken, async (req, res) => {
  try {
    const profile = await ensureLocalProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: 'Local profile not found' });
    res.json(await ownLocalProfileView(profile, req.user.id));
  } catch (err) {
    logger.error('localProfiles.me.error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

router.patch('/me', verifyToken, validate(updateLocalProfileSchema), async (req, res) => {
  try {
    const existing = await ensureLocalProfile(req.user.id);
    if (!existing) return res.status(404).json({ error: 'Local profile not found' });

    const updates = {};
    if (req.body.display_name !== undefined) {
      // Spaces as in an account name (users.js buildFullName). A made-up username is not shown as anyone's name: the
      // apps would show the account name instead.
      const displayName = req.body.display_name.replace(/\s+/g, ' ').trim();
      if (isKnownMadeUpUsername(displayName)) {
        return res.status(400).json({ code: 'DISPLAY_NAME_INVALID', error: 'Choose a name for others to see.' });
      }
      updates.display_name = displayName;
    }
    if (req.body.avatar_url !== undefined) {
      // No photo, the one the profile has, or the account's ("Use my account photo"). Any other photo is uploaded for
      // the profile: a link elsewhere could be someone else's photo, or show its owner who viewed the profile and when.
      const avatarUrl = req.body.avatar_url;
      if (avatarUrl && avatarUrl !== existing.avatar_url) {
        const { data: account, error: accountErr } = await supabaseAdmin
          .from('User')
          .select('profile_picture_url')
          .eq('id', req.user.id)
          .maybeSingle();
        if (accountErr) throw accountErr;
        if (avatarUrl !== account?.profile_picture_url) {
          return res.status(400).json({ code: 'AVATAR_NOT_UPLOADED', error: 'Add a profile photo by uploading it.' });
        }
      }
      updates.avatar_url = avatarUrl;
    }
    updates.updated_at = new Date().toISOString();

    const { data: profile, error } = await supabaseAdmin
      .from('LocalProfile')
      .update(updates)
      .eq('user_id', req.user.id)
      .select()
      .single();

    if (error) {
      logger.error('localProfiles.patch.error', { error: error.message, userId: req.user.id });
      return res.status(500).json({ error: 'Failed to update profile' });
    }

    await writeIdentityAuditLog({
      req,
      actorUserId: req.user.id,
      targetUserId: req.user.id,
      action: 'local_profile.updated',
      targetType: 'LocalProfile',
      targetId: profile.id,
      metadata: { fields: Object.keys(updates).filter((field) => field !== 'updated_at') },
    });

    res.json(await ownLocalProfileView(profile, req.user.id));
  } catch (err) {
    logger.error('localProfiles.patch.exception', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

router.get('/:handle', optionalAuth, async (req, res) => {
  try {
    const { profile, errorStatus, error: resolveError } = await resolveViewableLocalProfile(req.params.handle, req.user?.id || null);
    if (errorStatus) return res.status(errorStatus).json({ error: resolveError });
    const bridgePersona = await getLocalProfileBridgePersona(profile);

    res.json({
      profile: serializeLocalProfileForViewer(profile, {
        includeLegacyUserId: !!req.user && req.user.id === profile.user_id,
        bridgePersona,
      }),
    });
  } catch (err) {
    logger.error('localProfiles.get.error', { error: err.message, handle: req.params.handle });
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

router.get('/:handle/activity', optionalAuth, async (req, res) => {
  try {
    const { profile, viewerContext, errorStatus, error: resolveError } = await resolveViewableLocalProfile(req.params.handle, req.user?.id || null);
    if (errorStatus) return res.status(errorStatus).json({ error: resolveError });

    const scopeAccess = await postScopeAccess(req.user?.id || null);
    const { data: posts, error } = await scopeAccess.query(supabaseAdmin
      .from('Post')
      .select(LOCAL_ACTIVITY_POST_SELECT))
      .eq('user_id', profile.user_id)
      .eq('show_on_profile', true)
      .not('profile_visibility_scope', 'eq', 'hidden')
      // A post written for a business is the business's, never its writer's.
      .or('post_as.is.null,post_as.neq.business')
      .order('created_at', { ascending: false })
      .limit(parseLimit(req.query.limit));

    if (error) return res.status(500).json({ error: 'Failed to load local activity' });
    const shown = (posts || []).filter((post) => canShowOnLocalProfile(post, viewerContext));
    // And never a post its own page would refuse this viewer: signed out, public posts only.
    const readable = viewerContext.isOwner ? shown : await readablePosts(shown, req.user?.id || null);
    res.json({
      posts: readable.map((post) => serializeLocalProfilePostForViewer(post, profile, req.user?.id || null)),
    });
  } catch (err) {
    logger.error('localProfiles.activity.error', { error: err.message, handle: req.params.handle });
    res.status(500).json({ error: 'Failed to load local activity' });
  }
});

router.get('/:handle/gigs', optionalAuth, async (req, res) => {
  try {
    const { profile, viewerContext, errorStatus, error: resolveError } = await resolveViewableLocalProfile(req.params.handle, req.user?.id || null);
    if (errorStatus) return res.status(errorStatus).json({ error: resolveError });
    if (profile.show_gig_history === false) return res.json({ gigs: [] });

    // Their own page shows them everything they posted. Anybody else sees what is open to all: a task kept to a
    // smaller circle isn't, because nothing here says where the viewer is.
    const theirs = supabaseAdmin.from('Gig').select(PROFILE_GIG_FIELDS).eq('user_id', profile.user_id);
    const { data, error } = await (viewerContext.isOwner ? withoutRequests(theirs) : openToAll(theirs).in('visibility_scope', ['city', 'global']))
      .order('created_at', { ascending: false })
      .limit(parseLimit(req.query.limit));

    if (error) return res.status(500).json({ error: 'Failed to load local gigs' });
    res.json({ gigs: (data || []).map((gig) => serializeLocalOwnedRecord(gig, profile, 'author', req.user?.id || null)) });
  } catch (err) {
    logger.error('localProfiles.gigs.error', { error: err.message, handle: req.params.handle });
    res.status(500).json({ error: 'Failed to load local gigs' });
  }
});

router.get('/:handle/listings', optionalAuth, async (req, res) => {
  try {
    const { profile, errorStatus, error: resolveError } = await resolveViewableLocalProfile(req.params.handle, req.user?.id || null);
    if (errorStatus) return res.status(errorStatus).json({ error: resolveError });

    const { data, error } = await supabaseAdmin
      .from('Listing')
      .select(PROFILE_LISTING_FIELDS)
      .eq('user_id', profile.user_id)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(parseLimit(req.query.limit));

    if (error) return res.status(500).json({ error: 'Failed to load local listings' });
    res.json({ listings: (data || []).map((listing) => serializeProfileListing(listing, profile, req.user?.id || null)) });
  } catch (err) {
    logger.error('localProfiles.listings.error', { error: err.message, handle: req.params.handle });
    res.status(500).json({ error: 'Failed to load local listings' });
  }
});

module.exports = router;
