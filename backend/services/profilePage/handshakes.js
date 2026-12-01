/**
 * The handshake (~/pantopus-profile-sources/CONTRACT.md "# Phase 4", P4.1–P4.2; SPEC "Phase 4"; boards 18 and 19). No
 * switch of its own (rule 4.12); each person's "Let people shake hands with me" (`handshakes_enabled`) is theirs.
 *
 * Two people with verified homes meet: one shows a code (it turns over every 20 seconds), the other's phone reads it,
 * the reader says "We met", the shower says "Yes", all within two minutes of the offer. Reading the code off the other
 * screen is the proof the phones were side by side: no location is read or kept. A handshake is a `ProfileTie` row of
 * kind `handshake`:
 *   user_id        the one who showed the code
 *   party_user_id  the one who read it (null while an open offer waits; set from the start for an offer meant for one
 *                  person, who alone may read it)
 *   relation       'met' once the code was read (null before)
 *   asked_at       the reader's "We met"
 *   status         'asked' in progress; 'signed' made (signed_by the shower, signed_at); 'removed' stopped before it
 *                  was made (seen once as `ended`, then gone) or removed after the 24-hour undo
 *   note           the city both verified homes are in, or null when they differ
 * Undo within 24 hours deletes the row: no trace for either. The moment it was made is kept only for that window
 * (profile_handshake_forget_times brings it back to the day afterwards). Nothing here is ever shown to anyone but the
 * two people; what the page shows is compose.js's (the `met` part).
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { namesOf, homesFrom } = require('./sources');
const { readShare } = require('./parts');
const { firstWord, localDate, PACIFIC } = require('./compose');

const OFFER_MS = 2 * 60 * 1000;
const WINDOW_S = 20;
const DAY_LIMIT = 20;
const UNDO_MS = 24 * 60 * 60 * 1000;
const MISSES = 5;
const MISS_SPAN_MS = 10 * 60 * 1000;
const WAIT_MS = 10 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_RE = /^PH1\.([A-Za-z0-9_-]{22})\.([0-9a-z]{1,10})\.([A-Za-z0-9_-]{16})$/;
const SELECT = 'id, user_id, party_user_id, relation, status, asked_at, signed_by, signed_at, removed_by, note, created_at';

class HandshakeRefusal extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
// Everything about the other side gets one answer with no name in it: no verified home, their switch off, a block
// either way, a business, oneself, an offer meant for someone else.
const cannot = () => new HandshakeRefusal(404, 'HANDSHAKE_CANNOT', 'You can\'t shake hands here.');
const notFound = () => new HandshakeRefusal(404, 'HANDSHAKE_NOT_FOUND', 'That handshake isn\'t here.');
const codeInvalid = () => new HandshakeRefusal(404, 'HANDSHAKE_CODE_INVALID', 'That code didn\'t work. Ask them to show it again.');
const ended = () => new HandshakeRefusal(410, 'HANDSHAKE_ENDED', 'This handshake ended. Start again.');
const needsHome = () => new HandshakeRefusal(409, 'HANDSHAKE_NEEDS_HOME', 'Verify your home first. Both of you need a verified home.');
const offForYou = () => new HandshakeRefusal(409, 'HANDSHAKE_OFF_FOR_YOU', 'Turn on Let people shake hands with me first.');
const dayLimit = () => new HandshakeRefusal(409, 'HANDSHAKE_DAY_LIMIT', `You can shake hands ${DAY_LIMIT} times a day. Try again tomorrow.`);

// ---------- the code ----------

// The server's secret under its own label, as holidayCards.cardLinkToken derives one; a process without one (tests)
// keeps a random key for its lifetime, which only shortens offers it never had to keep.
let fallbackKey = null;
function secret() {
  const s = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_JWT_SECRET || '';
  if (s) return s;
  if (!fallbackKey) fallbackKey = crypto.randomBytes(32).toString('hex');
  return fallbackKey;
}
const windowOf = (ms) => Math.floor(ms / 1000 / WINDOW_S);
const macOf = (offerId, w) => crypto.createHmac('sha256', secret()).update(`pantopus:profile-handshake:v1:${offerId}:${w}`)
  .digest('base64url').slice(0, 16);
const idToKey = (id) => Buffer.from(String(id).replace(/-/g, ''), 'hex').toString('base64url');
function keyToId(key) {
  const hex = Buffer.from(key, 'base64url').toString('hex');
  if (hex.length !== 32) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const codeFor = (offerId, w) => `PH1.${idToKey(offerId)}.${w.toString(36)}.${macOf(offerId, w)}`;

function sameMac(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Wrong codes, by reader: five in ten minutes and they wait ten minutes. Kept by the server process, like the app's
// other per-person limits (middleware/rateLimiter.js); a code that is merely too old or already read isn't wrong.
const misses = new Map();
function waitingOut(readerId, now = Date.now()) {
  const m = misses.get(readerId);
  return Boolean(m && m.until && m.until > now);
}
function countMiss(readerId, now = Date.now()) {
  const m = misses.get(readerId) || { at: [], until: 0 };
  m.at = m.at.filter((t) => now - t < MISS_SPAN_MS);
  m.at.push(now);
  if (m.at.length >= MISSES) {
    m.until = now + WAIT_MS;
    m.at = [];
  }
  misses.set(readerId, m);
  if (misses.size > 10000) {
    for (const [k, v] of misses) if (!v.until || v.until < now) misses.delete(k);
  }
}

// ---------- facts ----------

async function facts(a, b = null) {
  const { data, error } = await supabaseAdmin.rpc('profile_handshake_facts', { p_a: a, p_b: b });
  if (error) throw error;
  return data || {};
}

/** One person's side: { exists, business, verified, city, state, enabled, today, named }. */
async function sideOf(f, id) {
  const p = f.people?.[String(id)];
  if (!p) return { exists: false };
  const homes = await homesFrom({ occupancies: p.occupancies || [], owners: p.owners || [] });
  const home = homes.find((h) => h.city) || homes[0] || null;
  return {
    exists: true,
    business: ['business', 'curator'].includes(p.account_type),
    verified: homes.length > 0,
    city: home?.city || null,
    state: home?.state || null,
    enabled: readShare(p.share || null).handshakes_enabled,
    today: Number(p.today) || 0,
    named: p.named,
  };
}

/** May this person shake hands at all (their own side)? Throws the refusal meant for them. */
function ownSide(me) {
  if (!me.exists || me.business) throw cannot();
  if (!me.verified) throw needsHome();
  if (!me.enabled) throw offForYou();
  if (me.today >= DAY_LIMIT) throw dayLimit();
}
const otherOk = (them, f) => them.exists && !them.business && them.verified && them.enabled && f.blocked !== true;

function themOf(side, id, seenAs = null) {
  const n = namesOf([side?.named]).get(String(id)) || {};
  return { user_id: String(id), username: n.username || null, name: n.name || null, portrait_url: n.avatar || null, seen_as: seenAs };
}

/** "Saturday, November 21, 2026" for a Pacific day. */
function dayWords(at) {
  return new Date(at).toLocaleDateString('en-US', { timeZone: PACIFIC, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

/** The city kept: both verified homes in the same city and state ("Camas, WA"), else null. */
function sharedCity(a, b) {
  if (!a.city || !b.city) return null;
  if (a.city.trim().toLowerCase() !== b.city.trim().toLowerCase()) return null;
  if (String(a.state || '').toUpperCase() !== String(b.state || '').toUpperCase()) return null;
  return [a.city.trim(), String(a.state || '').toUpperCase()].filter(Boolean).join(', ');
}

/** A made handshake as one of its two people sees it (board 19). */
function metOf(row, them, now = Date.now()) {
  const first = firstWord(them.name) || 'them';
  const when = dayWords(row.signed_at);
  return {
    id: row.id, them, day: localDate(new Date(row.signed_at), PACIFIC), text: `You and ${first} have met`,
    detail: row.note ? `${when} · ${row.note}` : when, city: row.note || null,
    can_undo: now - new Date(row.signed_at).getTime() < UNDO_MS,
  };
}

// ---------- rows ----------

async function rowById(id) {
  if (!UUID_RE.test(String(id))) return null;
  const { data, error } = await supabaseAdmin.from('ProfileTie').select(SELECT).eq('id', id).eq('kind', 'handshake').maybeSingle();
  if (error) throw error;
  return data || null;
}
const expired = (row, now = Date.now()) => row.status === 'asked' && now - new Date(row.created_at).getTime() >= OFFER_MS;
const roleOf = (row, userId) => (String(row.user_id) === String(userId) ? 'shower'
  // A reader is a reader once they read the code (an offer meant for them doesn't make them one before).
  : (String(row.party_user_id) === String(userId) && row.relation === 'met' ? 'reader' : null));

async function remove(id) {
  const { error } = await supabaseAdmin.from('ProfileTie').delete().eq('id', id).eq('kind', 'handshake');
  if (error) throw error;
}

/**
 * Ends what a person left unfinished: anything of theirs past its two minutes, and with `ownOffers` (a new offer, a
 * read) also their open offers as shower and every stopped one. A list read passes `ownOffers: false`: it must never
 * end a live offer, read or not, nor a stopped one the other side has yet to see as ended.
 */
async function tidy(userId, { ownOffers = true } = {}) {
  const cutoff = new Date(Date.now() - OFFER_MS).toISOString();
  const del = (side, status, onlyOld) => {
    let q = supabaseAdmin.from('ProfileTie').delete().eq('kind', 'handshake').eq(side, userId).eq('status', status);
    if (status === 'removed') q = q.is('signed_at', null);
    return onlyOld ? q.lt('created_at', cutoff) : q;
  };
  const jobs = [
    del('user_id', 'asked', !ownOffers),
    del('party_user_id', 'asked', true),
    del('user_id', 'removed', !ownOffers),
    del('party_user_id', 'removed', !ownOffers),
    supabaseAdmin.rpc('profile_handshake_forget_times', { p_user: userId }),
  ];
  for (const r of await Promise.all(jobs)) if (r.error) throw r.error;
}

/** The Offer for this caller (CONTRACT P4.2). `side`: the other person's side, read when `them` shows. */
function offerOf(row, userId, { them = null, met = null, now = Date.now() } = {}) {
  const role = roleOf(row, userId);
  let state;
  if (row.status === 'signed') state = 'made';
  else if (row.status !== 'asked' || expired(row, now)) state = 'ended';
  else if (role === 'shower') state = row.relation !== 'met' ? 'showing' : (row.asked_at ? 'waiting_for_you' : 'read');
  else state = row.asked_at ? 'waiting_for_them' : 'read';
  const w = windowOf(now);
  const showing = state === 'showing';
  return {
    id: row.id, role, state,
    code: showing ? codeFor(row.id, w) : null,
    code_ends_at: showing ? new Date((w + 1) * WINDOW_S * 1000).toISOString() : null,
    ends_at: new Date(new Date(row.created_at).getTime() + OFFER_MS).toISOString(),
    them: state === 'showing' || (role === 'shower' && state === 'read') || state === 'ended' ? null : them,
    met: state === 'made' ? met : null,
  };
}

/** The other person's Them (with their strongest line as their page shows it to the caller) and the caller's Met. */
async function themFor(row, userId, f = null) {
  const otherId = String(row.user_id) === String(userId) ? row.party_user_id : row.user_id;
  if (!otherId) return { them: null, met: null };
  const ff = f || await facts(userId, otherId);
  const side = await sideOf(ff, otherId);
  const { seenAsFor } = require('./doors');
  const seen = await seenAsFor(userId, [otherId]).catch(() => new Map());
  const them = themOf(side, otherId, seen.get(String(otherId)) || null);
  return { them, met: row.status === 'signed' ? metOf(row, them) : null };
}

// ---------- routes ----------

/** POST /me/handshakes `{ with_user_id? }`: show a code. Ends the caller's earlier unfinished offers. */
async function startOffer(userId, body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const withId = b.with_user_id === undefined || b.with_user_id === null ? null : String(b.with_user_id);
  if (withId !== null && !UUID_RE.test(withId)) throw cannot();
  if (withId === String(userId)) throw cannot();
  const f = await facts(userId, withId);
  const me = await sideOf(f, userId);
  ownSide(me);
  if (withId) {
    const them = await sideOf(f, withId);
    if (!otherOk(them, f)) throw cannot();
    if (f.met === true) {
      throw new HandshakeRefusal(409, 'HANDSHAKE_ALREADY_MET', `You and ${firstWord(themOf(them, withId).name) || 'them'} have met already.`);
    }
  }
  await tidy(userId);
  const { data, error } = await supabaseAdmin.from('ProfileTie').insert({
    kind: 'handshake', user_id: userId, party_user_id: withId, status: 'asked',
  }).select(SELECT).single();
  if (error) throw error;
  logger.info('Handshake offered', { userId, offerId: data.id, meant_for_one: Boolean(withId) });
  return offerOf(data, userId);
}

/** GET /me/handshakes/:id: the caller's side of one handshake. An ended one answers once, then is gone. */
async function getOffer(userId, id) {
  const row = await rowById(id);
  if (!row || !roleOf(row, userId)) throw notFound();
  if (row.status === 'removed' && row.signed_at) throw notFound();
  const offer = row.status === 'signed' || (row.status === 'asked' && !expired(row)) ? null : offerOf(row, userId);
  if (offer) {
    await remove(row.id);
    return offer;
  }
  const { them, met } = row.relation === 'met' ? await themFor(row, userId) : { them: null, met: null };
  return offerOf(row, userId, { them, met });
}

/** POST /me/handshakes/read `{ code }`: the reader takes the offer and sees who they are about to shake hands with. */
async function readCode(readerId, body) {
  if (waitingOut(readerId)) throw new HandshakeRefusal(429, 'HANDSHAKE_WAIT', 'Too many codes didn\'t work. Try again in 10 minutes.');
  const code = body && typeof body === 'object' && typeof body.code === 'string' ? body.code.trim() : '';
  const m = CODE_RE.exec(code);
  const offerId = m ? keyToId(m[1]) : null;
  const w = m ? parseInt(m[2], 36) : NaN;
  if (!m || !offerId || !Number.isFinite(w) || !sameMac(m[3], macOf(offerId, w))) {
    // Only a text shaped like a code is a wrong code. The camera reads every QR code in view (a menu, a Wi-Fi card),
    // and counting those made a reader wait ten minutes before the other phone's real code was tried.
    if (m) countMiss(readerId);
    throw codeInvalid();
  }
  const now = Date.now();
  const current = windowOf(now);
  if (w > current || w < current - 1) throw codeInvalid();
  const row = await rowById(offerId);
  if (!row || row.status !== 'asked' || expired(row, now) || row.relation === 'met') throw codeInvalid();
  if (w < windowOf(new Date(row.created_at).getTime())) throw codeInvalid();
  if (String(row.user_id) === String(readerId)) throw cannot();
  if (row.party_user_id && String(row.party_user_id) !== String(readerId)) throw cannot();
  const f = await facts(readerId, row.user_id);
  ownSide(await sideOf(f, readerId));
  const shower = await sideOf(f, row.user_id);
  if (!otherOk(shower, f) || shower.today >= DAY_LIMIT) throw cannot();
  if (f.met === true) {
    throw new HandshakeRefusal(409, 'HANDSHAKE_ALREADY_MET', `You and ${firstWord(themOf(shower, row.user_id).name) || 'them'} have met already.`);
  }
  // The first read takes the offer: no code of it works again.
  let q = supabaseAdmin.from('ProfileTie').update({ party_user_id: readerId, relation: 'met', updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('kind', 'handshake').eq('status', 'asked').is('relation', null);
  q = row.party_user_id ? q.eq('party_user_id', readerId) : q.is('party_user_id', null);
  const { data, error } = await q.select(SELECT).maybeSingle();
  if (error) throw error;
  if (!data) throw codeInvalid();
  await tidy(readerId).catch((err) => logger.warn('Handshake tidy failed', { error: err.message }));
  const { them } = await themFor(data, readerId, f);
  return offerOf(data, readerId, { them });
}

/** POST /me/handshakes/:id/yes: the reader's "We met", then the shower's "Yes", which makes it. */
async function sayYes(userId, id) {
  const row = await rowById(id);
  const role = row ? roleOf(row, userId) : null;
  if (!row || !role) throw notFound();
  if (row.status === 'signed') return getOffer(userId, id);
  if (row.status !== 'asked' || expired(row)) throw ended();
  const now = new Date().toISOString();
  if (role === 'reader') {
    if (!row.asked_at) {
      const { error } = await supabaseAdmin.from('ProfileTie').update({ asked_at: now, updated_at: now })
        .eq('id', row.id).eq('status', 'asked').is('asked_at', null);
      if (error) throw error;
    }
    return getOffer(userId, id);
  }
  if (row.relation !== 'met' || !row.asked_at) throw new HandshakeRefusal(409, 'HANDSHAKE_NOT_YET', 'Wait for them to say yes first.');
  // Both still may (a block, a switch or the day's limit could have changed in the last two minutes).
  const f = await facts(row.user_id, row.party_user_id);
  const shower = await sideOf(f, row.user_id);
  const reader = await sideOf(f, row.party_user_id);
  ownSide(shower);
  if (!otherOk(reader, f) || reader.today >= DAY_LIMIT) throw cannot();
  const { data, error } = await supabaseAdmin.from('ProfileTie').update({
    status: 'signed', signed_by: userId, signed_at: now, updated_at: now, note: sharedCity(shower, reader),
  }).eq('id', row.id).eq('status', 'asked').select(SELECT).maybeSingle();
  if (error) {
    if (error.code === '23505') {
      await remove(row.id);
      throw new HandshakeRefusal(409, 'HANDSHAKE_ALREADY_MET', `You and ${firstWord(themOf(reader, row.party_user_id).name) || 'them'} have met already.`);
    }
    throw error;
  }
  if (!data) throw ended();
  logger.info('Handshake made', { handshakeId: data.id });
  const { them, met } = await themFor(data, userId, f);
  return offerOf(data, userId, { them, met });
}

/**
 * DELETE /me/handshakes/:id: before it is made, either side stops it (the other sees `ended` once); within 24 hours
 * of being made, an undo (the row is deleted: no trace for either); after that, a remove (it leaves both pages).
 * `unfinished` (`?unfinished=1`): the caller means only one still in progress, so one already made is left alone.
 */
async function stop(userId, id, { unfinished = false } = {}) {
  const row = await rowById(id);
  if (!row || !roleOf(row, userId) || (row.status === 'removed' && row.signed_at)) throw notFound();
  const now = new Date().toISOString();
  if (row.status === 'signed') {
    // A sheet closed with "Not now" just after the other person's Yes sends this same request: without the mark it
    // was read as an undo and the handshake just made was gone. With it there is nothing left to stop.
    if (unfinished) throw notFound();
    // The lines the two wrote about each other from this meeting go with it (they said "met … in person" on both
    // pages after it was undone). First, so a failure leaves the handshake here to try again.
    const lines = await Promise.all([[row.user_id, row.party_user_id], [row.party_user_id, row.user_id]]
      .map(([about, writer]) => supabaseAdmin.from('ProfileTie').update({ status: 'removed', removed_at: now, updated_at: now })
        .eq('kind', 'known_for').eq('relation', 'met').eq('user_id', about).eq('party_user_id', writer)
        .in('status', ['asked', 'signed', 'declined'])));
    for (const r of lines) if (r.error) throw r.error;
    if (Date.now() - new Date(row.signed_at).getTime() < UNDO_MS) {
      await remove(row.id);
      logger.info('Handshake undone', { handshakeId: row.id });
    } else {
      const { error } = await supabaseAdmin.from('ProfileTie').update({ status: 'removed', removed_by: userId, removed_at: now, updated_at: now })
        .eq('id', row.id).eq('status', 'signed');
      if (error) throw error;
      logger.info('Handshake removed', { handshakeId: row.id });
    }
    return { id: row.id, removed: true };
  }
  if (row.status === 'asked') {
    const { error } = await supabaseAdmin.from('ProfileTie').update({ status: 'removed', removed_by: userId, removed_at: now, updated_at: now })
      .eq('id', row.id).eq('status', 'asked');
    if (error) throw error;
    return { id: row.id, removed: true };
  }
  await remove(row.id);
  return { id: row.id, removed: true };
}

/** GET /me/handshakes: the caller's handshakes by name, newest first, and their unfinished one. */
async function listMine(userId) {
  await tidy(userId, { ownOffers: false }).catch((err) => logger.warn('Handshake tidy failed', { error: err.message }));
  const [mine, theirs] = await Promise.all([
    supabaseAdmin.from('ProfileTie').select(SELECT).eq('kind', 'handshake').eq('user_id', userId).in('status', ['signed', 'asked']),
    supabaseAdmin.from('ProfileTie').select(SELECT).eq('kind', 'handshake').eq('party_user_id', userId).in('status', ['signed', 'asked']),
  ]);
  if (mine.error) throw mine.error;
  if (theirs.error) throw theirs.error;
  const rows = [...(mine.data || []), ...(theirs.data || [])];
  const made = rows.filter((r) => r.status === 'signed');
  const otherOf = (r) => String(String(r.user_id) === String(userId) ? r.party_user_id : r.user_id);
  const others = [...new Set(made.map(otherOf))];
  // Names (as others see them), blocks either way and each one's line for the caller, for everyone at once.
  const { readRows, relationshipStatus } = require('./sources');
  const { seenAsFor } = require('./doors');
  // A hundred people a read, side by side: the rows' function reads at most a hundred ids, so everyone past them
  // was left out below as if blocked, and a few hundred ids in one request line failed the name reads.
  const groups = [];
  for (let at = 0; at < others.length; at += 100) groups.push(others.slice(at, at + 100));
  const read = await Promise.all(groups.map((ids) => Promise.all([
    readRows(ids, userId, { rowLimit: 1 }),
    supabaseAdmin.from('User').select('id, username, name, first_name, middle_name, last_name, profile_picture_url, account_type').in('id', ids),
    supabaseAdmin.from('LocalProfile').select('user_id, handle, display_name, avatar_url').in('user_id', ids),
    seenAsFor(userId, ids).catch(() => new Map()),
  ])));
  const byId = new Map();
  const seen = new Map();
  const accounts = [];
  const localProfiles = [];
  for (const [theirRows, users, profiles, lines] of read) {
    if (users.error) throw users.error;
    if (profiles.error) throw profiles.error;
    for (const [id, row] of theirRows) byId.set(id, row);
    for (const [id, line] of lines) seen.set(id, line);
    accounts.push(...(users.data || []));
    localProfiles.push(...(profiles.data || []));
  }
  const names = namesOf(accounts.map((u) => ({ user: u, profile: localProfiles.find((l) => String(l.user_id) === String(u.id)) || null })));
  const blocked = (o) => !o || relationshipStatus(o.relationship, userId) === 'blocked' || (o.profile_blocks || []).length > 0
    || o.blocked_by_them === true || o.blocked_by_viewer === true;
  const handshakes = made.map((r) => {
    const otherId = otherOf(r);
    if (blocked(byId.get(otherId))) return null;
    const n = names.get(otherId) || {};
    return metOf(r, { user_id: otherId, username: n.username || null, name: n.name || null, portrait_url: n.avatar || null,
      seen_as: seen.get(otherId) || null });
  }).filter(Boolean).sort((a, b) => b.day.localeCompare(a.day));
  const openRow = rows.filter((r) => r.status === 'asked' && !expired(r) && roleOf(r, userId))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
  const open = openRow ? await getOffer(userId, openRow.id).catch(() => null) : null;
  return { handshakes, count: handshakes.length, open };
}

module.exports = {
  HandshakeRefusal, startOffer, getOffer, readCode, sayYes, stop, listMine, metOf, dayWords, sharedCity,
  OFFER_MS, WINDOW_S, DAY_LIMIT,
  // For checks on the rig only.
  _codeFor: codeFor,
};
