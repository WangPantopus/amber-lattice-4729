//
//  HomeRoleAssignment.swift
//  Pantopus
//
//  Which roles the current viewer may assign to a given member.
//
//  Mirrors the backend's rank model exactly so the picker never offers
//  something the server will 403:
//
//    • `ROLE_RANK` (`backend/utils/homePermissions.js:31`)
//        guest 10 · restricted_member 20 · member 30 · manager 40 ·
//        admin 50 · owner 60
//    • `assertCanMutateTarget` (`backend/utils/homePermissions.js:282`)
//        – only an owner may modify another owner
//        – an owner may mutate anyone
//        – a non-owner may not touch a target of equal or higher rank
//    • `POST /:id/members/:userId/role` (`backend/routes/homeIam.js:212`)
//        – requires `members.manage`
//        – nobody may promote to `owner` or re-role an owner here
//          (`mutate_home_member` → OWNERSHIP_OR_SELF_ROLE_CHANGE_FORBIDDEN; ownership changes via Owners/Transfer)
//        – an owner may not demote themselves (transfer instead)
//        – the new role must itself pass `assertCanMutateTarget`
//

import Foundation

/// A role the backend accepts in the `role_base` field of the change-role
/// body. Narrower than `MemberRole`: a service provider isn't made one here.
public enum HomeAssignableRole: String, CaseIterable, Sendable, Hashable {
    case owner
    case admin
    case manager
    /// Somebody who rents the home from its owner: without the household's documents.
    case leaseResident = "lease_resident"
    case member
    case restrictedMember = "restricted_member"
    case guest

    /// Rank from `backend/utils/homePermissions.js:31`.
    public var rank: Int {
        switch self {
        case .guest: 10
        case .restrictedMember: 20
        case .member: 30
        case .leaseResident: 35
        case .manager: 40
        case .admin: 50
        case .owner: 60
        }
    }

    /// The chip vocabulary shared with the roster rows.
    public var displayRole: MemberRole {
        MemberRole.parse(rawValue)
    }

    /// Beside "Member" the word "Resident" alone doesn't say what sets the two apart.
    public var label: String {
        self == .leaseResident ? "Resident (tenant)" : displayRole.label
    }

    public var icon: PantopusIcon {
        displayRole.icon
    }

    /// Short description shown under the label in the picker. Bills and the calendar are named only where the app shows
    /// them (launch cut #7, Household extras).
    public var summary: String {
        let extras = LaunchFeatures.householdExtras
        return switch self {
        case .owner: "Full control, including deleting the home."
        case .admin: "Everything except ownership: settings, members, door codes, repairs\(extras ? ", bills" : "")."
        case .manager: extras ? "Repairs, bills and the calendar, and what a member sees." : "Repairs, and what a member sees."
        case .leaseResident:
            "Rents the home. Tasks. Sees members, Wi-Fi\(extras ? ", the calendar, packages" : "") and emergency info, not documents."
        case .member: "Tasks. Sees members, documents\(extras ? ", emergency info and the calendar" : " and emergency info")."
        case .restrictedMember: "Limited view — no finance or sensitive info."
        case .guest: "Short-term, time-boxed access only."
        }
    }

    /// Parse a wire `role_base`. Unknown values (e.g. `service_provider`)
    /// return `nil` — they exist as occupancy roles but can't be assigned.
    public static func parse(_ raw: String?) -> HomeAssignableRole? {
        guard let raw, !raw.isEmpty else { return nil }
        return HomeAssignableRole(rawValue: raw.lowercased())
    }
}

/// The answer to "Invited as tenant or roommate. Which is it?" (`OccupantDTO.roleQuestion`): a role given on Members, the
/// member's again for a roommate. The words are the website's.
struct TenantOrRoommateAnswer: Equatable {
    let userId: String
    let name: String
    let isTenant: Bool

    static let question = "Invited as tenant or roommate. Which is it? Until you say so, the documents stay closed to them."

    var role: HomeAssignableRole {
        isTenant ? .leaseResident : .member
    }

    var title: String {
        isTenant ? "Tenant" : "Roommate"
    }

    var body: String {
        isTenant
            ? "Does \(name) rent this home? They become a resident: tasks, who lives here, the Wi-Fi and the emergency information, "
            + "without the documents."
            : "Does \(name) share this home with the household? They can then also open the documents marked for members."
    }

    var confirm: String {
        isTenant ? "Yes, a tenant" : "Yes, a roommate"
    }
}

/// Pure rank rules, shared by the view-model and its tests.
public enum HomeRoleAssignment {
    /// Rank of an arbitrary wire role — non-`ROLE_RANK` strings score 0,
    /// exactly like `getRoleRank`'s `|| 0` fallback.
    public static func rank(of rawRole: String?) -> Int {
        HomeAssignableRole.parse(rawRole)?.rank ?? 0
    }

    /// `assertCanMutateTarget(actor, target)` — can the actor act on this
    /// member at all (role change or removal)?
    public static func canMutate(actorRole: String?, targetRole: String?) -> Bool {
        let actor = actorRole?.lowercased()
        let target = targetRole?.lowercased()
        if target == "owner", actor != "owner" { return false }
        if actor == "owner" { return true }
        return rank(of: target) < rank(of: actor)
    }

    /// Roles the actor may assign to `targetRole`, minus the role the
    /// member already holds. Returns `[]` when the actor may not touch
    /// this member at all.
    ///
    /// - Parameters:
    ///   - actorRole: viewer's `role_base` from `GET /:id/me`.
    ///   - actorIsOwner: viewer's `is_owner` from the same payload — the
    ///     backend treats a verified owner as owner-ranked even when the
    ///     occupancy row still says something else.
    ///   - targetRole: the member's current `role`.
    ///   - isSelf: whether the member row is the viewer themselves.
    public static func assignableRoles(
        actorRole: String?,
        actorIsOwner: Bool,
        targetRole: String?,
        isSelf: Bool
    ) -> [HomeAssignableRole] {
        let effectiveActor = actorIsOwner ? "owner" : actorRole?.lowercased()
        let isOwnerActor = effectiveActor == "owner"

        // Self-service: an owner can't demote themselves (the backend
        // rejects it with "Transfer ownership instead"). Nobody else has
        // a reason to re-role themselves from this screen.
        if isSelf { return [] }

        guard canMutate(actorRole: effectiveActor, targetRole: targetRole) else { return [] }
        // The server refuses any role change for an owner (OWNERSHIP_OR_SELF_ROLE_CHANGE_FORBIDDEN): ownership changes
        // through Owners and Transfer, so Change role offers nothing for one.
        if targetRole?.lowercased() == "owner" { return [] }

        let current = HomeAssignableRole.parse(targetRole)
        return HomeAssignableRole.allCases.filter { candidate in
            if candidate == current { return false }
            // Never offered: the server refuses promotion to owner here; ownership changes through Owners and Transfer.
            if candidate == .owner { return false }
            if isOwnerActor { return true }
            // Non-owner: the assigned role must sit strictly below them.
            return candidate.rank < rank(of: effectiveActor)
        }
    }
}
