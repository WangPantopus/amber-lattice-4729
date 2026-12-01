'use strict';

// Pulse, reinvented, phase 3: passing on (coord CONTRACT 8f). A post travels when someone passes it on from where they
// are, and it says who carried it. A pass is today's quote post ("Repost with your words", `quoted_post_id`) that the
// Studio marks `studio.passed_on`, made from the passer's own place, so it reaches people around them through today's
// feed and rules. Its Studio row keeps `passed_on: { v: 1, from }`. No new table.

const supabaseAdmin = require('../../config/supabaseAdmin');
const blockService = require('../blockService');
const penName = require('../penName');
const { runLimited } = require('../../utils/runLimited');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

// One answer for every post that may not travel, whatever the reason: saying which reason would tell a reader that a
// post was written under a made-up name, or made at its author's home.
const cantTravel = () => fail(400, 'PASS_INVALID', "This post can't be passed on.");
const notThere = () => fail(404, 'PASS_NOT_FOUND', "This post can't be passed on.");

// A post for a household, for connections or followers only, or private stays with the people it was written for.
function staysWithItsReaders(post) {
  return post.audience === 'household' || post.audience === 'connections' || post.audience === 'followers'
    || ['private', 'connections', 'followers'].includes(post.visibility);
}

/**
 * The checks a pass passes before it is posted (the quote itself is checked by today's route): a post this person may
 * read, that someone else wrote, under their own name and as a person, for more than their own circle, not at their
 * home, passed once per person. Answers the original's id. A post this person may not read answers exactly as one that
 * doesn't exist, before anything about it is looked at.
 */
async function check(userId, quotedPostId) {
  if (!UUID.test(String(quotedPostId || ''))) throw fail(400, 'PASS_INVALID', 'Pass on a post: send it as quotedPostId.');
  // eslint-disable-next-line global-require
  const { canReadPost, POST_READ_SELECT } = require('./readAccess');
  const { data: original, error } = await supabaseAdmin.from('Post')
    .select(POST_READ_SELECT).eq('id', quotedPostId).maybeSingle();
  if (error) throw new Error(`Failed to load the post: ${error.message}`);
  if (!original || original.archived_at || original.is_story || original.moderation_state !== 'live') throw notThere();
  if (String(original.user_id) === String(userId)) throw fail(400, 'PASS_OWN', "You can't pass on your own post.");
  if (!(await canReadPost(original, userId).catch(() => false))) throw notThere();
  if (penName.isPenNameRow(original) || ['business', 'persona'].includes(original.identity_context_type)
    || staysWithItsReaders(original)) {
    throw cantTravel();
  }
  if (original.latitude != null && original.longitude != null) {
    // eslint-disable-next-line global-require
    const atHome = await require('../moments/momentPlace').isAtHome(original.user_id, original.latitude, original.longitude, { onFailure: true });
    if (atHome) throw cantTravel();
  }
  const { data: mine, error: mineError } = await supabaseAdmin.from('PostStudio')
    .select('post_id, post:Post!inner(user_id, archived_at)').eq('studio->passed_on->>from', original.id)
    .eq('post.user_id', userId).is('post.archived_at', null).limit(1);
  if (mineError) throw new Error(`Failed to read your passes: ${mineError.message}`);
  if ((mine || []).length) throw fail(409, 'PASSED_ALREADY', 'You already passed this post on.');
  return original.id;
}

/**
 * For the posts on a page (switch-on reader): `passed` on an original ({ count, carriers }: the passes this reader may
 * see) and `passed_on` on a pass ({ from, carried_by }), by post id. One read of the passes, only when there are any.
 */
// How many recent passes a list reads beside its posts (recentPasses) before it falls back to reading by the page's ids.
const RECENT_PASSES = 500;
// How many passes' read rules one page checks at once.
const READS_AT_ONCE = 8;

/**
 * The newest passes there are, read BESIDE a list's posts read (the opening time, LEAD-3 09:22): partsFor then takes the
 * page's from them, and reads after the posts only the names of who carried a post on that page (none on a page without
 * a pass). Null when there are more than one read takes: partsFor reads by ids.
 */
async function recentPasses() {
  // eslint-disable-next-line global-require
  const { POST_READ_SELECT } = require('./readAccess');
  const { data, error } = await supabaseAdmin.from('PostStudio')
    .select(`post_id, studio, post:Post!inner(${POST_READ_SELECT}, created_at)`).not('studio->passed_on->>from', 'is', null)
    .is('post.archived_at', null).order('created_at', { ascending: false }).limit(RECENT_PASSES);
  if (error) throw new Error(`Failed to load passes: ${error.message}`);
  if ((data || []).length >= RECENT_PASSES) return null;
  return { rows: data };
}

async function partsFor(posts, viewerId, studios, { recent = null } = {}) {
  const out = new Map();
  const ids = [...new Set((posts || []).map((p) => p?.id).filter(Boolean))];
  if (!ids.length) return out;
  // eslint-disable-next-line global-require
  const store = require('../moments/momentStore');
  // eslint-disable-next-line global-require
  const { canReadPost, POST_READ_SELECT } = require('./readAccess');
  const early = recent ? await recent.catch(() => null) : null;
  const wanted = new Set(ids);
  const { data, error } = early
    ? { data: early.rows.filter((row) => wanted.has(row.studio?.passed_on?.from)), error: null }
    : await supabaseAdmin.from('PostStudio')
      .select(`post_id, studio, post:Post!inner(${POST_READ_SELECT}, created_at)`).in('studio->passed_on->>from', ids)
      .is('post.archived_at', null).order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error(`Failed to load passes: ${error.message}`);
  // The reader's blocks are read once for all of them, and the read rule runs a few passes at a time. One pass after
  // another, each with its own block read, a post that a hundred people had passed on held its page for a hundred
  // reads in turn. A block list that can't be read leaves the passes out, as a failed check did.
  const rows = data || [];
  const blocked = rows.length ? blockService.blockedUserIds(viewerId) : null;
  blocked?.catch(() => {});
  const readable = await runLimited(rows, READS_AT_ONCE, (row) => canReadPost(row.post, viewerId, undefined, blocked).catch(() => false));
  const passes = rows.filter((_, index) => readable[index]);
  const ownPasses = (posts || []).filter((p) => studios.get(p.id)?.passed_on?.from);
  const needed = [...new Set([...passes.map((r) => String(r.post.user_id)), ...ownPasses.map((p) => String(p.user_id))])];
  // Only the names this page shows. They were read for every recent pass on each list read, whatever the page held.
  const authors = await store.loadAuthors(needed);
  for (const id of ids) {
    const mine = passes.filter((r) => r.studio.passed_on.from === id);
    if (mine.length) {
      out.set(id, { passed: { count: mine.length, carriers: mine.slice(0, 3).map((r) => authors.get(String(r.post.user_id))).filter(Boolean) } });
    }
  }
  for (const post of ownPasses) {
    out.set(post.id, { ...(out.get(post.id) || {}), passed_on: { from: studios.get(post.id).passed_on.from, carried_by: authors.get(String(post.user_id)) || null } });
  }
  return out;
}

module.exports = { check, partsFor, recentPasses };
