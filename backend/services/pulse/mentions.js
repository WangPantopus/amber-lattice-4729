'use strict';

// Pulse, reinvented, phase 0 step 5: mentions in a caption (coord CONTRACT 7h; LEAD-3 2026-11-27 05:19). The caption
// keeps "@First Last" as plain words; the ids sent beside it are kept only for the author's connections, not blocked
// either way, who may see the post, and never under a made-up name (a mention says who the author knows). Nobody is
// told for now: no notice kind that exists today fits, and a new push kind waits for a notification settings row.

const blockService = require('../blockService');
const logger = require('../../utils/logger');

const MAX = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// eslint-disable-next-line global-require
const momentStore = () => require('../moments/momentStore');
// eslint-disable-next-line global-require
const play = () => require('./play');

/** The ids sent (`mentions`), or null when none were sent; throws an Error that says what is wrong. */
function parse(value) {
  if (value == null) return null;
  if (!Array.isArray(value) || value.length > MAX || !value.every((id) => UUID.test(String(id)))) {
    throw new Error(`mentions must be a list of up to ${MAX} person ids.`);
  }
  return [...new Set(value.map((id) => String(id).toLowerCase()))];
}

/**
 * The mentioned people kept, in the order sent: the author's connections, not blocked either way, for whom
 * `maySee(personId)` holds. None under a made-up name.
 */
async function keep(ids, authorId, { penName = false, maySee }) {
  if (!ids?.length || penName) return [];
  const store = momentStore();
  const [connections, blocked] = await Promise.all([store.connectionIds(authorId), blockService.blockedUserIds(authorId)]);
  const linked = new Set(connections.map(String));
  const candidates = ids.filter((id) => id !== String(authorId).toLowerCase() && linked.has(id) && !blocked.has(id));
  const seeing = await Promise.all(candidates.map((id) => Promise.resolve(maySee(id)).catch((error) => {
    logger.warn('mentions.may_see_failed', { error: error.message });
    return false;
  })));
  return candidates.filter((_, index) => seeing[index]);
}

/** Whether `personId` may see a Moment like `row` (today's rules: audience, blocks, mutes), for `keep`'s `maySee`. */
async function maySeeMoment(row, personId) {
  const store = momentStore();
  const ctx = await store.viewerContext(personId, [row.user_id]);
  return store.canSee(row, ctx);
}

/**
 * The mentioned people as `viewerId` reads them, by row id: [<Author>] in the order kept, without people the reader has
 * blocked or muted, or who blocked the reader. `listOf(row)` gives a row's kept ids.
 */
async function shownFor(rows, viewerId, listOf) {
  const out = new Map();
  const withAny = (rows || []).filter((row) => listOf(row)?.length);
  if (!withAny.length) return out;
  const store = momentStore();
  const [authors, hidden, accounts] = await Promise.all([
    store.loadAuthors(withAny.flatMap((row) => listOf(row))),
    play().hiddenPeople(viewerId),
    // The accounts still there, read beside the names. loadAuthors names everyone it is asked for, one whose account
    // was deleted as "Pantopus member", so a mention of that person went on showing under that name.
    store.readInBatches([...new Set(withAny.flatMap((row) => listOf(row)).map(String))], (batch) => supabaseAdmin
      .from('User').select('id').in('id', batch), 'mentioned people'),
  ]);
  const there = new Set(accounts.map((account) => String(account.id)));
  for (const row of withAny) {
    out.set(row.id, listOf(row).filter((id) => !hidden.has(String(id)) && there.has(String(id)) && authors.has(String(id)))
      .map((id) => authors.get(String(id))));
  }
  return out;
}

// ─── A mentioned person's own mentions (CONTRACT 7h; LEAD-3, forty-ninth pass) ─────────────────────────────────────

const supabaseAdmin = require('../../config/supabaseAdmin');

// A cursor is a time this server gave out (2026-11-29T08:00:00.123456+00:00). Anything else a date parser accepts
// ("1", "a 1") is not sent on to the database, which answered it with an error.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

const PAGE = 20;
const READ = 200;
const without = (list, id) => (Array.isArray(list) ? list.filter((x) => String(x) !== String(id)) : list);

/**
 * GET /mentions for `viewerId`: the Moments and Studio posts that mention them and that they may see now, newest first.
 * A Moment through canSee, listedFor and reports, live or kept; a post as its own page would let them read it.
 */
async function mentionsOf(viewerId, cursor = null) {
  const store = momentStore();
  // The cursor as it was given out (a row's own created_at, to the microsecond), never made again as a date.
  const before = ISO_TIME.test(String(cursor || '')) && Number.isFinite(Date.parse(cursor)) ? String(cursor) : null;
  const has = JSON.stringify([String(viewerId)]);
  let moments = supabaseAdmin.from('Post').select(store.MOMENT_SELECT).eq('is_story', true).is('archived_at', null)
    .eq('moderation_state', 'live').filter('post_metadata->moment->mentions', 'cs', has).order('created_at', { ascending: false }).limit(READ);
  let posts = supabaseAdmin.from('PostStudio').select('post_id, created_at').filter('studio->mentions', 'cs', has)
    .order('created_at', { ascending: false }).limit(READ);
  if (before) {
    moments = moments.lt('created_at', before);
    posts = posts.lt('created_at', before);
  }
  const [m, p] = await Promise.all([moments, posts]);
  if (m.error) throw new Error(`Failed to load your mentions: ${m.error.message}`);
  if (p.error) throw new Error(`Failed to load your mentions: ${p.error.message}`);
  const rows = m.data || [];
  let shownMoments = [];
  if (rows.length) {
    await store.markOwn(rows, viewerId);
    const [ctx, reported] = await Promise.all([store.viewerContext(viewerId, rows.map((r) => r.user_id), null, rows), store.reportedIds(viewerId)]);
    // Never another person's Moment before its picture check passed or its "Share later" time came (a kept one is
    // marked to stay when it is written, before either).
    const shown = rows.filter((row) => store.canSee(row, ctx) && store.listedFor(row, viewerId) && !reported.has(row.id)
      && (store.isOwn(row, viewerId) || store.isPublished(row))
      && (store.momentState(row) === 'live' || Boolean(store.meta(row).kept_post_at)));
    shownMoments = (await store.serializeMoments(shown, viewerId, { keptPosts: true })).filter(Boolean);
  }
  const postIds = (p.data || []).map((r) => r.post_id);
  // eslint-disable-next-line global-require
  // Every post that mentions them and that they may read: one shared with connections only, or with no pin, as well.
  const shownPosts = postIds.length ? await require('../feedService').getReadablePostsByIds({ userId: viewerId, ids: postIds }) : [];
  // Ordered and paged by each row's own created_at, the column the next page is read by. (A Moment shared later
  // answers the time it went live as its `created_at`; paging by that read it a second time on the next page.)
  const madeAt = new Map([...rows.map((r) => [r.id, r.created_at]), ...(p.data || []).map((r) => [r.post_id, r.created_at])]);
  const all = [
    ...shownMoments.map((moment) => ({ type: 'moment', id: moment.id, at: moment.created_at, moment })),
    ...shownPosts.map(({ distance_meters: _d, ...post }) => ({ type: 'post', id: post.id, at: post.created_at, post })),
  ].map((item) => ({ item, made: madeAt.get(item.id) || item.at }))
    .sort((a, b) => Date.parse(b.made) - Date.parse(a.made));
  // A read that came back full stopped at its oldest row, with more below it unread. Nothing older than that row may
  // be shown or stepped past from the other read yet, or what lies between would be skipped for good. With both reads
  // full, the newer of the two stopping points is the floor.
  const oldestOf = (list) => list.map((r) => r.created_at).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const stops = [rows.length >= READ ? oldestOf(rows) : null, postIds.length >= READ ? oldestOf(p.data || []) : null].filter(Boolean);
  const floor = stops.sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null;
  const safe = floor ? all.filter(({ made }) => Date.parse(made) >= Date.parse(floor)) : all;
  const page = safe.slice(0, PAGE);
  // The next page starts after the last one shown; with nothing left above the floor, at the floor (also when a whole
  // batch was hidden from this reader, so the list goes on instead of ending there).
  const next = safe.length > PAGE ? page[page.length - 1].made : floor;
  return { mentions: page.map(({ item }) => item), next_cursor: next || null };
}

/** DELETE /mentions/:id: takes `viewerId`'s own mention off a Moment or a Studio post, and only theirs. Says nothing either way. */
async function removeMine(viewerId, id) {
  if (!UUID.test(String(id || ''))) return;
  const store = momentStore();
  const row = await store.loadMoment(id).catch(() => null);
  if (row && Array.isArray(store.meta(row).mentions) && store.meta(row).mentions.map(String).includes(String(viewerId))) {
    await store.changeMoment(row, (m) => (Array.isArray(m.mentions) && m.mentions.map(String).includes(String(viewerId))
      ? { mentions: without(m.mentions, viewerId) } : null));
    return;
  }
  const { data, error } = await supabaseAdmin.from('PostStudio').select('studio').eq('post_id', id).maybeSingle();
  if (error) throw new Error(`Failed to read the post: ${error.message}`);
  if (!data || !Array.isArray(data.studio?.mentions) || !data.studio.mentions.map(String).includes(String(viewerId))) return;
  // eslint-disable-next-line global-require
  await require('./postStudio').changeStudio(id, data.studio, (studio) => (Array.isArray(studio.mentions)
    && studio.mentions.map(String).includes(String(viewerId)) ? { mentions: without(studio.mentions, viewerId) } : null));
}

module.exports = { parse, keep, maySeeMoment, shownFor, mentionsOf, removeMine, MAX };
