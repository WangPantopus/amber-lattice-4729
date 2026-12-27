// ============================================================
// MAIL COMPOSE ENDPOINTS
// Backend routes for the four-moment compose flow.
// Mounted at /api/mailbox/compose in app.js.
// ============================================================

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const notificationService = require('../services/notificationService');
const { ilikeContains } = require('../utils/escapeIlike');
const { namesHold } = require('../utils/typedWords');
const { shownName } = require('../utils/shownNames');
const { findPersonCandidates, checkedSearchPeople } = require('../services/personSearch');
// Who lives in a Home, for compose, is the household mail rule's: an active occupancy in a trusted
// verification state. A pending claim (anyone can file one on any Home) is not a household member.
const { getAccessibleHomeIds, mailReaderIdsOrThrow, hasVerifiedSenderHome, canSendToMailHome, MAIL_TRUSTED_VERIFICATION_STATUSES } = require('../utils/homeMailAccess');
const { unpublishedBusinessIds, isSearchable, isScopedBlocked, isConnected } = require('../utils/visibilityPolicy');
const { localProfileVisibilityFor, localDisplayNames } = require('../utils/identityProfiles');
const { hasBlocked, blockedUserIds } = require('../services/blockService');
// Other people are named the way neighbors see them: by their Local Profile (a business by the business).
const { loadChatPeople } = require('../services/chatPeople');
const { notEndedYet } = require('../utils/homeAccessPolicy');

// ─── Helpers ───────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOME_ADDRESS_VERIFICATION_REQUIRED_CODE = 'HOME_ADDRESS_VERIFICATION_REQUIRED';
const HOME_ADDRESS_VERIFICATION_REQUIRED_MESSAGE =
  'Verify your home address before sending mail. Open Homes and finish address verification, then try sending again.';


/**
 * Get the primary home media URL for a home.
 * Tries Home.primary_photo_url first, then falls back to HomeMedia exterior.
 */
async function getHomeMediaUrl(homeId, primaryPhotoUrl) {
  if (primaryPhotoUrl) return primaryPhotoUrl;

  const { data } = await supabaseAdmin
    .from('HomeMedia')
    .select('file_id, File!inner(file_url)')
    .eq('home_id', homeId)
    .eq('media_category', 'exterior')
    .order('is_primary', { ascending: false })
    .order('display_order', { ascending: true })
    .limit(1);

  if (data && data.length > 0 && data[0].File) {
    return data[0].File.file_url || null;
  }
  return null;
}

/**
 * Get accepted connection user IDs for a sender.
 */
async function getConnectionUserIds(userId) {
  const { data } = await supabaseAdmin
    .from('Relationship')
    .select('requester_id, addressee_id')
    .eq('status', 'accepted')
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`);

  if (!data) return new Set();

  const ids = new Set();
  for (const row of data) {
    if (row.requester_id === userId) {
      ids.add(row.addressee_id);
    } else {
      ids.add(row.requester_id);
    }
  }
  return ids;
}

/**
 * Whether a stranger's search finds this account, by the rules /api/users/search applies
 * (canDiscoverLocalProfileForUserSearch in routes/users.js): no personal or scoped block, the
 * account's and Local Profile's search visibility, and a profile that isn't private (or, when
 * it is for connections, a connection).
 */
async function isFindableBy(senderId, user, localProfile, started = {}) {
  // `started`: any of these three checks a caller already started (settled: { value } or { error }), used here in the
  // same order; a failed one throws where its own call would have.
  const used = async (read, ask) => {
    if (!read) return ask();
    const { value, error } = await read;
    if (error) throw error;
    return value;
  };
  if (await used(started.blockedByUser, () => hasBlocked(user.id, senderId))) return false;
  if (!(await used(started.searchable, () => isSearchable(senderId, user.id)))) return false;
  if (await used(started.scopedBlocked, () => isScopedBlocked(senderId, user.id, 'search_only'))) return false;
  const searchVisibility = localProfile?.search_visibility || 'everyone';
  const profileVisibility = await localProfileVisibilityFor(localProfile || { user_id: user.id }, senderId, user);
  if (searchVisibility === 'nobody' || profileVisibility === 'private') return false;
  if (searchVisibility === 'mutuals' || ['connections', 'followers'].includes(profileVisibility)) {
    return isConnected(senderId, user.id);
  }
  return true;
}

/**
 * Whether the sender may address a Christmas card to this account (POST /api/mailbox/cards): a person, not a business,
 * that the card's recipient search shows them: a connection, or someone their name search finds (isFindableBy).
 * Neither may have blocked the other. Throws on a read error.
 */
async function personFindableBy(senderId, userId) {
  // The reads below depend only on the two ids, so they start together (one round trip instead of about ten). Each
  // answer is used in the order the checks always ran, only once the checks before it have passed, and a read that
  // failed throws there and nowhere else; until then its outcome is held (settled). The row of the account's own
  // block on the sender is read once, here and in isFindableBy. A stored account id is lower case, so the reads use
  // the id in that form, as they did when they read it from the account's row.
  const settle = (read) => read.then((value) => ({ value }), (error) => ({ error }));
  const used = async (read) => {
    const { value, error } = await read;
    if (error) throw error;
    return value;
  };
  const id = String(userId).toLowerCase();
  const userRead = settle(supabaseAdmin.from('User').select('id, account_type, profile_visibility').eq('id', userId)
    .maybeSingle());
  const blockedByUser = settle(hasBlocked(id, senderId));
  const blockedBySender = settle(hasBlocked(senderId, id));
  const connectionsRead = settle(getConnectionUserIds(senderId));
  const profileRead = settle(supabaseAdmin.from('LocalProfile')
    .select('user_id, search_visibility, profile_visibility').eq('user_id', id).maybeSingle());
  const searchable = settle(isSearchable(senderId, id));
  const scopedBlocked = settle(isScopedBlocked(senderId, id, 'search_only'));

  const { data: user, error } = await used(userRead);
  if (error) throw error;
  if (!user || user.account_type === 'business') return false;
  // An id written another way (braces) asked the early reads about a different string: check it the old way, one
  // read after another, by the stored id.
  if (user.id !== id) return findableByStoredId(senderId, user);
  if (await used(blockedByUser) || await used(blockedBySender)) return false;
  if ((await used(connectionsRead)).has(user.id)) return true;
  const { data: localProfile, error: profileError } = await used(profileRead);
  if (profileError) throw profileError;
  return isFindableBy(senderId, user, localProfile, { blockedByUser, searchable, scopedBlocked });
}

async function findableByStoredId(senderId, user) {
  if (await hasBlocked(user.id, senderId) || await hasBlocked(senderId, user.id)) return false;
  if ((await getConnectionUserIds(senderId)).has(user.id)) return true;
  const { data: localProfile, error: profileError } = await supabaseAdmin.from('LocalProfile')
    .select('user_id, search_visibility, profile_visibility').eq('user_id', user.id).maybeSingle();
  if (profileError) throw profileError;
  return isFindableBy(senderId, user, localProfile);
}

/**
 * The accounts a search finds by name outside the sender's household, by the rule GET /api/users/search follows: a
 * person by the name and handle on their Local Profile (what neighbors see), and by their account's name or username
 * only when they let people find them by name (UserPrivacySettings.findable_by_name). A business, or someone with no
 * Local Profile, goes by its account everywhere, so the account's name and username find it. `within` limits the
 * search to those accounts and `exclude` leaves accounts out. Throws on a read error.
 *
 * @returns {Promise<string[]>} account ids, at most `limit` of each kind of match
 */
async function idsFoundByName(searchPattern, { within = null, exclude = [], limit }) {
  const scope = (query, column) => {
    const scoped = within ? query.in(column, within) : query;
    return (exclude.length ? scoped.not(column, 'in', `(${exclude.join(',')})`) : scoped).limit(limit);
  };
  const [profiles, accounts] = await Promise.all([
    scope(supabaseAdmin.from('LocalProfile').select('user_id')
      .or(`display_name.ilike.${searchPattern},handle.ilike.${searchPattern}`), 'user_id'),
    scope(supabaseAdmin.from('User').select('id, account_type')
      .or(`name.ilike.${searchPattern},username.ilike.${searchPattern}`), 'id'),
  ]);
  if (profiles.error) throw profiles.error;
  if (accounts.error) throw accounts.error;
  const found = new Set((profiles.data || []).map((row) => String(row.user_id)));
  const byAccount = (accounts.data || []).filter((user) => !found.has(String(user.id)));
  const people = byAccount.filter((user) => user.account_type !== 'business').map((user) => user.id);
  let withProfile = new Set();
  let findableByName = new Set();
  if (people.length) {
    const [profileRows, privacyRows] = await Promise.all([
      supabaseAdmin.from('LocalProfile').select('user_id').in('user_id', people),
      supabaseAdmin.from('UserPrivacySettings').select('user_id').in('user_id', people).eq('findable_by_name', true),
    ]);
    if (profileRows.error) throw profileRows.error;
    if (privacyRows.error) throw privacyRows.error;
    withProfile = new Set((profileRows.data || []).map((row) => String(row.user_id)));
    findableByName = new Set((privacyRows.data || []).map((row) => String(row.user_id)));
  }
  for (const user of byAccount) {
    const id = String(user.id);
    if (user.account_type === 'business' || !withProfile.has(id) || findableByName.has(id)) found.add(id);
  }
  return [...found];
}

/**
 * Build a recipient result object from a user row and home data.
 */
function buildRecipientResult(user, homeId, homeAddress, homeMediaUrl, rank) {
  return {
    userId: user.id,
    // Named again below; when that can't be read, by the same rule (utils/shownNames.js).
    name: (user.account_type === 'business' ? user.name : shownName(user.id, user.name)) || user.username,
    username: user.username,
    homeId: homeId || null,
    homeAddress: homeAddress || null,
    isVerified: user.verified || false,
    homeMediaUrl: homeMediaUrl || null,
    isOnPantopus: true,
    _rank: rank,
  };
}

/**
 * The people a sender's search finds to address mail or a Christmas card to, as the compose screens list them: members
 * of `homeId` when the household mail rule admits the sender to it, then the sender's connections, then anyone their
 * name search may find (isFindableBy), at most ten, each by the name they show. `peopleOnly` leaves businesses out.
 * GET /compose/recipients answers with this, and the assistant's recipient lookup reads the same list. Throws on a
 * read error.
 */
async function searchRecipients(senderId, { query, homeId = null, peopleOnly = false }) {
  const searchPattern = ilikeContains(query);
  // The people search's index (services/personSearch.js) finds names by their words in any order, without accents and as
  // people misspell them. Beside it: the names as stored, for a connection who hides from search. Both only suggest;
  // the rules below decide who is shown.
  const index = await findPersonCandidates({ viewerId: senderId, query, kind: peopleOnly ? 'people' : 'all', limit: 30 });
  const fromIndex = (index || []).map((candidate) => String(candidate.userId));
  const foundByName = async (options) => {
    const stored = await idsFoundByName(searchPattern, options);
    const left = new Set((options.exclude || []).map(String));
    const indexed = fromIndex.filter((id) => !left.has(id) && (!options.within || options.within.includes(id)));
    return [...new Set([...indexed, ...stored])];
  };

  const results = [];
  const seenUserIds = new Set();

  // --- Priority 1: Household members (if homeId provided and the sender belongs to it) ---
  const senderHouseholds = homeId ? await getAccessibleHomeIds(senderId) : [];
  if (homeId && senderHouseholds.includes(homeId.toLowerCase())) {
    // Fetch home data once, outside the member loop
    const [householdRes, homeRes] = await Promise.all([
      supabaseAdmin
        .from('HomeOccupancy')
        // Name the user_id FK: HomeOccupancy also references User through
        // added_by_user_id, and an unqualified embed fails as ambiguous.
        .select('user_id, role, User!HomeOccupancy_user_id_fkey!inner(id, name, username, verified, profile_picture_url)')
        .eq('home_id', homeId)
        .eq('is_active', true).or(notEndedYet())
        .in('verification_status', MAIL_TRUSTED_VERIFICATION_STATUSES),
      supabaseAdmin
        .from('Home')
        .select('id, address, city, state, primary_photo_url')
        .eq('id', homeId)
        .single(),
    ]);

    const readers = new Set(await mailReaderIdsOrThrow(homeId));
    const householdRows = (householdRes.data || []).filter((row) => readers.has(row.user_id));
    const home = homeRes.data;
    let homeMediaUrl = null;

    if (home) {
      homeMediaUrl = await getHomeMediaUrl(homeId, home.primary_photo_url);
    }

    const homeAddress = home ? `${home.address}, ${home.city}, ${home.state}` : null;

    if (householdRows) {
      // A housemate is found by the name and handle they show (their Local Profile) and, since the household's
      // mail comes addressed to them by name, by their account's name and username too.
      const housemates = await loadChatPeople(householdRows.map((row) => row.User?.id));
      for (const row of householdRows) {
        const user = row.User;
        if (!user || user.id === senderId) continue;
        const person = housemates.get(String(user.id));
        const names = [user.name, user.username, person?.displayName, person?.handle];
        if (!namesHold(names, query)) continue;

        seenUserIds.add(user.id);
        results.push(buildRecipientResult(user, homeId, homeAddress, homeMediaUrl, 0));
      }
    }
  }

  // --- Priority 2: Connected users (accepted Relationships) ---
  const connectionIds = await getConnectionUserIds(senderId);

  if (connectionIds.size > 0) {
    const connectionMatches = await foundByName({ within: Array.from(connectionIds, String), limit: 10 });
    const { data: connectedUsers } = connectionMatches.length
      ? await supabaseAdmin
        .from('User')
        .select('id, name, username, verified, profile_picture_url, account_type')
        .in('id', connectionMatches)
      : { data: [] };

    if (connectedUsers) {
      // Batch-fetch home occupancies for all connected users at once
      const connUserIds = connectedUsers
        .filter((u) => !seenUserIds.has(u.id))
        .map((u) => u.id);

      const homesByUserId = {};
      await Promise.all(connUserIds.map(async (userId) => {
        const homes = await getAccessibleHomeIds(userId);
        if (!homes.length) return;
        const { data: home, error: homeError } = await supabaseAdmin.from('Home')
          .select('id, city, state').eq('id', homes[0]).maybeSingle();
        if (homeError) throw homeError;
        if (home) homesByUserId[userId] = home;
      }));

      // Best match first, as the index found them.
      connectedUsers.sort((a, b) => connectionMatches.indexOf(a.id) - connectionMatches.indexOf(b.id));
      for (const user of connectedUsers) {
        if (seenUserIds.has(user.id)) continue;
        if (peopleOnly && user.account_type === 'business') continue;
        seenUserIds.add(user.id);

        const userHome = homesByUserId[user.id] || null;
        const homeAddress = userHome ? [userHome.city, userHome.state].filter(Boolean).join(', ') || null : null;

        results.push(buildRecipientResult(user, userHome?.id, homeAddress, null, 1));
      }
    }
  }

  // --- Priority 3: General user search ---
  if (results.length < 10) {
    const remaining = 10 - results.length;
    const excludeIds = [senderId, ...seenUserIds];

    // The index alone, where there is one: it knows by what a stranger may find somebody (shownNames.mayFind).
    const ids = index ? fromIndex.filter((id) => !excludeIds.map(String).includes(id)) : await foundByName({ exclude: excludeIds, limit: remaining });
    // Someone who is neither a housemate nor a connection is matched by name only: their Home, address and photo stay
    // private. The people search's own rules say who may be found, in one round of reads for all of them.
    const people = await checkedSearchPeople({ candidates: ids.map((userId) => ({ userId, typed: query })), viewerId: senderId });
    for (const { account } of people) {
      if (peopleOnly && account.account_type === 'business') continue;
      results.push(buildRecipientResult(account, null, null, null, 2));
    }
  }

  // Somebody blocked, by either of the two, can't be written to: offered here, that was said only once the letter or the
  // card was finished.
  const blocked = await blockedUserIds(senderId);
  const offered = results.filter((result) => !blocked.has(String(result.userId)));
  // Sort by rank, limit to 10
  offered.sort((a, b) => a._rank - b._rank);
  // Each person by their Local Profile's name and handle, as neighbors see them (a business, or anyone without one,
  // by the account); someone who can't be read keeps the account row's name.
  const shown = offered.slice(0, 10);
  const people = await loadChatPeople(shown.map((result) => result.userId));
  const recipients = shown.map(({ _rank, ...rest }) => {
    const person = people.get(String(rest.userId));
    if (!person) return rest;
    const { displayName, handle } = person;
    // A handle the sign-up made up ("user_7fafadfdd4c5") tells nobody who this is.
    return { ...rest, name: displayName, username: handle && !/^user_[a-z0-9_-]+$/i.test(handle) ? handle : null };
  });

  return recipients;
}

// ─── Route 1: Recipient Search ─────────────────────────────

/**
 * GET /api/mailbox/compose/recipients?q=...&homeId=...
 *
 * Search for mail recipients. Returns household members (if homeId given),
 * connections, and nearby users — sorted by relevance.
 *
 * A Home's members and address are the household's: only someone the household
 * mail rule admits to that Home gets its member block, and a match found by the
 * general search carries no Home (home-context refuses it anyway).
 */
router.get('/recipients', verifyToken, async (req, res) => {
  try {
    const senderId = req.user.id;
    const query = (req.query.q || '').trim();
    const homeId = req.query.homeId || null;
    // people=1: people only, no businesses (a Christmas card goes to a person).
    const peopleOnly = ['1', 'true'].includes(String(req.query.people || ''));

    if (query.length < 2) {
      return res.status(400).json({ error: 'Search query must be at least 2 characters.' });
    }

    if (homeId && !UUID_RE.test(homeId)) {
      return res.status(400).json({ error: 'Invalid homeId format.' });
    }

    res.json({ recipients: await searchRecipients(senderId, { query, homeId, peopleOnly }) });
  } catch (err) {
    logger.error('Recipient search error', { error: err.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to search recipients' });
  }
});

/**
 * GET /api/mailbox/compose/sender
 *
 * Whether this person may send letters (the send's own first rule: from a verified home), so a window can say it before
 * they write one: { can_send }.
 */
router.get('/sender', verifyToken, async (req, res) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ can_send: await hasVerifiedSenderHome(req.user.id) });
  } catch (err) {
    logger.error('Letter sender check error', { error: err.message, userId: req.user.id });
    res.status(503).json({ error: 'Could not check this right now.' });
  }
});

// ─── Route 2: Home Context ─────────────────────────────────

/**
 * GET /api/mailbox/compose/home-context/:homeId
 *
 * Returns home context for the compose destination step.
 * Verifies the sender has access via HomeOccupancy or Relationship.
 */
router.get('/home-context/:homeId', verifyToken, async (req, res) => {
  try {
    const senderId = req.user.id;
    const { homeId } = req.params;

    if (!UUID_RE.test(homeId)) {
      return res.status(400).json({ error: 'Invalid homeId format.' });
    }

    // Fetch the home
    const { data: home, error: homeError } = await supabaseAdmin
      .from('Home')
      .select('id, address, city, state, zipcode, owner_id, primary_photo_url')
      .eq('id', homeId)
      .single();

    if (homeError || !home) {
      return res.status(404).json({ error: 'Home not found' });
    }

    const senderHasVerifiedHome = await hasVerifiedSenderHome(senderId);
    if (!senderHasVerifiedHome) {
      return res.status(403).json({
        error: HOME_ADDRESS_VERIFICATION_REQUIRED_MESSAGE,
        message: HOME_ADDRESS_VERIFICATION_REQUIRED_MESSAGE,
        code: HOME_ADDRESS_VERIFICATION_REQUIRED_CODE,
      });
    }

    // Verify sender has access: a member the household mail rule admits (a pending
    // claim is not membership), or connected to a resident
    const isOccupantOrOwner = (await getAccessibleHomeIds(senderId)).includes(homeId.toLowerCase());

    const hasAccess = isOccupantOrOwner || await canSendToMailHome(homeId, senderId);

    if (!hasAccess) {
      return res.status(403).json({
        error: 'You do not have access to this home.',
        code: 'MAILBOX_HOME_CONTEXT_FORBIDDEN',
      });
    }

    // Get active occupants with user details. The embed names the user_id FK
    // (HomeOccupancy also references User through added_by_user_id).
    const { data: occupants } = await supabaseAdmin
      .from('HomeOccupancy')
      .select('user_id, role, User!HomeOccupancy_user_id_fkey!inner(id, name, username)')
      .eq('home_id', homeId)
      .eq('is_active', true).or(notEndedYet())
      .in('verification_status', MAIL_TRUSTED_VERIFICATION_STATUSES);

    // Members by the name they show their household (their Local Profile's); no name, or a failed read, reads
    // "Household member", as on the Home page (services/homeDetailService.js).
    const names = await localDisplayNames((occupants || []).map((o) => o.User.id)).catch(() => new Map());
    const readers = new Set(await mailReaderIdsOrThrow(homeId));
    const members = (occupants || []).filter((o) => readers.has(o.user_id)).map((o) => ({
      userId: o.User.id,
      name: names.get(String(o.User.id)) || 'Household member',
      role: o.role || 'member',
    }));

    const memberCount = members.length;

    // A connection is outside the household: City/State only, and no photo or member list
    // (docs/location-privacy-matrix.md, Homes). Household members see the full context.
    const homeMediaUrl = isOccupantOrOwner ? await getHomeMediaUrl(homeId, home.primary_photo_url) : null;
    const addressParts = isOccupantOrOwner ? [home.address, home.city, home.state] : [home.city, home.state];
    const addressDisplay = addressParts.filter(Boolean).join(', ');

    res.json({
      homeId: home.id,
      addressDisplay,
      memberCount: isOccupantOrOwner ? memberCount : 0,
      homeMediaUrl,
      privateDeliveryAvailable: isOccupantOrOwner && memberCount > 1,
      members: isOccupantOrOwner ? members : [],
    });
  } catch (err) {
    logger.error('Home context error', { error: err.message, homeId: req.params.homeId, userId: req.user.id });
    res.status(500).json({ error: 'Failed to fetch home context' });
  }
});

// ─── Escrow Helpers ─────────────────────────────────────────
// A letter for someone not on Pantopus is previewed and claimed at /api/mailbox/claim/:mailId (routes/mailbox.js).

function escrowStatusError(status) {
  switch (status) {
    case 'expired':
      return { code: 410, error: 'This mail has expired' };
    case 'claimed':
      return { code: 410, error: 'This mail has already been claimed' };
    case 'withdrawn':
      return { code: 410, error: 'This mail was withdrawn by the sender' };
    default:
      return null;
  }
}

// ─── Route 5: Escrow Withdraw (AUTH REQUIRED) ───────────────

/**
 * POST /api/mailbox/compose/withdraw/:mailId
 *
 * The original sender withdraws an escrowed mail before it's claimed.
 */
router.post('/withdraw/:mailId', verifyToken, async (req, res) => {
  try {
    const { mailId } = req.params;
    const senderId = req.user.id;

    if (!mailId || !UUID_RE.test(mailId)) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const { data: mail, error } = await supabaseAdmin
      .from('Mail')
      .select('id, sender_user_id, escrow_status')
      .eq('id', mailId)
      .single();

    if (error || !mail) {
      return res.status(404).json({ error: 'Mail not found' });
    }

    if (mail.sender_user_id !== senderId) {
      return res.status(403).json({ error: 'You are not the sender of this mail' });
    }

    const statusErr = escrowStatusError(mail.escrow_status);
    if (statusErr) {
      return res.status(statusErr.code).json({ error: statusErr.error });
    }

    if (mail.escrow_status !== 'pending') {
      return res.status(404).json({ error: 'Mail not found' });
    }

    const { data: withdrawn, error: updateError } = await supabaseAdmin
      .from('Mail')
      .update({ escrow_status: 'withdrawn' })
      .eq('id', mailId)
      .eq('sender_user_id', senderId)
      .eq('escrow_status', 'pending').select('id');

    if (updateError) {
      logger.error('Escrow withdraw update failed', { error: updateError.message, mailId, senderId });
      return res.status(500).json({ error: 'Failed to withdraw mail' });
    }

    if (!withdrawn?.length) return res.status(409).json({ error: 'This letter is no longer waiting to be claimed.' });

    logger.info('Escrowed mail withdrawn', { mailId, senderId });

    res.json({ success: true, message: 'Mail withdrawn' });
  } catch (err) {
    logger.error('Escrow withdraw error', { error: err.message, mailId: req.params.mailId });
    res.status(500).json({ error: 'Failed to withdraw mail' });
  }
});

module.exports = router;
module.exports.personFindableBy = personFindableBy;
module.exports.searchRecipients = searchRecipients;
