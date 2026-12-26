'use strict';

// Pulse, reinvented, phase 3: replies people can see on a Moment (coord CONTRACT 8a; founder's decision 3). On a Friends
// Moment they show under it; on a Nearby Moment only if its author chose so for that Moment; never on a made-up-name
// Moment. They are kept as Pulse replies are (PostComment on the Moment's own row) and use Pulse's report flow
// (postReportService) and remove (is_deleted). Today's reply routes never open a Moment (readAccess.canReadPost refuses
// every Moment row), so nothing of today's shows them. Today's private reply to chat stays as it is.

const { createHash } = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const postReportService = require('../postReportService');
const { nameFor } = require('../chatPeople');

const PAGE = 30;
const MAX_TEXT = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Required when used: momentStore requires this file for its answers.
// eslint-disable-next-line global-require
const momentStore = () => require('../moments/momentStore');
// eslint-disable-next-line global-require
const play = () => require('./play');

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/**
 * Whether a Moment would show its replies by its own settings: never under a made-up name; else its author's choice, or
 * Friends and a business's own by default. `shownNow` adds the author's switch.
 */
function shownOn(row) {
  const store = momentStore();
  // eslint-disable-next-line global-require
  if (require('../penName').isPenNameRow(row)) return false;
  const chosen = store.meta(row).replies_shown;
  // A business answers its customers' questions where everyone can read them, unless its team chose otherwise.
  // eslint-disable-next-line global-require
  return typeof chosen === 'boolean' ? chosen : row.audience === 'connections' || require('../moments/businessMoments').isBusinessMomentRow(row);
}

/**
 * Whether a Moment shows its replies now (LEAD-3, 05:09): only while the switch is on for its author too, so nobody
 * writes where the author can neither see nor remove it. The switch read is cached per person. Turned off, the replies
 * stay stored and hidden.
 */
async function shownNow(row) {
  return shownOn(row) && momentStore().reinventedOn(row.user_id);
}

/** The choice to keep when a Moment is posted (`replies_shown` in the body), or nothing to keep. */
function choiceAtPosting(value, { penName }) {
  if (penName || typeof value !== 'boolean') return {};
  return { replies_shown: value };
}

// The most replies, and pins, counted for one page.
const MAX_COUNTED = 5000;
// The most rows one read answers (the database's cap), whatever it asks for.
const ROWS_PER_READ = 1000;

/**
 * The rows of `build()` (a read in a stable order) up to `max`, a page at a time: asked for more in one read, it
 * stopped at the cap and the counts came out low. Answers { data, error } as one read does.
 */
async function upTo(max, build) {
  const rows = [];
  for (let from = 0; from < max; from += ROWS_PER_READ) {
    const { data, error } = await build().range(from, Math.min(from + ROWS_PER_READ, max) - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if ((data || []).length < ROWS_PER_READ) break;
  }
  return { data: rows, error: null };
}

/** Live replies on these Moments that this reader may see, counted by Moment id; one read for the page. */
async function countsFor(rows, viewerId) {
  const showing = await Promise.all(rows.map((row) => shownNow(row)));
  const shown = rows.filter((_, index) => showing[index]);
  const counts = new Map(shown.map((row) => [row.id, { shown: true, count: 0, pins: 0 }]));
  if (!shown.length) return counts;
  const ids = shown.map((row) => row.id);
  const [{ data, error }, pinRows, hidden] = await Promise.all([
    upTo(MAX_COUNTED, () => supabaseAdmin.from('PostComment').select('id, post_id, user_id').in('post_id', ids)
      .eq('is_deleted', false).eq('moderation_state', 'live').order('created_at', { ascending: true }).order('id', { ascending: true })),
    // Pins (CONTRACT 8b) are replies too: which of these replies are pins, read alongside.
    upTo(MAX_COUNTED, () => supabaseAdmin.from('PostPin').select('reply_id').in('post_id', ids)
      .order('created_at', { ascending: true }).order('reply_id', { ascending: true })),
    play().hiddenPeople(viewerId),
  ]);
  if (error) throw new Error(`Failed to count the replies: ${error.message}`);
  const pinIds = new Set((pinRows.data || []).map((pin) => pin.reply_id));
  for (const reply of data || []) {
    if (hidden.has(String(reply.user_id))) continue;
    const entry = counts.get(reply.post_id);
    entry.count += 1;
    if (pinIds.has(reply.id)) entry.pins += 1;
  }
  return counts;
}

/** A Moment's `replies` as a reader gets it (CONTRACT 8a). */
function repliesOf(row, counts) {
  const store = momentStore();
  const entry = counts.get(row.id) || { shown: false, count: 0, pins: 0 };
  return { shown: entry.shown, count: entry.count, pins: entry.pins, can_reply: entry.shown && store.momentState(row) === 'live' };
}

async function openFor(id, viewerId, liveOnly = true) {
  if (!UUID.test(String(id || ''))) throw fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  const store = momentStore();
  const row = await store.openMoment(id, viewerId, { liveOnly });
  // Another person's sealed Moment that hasn't opened: no replies or pins to read or leave yet (CONTRACT 8g).
  if (store.sealedFor(row, viewerId)) throw fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  return row;
}

/** GET /moments/:id/replies — the replies this reader may see, oldest first. */
async function list(id, viewerId, cursor) {
  const store = momentStore();
  const row = await openFor(id, viewerId);
  if (!(await shownNow(row))) return { replies: [], next_cursor: null };
  const offset = Math.max(0, Number.parseInt(cursor || '0', 10) || 0);
  // What this reader may see is chosen by the read itself (live replies and their own, never a hidden person's), so a
  // page is a full page and the next one starts where it ended. Chosen after the read, a page came back short or
  // empty with more still to come.
  const hidden = await play().hiddenPeople(viewerId);
  const UUID_ONLY = /^[0-9a-f-]{36}$/i;
  const hiddenIds = [...hidden].map(String).filter((id) => UUID_ONLY.test(id) && id !== String(viewerId));
  let query = supabaseAdmin.from('PostComment').select('id, user_id, comment, created_at, moderation_state, identity_context_type')
    .eq('post_id', row.id).eq('is_deleted', false).or(`moderation_state.eq.live,user_id.eq.${viewerId}`);
  if (hiddenIds.length) query = query.not('user_id', 'in', `(${hiddenIds.join(',')})`);
  const { data, error } = await query.order('created_at', { ascending: true }).order('id', { ascending: true }).range(offset, offset + PAGE);
  if (error) throw new Error(`Failed to load the replies: ${error.message}`);
  const own = store.isOwn(row, viewerId);
  const page = (data || []).slice(0, PAGE).filter((reply) => (reply.moderation_state === 'live' || String(reply.user_id) === String(viewerId))
    && !hidden.has(String(reply.user_id)));
  const authors = await store.loadAuthors(page.map((reply) => reply.user_id));
  return {
    replies: page.map((reply) => {
      const mine = String(reply.user_id) === String(viewerId)
        || (own && reply.identity_context_type === 'business' && String(reply.user_id) === String(row.business_author_id || row.user_id));
      return { id: reply.id, text: reply.comment, at: reply.created_at, author: authors.get(String(reply.user_id)) || null, mine, can_remove: mine || own };
    }),
    next_cursor: (data || []).length > PAGE ? String(offset + PAGE) : null,
  };
}

/**
 * The id a reply (or a pin, which is one) keeps through the retries of one send: from `client_request_id`, a UUID the
 * app makes for that tap, worked out as today's replies work theirs out (routes/posts.js), so the same send again finds
 * the same row. Null when none was sent (every send is then a new reply, as before); 400 for one that isn't a UUID.
 */
function replyIdOf(momentId, userId, requestId, code = 'REPLY_INVALID') {
  if (requestId == null || requestId === '') return null;
  if (!UUID.test(String(requestId))) throw fail(400, code, 'client_request_id must be a UUID.');
  return createHash('sha256')
    .update(`pantopus:post-comment:v1:${String(momentId).toLowerCase()}:${String(userId).toLowerCase()}:${String(requestId).toLowerCase()}`)
    .digest('hex').slice(0, 32);
}

/** POST /moments/:id/replies — { text, client_request_id?, acting_as_business_id? }: a public reply on a Moment. */
async function create(id, user, text, requestId = null, actingAsBusinessId = null) {
  const store = momentStore();
  const businessMoments = require('../moments/businessMoments');
  const { actingForBusiness, audit } = require('../businessActing');
  const { notifyBusinessTeam } = require('../businessNotifications');

  const words = typeof text === 'string' ? text.trim() : '';
  if (!words || words.length > MAX_TEXT) throw fail(400, 'REPLY_INVALID', `Write a reply of up to ${MAX_TEXT} characters.`);
  const row = await openFor(id, user.id);
  if (!(await shownNow(row))) throw fail(403, 'REPLIES_CLOSED', "Replies aren't shown on this Moment. Send a private reply instead.");
  if (store.momentState(row) !== 'live') throw fail(410, 'MOMENT_ENDED', 'This Moment has ended.');

  const isBusinessMoment = businessMoments.isBusinessMomentRow(row);
  const momentBusinessId = businessMoments.businessAuthorIdOf(row);

  let authorId = user.id;
  let businessReplyFields = {};
  if (actingAsBusinessId) {
    if (!UUID.test(String(actingAsBusinessId))) throw fail(400, 'REPLY_INVALID', 'Invalid business id.');
    if (!isBusinessMoment || String(momentBusinessId) !== String(actingAsBusinessId)) {
      throw fail(403, 'NOT_BUSINESS_MOMENT', 'A business can only reply as itself on its own Business Moment.');
    }
    let access = await actingForBusiness({
      businessUserId: actingAsBusinessId,
      actorUserId: user.id,
      permission: 'moments.post',
      needsVerified: true,
    });
    if (!access.ok && access.code === 'not_allowed') {
      access = await actingForBusiness({
        businessUserId: actingAsBusinessId,
        actorUserId: user.id,
        permission: 'pulse.reply',
        needsVerified: true,
      });
    }
    if (!access.ok) throw fail(access.status, access.code, access.error);
    authorId = String(actingAsBusinessId);
    businessReplyFields = {
      identity_context_type: 'business',
      identity_context_id: authorId,
      actor_user_id: user.id,
      reply_basis: 'thread_followup',
    };
  }

  // A send whose answer was lost, sent again, was kept as a second reply. With the app's id for the tap the row's own
  // id comes from it: the second send keeps nothing, and is answered with the reply the first one kept.
  const replyId = replyIdOf(row.id, authorId, requestId);
  const reply = { post_id: row.id, user_id: authorId, comment: words, ...businessReplyFields };
  const { data: added, error } = await (replyId
    ? supabaseAdmin.from('PostComment').upsert({ ...reply, id: replyId }, { onConflict: 'id', ignoreDuplicates: true })
    : supabaseAdmin.from('PostComment').insert(reply)).select('id, user_id, comment, created_at').maybeSingle();
  if (error) {
    if (/POST_COMMENT_RATE_LIMIT/.test(error.message || '')) throw fail(429, 'REPLY_RATE_LIMIT', 'You are replying too quickly. Please wait a moment.');
    throw new Error(`Failed to keep the reply: ${error.message}`);
  }
  let data = added;
  if (!data && replyId) {
    const { data: first, error: readError } = await supabaseAdmin.from('PostComment').select('id, user_id, comment, created_at')
      .eq('id', replyId).eq('post_id', row.id).eq('user_id', authorId).eq('is_deleted', false).maybeSingle();
    if (readError) throw new Error(`Failed to load the reply: ${readError.message}`);
    // The same id with other words, or for a reply since removed, is not that send again.
    if (!first || first.comment !== words) throw fail(409, 'REPLY_INVALID', 'This reply was already sent.');
    data = first;
  }
  if (!data) throw new Error('Failed to keep the reply: no row came back.');
  const authors = await store.loadAuthors([authorId]);
  const replyAuthor = authors.get(String(authorId)) || null;
  if (added) {
    logger.info('moments.reply_shown_added', { momentId: row.id, as_business: Boolean(actingAsBusinessId) });
    if (actingAsBusinessId) {
      await audit({
        businessUserId: authorId, actorUserId: user.id, action: 'moments.reply',
        targetType: 'PostComment', targetId: data.id, metadata: { moment_id: row.id },
      });
    }
    if (isBusinessMoment && momentBusinessId && !actingAsBusinessId) {
      const replierName = await nameFor(momentBusinessId, authorId, 'Someone nearby');
      const preview = words.length > 100 ? `${words.substring(0, 100)}…` : words;
      notifyBusinessTeam(momentBusinessId, {
        permissions: ['moments.post', 'pulse.reply'],
        excludeUserId: user.id,
        type: 'comment_replied',
        title: (business) => `${replierName} replied to ${business}'s Moment`,
        body: preview,
        icon: '💬',
        // The Moment itself: a post's link never opens one.
        link: `/app/moments/${row.id}`,
        metadata: { post_id: row.id, moment_id: row.id, comment_id: data.id },
        idempotencyKeyPrefix: `biz-moment-reply:${data.id}`,
      }).catch((notifyErr) => logger.warn('moments.business_reply_notify_failed', { momentId: row.id, error: notifyErr.message }));
    }
  }
  return { reply: { id: data.id, text: data.comment, at: data.created_at, author: replyAuthor, mine: true, can_remove: true } };
}

async function replyOn(row, replyId) {
  if (!UUID.test(String(replyId || ''))) throw fail(404, 'REPLY_NOT_FOUND', 'This reply could not be found.');
  const { data, error } = await supabaseAdmin.from('PostComment')
    .select('id, post_id, user_id, moderation_state, identity_context_type, identity_context_id')
    .eq('id', replyId).eq('post_id', row.id).eq('is_deleted', false).maybeSingle();
  if (error) throw new Error(`Failed to load the reply: ${error.message}`);
  if (!data) throw fail(404, 'REPLY_NOT_FOUND', 'This reply could not be found.');
  return data;
}

/** DELETE /moments/:id/replies/:reply — its writer, or the Moment's author, removes it. */
async function remove(id, replyId, viewerId) {
  const store = momentStore();
  if (!UUID.test(String(id || ''))) throw fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  const row = await store.loadMoment(id);
  if (!row) throw fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  await store.markOwn([row], viewerId);
  const reply = await replyOn(row, replyId);
  if (String(reply.user_id) !== String(viewerId) && !store.isOwn(row, viewerId)) throw fail(404, 'REPLY_NOT_FOUND', 'This reply could not be found.');
  const { error } = await supabaseAdmin.from('PostComment').update({ is_deleted: true }).eq('id', reply.id);
  if (error) throw new Error(`Failed to remove the reply: ${error.message}`);
  // A pin (CONTRACT 8b) is a reply: its voice or cutout file goes with it, whoever removes it. A failure is left to the
  // cleanup job, which deletes the files of removed pins.
  // eslint-disable-next-line global-require
  await require('./pins').replyRemoved(reply.id).catch((pinError) => logger.warn('moments.pin_file_left', { replyId: reply.id, error: pinError.message }));
  logger.info('moments.reply_shown_removed', { momentId: row.id, by_author: store.isOwn(row, viewerId) });
}

/** POST /moments/:id/replies/:reply/report — Pulse's reply report: the same reasons and the same review queue. */
async function report(id, replyId, viewerId, { reason, details }) {
  if (!postReportService.REPORT_REASONS.includes(reason)) throw fail(400, 'REPORT_INVALID', 'Choose a reason.');
  const row = await openFor(id, viewerId, false);
  const reply = await replyOn(row, replyId);
  if (String(reply.user_id) === String(viewerId)) throw fail(400, 'REPORT_INVALID', "You can't report your own reply.");
  await postReportService.fileReplyReport({ reply, userId: viewerId, reason, details: typeof details === 'string' ? details : null });
}

/** POST /moments/:id/replies-shown — { shown }: the author's choice for this Moment. */
async function setShown(id, viewerId, shown) {
  const store = momentStore();
  if (!UUID.test(String(id || ''))) throw fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  const row = await store.ownMoment(id, viewerId);
  if (!row) throw fail(404, 'MOMENT_NOT_FOUND', 'This Moment could not be found.');
  // eslint-disable-next-line global-require
  if (require('../penName').isPenNameRow(row)) throw fail(400, 'PEN_NAME_NO_REPLIES', 'A Moment under a made-up name takes no replies people can see.');
  const updated = await store.updateMoment(row, { moment: { replies_shown: Boolean(shown) } });
  if (!updated) throw fail(410, 'MOMENT_ENDED', 'This Moment has ended.');
  return updated;
}

module.exports = { shownOn, shownNow, choiceAtPosting, countsFor, repliesOf, list, create, remove, report, setShown, openFor, upTo, replyIdOf };
