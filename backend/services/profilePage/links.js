/**
 * Links for one purpose (CONTRACT.md Changes v1.3; founder item 9.1): a person shares chosen parts of their profile
 * behind a long random key. At most 10 live links a person (50 kept). A key is the link's only credential: it is never
 * logged (app.js redacts it from the request log; nothing here logs it) and it stops working the moment its link is
 * switched off, ends, or the person turns links off. Opens are a count and the last day, never who (item 9.6).
 * On (SPEC rule 4.12); PROFILE_LINKS=0, or PROFILE_SOURCES=0, is the emergency off.
 * A link shows every Work piece it may (pieces null), or exactly the ones its maker chose (CONTRACT P6).
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { PART_KEYS, readShare, reaches } = require('./parts');
const { readRows, withTiesFrom } = require('./sources');

const MAX_LIVE = 10;
const MAX_KEPT = 50;
const MAX_PIECES = 120; // the rows hold up to 80 of a person's own pieces and 40 signed on others'
const KEY_RE = /^[A-Za-z0-9_-]{32,64}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const LINK_SELECT = 'id, user_id, name, key, parts, pieces, ends_on, switched_off_at, opens, last_opened_on, created_at';

class LinkRefusal extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const NOT_FOUND = () => new LinkRefusal(404, 'PROFILE_LINK_NOT_FOUND', 'This link isn\'t working.');

function today() {
  return require('./compose').localDate(new Date(), require('./compose').PACIFIC);
}

function newKey() {
  return crypto.randomBytes(24).toString('base64url'); // 32 characters, 192 bits
}

/** The link's parts with every key, true or false. */
function fullParts(parts) {
  return Object.fromEntries(PART_KEYS.map((key) => [key, parts?.[key] === true]));
}

function isLive(row, linksEnabled, day = today()) {
  return linksEnabled && !row.switched_off_at && (!row.ends_on || row.ends_on >= day);
}

/** `items`: what the person can pick (pickable), needed only for a link with a chosen list. */
function serialize(row, { username, webBase, linksEnabled, day, items = [] }) {
  return {
    id: row.id,
    name: row.name,
    url: `${webBase}/${encodeURIComponent(username)}/v/${row.key}`,
    parts: fullParts(row.parts),
    pieces: chosen(row, items)?.map((item) => item.id) ?? null,
    ends_on: row.ends_on || null,
    switched_off: Boolean(row.switched_off_at),
    live: isLive(row, linksEnabled, day),
    opens: row.opens || 0,
    last_opened_on: row.last_opened_on || null,
    created_at: row.created_at,
  };
}

async function listRows(userId) {
  const { data, error } = await supabaseAdmin.from('ProfileShareLink').select(LINK_SELECT)
    .eq('user_id', userId).order('created_at', { ascending: false }).limit(MAX_KEPT);
  if (error) throw error;
  return data || [];
}

// ---------- which Work pieces a link shows (CONTRACT P6) ----------

/**
 * What the person can pick for a link, in the page's order: their own finished, shown pieces, then the ones they signed
 * on someone else's work. Each is { id, row, tie, open }. Someone else's piece is `open` only while a signed-out visitor
 * could open it on its owner's own page (a public profile anyone can find, the owner's Work part and the piece itself set
 * to anyone): the signer's choice never publishes another person's piece. `only`: just these ids, so a link's read asks
 * for the other owners' rows only when one of their pieces was chosen. Owners that can't be read count as closed.
 */
async function pickable(rows, { only = null } = {}) {
  const wanted = (id) => !only || only.has(String(id));
  const own = (rows.pieces || []).filter((row) => row.title && wanted(row.id))
    .map((row) => ({ id: String(row.id), row, tie: null, open: true }));
  const ties = withTiesFrom(rows).filter((t) => t.piece?.title && wanted(t.piece.id));
  if (!ties.length) return own;
  const owners = await readRows([...new Set(ties.map((t) => String(t.owner_id)))], null, { rowLimit: 1 }).catch((err) => {
    logger.warn('Pieces signed on others\' work unavailable for a link; left out', { error: err.message });
    return new Map();
  });
  return [...own, ...ties.map((tie) => {
    const theirs = owners.get(String(tie.owner_id));
    const row = (theirs?.pieces || []).find((r) => String(r.id) === String(tie.piece.id)) || null;
    const open = Boolean(row) && (row.audience || 'anyone') === 'anyone' && reaches(readShare(theirs.share).parts, 'work', 'link')
      && (theirs.profile_visibility || 'public') === 'public' && (theirs.local_profile?.profile_visibility || 'public') === 'public'
      && [theirs.privacy?.search_visibility, theirs.local_profile?.search_visibility].every((who) => who !== 'nobody' && who !== 'mutuals');
    return { id: String(tie.piece.id), row: row || tie.piece, tie, open };
  })];
}

/**
 * The picked items a link shows now, or null for every piece it may show. A removed, hidden or draft piece isn't in
 * `items`, so it has left; a piece signed on someone else's work also has to be signed since before the choice was saved,
 * so one whose name came off and was signed again later doesn't come back by itself.
 */
function chosen(row, items) {
  if (!row.pieces) return null;
  const ids = new Set((row.pieces.ids || []).map(String));
  const savedAt = new Date(row.pieces.saved_at || 0).getTime();
  return items.filter((item) => ids.has(item.id) && item.open && (!item.tie || new Date(item.tie.signed_at).getTime() <= savedAt));
}

/** For one opened link: null, or { own: the ids of the person's own pieces, with: piece id → its owner's row }. */
async function choiceOf(row, rows) {
  if (!row.pieces) return null;
  const items = chosen(row, await pickable(rows, { only: new Set((row.pieces.ids || []).map(String)) }));
  return {
    own: new Set(items.filter((item) => !item.tie).map((item) => item.id)),
    with: new Map(items.filter((item) => item.tie).map((item) => [item.id, item.row])),
  };
}

const KEPT_TO = { members: 'Shows to people on Pantopus', connections: 'Shows to your connections' };
const CHOICE_NOTE = 'Anyone with this link sees the pieces you choose, even ones you keep to people on Pantopus or your connections.';

/** The rows of the sheet's chooser (CONTRACT P6.2). */
function choicesOf(items) {
  const { pieceOf } = require('./compose');
  return items.map(({ id, row, tie, open }) => {
    const { piece } = pieceOf(row, '', false);
    const owner = tie ? (tie.owner_shown?.name || 'someone else') : null;
    const audience = tie ? 'anyone' : (row.audience || 'anyone');
    return {
      id, title: piece.title, kind: piece.kind, year: (piece.to || piece.from || '').slice(0, 4) || null, cover_url: piece.cover_url,
      audience, with: owner, can_show: open,
      note: open ? (KEPT_TO[audience] || null) : `${owner} doesn't show this piece to anyone with a link.`,
    };
  });
}

/** On how many working links that show Work the person chose this piece (its "How this piece will show"). */
function linksChoosing(linkRows, pieceId, linksEnabled) {
  const day = today();
  return (linkRows || []).filter((row) => isLive(row, linksEnabled, day) && row.parts?.work === true
    && (row.pieces?.ids || []).some((id) => String(id) === String(pieceId))).length;
}

// ---------- checking a body ----------

function checkName(name) {
  if (typeof name !== 'string') return null;
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length >= 1 && clean.length <= 60 ? clean : null;
}

function checkParts(parts) {
  if (!parts || typeof parts !== 'object' || Array.isArray(parts)) return null;
  for (const [key, value] of Object.entries(parts)) {
    if (!PART_KEYS.includes(key) || typeof value !== 'boolean') return null;
  }
  return parts;
}

function checkEndsOn(value, day) {
  if (value === null) return { value: null };
  if (typeof value !== 'string' || !DAY_RE.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return value >= day ? { value } : null;
}

/** The `pieces` of a body as stored: null for every piece, else the chosen ids, each one the person can pick now. */
async function checkPieces(value, readItems) {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_PIECES || value.some((id) => typeof id !== 'string')) {
    throw invalid('Choose pieces from your Work, or show all of them.');
  }
  const ids = [...new Set(value.map((id) => id.toLowerCase()))];
  const open = ids.length ? new Set((await readItems()).filter((item) => item.open).map((item) => item.id)) : new Set();
  if (ids.some((id) => !open.has(id))) throw invalid('One of those pieces can\'t be on a link any more. Open your links again and choose.');
  return { ids, saved_at: new Date().toISOString() };
}

function invalid(message) {
  return new LinkRefusal(400, 'PROFILE_LINK_INVALID', message);
}

// ---------- the owner's writes ----------

async function createLink(userId, body, { linksEnabled, readItems }) {
  if (!linksEnabled) throw new LinkRefusal(409, 'PROFILE_LINKS_OFF_FOR_YOU', 'Links for one purpose are off for you. Turn them on first.');
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Send a name and the parts the link shows.');
  const unknown = Object.keys(body).filter((k) => !['name', 'parts', 'pieces', 'ends_on'].includes(k));
  if (unknown.length) throw invalid('A link takes a name, its parts, its pieces and an optional last day.');
  const day = today();
  const name = checkName(body.name);
  if (!name) throw invalid('Give the link a name of 1 to 60 characters.');
  const parts = body.parts === undefined ? {} : checkParts(body.parts);
  if (!parts) throw invalid('Each part is on (true) or off (false).');
  const ends = body.ends_on === undefined ? { value: null } : checkEndsOn(body.ends_on, day);
  if (!ends) throw invalid('The last day is today or later, written YYYY-MM-DD.');
  const rows = await listRows(userId);
  if (rows.length >= MAX_KEPT) throw new LinkRefusal(409, 'PROFILE_LINKS_LIMIT', `You can keep ${MAX_KEPT} links. Delete one first.`);
  if (rows.filter((r) => isLive(r, true, day)).length >= MAX_LIVE) {
    throw new LinkRefusal(409, 'PROFILE_LINKS_LIMIT', `You can have ${MAX_LIVE} links working at once. Switch one off first.`);
  }
  const pieces = body.pieces === undefined ? null : await checkPieces(body.pieces, readItems);
  const { data, error } = await supabaseAdmin.from('ProfileShareLink')
    .insert({ user_id: userId, name, key: newKey(), parts: fullParts(parts), pieces, ends_on: ends.value })
    .select(LINK_SELECT).single();
  if (error) throw error;
  logger.info('Profile link made', { userId, linkId: data.id });
  return data;
}

async function ownRow(userId, id) {
  const { data, error } = await supabaseAdmin.from('ProfileShareLink').select(LINK_SELECT)
    .eq('id', id).eq('user_id', userId).maybeSingle();
  if (error) {
    if (error.code === '22P02') throw NOT_FOUND();
    throw error;
  }
  if (!data) throw NOT_FOUND();
  return data;
}

async function updateLink(userId, id, body, { readItems }) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Send what to change.');
  const unknown = Object.keys(body).filter((k) => !['name', 'parts', 'pieces', 'ends_on', 'switched_off'].includes(k));
  if (unknown.length) throw invalid('A link takes a name, its parts, its pieces, a last day and switched off.');
  const row = await ownRow(userId, id);
  const day = today();
  const change = {};
  if (body.name !== undefined) {
    const name = checkName(body.name);
    if (!name) throw invalid('Give the link a name of 1 to 60 characters.');
    change.name = name;
  }
  if (body.parts !== undefined) {
    const parts = checkParts(body.parts);
    if (!parts) throw invalid('Each part is on (true) or off (false).');
    change.parts = fullParts({ ...fullParts(row.parts), ...parts });
  }
  // Not sent (an app that doesn't know it, or a save of something else): the choice stays.
  if (body.pieces !== undefined) change.pieces = await checkPieces(body.pieces, readItems);
  if (body.ends_on !== undefined) {
    const ends = checkEndsOn(body.ends_on, day);
    if (!ends) throw invalid('The last day is today or later, written YYYY-MM-DD.');
    change.ends_on = ends.value;
  }
  if (body.switched_off !== undefined) {
    if (typeof body.switched_off !== 'boolean') throw invalid('Switched off is true or false.');
    change.switched_off_at = body.switched_off ? (row.switched_off_at || new Date().toISOString()) : null;
  }
  const after = { ...row, ...change };
  if (isLive(after, true, day) && !isLive(row, true, day)) {
    const live = (await listRows(userId)).filter((r) => r.id !== row.id && isLive(r, true, day)).length;
    if (live >= MAX_LIVE) {
      throw new LinkRefusal(409, 'PROFILE_LINKS_LIMIT', `You can have ${MAX_LIVE} links working at once. Switch one off first.`);
    }
  }
  if (!Object.keys(change).length) return row;
  const { data, error } = await supabaseAdmin.from('ProfileShareLink')
    .update({ ...change, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('user_id', userId).select(LINK_SELECT).single();
  if (error) throw error;
  return data;
}

async function deleteLink(userId, id) {
  const row = await ownRow(userId, id);
  const { error } = await supabaseAdmin.from('ProfileShareLink').delete().eq('id', row.id).eq('user_id', userId);
  if (error) throw error;
  return { id: row.id, deleted: true };
}

// ---------- opening a link ----------

/** The link behind a key, or throws the one 404 every key that doesn't open gets. */
async function rowForKey(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) throw NOT_FOUND();
  const { data, error } = await supabaseAdmin.from('ProfileShareLink')
    .select('id, user_id, parts, pieces, ends_on, switched_off_at').eq('key', key).maybeSingle();
  if (error) throw error;
  if (!data) throw NOT_FOUND();
  return data;
}

/** Counts one open (never who). Doesn't hold up the answer; a failed count is logged without the key. */
function countOpen(linkId) {
  supabaseAdmin.rpc('profile_share_link_opened', { p_link_id: linkId, p_day: today() })
    .then(({ error }) => { if (error) logger.warn('Profile link open not counted', { linkId, error: error.message }); })
    .catch((err) => logger.warn('Profile link open not counted', { linkId, error: err.message }));
}

module.exports = {
  LinkRefusal, NOT_FOUND, MAX_LIVE, listRows, serialize, createLink, updateLink, deleteLink, rowForKey, countOpen,
  isLive, today, fullParts, pickable, choiceOf, choicesOf, CHOICE_NOTE, linksChoosing,
};
