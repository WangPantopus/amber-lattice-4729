@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.homes.members

import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.ui.theme.PantopusIcon

/**
 * Which roles the current viewer may assign to a given member.
 *
 * Mirrors the backend's rank model exactly so the picker never offers
 * something the server will 403:
 *
 *  - `ROLE_RANK` (`backend/utils/homePermissions.js:31`)
 *      guest 10 · restricted_member 20 · member 30 · manager 40 ·
 *      admin 50 · owner 60
 *  - `assertCanMutateTarget` (`backend/utils/homePermissions.js:282`)
 *      – only an owner may modify another owner
 *      – an owner may mutate anyone
 *      – a non-owner may not touch a target of equal or higher rank
 *  - `POST /:id/members/:userId/role` (`backend/routes/homeIam.js:212`)
 *      – requires `members.manage`
 *      – nobody may promote to `owner` or re-role an owner here
 *        (`mutate_home_member` → OWNERSHIP_OR_SELF_ROLE_CHANGE_FORBIDDEN; ownership changes via Owners/Transfer)
 *      – an owner may not demote themselves (transfer instead)
 *      – the new role must itself pass `assertCanMutateTarget`
 *
 * Narrower than [MemberRole]: a service provider isn't made one here.
 */
enum class HomeAssignableRole(
    /** Wire value sent in the `role_base` field. */
    val wire: String,
    /** Rank from `backend/utils/homePermissions.js:31`. */
    val rank: Int,
    /** Short description shown under the label in the picker; the bills and the calendar only where the app has them. */
    val summary: String,
) {
    Owner(wire = "owner", rank = 60, summary = "Full control, including deleting the home."),
    Admin(
        wire = "admin",
        rank = 50,
        summary =
            withExtras(
                "Everything except ownership: settings, members, door codes, repairs, bills.",
                "Everything except ownership: settings, members, door codes, repairs.",
            ),
    ),
    Manager(
        wire = "manager",
        rank = 40,
        summary =
            withExtras(
                "Repairs, bills and the calendar, and what a member sees.",
                "Repairs, and what a member sees.",
            ),
    ),

    /** Somebody who rents the home from its owner: without the household's documents. */
    LeaseResident(
        wire = "lease_resident",
        rank = 35,
        summary =
            withExtras(
                "Rents the home. Tasks. Sees members, Wi-Fi, the calendar, packages and emergency info, not documents.",
                "Rents the home. Tasks. Sees members, Wi-Fi and emergency info, not documents.",
            ),
    ),
    Member(
        wire = "member",
        rank = 30,
        summary =
            withExtras(
                "Tasks. Sees members, documents, emergency info and the calendar.",
                "Tasks. Sees members, documents and emergency info.",
            ),
    ),
    RestrictedMember(
        wire = "restricted_member",
        rank = 20,
        summary = "Limited view — no finance or sensitive info.",
    ),
    Guest(wire = "guest", rank = 10, summary = "Short-term, time-boxed access only."),
    ;

    /** The chip vocabulary shared with the roster rows. */
    val displayRole: MemberRole
        get() = MemberRole.parse(wire)

    /** Beside "Member" the word "Resident" alone doesn't say what sets the two apart. */
    val label: String
        get() = if (this == LeaseResident) "Resident (tenant)" else displayRole.label

    val icon: PantopusIcon
        get() = displayRole.icon

    companion object {
        /**
         * Parse a wire `role_base`. Unknown values (e.g. `service_provider`)
         * return null — they exist as occupancy roles but can't be assigned.
         */
        fun parse(raw: String?): HomeAssignableRole? {
            if (raw.isNullOrEmpty()) return null
            val lower = raw.lowercase()
            return entries.firstOrNull { it.wire == lower }
        }
    }
}

/** Launch cut #7 (Household extras): bills and the calendar are named only where the app shows them. */
private fun withExtras(
    all: String,
    launch: String,
): String = if (LaunchFeatures.householdExtras) all else launch

/**
 * The answer to "Invited as tenant or roommate. Which is it?"
 * (`OccupantDto.roleQuestion`): a role given on Members, the member's
 * again for a roommate. The words are the website's.
 */
enum class TenantOrRoommate(
    val role: HomeAssignableRole,
    val title: String,
    val confirm: String,
) {
    Roommate(HomeAssignableRole.Member, "Roommate", "Yes, a roommate"),
    Tenant(HomeAssignableRole.LeaseResident, "Tenant", "Yes, a tenant"),
    ;

    fun body(name: String): String =
        when (this) {
            Roommate -> "Does $name share this home with the household? They can then also open the documents marked for members."
            Tenant ->
                "Does $name rent this home? They become a resident: tasks, who lives here, the Wi-Fi and the emergency " +
                    "information, without the documents."
        }

    companion object {
        const val QUESTION = "Invited as tenant or roommate. Which is it? Until you say so, the documents stay closed to them."
    }
}

/** Pure rank rules, shared by the view-model and its tests. */
object HomeRoleAssignment {
    /**
     * Rank of an arbitrary wire role — non-`ROLE_RANK` strings score 0,
     * exactly like `getRoleRank`'s `|| 0` fallback.
     */
    fun rankOf(rawRole: String?): Int = HomeAssignableRole.parse(rawRole)?.rank ?: 0

    /**
     * `assertCanMutateTarget(actor, target)` — may the actor act on this
     * member at all (role change or removal)?
     */
    fun canMutate(
        actorRole: String?,
        targetRole: String?,
    ): Boolean {
        val actor = actorRole?.lowercase()
        val target = targetRole?.lowercase()
        if (target == "owner" && actor != "owner") return false
        if (actor == "owner") return true
        return rankOf(target) < rankOf(actor)
    }

    /**
     * Roles the actor may assign to [targetRole], minus the role the
     * member already holds. Empty when the actor may not touch this
     * member at all.
     *
     * @param actorRole viewer's `role_base` from `GET /:id/me`.
     * @param actorIsOwner viewer's `is_owner` from the same payload — the
     *   backend treats a verified owner as owner-ranked even when the
     *   occupancy row still says something else.
     * @param targetRole the member's current `role`.
     * @param isSelf whether the row is the viewer themselves.
     */
    fun assignableRoles(
        actorRole: String?,
        actorIsOwner: Boolean,
        targetRole: String?,
        isSelf: Boolean,
    ): List<HomeAssignableRole> {
        // Self-service: an owner can't demote themselves (the backend
        // rejects it with "Transfer ownership instead"). Nobody else has
        // a reason to re-role themselves from this screen.
        if (isSelf) return emptyList()

        val effectiveActor = if (actorIsOwner) "owner" else actorRole?.lowercase()
        val isOwnerActor = effectiveActor == "owner"
        if (!canMutate(actorRole = effectiveActor, targetRole = targetRole)) return emptyList()
        // The server refuses any role change for an owner (OWNERSHIP_OR_SELF_ROLE_CHANGE_FORBIDDEN): ownership changes
        // through Owners and Transfer, so Change role offers nothing for one.
        if (targetRole?.lowercase() == "owner") return emptyList()

        val current = HomeAssignableRole.parse(targetRole)
        return HomeAssignableRole.entries.filter { candidate ->
            when {
                candidate == current -> false
                // Never offered: the server refuses promotion to owner here; ownership changes through Owners and Transfer.
                candidate == HomeAssignableRole.Owner -> false
                isOwnerActor -> true
                // Non-owner: the assigned role must sit strictly below them.
                else -> candidate.rank < rankOf(effectiveActor)
            }
        }
    }
}
