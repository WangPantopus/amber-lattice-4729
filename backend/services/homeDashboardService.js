const db = require('../config/supabaseAdmin');
const { createHash } = require('node:crypto');
const { SAFE_CREATOR_SELECT, serializeUserAsLocalIdentity } = require('../serializers/identitySerializers');
const { getUserAccess } = require('../utils/homePermissions');
const { ROLE_RANK, currentOccupancy, homeAccessExpiresAt, permissionsKey, resolveHomeRole } = require('../utils/homeAccessPolicy');
const { staleAffectsTrust } = require('../utils/verificationAge');
const { homeMailVisibilityClauses, MAIL_PROVEN_SOURCES } = require('../utils/homeMailAccess');
const { HOME_LIST, HOME_BILL_LIST, HOME_ISSUE_LIST, HOME_PACKAGE_LIST } = require('../utils/columns');
const parsePostGISPoint = require('../utils/parsePostGISPoint');
const records = require('./homeRecordService');
const authority = require('./homeAuthorityService');
const { getHealthScore, canReadHealthScore } = require('./homeHealthService');
const { describeHomeActivity } = require('../utils/homeActivityLabels');
const { isLaunchFeatureEnabled, excludeHiddenHomeActivity } = require('../utils/featureFlags');
const { withoutClaimants } = require('./homeClaimRoutingService');
const { loadChatPeopleAndNames } = require('./chatPeople');

const MESSAGES = {
  HOME_DASHBOARD_UNAVAILABLE: 'Could not load the Home summary. Please retry.',
  HOME_DASHBOARD_ACCESS_CHANGED: 'Home access changed while loading. Please retry.',
  HOME_DASHBOARD_DENIED: 'No access to this home.',
  HOME_RESOURCE_INVALID: 'Check the record filters and try again.',
  HOME_RESOURCE_DENIED: 'You do not have permission to view these records.',
  HOME_NOT_FOUND: 'Home not found.',
};
function failure(code = 'HOME_DASHBOARD_UNAVAILABLE', statusCode = 503) {
  return Object.assign(new Error(MESSAGES[code]), { code, statusCode });
}
async function checked(query) {
  let result;
  try { result = await query; } catch (_) { throw failure(); }
  if (!result || result.error) throw failure();
  return result;
}
async function rows(query) {
  const { data } = await checked(query);
  if (!Array.isArray(data)) throw failure();
  return data;
}
async function count(query) {
  const { count: total } = await checked(query);
  if (!Number.isSafeInteger(total) || total < 0) throw failure();
  return total;
}
const settled = read => read.then(value => ({ status: 'fulfilled', value }), reason => ({ status: 'rejected', reason }));
const contextFor = (homeId, actorId) => checked(db.rpc('home_record_context', { p_home_id: homeId, p_user_id: actorId }));
// `reads`, when given, are the access check and the SQL context already made or under way (settled, in that order).
async function readAccess(homeId, actorId, permission = 'home.view', reads = null) {
  const denied = permission === 'home.view' ? 'HOME_DASHBOARD_DENIED' : 'HOME_RESOURCE_DENIED';
  // Use the established SQL context as well: it fences frozen/archived Homes,
  // disputed ownership pointers and private setup. Private task first-use stays
  // on its own exact collection capability; it is not shared dashboard access.
  // It needs only the ids, so it is read alongside the access check (one
  // database round trip, not two); outcomes keep their order: an access error,
  // then a denial, then a failed context read.
  const [accessRead, contextRead] = await Promise.all(reads || [
    settled(getUserAccess(homeId, actorId)),
    settled(contextFor(homeId, actorId)),
  ]);
  if (accessRead.status === 'rejected') throw accessRead.reason;
  const access = accessRead.value;
  if (!access.hasAccess || !access.permissions.includes(permission)) throw failure(denied, 403);
  if (contextRead.status === 'rejected') throw contextRead.reason;
  const { data: context } = contextRead.value;
  if (!context || typeof context.allowed !== 'boolean' || typeof context.private !== 'boolean'
    || !Array.isArray(context.permissions)) throw failure();
  if (!context.allowed || context.private || !context.permissions.includes(permission)) throw failure(denied, 403);
  if (permissionsKey(context.permissions) !== permissionsKey(access.permissions)
    || context.role !== access.effective_role_base || context.user_id !== actorId) throw failure('HOME_DASHBOARD_ACCESS_CHANGED');
  return access;
}
function fingerprint(access) {
  const o = access.occupancy;
  return JSON.stringify([[...access.permissions].sort(), access.role_base, access.effective_role_base, access.isOwner,
    o && ['id', 'is_active', 'role', 'role_base', 'age_band', 'verification_status', 'verified_at',
      'start_at', 'end_at', 'access_start_at', 'access_end_at'].map(key => o[key] ?? null)]);
}
// Intelligence can involve several SQL reads or a slow provider. Recheck the
// same current Home authority after that work before returning private data.
async function withCurrentAccess({ homeId, actorId, permission = 'home.view' }, read) {
  const opening = await readAccess(homeId, actorId, permission);
  let result, readError;
  try { result = await read(opening); } catch (error) { readError = error; }
  const current = await readAccess(homeId, actorId, permission);
  if (fingerprint(current) !== fingerprint(opening)) throw failure('HOME_DASHBOARD_ACCESS_CHANGED');
  if (readError) throw readError;
  return result;
}
function visibleScopes(access) {
  const visibility = ['public', 'members'];
  if ((ROLE_RANK[access.effective_role_base] || 0) >= ROLE_RANK.manager) visibility.push('managers');
  if (access.permissions.includes('sensitive.view')) visibility.push('sensitive');
  return visibility;
}

// A lightweight reauthorization boundary for mounted native summaries. The
// general IAM navigation record alone does not fence frozen/archived Homes.
async function readAuthority({ homeId, actorId }) {
  // The SQL context is read alongside the access check (one round trip). When the check lets them in, the two are
  // compared as readAccess compares them, from this one access read: nothing runs between them to recheck.
  const contextRead = settled(contextFor(homeId, actorId));
  const opening = await getUserAccess(homeId, actorId);
  const revision = access => createHash('sha256').update(fingerprint(access)).digest('hex');
  const denied = access => ({ hasAccess: false, permissions: [], verification_required: false,
    verification_kind: null, verification_status: null, access_revision: revision(access), home_id: homeId });
  if (opening.hasAccess && opening.permissions.includes('home.view')) {
    try {
      const current = await readAccess(homeId, actorId, 'home.view', [{ status: 'fulfilled', value: opening }, contextRead]);
      return { hasAccess: true, home_id: homeId, permissions: current.permissions, is_owner: current.isOwner,
        role_base: current.effective_role_base, access_revision: revision(current),
        access_expires_at: homeAccessExpiresAt(current.occupancy) };
    } catch (error) {
      if (error.code === 'HOME_DASHBOARD_DENIED') return denied(opening);
      throw error;
    }
  }
  async function personalContext() {
    const [{ data: home }, owners] = await Promise.all([
      checked(db.from('Home').select('id, security_state, home_status').eq('id', homeId).maybeSingle()),
      rows(db.from('HomeOwner').select('id, owner_status').eq('home_id', homeId)
        .eq('subject_id', actorId).eq('subject_type', 'user').order('id')),
    ]);
    if (home && (home.id !== homeId || typeof home.security_state !== 'string'
      || typeof home.home_status !== 'string')) throw failure();
    if (owners.some(owner => !owner || typeof owner.id !== 'string'
      || !['pending', 'verified', 'disputed', 'revoked'].includes(owner.owner_status))) throw failure();
    return { home, owners };
  }
  const context = await personalContext();
  const current = await getUserAccess(homeId, actorId);
  if (fingerprint(current) !== fingerprint(opening)) throw failure('HOME_DASHBOARD_ACCESS_CHANGED');
  const finalContext = await personalContext();
  if (JSON.stringify(context) !== JSON.stringify(finalContext)) throw failure('HOME_DASHBOARD_ACCESS_CHANGED');
  const { home, owners } = finalContext;
  const result = denied(current);
  const ownershipBlocked = owners.some(owner => owner.owner_status === 'disputed')
    || (owners.some(owner => owner.owner_status === 'revoked') && !owners.some(owner => owner.owner_status === 'verified'));
  if (home?.id === homeId && !['frozen', 'frozen_silent', 'disputed'].includes(home.security_state)
    && !['archived', 'merged'].includes(home.home_status) && !ownershipBlocked
    && current.verificationRequired === true && currentOccupancy(current.occupancy)) {
    result.verification_required = true;
    result.verification_kind = current.role_base === 'owner' ? 'ownership' : 'residency';
    result.verification_status = current.occupancy.verification_status;
  }
  return result;
}
// Lists used by the dashboard must share its current resource/visibility gate.
// The legacy generic-membership lists bypassed these record boundaries.
async function readResource({ homeId, actorId, kind, status, severity }) {
  const spec = { issues: ['HomeIssue', 'maintenance.view', HOME_ISSUE_LIST],
    packages: ['HomePackage', 'packages.view', HOME_PACKAGE_LIST] }[kind];
  if (!spec) throw failure();
  const statuses = kind === 'issues' ? ['open', 'scheduled', 'in_progress', 'resolved', 'canceled']
    : ['expected', 'in_transit', 'out_for_delivery', 'delivered', 'picked_up', 'lost', 'returned'];
  if ((status !== undefined && !statuses.includes(status))
    || (severity !== undefined && (kind !== 'issues' || !['low', 'medium', 'high', 'urgent'].includes(severity)))) throw failure('HOME_RESOURCE_INVALID', 400);
  const access = await readAccess(homeId, actorId, spec[1]);
  if (!access.permissions.includes(spec[1])) throw failure('HOME_RESOURCE_DENIED', 403);
  let query = db.from(spec[0]).select(spec[2]).eq('home_id', homeId)
    .in('visibility', visibleScopes(access)).order('created_at', { ascending: false });
  if (status) query = query.eq('status', status);
  if (severity && kind === 'issues') query = query.eq('severity', severity);
  const result = await rows(query);
  if (result.some(row => !row || row.home_id !== homeId || typeof row.id !== 'string')) throw failure();
  const current = await readAccess(homeId, actorId, spec[1]);
  if (fingerprint(current) !== fingerprint(access)) throw failure('HOME_DASHBOARD_ACCESS_CHANGED');
  return result;
}

// A Home badge must not reveal someone else's personal/attention-only mail.
// Who may see a letter is the one Home mail rule in utils/homeMailAccess, which
// the mailbox lists and the per-item gate share; the other filters count only
// unread, current Home mail, without fetching content, opening mail, or
// consuming a limited-access envelope.
function unreadMailQuery(homeId, actorId, now) {
  let query = db.from('Mail').select('id', { count: 'exact', head: true })
    .eq('recipient_home_id', homeId).eq('viewed', false).eq('archived', false)
    .is('deleted_at', null).is('access_count_max', null).in('privacy', ['private_to_person', 'shared_household'])
    // A piece waiting for its morning round isn't there yet (SRV-1).
    .lte('delivered_at', now);
  for (const key of ['expires_at', 'time_limited_expires_at']) query = query.or(`${key}.is.null,${key}.gt.${now}`);
  for (const key of ['address_home_id', 'address_id']) query = query.or(`${key}.is.null,${key}.eq.${homeId}`);
  query = query.or('lifecycle.is.null,lifecycle.neq.shredded');
  for (const clause of homeMailVisibilityClauses(homeId, actorId)) query = query.or(clause);
  return query;
}

async function read({ homeId, actorId, includeHealthScore = false }) {
  const access = await readAccess(homeId, actorId);
  const permissions = new Set(access.permissions);
  const has = permission => permissions.has(permission);
  const visibility = visibleScopes(access);
  const now = new Date();
  const nowISO = now.toISOString();
  const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999);
  const resourceCount = (table, permission) => has(permission)
    ? db.from(table).select('id', { count: 'exact', head: true }).eq('home_id', homeId).in('visibility', visibility)
    : null;
  // Launch cut #7 (Household extras): bills, packages, the family calendar and
  // pets stay off the Home dashboard for the first launch.
  const extras = isLaunchFeatureEnabled('household_extras');
  const hasExtra = permission => extras && has(permission);
  const issues = resourceCount('HomeIssue', 'maintenance.view');
  const packages = extras ? resourceCount('HomePackage', 'packages.view') : null;
  const arriving = extras ? resourceCount('HomePackage', 'packages.view') : null;
  const documents = resourceCount('HomeDocument', 'docs.view');
  // Whether they may delete the Home doesn't depend on the reads below, so it is read alongside them; it counts once
  // the Home has been read, where it always did.
  const deleteRead = settled(authority.deleteEligibility(homeId, actorId));
  const [homeResult, rawMembers, tasks, events, bills, unread, guestPasses, expectedPackages, arrivingPackages, openIssues, dueBills, documentCount, petCount, activity] = await Promise.all([
    checked(db.from('Home').select(HOME_LIST).eq('id', homeId).maybeSingle()),
    has('members.view') ? rows(db.from('HomeOccupancy')
      .select(`user_id, role, role_base, is_active, verification_status, start_at, end_at, access_start_at, access_end_at, user:user_id ( ${SAFE_CREATOR_SELECT} )`)
      .eq('home_id', homeId).eq('is_active', true).eq('verification_status', 'verified')) : [],
    has('tasks.view') ? records.list({ homeId, actorId, kind: 'task' }).then(result => result.records) : [],
    hasExtra('calendar.view') ? records.list({ homeId, actorId, kind: 'event' }).then(result => result.records) : [],
    hasExtra('finance.view') ? rows(db.from('HomeBill').select(HOME_BILL_LIST).eq('home_id', homeId)
      .in('status', ['due', 'overdue']).order('due_date', { ascending: true }).limit(1)) : [],
    // Launch cut #10 (Mailbox): no unread-mail count while the mailbox is off. Home mail counts only for someone
    // who proved the address (utils/homeMailAccess MAIL_PROVEN_SOURCES, D1): never a claim or probation.
    isLaunchFeatureEnabled('mailbox') && has('mailbox.view') && access.occupancy?.verification_status === 'verified'
      && MAIL_PROVEN_SOURCES.includes(access.occupancy.verification_source)
      && !staleAffectsTrust(access.occupancy.verified_at) ? count(unreadMailQuery(homeId, actorId, nowISO)) : 0,
    has('members.manage') ? count(db.from('HomeGuestPass').select('id', { count: 'exact', head: true }).eq('home_id', homeId)
      .is('revoked_at', null).lte('start_at', nowISO).or(`end_at.is.null,end_at.gt.${nowISO}`)) : 0,
    packages ? count(packages.in('status', ['expected', 'in_transit', 'out_for_delivery'])) : 0,
    arriving ? count(arriving.or(`status.eq.out_for_delivery,and(status.in.(expected,in_transit),expected_at.gte.${startOfToday.toISOString()},expected_at.lte.${endOfToday.toISOString()})`)) : 0,
    issues ? count(issues.in('status', ['open', 'scheduled', 'in_progress'])) : 0,
    hasExtra('finance.view') ? count(db.from('HomeBill').select('id', { count: 'exact', head: true }).eq('home_id', homeId).in('status', ['due', 'overdue'])) : 0,
    documents ? count(documents) : 0,
    extras ? count(db.from('HomePet').select('id', { count: 'exact', head: true }).eq('home_id', homeId)) : 0,
    has('security.manage') ? rows(excludeHiddenHomeActivity(db.from('HomeAuditLog').select('*').eq('home_id', homeId)).order('created_at', { ascending: false }).limit(5)) : [],
  ]);
  const home = homeResult.data;
  if (!home) throw failure('HOME_NOT_FOUND', 404);
  if (home.id !== homeId) throw failure();
  if (home.location) home.location = parsePostGISPoint(home.location) || home.location;
  const deletion = await deleteRead;
  if (deletion.status === 'rejected') throw deletion.reason;
  home.can_delete_home = deletion.value.allowed;

  // Pending, future, ended and unknown-role rows are not active household members.
  const members = rawMembers.filter(member => currentOccupancy(member) && resolveHomeRole(member));
  // Members show by the name they show neighbors (a made-up username never stands in for it), with the handle and photo
  // they show neighbors (services/chatPeople.js: their Local Profile's, or the account's). Someone who removed their
  // Local Profile photo shows none, so the account photo doesn't stand in for it either. Names, handles and photos
  // come from one read of their accounts and Local Profiles.
  const [ownerRows, { names: memberNames, people: memberPeople }] = members.length ? await Promise.all([
    rows(db.from('HomeOwner').select('subject_id, owner_status, verification_tier')
      .eq('home_id', homeId).eq('subject_type', 'user').in('subject_id', members.map(member => member.user_id)).neq('owner_status', 'revoked')),
    // Whoever manages the members reads each one's whole name, as on the Members page (homeDetailService).
    loadChatPeopleAndNames(members.map(member => member.user_id), has('members.manage') ? { because: 'askingForAHome' } : {}).catch(() => { throw failure(); }),
  ]) : [[], { names: new Map(), people: new Map() }];
  // An unfinished or disputed claim to own the home is for its owners, and for the person whose claim it is.
  const owners = new Map(ownerRows.filter(owner => owner.owner_status === 'verified' || owner.subject_id === actorId
    || has('ownership.manage')).map(owner => [owner.subject_id, owner]));
  const enrichedMembers = members.map(member => {
    const owner = owners.get(member.user_id);
    const person = memberPeople.get(String(member.user_id));
    const user = member.user && { ...member.user, display_name: memberNames.get(String(member.user_id)) || 'Household member',
      ...(person && { handle: person.handle || member.user.username, avatar_url: person.avatarUrl || null,
        profile_picture_url: person.avatarUrl || null }) };
    return { user_id: member.user_id, role: member.role, role_base: member.role_base, is_active: member.is_active,
      access_end_at: homeAccessExpiresAt(member), user: serializeUserAsLocalIdentity(user, { asGiven: true }),
      display_role: ({ verified: 'owner', pending: 'pending_owner', disputed: 'disputed_owner' })[owner?.owner_status] || member.role,
      ownership_status: owner?.owner_status || null, verification_tier: owner?.verification_tier || null };
  });
  // Requested-but-failed health data must not become an absent/all-clear card.
  const healthScore = includeHealthScore && canReadHealthScore(access.permissions) ? await getHealthScore(homeId) : undefined;
  const current = await readAccess(homeId, actorId);
  if (fingerprint(current) !== fingerprint(access)
    || (current.occupancy && !currentOccupancy(current.occupancy))) throw failure('HOME_DASHBOARD_ACCESS_CHANGED');
  const upcomingEvents = events.filter(event => Date.parse(event.start_at) >= now.getTime())
    .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
  return {
    home, myAccess: { permissions: current.permissions, role_base: current.role_base, isOwner: current.isOwner },
    today: {
      next_events: upcomingEvents.filter(event => Date.parse(event.start_at) <= endOfToday.getTime()).slice(0, 3),
      tasks_due: tasks.filter(task => !['done', 'canceled'].includes(task.status) && task.due_at && Date.parse(task.due_at) <= endOfToday.getTime())
        .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at)).slice(0, 3),
      next_bill: bills[0] || null, unread_mail_count: unread, active_guest_passes: guestPasses, deliveries_arriving: arrivingPackages,
    },
    counts: { tasks_open: tasks.filter(task => ['open', 'in_progress'].includes(task.status)).length,
      issues_open: openIssues, bills_due: dueBills, packages_expected: expectedPackages, documents: documentCount,
      events_upcoming: upcomingEvents.length, members_active: members.length, pets: petCount },
    // Each row carries the same readable sentence as the Home activity timeline
    // (`description`), so the apps don't have to show audit codes.
    members: enrichedMembers, recent_activity: (await withoutClaimants(activity)).map((row) => ({ ...row, description: describeHomeActivity(row) })),
    ...(healthScore !== undefined && { health_score: healthScore }),
  };
}
function sendError(res, error) {
  const safe = error && Object.hasOwn(MESSAGES, error.code) ? error : failure();
  return res.status(safe.statusCode).json({ error: safe.message, code: safe.code });
}
module.exports = { read, readResource, readAuthority, withCurrentAccess, sendError, unreadMailQuery };
