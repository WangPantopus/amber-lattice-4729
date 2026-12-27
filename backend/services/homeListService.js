const db = require('../config/supabaseAdmin');
const directDb = require('../config/directDb');
const logger = require('../utils/logger');
const { getUserAccess, PERSON_ROWS, onlyPersonRows, readRoleRows } = require('../utils/homePermissions');
const { currentOccupancy, permissionsKey, resolveHomeRole, NON_RESIDENT_ROLES, livesIn } = require('../utils/homeAccessPolicy');
const { deleteEligibility, eligibilityAnswer } = require('./homeAuthorityService');
const claimsConfig = require('../config/householdClaims');
const claimsPolicy = require('./homeClaimRoutingService');
const parsePoint = require('../utils/parsePostGISPoint');
const { OPEN_STATUSES } = require('./addressValidation/addressReviewService');

// List entries never include access instructions, provider payloads, account
// identity, household rosters or another person's ownership records.
const CARD_COLUMNS = 'id, name, address, address2, city, state, zipcode, location, home_type, primary_photo_url, cover_photo_url, visibility, home_status, created_at, updated_at';
const OWN_OCCUPANCY_COLUMNS = ['id', 'role', 'role_base', 'is_active', 'verification_status', 'verification_source',
  'start_at', 'end_at', 'access_start_at', 'access_end_at'];
const OWNER_STATUSES = ['pending', 'verified', 'disputed', 'revoked'];
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
function failure(changed = false, cause = null) {
  return Object.assign(new Error(changed ? 'Home access changed while loading. Please retry.' : 'Could not load your Homes. Please retry.'), {
    code: changed ? 'HOME_LIST_ACCESS_CHANGED' : 'HOME_LIST_UNAVAILABLE', statusCode: 503, cause,
  });
}
// What went wrong, for the log line only (never sent to clients). The logger
// redacts keys named "code", so the error's own code travels as errorCode.
const causeOf = error => ({
  errorName: error?.name || null, errorCode: error?.code || null,
  errorMessage: typeof error?.message === 'string' ? error.message.slice(0, 160) : null,
});
async function checked(query) {
  let result;
  try { result = await query; } catch (err) { throw failure(false, causeOf(err)); }
  if (!result || result.error) throw failure(false, result ? causeOf(result.error) : { errorName: 'NoResult' });
  return result.data;
}
async function rows(query) {
  const data = await checked(query);
  if (!Array.isArray(data) || data.some(row => !object(row))) throw failure();
  return data;
}

// DIRECT_DB_READS (config/directDb.js) picks the path for this list's reads, as for the Home access check
// (utils/homePermissions.js): "on" reads on the direct connection and falls back to the Data API on any failure;
// "shadow" answers from the Data API and compares the direct read with it (`differs` names the parts that differ).
async function throughDirect(name, direct, api, differs) {
  const mode = directDb.mode();
  if (mode === 'on') {
    try {
      return await direct();
    } catch (error) {
      directDb.fellBack(name, error);
      return api();
    }
  }
  if (mode !== 'shadow') return api();
  const started = performance.now();
  const pending = direct().then((value) => ({ value, ms: performance.now() - started }), (error) => ({ error }));
  const answer = await api();
  const apiMs = performance.now() - started;
  pending.then(({ value, ms, error }) => directDb.compared(name, error
    ? { error } : { differs: differs(answer, value), directMs: ms, apiMs }));
  return answer;
}
const partsDiffer = (a, b, parts) => parts.filter(part => JSON.stringify(a[part]) !== JSON.stringify(b[part]));

function homeIds(created, occupancies, owners) {
  if (created.some(row => !uuid(row.id)) || [...occupancies, ...owners].some(row => !uuid(row.id) || !uuid(row.home_id))) throw failure();
  return [...new Set([...created.map(row => row.id), ...occupancies.map(row => row.home_id), ...owners.map(row => row.home_id)])].sort();
}

// The person's own row brings the Homes that name them, their occupancies and, with `withDefault`, their stored default
// (one read; ownership rows have no link to the person's row, so they are the second).
async function candidates(actorId, withDefault) {
  const [read, owners] = await Promise.all([
    checked(db.from('User').select('id, owned:Home!owner_id(id), created:Home!created_by_user_id(id), '
      + `occupancies:HomeOccupancy!user_id(id, home_id)${withDefault ? ', preferences:UserNotificationPreferences!user_id(default_home_id)' : ''}`)
      .eq('id', actorId).maybeSingle()),
    rows(db.from('HomeOwner').select('id, home_id').eq('subject_id', actorId).eq('subject_type', 'user').order('id')),
  ]);
  const person = read || { owned: [], created: [], occupancies: [] };
  if (![person.owned, person.created, person.occupancies].every(listOfRows)) throw failure();
  const chosen = [person.preferences].flat()[0]?.default_home_id;
  return { ids: homeIds([...person.owned, ...person.created], person.occupancies, owners), chosen: uuid(chosen) ? chosen : null };
}

// The same rows as candidates() in one query on a direct connection.
const CANDIDATES_SQL = `
select
  (select coalesce(json_agg(json_build_object('id', h.id) order by h.id), '[]')
   from "Home" h where h.owner_id = $1 or h.created_by_user_id = $1) as created,
  (select coalesce(json_agg(json_build_object('id', o.id, 'home_id', o.home_id) order by o.id), '[]')
   from "HomeOccupancy" o where o.user_id = $1) as occupancies,
  (select coalesce(json_agg(json_build_object('id', w.id, 'home_id', w.home_id) order by w.id), '[]')
   from "HomeOwner" w where w.subject_id = $1 and w.subject_type = 'user') as owners,
  (select json_build_object('default_home_id', p.default_home_id)
   from "UserNotificationPreferences" p where p.user_id = $1) as preferences`;

// The candidate Homes and, unless `withDefault` is false, the stored default ({ ids, chosen }).
function candidatesAndDefault(actorId, withDefault) {
  return throughDirect('home_list_candidates', async () => {
    const [row] = await directDb.read('home_list_candidates', CANDIDATES_SQL, [actorId]);
    if (!row || ![row.created, row.occupancies, row.owners].every(listOfRows)) throw new Error('Unexpected candidate rows');
    const ids = homeIds(row.created, row.occupancies, row.owners);
    return { ids, chosen: withDefault && uuid(row.preferences?.default_home_id) ? row.preferences.default_home_id : null };
  }, () => candidates(actorId, withDefault), (a, b) => partsDiffer(a, b, ['ids', 'chosen']));
}

const STATE_COLUMNS = ['id', 'owner_id', 'created_by_user_id', 'home_status', 'security_state'];
const OWNER_COLUMNS = ['id', 'owner_status', 'verification_tier', 'is_primary_owner'];
const CLAIM_COLUMNS = ['id', 'home_id', 'claim_type', 'state', 'claim_phase_v2', 'merged_into_claim_id'];
const listOfRows = value => Array.isArray(value) && value.every(object);
// Embedded rows come back with their keys in jsonb order; each is put back in the order a read of its own gives.
const inOrder = (row, columns) => Object.fromEntries(columns.map(key => [key, row[key]]));

// The Home's state columns with this person's ownership rows embedded, one read (PostgREST resource embedding).
// With `claims`, their claims on it come in the same read, with `card`, the columns of its list card, and with `access`,
// the person's rows that the access check decides from (homePermissions.getUserAccess).
function homeRead(homeId, actorId, { claims = false, card = false, access = false } = {}) {
  const columns = card ? [...new Set([...STATE_COLUMNS, ...CARD_COLUMNS.split(', ')])] : STATE_COLUMNS;
  let query = db.from('Home')
    .select([...columns, `owners:HomeOwner(${OWNER_COLUMNS.join(', ')})`,
      ...(claims ? [`claims:HomeOwnershipClaim(${CLAIM_COLUMNS.join(', ')})`] : []), ...(access ? [PERSON_ROWS] : [])].join(', '))
    .eq('id', homeId)
    .eq('owners.subject_id', actorId).eq('owners.subject_type', 'user').order('id', { referencedTable: 'owners' });
  if (claims) {
    query = query.eq('claims.claimant_user_id', actorId)
      .order('created_at', { referencedTable: 'claims', ascending: false }).order('id', { referencedTable: 'claims' });
  }
  if (access) query = onlyPersonRows(query, actorId);
  return checked(query.maybeSingle());
}

async function state(homeId, actorId, { roles } = {}) {
  return (await readState(homeId, actorId, { roles })).state;
}

// state(), with the person's claims on the Home (`claims`) and its card row (`card`) from the same read. They are
// kept apart from the state, which callers compare as a whole.
// homeRead's row and home_record_context's answer in one query on a direct connection, shaped as the Data API sends
// them (json_build_object, so text timestamps). $1 the Home, $2 the person.
const directColumns = (alias, columns) => columns.map(column => `'${column}', ${alias}."${column}"`).join(', ');
const homeStateSql = ({ claims, card }) => `
select
  (select json_build_object(${directColumns('h', card ? [...new Set([...STATE_COLUMNS, ...CARD_COLUMNS.split(', ')])] : STATE_COLUMNS)},
     'owners', coalesce((select json_agg(json_build_object(${directColumns('o', OWNER_COLUMNS)}) order by o.id)
       from "HomeOwner" o where o.home_id = h.id and o.subject_id = $2 and o.subject_type = 'user'), '[]')${claims ? `,
     'claims', coalesce((select json_agg(json_build_object(${directColumns('c', CLAIM_COLUMNS)}) order by c.created_at desc, c.id)
       from "HomeOwnershipClaim" c where c.home_id = h.id and c.claimant_user_id = $2), '[]')` : ''})
   from "Home" h where h.id = $1) as home,
  public.home_record_context($1, $2) as context`;
const HOME_STATE_SQL = new Map([false, true].flatMap(claims => [false, true]
  .map(card => [`${claims}/${card}`, homeStateSql({ claims, card })])));

// The parts of two { row, context } reads that readState and card() use, in the order a read of its own gives.
function homeStateDiffer(a, b) {
  const view = ({ row, context }) => ({
    home: object(row) ? Object.fromEntries(Object.keys(row).filter(key => !['owners', 'claims'].includes(key)).sort()
      .map(key => [key, row[key]])) : row,
    owners: object(row) && Array.isArray(row.owners) ? row.owners.map(owner => inOrder(owner, OWNER_COLUMNS)) : null,
    claims: object(row) && Array.isArray(row.claims) ? row.claims.map(claim => inOrder(claim, CLAIM_COLUMNS)) : null,
    context,
  });
  return partsDiffer(view(a), view(b), ['home', 'owners', 'claims', 'context']);
}

function homeAndContext(homeId, actorId, options) {
  return throughDirect('home_list_state', async () => {
    const sql = HOME_STATE_SQL.get(`${Boolean(options.claims)}/${Boolean(options.card)}`);
    const [result] = await directDb.read('home_list_state', sql, [homeId, actorId]);
    if (!result) throw new Error('No home state row');
    return { row: result.home, context: result.context };
  }, async () => {
    const [row, context] = await Promise.all([
      homeRead(homeId, actorId, options),
      checked(db.rpc('home_record_context', { p_home_id: homeId, p_user_id: actorId })),
    ]);
    return { row, context };
  }, homeStateDiffer);
}

// What a state is made of: the access decision, the Home's row and home_record_context's answer. Through the Data API the
// access check's rows come in the same read of the Home; a direct connection keeps its two queries, which are timed and
// compared on their own. `roles` (roleRowsOnce) shares the roles' rows between the Homes of one list.
async function stateParts(homeId, actorId, { roles = readRoleRows, ...options }) {
  if (directDb.mode() !== 'off') {
    const [access, read] = await Promise.all([getUserAccess(homeId, actorId), homeAndContext(homeId, actorId, options)]);
    return { access, ...read };
  }
  const [{ access, row }, context] = await Promise.all([
    Promise.all([homeRead(homeId, actorId, { ...options, access: true }), roles()])
      .then(async ([home, roleRead]) => ({ row: home, access: await getUserAccess(homeId, actorId, { rows: { home, roleRead } }) })),
    checked(db.rpc('home_record_context', { p_home_id: homeId, p_user_id: actorId })),
  ]);
  return { access, row, context };
}
// Every role's rows, read the first time a Home of the list needs them.
function roleRowsOnce() {
  let read = null;
  return () => { read ||= readRoleRows(); return read; };
}

async function readState(homeId, actorId, options = {}) {
  const { access, row, context } = await stateParts(homeId, actorId, options);
  const home = object(row) ? inOrder(row, STATE_COLUMNS) : null;
  if (home && (!listOfRows(row.owners) || (options.claims && !listOfRows(row.claims)))) throw failure();
  const owners = home ? row.owners.map(owner => inOrder(owner, OWNER_COLUMNS)) : [];
  const claims = home && options.claims ? row.claims.map(claim => inOrder(claim, CLAIM_COLUMNS)) : [];
  if (claims.some(claim => !uuid(claim.id) || claim.home_id !== homeId || typeof claim.state !== 'string')) throw failure();
  if (!home || home.id !== homeId || typeof home.home_status !== 'string' || typeof home.security_state !== 'string'
    || owners.some(owner => !uuid(owner.id) || !OWNER_STATUSES.includes(owner.owner_status) || typeof owner.is_primary_owner !== 'boolean')
    || !object(context) || typeof context.allowed !== 'boolean' || typeof context.private !== 'boolean'
    || !Array.isArray(context.permissions) || context.permissions.some(p => typeof p !== 'string')) throw failure();
  if (access.occupancy && (!uuid(access.occupancy.id) || access.occupancy.home_id !== homeId || access.occupancy.user_id !== actorId)) throw failure();
  if (context.allowed && context.user_id !== actorId) throw failure();
  if (context.allowed && !context.private && (context.role !== access.effective_role_base
    || permissionsKey(context.permissions) !== permissionsKey(access.permissions) || access.hasAccess !== true)) throw failure(true);
  const blocked = ['frozen', 'frozen_silent', 'disputed'].includes(home.security_state)
    || ['archived', 'merged'].includes(home.home_status)
    || owners.some(owner => owner.owner_status === 'disputed')
    // Revoked ownership fences what is left of an owner's access (a stale pointer or role), as home_record_context does.
    // Somebody who handed the home over and stays as a member, with a member's access, keeps it on their list.
    || (!(access.hasAccess && !access.isOwner) && owners.some(owner => owner.owner_status === 'revoked') && !owners.some(owner => owner.owner_status === 'verified'));
  let mode = 'denied';
  if (!blocked) {
    if (access.hasAccess && access.permissions.includes('home.view') && context.allowed && !context.private && context.permissions.includes('home.view')) {
      if (permissionsKey(context.permissions) !== permissionsKey(access.permissions) || context.role !== access.effective_role_base) throw failure(true);
      mode = 'shared';
    } else if (context.allowed && context.private && home.created_by_user_id === actorId) {
      mode = 'private_setup';
    } else if (access.verificationRequired && currentOccupancy(access.occupancy) && resolveHomeRole(access.occupancy)) {
      mode = 'verification';
    }
  }
  // Include the actual occupancy, own ownership and both authority decisions:
  // a held list must not preserve obsolete metadata even if access still exists.
  // `blocked` (a frozen, disputed, archived or merged Home) also keeps an open
  // claim from showing the Home's public view (placeIntelligenceService.readAccess).
  return { state: { home, access, owners, context, mode, blocked }, claims, row };
}

// What an entry that still waits is called when the address the person gave isn't known.
const WAITING_NAME = 'Home verification';

/**
 * What this person asked at Homes they can't open yet, by Home id: their own request to join (`pending`, or `rejected`
 * once the household said no), when it was answered, and the address they gave. Never the Home's name or its people.
 * Unreadable gives an empty map: those entries keep WAITING_NAME.
 */
async function ownRequests(actorId, homeIds) {
  if (!homeIds.length) return new Map();
  try {
    const { data, error } = await db.from('HomeResidencyClaim').select('home_id, status, claimed_address, reviewed_at')
      .eq('user_id', actorId).in('home_id', homeIds);
    if (error) throw error;
    return new Map((data || []).map(row => [row.home_id, {
      status: row.status, address: row.claimed_address?.trim() || null, reviewed_at: row.status === 'pending' ? null : row.reviewed_at,
    }]));
  } catch (err) {
    logger.warn('Own requests to join unavailable', causeOf(err));
    return new Map();
  }
}

// The Home's card, projected from its row (read with its opening state, see read()) once the mode is known.
function card(homeId, mode, row, { claims = [], owners = [] } = {}) {
  if (mode === 'verification') {
    // Personal progress is not shared Home access: never the Home's own name, place or people. Somebody who claimed
    // to own it gave its address (as GET /my-ownership-claims names it); a request to join is named in read().
    const claimed = claims.length || owners.length ? [row?.address, row?.address2].map(part => part?.trim()).filter(Boolean).join(' ') : '';
    return { id: homeId, name: claimed || WAITING_NAME, address: null, address2: null, city: null, state: null, zipcode: null, location: null };
  }
  if (!object(row) || row.id !== homeId || typeof row.address !== 'string'
    || (row.address2 != null && typeof row.address2 !== 'string')) throw failure();
  const projected = Object.fromEntries(CARD_COLUMNS.split(', ').map(key => [key, row[key]]));
  projected.location = projected.location ? parsePoint(projected.location) : null;
  return projected;
}

function materialize(opening, claims, homeCard) {
  const { access, owners, mode } = opening;
  const owner = owners.find(row => row.owner_status === 'verified') || owners.find(row => row.owner_status === 'pending') || null;
  const pending = claims.find(claim => claimsConfig.flags.v2ReadPaths
    ? claimsPolicy.isClaimActiveRecord(claim) : claimsPolicy.isLegacyStateActive(claim.state));
  const occupancy = access.occupancy ? Object.fromEntries(OWN_OCCUPANCY_COLUMNS.map(key => [key, access.occupancy[key] ?? null])) : null;
  return {
    ...homeCard, occupancy, access_kind: mode, has_home_access: mode === 'shared',
    role_base: mode === 'shared' ? access.effective_role_base : null,
    ownership_status: owner?.owner_status || null, verification_tier: owner?.verification_tier || null,
    is_primary_owner: owner?.is_primary_owner === true, pending_claim_id: pending?.id || null,
    // 'resident' is a renter's residency document, 'owner' an ownership claim: the apps name the review by it.
    pending_claim_type: pending?.claim_type || null,
    can_host: mode !== 'verification' && livesIn(access.occupancy), // a plan at "My place"
    can_delete_home: null, // read() sets it from the final recheck
    claim_held: false, // read() sets it for private setups
  };
}

// Private setups whose instant claim the address watch held (home claims PR 3): a high watch opens an address-watch
// case in the admin queue, about this person at the Home or, when the reasons are the address's (a mail drop, a PO
// box), about the Home itself, and the claim stays held until the address is proven or a reviewer ends the hold, so the
// apps offer mail verification instead of "Claim it now". A failed read never fails the list; the offer stays.
async function heldClaims(actorId, homeIds) {
  if (!homeIds.length) return new Set();
  try {
    const { data, error } = await db.from('AddressReviewCase').select('home_id').eq('trigger', 'address_watch')
      .in('status', OPEN_STATUSES).in('home_id', homeIds).or(`user_id.eq.${actorId},user_id.is.null`);
    if (error) throw error;
    return new Set((data || []).map(row => row.home_id));
  } catch (err) {
    logger.warn('Held home claims unavailable', causeOf(err));
    return new Set();
  }
}

// Runs `work` over `items` with at most `limit` in flight, keeping their order;
// after a failure no further item starts.
async function bounded(items, work, limit = 4) {
  const results = new Array(items.length);
  let next = 0;
  let failed = false;
  const lane = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try { results[index] = await work(items[index]); } catch (err) { failed = true; throw err; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

// The order Homes are picked in when nothing names one: shared Homes first (current occupancy, then
// verified owner, then the rest, oldest first), then private setups, oldest first.
function landingOrder(a, b) {
  const rank = entry => (entry.opening.mode !== 'shared' ? 3 : entry.opening.access.occupancy ? 0
    : entry.opening.owners.some(owner => owner.owner_status === 'verified') ? 1 : 2);
  const since = entry => String(entry.opening.access.occupancy?.created_at || entry.card.created_at || '');
  return rank(a) - rank(b) || since(a).localeCompare(since(b)) || a.homeId.localeCompare(b.homeId);
}

const openable = entry => entry.opening.mode === 'shared' || entry.opening.mode === 'private_setup';

// The Home the person chose as their default (PUT /api/homes/default), or null, also when it can't be read. The list of
// Homes reads it with its candidates.
async function storedDefault(actorId) {
  try {
    const { data, error } = await db.from('UserNotificationPreferences').select('default_home_id')
      .eq('user_id', actorId).maybeSingle();
    if (error) throw error;
    return uuid(data?.default_home_id) ? data.default_home_id : null;
  } catch (err) {
    logger.warn('Default home unavailable', causeOf(err));
    return null;
  }
}

// Whether the Home a person chose as theirs goes first in their lists: they can open it now with its household, not as
// its guest and not as a setup only they see. Apps that need "my home" take the first one (a plan at "My place").
const goesFirst = opening => opening.mode === 'shared' && !NON_RESIDENT_ROLES.has(opening.access.effective_role_base);

// The Home the person chose as theirs while it goes first, else null; also null when a read fails, so that a list keeps
// the order it has.
async function chosenFirst(actorId) {
  const chosen = await storedDefault(actorId);
  if (!chosen) return null;
  try {
    return goesFirst(await state(chosen, actorId)) ? chosen : null;
  } catch (err) {
    logger.warn('Chosen home not checked', causeOf(err));
    return null;
  }
}

// home_delete_eligibility for the list's "Delete Home" flag; on a direct connection when DIRECT_DB_READS says so.
function deletable(homeId, actorId) {
  return throughDirect('home_delete_eligibility', async () => {
    const [row] = await directDb.read('home_delete_eligibility', 'select public.home_delete_eligibility($1, $2) as result',
      [homeId, actorId]);
    if (!object(row?.result)) throw new Error('No eligibility answer');
    return row.result;
  }, () => deleteEligibility(homeId, actorId), (a, b) => (JSON.stringify(a) === JSON.stringify(b) ? [] : ['result']))
    .then(eligibilityAnswer);
}

async function read(actorId, { primary = false, legacy = false } = {}) {
  if (!uuid(actorId)) throw failure();
  const { ids, chosen } = await candidatesAndDefault(actorId, !(primary || legacy));
  // Bound fanout: candidate discovery contains IDs only, and every projected
  // card has its own opening authority. Homes load a few at a time (each is a
  // chain of database round trips), and all entries are rechecked at the end.
  const openingRoles = roleRowsOnce();
  const opened = await bounded(ids, async (homeId) => {
    // The person's own claims and the Home's card columns come in the same read as its opening state. Each is used
    // only when that state lists the Home, and the recheck below still follows both.
    const { state: opening, claims, row } = await readState(homeId, actorId, { claims: true, card: true, roles: openingRoles });
    if (opening.mode === 'denied' || (primary && opening.mode !== 'shared')) return null;
    return { homeId, opening, claims, card: materialize(opening, claims, card(homeId, opening.mode, row, { claims, owners: opening.owners })) };
  });
  const entries = opened.filter(Boolean);
  const privateSetups = entries.filter(entry => entry.opening.mode === 'private_setup');
  // Whether a private setup's claim is held doesn't depend on the recheck, so it's read alongside it.
  const heldRead = heldClaims(actorId, privateSetups.map(entry => entry.homeId));
  const waiting = entries.filter(entry => entry.opening.mode === 'verification');
  const requestsRead = ownRequests(actorId, waiting.map(entry => entry.homeId));
  const currentRoles = roleRowsOnce(); // read anew: the recheck never uses what the opening read
  await bounded(entries, async (entry) => {
    // Eligibility can change through records/history without a role change.
    // The flag only decides whether "Delete Home" shows, so a failed read hides that and keeps the list.
    const [eligibility, current] = await Promise.all([
      deletable(entry.homeId, actorId).catch((err) => {
        logger.warn('Home delete eligibility unavailable', causeOf(err));
        return { allowed: false };
      }),
      readState(entry.homeId, actorId, { claims: true, roles: currentRoles })]);
    entry.card.can_delete_home = eligibility.allowed;
    if (JSON.stringify(current.claims) !== JSON.stringify(entry.claims)
      || JSON.stringify(current.state) !== JSON.stringify(entry.opening)) throw failure(true);
  });
  const held = await heldRead;
  for (const entry of privateSetups) entry.card.claim_held = held.has(entry.homeId);
  const requests = await requestsRead;
  for (const entry of waiting) {
    entry.card.request = requests.get(entry.homeId) || null;
    if (entry.card.name === WAITING_NAME) entry.card.name = entry.card.request?.address || WAITING_NAME;
  }
  if (primary) {
    // Preserve the oldest-current-occupancy preference, then verified owners
    // and legacy pointers. Expired candidates cannot hide a later current Home.
    entries.sort(landingOrder);
    return { home: entries[0]?.card || null };
  }
  entries.sort((a, b) => String(b.card.created_at || '').localeCompare(String(a.card.created_at || '')) || a.homeId.localeCompare(b.homeId));
  if (legacy) return {
    ownedHomes: entries.filter(entry => entry.opening.access.isOwner || entry.opening.mode === 'private_setup').map(entry => entry.card),
    occupiedHomes: entries.filter(entry => entry.opening.access.occupancy).map(entry => ({ ...entry.card, occupiedSince: entry.opening.access.occupancy.created_at })),
  };
  // Exactly one Home the person can open is the default: the one they chose while they can still open it,
  // else the automatic pick. Verification entries never are.
  const choices = entries.filter(openable);
  const pick = choices.find(entry => entry.homeId === chosen) || [...choices].sort(landingOrder)[0] || null;
  for (const entry of entries) entry.card.is_default = entry === pick;
  // Place and the shell need both this list and the automatic primary Home
  // on startup. Return the same fully rechecked card /primary would choose,
  // so clients needn't repeat the whole authority pipeline. A chosen default
  // or a private setup is not necessarily a primary residence.
  const primaryHome = entries.filter(entry => entry.opening.mode === 'shared').sort(landingOrder)[0];
  // The Home they chose as theirs comes first; without a choice the list stays newest first.
  const first = entries.find(entry => entry.homeId === chosen && goesFirst(entry.opening));
  const listed = first ? [first, ...entries.filter(entry => entry !== first)] : entries;
  return { homes: listed.map(entry => entry.card), primary_home: primaryHome?.card || null };
}
// Every failed list request leaves one log line with its cause; an unexpected
// exception (a bug) is logged as itself rather than hidden behind the 503.
function sendError(res, error) {
  const known = ['HOME_LIST_UNAVAILABLE', 'HOME_LIST_ACCESS_CHANGED'].includes(error?.code);
  const safe = known ? error : failure();
  logger[safe.code === 'HOME_LIST_ACCESS_CHANGED' ? 'warn' : 'error']('Home list request failed', {
    listFailure: safe.code, cause: known ? error.cause || null : { unexpected: true, ...causeOf(error) },
  });
  return res.status(safe.statusCode).json({ error: safe.message, code: safe.code });
}
// state() fails as unavailable when the Home row is gone. A per-Home route
// denies a deleted Home with its usual 403, as it did before reading this
// state, rather than a 503 asking for a retry that can never succeed.
async function homeDeleted(error, homeId) {
  if (error?.code !== 'HOME_LIST_UNAVAILABLE') return false;
  try { return await checked(db.from('Home').select('id').eq('id', homeId).maybeSingle()) === null; } catch { return false; }
}
module.exports = { read, readAccessState: state, roleRowsOnce, chosenFirst, ownRequests, WAITING_NAME, sendError, homeDeleted };
