'use strict';

// Pulse, reinvented, phase 5: filters on the list and the map (coord CONTRACT 10a, PHASE-5 piece B). Several kinds at
// once, when, from (everyone or connections), shared (posted to everyone or to connections only; founder, 2026-11-30),
// state (unanswered Asks, plans with room) and since (new since the last visit). All optional and additive: a request that sends none of them is answered exactly as before, and today's single
// `chip` keeps working. Nothing here decides who may see what: it only narrows what today's reads already let the
// reader see.
//
// Founder, 2026-11-30 ("if I choose Posts or Moments nothing changes in the map or list"): a Heads-up is a post like any
// other, so What and the time narrow it too (it used to show whatever was filtered). The map's time row is one rule for
// the map and the list (`timeRule`): Live is the last 24 hours of posts and every Moment still live; Today and This week
// what was posted since the place's midnight or in the last 7 days; All time everything; Tonight and This weekend the
// events and plans on then. The list takes it as `time` and keeps exactly what the map draws.

const { DateTime } = require('luxon');
const { SYSTEM_ACCOUNT_ID } = require('../penName/owner');

// `posts` (the original Pulse beside Moments): every post that stays, whatever its type, and no Moment or plan ticket.
const KINDS = ['live', 'posts', 'learn', 'spots', 'ask', 'plans', 'sports'];
const WHENS = ['now', 'today', 'tonight', 'weekend'];
// The map's time row (CONTRACT 6b): back in time, then forward (plans and events only).
const TIMES = ['live', 'today', 'week', 'all', 'tonight', 'weekend'];
const FORWARD_TIMES = ['tonight', 'weekend'];
const DAY_MS = 24 * 60 * 60 * 1000;
const FROMS = ['everyone', 'connections'];
// Who a post or Moment was posted to: everyone it reaches (no narrowing) or connections only. `from` asks who wrote it.
const SHAREDS = ['everyone', 'connections'];
const STATES = ['unanswered', 'room'];
const FIELDS = ['kinds', 'when', 'from', 'shared', 'state', 'since', 'time'];
const FALLBACK_ZONE = 'America/Los_Angeles';

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/** A comma list of names from `allowed`, each once, or throws `code`. */
function names(raw, allowed, what, code) {
  const list = String(raw).split(',').map((part) => part.trim()).filter(Boolean);
  if (!list.length || list.some((name) => !allowed.includes(name)) || new Set(list).size !== list.length) {
    throw fail(400, code, `${what} takes ${allowed.join(', ')}, each once.`);
  }
  return [...list].sort((a, b) => allowed.indexOf(a) - allowed.indexOf(b));
}

/**
 * The filters a request sent, normalised, or null when it sent none (CONTRACT 10a). `query` is the raw query; `forMap`:
 * the map takes no `when` (its `time` row is the When, read by its own route, never as a filter). `code` is the route's
 * own 400 code. The list's `time` is the map's time row (the list keeps what the map draws); with it, `when` is not read.
 */
function parse(query, { forMap = false, code = 'LIST_INVALID' } = {}) {
  const q = query || {};
  const fields = forMap ? FIELDS.filter((field) => field !== 'time') : FIELDS;
  if (!fields.some((field) => q[field] != null && q[field] !== '')) return null;
  if (!forMap && q.kinds != null && q.chip != null && q.chip !== '') {
    throw fail(400, code, 'Choose kinds or a chip, not both.');
  }
  if (forMap && q.when != null && q.when !== '') throw fail(400, code, 'The map takes its time row as its when.');
  const out = { kinds: null, when: null, from: null, shared: null, state: null, since: null, time: null };
  if (q.kinds != null && q.kinds !== '') out.kinds = names(q.kinds, KINDS, 'kinds', code);
  if (q.when != null && q.when !== '') {
    if (!WHENS.includes(String(q.when))) throw fail(400, code, `when takes ${WHENS.join(', ')}.`);
    out.when = String(q.when);
  }
  if (q.from != null && q.from !== '') {
    if (!FROMS.includes(String(q.from))) throw fail(400, code, `from takes ${FROMS.join(' or ')}.`);
    out.from = String(q.from);
  }
  if (q.shared != null && q.shared !== '') {
    if (!SHAREDS.includes(String(q.shared))) throw fail(400, code, `shared takes ${SHAREDS.join(' or ')}.`);
    out.shared = String(q.shared);
  }
  if (q.state != null && q.state !== '') out.state = names(q.state, STATES, 'state', code);
  if (q.since != null && q.since !== '') {
    const at = Date.parse(String(q.since));
    if (!Number.isFinite(at) || String(q.since).length > 40) throw fail(400, code, 'since takes an ISO time.');
    out.since = new Date(at).toISOString();
  }
  if (!forMap && q.time != null && q.time !== '') {
    if (!TIMES.includes(String(q.time))) throw fail(400, code, `time takes ${TIMES.join(', ')}.`);
    out.time = String(q.time);
  }
  return out;
}

/** Whether the filters narrow anything beyond the time row (What, From, Posted to, State, New since). */
function narrows(filters) {
  if (!filters) return false;
  return Boolean(filters.kinds || (filters.when && !filters.time) || filters.from || filters.shared || filters.state
    || filters.since || filters.chipOnly);
}

/** A short, stable form of the filters for the list's cursor: a next page with other filters is refused. */
/**
 * A chip sent alone (not `all`) as the filters it narrows like: that one kind, with the Heads-ups always (CONTRACT 10a).
 * Chip-only: no `filters` echo and no cursor mark, so the answer and its pages are as a plain chip's were.
 */
function chipOnly(chip) {
  return { kinds: [chip], when: null, from: null, shared: null, state: null, since: null, time: null, chipOnly: true };
}

function signature(filters) {
  if (!filters || filters.chipOnly) return null;
  const parts = [filters.kinds?.join('+') || '', filters.when || '', filters.from || '', filters.state?.join('+') || '',
    filters.since || ''];
  // Added last, and only when set, so a cursor made before `shared` (or `time`) existed still reads as the same filters.
  if (filters.shared && filters.shared !== 'everyone') parts.push(`shared=${filters.shared}`);
  if (filters.time) parts.push(`time=${filters.time}`);
  return parts.join('|');
}

/** The windows `when` means at a place (ms): today from midnight, tonight from 5 pm, the weekend's Saturday and Sunday. */
function windowsAt(zone, now = Date.now()) {
  const here = DateTime.fromMillis(now, { zone: zone || FALLBACK_ZONE });
  const midnight = here.startOf('day');
  const endOfDay = here.endOf('day');
  // The weekend under way, or the coming one: Saturday 00:00 to Sunday's end.
  const saturday = here.weekday === 7 ? midnight.minus({ days: 1 }) : midnight.plus({ days: (6 - here.weekday + 7) % 7 });
  return {
    today: { from: midnight.toMillis(), to: endOfDay.toMillis() },
    tonight: { from: midnight.set({ hour: 17 }).toMillis(), to: endOfDay.toMillis() },
    weekend: { from: saturday.toMillis(), to: saturday.plus({ days: 1 }).endOf('day').toMillis() },
  };
}

/** An Event post's time: its date to its end (its date alone when it has none), in ms; null when it has none. */
function eventSpan(post) {
  const start = Date.parse(post?.event_date || '');
  if (!Number.isFinite(start)) return null;
  const end = Date.parse(post?.event_end_date || '');
  return { start, end: Number.isFinite(end) && end >= start ? end : start };
}

/**
 * What the map's time row keeps at a place (CONTRACT 6b; founder, 2026-11-30: Live is the last 24 hours), in ms:
 * `since` for posts and kept Moments that ended, by when they were posted; `momentSince` for Moments still live (Live:
 * every one still live, whenever it was posted); `forward` the window of Tonight or This weekend (event posts there, no
 * Moment). Every field is null for All time.
 */
function timeRule(time, zone, now = Date.now()) {
  if (FORWARD_TIMES.includes(time)) return { since: null, momentSince: null, forward: windowsAt(zone, now)[time] };
  if (time === 'live') return { since: now - DAY_MS, momentSince: null, forward: null };
  if (time === 'today') {
    const midnight = windowsAt(zone, now).today.from;
    return { since: midnight, momentSince: midnight, forward: null };
  }
  if (time === 'week') return { since: now - 7 * DAY_MS, momentSince: now - 7 * DAY_MS, forward: null };
  return { since: null, momentSince: null, forward: null };
}

/** Whether a post is in a time rule: an event on in the forward window, else one posted since its start. */
function postInTime(post, rule) {
  if (!rule) return true;
  if (rule.forward) {
    const span = post?.post_type === 'event' ? eventSpan(post) : null;
    return Boolean(span) && span.end >= rule.forward.from && span.start <= rule.forward.to;
  }
  return rule.since == null || Date.parse(post?.created_at || '') >= rule.since;
}

/** Whether a Moment shown at `shownAt` is in a time rule: `live` (still live) or a kept one that ended (a post now). */
function momentInTime(shownAt, live, rule) {
  if (!rule) return true;
  if (rule.forward) return false;
  const since = live ? rule.momentSince : rule.since;
  return since == null || Date.parse(shownAt || '') >= since;
}

/**
 * Whether a post was posted to connections only: it goes to connections and not to the area (a post sent to the area
 * that also crossed to connections reached everyone). Read from where the server sent it, else its audience.
 */
function postedToConnectionsOnly(post) {
  const targets = post?.distribution_targets;
  if (Array.isArray(targets)) return targets.includes('connections') && !targets.includes('place');
  return post?.audience === 'connections';
}

/**
 * Whether a post names something other than the person who wrote it: a business's post names the business, a Beacon's
 * its persona. The row the list reads still carries the writer's id, so "from people I know" (or one circle) kept such
 * a post exactly when a connection had written it, which told the reader who writes for that business. Only its own
 * writer (`self`, the reader's id) is shown a business's post as theirs; the map, which tests finished posts, already
 * read it so.
 */
function writerUnnamed(post, self) {
  if (post?.identity_context_type === 'persona') return true;
  const business = post?.post_as === 'business' || post?.identity_context_type === 'business';
  return business && String(post.user_id || '') !== String(self || '');
}

/**
 * The tests one request's filters make (CONTRACT 10a), given what the reader's reads know: `chips` (list.js's CHIPS),
 * `people` (a Set of the reader's own id and their connections' ids, needed only for `from=connections`) and `zone` (the
 * place's time zone, for `when` and `time`). Returns { moments, posts, post(post), moment(row, shownAt, live), rule }:
 * - `moments`: whether any Moment can be in the answer; `posts`: whether any post can;
 * - `post(post)`: whether a post is in (a Heads-up too: it is a post like any other);
 * - `moment(row, shownAt, live)`: whether a Moment is in (`live`: still live, else a kept one that ended);
 * - `rule`: the time row's rule when the request sent `time` (timeRule), else null.
 * `self` is the reader's id (writerUnnamed).
 */
function testsFor(filters, { chips, people = null, zone = null, now = Date.now(), forMap = false, self = null }) {
  const since = filters.since ? Date.parse(filters.since) : null;
  // The map's time row, sent by the list (`time`): its rule, and `when` is not read.
  const rule = !forMap && filters.time ? timeRule(filters.time, zone, now) : null;
  const when = rule ? null : filters.when;
  const windows = when && when !== 'now' ? windowsAt(zone, now) : null;
  const byPerson = (userId) => {
    if (filters.from !== 'connections') return true;
    const id = String(userId || '');
    return id !== SYSTEM_ACCOUNT_ID && Boolean(people?.has(id));
  };
  // `shared=connections`: a Moment's own audience (`connections` or `nearby`), a post's where it was sent.
  const toConnectionsOnly = filters.shared === 'connections';
  const byAudience = (audience) => !toConnectionsOnly || audience === 'connections';
  const inChip = (name, post) => {
    const shape = chips[name]?.posts;
    if (!shape) return false;
    if (shape.postTypes && !shape.postTypes.includes(post.post_type)) return false;
    return !shape.keep || shape.keep(post);
  };
  const kindsWantPosts = !filters.kinds || filters.kinds.some((name) => chips[name]?.posts);
  const momentsAllowed = (!filters.kinds || filters.kinds.includes('live')) && !filters.state
    && !(when === 'tonight' || when === 'weekend') && !rule?.forward;

  const post = (p) => {
    if (!p) return false;
    if (!kindsWantPosts) return false;
    if (filters.kinds && !filters.kinds.some((name) => inChip(name, p))) return false;
    if (!byPerson(p.user_id)) return false;
    if (filters.from === 'connections' && writerUnnamed(p, self)) return false;
    if (toConnectionsOnly && !postedToConnectionsOnly(p)) return false;
    const created = Date.parse(p.created_at || '');
    if (since != null && !(created > since)) return false;
    if (rule && !postInTime(p, rule)) return false;
    if (windows && when === 'today' && !(created >= windows.today.from)) return false;
    if (windows && (when === 'tonight' || when === 'weekend')) {
      const span = p.post_type === 'event' ? eventSpan(p) : null;
      const window = windows[when];
      if (!span || span.end < window.from || span.start > window.to) return false;
    }
    if (filters.state) {
      const unanswered = filters.state.includes('unanswered') && p.post_type === 'ask_local' && p.resolution !== 'answered';
      const span = p.post_type === 'event' ? eventSpan(p) : null;
      const room = filters.state.includes('room') && p.post_type === 'event' && (!span || span.end >= now);
      if (!unanswered && !room) return false;
    }
    return true;
  };

  const moment = (row, shownAt, live = true) => {
    if (!momentsAllowed || !row) return false;
    if (!byPerson(row.user_id)) return false;
    if (!byAudience(row.audience)) return false;
    const at = Date.parse(shownAt || row.created_at || '');
    if (since != null && !(at > since)) return false;
    if (rule && !momentInTime(shownAt || row.created_at, live, rule)) return false;
    if (!forMap && windows && when === 'today' && !(at >= windows.today.from)) return false;
    return true;
  };

  return { moments: momentsAllowed, posts: kindsWantPosts, post, moment, byPerson, byAudience, since, rule };
}

/** The answer's echo of what was applied (CONTRACT 10a), or nothing when no filter was sent. */
function echo(filters) {
  return filters && !filters.chipOnly ? { filters: { ...filters } } : {};
}

module.exports = {
  KINDS, WHENS, FROMS, SHAREDS, STATES, FIELDS, TIMES, FORWARD_TIMES, parse, signature, narrows, testsFor, windowsAt, eventSpan,
  timeRule, postInTime, momentInTime, echo, chipOnly, writerUnnamed,
};
