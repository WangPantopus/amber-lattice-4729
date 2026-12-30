'use strict';

/**
 * Wave B1 — Verified Business Replies in Pulse.
 *
 * Allows Pantopus-verified businesses (document_verified / government_verified,
 * published page, active team member with `pulse.reply`) to reply as themselves
 * on eligible Pulse posts under strict trust, relevance, hygiene, and volume rules:
 *
 *  - Relevance gate: mention -> place_tag -> thread_followup -> organic_match
 *  - Per-post cap: max 1 top-level reply, max 4 total replies (1 + 3 follow-ups)
 *  - Rolling 7-day cap: max 5 unsolicited `organic_match` replies (mentions,
 *    place tags, and thread follow-ups stay unlimited)
 *  - Content hygiene: 1..600 chars, no raw external URLs (use Attach Action)
 *  - Staff anonymity: `actor_user_id` is stored for audit/retry only and stripped
 *    from every viewer payload; all notifications carry the business identity.
 */

const { createHash } = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const blockService = require('./blockService');
const { isFeatureEnabled } = require('./featureFlagService');
const { actingForBusiness, isVerifiedAndPublished } = require('./businessActing');
const { getBusinessIdsWithPermissions } = require('../utils/businessPermissions');
const { isLaunchFeatureEnabled } = require('../utils/featureFlags');
const { haversineMiles } = require('../utils/geo');
const parsePostGISPoint = require('../utils/parsePostGISPoint');
const { money } = require('./businessMoney/shared');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTERNAL_URL_RE = /(?:https?:\/\/|www\.)/i;
const MAX_COMMENT_LENGTH = 600;
const MAX_POST_REPLIES = 4;
const ORGANIC_MATCH_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const ROLLING_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const PUBLIC_POST_AUDIENCES = new Set(['nearby', 'neighborhood', 'city', 'public', 'target_area']);
const PUBLIC_POST_VISIBILITIES = new Set(['public', 'neighborhood', 'city', 'radius']);
const PRIVATE_POST_AUDIENCES = new Set(['connections', 'network', 'household', 'private', 'saved_place']);
const PRIVATE_POST_VISIBILITIES = new Set(['private', 'connections', 'followers']);

function getWeeklyReplyLimit() {
  const raw = Number.parseInt(process.env.BUSINESS_WEEKLY_REPLY_CAP || '5', 10);
  if (!Number.isFinite(raw) || raw < 0) return 5;
  return raw;
}

function isBusinessCommentRow(row) {
  return Boolean(row && row.identity_context_type === 'business');
}

function deterministicBusinessCommentId(postId, businessId, clientRequestId) {
  if (!clientRequestId) return null;
  const hex = createHash('sha256')
    .update(`pantopus:post-comment:v1:${String(postId).toLowerCase()}:${String(businessId).toLowerCase()}:${String(clientRequestId).toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);
  // Format as canonical UUID so Postgres uuid column accepts it cleanly.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function isPostPubliclyEligible(post) {
  if (!post || post.archived_at) return false;
  if (post.identity_context_type === 'persona') return false;
  if (post.audience && PRIVATE_POST_AUDIENCES.has(String(post.audience).toLowerCase())) return false;
  if (post.visibility && PRIVATE_POST_VISIBILITIES.has(String(post.visibility).toLowerCase())) return false;
  if (post.audience && !PUBLIC_POST_AUDIENCES.has(String(post.audience).toLowerCase())) return false;
  if (post.visibility && !PUBLIC_POST_VISIBILITIES.has(String(post.visibility).toLowerCase())) return false;
  return true;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textMentionsUsername(text, username) {
  if (!text || !username) return false;
  const re = new RegExp(`(?:^|[^a-z0-9_])@${escapeRegExp(username)}(?![a-z0-9_])`, 'i');
  return re.test(String(text));
}

/** Whether a plan can still be joined or come to: open, and not over (its row stays `open` until the job ends it). */
function planIsOpen(plan, planPost) {
  const ends = Date.parse(planPost?.event_end_date || planPost?.event_date || '');
  return plan?.status === 'open' && !(Number.isFinite(ends) && ends <= Date.now());
}

function normalizeCategory(value) {
  return String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

// "@handle" in a post's or reply's words (never the middle of an email address), and how many are looked up.
const MENTION_RE = /(?:^|[^a-z0-9_@])@([a-z0-9_]{3,40})(?![a-z0-9_])/gi;
const MAX_MENTIONS = 10;

/**
 * The published businesses these words mention by @username. A post keeps them in
 * `post_metadata.mentioned_business_ids` and a reply in `mentioned_business_ids`, so the business finds the mention in
 * its inbox and may reply to it. No read when nothing is mentioned; a failed read mentions nobody and never fails the
 * post or reply.
 */
async function mentionedBusinessIds(...texts) {
  const handles = new Set();
  for (const text of texts) {
    for (const match of String(text || '').matchAll(MENTION_RE)) {
      if (handles.size < MAX_MENTIONS) handles.add(match[1].toLowerCase());
    }
  }
  if (handles.size === 0) return [];
  try {
    const { data: accounts, error } = await supabaseAdmin
      .from('User')
      .select('id')
      .in('username', [...handles])
      .eq('account_type', 'business');
    if (error) throw error;
    const ids = (accounts || []).map((account) => account.id);
    if (ids.length === 0) return [];
    const { data: published, error: profileError } = await supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id')
      .in('business_user_id', ids)
      .eq('is_published', true);
    if (profileError) throw profileError;
    return (published || []).map((profile) => String(profile.business_user_id));
  } catch (err) {
    logger.warn('businessPulseReplies.mentions_read_failed', { error: err.message });
    return [];
  }
}

/** Whether the reply being answered is in a thread this business is already in (its own reply, or one above or beside it). */
async function inOwnThread(postId, businessId, parentComment) {
  const { data, error } = await supabaseAdmin
    .from('PostComment')
    .select('id, parent_comment_id, user_id, identity_context_type')
    .eq('post_id', postId)
    .eq('is_deleted', false)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw new Error(`Failed to read the thread: ${error.message}`);
  const parents = new Map((data || []).map((row) => [String(row.id), row.parent_comment_id ? String(row.parent_comment_id) : null]));
  const rootOf = (id) => {
    let at = String(id);
    const seen = new Set();
    while (parents.get(at) && !seen.has(at)) {
      seen.add(at);
      at = parents.get(at);
    }
    return at;
  };
  const root = rootOf(parentComment.id);
  return (data || []).some((row) => isBusinessCommentRow(row) && String(row.user_id) === String(businessId) && rootOf(row.id) === root);
}

/**
 * Rolling 7-day quota summary for unsolicited (`organic_match`) business replies: the replies sent, counted from the
 * audit lines insert_business_post_comment writes, so one taken down afterwards still counts.
 */
async function getWeeklyReplyQuota(businessId) {
  const limit = getWeeklyReplyLimit();
  const sinceIso = new Date(Date.now() - ROLLING_WEEK_MS).toISOString();
  const { data, error } = await supabaseAdmin
    .from('BusinessAuditLog')
    .select('id, created_at')
    .eq('business_user_id', businessId)
    .eq('action', 'pulse.reply')
    .eq('metadata->>reply_basis', 'organic_match')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: true });

  if (error) {
    logger.warn('businessPulseReplies.quota_read_failed', { businessId, error: error.message });
    throw Object.assign(new Error('Could not check weekly reply quota.'), { statusCode: 503 });
  }

  const rows = data || [];
  const used = rows.length;
  const oldestAt = rows[0]?.created_at ? new Date(rows[0].created_at).getTime() : null;
  const resetsAt = oldestAt && Number.isFinite(oldestAt)
    ? new Date(oldestAt + ROLLING_WEEK_MS).toISOString()
    : null;

  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resets_at: resetsAt,
  };
}

/**
 * Determine why a verified business is eligible to reply to `post` (in priority order):
 *   1. 'mention'
 *   2. 'place_tag'
 *   3. 'thread_followup'
 *   4. 'organic_match'
 *   else null.
 */
async function evaluateReplyEligibility({ post, businessId, businessUsername = null, parentComment = null }) {
  if (!isPostPubliclyEligible(post)) return null;
  const bizIdStr = String(businessId);

  // 1. Direct mention in the post (kept when it was written, or in its words) or in any non-deleted comment on it.
  const postMentionedIds = Array.isArray(post.post_metadata?.mentioned_business_ids)
    ? post.post_metadata.mentioned_business_ids.map(String)
    : [];
  if (
    postMentionedIds.includes(bizIdStr)
    || textMentionsUsername(post.content, businessUsername)
    || textMentionsUsername(post.title, businessUsername)
  ) {
    return 'mention';
  }

  const [commentMentionsRes, teamRes, locationsRes, profileRes] = await Promise.all([
    supabaseAdmin
      .from('PostComment')
      .select('id, user_id')
      .eq('post_id', post.id)
      .eq('is_deleted', false)
      .contains('mentioned_business_ids', [bizIdStr])
      .limit(50),
    supabaseAdmin
      .from('BusinessTeam')
      .select('user_id')
      .eq('business_user_id', bizIdStr)
      .eq('is_active', true),
    supabaseAdmin
      .from('BusinessLocation')
      .select('id, place_ref, location, is_active')
      .eq('business_user_id', bizIdStr)
      .eq('is_active', true),
    supabaseAdmin
      .from('BusinessProfile')
      .select('categories, service_area')
      .eq('business_user_id', bizIdStr)
      .maybeSingle(),
  ]);

  // The business's own people don't invite it into someone else's post by mentioning it there.
  const team = new Set((teamRes.data || []).map((member) => String(member.user_id)));
  if ((commentMentionsRes.data || []).some((row) => !team.has(String(row.user_id)))) {
    return 'mention';
  }

  // 2. Place tag: post.place_ref matches an active BusinessLocation of this business.
  const activeLocations = locationsRes.data || [];
  if (post.place_ref && activeLocations.length > 0) {
    const postRef = String(post.place_ref).trim();
    for (const loc of activeLocations) {
      if (loc.place_ref && String(loc.place_ref).trim() === postRef) {
        return 'place_tag';
      }
    }
  }

  // 3. Thread follow-up: answering someone in a thread this business is already in. Anyone else's thread on the post
  // is a new, unsolicited reply (below).
  if (parentComment && String(parentComment.user_id) !== bizIdStr && await inOwnThread(post.id, bizIdStr, parentComment)) {
    return 'thread_followup';
  }

  // 4. Organic match: explicit matched_business_ids OR active category + distance within 14 days on open post.
  const matchedIds = Array.isArray(post.matched_business_ids) ? post.matched_business_ids.map(String) : [];
  if (matchedIds.includes(bizIdStr)) {
    return 'organic_match';
  }

  const postCategory = normalizeCategory(post.service_category);
  const profile = profileRes.data || null;
  const bizCategories = Array.isArray(profile?.categories) ? profile.categories.map(normalizeCategory) : [];
  const postState = post.state || 'open';
  const postCreatedMs = post.created_at ? new Date(post.created_at).getTime() : 0;
  const withinAge = postCreatedMs > 0 && (Date.now() - postCreatedMs) <= ORGANIC_MATCH_MAX_AGE_MS;

  if (postCategory && bizCategories.includes(postCategory) && postState === 'open' && withinAge) {
    const postLat = Number(post.latitude);
    const postLng = Number(post.longitude);
    if (Number.isFinite(postLat) && Number.isFinite(postLng)) {
      const configuredRadius = Number(profile?.service_area?.radius_miles || profile?.service_radius_miles || 0);
      const maxMiles = Math.max(Number.isFinite(configuredRadius) ? configuredRadius : 0, 15);
      for (const loc of activeLocations) {
        const pt = parsePostGISPoint(loc.location);
        if (pt && haversineMiles(postLat, postLng, pt.latitude, pt.longitude) <= maxMiles) {
          return 'organic_match';
        }
      }
    }
  }

  return null;
}

/**
 * Validate optional single business action attachment on a Pulse reply.
 */
async function validateReplyAttachment(businessId, attachment) {
  if (attachment == null) return { ok: true, value: null };
  if (typeof attachment !== 'object' || Array.isArray(attachment)) {
    return { ok: false, status: 400, code: 'INVALID_ATTACHMENT', error: 'Attachment must be a valid action object.' };
  }

  const type = String(attachment.type || '').trim();
  if (type === 'business_page') {
    return { ok: true, value: { type: 'business_page' } };
  }
  if (type === 'message_quote') {
    return { ok: true, value: { type: 'message_quote' } };
  }
  if (type === 'catalog_item') {
    const itemId = String(attachment.id || '').trim();
    if (!UUID_RE.test(itemId)) {
      return { ok: false, status: 400, code: 'INVALID_ATTACHMENT', error: 'Choose a valid catalog item.' };
    }
    const { data: item, error } = await supabaseAdmin
      .from('BusinessCatalogItem')
      .select('id, status')
      .eq('id', itemId)
      .eq('business_user_id', businessId)
      .maybeSingle();
    if (error) {
      return { ok: false, status: 503, code: 'ATTACHMENT_CHECK_UNAVAILABLE', error: 'Could not verify catalog item.' };
    }
    if (!item || item.status !== 'active') {
      return { ok: false, status: 400, code: 'INVALID_ATTACHMENT', error: 'That catalog item is not active for this business.' };
    }
    return { ok: true, value: { type: 'catalog_item', id: item.id } };
  }
  if (type === 'plan') {
    const planId = String(attachment.plan_id || attachment.id || '').trim();
    if (!UUID_RE.test(planId)) {
      return { ok: false, status: 400, code: 'INVALID_ATTACHMENT', error: 'Choose a valid plan.' };
    }
    const { data: plan, error } = await supabaseAdmin
      .from('Plan')
      .select('post_id, status')
      .eq('post_id', planId)
      .eq('business_user_id', businessId)
      .maybeSingle();
    if (error) {
      return { ok: false, status: 503, code: 'ATTACHMENT_CHECK_UNAVAILABLE', error: 'Could not verify plan.' };
    }
    const { data: planPost, error: planPostError } = plan
      ? await supabaseAdmin.from('Post').select('event_date, event_end_date').eq('id', plan.post_id).maybeSingle()
      : { data: null, error: null };
    if (planPostError) {
      return { ok: false, status: 503, code: 'ATTACHMENT_CHECK_UNAVAILABLE', error: 'Could not verify plan.' };
    }
    if (!plan || !planIsOpen(plan, planPost)) {
      return { ok: false, status: 400, code: 'INVALID_ATTACHMENT', error: 'That plan is no longer open for this business.' };
    }
    return { ok: true, value: { type: 'plan', plan_id: plan.post_id } };
  }
  if (type === 'booking_link') {
    if (!isLaunchFeatureEnabled('public_scheduling')) {
      return { ok: false, status: 400, code: 'ACTION_TYPE_UNAVAILABLE', error: 'Booking links are not enabled right now.' };
    }
    const eventTypeId = String(attachment.event_type_id || attachment.id || '').trim();
    if (!UUID_RE.test(eventTypeId)) {
      return { ok: false, status: 400, code: 'INVALID_ATTACHMENT', error: 'Choose a valid booking type.' };
    }
    const { data: et, error } = await supabaseAdmin
      .from('EventType')
      .select('id, is_active, visibility')
      .eq('id', eventTypeId)
      .eq('owner_type', 'business')
      .eq('owner_id', businessId)
      .maybeSingle();
    if (error) {
      return { ok: false, status: 503, code: 'ATTACHMENT_CHECK_UNAVAILABLE', error: 'Could not verify booking type.' };
    }
    if (!et || et.is_active !== true || et.visibility !== 'public') {
      return { ok: false, status: 400, code: 'INVALID_ATTACHMENT', error: 'That booking link is not active for this business.' };
    }
    return { ok: true, value: { type: 'booking_link', event_type_id: et.id } };
  }

  return { ok: false, status: 400, code: 'INVALID_ATTACHMENT', error: 'Unsupported attachment type.' };
}

/**
 * Full server-side creation flow for `POST /api/posts/:id/comments` with `postAs: 'business'`.
 */
async function createBusinessReply({
  post,
  parentComment = null,
  actorUserId,
  businessId,
  comment,
  attachment = null,
  clientRequestId = null,
}) {
  if (!(await isFeatureEnabled('business_pulse_replies', actorUserId))) {
    return { ok: false, status: 404, code: 'FEATURE_UNAVAILABLE', error: 'Business Pulse replies are not available right now.' };
  }

  const acting = await actingForBusiness({
    businessUserId: businessId,
    actorUserId,
    permission: 'pulse.reply',
    needsVerified: true,
  });
  if (!acting.ok) {
    return { ok: false, status: acting.status, code: acting.code, error: acting.error };
  }

  const normalizedComment = typeof comment === 'string' ? comment.trim() : '';
  if (!normalizedComment) {
    return { ok: false, status: 400, code: 'COMMENT_EMPTY', error: 'Reply text is required.' };
  }
  if (normalizedComment.length > MAX_COMMENT_LENGTH) {
    return {
      ok: false,
      status: 400,
      code: 'COMMENT_TOO_LONG',
      error: `Business replies must be ${MAX_COMMENT_LENGTH} characters or fewer.`,
    };
  }
  if (EXTERNAL_URL_RE.test(normalizedComment)) {
    return {
      ok: false,
      status: 400,
      code: 'EXTERNAL_LINKS_NOT_ALLOWED',
      error: 'Use the Attach Action button instead of pasting links.',
    };
  }

  // Bidirectional block check: neither the business nor the acting staff member may be blocked with the post or parent author.
  const blockChecks = [
    blockService.isBlocked(businessId, post.user_id),
    blockService.isBlocked(actorUserId, post.user_id),
  ];
  if (parentComment && parentComment.user_id && String(parentComment.user_id) !== String(post.user_id)) {
    blockChecks.push(
      blockService.isBlocked(businessId, parentComment.user_id),
      blockService.isBlocked(actorUserId, parentComment.user_id),
    );
  }
  // The blocks, why the business may reply and its attachment don't wait on each other: read together, refused in
  // this order.
  const [blockResults, replyBasis, validatedAttachment] = await Promise.all([
    Promise.all(blockChecks),
    evaluateReplyEligibility({
      post,
      businessId,
      businessUsername: acting.business.username,
      parentComment,
    }),
    validateReplyAttachment(businessId, attachment),
  ]);
  if (blockResults.some(Boolean)) {
    return { ok: false, status: 403, code: 'USER_BLOCKED', error: "You can't reply to this post." };
  }
  if (!replyBasis) {
    return {
      ok: false,
      status: 403,
      code: 'BUSINESS_REPLY_NOT_ELIGIBLE',
      error: "Businesses can reply when they're mentioned or when a nearby post asks for their category.",
    };
  }

  if (!validatedAttachment.ok) return validatedAttachment;

  const commentId = deterministicBusinessCommentId(post.id, businessId, clientRequestId);
  const weeklyLimit = getWeeklyReplyLimit();

  // Atomic advisory-locked insert (enforces 1 top-level, 4 total, and rolling 7-day organic_match cap). It writes the
  // reply's `pulse.reply` audit line and answers with the saved row.
  const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc('insert_business_post_comment', {
    p_comment_id: commentId,
    p_post_id: post.id,
    p_business_id: businessId,
    p_actor_user_id: actorUserId,
    p_comment: normalizedComment,
    p_parent_comment_id: parentComment?.id || null,
    p_reply_basis: replyBasis,
    p_attachment: validatedAttachment.value,
    p_weekly_limit: weeklyLimit,
  });

  if (rpcError) {
    if (rpcError.message?.includes('POST_COMMENT_RATE_LIMIT')) {
      return { ok: false, status: 429, code: 'POST_COMMENT_RATE_LIMIT', error: 'You are commenting too quickly. Please wait a moment before posting again.' };
    }
    logger.error('businessPulseReplies.rpc_failed', { error: rpcError.message, postId: post.id, businessId });
    return { ok: false, status: 500, code: 'COMMENT_CREATE_FAILED', error: 'Failed to create reply.' };
  }

  if (!rpcResult || rpcResult.ok !== true) {
    const code = rpcResult?.code || 'COMMENT_CREATE_FAILED';
    if (code === 'BUSINESS_ALREADY_REPLIED') {
      return { ok: false, status: 409, code, error: 'This business has already replied to this post.' };
    }
    if (code === 'BUSINESS_THREAD_CAP') {
      return {
        ok: false,
        status: 429,
        code,
        error: 'This business has reached the follow-up limit on this post.',
        used: rpcResult.used ?? MAX_POST_REPLIES,
        limit: rpcResult.limit ?? MAX_POST_REPLIES,
      };
    }
    if (code === 'BUSINESS_WEEKLY_REPLY_CAP') {
      return {
        ok: false,
        status: 429,
        code,
        error: `You've used all ${rpcResult.limit ?? weeklyLimit} weekly replies to matched posts. Replies to direct mentions are always unlimited.`,
        used: rpcResult.used ?? weeklyLimit,
        limit: rpcResult.limit ?? weeklyLimit,
        resets_at: rpcResult.resets_at || null,
      };
    }
    return { ok: false, status: 500, code, error: 'Failed to create reply.' };
  }

  const saved = rpcResult.comment;
  if (!saved?.id) {
    logger.error('businessPulseReplies.no_row_after_insert', { insertedId: rpcResult.comment_id || commentId, postId: post.id });
    return { ok: false, status: 500, code: 'COMMENT_CREATE_FAILED', error: 'Failed to load created reply.' };
  }

  if (rpcResult.idempotent) {
    if (
      String(saved.post_id) !== String(post.id)
      || String(saved.user_id) !== String(businessId)
      || String(saved.actor_user_id || '') !== String(actorUserId)
      || saved.comment !== normalizedComment
      || (saved.parent_comment_id || null) !== (parentComment?.id || null)
    ) {
      return {
        ok: false,
        status: 409,
        code: 'CONFLICT_RETRY',
        error: 'This comment request was already used for a different comment.',
      };
    }
    return { ok: true, idempotent: true, comment: saved, business: acting.business, replyBasis: saved.reply_basis || replyBasis };
  }

  return { ok: true, idempotent: false, comment: saved, business: acting.business, replyBasis };
}

/**
 * Batch-hydrate business author cards, action attachments, and `can_delete` flags
 * for any business comments in a comment list. Strips `actor_user_id` on every row.
 */
async function prepareBusinessCommentHydration(comments, { postId, viewerUserId }) {
  const bizComments = (comments || []).filter(isBusinessCommentRow);
  if (bizComments.length === 0) return null;

  const businessIds = [...new Set(bizComments.map((c) => String(c.user_id)).filter(Boolean))];
  const catalogIds = [];
  const planIds = [];
  const eventTypeIds = [];

  for (const c of bizComments) {
    const att = c.attachment;
    if (!att || typeof att !== 'object') continue;
    if (att.type === 'catalog_item' && UUID_RE.test(String(att.id || ''))) catalogIds.push(String(att.id));
    if (att.type === 'plan' && UUID_RE.test(String(att.plan_id || att.id || ''))) planIds.push(String(att.plan_id || att.id));
    if (att.type === 'booking_link' && UUID_RE.test(String(att.event_type_id || att.id || ''))) eventTypeIds.push(String(att.event_type_id || att.id));
  }

  const [
    bizUsersRes,
    bizProfilesRes,
    catalogRes,
    plansRes,
    planPostsRes,
    eventTypesRes,
    deletableBizIds,
    originMarks,
  ] = await Promise.all([
    supabaseAdmin
      .from('User')
      .select('id, name, username, profile_picture_url, account_type')
      .in('id', businessIds),
    supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id, verification_status, is_published')
      .in('business_user_id', businessIds),
    catalogIds.length
      ? supabaseAdmin.from('BusinessCatalogItem').select('id, business_user_id, name, price_cents, status').in('id', [...new Set(catalogIds)])
      : Promise.resolve({ data: [] }),
    planIds.length
      ? supabaseAdmin.from('Plan').select('post_id, business_user_id, status, place_name').in('post_id', [...new Set(planIds)])
      : Promise.resolve({ data: [] }),
    planIds.length
      ? supabaseAdmin.from('Post').select('id, title, event_date, event_end_date').in('id', [...new Set(planIds)])
      : Promise.resolve({ data: [] }),
    eventTypeIds.length
      ? supabaseAdmin.from('EventType').select('id, owner_id, name, slug, price_cents, default_duration, is_active, visibility, page:page_id (slug, is_live)').in('id', [...new Set(eventTypeIds)])
      : Promise.resolve({ data: [] }),
    viewerUserId
      ? getBusinessIdsWithPermissions(viewerUserId, ['pulse.reply']).catch(() => [])
      : Promise.resolve([]),
    // The server's word that it showed them these businesses here; answers none when it can't be read.
    require('./businessCommerce/saleOrigin').marksOf(businessIds, { channels: ['pulse_reply'], userId: viewerUserId }),
  ]);

  const userMap = new Map((bizUsersRes.data || []).map((u) => [String(u.id), u]));
  const profileMap = new Map((bizProfilesRes.data || []).map((p) => [String(p.business_user_id), p]));
  const catalogMap = new Map((catalogRes.data || []).map((i) => [String(i.id), i]));
  const planMap = new Map((plansRes.data || []).map((p) => [String(p.post_id), p]));
  const planPostMap = new Map((planPostsRes.data || []).map((p) => [String(p.id), p]));
  const eventTypeMap = new Map((eventTypesRes.data || []).map((e) => [String(e.id), e]));
  const deletableSet = new Set((deletableBizIds || []).map(String));

  return {
    postId: postId ? String(postId) : null,
    userMap,
    profileMap,
    catalogMap,
    planMap,
    planPostMap,
    eventTypeMap,
    deletableSet,
    originMarks,
  };
}

function hydrateBusinessAttachment(rawAttachment, business, ctx) {
  if (!rawAttachment || typeof rawAttachment !== 'object') return null;
  const type = String(rawAttachment.type || '').trim();
  const bizHref = business.username ? `/b/${business.username}` : null;

  if (type === 'business_page') {
    return {
      type: 'business_page',
      business_id: business.id,
      label: 'View business page',
      sublabel: business.name,
      status: business.published ? 'active' : 'ended',
      href: bizHref,
    };
  }

  if (type === 'message_quote') {
    const query = ctx.postId ? `?postId=${encodeURIComponent(ctx.postId)}` : '';
    return {
      type: 'message_quote',
      business_id: business.id,
      label: 'Message for a quote',
      sublabel: business.name,
      status: business.published ? 'active' : 'ended',
      href: `/app/businesses/${business.id}/inbox/start${query}`,
    };
  }

  if (type === 'catalog_item') {
    const item = ctx.catalogMap.get(String(rawAttachment.id || ''));
    const active = Boolean(item && String(item.business_user_id) === business.id && item.status === 'active');
    const priceLabel = item?.price_cents != null ? ` · ${money(item.price_cents)}` : '';
    return {
      type: 'catalog_item',
      id: rawAttachment.id || null,
      business_id: business.id,
      label: item ? `${item.name}${priceLabel}` : 'Catalog item',
      sublabel: active ? business.name : 'No longer available',
      status: active ? 'active' : 'ended',
      href: active && bizHref ? `${bizHref}?item=${encodeURIComponent(item.id)}` : null,
    };
  }

  if (type === 'plan') {
    const planId = String(rawAttachment.plan_id || rawAttachment.id || '');
    const plan = ctx.planMap.get(planId);
    const planPost = ctx.planPostMap.get(planId);
    const active = Boolean(plan && String(plan.business_user_id) === business.id && planIsOpen(plan, planPost));
    return {
      type: 'plan',
      plan_id: planId || null,
      business_id: business.id,
      label: planPost?.title || plan?.place_name || 'Upcoming plan',
      sublabel: active ? business.name : 'Plan ended',
      status: active ? 'active' : 'ended',
      href: active ? `/plans/${planId}` : null,
    };
  }

  if (type === 'booking_link') {
    const eventTypeId = String(rawAttachment.event_type_id || rawAttachment.id || '');
    const et = ctx.eventTypeMap.get(eventTypeId);
    const schedulingOn = isLaunchFeatureEnabled('public_scheduling');
    const active = Boolean(schedulingOn && et && String(et.owner_id) === business.id && et.is_active && et.visibility === 'public');
    return {
      type: 'booking_link',
      event_type_id: eventTypeId || null,
      business_id: business.id,
      label: et ? `Book ${et.name}` : 'Book appointment',
      sublabel: active ? `${et.default_duration} min · ${business.name}` : 'Booking unavailable',
      status: active ? 'active' : 'ended',
      // Its own booking page (/book/:page/:type) while that page is live; the business's page otherwise.
      href: !active ? null : et.page?.is_live && et.page.slug && et.slug
        ? `/book/${encodeURIComponent(et.page.slug)}/${encodeURIComponent(et.slug)}` : bizHref,
    };
  }

  return null;
}

/**
 * Serialize a business PostComment row for public/viewer responses.
 * Always strips `actor_user_id` so staff identity is never exposed.
 */
function presentBusinessComment(comment, ctx) {
  const {
    author: _rawAuthor,
    actor_user_id: _actorUserId,
    attachment: rawAttachment,
    ...safe
  } = comment;

  const businessId = String(comment.user_id || comment.identity_context_id || '');
  const u = ctx?.userMap?.get(businessId);
  const profile = ctx?.profileMap?.get(businessId);
  const name = u?.name || 'Verified business';
  const username = u?.username || null;
  const avatarUrl = u?.profile_picture_url || null;
  const verified = isVerifiedAndPublished(profile);
  const published = profile?.is_published === true;
  const href = username ? `/b/${username}` : null;

  const businessInfo = { id: businessId, name, username, published };

  return {
    ...safe,
    identity_context_type: 'business',
    reply_basis: comment.reply_basis || null,
    author: {
      kind: 'business',
      id: businessId,
      name,
      username,
      displayName: name,
      avatar_url: avatarUrl,
      avatarUrl,
      profile_picture_url: avatarUrl,
      verified,
      href,
      ...(ctx?.originMarks?.has(businessId) ? { origin_marks: ctx.originMarks.get(businessId) } : {}),
    },
    attachment: hydrateBusinessAttachment(rawAttachment, businessInfo, ctx || {
      postId: null, catalogMap: new Map(), planMap: new Map(), planPostMap: new Map(), eventTypeMap: new Map(),
    }),
    can_delete: Boolean(ctx?.deletableSet?.has(businessId)),
  };
}

/**
 * Check if `userId` is authorized to delete a business comment.
 */
async function canDeleteBusinessComment(comment, userId) {
  if (!isBusinessCommentRow(comment) || !userId) return false;
  const businessId = comment.user_id || comment.identity_context_id;
  if (!businessId) return false;
  const acting = await actingForBusiness({
    businessUserId: businessId,
    actorUserId: userId,
    permission: 'pulse.reply',
    needsVerified: false,
  });
  return acting.ok;
}

/**
 * List available attachment items a verified business can attach to a Pulse reply.
 */
async function getReplyAttachmentChoices(businessId) {
  const schedulingOn = isLaunchFeatureEnabled('public_scheduling');
  const [catalogRes, plansRes, eventTypesRes] = await Promise.all([
    supabaseAdmin
      .from('BusinessCatalogItem')
      .select('id, name, kind, price_cents')
      .eq('business_user_id', businessId)
      .eq('status', 'active')
      .order('sort_order', { ascending: true })
      .limit(20),
    supabaseAdmin
      .from('Plan')
      .select('post_id, place_name, status')
      .eq('business_user_id', businessId)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(10),
    schedulingOn
      ? supabaseAdmin
        .from('EventType')
        .select('id, name, slug, default_duration, price_cents')
        .eq('owner_type', 'business')
        .eq('owner_id', businessId)
        .eq('is_active', true)
        .eq('visibility', 'public')
        .order('sort_order', { ascending: true })
        .limit(10)
      : Promise.resolve({ data: [] }),
  ]);

  const planIds = (plansRes.data || []).map((p) => p.post_id).filter(Boolean);
  let planTitleMap = new Map();
  if (planIds.length) {
    const { data: posts } = await supabaseAdmin.from('Post').select('id, title, event_date, event_end_date').in('id', planIds);
    planTitleMap = new Map((posts || []).map((p) => [String(p.id), p]));
  }

  return {
    catalog_items: (catalogRes.data || []).map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      price_cents: item.price_cents,
      label: item.price_cents != null ? `${item.name} · ${money(item.price_cents)}` : item.name,
    })),
    plans: (plansRes.data || []).filter((plan) => planIsOpen(plan, planTitleMap.get(String(plan.post_id)))).map((plan) => {
      const p = planTitleMap.get(String(plan.post_id));
      return {
        plan_id: plan.post_id,
        title: p?.title || plan.place_name || 'Upcoming plan',
        event_date: p?.event_date || null,
      };
    }),
    booking_links: (eventTypesRes.data || []).map((et) => ({
      event_type_id: et.id,
      name: et.name,
      default_duration: et.default_duration,
      price_cents: et.price_cents,
    })),
  };
}

/**
 * Return verified businesses the signed-in user manages (with `pulse.reply`)
 * that are eligible to reply on `post`, along with quota & attachment choices.
 */
async function getEligibleBusinessesForPost(post, actorUserId) {
  if (!actorUserId || !isPostPubliclyEligible(post)) return [];
  if (!(await isFeatureEnabled('business_pulse_replies', actorUserId))) return [];

  const bizIds = await getBusinessIdsWithPermissions(actorUserId, ['pulse.reply']).catch(() => []);
  if (!bizIds.length) return [];

  const [usersRes, profilesRes, existingRes] = await Promise.all([
    supabaseAdmin
      .from('User')
      .select('id, name, username, profile_picture_url, account_type')
      .in('id', bizIds)
      .eq('account_type', 'business'),
    supabaseAdmin
      .from('BusinessProfile')
      .select('business_user_id, verification_status, is_published')
      .in('business_user_id', bizIds),
    supabaseAdmin
      .from('PostComment')
      .select('id, user_id, parent_comment_id')
      .eq('post_id', post.id)
      .in('user_id', bizIds)
      .eq('identity_context_type', 'business')
      .eq('is_deleted', false),
  ]);

  const userMap = new Map((usersRes.data || []).map((u) => [String(u.id), u]));
  const profileMap = new Map((profilesRes.data || []).map((p) => [String(p.business_user_id), p]));
  const existingByBiz = new Map();
  for (const row of existingRes.data || []) {
    const key = String(row.user_id);
    if (!existingByBiz.has(key)) existingByBiz.set(key, []);
    existingByBiz.get(key).push(row);
  }

  const options = [];
  for (const rawId of bizIds) {
    const bizId = String(rawId);
    const u = userMap.get(bizId);
    const p = profileMap.get(bizId);
    if (!u || !isVerifiedAndPublished(p)) continue;

    const blocked = (await blockService.isBlocked(bizId, post.user_id))
      || (await blockService.isBlocked(actorUserId, post.user_id));
    if (blocked) continue;

    const replyBasis = await evaluateReplyEligibility({
      post,
      businessId: bizId,
      businessUsername: u.username,
    });
    const priorRows = existingByBiz.get(bizId) || [];
    const alreadyRepliedTopLevel = priorRows.some((r) => !r.parent_comment_id);
    const totalRepliesOnPost = priorRows.length;
    if (!replyBasis && totalRepliesOnPost === 0) continue;

    const [weeklyReplies, attachmentChoices] = await Promise.all([
      getWeeklyReplyQuota(bizId),
      getReplyAttachmentChoices(bizId),
    ]);

    const effectiveBasis = replyBasis || 'thread_followup';
    const cappedOut = effectiveBasis === 'organic_match' && weeklyReplies.remaining <= 0;
    const canReplyTopLevel = !alreadyRepliedTopLevel && totalRepliesOnPost < MAX_POST_REPLIES && !cappedOut;
    const canReplyFollowup = totalRepliesOnPost > 0 && totalRepliesOnPost < MAX_POST_REPLIES;

    options.push({
      business_id: bizId,
      name: u.name || 'Business',
      username: u.username || null,
      avatar_url: u.profile_picture_url || null,
      verified: true,
      reply_basis: effectiveBasis,
      already_replied: alreadyRepliedTopLevel,
      total_replies_on_post: totalRepliesOnPost,
      can_reply: canReplyTopLevel,
      can_reply_followup: canReplyFollowup,
      weekly_replies: weeklyReplies,
      attachment_choices: attachmentChoices,
    });
  }

  return options;
}

module.exports = {
  MAX_COMMENT_LENGTH,
  MAX_POST_REPLIES,
  EXTERNAL_URL_RE,
  getWeeklyReplyLimit,
  isBusinessCommentRow,
  isPostPubliclyEligible,
  mentionedBusinessIds,
  planIsOpen,
  getWeeklyReplyQuota,
  evaluateReplyEligibility,
  validateReplyAttachment,
  createBusinessReply,
  prepareBusinessCommentHydration,
  presentBusinessComment,
  canDeleteBusinessComment,
  getReplyAttachmentChoices,
  getEligibleBusinessesForPost,
};
