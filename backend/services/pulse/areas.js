'use strict';

const db = require('../../config/supabaseAdmin');
const { currentOccupancy, resolveHomeRole, NON_RESIDENT_ROLES } = require('../../utils/homeAccessPolicy');
const { isVerifiedResident, fastVerified, fastCheckStands, FAST_CHECK_COLUMNS } = require('../../utils/homePermissions');

const AREA_SELECT = 'id, kind, name, slug, parent_id, state, opened_at';
const HOME_SELECT = [
  'home_id', 'user_id', 'is_active', 'role', 'role_base', 'verification_status', 'verification_source',
  'verified_at', 'start_at', 'end_at', 'access_start_at', 'access_end_at', 'created_at', FAST_CHECK_COLUMNS,
  'home:home_id (id, home_status, security_state)',
].join(', ');
const NEARBY_METRES = 15 * 1609.344;

async function checked(query) {
  const result = await query;
  if (!result || result.error) throw result?.error || new Error('Pulse area lookup failed');
  return result.data;
}

function openAreas(query) {
  return query.not('opened_at', 'is', null).lte('opened_at', new Date().toISOString());
}

function eligibleHomeOccupancy(row) {
  return currentOccupancy(row) && !!resolveHomeRole(row)
    && !!row.home && !['archived', 'merged'].includes(row.home.home_status)
    && !['frozen', 'frozen_silent', 'disputed'].includes(row.home.security_state);
}

// The Verified gate (homePermissions.isVerified): mail-level proof, or a standing fast check, which is async (the
// flag and the set-aside check), so callers look those rows up first with fastVerifiedRows and pass the set in.
function verifiedHomeOccupancy(row, fastRows = null) {
  return eligibleHomeOccupancy(row) && !NON_RESIDENT_ROLES.has(resolveHomeRole(row))
    && (isVerifiedResident({ occupancy: row }) || !!(fastRows && fastRows.has(row)));
}

/** The rows (of these) whose fast check makes them Verified. Only rows with a standing fast check are looked up. */
async function fastVerifiedRows(rows) {
  const fast = new Set();
  await Promise.all((rows || []).filter((row) => fastCheckStands(row))
    .map(async (row) => { if (await fastVerified(row)) fast.add(row); }));
  return fast;
}

// Public area metadata only. Home ids, boundaries and measured distances never enter endpoint DTOs.
function areaDto(area) {
  return area ? { id: area.id, kind: area.kind, name: area.name, state: area.state, title: area.name } : null;
}

/** Towns by name, the ones that begin with it first. "Vancouver, WA" and "vancouver wa" are Vancouver in Washington. */
async function searchTowns(text) {
  const [, name, state] = /^(.*?)(?:\s*,\s*|\s+)([a-z]{2})$/i.exec(text) || [];
  const named = async (words, within) => {
    const literal = words.replace(/[\\%_]/g, '\\$&');
    let query = openAreas(db.from('PulseArea').select(AREA_SELECT)).eq('kind', 'town').ilike('name', `%${literal}%`);
    if (within) query = query.eq('state', within.toUpperCase());
    return await checked(query.order('name').order('id').limit(100)) || [];
  };
  let rows = await named(text.replace(/\s*,\s*$/, ''));
  if (!rows.length && name) rows = await named(name, state);
  const begins = (row) => row.name.toLowerCase().startsWith((name || text).toLowerCase().slice(0, 40));
  return [...rows].sort((a, b) => Number(begins(b)) - Number(begins(a))).slice(0, 20).map(areaDto);
}

/** Current, server-derived homes and their open areas, shared by labels and read scopes.
 * Never accept a device point, a caller-supplied home id or a cached verification decision.
 * All verified homes contribute to reading; only the primary contributes to posting/defaults.
 */
async function homeAreaContext(userId) {
  if (!userId) return { homes: [], primary: null, areas: [], matches: [], verifiedAreaIds: new Set() };
  const [occupancies, preferences, userAreas] = await Promise.all([
    checked(db.from('HomeOccupancy').select(HOME_SELECT).eq('user_id', userId)
      .eq('is_active', true).order('created_at').order('home_id')),
    // #2280 adds default_home_id here. Reading the existing preferences row keeps this
    // compatible before that column ships and follows the choice as soon as it does.
    checked(db.from('UserNotificationPreferences').select('*').eq('user_id', userId).maybeSingle()),
    // The areas of every home the person actively occupies, in the same round trip as those homes; only the rows of
    // the homes found eligible below are used. Each row depends on its home alone, so these are the rows a read for
    // the eligible homes returns.
    checked(db.rpc('pulse_user_home_area_context', { p_user_id: userId }))
      .then(value => ({ value }), error => ({ error })),
  ]);
  return areaContextFromRows(occupancies, preferences, userAreas);
}

/**
 * homeAreaContext's answer from the rows it reads: the person's active occupancies (HOME_SELECT, oldest first), their
 * preferences row, and pulse_user_home_area_context's rows as { value } or { error }. Shared with the unread count's
 * direct read (routes/notifications.js), which reads the same rows on a direct connection.
 */
async function areaContextFromRows(occupancies, preferences, userAreas) {
  const fast = await fastVerifiedRows(occupancies);
  const homes = (occupancies || []).filter(eligibleHomeOccupancy)
    .map(row => ({ id: row.home_id, verified: verifiedHomeOccupancy(row, fast),
      pendingPostcard: row.verification_status === 'pending_postcard' }));
  const primary = homes.find(home => home.id === preferences?.default_home_id) || homes[0] || null;
  if (!homes.length) return { homes, primary, areas: [], matches: [], verifiedAreaIds: new Set() };
  // pulse_home_area_matches' rows (open areas only), each with its area's AREA_SELECT fields. Without
  // pulse_user_home_area_context (a database before its migration) or when it fails, they are read for the
  // eligible homes after all, as before.
  const eligible = new Set(homes.map(home => home.id));
  const rows = userAreas.error
    ? await checked(db.rpc('pulse_home_area_context', { p_home_ids: homes.map(home => home.id) })) || []
    : (userAreas.value || []).filter(row => eligible.has(row.home_id));
  const matches = rows.map(({ home_id, area_id, inside, distance_m }) => ({ home_id, area_id, inside, distance_m }));
  const areas = [...new Map(rows.map(row => [row.area_id, { id: row.area_id, kind: row.kind, name: row.name,
    slug: row.slug, parent_id: row.parent_id, state: row.state, opened_at: row.opened_at }])).values()];
  const verified = new Set(homes.filter(home => home.verified).map(home => home.id));
  const opened = new Set(areas.map(area => area.id));
  const verifiedAreaIds = new Set(matches.filter(match => match.inside === true
    && verified.has(match.home_id) && opened.has(match.area_id)).map(match => match.area_id));
  return { homes, primary, areas, matches, verifiedAreaIds };
}

async function myAreas(userId, loadedContext) {
  const context = loadedContext || await homeAreaContext(userId);
  const inside = new Set(context.matches.filter(match => match.home_id === context.primary?.id
    && match.inside === true).map(match => match.area_id));
  const available = context.areas.filter(area => inside.has(area.id));
  // Stable if administrative areas overlap. Streets and neighborhoods must belong to this town.
  const choose = kind => available.filter(area => area.kind === kind).sort((a, b) => a.slug.localeCompare(b.slug))[0];
  const town = choose('town');
  const child = kind => available.filter(area => area.kind === kind && area.parent_id === town?.id)
    .sort((a, b) => a.slug.localeCompare(b.slug))[0];
  const verified = context.primary?.verified === true;
  return { town: areaDto(town), neighborhood: verified ? areaDto(child('neighborhood')) : null,
    street: verified ? areaDto(child('street')) : null, home_verified: verified };
}

async function labelFor(author, areaId, context) {
  if (author.origin === 'curator') return 'pantopus';
  if (author.accountType === 'official') return 'official';
  if (author.identityType === 'business') return 'business';
  if (!areaId || !author.userId) return 'visitor';
  const homes = context || await homeAreaContext(author.userId);
  // Extra homes grant reading access only. Posting, limits and the author's label
  // always use their primary home (build spec §12, two homes).
  const matches = homes.matches.filter(match => match.area_id === areaId && match.home_id === homes.primary?.id);
  if (homes.primary?.verified && matches.some(match => match.inside === true)) return 'resident';
  if (homes.primary?.pendingPostcard && matches.some(match => match.inside === true)) return 'new_here';
  if (matches.some(match => Number.isFinite(match.distance_m) && match.distance_m <= NEARBY_METRES
    && homes.primary?.verified)) return 'nearby';
  return 'visitor';
}

module.exports = { AREA_SELECT, HOME_SELECT, areaDto, openAreas, searchTowns, homeAreaContext, areaContextFromRows,
  myAreas, labelFor, eligibleHomeOccupancy, verifiedHomeOccupancy, fastVerifiedRows };
