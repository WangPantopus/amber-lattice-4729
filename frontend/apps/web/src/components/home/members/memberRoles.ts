// Who may change whom in a household, as the server decides it (mutate_home_member, home_role_rank). Owners change
// through the ownership flow, and anybody else manages only people below their own role.

export const ROLE_RANK: Record<string, number> = {
  service_provider: 5, guest: 10, restricted_member: 20, member: 30, lease_resident: 35, manager: 40, admin: 50, owner: 60,
};

/** Roles "Change role" can give. */
const ASSIGNABLE_ROLES = ['admin', 'manager', 'lease_resident', 'member', 'restricted_member', 'guest'];

export interface RoleActor {
  isOwner?: boolean;
  role_base?: string | null;
  effective_role_base?: string | null;
  occupancy?: { id?: string } | null;
}
export interface RoleTarget { id?: string; role?: string | null; role_base?: string | null }

const rankOf = (role?: string | null) => ROLE_RANK[role || ''] || 0;
const actorRank = (actor: RoleActor) => (actor.isOwner === true ? ROLE_RANK.owner : rankOf(actor.effective_role_base || actor.role_base));

/** Whether this person's role is above the member's. */
function outranksMember(actor: RoleActor | null | undefined, member: RoleTarget): boolean {
  const current = member.role_base || member.role;
  if (!actor || current === 'owner') return false;
  return actor.isOwner === true || rankOf(current) < actorRank(actor);
}

/**
 * Whether "Remove" can lead anywhere: nobody but an owner removes somebody with their own role or a higher one. Whoever
 * added the home may also remove tenants and members (home_member_rank_ceiling), which only the server knows, so those
 * always show it.
 */
export function mayRemoveMember(actor: RoleActor | null | undefined, member: RoleTarget): boolean {
  const current = member.role_base || member.role;
  if (!actor || current === 'owner') return false;
  return actor.isOwner === true || member.id === actor.occupancy?.id
    || rankOf(current) < Math.max(actorRank(actor), ROLE_RANK.lease_resident + 1);
}

/** The roles this person may give this member. */
export function assignableRolesFor(actor: RoleActor | null | undefined, member: RoleTarget): string[] {
  if (!actor || (member.id && member.id === actor.occupancy?.id) || !outranksMember(actor, member)) return [];
  const current = member.role_base || member.role;
  return ASSIGNABLE_ROLES.filter((role) => role !== current && (actor.isOwner === true || ROLE_RANK[role] < actorRank(actor)));
}
