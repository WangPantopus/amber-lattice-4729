/**
 * Admin Report Review Queue
 *
 * People who report someone, a post, a task or an item for sale are told "We will review it shortly". This is where a platform
 * admin sees those reports and marks each one resolved (acted on) or dismissed (no violation).
 * Mount at: app.use('/api/admin/reports', require('./routes/adminReports'));
 *
 * Endpoints:
 *   GET  /?status=pending            — Reports of people, posts, replies, tasks, items and neighbor messages, newest first
 *   POST /:kind/:reportId/resolve    — { outcome: 'resolved' | 'dismissed' }
 *   POST /post/:reportId/remove      — take the reported post down, then close its open reports
 *   POST /reply/:reportId/remove     — take the reported reply down, then close its open reports
 *   POST /train/:reportId/remove     — take the reported Support Train down for good, then close its open reports
 *   POST /listing/:reportId/remove   — take the reported item off sale for good, then close its open reports
 *   POST /user/:reportId/remove-review — take down the review a report is about, then close its open reports
 *   POST /post|reply/:reportId/writer — who wrote a made-up-name post or reply ({ reason }, logged)
 *   GET  /user/:reportId/card        — the one Christmas card a "Report this card" shares (logged per opening)
 *   GET  /user/:reportId/card/media/:fileId — that card's own photo or voice
 *
 * A reply's report is a PostReport row with the reply's comment_id (and its post's post_id): it is listed as kind
 * 'reply', never as a report on its post. The post or reply may be deleted since: the report says itself what it was about
 * (step 20261229300000), and of one under a made-up name only the name that was shown.
 *
 * Direct-message reports arrive as reports of the person (UserReport). A neighbor-message report is a flag on
 * the message itself (NeighborMessage.reported_at, free-text report_reason) with no review status, so it is
 * listed while pending but cannot be closed here yet.
 */

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const { requireAdmin } = require('../middleware/verifyToken');
const penName = require('../services/penName');
const logger = require('../utils/logger');
const notificationService = require('../services/notificationService');
const cardReports = require('../services/cardReports');
const cardMedia = require('../services/holidayCardMedia');

// All routes require auth + admin role
router.use(verifyToken, requireAdmin);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = new Set(['pending', 'reviewed', 'resolved', 'dismissed']);
const OUTCOMES = new Set(['resolved', 'dismissed']);
const REPORT_COLUMNS = 'id, reported_by, reason, details, status, created_at, resolved_at';

// `only` narrows a table shared by two kinds: a post's own reports have no comment_id, a reply's have one; a person's name no Support Train.
const KINDS = {
  user: { table: 'UserReport', target: 'reported_user_id', also: 'review_id', only: (q) => q.is('support_train_id', null) },
  train: { table: 'UserReport', target: 'support_train_id', only: (q) => q.not('support_train_id', 'is', null) },
  post: { table: 'PostReport', target: 'post_id', also: 'writer_id, made_up_name, reported_title, reported_words', only: (q) => q.is('comment_id', null) },
  reply: { table: 'PostReport', target: 'comment_id', also: 'post_id, writer_id, made_up_name, reported_words', only: (q) => q.not('comment_id', 'is', null) },
  gig: { table: 'GigReport', target: 'gig_id' },
  // Its item may be deleted since: the report says itself whose it was and what it said (step 20261229290000).
  listing: { table: 'ListingReport', target: 'listing_id', also: 'seller_id, item_title, item_words' },
};
const scoped = (spec, query) => (spec.only ? spec.only(query) : query);

const excerpt = (text) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > 160 ? `${clean.slice(0, 157)}…` : clean;
};

// A report keeps the title and the first words of a post, a reply or an item as they were when it was made (the database writes them, `left(…, 500)`).
const KEPT_CHARACTERS = 500;
const firstWords = (text) => [...String(text || '')].slice(0, KEPT_CHARACTERS).join('');

/** What it said when it was reported, for one that was changed since: `said` is what it says now. Nothing while the two are the same. */
function whenReported(row, said) {
  if (!said) return {};
  const title = row.reported_title ?? row.item_title ?? null;
  const words = row.reported_words ?? row.item_words ?? null;
  if (title === null && words === null) return {};
  const same = (title || '') === (said.title || '') && (words || '') === firstWords(said.words);
  return same ? {} : { when_reported: { title: title || null, words: words || '' } };
}

/** What the admin's page gets of a target: without `said`, which is only compared here. */
const shown = (target) => {
  if (!target) return null;
  const { said, ...rest } = target;
  return rest;
};

async function usersById(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  const { data } = await supabaseAdmin
    .from('User')
    .select('id, username, name, first_name')
    .in('id', unique);
  return Object.fromEntries((data || []).map((u) => [u.id, {
    id: u.id,
    username: u.username || null,
    name: u.name || u.first_name || null,
  }]));
}

// A reported Moment as the reviewer needs it: its kind, words and state, and short links to its picture (Moments live
// in private storage, services/moments/momentMedia.js).
async function momentsForReview(posts) {
  const moments = posts.filter((p) => p.is_story);
  if (!moments.length) return new Map();
  const { meta, momentState } = require('../services/moments/momentStore');
  const { signedLinks } = require('../services/moments/momentMedia');
  const links = await signedLinks(undefined, moments.flatMap((p) => {
    const stored = meta(p).media;
    return stored ? [stored.key, stored.poster_key].filter(Boolean) : [];
  }));
  return new Map(moments.map((p) => {
    const m = meta(p);
    return [p.id, {
      kind: m.kind || null,
      state: momentState(p),
      moderation_state: p.moderation_state,
      expires_at: p.story_expires_at,
      media_url: m.media?.key ? links.get(m.media.key) || null : null,
      poster_url: m.media?.poster_key ? links.get(m.media.poster_key) || null : null,
      check: m.check || null,
    }];
  }));
}

// The reviews some reports are about (UserReport.review_id): the stars, the words and who they are of. Never fails the
// queue: the report's own details hold the review's words too.
async function reviewsById(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await supabaseAdmin.from('Review').select('id, rating, comment, reviewee_id').in('id', unique);
  if (error) logger.warn('Admin reports: reviews not read', { error: error.message });
  const people = await usersById((data || []).map((r) => r.reviewee_id));
  return Object.fromEntries((data || []).map((r) => [r.id, {
    id: r.id, rating: r.rating, comment: r.comment || null, of: people[r.reviewee_id] || null,
  }]));
}

async function targetsFor(kind, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  if (kind === 'post') {
    const { data, error } = await supabaseAdmin
      .from('Post')
      .select('id, user_id, title, content, post_type, archived_at, archive_reason, created_at, is_story, story_expires_at, moderation_state, post_metadata, identity_context_type, identity_context_id')
      .in('id', unique);
    // Unread isn't deleted: the list fails instead of saying so (deletedSince below).
    if (error) throw new Error(`Post: ${error.message}`);
    // A post under a made-up name shows the name, not its writer: who wrote it is a separate, logged look
    // (POST /post/:reportId/writer).
    const penNames = await penName.names.rowsById((data || []).filter(penName.isPenNameRow).map((p) => p.identity_context_id));
    const [authors, moments] = await Promise.all([
      usersById((data || []).map((p) => p.user_id)),
      momentsForReview(data || []).catch((err) => {
        logger.warn('Admin reports: Moment links failed', { error: err.message });
        return new Map();
      }),
    ]);
    return Object.fromEntries((data || []).map((p) => [p.id, {
      id: p.id,
      said: { title: p.title, words: p.content },
      title: p.title || null,
      excerpt: excerpt(p.content),
      post_type: p.post_type || null,
      archived: Boolean(p.archived_at),
      author: penName.isPenNameRow(p) ? null : authors[p.user_id] || null,
      ...(penName.isPenNameRow(p)
        ? { made_up_name: penNames.get(String(p.identity_context_id))?.display_name || penName.present.UNKNOWN_NAME } : {}),
      ...(moments.has(p.id) ? { moment: moments.get(p.id) } : {}),
    }]));
  }
  if (kind === 'reply') {
    const { data, error } = await supabaseAdmin
      .from('PostComment')
      .select('id, post_id, user_id, comment, is_deleted, moderation_state, created_at, identity_context_type, identity_context_id')
      .in('id', unique);
    if (error) throw new Error(`PostComment: ${error.message}`);
    const replies = data || [];
    // The reply's words and its post; a reply under a made-up name shows the name, never its writer (the logged look
    // is POST /reply/:reportId/writer).
    const [{ data: posts }, authors, penNames] = await Promise.all([
      supabaseAdmin.from('Post').select('id, title, content, archived_at').in('id', [...new Set(replies.map((r) => r.post_id))]),
      usersById(replies.filter((r) => !penName.isPenNameRow(r)).map((r) => r.user_id)),
      penName.names.rowsById(replies.filter(penName.isPenNameRow).map((r) => r.identity_context_id)),
    ]);
    const postsById = new Map((posts || []).map((p) => [p.id, p]));
    return Object.fromEntries(replies.map((r) => {
      const post = postsById.get(r.post_id);
      return [r.id, {
        id: r.id,
        said: { words: r.comment },
        excerpt: excerpt(r.comment),
        deleted: Boolean(r.is_deleted),
        moderation_state: r.moderation_state,
        author: penName.isPenNameRow(r) ? null : authors[r.user_id] || null,
        ...(penName.isPenNameRow(r)
          ? { made_up_name: penNames.get(String(r.identity_context_id))?.display_name || penName.present.UNKNOWN_NAME } : {}),
        post: post ? { id: post.id, title: post.title || null, excerpt: excerpt(post.content), archived: Boolean(post.archived_at) }
          : { id: r.post_id, title: null, excerpt: '', archived: false, missing: true },
      }];
    }));
  }
  if (kind === 'gig') {
    const { data } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, title, status, created_at')
      .in('id', unique);
    const posters = await usersById((data || []).map((g) => g.user_id));
    return Object.fromEntries((data || []).map((g) => [g.id, {
      id: g.id,
      title: g.title || null,
      status: g.status || null,
      poster: posters[g.user_id] || null,
    }]));
  }
  if (kind === 'listing') {
    const { data } = await supabaseAdmin
      .from('Listing')
      .select('id, user_id, title, description, status, taken_down_at, media_urls')
      .in('id', unique);
    const sellers = await usersById((data || []).map((l) => l.user_id));
    return Object.fromEntries((data || []).map((l) => [l.id, {
      id: l.id,
      said: { title: l.title, words: l.description },
      title: l.title || null,
      excerpt: excerpt(l.description),
      status: l.taken_down_at ? 'taken down' : l.status || null,
      photos: (l.media_urls || []).length,
      seller: sellers[l.user_id] || null,
    }]));
  }
  if (kind === 'train') {
    const { data } = await supabaseAdmin
      .from('SupportTrain')
      .select('id, organizer_user_id, story, status, taken_down_at, activity:activity_id(title), fund:SupportTrainFund(total_amount)')
      .in('id', unique);
    const organizers = await usersById((data || []).map((t) => t.organizer_user_id));
    return Object.fromEntries((data || []).map((t) => [t.id, {
      id: t.id,
      title: t.activity?.title || null,
      excerpt: excerpt(t.story),
      status: t.taken_down_at ? 'taken down' : t.status || null,
      // Money that was given already stays given: the question before "Take it down" says so.
      gifts: [].concat(t.fund || []).some((fund) => fund.total_amount > 0),
      author: organizers[t.organizer_user_id] || null,
    }]));
  }
  return usersById(unique);
}


// What a report about a post or reply that was deleted since still says: its words as they were when it was reported, and its writer, or the
// made-up name it was shown under. Whose name that is was deleted with it.
async function deletedSince(kind, rows) {
  if (!rows.length) return {};
  const [writers, { data: posts }] = await Promise.all([
    usersById(rows.map((r) => r.writer_id)),
    kind === 'reply' ? supabaseAdmin.from('Post').select('id, title, content, archived_at').in('id', [...new Set(rows.map((r) => r.post_id))]) : { data: [] },
  ]);
  const postsById = new Map((posts || []).map((p) => [p.id, p]));
  return Object.fromEntries(rows.map((r) => {
    const post = postsById.get(r.post_id);
    return [r.id, {
      id: kind === 'reply' ? r.comment_id : r.post_id,
      title: r.reported_title || null,
      excerpt: excerpt(r.reported_words),
      deleted: true,
      author: writers[r.writer_id] || null,
      ...(r.made_up_name ? { made_up_name: r.made_up_name } : {}),
      ...(kind === 'reply' ? { post: post ? { id: post.id, title: post.title || null, excerpt: excerpt(post.content), archived: Boolean(post.archived_at) }
        : { id: r.post_id, title: null, excerpt: '', archived: false, missing: true } } : {}),
    }];
  }));
}

// Neighbor messages flagged by their recipient. The recipient is the reporter; the sender is reported.
async function reportedNeighborMessages(limit) {
  const { data, error, count } = await supabaseAdmin
    .from('NeighborMessage')
    .select('id, sender_user_id, recipient_user_id, category, body, report_reason, reported_at', { count: 'exact' })
    .not('reported_at', 'is', null)
    .order('reported_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`NeighborMessage: ${error.message}`);
  const rows = data || [];
  const people = await usersById(rows.flatMap((m) => [m.sender_user_id, m.recipient_user_id]));
  return {
    kind: 'message',
    count: count || 0,
    reports: rows.map((m) => ({
      kind: 'message',
      id: m.id,
      reason: 'other',
      details: m.report_reason || null,
      status: 'pending',
      created_at: m.reported_at,
      resolved_at: null,
      target_id: m.id,
      target: { id: m.id, title: m.category || null, excerpt: excerpt(m.body), author: people[m.sender_user_id] || null },
      reporter: people[m.recipient_user_id] || null,
      closable: false,
    })),
  };
}

// ============================================================
// GET / — Reports awaiting review (or in another status)
// ============================================================

router.get('/', async (req, res) => {
  try {
    const status = String(req.query.status || 'pending');
    if (!STATUSES.has(status)) {
      return res.status(400).json({ error: `status must be one of ${[...STATUSES].join(', ')}` });
    }
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);

    const lists = await Promise.all(Object.entries(KINDS).map(async ([kind, { table, target, also }]) => {
      const { data, error, count } = await scoped(KINDS[kind], supabaseAdmin
        .from(table)
        .select(`${REPORT_COLUMNS}, ${target}${also ? `, ${also}` : ''}`, { count: 'exact' })
        .eq('status', status))
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw Object.assign(new Error(`${table}: ${error.message}`), { kind });
      const rows = data || [];
      const [targets, reporters, shared, reviews, sellers] = await Promise.all([
        targetsFor(kind, rows.map((r) => r[target])),
        usersById(rows.map((r) => r.reported_by)),
        // "Report this card": the report shares one card, opened through GET /user/:reportId/card.
        kind === 'user' ? cardReports.sharedCards(rows) : new Map(),
        reviewsById(rows.map((r) => r.review_id)),
        usersById(rows.filter((r) => !r[target]).map((r) => r.seller_id)),
      ]);
      const gone = ['post', 'reply'].includes(kind) ? await deletedSince(kind, rows.filter((r) => !targets[r[target]])) : {};
      const deletedItem = (r) => ({ id: null, title: r.item_title || null, excerpt: excerpt(r.item_words), status: 'deleted', seller: sellers[r.seller_id] || null });
      return {
        kind,
        count: count || 0,
        reports: rows.map((r) => ({
          kind,
          id: r.id,
          reason: r.reason,
          details: r.details || null,
          status: r.status,
          created_at: r.created_at,
          resolved_at: r.resolved_at || null,
          target_id: r[target],
          target: shown(targets[r[target]]) || gone[r.id] || (kind === 'listing' && !r[target] ? deletedItem(r) : null),
          ...whenReported(r, targets[r[target]]?.said),
          reporter: reporters[r.reported_by] || null,
          closable: true,
          ...(shared.has(r.id) ? { shared_card: shared.get(r.id) } : {}),
          ...(reviews[r.review_id] ? { review: reviews[r.review_id] } : {}),
        })),
      };
    }));

    if (status === 'pending') lists.push(await reportedNeighborMessages(limit));

    const reports = lists
      .flatMap((l) => l.reports)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, limit);
    const counts = Object.fromEntries(lists.map((l) => [l.kind, l.count]));

    res.json({ status, reports, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) });
  } catch (err) {
    logger.error('Admin reports list error', { error: err.message });
    res.status(500).json({ error: 'Failed to load reports' });
  }
});


// ============================================================
// POST /:kind/:reportId/resolve — Close a report
// ============================================================

router.post('/:kind/:reportId/resolve', async (req, res) => {
  try {
    const { kind, reportId } = req.params;
    if (kind === 'message') {
      return res.status(409).json({ error: 'Reports on messages between homes cannot be closed here yet' });
    }
    const spec = KINDS[kind];
    if (!spec) return res.status(404).json({ error: 'Unknown report kind' });
    if (!UUID_REGEX.test(reportId)) return res.status(400).json({ error: 'Invalid report id' });
    const outcome = String((req.body && req.body.outcome) || '');
    if (!OUTCOMES.has(outcome)) {
      return res.status(400).json({ error: 'outcome must be resolved or dismissed' });
    }

    // Only an open report closes; a second click on a closed one changes nothing.
    const { data: closed, error } = await scoped(spec, supabaseAdmin
      .from(spec.table)
      .update({ status: outcome, resolved_at: new Date().toISOString() })
      .eq('id', reportId)
      .in('status', ['pending', 'reviewed']))
      .select(REPORT_COLUMNS)
      .maybeSingle();
    if (error) {
      logger.error('Admin report resolve error', { kind, reportId, error: error.message });
      return res.status(500).json({ error: 'Failed to update the report' });
    }
    if (!closed) {
      const { data: current } = await scoped(spec, supabaseAdmin
        .from(spec.table)
        .select('id, status, resolved_at')
        .eq('id', reportId))
        .maybeSingle();
      if (!current) return res.status(404).json({ error: 'Report not found' });
      return res.status(409).json({ error: `Report is already ${current.status}`, report: current });
    }

    logger.info('admin.report_closed', { kind, report_id: reportId, outcome, admin_id: req.user.id });
    // A Moment held for review (two reports, or the picture check) is live again once its reports are all closed.
    if (kind === 'post') {
      const { data: target } = await supabaseAdmin.from('PostReport').select('post_id').eq('id', reportId).maybeSingle();
      if (target?.post_id) {
        await require('../services/moments/momentStore').releaseIfReviewed(target.post_id).catch((err) => {
          logger.warn('Admin reports: Moment release failed', { reportId, error: err.message });
        });
      }
    }
    // A made-up-name reply hidden by two reports shows again once its reports were all dismissed.
    if (kind === 'reply') {
      const { data: target } = await supabaseAdmin.from('PostReport').select('comment_id').eq('id', reportId).maybeSingle();
      if (target?.comment_id) {
        await penName.standing.releaseReplyIfReviewed(target.comment_id).catch((err) => {
          logger.warn('Admin reports: reply release failed', { reportId, error: err.message });
        });
      }
    }
    res.json({ report: { kind, ...closed } });
  } catch (err) {
    logger.error('Admin report resolve error', { error: err.message });
    res.status(500).json({ error: 'Failed to update the report' });
  }
});

/**
 * Remove a reported post: it is archived with reason 'moderation', which
 * canViewPost and every feed already honour (only its author still sees it,
 * and the author can't restore it), and every open report on that post is
 * closed as resolved. Repeating it changes nothing.
 */
// Who wrote a reported made-up-name post: { reason } is required and the look is written to "IdentityAuditLog" before
// the answer is given (penName/standing.js). A post under the person's own name already shows its author in the list.
// The same for a reply: POST /reply/:reportId/writer.
const WRITER_LOOK = {
  post: { kind: 'post', column: 'post_id', notMadeUp: 'This post was not written under a made-up name.' },
  reply: { kind: 'comment', column: 'comment_id', notMadeUp: 'This reply was not written under a made-up name.' },
};
const writerLook = (kind) => async (req, res) => {
  try {
    const { reportId } = req.params;
    const spec = KINDS[kind];
    const look = WRITER_LOOK[kind];
    if (!UUID_REGEX.test(reportId)) return res.status(400).json({ error: 'Invalid report id' });
    const { data: report, error } = await scoped(spec, supabaseAdmin.from('PostReport').select('post_id, comment_id, made_up_name')
      .eq('id', reportId)).maybeSingle();
    if (error) throw error;
    if (!report) return res.status(404).json({ error: 'Report not found' });
    const writerId = await penName.standing.staffLook({ req, kind: look.kind, contentId: report[look.column], reason: req.body?.reason });
    // Under a made-up name, and deleted since.
    if (!writerId && report.made_up_name) return res.status(404).json({ error: 'It was deleted, and the record of who wrote it with it.' });
    if (!writerId) return res.status(404).json({ error: look.notMadeUp });
    return res.json({ writer: (await usersById([writerId]))[writerId] || { id: writerId } });
  } catch (err) {
    if (err.status && err.code) return res.status(err.status).json({ error: err.message, code: err.code });
    logger.error('Admin made-up name writer look failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to look up the writer' });
  }
};
router.post('/post/:reportId/writer', writerLook('post'));
router.post('/reply/:reportId/writer', writerLook('reply'));

router.post('/post/:reportId/remove', async (req, res) => {
  try {
    const { reportId } = req.params;
    if (!UUID_REGEX.test(reportId)) return res.status(400).json({ error: 'Invalid report id' });

    // A reply's report (comment_id) never takes its post down: that is POST /reply/:reportId/remove.
    const { data: report, error: reportError } = await supabaseAdmin
      .from('PostReport')
      .select('id, post_id, status')
      .eq('id', reportId)
      .is('comment_id', null)
      .maybeSingle();
    if (reportError) {
      logger.error('Admin post removal: report lookup failed', { reportId, error: reportError.message });
      return res.status(500).json({ error: 'Failed to remove the post' });
    }
    if (!report) return res.status(404).json({ error: 'Report not found' });

    const now = new Date().toISOString();
    const { data: post, error: postError } = await supabaseAdmin
      .from('Post')
      .select('id, user_id, archive_reason, is_story, identity_context_type')
      .eq('id', report.post_id)
      .maybeSingle();
    if (postError) {
      logger.error('Admin post removal: post lookup failed', { reportId, error: postError.message });
      return res.status(500).json({ error: 'Failed to remove the post' });
    }
    if (!post) return res.status(409).json({ error: 'This post was deleted. There is nothing left to remove.', code: 'POST_DELETED' });
    if (post.archive_reason !== 'moderation') {
      const { error: removeError } = await supabaseAdmin
        .from('Post')
        .update({ archived_at: now, archive_reason: 'moderation', updated_at: now })
        .eq('id', post.id);
      if (removeError) {
        logger.error('Admin post removal failed', { reportId, postId: post.id, error: removeError.message });
        return res.status(500).json({ error: 'Failed to remove the post' });
      }
      // The author still sees the post, so without this they'd never learn neighbors can't.
      // Neither the reporter nor the moderator is named. The apps sort notices by words in the
      // type, and one with "post" in it would show as a Reply; this one lands under System.
      // A Moment has no post page to open, so its notice links nowhere.
      notificationService.createNotification({
        userId: post.user_id,
        type: 'content_removed',
        title: post.is_story ? 'Your Moment was removed' : 'Your post was removed',
        body: 'A Pantopus moderator removed it after a report. Others can no longer see it.',
        icon: '🛡️',
        link: post.is_story ? null : `/posts/${post.id}`,
        metadata: { post_id: post.id },
        idempotencyKey: `post-removed:${post.id}`,
      }).catch((err) => {
        logger.warn('Post removal notification failed (non-blocking)', { postId: post.id, error: err.message });
      });
    }

    const { data: closed, error: closeError } = await supabaseAdmin
      .from('PostReport')
      .update({ status: 'resolved', resolved_at: now })
      .eq('post_id', report.post_id)
      .is('comment_id', null)
      .in('status', ['pending', 'reviewed'])
      .select('id');
    if (closeError) {
      logger.error('Admin post removal: closing reports failed', { reportId, error: closeError.message });
      return res.status(500).json({ error: 'The post was removed, but its reports could not be closed' });
    }

    // A removed made-up-name post is a strike on the account behind it: a warning, then no made-up name for 30 days;
    // `severe: true` in the body takes the made-up name away for good (penName/standing.js).
    let madeUpName = null;
    if (post.archive_reason !== 'moderation' && penName.isPenNameRow(post)) {
      madeUpName = await penName.standing.recordRemoval({ postId: post.id, severe: req.body?.severe === true })
        .catch((err) => { logger.error('Admin post removal: made-up name strike failed', { postId: post.id, error: err.message }); return null; });
    }

    logger.info('admin.post_removed', {
      report_id: reportId, post_id: report.post_id,
      reports_closed: (closed || []).length, admin_id: req.user.id,
    });
    res.json({ removed: true, post_id: report.post_id, reports_closed: (closed || []).length,
      ...(madeUpName ? { made_up_name_penalty: madeUpName } : {}) });
  } catch (err) {
    logger.error('Admin post removal error', { error: err.message });
    res.status(500).json({ error: 'Failed to remove the post' });
  }
});

/**
 * Remove a reported reply: moderation_state 'removed', which every reply list already honours (only its writer still
 * sees it, services/pulse/readAccess.js canReadReply), and every open report on that reply is closed as resolved. The
 * writer is told; a reply under a made-up name is stored under the system account, and the notice reaches its real
 * writer by the reply's id (penName/notices.js reads `comment_id` on a `comment_…` notice). A removed made-up-name
 * reply is the same strike as a post (`severe: true` for good). Repeating it changes nothing.
 */
router.post('/reply/:reportId/remove', async (req, res) => {
  try {
    const { reportId } = req.params;
    if (!UUID_REGEX.test(reportId)) return res.status(400).json({ error: 'Invalid report id' });

    const { data: report, error: reportError } = await supabaseAdmin
      .from('PostReport')
      .select('id, post_id, comment_id, status')
      .eq('id', reportId)
      .not('comment_id', 'is', null)
      .maybeSingle();
    if (reportError) {
      logger.error('Admin reply removal: report lookup failed', { reportId, error: reportError.message });
      return res.status(500).json({ error: 'Failed to remove the reply' });
    }
    if (!report) return res.status(404).json({ error: 'Report not found' });

    const { data: reply, error: replyError } = await supabaseAdmin
      .from('PostComment')
      .select('id, post_id, user_id, is_deleted, moderation_state, identity_context_type')
      .eq('id', report.comment_id)
      .maybeSingle();
    if (replyError) {
      logger.error('Admin reply removal: reply lookup failed', { reportId, error: replyError.message });
      return res.status(500).json({ error: 'Failed to remove the reply' });
    }

    if (!reply) return res.status(409).json({ error: 'This reply was deleted. There is nothing left to remove.', code: 'REPLY_DELETED' });

    // Only the request that changed the state tells the writer and records a strike.
    let removedNow = false;
    if (reply.moderation_state !== 'removed') {
      const { data: changed, error: removeError } = await supabaseAdmin
        .from('PostComment')
        .update({ moderation_state: 'removed', moderation_rule: 'report_removed' })
        .eq('id', reply.id)
        .neq('moderation_state', 'removed')
        .select('id');
      if (removeError) {
        logger.error('Admin reply removal failed', { reportId, commentId: reply.id, error: removeError.message });
        return res.status(500).json({ error: 'Failed to remove the reply' });
      }
      removedNow = Boolean(changed?.length);
    }
    if (removedNow && reply.user_id && !reply.is_deleted) {
      // The writer still sees the reply, so without this they'd never learn others can't. Neither the reporter nor
      // the moderator is named. The type has no "post" or "reply" in it, so the apps file it under System.
      notificationService.createNotification({
        userId: reply.user_id,
        type: 'comment_removed',
        title: 'Your reply was removed',
        body: 'A Pantopus moderator removed it after a report. Others can no longer see it.',
        icon: '🛡️',
        link: `/posts/${reply.post_id}`,
        metadata: { comment_id: reply.id, post_id: reply.post_id },
        idempotencyKey: `reply-removed:${reply.id}`,
      }).catch((err) => {
        logger.warn('Reply removal notification failed (non-blocking)', { commentId: reply.id, error: err.message });
      });
    }

    const now = new Date().toISOString();
    const { data: closed, error: closeError } = await supabaseAdmin
      .from('PostReport')
      .update({ status: 'resolved', resolved_at: now })
      .eq('comment_id', report.comment_id)
      .in('status', ['pending', 'reviewed'])
      .select('id');
    if (closeError) {
      logger.error('Admin reply removal: closing reports failed', { reportId, error: closeError.message });
      return res.status(500).json({ error: 'The reply was removed, but its reports could not be closed' });
    }

    let madeUpName = null;
    if (removedNow && penName.isPenNameRow(reply)) {
      madeUpName = await penName.standing.recordRemoval({ kind: 'comment', contentId: reply.id, severe: req.body?.severe === true })
        .catch((err) => { logger.error('Admin reply removal: made-up name strike failed', { commentId: reply.id, error: err.message }); return null; });
    }

    logger.info('admin.reply_removed', {
      report_id: reportId, comment_id: report.comment_id,
      reports_closed: (closed || []).length, admin_id: req.user.id,
    });
    res.json({ removed: true, comment_id: report.comment_id, post_id: report.post_id,
      reports_closed: (closed || []).length, ...(madeUpName ? { made_up_name_penalty: madeUpName } : {}) });
  } catch (err) {
    logger.error('Admin reply removal error', { error: err.message });
    res.status(500).json({ error: 'Failed to remove the reply' });
  }
});

/**
 * Take a reported item off sale: it is put away, its open sale ends as when its seller takes it back (a card that was held is let go), and
 * its page is closed to everybody but its seller and whoever bought it. The seller is told and can't put it back on sale. Every open
 * report on it is closed as resolved. Refused (409) while its buyer's card is being charged. Repeating it changes nothing.
 */
router.post('/listing/:reportId/remove', async (req, res) => {
  try {
    const { reportId } = req.params;
    if (!UUID_REGEX.test(reportId)) return res.status(400).json({ error: 'Invalid report id' });
    const { data: report, error: reportError } = await supabaseAdmin.from('ListingReport').select('id, listing_id').eq('id', reportId).maybeSingle();
    if (reportError) throw new Error(`Report unread: ${reportError.message}`);
    if (!report) return res.status(404).json({ error: 'Report not found' });
    if (!report.listing_id) return res.status(409).json({ error: 'Its seller deleted this item. There is nothing left to take down.', code: 'ITEM_DELETED' });

    const { data: listing, error: listingError } = await supabaseAdmin.from('Listing')
      .select('id, user_id, title, status, taken_down_at').eq('id', report.listing_id).maybeSingle();
    if (listingError) throw new Error(`Listing unread: ${listingError.message}`);
    const now = new Date().toISOString();
    if (listing && !listing.taken_down_at) {
      // What was sold stays sold: its buyer and seller have a sale to finish. A draft was never up.
      // While somebody looks at its handover the sale stays as it is, with the card held: the page is closed to everybody else all the same.
      const sales = require('../services/marketplace/listingOfferService');
      if (!['sold', 'traded', 'archived', 'draft'].includes(listing.status) && !(await sales.hasOpenProblem(listing.id))) {
        const put = await sales
          .takeListingBack({ listingId: listing.id, sellerId: listing.user_id, from: listing.status, to: 'archived' });
        if (!put) return res.status(409).json({ error: 'This item changed a moment ago. Reload the page and try again.' });
      }
      const { error: removeError } = await supabaseAdmin.from('Listing').update({ taken_down_at: now, updated_at: now }).eq('id', listing.id);
      if (removeError) throw new Error(`Listing not taken down: ${removeError.message}`);
      notificationService.createNotification({
        userId: listing.user_id,
        type: 'content_removed',
        title: `${listing.title || 'Your item'} was taken down`,
        body: 'A Pantopus moderator took it off sale after a report. Others can no longer see it.',
        icon: '🛡️',
        link: `/listing/${listing.id}`,
        metadata: { listing_id: listing.id },
        idempotencyKey: `listing-removed:${listing.id}`,
      }).catch((err) => logger.warn('Item removal notification failed (non-blocking)', { listingId: listing.id, error: err.message }));
    }

    const { data: closed, error: closeError } = await supabaseAdmin.from('ListingReport').update({ status: 'resolved', resolved_at: now })
      .eq('listing_id', report.listing_id).in('status', ['pending', 'reviewed']).select('id');
    if (closeError) {
      logger.error('Admin item removal: closing reports failed', { reportId, error: closeError.message });
      return res.status(500).json({ error: 'The item was taken down, but its reports could not be closed' });
    }
    logger.warn('[AUDIT] admin.listing_removed', { report_id: reportId, listing_id: report.listing_id, listing_found: Boolean(listing), reports_closed: (closed || []).length, admin_id: req.user.id });
    return res.json({ removed: Boolean(listing), listing_id: report.listing_id, reports_closed: (closed || []).length });
  } catch (err) {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    logger.error('Admin item removal error', { error: err.message });
    return res.status(500).json({ error: 'Failed to take the item down' });
  }
});

// ============================================================
// POST /train/:reportId/remove — Take a reported Support Train down for good and close every open report on it
// ============================================================

router.post('/train/:reportId/remove', async (req, res) => {
  try {
    const { reportId } = req.params;
    if (!UUID_REGEX.test(reportId)) return res.status(400).json({ error: 'Invalid report id' });
    const { data: report, error: reportError } = await supabaseAdmin.from('UserReport').select('id, support_train_id').eq('id', reportId).maybeSingle();
    if (reportError) throw new Error(`Report unread: ${reportError.message}`);
    if (!report) return res.status(404).json({ error: 'Report not found' });
    if (!report.support_train_id) return res.status(409).json({ error: 'That Support Train is already gone' });

    const { data: train, error: trainError } = await supabaseAdmin.from('SupportTrain')
      .select('id, activity_id, organizer_user_id, status, taken_down_at, activity:activity_id(title)').eq('id', report.support_train_id).maybeSingle();
    if (trainError) throw new Error(`Support Train unread: ${trainError.message}`);
    const now = new Date().toISOString();
    if (train && !train.taken_down_at) {
      // Only the request that takes it down tells anybody. A draft was never up.
      const live = ['published', 'active', 'paused'].includes(train.status);
      const { data: taken, error: removeError } = await supabaseAdmin.from('SupportTrain')
        .update({ taken_down_at: now, updated_at: now, ...(train.status === 'draft' ? {} : { status: 'archived' }) }).eq('id', train.id).is('taken_down_at', null).select('id');
      if (removeError) throw new Error(`Support Train not taken down: ${removeError.message}`);
      if (taken?.length) {
        // No more gifts, and nothing of it in lists of activities.
        const [{ error: fundError }, { error: activityError }] = await Promise.all([
          supabaseAdmin.from('SupportTrainFund').update({ status: 'disabled' }).eq('support_train_id', train.id),
          train.status === 'draft' ? { error: null } : supabaseAdmin.from('Activity').update({ status: 'archived' }).eq('id', train.activity_id),
        ]);
        if (fundError || activityError) logger.error('Taken-down Support Train not wholly put away', { supportTrainId: train.id, error: (fundError || activityError).message });
        // Whoever signed up for a day still ahead reads that they aren't needed.
        if (live) require('../services/supportTrainNotifications').emitSupportTrainEvent({ event: 'support_train.closed', supportTrainId: train.id, actorUserId: train.organizer_user_id, payload: { taken_down: true } });
        notificationService.createNotification({
          userId: train.organizer_user_id,
          type: 'content_removed',
          title: `${train.activity?.title || 'Your Support Train'} was taken down`,
          body: 'A Pantopus moderator took it down after a report. Others can no longer see it, and whoever signed up knows that they aren’t needed.',
          icon: '🛡️',
          link: `/support-trains/${train.id}`,
          metadata: { support_train_id: train.id },
          idempotencyKey: `support-train-removed:${train.id}`,
        }).catch((err) => logger.warn('Support Train removal notification failed (non-blocking)', { supportTrainId: train.id, error: err.message }));
      }
    }

    const { data: closed, error: closeError } = await supabaseAdmin.from('UserReport').update({ status: 'resolved', resolved_at: now })
      .eq('support_train_id', report.support_train_id).in('status', ['pending', 'reviewed']).select('id');
    if (closeError) {
      logger.error('Admin Support Train removal: closing reports failed', { reportId, error: closeError.message });
      return res.status(500).json({ error: 'It was taken down, but its reports could not be closed' });
    }
    logger.warn('[AUDIT] admin.support_train_removed', { report_id: reportId, support_train_id: report.support_train_id, train_found: Boolean(train), reports_closed: (closed || []).length, admin_id: req.user.id });
    return res.json({ removed: Boolean(train), support_train_id: report.support_train_id, reports_closed: (closed || []).length });
  } catch (err) {
    logger.error('Admin Support Train removal error', { error: err.message });
    return res.status(500).json({ error: 'Failed to take it down' });
  }
});

// ============================================================
// "Report this card" (memories contract section 9): the one card a report shares
// ============================================================

const cardNotShared = (res) => res.status(404).json({ error: 'This report doesn’t share a card.', code: 'REPORT_CARD_NOT_FOUND' });

/**
 * GET /user/:reportId/card — the card (or reply) this report shares, and nothing else: its picture, note, signature,
 * photo and voice, both names and its dates ({ report, card }). Each opening is written to MailEvent
 * (admin_opened_reported_card, with the admin's id and the report's); an opening that can't be logged doesn't happen.
 */
router.get('/user/:reportId/card', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { reportId } = req.params;
    if (!UUID_REGEX.test(reportId)) return cardNotShared(res);
    const found = await cardReports.reportedPiece(reportId);
    if (!found) return cardNotShared(res);
    await cardReports.logOpening({ adminId: req.user.id, reportId, mailId: found.mail.id });
    logger.info('admin.reported_card_opened', { report_id: reportId, mail_id: found.mail.id, admin_id: req.user.id });
    const { report } = found;
    return res.json({
      report: { id: report.id, reason: report.reason, details: report.details || null, status: report.status, created_at: report.created_at },
      card: await cardReports.reviewPage(found.mail),
    });
  } catch (err) {
    logger.error('Admin reported card error', { error: err.message });
    return res.status(503).json({ error: 'Couldn’t open the card just now. Try again in a moment.' });
  }
});

/**
 * Remove a reported review: it is deleted (the rating follows at once), its writer is told and can't review that
 * business again, and every open report on it is closed as resolved (remove_review, all or nothing). What it said stays
 * in the reports' details. Repeating it changes nothing.
 */
router.post('/user/:reportId/remove-review', async (req, res) => {
  try {
    const { reportId } = req.params;
    if (!UUID_REGEX.test(reportId)) return res.status(400).json({ error: 'Invalid report id' });
    const { data: report, error: reportError } = await supabaseAdmin
      .from('UserReport').select('id, review_id').eq('id', reportId).maybeSingle();
    if (reportError) throw new Error(reportError.message);
    if (!report) return res.status(404).json({ error: 'Report not found' });
    if (!report.review_id) return res.status(409).json({ error: 'That review is already gone' });

    // Its photos and files, read before it goes: they are public objects that only the review pointed at.
    const { data: gone, error: mediaError } = await supabaseAdmin
      .from('Review').select('media_urls').eq('id', report.review_id).maybeSingle();
    if (mediaError) throw new Error(mediaError.message);

    const { data: done, error: removeError } = await supabaseAdmin.rpc('remove_review', { p_review_id: report.review_id });
    if (removeError || !done) throw new Error(removeError?.message || 'No answer');
    if (!done.removed) return res.status(409).json({ error: 'That review is already gone' });

    // The review is gone; so is what it showed. Only objects under this review's own folder, and never a failed removal.
    const s3 = require('../services/s3Service');
    const ownFolder = `reviews/${report.review_id}/`;
    const mediaKeys = (gone?.media_urls || []).map((url) => s3.publicFileKey(url)).filter((key) => key && key.startsWith(ownFolder));
    Promise.all(mediaKeys.map((key) => s3.deleteFromS3(key))).then((results) => {
      const left = results.filter((ok) => !ok).length;
      if (left) logger.warn('Removed review: media not deleted', { reviewId: report.review_id, left });
    }).catch((err) => logger.warn('Removed review: media not deleted', { reviewId: report.review_id, error: err.message }));

    notificationService.createNotification({
      userId: done.reviewer_id,
      type: 'content_removed',
      title: 'Your review was removed',
      body: 'A Pantopus moderator removed it after a report. Others can no longer see it.',
      icon: '🛡️',
      idempotencyKey: `review-removed:${report.review_id}`,
    }).catch((err) => {
      logger.warn('Review removal notification failed (non-blocking)', { reviewId: report.review_id, error: err.message });
    });
    logger.info('admin.review_removed', {
      report_id: reportId, review_id: report.review_id, reports_closed: done.reports_closed, admin_id: req.user.id,
    });
    return res.json({ removed: true, review_id: report.review_id, reports_closed: done.reports_closed });
  } catch (err) {
    logger.error('Admin review removal error', { error: err.message });
    return res.status(500).json({ error: 'Failed to remove the review' });
  }
});

/** GET /user/:reportId/card/media/:fileId — the shared card's own photo or voice (bytes, private, no-store). */
router.get('/user/:reportId/card/media/:fileId', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { reportId } = req.params;
    if (!UUID_REGEX.test(reportId)) return cardNotShared(res);
    const found = await cardReports.reportedPiece(reportId);
    const file = found ? await cardMedia.boundFile(req.params.fileId, found.mail.id) : null;
    return file ? await cardMedia.send(req, res, file) : cardMedia.notFound(res);
  } catch (err) {
    logger.error('Admin reported card media error', { error: err.message });
    if (!res.headersSent) return res.status(503).json({ error: 'Couldn’t open it just now. Try again in a moment.' });
    return undefined;
  }
});

module.exports = router;
