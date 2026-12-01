'use strict';

// Pulse, reinvented, phase 3: strands, "went because of you" (coord CONTRACT 8c; the "record of strands" table the
// founder approved, PostStrand). A follower marked Want to go on someone's post or Moment and later posted from there.
// Told to the source's author only, between people only, never shown to anyone else, and only from the follower's own
// acts. Found by a job (jobs/pulseStrands.js); nothing is pushed until the notification settings screen has a row.

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const blockService = require('../blockService');
const penName = require('../penName');
const { haversineMeters } = require('../../utils/trustState');
const { runLimited } = require('../../utils/runLimited');

const NEAR_M = 200;
const WANT_DAYS = 30;
const LOOK_BACK_MS = 2 * 60 * 60 * 1000;
const BATCH = 200;
// The most pages of BATCH the job reads of one two hours' posts, and the most Want to go marks it reads for a hundred
// people.
const WINDOW_PAGES = 10;
const MAX_MARKS = 5000;
const PAGE = 20;
// How many posts' read rules GET /strands checks at once.
const READS_AT_ONCE = 8;
const ZONE = 'America/Los_Angeles';
const DAY_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The read rule's own columns (readAccess.POST_READ_SELECT: canReadPost needs every one), and what strands use.
// eslint-disable-next-line global-require
const POST_SELECT = () => `${require('./readAccess').POST_READ_SELECT}, content, effective_latitude, effective_longitude, `
  + 'location_precision, story_expires_at, created_at, post_type, geocode_place_id';

// eslint-disable-next-line global-require
const momentStore = () => require('../moments/momentStore');
// eslint-disable-next-line global-require
const momentPlace = () => require('../moments/momentPlace');
// eslint-disable-next-line global-require
const momentGuess = () => require('../moments/momentGuess');
// eslint-disable-next-line global-require
const play = () => require('./play');
// eslint-disable-next-line global-require
const replies = () => require('./replies');

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/** The point everyone sees: a Moment's (momentStore), a post's with the privacy floor (distanceText). */
function shownPoint(row) {
  if (row.is_story) {
    const point = momentStore().displayedPoint(row);
    return point.latitude == null ? null : point;
  }
  // eslint-disable-next-line global-require
  return require('./distanceText').displayedPoint(row);
}

/** The place a row names, when its author picked one: a Moment's venue, a post's tagged place. */
function pickedPlaceOf(row) {
  return row.is_story ? (momentStore().meta(row).venue_id || null) : (row.geocode_place_id || null);
}

/** Whether a row shows its exact point to everyone: a Moment not shown as an area and not floating. */
function showsExact(row) {
  return Boolean(row.is_story) && !momentStore().meta(row).show_area && !row.post_metadata?.area;
}

/**
 * Whether two rows are at the same place, judged only on what both show (LEAD-3, the strands-and-areas note): the same
 * picked place; or both exact and within NEAR_M; or, where either shows only an area, the same area (both points
 * floored to the area everyone sees, the one area cell or the one floating area). Never their stored exact points.
 */
function samePlace(a, b) {
  const [placeA, placeB] = [pickedPlaceOf(a), pickedPlaceOf(b)];
  if (placeA && placeA === placeB) return true;
  if (showsExact(a) && showsExact(b)) {
    const [from, to] = [shownPoint(a), shownPoint(b)];
    return Boolean(from && to) && haversineMeters(from.latitude, from.longitude, to.latitude, to.longitude) <= NEAR_M;
  }
  const areaA = a.post_metadata?.area?.id || a.post_metadata?.moment?.area?.id || null;
  const areaB = b.post_metadata?.area?.id || b.post_metadata?.moment?.area?.id || null;
  if (areaA && areaA === areaB) return true;
  // The area everyone sees: each point floored as a post's is (distanceText.displayedPoint), so the same cell is the
  // same point.
  // eslint-disable-next-line global-require
  const floor = (row) => require('./distanceText').displayedPoint({ ...row, location_precision: 'approx_area' });
  const [fa, fb] = [floor(a), floor(b)];
  return Boolean(fa && fb) && Math.abs(fa.latitude - fb.latitude) < 1e-6 && Math.abs(fa.longitude - fb.longitude) < 1e-6;
}

/** Whether the row stands: live, not removed or held, not archived; a Moment not ended and not checking. */
function standing(row) {
  if (row.archived_at || row.moderation_state !== 'live') return false;
  if (!row.is_story) return true;
  const store = momentStore();
  return store.momentState(row) === 'live';
}

async function atHome(row) {
  if (row.is_story) return Boolean(momentStore().meta(row).at_home);
  if (row.latitude == null || row.longitude == null) return false;
  return momentPlace().isAtHome(row.user_id, row.latitude, row.longitude, { onFailure: true });
}

/** Whether `viewerId` may see `row` under today's rules (a Moment's audience and mutes; a post's read rule). */
async function maySee(row, viewerId) {
  if (row.is_story) {
    const store = momentStore();
    const ctx = await store.viewerContext(viewerId, [row.user_id]);
    return store.canSee(row, ctx);
  }
  // eslint-disable-next-line global-require
  return require('./readAccess').canReadPost(row, viewerId);
}

/** The strand that `post` (just posted by its author) makes with `source` (marked Want to go by them), or null. */
async function strandOf(post, source, kind = 'went') {
  const store = momentStore();
  if (String(source.user_id) === String(post.user_id)) return null;
  if (penName.isPenNameRow(post) || penName.isPenNameRow(source)) return null;
  // A live guess-the-spot Moment on either side: its spot is the answer (LEAD-3 06:19). The job looks again once it ends,
  // while the post is still within its look back.
  const liveGuess = (row) => row.is_story && momentGuess().isGuess(row) && !store.hasEnded(row);
  if (liveGuess(source) || liveGuess(post)) return null;
  // Nor a sealed Moment that hasn't opened (CONTRACT 8g): it is listed nowhere, so a strand must not say one was left
  // there. Once it opens it is an ordinary Moment again.
  // eslint-disable-next-line global-require
  const sealed = (row) => row.is_story && Boolean(store.meta(row).seal) && require('./seal').isSealed(row);
  if (sealed(source) || sealed(post)) return null;
  // "Went because of you" needs the new post at the marked one's place; a Retake frame and a pass are their own link.
  if (kind === 'went' && !samePlace(source, post)) return null;
  const [sourceOn, blocked, hiddenBySource, hiddenByFollower, homeA, homeB] = await Promise.all([
    store.reinventedOn(source.user_id),
    blockService.isBlocked(source.user_id, post.user_id),
    // Mutes count both ways, as blocks (LEAD-3 06:19).
    play().hiddenPeople(source.user_id),
    play().hiddenPeople(post.user_id),
    atHome(post),
    atHome(source),
  ]);
  if (!sourceOn || blocked || hiddenBySource.has(String(post.user_id)) || hiddenByFollower.has(String(source.user_id))
    || homeA || homeB) return null;
  if (!(await maySee(post, source.user_id))) return null;
  return {
    kind, source_post_id: source.id, source_user_id: source.user_id, follower_user_id: post.user_id, follower_post_id: post.id,
  };
}

/** The `retake` and `passed` strands the new posts make (CONTRACT 8e, 8f): a frame's start, a pass's original. */
async function linkedStrands(candidates) {
  const store = momentStore();
  const frames = candidates.filter((row) => row.is_story && store.meta(row).retake?.of);
  const posts = candidates.filter((row) => !row.is_story);
  // A hundred ids a read, side by side, here and for the linked posts below: two hours' posts in one read made the
  // request line too long, and the failed read ended the whole run.
  const studios = await store.readInBatches(posts.map((r) => r.id), (batch) => supabaseAdmin
    .from('PostStudio').select('post_id, studio').in('post_id', batch), 'passes');
  const passFrom = new Map(studios.filter((r) => r.studio?.passed_on?.from).map((r) => [r.post_id, r.studio.passed_on.from]));
  const pairs = [
    ...frames.map((row) => [row, store.meta(row).retake.of, 'retake']),
    ...posts.filter((row) => passFrom.has(row.id)).map((row) => [row, passFrom.get(row.id), 'passed']),
  ];
  if (!pairs.length) return [];
  const sources = await store.readInBatches([...new Set(pairs.map(([, id]) => id))], (batch) => supabaseAdmin
    .from('Post').select(POST_SELECT()).in('id', batch), 'the linked posts');
  const byId = new Map(sources.map((row) => [row.id, row]));
  const out = [];
  for (const [post, sourceId, kind] of pairs) {
    const source = byId.get(sourceId);
    if (!source || source.archived_at || source.moderation_state !== 'live') continue;
    try {
      const strand = await strandOf(post, source, kind);
      if (strand) out.push(strand);
    } catch (strandError) {
      logger.warn('[pulseStrands] link failed', { postId: post.id, kind, error: strandError.message });
    }
  }
  return out;
}

/**
 * The job's work (jobs/pulseStrands.js): the posts and Moments of the last two hours whose authors have the switch on
 * and marked Want to go on someone else's post within 30 days before; each one that stands near what it marked makes a
 * strand. Safe to run twice (one strand per source, follower and kind). Answers how many it made.
 */
/** Whether `pulse_reinvented` is on for anyone at all (globally, the team, or a chosen account): the cached flag row. */
async function onForAnyone() {
  try {
    // eslint-disable-next-line global-require
    const flag = await require('../featureFlagService').getFlag(momentStore().REINVENTED_FLAG);
    return Boolean(flag && (flag.enabled_globally || flag.enabled_for_internal_team || (flag.beta_user_ids || []).length));
  } catch {
    return false;
  }
}

async function findNew(now = Date.now()) {
  // With the switch off for everyone, nothing at all: no read but the cached flag's (LEAD-3 06:31).
  if (!(await onForAnyone())) return 0;
  const since = new Date(now - LOOK_BACK_MS).toISOString();
  const store = momentStore();
  const placed = () => supabaseAdmin.from('Post').select(POST_SELECT())
    .not('latitude', 'is', null).is('archived_at', null).eq('moderation_state', 'live');
  // The two hours' posts, newest first, a page at a time until all are read (up to WINDOW_PAGES pages). Only the
  // oldest BATCH were read: in a busier two hours a new post waited until it was among them, so its strand came up to
  // two hours late, or never. A post made between two pages comes back twice and is taken once.
  const recent = new Map();
  for (let from = 0; from < WINDOW_PAGES * BATCH; from += BATCH) {
    const { data, error } = await placed().gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + BATCH - 1);
    if (error) throw new Error(`Failed to load new posts: ${error.message}`);
    for (const row of data || []) recent.set(row.id, row);
    if ((data || []).length < BATCH) break;
  }
  // A Moment shared later is made up to a day before it goes live, so it was never among the two hours' posts while it
  // stood. Those made in the day before are read too, and kept when the time they went live is in the two hours.
  const { data: later, error: laterError } = await placed().eq('is_story', true)
    .not('post_metadata->moment->>share_at', 'is', null)
    .gte('created_at', new Date(now - LOOK_BACK_MS - DAY_MS).toISOString()).lt('created_at', since)
    .order('created_at', { ascending: false }).limit(BATCH);
  if (laterError) throw new Error(`Failed to load Moments shared later: ${laterError.message}`);
  for (const row of later || []) if (store.wentLiveAt(row) >= now - LOOK_BACK_MS) recent.set(row.id, row);
  // Oldest first, as before: of two posts one person made from the same place, the first is the one the strand names.
  const posts = [...recent.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const fresh = posts.filter((row) => standing(row) && !penName.isPenNameRow(row));
  const authors = [...new Set(fresh.map((row) => String(row.user_id)))];
  const on = new Set((await Promise.all(authors.map(async (id) => ((await store.reinventedOn(id)) ? id : null)))).filter(Boolean));
  // The follower's own choice (LEAD-3 06:19): "Tell people when their post led me somewhere", on unless turned off.
  // eslint-disable-next-line global-require
  const choices = await require('./aiSetting').strandsOnFor([...on]);
  const candidates = fresh.filter((row) => on.has(String(row.user_id)) && choices.get(String(row.user_id)) !== false);
  if (!candidates.length) return 0;
  const earliest = new Date(Math.min(...candidates.map((row) => Date.parse(row.created_at))) - WANT_DAYS * DAY_MS).toISOString();
  // A hundred ids a read, side by side: hundreds in one made the request line too long. Each read a page at a time
  // in one order: a single read answers at most 1,000 rows whatever it asks for, and marks past them were never seen.
  const marks = await store.readInBatches([...new Set(candidates.map((row) => String(row.user_id)))], (batch) => replies()
    .upTo(MAX_MARKS, () => supabaseAdmin.from('PostLike').select('user_id, post_id, created_at').in('user_id', batch)
      .eq('reaction', 'want_to_go').gte('created_at', earliest)
      .order('created_at', { ascending: false }).order('id', { ascending: false })), 'Want to go marks');
  const sources = await store.readInBatches([...new Set(marks.map((mark) => mark.post_id))], (batch) => supabaseAdmin
    .from('Post').select(POST_SELECT()).in('id', batch), 'marked posts');
  const byId = new Map(sources.map((row) => [row.id, row]));
  // Each person's marks together, so a post looks only at its author's.
  const marksOf = new Map();
  for (const mark of marks) {
    const who = String(mark.user_id);
    if (!marksOf.has(who)) marksOf.set(who, []);
    marksOf.get(who).push(mark);
  }
  const made = [];
  for (const post of candidates) {
    const posted = Date.parse(post.created_at);
    const mine = (marksOf.get(String(post.user_id)) || []).filter((mark) => Date.parse(mark.created_at) < posted
      && posted - Date.parse(mark.created_at) <= WANT_DAYS * DAY_MS);
    for (const mark of mine) {
      const source = byId.get(mark.post_id);
      if (!source || source.archive_reason === 'moderation' || source.moderation_state === 'removed') continue;
      try {
        const strand = await strandOf(post, source);
        if (strand) made.push(strand);
      } catch (strandError) {
        logger.warn('[pulseStrands] pair failed', { postId: post.id, sourceId: source.id, error: strandError.message });
      }
    }
  }
  // A Retake frame tells the start's author (kind `retake`); a pass tells the original's author (kind `passed`).
  made.push(...await linkedStrands(candidates));
  if (!made.length) return 0;
  const { data: kept, error: insertError } = await supabaseAdmin.from('PostStrand')
    .upsert(made, { onConflict: 'source_post_id,follower_user_id,kind', ignoreDuplicates: true }).select('id');
  if (insertError) throw new Error(`Failed to keep strands: ${insertError.message}`);
  return (kept || []).length;
}

// ─── Reading (the source's author; the follower's own side) ─────────────────

function labelOf(people, count, type, today, kind = 'went', extra = {}) {
  const what = type === 'moment' ? 'your Moment' : 'your post';
  const first = (person) => String(person?.name || 'Someone').split(/\s+/)[0];
  const who = count === 1 ? first(people[0])
    : count === 2 && people.length === 2 ? `${first(people[0])} and ${first(people[1])}` : `${count} people`;
  if (kind === 'retake') {
    const title = extra.title ? ` "${extra.title}"` : '';
    return `${who} stood where you stood and added to your Retake${title}${count > 2 && today ? ' today' : ''}.`;
  }
  if (kind === 'passed') return `${who} carried ${what} on${count > 2 && today ? ' today' : ''}.`;
  if (count <= 2 && who !== `${count} people`) return `${who} went because of ${what}.`;
  return `${count} people went because of ${what}${today ? ' today' : ''}.`;
}

/**
 * GET /strands — the strands told to `userId` (their posts' followers), grouped by source and day, newest first; with
 * `side=mine`, the strands they are in. Rows whose follower post or person the reader can no longer see are left out.
 */
async function list(userId, { side, cursor } = {}) {
  const store = momentStore();
  const offset = Math.max(0, Number.parseInt(cursor || '0', 10) || 0);
  const mine = side === 'mine';
  const { data, error } = await supabaseAdmin.from('PostStrand')
    .select('id, kind, source_post_id, source_user_id, follower_user_id, follower_post_id, created_at, seen_at')
    .eq(mine ? 'follower_user_id' : 'source_user_id', userId).is('taken_back_at', null).order('created_at', { ascending: false })
    // Rows made in the same instant keep one order from page to page.
    .order('id', { ascending: false })
    .range(offset, offset + BATCH);
  if (error) throw new Error(`Failed to load strands: ${error.message}`);
  // One row more than a batch is read, only to know whether there are more; the page is made from the batch.
  const moreRows = (data || []).length > BATCH;
  const rows = (data || []).slice(0, BATCH);
  // Where the next page starts: just past the rows this page used, counted in rows as they were read. (It used to be a
  // fixed step, which skipped the rest of a batch after one page of groups, or showed rows again when some were hidden.)
  const after = (index) => String(offset + index);
  const postIds = [...new Set(rows.flatMap((row) => [row.source_post_id, row.follower_post_id]))];
  // A hundred ids a read, side by side: some four hundred in one made the request line too long.
  const [posts, blocked] = await Promise.all([
    store.readInBatches(postIds, (batch) => supabaseAdmin.from('Post').select(POST_SELECT()).in('id', batch), "strands' posts"),
    blockService.blockedUserIds(userId),
  ]);
  const byId = new Map(posts.map((row) => [row.id, row]));
  const other = (row) => String(mine ? row.source_user_id : row.follower_user_id);
  const ons = new Map(await Promise.all([...new Set(rows.map(other))].map(async (id) => [id, await store.reinventedOn(id)])));
  const listed = rows.filter((row) => {
    const follower = byId.get(row.follower_post_id);
    const source = byId.get(row.source_post_id);
    if (!follower || !source || blocked.has(other(row)) || !ons.get(other(row))) return false;
    // A post deleted since (a Moment is archived, not removed), or held for review or removed by moderation, takes its
    // strand off both lists (CONTRACT 8c: "a follower who deletes the post leaves the list").
    const standing = (post) => !post.archived_at && !post.is_archived && post.moderation_state === 'live';
    return standing(follower) && standing(source);
  });
  // The source's author sees a follower's post only as today's rules let them (it may have changed since): maySee's
  // rules, with one viewer context for every Moment's author and the block list read above. Checked one row after
  // another, each Moment built its own context and the page could time out; a post's own read rule runs a few at a time.
  let seen = listed.map(() => true);
  if (!mine) {
    const followers = listed.map((row) => byId.get(row.follower_post_id));
    const moments = followers.filter((post) => post.is_story);
    const ctx = moments.length ? await store.viewerContext(userId, moments.map((post) => post.user_id)) : null;
    // eslint-disable-next-line global-require
    const { canReadPost } = require('./readAccess');
    seen = await runLimited(followers, READS_AT_ONCE, (post) => (post.is_story ? store.canSee(post, ctx)
      : canReadPost(post, userId, undefined, blocked)));
  }
  const visible = listed.filter((_, index) => seen[index]);
  const authors = await store.loadAuthors(visible.map((row) => (mine ? row.source_user_id : row.follower_user_id)));
  if (mine) {
    const shown = visible.slice(0, PAGE);
    const cut = visible.length > PAGE ? rows.indexOf(visible[PAGE]) : null;
    return {
      strands: shown.map((row) => ({
        id: row.id, kind: row.kind, source_post_id: row.source_post_id, author: authors.get(String(row.source_user_id)) || null,
        follower_post_id: row.follower_post_id, at: row.created_at,
      })),
      next_cursor: cut != null ? after(cut) : (moreRows ? after(BATCH) : null),
    };
  }
  const today = DateTime.now().setZone(ZONE).toISODate();
  const groups = new Map();
  // A group is a source's strands of one day, and the rows come newest first, so groups of different days never mix:
  // the page is whole days, ended at the first day's end after PAGE groups, and the next page starts at the next
  // day's first row. (Ended in the middle of a day, the rest of an open group came back on the next page as a second
  // card for the same source and day.)
  let cut = null;
  let lastDay = null;
  let lastDayAt = 0;
  const days = new Set();
  for (const row of visible) {
    const day = DateTime.fromISO(row.created_at).setZone(ZONE).toISODate();
    if (day !== lastDay) {
      if (groups.size >= PAGE) {
        cut = rows.indexOf(row);
        break;
      }
      lastDay = day;
      lastDayAt = rows.indexOf(row);
      days.add(day);
    }
    const key = `${row.source_post_id}|${day}|${row.kind}`;
    if (!groups.has(key)) groups.set(key, { source: byId.get(row.source_post_id), day, kind: row.kind, rows: [] });
    groups.get(key).rows.push(row);
  }
  // The batch ended inside its last day (there are more rows): that day waits whole for the next page, unless it is
  // the only day here.
  if (cut == null && moreRows && days.size > 1) {
    for (const [key, group] of groups) if (group.day === lastDay) groups.delete(key);
    cut = lastDayAt;
  }
  const page = [...groups.values()];
  return {
    strands: page.map((group) => {
      const type = group.source.is_story ? 'moment' : 'post';
      const people = group.rows.slice(0, 3).map((row) => authors.get(String(row.follower_user_id))).filter(Boolean);
      return {
        // `ended`: a Moment whose own read now answers 410, so the app opens it as a kept Moment instead of "Moment ended".
        source: {
          id: group.source.id, type, caption: String(group.source.content || '').slice(0, 100) || null,
          ended: type === 'moment' && store.hasEnded(group.source),
        },
        day: group.day,
        count: group.rows.length,
        people,
        kind: group.kind,
        label: labelOf(people, group.rows.length, type, group.day === today, group.kind, {
          title: group.source.is_story ? momentStore().meta(group.source).retake?.title : null,
        }),
        unseen: group.rows.some((row) => !row.seen_at),
        items: group.rows.map((row) => ({
          id: row.id, follower: authors.get(String(row.follower_user_id)) || null, follower_post_id: row.follower_post_id, at: row.created_at,
        })),
      };
    }),
    unseen_count: visible.filter((row) => !row.seen_at).length,
    next_cursor: cut != null ? after(cut) : (moreRows ? after(BATCH) : null),
  };
}

/** POST /strands/seen — { ids } or { all: true }: the source's author saw them. */
async function markSeen(userId, { ids, all } = {}) {
  let query = supabaseAdmin.from('PostStrand').update({ seen_at: new Date().toISOString() })
    .eq('source_user_id', userId).is('seen_at', null).is('taken_back_at', null);
  if (!all) {
    const chosen = (Array.isArray(ids) ? ids : []).filter((id) => UUID.test(String(id))).slice(0, 200);
    if (!chosen.length) throw fail(400, 'STRAND_INVALID', 'Send the ids of the strands seen, or all: true.');
    query = query.in('id', chosen);
  }
  const { error } = await query;
  if (error) throw new Error(`Failed to mark strands seen: ${error.message}`);
}

/**
 * DELETE /strands/:id — the follower takes back a strand they are in. Kept as taken back (never deleted), so the job,
 * which may look at the same post again, never makes it again; the source's author no longer sees it.
 */
async function remove(userId, id) {
  if (!UUID.test(String(id || ''))) throw fail(404, 'STRAND_NOT_FOUND', 'This could not be found.');
  const { data, error } = await supabaseAdmin.from('PostStrand').update({ taken_back_at: new Date().toISOString() })
    .eq('id', id).eq('follower_user_id', userId).is('taken_back_at', null).select('id');
  if (error) throw new Error(`Failed to remove the strand: ${error.message}`);
  if (!data?.length) throw fail(404, 'STRAND_NOT_FOUND', 'This could not be found.');
}

module.exports = { findNew, list, markSeen, remove, strandOf, samePlace, onForAnyone, NEAR_M, WANT_DAYS };
