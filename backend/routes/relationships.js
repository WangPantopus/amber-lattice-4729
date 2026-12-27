/**
 * Relationship (Trust Graph) Routes
 *
 * Manages mutual connections between users.
 * Connection = identity-level trust (request → accept model).
 *
 * Routes:
 *   POST   /api/relationships/requests          - Send connection request
 *   POST   /api/relationships/:id/accept        - Accept request
 *   POST   /api/relationships/:id/reject        - Reject request
 *   POST   /api/relationships/:id/block         - Block user
 *   DELETE /api/relationships/:id               - Disconnect
 *   GET    /api/relationships                   - List my relationships
 *   GET    /api/relationships/requests/pending   - List pending received requests
 */

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const notificationService = require('../services/notificationService');
const blockService = require('../services/blockService');
const { pendingReceived, notesOf } = require('../services/connectionRequests');
const { loadChatPeople, chatPersonRow, nameFor } = require('../services/chatPeople');
const { forgetKnown } = require('../utils/shownNames');
const { isBlocked, getRelationshipStatus } = require('../utils/visibilityPolicy');
const { invalidateFilterCache } = require('../services/feedService');
const marketplaceService = require('../services/marketplace/marketplaceService');
const { writeIdentityAuditLog } = require('../utils/identityAudit');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { clientIpKey } = require('../utils/clientIpKey');
const { chosenUsernameOrNull } = require('../utils/personalUsername');

// A blocked relationship exists only for the person who blocked. To the
// blocked person the routes below answer as if there were no relationship,
// so none of them can confirm who blocked whom.
function isHiddenBlock(rel, userId) {
  return rel?.status === 'blocked' && rel.blocked_by !== userId;
}

function connectionUnavailable(res) {
  return res.status(403).json({
    error: 'This connection request is no longer available.',
    code: 'CONNECTION_UNAVAILABLE',
  });
}

function isPersonalBlockAdmissionError(error) {
  return error?.code === 'PT403' && error.message === 'PERSONAL_CONNECTION_BLOCKED';
}

// A block that couldn't finish (blockService.removeFollowsBetween) or couldn't be read: try again.
function blockUnfinished(res, err) {
  return res.status(503).json({ error: err.message, code: err.code });
}

function connectionReadUnavailable(res) {
  return res.status(503).json({
    error: 'Connections are temporarily unavailable. Please try again.',
    code: 'CONNECTION_CHECK_UNAVAILABLE',
  });
}

// The caller asked to block someone who already blocked them. Their own block
// is recorded as a personal UserBlock, which every client uses and which stays
// in force if the other person unblocks later. The answer is a plain success
// that does not return the other person's relationship row.
async function blockSomeoneWhoBlockedYou(req, res, userId, otherUserId, reason) {
  // Follows go before and after the block is recorded, as on every block route (blockService.removeFollowsBetween).
  await blockService.removeFollowsBetween(userId, otherUserId);
  await require('../services/mailVacation').settleForBlock(userId, otherUserId);
  const { error } = await supabaseAdmin
    .from('UserBlock')
    .upsert(
      { blocker_user_id: userId, blocked_user_id: otherUserId, reason: reason || null },
      { onConflict: 'blocker_user_id,blocked_user_id', ignoreDuplicates: true }
    );
  if (error) {
    logger.error('Error recording block', { error: error.message });
    return res.status(500).json({ error: 'Failed to block user' });
  }
  blockService.invalidateBlockCache(userId, otherUserId);
  await require('../services/marketplace/listingOfferService').letGoBetween(userId, otherUserId).catch((err) => logger.error('block.held_card_not_let_go', { error: err.message }));
  invalidateBlockFilters(userId, otherUserId);
  await blockService.removeFollowsBetween(userId, otherUserId);
  // Same personal-block cascade as POST /api/users/:userId/block (P1.14).
  setImmediate(async () => {
    try {
      await require('../services/personaBlockService')
        .propagatePersonalBlock({ blockerUserId: userId, blockedUserId: otherUserId });
    } catch (err) {
      logger.error('block.persona_propagation_async_error', { error: err.message });
    }
  });
  await writeIdentityAuditLog({
    req,
    actorUserId: userId,
    targetUserId: otherUserId,
    action: 'user.blocked',
    targetType: 'UserBlock',
    targetId: otherUserId,
    metadata: { has_reason: !!reason, via: 'relationships.block_user' },
  });
  return res.json({ message: 'User blocked' });
}

// ============ RATE LIMITERS ============

// Per network (IP, IPv6 by its /64), so one IPv6 client can't step through its own /64 uncounted.
const connectionRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 50,
  keyGenerator: clientIpKey,
  message: 'Too many connection requests. Please try again later.',
});

// ============ VALIDATION ============

const requestSchema = Joi.object({
  addressee_id: Joi.string().uuid().required(),
  message: Joi.string().max(500).optional(),
});

// ============ HELPERS ============

const USER_SELECT = 'id, username, name, first_name, last_name, profile_picture_url, city, state';

// A declined request deletes its row, so the decline is remembered apart from it: for 30 days the person who was
// declined can't ask (and notify) the same person again. It sits in the shared expiring-claims table (cleaned up by
// the alert checker), under a hash so no ids stay behind after the people or the request are gone.
const DECLINE_COOL_DOWN_MS = 30 * 24 * 60 * 60 * 1000;
const declineClaim = (requesterId, addresseeId) => ({
  alert_type: 'reminder',
  alert_id: `connection_decline_${crypto.createHash('sha256').update(`${requesterId}:${addresseeId}`).digest('hex')}`,
  geohash: 'global',
});

async function rememberDecline(requesterId, addresseeId) {
  const { error } = await supabaseAdmin.from('AlertNotificationHistory').upsert({
    ...declineClaim(requesterId, addresseeId),
    headline: 'connection_decline',
    expires_at: new Date(Date.now() + DECLINE_COOL_DOWN_MS).toISOString(),
  }, { onConflict: 'alert_type,alert_id,geohash' });
  if (error) logger.warn('Connection decline not remembered', { error: error.message });
}

// An unreadable answer lets the request through: at worst it's one more notice, and the rate limit still applies.
async function recentlyDeclined(requesterId, addresseeId) {
  const { alert_type: alertType, alert_id: alertId, geohash } = declineClaim(requesterId, addresseeId);
  const { data, error } = await supabaseAdmin.from('AlertNotificationHistory').select('id')
    .eq('alert_type', alertType).eq('alert_id', alertId).eq('geohash', geohash)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();
  if (error) {
    logger.warn('Connection decline not read', { error: error.message });
    return false;
  }
  return Boolean(data);
}

// A made-up username (user_…, or the kind made from an email address) isn't the person's handle, and the
// email kind shows part of their email address, so the lists send null instead (clients link by id then).
function withChosenUsername(user) {
  return user ? { ...user, username: chosenUsernameOrNull(user.username) } : user;
}

// The area each of these people's Local Profiles shows, by account id: its public city and state while their
// Neighborhood setting shows them to everyone, otherwise none (the rule the Local Profile overlay on profiles and user
// search follow). Businesses go by the account and get no entry. Throws on a failed read, so a list fails rather than
// show what a Local Profile hides.
async function loadLocalProfileAreas(userIds) {
  const ids = [...new Set(userIds.filter(Boolean).map(String))];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabaseAdmin
    .from('LocalProfile')
    .select('user_id, public_city, public_state, show_neighborhood, owner:user_id (account_type)')
    .in('user_id', ids);
  if (error) throw new Error(error.message);
  return new Map((data || [])
    .filter((profile) => profile.owner?.account_type !== 'business')
    .map((profile) => {
      const shown = profile.show_neighborhood === true;
      return [String(profile.user_id), {
        city: shown ? (profile.public_city || null) : null,
        state: shown ? (profile.public_state || null) : null,
      }];
    }));
}

// What the lists below need to show these people: their names (loadChatPeople) and their Local Profiles' areas.
async function loadListedPeople(userIds) {
  const [people, areas] = await Promise.all([loadChatPeople(userIds), loadLocalProfileAreas(userIds)]);
  return { people, areas };
}

// A person in one of the lists below, as neighbors see them. Someone with a Local Profile goes by it: its name, handle
// and photo (services/chatPeople.js, as on posts, in chats and in connection notices), only the area it shows, and no
// first or last name, which belong to the private account. A business, or anyone without one, goes by the account.
// Anyone `listed` lacks (the caller's own entry included) keeps the account row. `id` stays the account id.
function listedPerson(user, { people, areas }) {
  const row = withChosenUsername(chatPersonRow(user, people));
  const area = row?.id ? areas.get(String(row.id)) : null;
  return area ? { ...row, first_name: null, last_name: null, city: area.city, state: area.state } : row;
}

// Blocks hide content in both directions (the feed and marketplace filters read them
// both ways), so a block or unblock drops both people's cached filters.
function invalidateBlockFilters(userId, otherUserId) {
  for (const id of [userId, otherUserId]) {
    invalidateFilterCache(id);
    forgetKnown(id); // whose whole name they read (utils/shownNames.js)
    marketplaceService.invalidateFilterCache(id);
  }
}

// ============ ROUTES ============

/**
 * POST /requests - Send a connection request
 */
router.post('/requests', verifyToken, connectionRequestLimiter, validate(requestSchema), async (req, res) => {
  try {
    const requesterId = req.user.id;
    const { addressee_id, message } = req.body;

    // Curator accounts cannot initiate connections
    if (req.user.accountType === 'curator') {
      return res.status(403).json({ error: 'This account cannot send connection requests' });
    }

    // Can't connect with yourself
    if (requesterId === addressee_id) {
      return res.status(400).json({ error: 'Cannot send a connection request to yourself' });
    }

    // Verify target user exists
    const { data: targetUser } = await supabaseAdmin
      .from('User')
      .select('id, username, account_type')
      .eq('id', addressee_id)
      .single();

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Exclude curator accounts — platform-owned, not a real neighbor
    if (targetUser.account_type === 'curator') {
      return res.status(403).json({ error: 'Cannot send connection requests to this account' });
    }

    // A personal UserBlock in either direction refuses new connection
    // requests, like follows and direct messages, before any relationship
    // row or notification is written. Existing Relationship rows and the
    // PersonaBlock scope are unchanged.
    if (await blockService.isBlocked(requesterId, addressee_id)) {
      return res.status(403).json({ error: 'Cannot send a connection request to this user' });
    }

    // Check for existing relationship (the unique pair index enforces one row)
    const { data: existing } = await supabaseAdmin
      .from('Relationship')
      .select('*')
      .or(
        `and(requester_id.eq.${requesterId},addressee_id.eq.${addressee_id}),and(requester_id.eq.${addressee_id},addressee_id.eq.${requesterId})`
      )
      .single();

    if (existing) {
      if (existing.status === 'accepted') {
        return res.status(400).json({ error: 'You are already connected with this user' });
      }
      if (existing.status === 'blocked') {
        return res.status(403).json({ error: 'Cannot send a connection request to this user' });
      }
      if (existing.status === 'pending') {
        // If the other person already sent us a request, auto-accept
        if (existing.requester_id === addressee_id) {
          // Only a still-pending request moves, so two requests at once can't both notify.
          const { data: acceptedRows, error } = await supabaseAdmin
            .from('Relationship')
            .update({
              status: 'accepted',
              responded_at: new Date().toISOString(),
              accepted_at: new Date().toISOString(),
            })
            .eq('id', existing.id)
            .eq('status', 'pending')
            .select();

          if (error) {
            if (isPersonalBlockAdmissionError(error)) return connectionUnavailable(res);
            logger.error('Error auto-accepting relationship', { error: error.message });
            return res.status(500).json({ error: 'Failed to accept connection' });
          }
          forgetKnown(requesterId, addressee_id);
          const updated = acceptedRows?.[0];
          if (!updated) {
            const { data: current } = await supabaseAdmin.from('Relationship').select('*').eq('id', existing.id).maybeSingle();
            if (current?.status === 'accepted') {
              return res.status(200).json({ message: 'Connection established (mutual request)', relationship: current });
            }
            return res.status(409).json({ error: 'This request just changed. Refresh and try again.' });
          }

          // Main profile behavior: accepting a mutual connection also creates
          // mutual follows so both profiles show the relationship immediately.
          await Promise.allSettled([
            supabaseAdmin
              .from('UserFollow')
              .upsert(
                { follower_id: requesterId, following_id: addressee_id },
                { onConflict: 'follower_id,following_id', ignoreDuplicates: true }
              ),
            supabaseAdmin
              .from('UserFollow')
              .upsert(
                { follower_id: addressee_id, following_id: requesterId },
                { onConflict: 'follower_id,following_id', ignoreDuplicates: true }
              ),
          ]);

          // Notify both parties
          const requesterName = await nameFor(addressee_id, requesterId);
          // Opens their profile, or Connections when that profile won't open for the other person.
          notificationService.notifyConnectionAccepted({
            requesterUserId: addressee_id,
            accepterName: requesterName,
            accepterId: requesterId,
            relationshipId: existing.id,
          });

          return res.status(200).json({
            message: 'Connection established (mutual request)',
            relationship: updated,
          });
        }

        // Requester already sent this request: a repeat (a re-sent request or a second tap)
        // answers like the first, without a second notification.
        return res.status(200).json({ message: 'Connection request sent', relationship: existing });
      }
    }

    if (await recentlyDeclined(requesterId, addressee_id)) {
      return res.status(403).json({
        error: "You can't send this person another request right now.",
        code: 'CONNECTION_REQUEST_COOL_DOWN',
      });
    }

    // Create new request
    const { data: relationship, error } = await supabaseAdmin
      .from('Relationship')
      .insert({
        requester_id: requesterId,
        addressee_id: addressee_id,
        status: 'pending',
      })
      .select()
      .single();

    if (error) {
      if (isPersonalBlockAdmissionError(error)) return connectionUnavailable(res);
      // Handle unique violation gracefully
      if (error.code === '23505') {
        return res.status(400).json({ error: 'Connection request already exists' });
      }
      logger.error('Error creating relationship', { error: error.message });
      return res.status(500).json({ error: 'Failed to send connection request' });
    }

    // Notify addressee
    const requesterName = await nameFor(addressee_id, requesterId);
    notificationService.createNotification({
      userId: addressee_id,
      type: 'connection_request',
      title: `${requesterName} wants to connect with you`,
      body: message || null,
      icon: '🤝',
      link: '/app/connections?tab=requests',
      metadata: { relationship_id: relationship.id, requester_id: requesterId },
    });

    res.status(201).json({
      message: 'Connection request sent',
      relationship,
    });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return res.status(503).json({ error: err.message, code: err.code });
    logger.error('Connection request error', { error: err.message, stack: err.stack });
    res.status(500).json({ error: 'Failed to send connection request' });
  }
});

/**
 * POST /:id/accept - Accept a connection request
 */
router.post('/:id/accept', verifyToken, async (req, res) => {
  try {
    const relationshipId = req.params.id;
    const userId = req.user.id;

    // Fetch the relationship
    const { data: rel, error: readError } = await supabaseAdmin
      .from('Relationship')
      .select('*')
      .eq('id', relationshipId)
      .maybeSingle();

    if (readError) return connectionReadUnavailable(res);

    if (!rel) {
      return res.status(404).json({ error: 'Connection request not found' });
    }

    // Only the addressee can accept
    if (rel.addressee_id !== userId) {
      return res.status(403).json({ error: 'Only the recipient can accept this request' });
    }

    if (isHiddenBlock(rel, userId)) {
      return res.status(404).json({ error: 'Connection request not found' });
    }

    // An older request is not permission to connect after either person blocks.
    // The database admission trigger repeats this check under the block's pair
    // lock, covering a block committed after this cached preflight.
    if (await blockService.isBlocked(rel.requester_id, rel.addressee_id)) {
      return connectionUnavailable(res);
    }

    // A repeat of an accept that already went through (a re-sent request or a second tap)
    // answers like the first one did.
    if (rel.status === 'accepted') {
      return res.json({ message: 'Connection accepted', relationship: rel });
    }
    if (rel.status !== 'pending') {
      return res.status(400).json({ error: `Cannot accept a ${rel.status} request` });
    }

    // Only a still-pending request moves, so two accepts at once can't both notify.
    const { data: acceptedRows, error } = await supabaseAdmin
      .from('Relationship')
      .update({
        status: 'accepted',
        responded_at: new Date().toISOString(),
        accepted_at: new Date().toISOString(),
      })
      .eq('id', relationshipId)
      .eq('status', 'pending')
      .select();

    if (error) {
      if (isPersonalBlockAdmissionError(error)) return connectionUnavailable(res);
      logger.error('Error accepting relationship', { error: error.message });
      return res.status(500).json({ error: 'Failed to accept connection' });
    }
    forgetKnown(rel.requester_id, rel.addressee_id);
    const updated = acceptedRows?.[0];
    if (!updated) {
      const { data: current } = await supabaseAdmin.from('Relationship').select('*').eq('id', relationshipId).maybeSingle();
      if (current?.status === 'accepted') return res.json({ message: 'Connection accepted', relationship: current });
      return res.status(409).json({ error: 'This request just changed. Refresh and try again.' });
    }

    // Main profile behavior: connecting auto-creates mutual follows.
    await Promise.allSettled([
      supabaseAdmin
        .from('UserFollow')
        .upsert(
          { follower_id: rel.requester_id, following_id: rel.addressee_id },
          { onConflict: 'follower_id,following_id', ignoreDuplicates: true }
        ),
      supabaseAdmin
        .from('UserFollow')
        .upsert(
          { follower_id: rel.addressee_id, following_id: rel.requester_id },
          { onConflict: 'follower_id,following_id', ignoreDuplicates: true }
        ),
    ]);

    // Notify the requester
    const accepterName = await nameFor(rel.requester_id, userId);
    // Opens the accepter's profile, or Connections when that profile won't open for the requester.
    notificationService.notifyConnectionAccepted({
      requesterUserId: rel.requester_id,
      accepterName,
      accepterId: userId,
      relationshipId,
    });

    res.json({ message: 'Connection accepted', relationship: updated });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return connectionReadUnavailable(res);
    logger.error('Accept connection error', { error: err.message });
    res.status(500).json({ error: 'Failed to accept connection' });
  }
});

/**
 * POST /:id/reject - Reject a connection request
 */
router.post('/:id/reject', verifyToken, async (req, res) => {
  try {
    const relationshipId = req.params.id;
    const userId = req.user.id;

    const { data: rel } = await supabaseAdmin
      .from('Relationship')
      .select('*')
      .eq('id', relationshipId)
      .single();

    if (!rel) {
      return res.status(404).json({ error: 'Connection request not found' });
    }

    if (rel.addressee_id !== userId) {
      return res.status(403).json({ error: 'Only the recipient can reject this request' });
    }

    if (isHiddenBlock(rel, userId)) {
      return res.status(404).json({ error: 'Connection request not found' });
    }

    if (rel.status !== 'pending') {
      return res.status(400).json({ error: `Cannot reject a ${rel.status} request` });
    }

    // Delete the request (they can ask again once the cool-down ends)
    const { error } = await supabaseAdmin
      .from('Relationship')
      .delete()
      .eq('id', relationshipId);

    if (error) {
      logger.error('Error rejecting relationship', { error: error.message });
      return res.status(500).json({ error: 'Failed to reject connection' });
    }

    await rememberDecline(rel.requester_id, rel.addressee_id);

    res.json({ message: 'Connection request rejected' });
  } catch (err) {
    logger.error('Reject connection error', { error: err.message });
    res.status(500).json({ error: 'Failed to reject connection' });
  }
});

/**
 * POST /:id/block - Block a user (from an existing relationship or create new block)
 */
router.post('/:id/block', verifyToken, async (req, res) => {
  try {
    const relationshipId = req.params.id;
    const userId = req.user.id;
    const { reason } = req.body || {};

    const { data: rel, error: readError } = await supabaseAdmin
      .from('Relationship')
      .select('*')
      .eq('id', relationshipId)
      .maybeSingle();

    // 22P02: the id isn't one at all, so there is no such relationship.
    if (readError && readError.code !== '22P02') return connectionReadUnavailable(res);

    if (!rel) {
      return res.status(404).json({ error: 'Relationship not found' });
    }

    // Must be one of the two parties
    if (rel.requester_id !== userId && rel.addressee_id !== userId) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    if (isHiddenBlock(rel, userId)) {
      return res.status(404).json({ error: 'Relationship not found' });
    }

    const otherUserId = rel.requester_id === userId ? rel.addressee_id : rel.requester_id;

    // The caller's own block, already recorded: a retry of one whose follows
    // couldn't be removed finishes them.
    if (rel.status === 'blocked') {
      await blockService.removeFollowsBetween(userId, otherUserId);
      return res.json({ message: 'User blocked', relationship: rel });
    }

    // First, so a failure records nothing and Block is still offered.
    await blockService.removeFollowsBetween(userId, otherUserId);

    const { data: updated, error } = await supabaseAdmin
      .from('Relationship')
      .update({
        status: 'blocked',
        blocked_by: userId,
        block_reason: reason || null,
        responded_at: new Date().toISOString(),
      })
      .eq('id', relationshipId)
      .select()
      .single();

    if (error) {
      logger.error('Error blocking user', { error: error.message });
      return res.status(500).json({ error: 'Failed to block user' });
    }

    await require('../services/marketplace/listingOfferService').letGoBetween(userId, otherUserId).catch((err) => logger.error('block.held_card_not_let_go', { error: err.message }));
    invalidateBlockFilters(userId, otherUserId);
    await writeIdentityAuditLog({
      req,
      actorUserId: userId,
      targetUserId: otherUserId,
      action: 'relationship.blocked',
      targetType: 'Relationship',
      targetId: relationshipId,
      metadata: {
        had_reason: !!reason,
      },
    });
    // Again now that the block is recorded, for a follow added in between.
    await blockService.removeFollowsBetween(userId, otherUserId);
    res.json({ message: 'User blocked', relationship: updated });
  } catch (err) {
    if (err.code === 'BLOCK_INCOMPLETE') return blockUnfinished(res, err);
    logger.error('Block user error', { error: err.message });
    res.status(500).json({ error: 'Failed to block user' });
  }
});

/**
 * POST /block-user - Block a user by their user ID (no existing relationship needed)
 */
router.post('/block-user', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { user_id: targetId, reason } = req.body;

    if (!targetId) {
      return res.status(400).json({ error: 'user_id is required' });
    }

    // An account id only: the lookup below writes it into a filter, where
    // anything else could match a relationship between two other people.
    if (Joi.string().uuid().validate(targetId).error) {
      return res.status(400).json({ error: 'user_id must be an account id' });
    }

    if (userId === targetId) {
      return res.status(400).json({ error: 'Cannot block yourself' });
    }

    // Check existing relationship (the unique pair index enforces one row)
    const { data: existing, error: readError } = await supabaseAdmin
      .from('Relationship')
      .select('*')
      .or(
        `and(requester_id.eq.${userId},addressee_id.eq.${targetId}),and(requester_id.eq.${targetId},addressee_id.eq.${userId})`
      )
      .maybeSingle();

    if (readError) return connectionReadUnavailable(res);

    if (existing) {
      if (isHiddenBlock(existing, userId)) {
        return await blockSomeoneWhoBlockedYou(req, res, userId, targetId, reason);
      }
      // The caller's own block, already recorded: a retry of one whose follows
      // couldn't be removed finishes them.
      if (existing.status === 'blocked') {
        await blockService.removeFollowsBetween(userId, targetId);
        return res.json({ message: 'User blocked', relationship: existing });
      }

      // First, so a failure records nothing and Block is still offered.
      await blockService.removeFollowsBetween(userId, targetId);

      // Update existing relationship to blocked
      const { data: updated, error } = await supabaseAdmin
        .from('Relationship')
        .update({
          status: 'blocked',
          blocked_by: userId,
          block_reason: reason || null,
          responded_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .select()
        .single();

      if (error) {
        logger.error('Error blocking via existing relationship', { error: error.message });
        return res.status(500).json({ error: 'Failed to block user' });
      }

      await require('../services/marketplace/listingOfferService').letGoBetween(userId, targetId).catch((err) => logger.error('block.held_card_not_let_go', { error: err.message }));
      invalidateBlockFilters(userId, targetId);
      await writeIdentityAuditLog({
        req,
        actorUserId: userId,
        targetUserId: targetId,
        action: 'relationship.blocked',
        targetType: 'Relationship',
        targetId: existing.id,
        metadata: {
          had_reason: !!reason,
          mode: 'existing_relationship',
        },
      });
      // Again now that the block is recorded, for a follow added in between.
      await blockService.removeFollowsBetween(userId, targetId);
      return res.json({ message: 'User blocked', relationship: updated });
    }

    // Follows first, so a failure records nothing; again after the block below.
    await blockService.removeFollowsBetween(userId, targetId);

    // Create a new blocked relationship
    const { data: rel, error } = await supabaseAdmin
      .from('Relationship')
      .insert({
        requester_id: userId,
        addressee_id: targetId,
        status: 'blocked',
        blocked_by: userId,
        block_reason: reason || null,
        responded_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error) {
      logger.error('Error creating block relationship', { error: error.message });
      return res.status(500).json({ error: 'Failed to block user' });
    }

    await require('../services/marketplace/listingOfferService').letGoBetween(userId, targetId).catch((err) => logger.error('block.held_card_not_let_go', { error: err.message }));
    invalidateBlockFilters(userId, targetId);
    await writeIdentityAuditLog({
      req,
      actorUserId: userId,
      targetUserId: targetId,
      action: 'relationship.blocked',
      targetType: 'Relationship',
      targetId: rel.id,
      metadata: {
        had_reason: !!reason,
        mode: 'created_relationship',
      },
    });
    await blockService.removeFollowsBetween(userId, targetId);
    res.json({ message: 'User blocked', relationship: rel });
  } catch (err) {
    if (err.code === 'BLOCK_INCOMPLETE') return blockUnfinished(res, err);
    logger.error('Block user error', { error: err.message });
    res.status(500).json({ error: 'Failed to block user' });
  }
});

/**
 * POST /:id/unblock - Unblock a user
 */
router.post('/:id/unblock', verifyToken, async (req, res) => {
  try {
    const relationshipId = req.params.id;
    const userId = req.user.id;

    const { data: rel, error: readError } = await supabaseAdmin
      .from('Relationship')
      .select('*')
      .eq('id', relationshipId)
      .maybeSingle();

    if (readError && readError.code !== '22P02') return connectionReadUnavailable(res);

    // Only the blocker can unblock. Everyone else, participant or not, gets
    // the same not-found answer, so this route never confirms a block.
    if (!rel || rel.status !== 'blocked' || rel.blocked_by !== userId) {
      return res.status(404).json({ error: 'Relationship not found' });
    }

    // Delete the relationship entirely (they can re-request if desired)
    const otherUserId = rel.requester_id === userId ? rel.addressee_id : rel.requester_id;
    const { error } = await supabaseAdmin
      .from('Relationship')
      .delete()
      .eq('id', relationshipId);

    if (error) {
      logger.error('Error unblocking user', { error: error.message });
      return res.status(500).json({ error: 'Failed to unblock user' });
    }

    invalidateBlockFilters(userId, otherUserId);
    await writeIdentityAuditLog({
      req,
      actorUserId: userId,
      targetUserId: otherUserId,
      action: 'relationship.unblocked',
      targetType: 'Relationship',
      targetId: relationshipId,
      metadata: {},
    });
    res.json({ message: 'User unblocked' });
  } catch (err) {
    logger.error('Unblock error', { error: err.message });
    res.status(500).json({ error: 'Failed to unblock user' });
  }
});

/**
 * DELETE /:id - Disconnect (remove an accepted connection)
 */
router.delete('/:id', verifyToken, async (req, res) => {
  try {
    const relationshipId = req.params.id;
    const userId = req.user.id;

    const { data: rel } = await supabaseAdmin
      .from('Relationship')
      .select('*')
      .eq('id', relationshipId)
      .single();

    if (!rel) {
      return res.status(404).json({ error: 'Connection not found' });
    }

    // Must be one of the two parties
    if (rel.requester_id !== userId && rel.addressee_id !== userId) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    if (isHiddenBlock(rel, userId)) {
      return res.status(404).json({ error: 'Connection not found' });
    }

    if (rel.status === 'blocked') {
      return res.status(400).json({ error: 'Cannot disconnect a blocked relationship. Unblock first.' });
    }

    const { error } = await supabaseAdmin
      .from('Relationship')
      .delete()
      .eq('id', relationshipId);

    if (error) {
      logger.error('Error disconnecting', { error: error.message });
      return res.status(500).json({ error: 'Failed to disconnect' });
    }
    forgetKnown(rel.requester_id, rel.addressee_id);

    res.json({ message: 'Disconnected successfully' });
  } catch (err) {
    logger.error('Disconnect error', { error: err.message });
    res.status(500).json({ error: 'Failed to disconnect' });
  }
});

/**
 * GET / - List my relationships (filtered by status)
 */
router.get('/', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { status, limit = 50, offset = 0 } = req.query;
    const blockedIds = [...await blockService.blockedUserIds(userId)];

    let query = supabaseAdmin
      .from('Relationship')
      .select(`
        id, status, created_at, responded_at, accepted_at, blocked_by,
        requester:requester_id (${USER_SELECT}),
        addressee:addressee_id (${USER_SELECT})
      `)
      .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
      // A blocked row is listed only for the person who blocked.
      .or(`status.neq.blocked,blocked_by.eq.${userId}`)
      .order('created_at', { ascending: false })
      // Rows created together share created_at; the id makes the order total so paging can't repeat or skip one.
      .order('id', { ascending: false })
      .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);

    if (status) {
      query = query.eq('status', status);
    }
    if (blockedIds.length) {
      query = query.not('requester_id', 'in', `(${blockedIds.join(',')})`)
        .not('addressee_id', 'in', `(${blockedIds.join(',')})`);
    }

    const { data: relationships, error } = await query;

    if (error) {
      logger.error('Error fetching relationships', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch connections' });
    }

    // Enrich with role info (who is the "other" user relative to current user)
    const listed = await loadListedPeople((relationships || [])
      .map(rel => (rel.requester?.id === userId ? rel.addressee?.id : rel.requester?.id)));
    const enriched = (relationships || []).map(rel => {
      const isRequester = rel.requester?.id === userId;
      const requester = listedPerson(rel.requester, listed);
      const addressee = listedPerson(rel.addressee, listed);
      return {
        ...rel,
        requester,
        addressee,
        other_user: isRequester ? addressee : requester,
        direction: isRequester ? 'sent' : 'received',
      };
    });

    res.json({ relationships: enriched });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return connectionReadUnavailable(res);
    logger.error('List relationships error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch connections' });
  }
});

/**
 * GET /requests/pending - List pending connection requests received by me
 */
router.get('/requests/pending', verifyToken, async (req, res) => {
  try {
    let requests;
    try {
      // The same read the assistant's "Needs you" uses (services/connectionRequests.js).
      requests = await pendingReceived(req.user.id);
    } catch (error) {
      if (error.code !== 'PENDING_READ_FAILED') throw error;
      logger.error('Error fetching pending requests', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch pending requests' });
    }

    const [listed, notes] = await Promise.all([
      loadListedPeople(requests.map(r => r.requester?.id)), notesOf(req.user.id, requests.map(r => r.id)),
    ]);
    res.json({ requests: requests.map(r => ({ ...r, note: notes.get(r.id) || null, requester: listedPerson(r.requester, listed) })) });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return connectionReadUnavailable(res);
    logger.error('Pending requests error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch pending requests' });
  }
});

/**
 * GET /requests/sent - List pending connection requests sent by me
 */
router.get('/requests/sent', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const blockedIds = [...await blockService.blockedUserIds(userId)];

    let query = supabaseAdmin
      .from('Relationship')
      .select(`
        id, status, created_at,
        addressee:addressee_id (${USER_SELECT})
      `)
      .eq('requester_id', userId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });
    if (blockedIds.length) query = query.not('addressee_id', 'in', `(${blockedIds.join(',')})`);
    const { data: requests, error } = await query;

    if (error) {
      logger.error('Error fetching sent requests', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch sent requests' });
    }

    const listed = await loadListedPeople((requests || []).map(r => r.addressee?.id));
    res.json({ requests: (requests || []).map(r => ({ ...r, addressee: listedPerson(r.addressee, listed) })) });
  } catch (err) {
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') return connectionReadUnavailable(res);
    logger.error('Sent requests error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch sent requests' });
  }
});

/**
 * GET /blocked - List users I've blocked
 */
router.get('/blocked', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;

    const { data: blocked, error } = await supabaseAdmin
      .from('Relationship')
      .select(`
        id, created_at, responded_at, block_reason,
        requester:requester_id (${USER_SELECT}),
        addressee:addressee_id (${USER_SELECT})
      `)
      .eq('status', 'blocked')
      .eq('blocked_by', userId)
      .order('responded_at', { ascending: false });

    if (error) {
      logger.error('Error fetching blocked users', { error: error.message });
      return res.status(500).json({ error: 'Failed to fetch blocked users' });
    }

    const listed = await loadListedPeople((blocked || [])
      .map(rel => (rel.requester?.id === userId ? rel.addressee?.id : rel.requester?.id)));
    const enriched = (blocked || []).map(rel => {
      const requester = listedPerson(rel.requester, listed);
      const addressee = listedPerson(rel.addressee, listed);
      const blockedUser = rel.requester?.id === userId ? addressee : requester;
      return { ...rel, requester, addressee, blocked_user: blockedUser };
    });

    res.json({ blocked: enriched });
  } catch (err) {
    logger.error('Blocked list error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch blocked users' });
  }
});


module.exports = router;
