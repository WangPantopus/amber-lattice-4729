/**
 * The rows a profile page or an avatar mark is composed from (CONTRACT.md section 9), for one person or up to 100, in
 * one database call: public.profile_page_rows (migration 20261124*_profile_page_rows.sql). Production serves REST calls
 * made with the server key one at a time, so a page read is one call for every person's content, their saved parts,
 * privacy settings and Local Profile, and the viewer's relationship, shared home and blocks.
 *
 * The function decides nothing. This file shapes its rows the way the composer reads them, and the rules stay in
 * JavaScript: who may open a page (person.js, through routes/users.js's own checks), the inks and the parts
 * (compose.js). A failed read throws: the rows carry the privacy facts the view depends on.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { NOT_HELPFUL_POST_TYPES } = require('../../utils/postReaction');
const { profileTiesEnabled, profileKnownForEnabled } = require('../../utils/featureFlags');
const { readShare } = require('./parts');

const SOURCE_LIMIT_MS = 1500;
const MONTH_ROW_LIMIT = 1000;

/** Resolves to the read's value, or null when it fails or takes longer than the limit (content reads only). */
function bounded(label, userId, run, limitMs = SOURCE_LIMIT_MS) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      logger.warn('Profile page source slow; left out', { source: label, userId });
      resolve(null);
    }, limitMs);
  });
  const read = Promise.resolve()
    .then(run)
    .catch((err) => {
      logger.warn('Profile page source unavailable; left out', { source: label, userId, error: err.message });
      return null;
    });
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The raw rows for these people, keyed by account id (a person with no account isn't in it). `viewerId`: the signed-in
 * viewer whose side to read, or null. `oldestFirst`: keep a person's oldest rows when a list is long (the marks, which
 * want the first month), else the newest (the page). `reviewers`: also the writers of the reviews, for their names.
 */
async function readRows(ids, viewerId = null, { oldestFirst = false, reviewers = false, rowLimit = MONTH_ROW_LIMIT } = {}) {
  const { data, error } = await supabaseAdmin.rpc('profile_page_rows', {
    p_ids: ids,
    p_viewer: viewerId,
    p_not_helpful: NOT_HELPFUL_POST_TYPES,
    p_row_limit: rowLimit,
    p_oldest_first: oldestFirst,
    p_reviewers: reviewers,
  });
  if (error) throw error;
  const byId = new Map(Object.entries(data || {}));
  await onlyHouseholds(byId, viewerId);
  return byId;
}

/**
 * Living together, for this viewer, is the household's own rule (visibilityPolicy.shareHome): for the people in these
 * rows (`shares_home`), and for the owners of the pieces they signed (`signed_ties[].viewer_side.household`). The rows
 * only say whom to ask about; each person is asked about once, a read that fails means no, and nobody named reads
 * nothing.
 */
async function onlyHouseholds(byId, viewerId) {
  const people = [...byId].filter(([, rows]) => rows?.shares_home === true);
  const sides = [...byId.values()].flatMap((rows) => rows?.signed_ties || []).filter((tie) => tie.viewer_side?.household === true);
  const ids = [...new Set([...people.map(([id]) => id), ...sides.map((tie) => tie.owner_id)].map(String))];
  if (!ids.length) return;
  const { shareHome } = require('../../utils/visibilityPolicy');
  const together = new Map(await Promise.all(ids.map(async (id) => [id, (await shareHome(viewerId, id)) === true])));
  for (const [id, rows] of people) rows.shares_home = together.get(String(id));
  for (const tie of sides) tie.viewer_side.household = together.get(String(tie.owner_id));
}

// Verified homes, as the page counts them (homePermissions.isVerified: the mail level or a standing fast check; or a
// verified ownership of that home as a person). Ended occupancies don't count.
async function homesFrom(rows) {
  const { verifiedRows } = require('../../utils/homePermissions');
  const occ = (rows.occupancies || []).filter((row) => !row.end_at);
  if (!occ.length) return [];
  const isVerifiedRow = await verifiedRows(occ);
  const owned = new Map((rows.owners || []).map((o) => [o.home_id, o]));
  return occ
    .map((row) => ({
      home_id: row.home_id,
      city: row.city || null,
      state: row.state || null,
      verified: isVerifiedRow(row) || owned.has(row.home_id),
      source: isVerifiedRow(row) ? (row.verification_source === 'claim' ? `fast_${row.fast_check_kind}` : 'mail') : 'owner',
      verified_at: row.verified_at || row.fast_check_at || owned.get(row.home_id)?.updated_at || row.created_at,
    }))
    .filter((home) => home.verified);
}

// How each home on somebody's own page was proven (homeFastCheckService.provenBy), beside the check above so it costs
// no time of its own. A home whose way isn't known says "By Pantopus" rather than a card that was never mailed.
const PROVEN_SOURCE = { mail: 'mail', document: 'fast_document', landlord: 'landlord', id: 'id' };
async function provenHomesFrom(userId, rows) {
  const { provenBy } = require('../homeFastCheckService');
  const [homes, how] = await Promise.all([homesFrom(rows),
    provenBy(userId, (rows.occupancies || []).map((row) => row.home_id)).catch(() => new Map())]);
  return homes.map((home) => (home.source === 'mail' ? { ...home, source: PROVEN_SOURCE[how.get(home.home_id)?.by] || 'proven' } : home));
}

/**
 * People read as `{ user, profile }` (the account and its Local Profile), named as others see them
 * (services/chatPeople.js, as the old reads name a review's writer): account id → { name, username, avatar }.
 */
function namesOf(read) {
  const list = (read || []).filter((p) => p?.user?.id);
  if (!list.length) return new Map();
  const { chatPeopleFrom, reviewerRow } = require('../chatPeople');
  const { chosenUsernameOrNull } = require('../../utils/personalUsername');
  const users = list.map((p) => p.user);
  const people = chatPeopleFrom(users, list.map((p) => p.profile).filter(Boolean));
  return new Map(users.map((u) => {
    const shown = reviewerRow(u, people) || {};
    return [String(u.id), { name: shown.name || null, username: chosenUsernameOrNull(shown.username), avatar: shown.profile_picture_url || null }];
  }));
}

// Reviews with words, each with what its writer did (`role`: hired the person, or the person did a job for them) and,
// when the writers were read, their name as others see it.
function reviewsFrom(userId, rows) {
  const reviews = rows.reviews || [];
  const writerById = namesOf(rows.reviewers || []);
  return {
    rows: reviews.map((r) => {
      let role = null;
      if (r.gig_accepted_by && String(r.gig_accepted_by) === String(userId)) role = 'hired';
      else if (r.gig_user_id && String(r.gig_user_id) === String(userId)) role = 'worked_for';
      const writer = writerById.get(String(r.reviewer_id));
      return {
        id: r.id, gig_id: r.gig_id, reviewer_id: r.reviewer_id, comment: r.comment, created_at: r.created_at, role,
        reviewer_name: writer?.name || null, reviewer_username: writer?.username || null, reviewer_avatar: writer?.avatar || null,
      };
    }),
  };
}

function professionalFrom(row) {
  if (!row || row.is_public !== true || row.is_active === false || row.verification_status !== 'verified') return null;
  return row;
}

/**
 * Credits on the person's pieces (phase 2B), none after the emergency off PROFILE_TIES=0. Typed names and signed credits for
 * everyone (the composer decides what each view names); asked and "did not confirm" only for the owner, and an ask for
 * the one asked. A credit whose party turned off "Let people name me on their work", or with a block either way
 * between the two, is gone for everyone. Each person credit carries `party_shown`, their name as others see it.
 */
function creditsFrom(rows, { owner = false, viewerId = null } = {}) {
  if (!rows || !profileTiesEnabled()) return [];
  const extra = (rows.owner_only_credits || []).filter((c) => owner
    || (viewerId && c.status === 'asked' && String(c.party_user_id) === String(viewerId)));
  const list = [...(rows.credits || []), ...extra]
    .filter((c) => !c.party_user_id || (c.party_ties_enabled !== false && c.party_blocked !== true));
  const names = namesOf(list.map((c) => c.party));
  return list.map(({ party, ...c }) => ({ ...c, party_shown: c.party_user_id ? (names.get(String(c.party_user_id)) || {}) : null }));
}

/**
 * Others' pieces this person signed and shows on their Work ("With <owner>"), none after PROFILE_TIES=0 or while the
 * person's own switch is off. Each carries `owner_shown` (the owner's name as others see it); the composer shows each
 * only to a viewer who may open the owner's piece.
 */
function withTiesFrom(rows) {
  if (!rows || !profileTiesEnabled() || !readShare(rows.share).ties_enabled) return [];
  const list = rows.signed_ties || [];
  const names = namesOf(list.map((t) => t.owner));
  return list.map(({ owner, ...t }) => ({ ...t, owner_shown: names.get(String(t.owner_id)) || {} }));
}

/**
 * Roles and schools (phase 2B), none after PROFILE_TIES=0: typed places, and roles at a business on Pantopus,
 * asked or signed (the composer names the business only where it may). A "Not me" stays for the owner alone. A role
 * whose business turned naming off, or with a block between the person and the business or any of its owners, is
 * gone for everyone.
 */
function rolesFrom(rows, { owner = false } = {}) {
  if (!rows || !profileTiesEnabled()) return [];
  return (rows.roles || [])
    .filter((r) => !r.party_user_id || (r.party_ties_enabled !== false && r.party_blocked !== true))
    .filter((r) => owner || r.status !== 'declined');
}

/**
 * Known-for lines about the person (phase 3A), none after the emergency off PROFILE_KNOWN_FOR=0 or while the person's own choice is off.
 * Shown lines for everyone; waiting and hidden ones for the person, and a writer's own line for that writer. A line
 * with a block either way between the two is gone for everyone. Each carries `party_shown` (the writer's name).
 */
function knownForFrom(rows, { owner = false, viewerId = null } = {}) {
  if (!rows || !profileKnownForEnabled() || !readShare(rows.share).known_for_enabled) return [];
  const mine = (t) => viewerId && String(t.party_user_id) === String(viewerId);
  const all = [...(rows.known_for || []), ...(rows.owner_only_known_for || []).filter((t) => owner || mine(t))]
    .filter((t) => t.party_blocked !== true);
  // A line tied to meeting in person shows only while that handshake counts: with the handshake undone or removed, or
  // either person's "Let people shake hands with me" off, the line went on saying the two met in person.
  const metWith = all.some((t) => t.relation === 'met') ? new Set(handshakesFrom(rows).map((h) => h.other_id)) : null;
  const list = metWith ? all.filter((t) => t.relation !== 'met' || metWith.has(String(t.party_user_id))) : all;
  const names = namesOf(list.map((t) => t.party));
  return list.map(({ party, ...t }) => ({ ...t, party_shown: names.get(String(t.party_user_id)) || {} }));
}

/**
 * Handshakes the person made (phase 4), either side: those that count, while both people let people shake hands with
 * them and there is no block between the two (rows are kept, so a switch back on restores them). Each carries the other
 * person's id, `other_shown` (their name as others see it), the city kept, and whether the signed-in viewer is
 * connected to them (whom the viewer may read by name).
 */
function handshakesFrom(rows) {
  if (!rows || !readShare(rows.share).handshakes_enabled) return [];
  const list = (rows.handshakes || []).filter((h) => h.other_enabled !== false && h.blocked !== true);
  const names = namesOf(list.map((h) => h.other));
  return list.map(({ other, ...h }) => ({ ...h, other_id: String(h.other_id), other_shown: names.get(String(h.other_id)) || {} }));
}

const MILE_M = 1609.344;
/**
 * A signed-in viewer's distance from the person (phase 5, CONTRACT P5.1), from the rows read for that viewer: the
 * nearest pair of their verified homes (homePermissions, as the page counts a home), bucketed nearby (1 mile), town
 * (5), city (25), region (150), country (same country), world (anything else, or either without a verified home).
 * Returns { distance, known }: `known` is false when either has no verified home. Never sent to an app.
 */
async function viewerDistance(rows, personHomes) {
  const pairs = rows?.viewer_home_distances || [];
  const v = rows?.viewer_handshake;
  if (!pairs.length || !v || !(personHomes || []).length) return { distance: 'world', known: false };
  const viewerHomes = await homesFrom({ occupancies: v.occupancies || [], owners: v.owners || [] });
  const mine = new Set(viewerHomes.map((h) => String(h.home_id)));
  const theirs = new Set(personHomes.map((h) => String(h.home_id)));
  const ok = pairs.filter((p) => theirs.has(String(p.home_id)) && mine.has(String(p.viewer_home_id)) && Number.isFinite(Number(p.meters)));
  if (!ok.length) return { distance: 'world', known: false };
  const best = ok.reduce((a, b) => (Number(b.meters) < Number(a.meters) ? b : a));
  const miles = Number(best.meters) / MILE_M;
  let distance = 'world';
  if (miles <= 1) distance = 'nearby';
  else if (miles <= 5) distance = 'town';
  else if (miles <= 25) distance = 'city';
  else if (miles <= 150) distance = 'region';
  else if (best.same_country === true) distance = 'country';
  return { distance, known: true };
}

/**
 * One person's rows, shaped as the composer reads them (compose.buildRecord). `viewerId`: the signed-in viewer whose
 * side the rows were read for (null for a preview or a link), so an ask shows to the one asked.
 */
async function sourcesFrom(userId, rows, { pinned = true, owner = false, viewerId = null } = {}) {
  if (!rows) return {};
  // Hidden and draft pieces are the owner's alone (SPEC phase 2A): nobody else's rows ever carry them.
  return {
    homes: await provenHomesFrom(userId, rows),
    paidJobs: rows.paid_jobs || [],
    reviews: reviewsFrom(userId, rows),
    certifications: rows.certifications || [],
    professional: professionalFrom(rows.professional),
    businesses: rows.businesses || [],
    skills: rows.skills || [],
    pieces: owner ? [...(rows.pieces || []), ...(rows.owner_only_pieces || [])] : (rows.pieces || []),
    tools: rows.tools || null,
    plansHosted: rows.plans || [],
    supportTrains: (rows.trains || []).map((t) => ({ support_train_id: t.support_train_id, created_at: t.created_at, slot: { slot_date: t.slot_date } })),
    helpful: { count: Number(rows.helpful_count) || 0, months: rows.helpful_months || [] },
    pinned: pinned ? Boolean(rows.pinned) : null,
    tiesOn: profileTiesEnabled(),
    credits: creditsFrom(rows, { owner, viewerId }),
    withTies: withTiesFrom(rows),
    roles: rolesFrom(rows, { owner }),
    knownForOn: profileKnownForEnabled(),
    knownFor: knownForFrom(rows, { owner, viewerId }),
    handshakes: handshakesFrom(rows),
    // Whether this viewer may write a line (the composer adds the block and the person's switch).
    knownForWriter: profileKnownForEnabled() && viewerId && !owner
      ? { sharesRecord: rows.viewer_shares_record === true, linesThisYear: Number(rows.viewer_lines_this_year) || 0,
        takenBackAt: rows.viewer_taken_back_at || null } : null,
  };
}

/** Relationship status from the viewer's side, as visibilityPolicy.getRelationshipStatus reads it. */
function relationshipStatus(row, viewerId, { forViewer = false } = {}) {
  if (!row || !viewerId) return 'none';
  if (row.status === 'blocked') return !forViewer || String(row.blocked_by) === String(viewerId) ? 'blocked' : 'none';
  if (row.status === 'accepted') return 'connected';
  if (row.status === 'pending') return String(row.requester_id) === String(viewerId) ? 'pending_sent' : 'pending_received';
  return 'none';
}

module.exports = { readRows, sourcesFrom, creditsFrom, withTiesFrom, knownForFrom, handshakesFrom, homesFrom, viewerDistance, namesOf, relationshipStatus, bounded, SOURCE_LIMIT_MS };
