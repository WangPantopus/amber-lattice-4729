'use strict';

/**
 * What happened to a post, and to a Moment (docs/product/insights-2026-12-25, part 3), for whoever wrote it and nobody
 * else. Totals only: who opened a post is never said. A Moment names its viewers while it is up; once it has ended the
 * names are gone and these totals stay.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const P = require('./page');
const periods = require('./period');
const penName = require('../penName');

const HEAD = { count: 'exact', head: true };
const DAY_MS = 24 * 60 * 60 * 1000;
const TITLE_MAX = 140;
const POST_COLUMNS = 'id, user_id, title, content, post_type, created_at, resolved_at, state, share_count, is_story, archived_at, archive_reason, '
  + 'media_urls, post_as, business_author_id, business_id, identity_context_type, identity_context_id';

const clipped = (text) => {
  const words = String(text || '').replace(/\s+/g, ' ').trim();
  return words.length > TITLE_MAX ? `${words.slice(0, TITLE_MAX - 1).trimEnd()}…` : words;
};

/** People who opened it, never its writer. */
const openedBy = (postId, writerId) => supabaseAdmin.from('PostView').select('id', HEAD).eq('post_id', postId).neq('user_id', writerId);
const reactionsOn = (postId, writerId) => supabaseAdmin.from('PostLike').select('id', HEAD).eq('post_id', postId).neq('user_id', writerId);

/** The replies others left that are still up: { replies, people, helpful }. */
async function answersOn(postId, writerId) {
  const rows = await require('../businessMoney/shared').readAllRows((a, b) => supabaseAdmin.from('PostComment')
    .select('id, user_id, actor_user_id, helpful_at', { count: 'exact' }).eq('post_id', postId).eq('is_deleted', false).eq('moderation_state', 'live')
    .order('id').range(a, b));
  const others = rows.filter((r) => r.user_id !== writerId && r.actor_user_id !== writerId);
  return { replies: others.length, people: new Set(others.map((r) => r.user_id)).size, helpful: others.filter((r) => r.helpful_at).length };
}

const wrote = async (row, userId) => row.user_id === userId
  || (row.user_id === penName.SYSTEM_ACCOUNT_ID && (await penName.owner.mine(userId, 'post', [row.id])).size > 0);

/** GET /api/insights/post/:id */
async function postPage(userId, postId, { now = new Date() } = {}) {
  const post = P.must(await supabaseAdmin.from('Post').select(POST_COLUMNS).eq('id', postId).maybeSingle(), 'post');
  if (!post || post.is_story || (post.archived_at && post.archive_reason === 'manual') || !(await wrote(post, userId))) throw P.notFound();
  const [zone, opens, likes, saves, answers, plan] = await Promise.all([
    periods.zoneOf(userId), openedBy(postId, userId), reactionsOn(postId, userId),
    supabaseAdmin.from('PostSave').select('id', HEAD).eq('post_id', postId).neq('user_id', userId),
    answersOn(postId, userId),
    supabaseAdmin.from('Plan').select('post_id').eq('post_id', postId).maybeSingle(),
  ]);
  // A plan is told about on its own page.
  if (P.must(plan, 'plan')) throw P.notFound();
  const opened = P.counted(opens, 'opens');
  const asks = post.post_type === 'ask_local';
  const solved = Boolean(post.resolved_at) || post.state === 'solved';
  const said = asks ? 'answered' : 'replied';
  const title = opened === 0 && answers.people === 0 ? 'Nobody has opened it yet.'
    // A photo or an update asks nothing of anyone: only a question is still waiting for an answer.
    : answers.people === 0 ? (asks && !solved ? `${P.people(opened)} opened it, and nobody has answered yet.` : `${P.people(opened)} opened it.`)
      // Someone may answer from the list without opening it: never "1 person opened it, and 3 answered".
      : opened < answers.people ? `${P.people(answers.people)} ${said}.` : `${P.people(opened)} opened it, and ${P.num(answers.people)} ${said}.`;
  let next = null;
  if (asks && !solved && answers.people > 0) {
    next = P.next(answers.people === 1 ? 'You got an answer.' : 'You got answers.', 'Mark the question solved, so the next person finds it.',
      { kind: 'mark_solved', label: 'Mark it solved', id: post.id });
  } else if (asks && !solved && opened >= 5 && now - new Date(post.created_at) > DAY_MS) {
    next = P.next('People looked, but nobody has answered.', 'Saying where, when or what you’ve tried already may help.', { kind: 'edit_post', label: 'Edit post', id: post.id });
  }
  return P.page({ cards: [
    P.head(`Your post · ${periods.dayText(post.created_at, zone, now)}${asks && solved ? ' · Solved' : ''}`, clipped(post.title || post.content) || 'A photo'),
    P.card('happened', { kicker: 'What happened', title, size: 'large', rows: [
      P.line('Reactions', P.num(P.counted(likes, 'reactions'))),
      P.line('Saved', P.num(P.counted(saves, 'saves'))),
      P.line('Shared', P.num(post.share_count)),
      answers.replies > answers.people && P.line(asks ? 'Answers in all' : 'Replies in all', P.num(answers.replies)),
      asks && P.line('Answers marked helpful', P.num(answers.helpful)),
    ] }),
    next,
  ] });
}

/** Replies sent to its author in a message, by those who saw it: asked by their ids, never by reading every message since. */
async function messagedAbout(momentId, writerId, since) {
  const { readAllRows, readByIds } = require('../businessMoney/shared');
  const saw = await readAllRows((a, b) => supabaseAdmin.from('PostView').select('user_id', { count: 'exact' }).eq('post_id', momentId).neq('user_id', writerId).order('user_id').range(a, b));
  const rows = await readByIds(saw.map((v) => v.user_id), (some) => supabaseAdmin.from('ChatMessage').select('id')
    .in('user_id', some).gte('created_at', since).eq('deleted', false).eq('metadata->moment->>id', momentId));
  return rows.length;
}

/** GET /api/insights/moment/:id */
async function momentPage(userId, momentId, { now = new Date() } = {}) {
  const store = require('../moments/momentStore');
  const row = await store.loadMoment(momentId);
  if (!row || !row.is_story || row.archive_reason === 'manual' || require('../moments/businessMoments').isBusinessMomentRow(row)) throw P.notFound();
  await store.markOwn([row], userId);
  if (!store.isOwn(row, userId)) throw P.notFound();
  const [zone, opens, likes, answers, messages] = await Promise.all([
    periods.zoneOf(userId), openedBy(momentId, userId), reactionsOn(momentId, userId), answersOn(momentId, userId), messagedAbout(momentId, userId, row.created_at),
  ]);
  const meta = store.meta(row);
  const state = store.momentState(row, now.getTime());
  const ended = state === 'ended';
  const seen = P.counted(opens, 'opens');
  const kicker = ended ? `Your Moment · Ended ${periods.dayText(row.story_expires_at || row.archived_at || row.created_at, zone, now)}`
    : state === 'live' ? `Your Moment · Up until ${periods.untilText(row.story_expires_at, zone, now)}` : 'Your Moment · Not up yet';
  return P.page({
    cards: [
      P.head(kicker, clipped(row.content || meta.text) || { photo: 'A photo', video: 'A video', text: 'A few words' }[meta.kind] || 'A Moment'),
      P.card('happened', { kicker: 'What happened', size: 'large',
        title: seen === 0 ? (ended ? 'Nobody saw it before it ended.' : 'Nobody has seen it yet.') : `Seen by ${P.people(seen)}${ended ? '' : ' so far'}.`,
        rows: [P.line('Signals', P.num(P.counted(likes, 'signals'))), P.line('Replies', P.num(answers.replies + messages))] }),
    ],
    footer: [{ icon: 'clock', text: ended ? 'The names go away when a Moment ends. The totals stay.' : 'You can see who saw it until it ends. After that, only the totals stay.' }, P.ONLY_YOU],
  });
}

module.exports = { postPage, momentPage, clipped };
