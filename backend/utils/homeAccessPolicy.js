// Effective Home permission ceilings. Keep this contract aligned with
// home_effective_access in the additive database migration.
const ROLE_RANK = Object.freeze({
  service_provider: 5, guest: 10, restricted_member: 20, member: 30,
  lease_resident: 35, manager: 40, admin: 50, owner: 60,
});
const LEGACY_ROLES = Object.freeze({
  owner: 'owner', admin: 'admin', property_manager: 'manager', manager: 'manager',
  tenant: 'lease_resident', renter: 'lease_resident', lease_resident: 'lease_resident',
  roommate: 'member', family: 'member', member: 'member', caregiver: 'restricted_member',
  restricted_member: 'restricted_member', guest: 'guest', service_provider: 'service_provider',
});
// Roles whose verified access does not make someone a resident of the home:
// guest access (visitors; the airbnb_guest / cleaner_vendor presets) and
// service providers. Residency attestations (letters, passes) exclude them.
const NON_RESIDENT_ROLES = Object.freeze(new Set(['guest', 'service_provider']));
// Verified household access that is not address proof: household consent (an invitation or a reviewer's approval,
// F3b) and a claim (an instant claim at an address with no household, or an invitation from someone whose own
// access is a claim). Address-proof gates (letters, Real Rent, neighbor messages, mail) refuse both.
const UNPROVEN_SOURCES = Object.freeze(new Set(['household', 'claim']));
const OLD_TO_NEW_PERM = Object.freeze({
  can_manage_home: ['home.edit'], can_manage_finance: ['finance.manage'],
  can_manage_access: ['access.manage', 'members.manage'],
  can_manage_tasks: ['tasks.edit', 'tasks.manage'], can_view_sensitive: ['sensitive.view'],
  // Repairs and upkeep: whoever edits the home, and a manager, who has the repairs without the home's details.
  can_manage_maintenance: ['home.edit', 'maintenance.manage'],
});
const HOME_PERMISSIONS = Object.freeze([
  'home.view', 'home.edit', 'members.view', 'members.manage', 'access.view_wifi',
  'access.view_codes', 'access.manage', 'docs.view', 'docs.upload', 'docs.manage',
  'calendar.view', 'calendar.edit', 'calendar.manage', 'tasks.view', 'tasks.edit', 'tasks.manage',
  'maintenance.view', 'maintenance.edit', 'maintenance.manage', 'assets.view', 'assets.manage',
  'devices.view', 'devices.manage', 'vendors.view', 'vendors.manage', 'packages.view',
  'packages.edit', 'packages.manage', 'mailbox.view', 'mailbox.manage', 'finance.view',
  'finance.manage', 'sensitive.view', 'verification.manage', 'ownership.view',
  'ownership.manage', 'ownership.transfer', 'security.manage', 'dispute.view',
  'dispute.manage', 'quorum.vote', 'quorum.propose',
]);
const CHILD_PERMISSIONS = new Set([
  'home.view', 'members.view', 'tasks.view', 'calendar.view', 'docs.view', 'packages.view',
  'maintenance.view', 'assets.view', 'devices.view', 'vendors.view',
]);
const TEEN_PERMISSIONS = new Set([
  ...CHILD_PERMISSIONS, 'tasks.edit', 'calendar.edit', 'docs.upload', 'maintenance.edit', 'packages.edit',
]);

// Emergency information (shutoffs, contacts, medical and legal details) is a right of its own, worked out from the role.
// It isn't a database permission: `sensitive.view` also opens the tasks, documents and calendar entries marked
// "sensitive", which living somewhere doesn't. Everybody who lives in the home reads it, and whoever has
// `sensitive.view`; never somebody that right was taken from, a child, or a claim that stepped back for a proof. `agreed`:
// the agreed rows of the roles are in the database; before that only `sensitive.view` opens it.
const EMERGENCY_VIEW = 'emergency.view';
const EMERGENCY_ROLES = new Set(['owner', 'admin', 'manager', 'member', 'lease_resident']);
function seesEmergencyInfo({ role, age, permissions, refused = false, setAside = false, agreed = true }) {
  if (refused) return false;
  if (permissions.includes('sensitive.view')) return true;
  return agreed && !setAside && EMERGENCY_ROLES.has(role) && age !== 'child' && permissions.includes('home.view');
}

// What somebody keeps of their role until a person who lives there says yes to them: the home's overview and Tasks, never
// the names, documents or calendar of the household. It is for a claim that steps back for somebody who proved the address
// (homePermissions claimSetAside), and for somebody who proved it themselves and whom nobody at home answered
// (newcomerUnanswered). Keep it aligned with home_effective_access in SQL. The other roles keep their defaults.
const SET_ASIDE_ROLES = new Set(['admin', 'manager', 'lease_resident', 'member']);
const SET_ASIDE_PERMISSIONS = new Set(['home.view', 'tasks.view', 'tasks.edit', 'ownership.view', 'dispute.view', 'quorum.vote', 'quorum.propose']);
const stepsAside = role => SET_ASIDE_ROLES.has(role);
const claimKeeps = (role, permission) => !stepsAside(role) || SET_ASIDE_PERMISSIONS.has(permission);

/** A permission list as the database knows it (home_effective_access), for comparing the two readings. */
const permissionsKey = permissions => JSON.stringify(permissions.filter(permission => permission !== EMERGENCY_VIEW).sort());

function resolveHomeRole(occupancy) {
  if (!occupancy) return null;
  if (occupancy.role_base != null) {
    return Object.hasOwn(ROLE_RANK, occupancy.role_base) ? occupancy.role_base : null;
  }
  return Object.hasOwn(LEGACY_ROLES, occupancy.role) ? LEGACY_ROLES[occupancy.role] : null;
}

// Whether somebody's place at a home counts now: active, begun and not ended, by each date it carries. CURRENT_COLUMNS are
// the HomeOccupancy columns it reads.
const CURRENT_COLUMNS = 'is_active, start_at, end_at, access_start_at, access_end_at';
function currentOccupancy(occupancy, now = Date.now()) {
  if (occupancy?.is_active !== true) return false;
  for (const column of ['start_at', 'access_start_at']) {
    if (occupancy[column] == null) continue;
    const time = new Date(occupancy[column]).getTime();
    if (!Number.isFinite(time) || time > now) return false;
  }
  for (const column of ['end_at', 'access_end_at']) {
    if (occupancy[column] == null) continue;
    const time = new Date(occupancy[column]).getTime();
    if (!Number.isFinite(time) || time <= now) return false;
  }
  return true;
}

// A household place somebody can call their own: confirmed (never a request that waits, which anyone can send for any
// address, nor probation, which is provisional without proof), current, and as somebody who lives there, not a guest or a
// service provider. Plans hosts at "My place" by it. LIVES_IN_COLUMNS are the HomeOccupancy columns it reads.
const TRUSTED_STATUSES = Object.freeze(new Set(['verified', 'provisional', 'provisional_bootstrap']));
const LIVES_IN_COLUMNS = 'role, role_base, is_active, verification_status, verification_source, start_at, end_at, access_start_at, access_end_at';
function livesIn(occupancy) {
  const role = resolveHomeRole(occupancy);
  return Boolean(role) && !NON_RESIDENT_ROLES.has(role) && TRUSTED_STATUSES.has(occupancy.verification_status)
    && occupancy.verification_source !== 'probation' && currentOccupancy(occupancy);
}

// Project the same saved end boundaries used by currentOccupancy so mounted
// clients can retire already-loaded content without waiting for another read.
function homeAccessExpiresAt(occupancy) {
  const ends = [occupancy?.end_at, occupancy?.access_end_at]
    .filter(value => value != null).map(value => new Date(value).getTime());
  if (ends.some(value => !Number.isFinite(value))) throw new Error('Invalid Home access expiry');
  return ends.length ? new Date(Math.min(...ends)).toISOString() : null;
}

function ageAllows(age, permission) {
  if (!HOME_PERMISSIONS.includes(permission)) return false;
  if (age == null || age === 'adult') return true;
  if (age === 'child') return CHILD_PERMISSIONS.has(permission);
  if (age === 'teen') return TEEN_PERMISSIONS.has(permission);
  return false;
}

function effectiveRole(role, age) {
  const ceiling = age === 'child' ? 'restricted_member' : age === 'teen' ? 'member' : role;
  return (ROLE_RANK[role] || 0) > (ROLE_RANK[ceiling] || 0) ? ceiling : role;
}

/** A membership row as an answer may carry it: what VERIFY2 keeps on it (verify_checks) is the server's own. Changes the row given. */
function withoutVerifyChecks(row) {
  if (row && typeof row === 'object') delete row.verify_checks;
  return row;
}

/**
 * For a HomeOccupancy read of who belongs to a home now: `.or(notEndedYet())` beside `is_active`. Access can end on a day
 * (given with an invitation or a lease, or set by whoever manages the members), and the row stays active after it.
 */
const notEndedYet = () => `access_end_at.is.null,access_end_at.gt.${new Date().toISOString()}`;

module.exports = {
  notEndedYet,
  withoutVerifyChecks, ROLE_RANK, OLD_TO_NEW_PERM, HOME_PERMISSIONS, EMERGENCY_VIEW, seesEmergencyInfo, claimKeeps, stepsAside, permissionsKey, resolveHomeRole,
  currentOccupancy, CURRENT_COLUMNS, homeAccessExpiresAt, ageAllows, effectiveRole, NON_RESIDENT_ROLES, UNPROVEN_SOURCES,
  livesIn, LIVES_IN_COLUMNS };
