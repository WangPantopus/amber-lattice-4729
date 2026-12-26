/**
 * Professional Profile Routes
 *
 * Professional = User mode, NOT a separate entity.
 * Implemented via UserProfessionalProfile table.
 *
 * If profile exists → user is a professional.
 * If is_public = true → discoverable on map/search.
 * If verified → ranking boost.
 *
 * Routes:
 *   POST   /api/professional/profile            - Enable/create professional profile
 *   GET    /api/professional/profile/me          - Get my professional profile (200, profile null if not enabled)
 *   PATCH  /api/professional/profile/me          - Update my professional profile
 *   DELETE /api/professional/profile/me          - Disable professional mode
 *   GET    /api/professional/:username           - Get public professional profile
 *   GET    /api/professional/discover            - Discover professionals (search/map)
 *   POST   /api/professional/verification/start  - Start verification process
 *   GET    /api/professional/verification/status  - Check verification status
 */

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const Joi = require('joi');
const { publicServiceArea } = require('../utils/publicServiceArea');
const logger = require('../utils/logger');
const businessReviews = require('../services/businessReviews');
const { canViewProfessionalProfile, isBlocked, isScopedBlocked, canViewProfileField } = require('../utils/visibilityPolicy');
const { hasBlocked } = require('../services/blockService');
const { loadChatPeople, reviewerRow } = require('../services/chatPeople');
const { professionalParts, reviewsShownToEveryone } = require('../services/profilePage');

// What this page sends of a piece, named so a column added later isn't sent by itself. The job or plan it came from, its
// city, who sees it and how its links are proven are the profile page's to show, under its own rules.
const PORTFOLIO_COLUMNS = 'id, user_id, title, description, portfolio_type, media_urls, thumbnail_url, file_ids, tags, '
  + 'skills_used, external_url, github_url, demo_url, completed_at, display_order, is_featured, is_visible, view_count, '
  + 'like_count, created_at, updated_at';

// Where a professional lives (the account's city and state) shows as on their profile (routes/users.js
// canSeeProfileArea): to the people their Neighborhood privacy setting names, to themselves, and always for a business.
async function canSeeArea(viewerId, user) {
  if ((viewerId && viewerId === user.id) || user.account_type === 'business') return true;
  return canViewProfileField(viewerId, user.id, 'neighborhood');
}

// The same rule for someone signed out, for many people in one read: only a setting that shows the area to everyone.
async function areasShownToEveryone(users) {
  const ids = [...new Set(users.filter((u) => u?.id && u.account_type !== 'business').map((u) => u.id))];
  const shown = new Set(users.filter((u) => u?.account_type === 'business').map((u) => String(u.id)));
  if (ids.length === 0) return shown;
  const { data, error } = await supabaseAdmin
    .from('UserPrivacySettings')
    .select('user_id, show_neighborhood')
    .in('user_id', ids);
  if (error) throw error;
  const level = new Map((data || []).map((row) => [String(row.user_id), row.show_neighborhood]));
  for (const id of ids) {
    if (!['followers', 'connections', 'private'].includes(level.get(String(id)) || 'followers')) shown.add(String(id));
  }
  return shown;
}

// ============ VALIDATION ============

const VALID_CATEGORIES = [
  'handyman', 'plumber', 'electrician', 'landscaping', 'cleaning',
  'painting', 'moving', 'pet_care', 'tutoring', 'photography',
  'catering', 'personal_training', 'auto_repair', 'carpentry',
  'roofing', 'hvac', 'pest_control', 'appliance_repair',
  'interior_design', 'event_planning', 'music_lessons',
  'web_development', 'graphic_design', 'writing', 'consulting',
  'childcare', 'elder_care', 'delivery', 'errand_running', 'other',
];

const createProfileSchema = Joi.object({
  headline: Joi.string().max(200).optional(),
  bio: Joi.string().max(2000).optional(),
  categories: Joi.array().items(Joi.string().valid(...VALID_CATEGORIES)).max(5).optional(),
  service_area: Joi.object({
    city: Joi.string().optional(),
    state: Joi.string().optional(),
    radius_km: Joi.number().min(1).max(500).optional(),
    latitude: Joi.number().min(-90).max(90).optional(),
    longitude: Joi.number().min(-180).max(180).optional(),
  }).optional(),
  pricing_meta: Joi.object({
    hourly_rate: Joi.number().min(0).optional(),
    flat_rate: Joi.number().min(0).optional(),
    currency: Joi.string().length(3).default('USD').optional(),
    pricing_note: Joi.string().max(500).optional(),
  }).optional(),
  is_public: Joi.boolean().default(true),
});

const updateProfileSchema = Joi.object({
  headline: Joi.string().max(200).optional().allow(null, ''),
  bio: Joi.string().max(2000).optional().allow(null, ''),
  categories: Joi.array().items(Joi.string().valid(...VALID_CATEGORIES)).max(5).optional(),
  service_area: Joi.object({
    city: Joi.string().optional(),
    state: Joi.string().optional(),
    radius_km: Joi.number().min(1).max(500).optional(),
    latitude: Joi.number().min(-90).max(90).optional(),
    longitude: Joi.number().min(-180).max(180).optional(),
  }).optional().allow(null),
  pricing_meta: Joi.object({
    hourly_rate: Joi.number().min(0).optional(),
    flat_rate: Joi.number().min(0).optional(),
    currency: Joi.string().length(3).optional(),
    pricing_note: Joi.string().max(500).optional(),
  }).optional().allow(null),
  is_public: Joi.boolean().optional(),
  is_active: Joi.boolean().optional(),
});

// ============ ROUTES ============

/**
 * POST /profile - Enable/create professional profile
 */
router.post('/profile', verifyToken, validate(createProfileSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const { headline, bio, categories, service_area, pricing_meta, is_public } = req.body;

    // Check if already has a profile
    const { data: existing } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .select('id, is_active')
      .eq('user_id', userId)
      .single();

    if (existing) {
      if (existing.is_active) {
        return res.status(400).json({ error: 'Professional profile already exists. Use PATCH to update.' });
      }

      // Re-activate deactivated profile
      const { data: reactivated, error } = await supabaseAdmin
        .from('UserProfessionalProfile')
        .update({
          is_active: true,
          headline: headline || existing.headline,
          bio: bio || existing.bio,
          categories: categories || existing.categories,
          service_area: service_area || existing.service_area,
          pricing_meta: pricing_meta || existing.pricing_meta,
          is_public: is_public !== undefined ? is_public : true,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .select()
        .single();

      if (error) {
        logger.error('Error reactivating professional profile', { error: error.message });
        return res.status(500).json({ error: 'Failed to reactivate professional profile' });
      }

      return res.json({ message: 'Professional mode re-enabled', profile: reactivated });
    }

    // Create new profile
    const { data: profile, error } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .insert({
        user_id: userId,
        headline: headline || null,
        bio: bio || null,
        categories: categories || [],
        service_area: service_area || null,
        pricing_meta: pricing_meta || null,
        is_public: is_public !== undefined ? is_public : true,
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return res.status(400).json({ error: 'Professional profile already exists' });
      }
      logger.error('Error creating professional profile', { error: error.message });
      return res.status(500).json({ error: 'Failed to create professional profile' });
    }

    res.status(201).json({ message: 'Professional mode enabled', profile });
  } catch (err) {
    logger.error('Create professional profile error', { error: err.message });
    res.status(500).json({ error: 'Failed to create professional profile' });
  }
});

/**
 * GET /profile/me - Get my professional profile
 */
router.get('/profile/me', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { data: profile, error } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      logger.error('Get my professional profile query error', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch professional profile' });
    }

    // 200 + null: user has not enabled professional mode (avoid 404 in browser for normal case)
    res.json({ profile: profile ?? null });
  } catch (err) {
    logger.error('Get my professional profile error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch professional profile' });
  }
});

/**
 * PATCH /profile/me - Update my professional profile
 */
router.patch('/profile/me', verifyToken, validate(updateProfileSchema), async (req, res) => {
  try {
    const userId = req.user.id;
    const updates = { ...req.body, updated_at: new Date().toISOString() };

    const { data: profile, error } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .update(updates)
      .eq('user_id', userId)
      .select()
      .single();

    if (error) {
      logger.error('Error updating professional profile', { error: error.message });
      return res.status(500).json({ error: 'Failed to update professional profile' });
    }

    if (!profile) {
      return res.status(404).json({ error: 'Professional profile not found' });
    }

    res.json({ message: 'Profile updated', profile });
  } catch (err) {
    logger.error('Update professional profile error', { error: err.message });
    res.status(500).json({ error: 'Failed to update professional profile' });
  }
});

/**
 * DELETE /profile/me - Disable professional mode (soft delete)
 */
router.delete('/profile/me', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { data: profile, error } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .update({
        is_active: false,
        is_public: false,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .select()
      .single();

    if (error) {
      logger.error('Error disabling professional profile', { error: error.message });
      return res.status(500).json({ error: 'Failed to disable professional mode' });
    }

    if (!profile) {
      return res.status(404).json({ error: 'Professional profile not found' });
    }

    res.json({ message: 'Professional mode disabled', profile });
  } catch (err) {
    logger.error('Disable professional profile error', { error: err.message });
    res.status(500).json({ error: 'Failed to disable professional mode' });
  }
});

/**
 * GET /discover - Discover professionals (search/map)
 * IMPORTANT: Must be registered before /:username to avoid route collision.
 */
router.get('/discover', optionalAuth, async (req, res) => {
  try {
    const { category, city, state, limit = 20, offset = 0 } = req.query;

    let query = supabaseAdmin
      .from('UserProfessionalProfile')
      .select(`
        *,
        user:user_id (id, username, name, first_name, last_name, profile_picture_url, city, state, average_rating, account_type)
      `)
      .eq('is_active', true)
      .eq('is_public', true)
      .order('verification_tier', { ascending: false })
      .order('boost_multiplier', { ascending: false })
      .order('created_at', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (category) {
      query = query.contains('categories', [category]);
    }

    const { data: profiles, error } = await query;

    if (error) {
      logger.error('Error discovering professionals', { error: error.message });
      return res.status(500).json({ error: 'Failed to discover professionals' });
    }

    // This list is public: a person's own city and state only where their privacy setting shows them to everyone, and
    // their rating only where their Reviews show to everyone (otherwise null, as for someone with no reviews).
    const rows = profiles || [];
    const ids = rows.map((p) => p.user?.id);
    const [areaShown, ratingShown, people] = await Promise.all([
      areasShownToEveryone(rows.map((p) => p.user)),
      reviewsShownToEveryone(ids),
      loadChatPeople(ids),
    ]);
    const listed = rows.map((p) => (p.user ? {
      ...p,
      user: {
        ...p.user,
        ...(areaShown.has(String(p.user.id)) ? {} : { city: null, state: null }),
        ...(ratingShown.has(String(p.user.id)) ? {} : { average_rating: null }),
      },
    } : p));

    // Filter by city/state at app level (for flexibility)
    let filtered = listed;
    if (city) {
      filtered = filtered.filter(p =>
        p.user?.city?.toLowerCase().includes(city.toLowerCase()) ||
        p.service_area?.city?.toLowerCase().includes(city.toLowerCase())
      );
    }
    if (state) {
      filtered = filtered.filter(p =>
        p.user?.state?.toLowerCase() === state.toLowerCase() ||
        p.service_area?.state?.toLowerCase() === state.toLowerCase()
      );
    }

    // Each professional goes by their Local Profile's name, handle and photo, as neighbors see them elsewhere, without
    // the account's first and last name (services/chatPeople.js reviewerRow). Anyone without one keeps the account row.
    res.json({ professionals: filtered.map(p => ({ ...p, service_area: publicServiceArea(p.service_area), user: reviewerRow(p.user, people) })) });
  } catch (err) {
    logger.error('Discover professionals error', { error: err.message });
    res.status(500).json({ error: 'Failed to discover professionals' });
  }
});

/**
 * POST /verification/start - Start verification process
 * IMPORTANT: Must be registered before /:username to avoid route collision.
 */
router.post('/verification/start', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { tier = 1 } = req.body;

    if (![1, 2].includes(tier)) {
      return res.status(400).json({ error: 'Invalid verification tier. Must be 1 or 2.' });
    }

    // Get current profile
    const { data: profile } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .select('id, verification_tier, verification_status')
      .eq('user_id', userId)
      .single();

    if (!profile) {
      return res.status(404).json({ error: 'Enable professional mode first' });
    }

    if (profile.verification_status === 'pending') {
      return res.status(400).json({ error: 'Verification already in progress' });
    }

    if (profile.verification_tier >= tier && profile.verification_status === 'verified') {
      return res.status(400).json({ error: `Already verified at tier ${profile.verification_tier}` });
    }

    // Update to pending
    const { data: updated, error } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .update({
        verification_status: 'pending',
        verification_submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .select()
      .single();

    if (error) {
      logger.error('Error starting verification', { error: error.message });
      return res.status(500).json({ error: 'Failed to start verification' });
    }

    // TODO: Integrate with external verification provider
    // For now, this creates the pending state for admin review

    res.json({
      message: `Verification process started for tier ${tier}`,
      verification_status: updated.verification_status,
    });
  } catch (err) {
    logger.error('Start verification error', { error: err.message });
    res.status(500).json({ error: 'Failed to start verification' });
  }
});

/**
 * GET /verification/status - Check verification status
 * IMPORTANT: Must be registered before /:username to avoid route collision.
 */
router.get('/verification/status', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { data: profile } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .select('verification_tier, verification_status, verification_submitted_at, verification_completed_at')
      .eq('user_id', userId)
      .single();

    if (!profile) {
      return res.status(404).json({ error: 'No professional profile found' });
    }

    res.json({
      tier: profile.verification_tier,
      status: profile.verification_status,
      submitted_at: profile.verification_submitted_at,
      completed_at: profile.verification_completed_at,
    });
  } catch (err) {
    logger.error('Verification status error', { error: err.message });
    res.status(500).json({ error: 'Failed to check verification status' });
  }
});

/**
 * GET /:username - Get public professional profile
 * IMPORTANT: This route uses a dynamic param, so it must be registered LAST
 * to avoid catching /discover, /verification/*, /profile/* etc.
 */
router.get('/:username', optionalAuth, async (req, res) => {
  try {
    const { username } = req.params;

    // Get user by username
    const { data: user } = await supabaseAdmin
      .from('User')
      .select('id, username, name, first_name, last_name, profile_picture_url, city, state, average_rating, account_type')
      .eq('username', username)
      .single();

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Get professional profile
    const { data: profile } = await supabaseAdmin
      .from('UserProfessionalProfile')
      .select('*')
      .eq('user_id', user.id)
      .single();

    if (!profile || !profile.is_active) {
      return res.status(404).json({ error: 'Professional profile not found or inactive' });
    }

    // Check visibility: the profile's audience and the blocks the person's profile honours (routes/users.js
    // canAccessPublicUserProfile): a profile or connection block either way, and the owner's personal block on the
    // viewer. Where they live is read alongside.
    const viewerId = req.user?.id ?? null;
    if (!viewerId && !profile.is_public) {
      return res.status(404).json({ error: 'Professional profile not found' });
    }
    const [canView, profileBlocked, blockedByOwner, areaShown] = await Promise.all([
      viewerId ? canViewProfessionalProfile(viewerId, profile) : true,
      viewerId ? isScopedBlocked(viewerId, user.id, 'any') : false,
      viewerId ? hasBlocked(user.id, viewerId) : false,
      canSeeArea(viewerId, user),
    ]);
    if (!canView || profileBlocked || blockedByOwner) {
      return res.status(403).json({ error: 'Cannot view this profile' });
    }

    // Their finished pieces, only those that open for this viewer on their profile page: never a draft, a hidden one,
    // or one kept to connections or to people signed in. Their skills go with Work and their review numbers with Reviews,
    // once they have chosen who sees those.
    const open = await professionalParts(viewerId, user.id);
    // No list of ids (a business or a curator account, which has no personal page): every shown, finished piece.
    const pieces = () => {
      const read = supabaseAdmin.from('UserPortfolio').select(PORTFOLIO_COLUMNS).eq('user_id', user.id);
      return open.pieceIds ? read.in('id', open.pieceIds) : read.eq('is_visible', true).not('is_draft', 'is', true);
    };
    const { data: portfolio } = open.pieceIds?.length === 0 ? { data: [] } : await pieces()
      .order('display_order', { ascending: true })
      .limit(12);

    // Get skills
    const { data: skills } = !open.skills ? { data: [] } : await supabaseAdmin
      .from('UserSkill')
      .select('skill_name')
      .eq('user_id', user.id);

    // Review stats, counted in the database (services/businessReviews.js); none when they can't be read.
    const noNumbers = { review_count: 0, average_rating: 0 };
    const numbers = !open.reviews ? noNumbers : await businessReviews.summary(user.id).catch((err) => {
      logger.warn('Professional profile: review stats unread', { userId: user.id, error: err.message });
      return noNumbers;
    });

    // Named by the Local Profile, as in discovery.
    const named = reviewerRow(user, await loadChatPeople([user.id]));
    res.json({
      user: {
        id: user.id,
        username: named.username,
        name: named.name,
        first_name: named.first_name,
        last_name: named.last_name,
        profile_picture_url: named.profile_picture_url,
        city: areaShown ? user.city : null,
        state: areaShown ? user.state : null,
      },
      professional: {
        headline: profile.headline,
        bio: profile.bio,
        categories: profile.categories,
        service_area: publicServiceArea(profile.service_area),
        pricing_meta: profile.pricing_meta,
        verification_tier: profile.verification_tier,
        verification_status: profile.verification_status,
        boost_multiplier: profile.boost_multiplier,
      },
      portfolio: portfolio || [],
      skills: (skills || []).map(s => s.skill_name),
      review_stats: {
        count: numbers.review_count,
        average: numbers.average_rating,
      },
    });
  } catch (err) {
    logger.error('Get public professional profile error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch professional profile' });
  }
});


module.exports = router;
