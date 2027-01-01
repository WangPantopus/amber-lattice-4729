const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { isPersonaEnabled, requireIdentityFirewallEnabled } = require('../utils/featureFlags');
const {
  getActivePersonaForUser,
  getBridgeSetting,
  getPersonaFollow,
  getLocalProfileByUserId,
  localProfileVisibilityFor,
  displayNameFromUser,
  withAccountNames,
} = require('../utils/identityProfiles');
const {
  serializeAudienceProfileForViewer,
  serializeLocalProfileForViewer,
} = require('../serializers/identitySerializers');
const {
  isConnected,
  isSearchable,
  isScopedBlocked,
  unpublishedBusinessIds,
} = require('../utils/visibilityPolicy');
const { hasBlocked } = require('../services/blockService');
const { isKnownMadeUpUsername } = require('../utils/personalUsername');
const { findPersonCandidates, checkedSearchPeople } = require('../services/personSearch');
const { mayFind } = require('../utils/shownNames');
const storefrontItems = require('../services/storefrontItems');
const publicItemSearch = require('../services/businessDiscovery/publicItemSearch');
const saleOrigin = require('../services/businessCommerce/saleOrigin');

router.use(requireIdentityFirewallEnabled);

const identitySearchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: { error: 'Too many profile search requests. Please try again shortly.' },
});

const PROFILE_SEARCH_SCOPES = new Set(['all', 'local_profiles', 'public_profiles']);
const MAX_QUERY_LENGTH = 80;
const ITEMS_SHOWN = 6;
const ITEMS_WAIT_MS = 800;
const LOCAL_BASE_SEARCH_FIELDS = [
  'handle',
  'handle_normalized',
  'display_name',
  'tagline',
];
const LOCAL_SEARCH_FIELDS = [
  ...LOCAL_BASE_SEARCH_FIELDS,
  'public_city',
  'public_state',
  'public_neighborhood',
];
const PERSONA_SEARCH_FIELDS = [
  'handle',
  'handle_normalized',
  'display_name',
  'bio',
  'category',
  'audience_label',
];
const USER_NAME_SEARCH_FIELDS = [
  'name',
  'first_name',
  'middle_name',
  'last_name',
];
const USER_NAME_SEARCH_SELECT = [
  'id',
  ...USER_NAME_SEARCH_FIELDS,
].join(', ');

function normalizeText(value) {
  return String(value || '').trim().toLowerCase();
}

function tokenize(value) {
  return normalizeText(value).split(/\s+/).filter(Boolean).slice(0, 6);
}

function ilikePattern(value) {
  const escaped = String(value || '').trim().replace(/[\\%_]/g, (match) => `\\${match}`);
  return `%${escaped}%`;
}

function uniqueById(rows) {
  const seen = new Set();
  const result = [];
  for (const row of rows || []) {
    if (!row?.id || seen.has(row.id)) continue;
    seen.add(row.id);
    result.push(row);
  }
  return result;
}

async function searchTableFields({ table, fields, patterns, eq = {}, limit = 80 }) {
  const queries = [];
  for (const pattern of patterns) {
    for (const field of fields) {
      let query = supabaseAdmin.from(table).select('*').ilike(field, ilikePattern(pattern));
      for (const [key, value] of Object.entries(eq)) {
        query = query.eq(key, value);
      }
      queries.push(query.limit(limit));
    }
  }

  const settled = await Promise.allSettled(queries);
  const rows = [];
  for (const item of settled) {
    if (item.status !== 'fulfilled') throw item.reason;
    if (item.value?.error) {
      logger.warn('identity.search.field_query_error', { table, error: item.value.error.message });
      throw item.value.error;
    }
    rows.push(...(item.value?.data || []));
  }
  return uniqueById(rows);
}

function searchableText(row, fields) {
  return fields.map((field) => row?.[field]).filter(Boolean).join(' ').toLowerCase();
}

function searchableUserNameText(user) {
  return USER_NAME_SEARCH_FIELDS.map((field) => user?.[field]).filter(Boolean).join(' ').toLowerCase();
}

function matchesTokens(row, fields, tokens) {
  const text = searchableText(row, fields);
  return tokens.every((token) => text.includes(token));
}

function scoreRow(row, fields, normalizedQuery, tokens) {
  const handle = normalizeText(row.handle_normalized || row.handle);
  const displayName = normalizeText(row.display_name);
  const joined = searchableText(row, fields);
  let score = 50;

  if (handle === normalizedQuery || displayName === normalizedQuery) score = 0;
  else if (handle.startsWith(normalizedQuery) || displayName.startsWith(normalizedQuery)) score = 5;
  else if (joined.includes(normalizedQuery)) score = 10;
  else if (tokens.every((token) => joined.includes(token))) score = 20;

  return score;
}

function getLocalProfileSearchFields(profile) {
  const fields = [...LOCAL_BASE_SEARCH_FIELDS];
  if (profile?.show_neighborhood !== false) {
    fields.push('public_city', 'public_state');
  }
  if (profile?.show_neighborhood === true) {
    fields.push('public_neighborhood');
  }
  return fields;
}

function getLocalProfileCandidateSearchFields(profile) {
  const fields = getLocalProfileSearchFields(profile);
  if (profile?.__name_search_text) fields.push('__name_search_text');
  return fields;
}

async function searchNameDiscoverableLocalProfiles({ patterns, tokens, viewerId }) {
  const queries = [];
  for (const pattern of patterns) {
    for (const field of USER_NAME_SEARCH_FIELDS) {
      queries.push(
        supabaseAdmin
          .from('User')
          .select(USER_NAME_SEARCH_SELECT)
          .ilike(field, ilikePattern(pattern))
          .neq('id', viewerId)
          .limit(80),
      );
    }
  }

  const settled = await Promise.allSettled(queries);
  const userCandidates = [];
  for (const item of settled) {
    if (item.status !== 'fulfilled') continue;
    if (item.value?.error) {
      logger.warn('identity.search.name_query_error', { error: item.value.error.message });
      continue;
    }
    userCandidates.push(...(item.value?.data || []));
  }

  const nameMatchedUsers = uniqueById(userCandidates)
    .filter((user) => user?.id)
    .map((user) => ({ user, nameSearchText: searchableUserNameText(user) }))
    .filter(({ nameSearchText }) => tokens.every((token) => nameSearchText.includes(token)));

  if (!nameMatchedUsers.length) return [];

  const matchedUserIds = [...new Set(nameMatchedUsers.map(({ user }) => user.id))];
  const { data: privacyRows, error: privacyError } = await supabaseAdmin
    .from('UserPrivacySettings')
    .select('user_id, findable_by_name')
    .in('user_id', matchedUserIds)
    .eq('findable_by_name', true);

  if (privacyError) {
    logger.warn('identity.search.name_privacy_query_error', { error: privacyError.message });
    return [];
  }

  const findableUserIds = new Set((privacyRows || []).map((row) => row.user_id));
  const userById = new Map(
    nameMatchedUsers
      .filter(({ user }) => findableUserIds.has(user.id))
      .map(({ user, nameSearchText }) => [user.id, { user, nameSearchText }]),
  );
  if (!userById.size) return [];

  const { data: profiles, error: profileError } = await supabaseAdmin
    .from('LocalProfile')
    .select('*')
    .in('user_id', [...userById.keys()])
    .limit(80);

  if (profileError) {
    logger.warn('identity.search.name_local_profile_query_error', { error: profileError.message });
    return [];
  }

  return (profiles || [])
    .map((profile) => {
      const match = userById.get(profile.user_id);
      if (!match) return null;
      return {
        ...profile,
        __name_search_text: match.nameSearchText,
      };
    })
    .filter(Boolean);
}

async function getPersonaFollowState(personaId, viewerId) {
  if (!personaId || !viewerId) return null;
  return getPersonaFollow(personaId, viewerId);
}

async function canDiscoverLocalProfile(profile, viewerId) {
  if (!profile?.user_id || profile.user_id === viewerId) return false;
  if (profile.deleted_at || profile.archived_at) return false;
  if (profile.status && profile.status !== 'active') return false;
  if (!(await isSearchable(viewerId, profile.user_id))) return false;
  if (await isScopedBlocked(viewerId, profile.user_id, 'search_only')) return false;
  // Someone the owner blocked doesn't find them, as in Discover's search.
  if (await hasBlocked(profile.user_id, viewerId)) return false;

  const searchVisibility = profile.search_visibility || 'everyone';
  if (searchVisibility === 'nobody') return false;
  if (searchVisibility === 'mutuals' && !(await isConnected(viewerId, profile.user_id))) {
    return false;
  }

  const profileVisibility = await localProfileVisibilityFor(profile, viewerId);
  if (profileVisibility === 'private') return false;
  if (profileVisibility === 'connections' && !(await isConnected(viewerId, profile.user_id))) {
    return false;
  }
  // Legacy 'followers' value is treated as 'connections' after peer-follow removal.
  if (profileVisibility === 'followers' && !(await isConnected(viewerId, profile.user_id))) {
    return false;
  }

  return true;
}

async function canDiscoverPersona(persona, viewerId, followState = null) {
  if (!persona?.user_id || persona.user_id === viewerId) return false;
  if (persona.status !== 'active') return false;
  if (persona.deleted_at || persona.archived_at || persona.suspended_at) return false;
  if (persona.is_searchable === false) return false;
  if (['direct_link', 'nobody'].includes(persona.search_visibility)) return false;
  if (await isScopedBlocked(viewerId, persona.user_id, 'search_only')) return false;
  if ((followState || await getPersonaFollowState(persona.id, viewerId))?.status === 'blocked') return false;
  return true;
}

async function buildLinkedPublicProfile(localProfile) {
  if (!isPersonaEnabled()) return null;
  const persona = await getActivePersonaForUser(localProfile.user_id);
  if (!persona || persona.status !== 'active') return null;
  const bridge = await getBridgeSetting(localProfile.user_id, persona.id);
  if (!bridge?.show_persona_on_local) return null;
  const serialized = serializeAudienceProfileForViewer(persona);
  return serialized
    ? {
        type: 'public_profile',
        title: serialized.displayName,
        href: serialized.href,
      }
    : null;
}

async function buildLinkedLocalProfile(persona) {
  const bridge = await getBridgeSetting(persona.user_id, persona.id);
  if (!bridge?.show_local_on_persona) return null;
  const local = await getLocalProfileByUserId(persona.user_id);
  if (!local) return null;
  const serialized = serializeLocalProfileForViewer(await withAccountNames(local));
  return serialized
    ? {
        type: 'local_profile',
        title: serialized.displayName,
        href: serialized.href,
      }
    : null;
}

async function localProfileResult(profile) {
  const serialized = serializeLocalProfileForViewer(await withAccountNames(profile));
  if (!serialized?.id || !serialized?.href) return null;
  const locality = serialized?.locality || {};
  return {
    id: serialized.id,
    type: 'local_profile',
    title: serialized.displayName,
    // A made-up username (utils/personalUsername.js) says nothing about the person, so it isn't shown.
    subtitle: serialized.handle && !isKnownMadeUpUsername(serialized.handle) ? `/${serialized.handle}` : null,
    meta: [locality.city, locality.state].filter(Boolean).join(', ') || null,
    imageUrl: serialized.avatarUrl || null,
    href: serialized.href || `/${serialized.handle}`,
    badges: serialized.badges || [],
    action: { kind: 'open', label: 'Open' },
    linkedProfile: await buildLinkedPublicProfile(profile),
  };
}

async function publicProfileResult(persona, followState) {
  const serialized = serializeAudienceProfileForViewer(persona, {
    isFollowing: followState?.status === 'active',
    relationshipType: followState?.relationship_type || null,
    notificationLevel: followState?.notification_level || 'none',
    followStatus: followState?.status || 'none',
  });
  if (!serialized?.id || !serialized?.href) return null;
  const count = Number(serialized.followerCount || 0);
  const audienceLabel = serialized.audienceLabel || 'followers';
  const label = followState?.status === 'active'
    ? 'Following'
    : followState?.status === 'pending'
      ? 'Requested'
      : persona.audience_mode === 'approval_required'
        ? 'Request follow'
        : persona.audience_mode === 'invite_only'
          ? 'Open'
          : 'Follow';

  return {
    id: serialized.id,
    type: 'public_profile',
    title: serialized.displayName,
    subtitle: serialized.handle ? `@${serialized.handle}` : null,
    meta: `${count.toLocaleString()} ${audienceLabel}`,
    imageUrl: serialized.avatarUrl || null,
    href: serialized.href || `/@${serialized.handle}`,
    badges: serialized.credential?.status === 'verified' ? ['verified'] : [],
    action: { kind: 'follow_public_profile', label, state: followState?.status || 'none' },
    linkedProfile: await buildLinkedLocalProfile(persona),
  };
}

// The scores above (scoreRow), by the search index's tier: exact, starts with, a word starts with it, a word contains
// it, a close spelling.
const INDEX_TIER_SCORES = [0, 5, 10, 20, 40];

/**
 * Local profile results for the search index's candidates. checkedSearchPeople (services/personSearch.js) reads each
 * one again and applies today's privacy rules, in one round for all of them. A person with no Local Profile row is
 * shown by one made from their account, the way identityProfiles.getLocalProfileByHandle makes one for the profile
 * page their result opens.
 */
async function localResultsFromIndex(candidates, viewerId) {
  const people = await checkedSearchPeople({ candidates, viewerId });
  // Made side by side, in the candidates' order: one after another, sixty candidates were sixty reads in a row. (All of
  // them are wanted: the best are picked by score once every result is made.)
  const made = await Promise.all(people.map(async ({ account, profile, tier }) => {
    const result = await localProfileResult(profile ? { ...profile, user: account } : {
      id: `legacy-local-${account.id}`,
      user_id: account.id,
      handle: account.username,
      display_name: displayNameFromUser(account),
      avatar_url: account.profile_picture_url || null,
      show_neighborhood: false,
      user: account,
    });
    return result ? { ...result, score: INDEX_TIER_SCORES[tier] ?? 40 } : null;
  }));
  return made.filter(Boolean);
}

function sortResults(results) {
  return results.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.type !== b.type) return a.type.localeCompare(b.type);
    return a.title.localeCompare(b.title);
  });
}

/** The point items are searched around: the one sent, else the person's home; null when there is neither. */
async function itemsCenter(query, viewerId) {
  // Whole numbers only ("45.5abc" is no point), and never 0, 0: that is a device with no location yet, not a place.
  const sent = (value) => (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  const lat = sent(query.lat);
  const lon = sent(query.lon);
  if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)) return { lat, lon };
  // eslint-disable-next-line global-require
  const { resolveViewerHomeId, resolveHomeLocation } = require('./businessDiscovery').helpers;
  const homeId = await resolveViewerHomeId(viewerId);
  const home = homeId ? await resolveHomeLocation(homeId) : null;
  return home?.lat != null && home?.lon != null ? { lat: home.lat, lon: home.lon } : null;
}

/**
 * The first few things nearby businesses sell that match (`include_items=1`): rows of GET /api/businesses/items/search.
 * Read beside the profiles and never in their way: nothing within ITEMS_WAIT_MS, a failed read or no point to search
 * around all answer no items. Never throws.
 */
async function itemsBeside({ query, text, viewerId }) {
  let timer;
  const tooSlow = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ITEMS_WAIT_MS);
  });
  const read = async () => {
    const search = storefrontItems.searchText(text);
    const center = search ? await itemsCenter(query, viewerId) : null;
    if (!center) return { items: [], total: 0 };
    return publicItemSearch.searchItems({
      ...center, text: search, pageSize: ITEMS_SHOWN, exclude: publicItemSearch.viewerExclusions(viewerId),
    });
  };
  try {
    const { items, total } = await Promise.race([read(), tooSlow]);
    // With each shop its mark for this person, as the item search itself gives it.
    return { items: saleOrigin.marked(items, { channel: 'global_search', userId: viewerId }), items_total: total };
  } catch (err) {
    logger.warn('identity.search.items_skipped', { error: err.message });
    return { items: [], items_total: 0 };
  } finally {
    clearTimeout(timer);
  }
}

router.get('/search', verifyToken, identitySearchLimiter, async (req, res) => {
  // Found for this person, and a shop's mark in it is theirs: never kept by a cache.
  res.set('Cache-Control', 'private, no-store');
  try {
    const queryText = String(req.query.q || '').trim().slice(0, MAX_QUERY_LENGTH);
    const scope = String(req.query.scope || 'all');
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 50);
    if (queryText.length < 2) {
      return res.status(400).json({ error: 'Query must be at least 2 characters' });
    }
    if (!PROFILE_SEARCH_SCOPES.has(scope)) {
      return res.status(400).json({ error: 'scope must be one of: all, local_profiles, public_profiles' });
    }

    const viewerId = req.user.id;
    const tokens = tokenize(queryText);
    const normalizedQuery = normalizeText(queryText);
    const patterns = Array.from(new Set([queryText, tokens[0]].filter(Boolean)));
    const results = [];
    // Asked for under any scope: the apps read items alone with scope=public_profiles&limit=1, and the web asks under
    // local_profiles, so a narrowed scope is no sign that items are unwanted.
    const nearbyItems = ['1', 'true'].includes(String(req.query.include_items)) ? itemsBeside({ query: req.query, text: queryText, viewerId }) : null;

    // The search index answers the local profiles in one call. A database that has no index yet is searched the way
    // it was before.
    const indexed = scope === 'all' || scope === 'local_profiles'
      ? await findPersonCandidates({ viewerId, query: queryText, kind: 'profiles', limit })
      : null;
    if (indexed) {
      results.push(...await localResultsFromIndex(indexed, viewerId));
    } else if (scope === 'all' || scope === 'local_profiles') {
      const localCandidates = await searchTableFields({
        table: 'LocalProfile',
        fields: LOCAL_SEARCH_FIELDS,
        patterns,
      });
      const localCandidateById = new Map(localCandidates.map((profile) => [profile.id, profile]));
      const nameCandidates = await searchNameDiscoverableLocalProfiles({ patterns, tokens, viewerId });
      for (const profile of nameCandidates) {
        const existing = localCandidateById.get(profile.id);
        if (existing) {
          existing.__name_search_text = profile.__name_search_text;
        } else {
          localCandidateById.set(profile.id, profile);
        }
      }

      const unpublishedBusinesses = await unpublishedBusinessIds(
        [...localCandidateById.values()].map((profile) => profile.user_id),
      );
      for (const profile of localCandidateById.values()) {
        const localSearchFields = getLocalProfileCandidateSearchFields(profile);
        if (!matchesTokens(profile, localSearchFields, tokens)) continue;
        if (unpublishedBusinesses.has(String(profile.user_id))) continue;
        if (!(await canDiscoverLocalProfile(profile, viewerId))) continue;
        const named = await withAccountNames(profile);
        if (!mayFind(profile.user_id, queryText, { account: named.user, profile })) continue;
        const result = await localProfileResult(named);
        if (!result) continue;
        results.push({
          ...result,
          score: scoreRow(profile, localSearchFields, normalizedQuery, tokens),
        });
      }
    }

    if ((scope === 'all' || scope === 'public_profiles') && isPersonaEnabled()) {
      const personaCandidates = await searchTableFields({
        table: 'PublicPersona',
        fields: PERSONA_SEARCH_FIELDS,
        patterns,
        eq: { status: 'active' },
      });
      // The best are picked by their words before anything more is read, a few more than shown in case some are hidden.
      const wanted = personaCandidates.filter((persona) => matchesTokens(persona, PERSONA_SEARCH_FIELDS, tokens))
        .map((persona) => ({ persona, score: scoreRow(persona, PERSONA_SEARCH_FIELDS, normalizedQuery, tokens)
          - Math.min(10, Math.floor(Number(persona.follower_count || 0) / 1000)) }))
        .sort((a, b) => a.score - b.score).slice(0, limit + 10);
      const made = await Promise.all(wanted.map(async ({ persona, score }) => {
        const followState = await getPersonaFollowState(persona.id, viewerId);
        if (!(await canDiscoverPersona(persona, viewerId, followState))) return null;
        const result = await publicProfileResult(persona, followState);
        return result ? { ...result, score } : null;
      }));
      results.push(...made.filter(Boolean));
    }

    const sorted = sortResults(results)
      .slice(0, limit)
      .map(({ score: _score, ...result }) => result);

    res.json({
      results: sorted,
      counts: sorted.reduce((acc, result) => {
        const key = result.type === 'local_profile'
          ? 'local_profiles'
          : result.type === 'public_profile'
            ? 'public_profiles'
            : result.type;
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, { local_profiles: 0, public_profiles: 0 }),
      ...(nearbyItems ? await nearbyItems : {}),
    });
  } catch (err) {
    logger.error('identity.search.error', { error: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Search failed' });
  }
});

module.exports = router;
