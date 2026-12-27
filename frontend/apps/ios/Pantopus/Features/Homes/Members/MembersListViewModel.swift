// Per-Home member roster and invitation management. Members/Guests use current
// occupants; managers use the current-session sender invitation list so expired
// pending invitations remain withdrawable. Pending identities wrap fully above
// explicit Resend/Withdraw review actions. Access requests and audit are separate
// best-effort reads. Only the newest fetch in the opening session may publish.
// Opening removal recovery or starting a fresh read retires cached membership
// and authority; tab changes cannot restore an unconfirmed roster.

import Foundation
import Observation
import SwiftUI

// swiftlint:disable type_body_length file_length

/// Stable tab identifiers — exposed for tests + the view layer.
public enum MembersTab {
    public static let members = "members"
    public static let guests = "guests"
    public static let pending = "pending"
    /// Household-access requests raised via the claim flow's "ask a
    /// verified owner" path. Only rendered for viewers who can review
    /// them (`GET /api/homes/:id/me` → `is_owner` or `members.manage`).
    public static let requests = "requests"
    /// Who did what to the household — `GET /api/homes/:id/audit-log`
    /// (`backend/routes/homeIam.js:602`). Same `members.manage` gate as
    /// the Requests queue.
    public static let audit = "audit"
}

/// A member row the viewer may act on, plus the roles the backend will
/// actually let them assign to that member.
public struct MemberActionTarget: Sendable, Equatable, Identifiable {
    public let userId: String
    public let name: String
    public let currentRole: String?
    public let assignableRoles: [HomeAssignableRole]
    public let canRemove: Bool
    /// "Yes, they live here": the viewer proved the address and this member's
    /// claim is stepping back for it (`claim_review.can_confirm`).
    public let canConfirmClaim: Bool
    /// "Moved out?": the viewer proved the address and can tell Pantopus this
    /// member left (`GET /:id/moved-out-reports` → `can_report`).
    public let canReportMovedOut: Bool

    public var id: String {
        userId
    }

    public init(
        userId: String,
        name: String,
        currentRole: String?,
        assignableRoles: [HomeAssignableRole],
        canRemove: Bool,
        canConfirmClaim: Bool = false,
        canReportMovedOut: Bool = false
    ) {
        self.userId = userId
        self.name = name
        self.currentRole = currentRole
        self.assignableRoles = assignableRoles
        self.canRemove = canRemove
        self.canConfirmClaim = canConfirmClaim
        self.canReportMovedOut = canReportMovedOut
    }
}

/// Outbound event the host view reacts to (sheet presentation, alerts).
enum MembersListEvent: Equatable {
    case openResidencyReview
    case openInvite
    case openInvitationSender(HomeInvitationSenderTarget)
    case openMemberRemoval(HomeMemberRemovalTarget)
    /// A13.1 — open the Add Guest form (issue a short-term guest pass).
    /// Fired from the Guests tab's FAB + empty-state CTA.
    case openAddGuest
    /// Row kebab — the view presents an action sheet with "Change role"
    /// and "Remove from home" depending on what the target allows.
    case openMemberActions(MemberActionTarget)
    case confirmRemove(userId: String, name: String)
    /// Requests tab — "Invite" mints a personal invitation server-side.
    case confirmApproveRequest(requestId: String, name: String)
    /// Requests tab — "Decline" rejects the access request.
    case confirmDeclineRequest(requestId: String, name: String, identity: String)
    /// A member's (or requester's) row — their profile.
    case openProfile(userId: String)
}

/// `@Observable` data source for the Members per-home screen.
@Observable
@MainActor
public final class MembersListViewModel: ListOfRowsDataSource {
    // MARK: - Public state

    public let title = "Members"

    public var topBarAction: TopBarAction? {
        guard canManageMembers else { return nil }
        return TopBarAction(icon: .gavel, accessibilityLabel: "Review residency claims") { @Sendable [weak self] in
            Task { @MainActor in self?.pendingEvent = .openResidencyReview }
        }
    }

    public var tabs: [ListOfRowsTab] {
        var out = [
            ListOfRowsTab(
                id: MembersTab.members,
                label: "Members",
                count: isCurrent && loadedOnce && fetchError == nil ? members.count : nil
            ),
            ListOfRowsTab(id: MembersTab.guests, label: "Guests", count: isCurrent && loadedOnce && fetchError == nil ? guests.count : nil)
        ]
        // Invitations on their way are for whoever may send them; the tab stays while the rights aren't known.
        if access?.canManageMembers != false {
            out.append(
                ListOfRowsTab(
                    id: MembersTab.pending,
                    label: "Pending",
                    count: isCurrent && invitationsConfirmed && fetchError == nil ? pending.count : nil
                )
            )
        }
        if canManageMembers {
            out.append(
                ListOfRowsTab(
                    id: MembersTab.requests,
                    label: "Requests",
                    count: residencyClaims.map { $0.count + accessRequests.count }
                )
            )
            out.append(
                ListOfRowsTab(
                    id: MembersTab.audit,
                    label: "Audit Log",
                    count: auditEntries.count
                )
            )
        }
        return out
    }

    public var selectedTab: String = MembersTab.members {
        didSet {
            guard oldValue != selectedTab else { return }
            applyState()
        }
    }

    public var fab: FABAction? {
        guard canManageMembers else { return nil }
        // 52pt secondary-create — this is a sub-screen of the Home
        // dashboard, so the canonical create lives on the parent and
        // this FAB carries the secondary tint. Home-green per the
        // home-pillar identity (Bills / Maintenance use the same).
        //
        // A13.1 — the FAB is contextual: on the Guests tab it issues a
        // guest pass; on Members / Pending it invites a member. The
        // Requests and Audit Log tabs are read/review queues — no create
        // affordance.
        if selectedTab == MembersTab.requests || selectedTab == MembersTab.audit { return nil }
        if selectedTab == MembersTab.guests {
            return FABAction(
                icon: .userPlus,
                accessibilityLabel: "Add guest",
                variant: .secondaryCreate,
                tint: .home
            ) { @Sendable [weak self] in
                Task { @MainActor in self?.pendingEvent = .openAddGuest }
            }
        }
        return FABAction(
            icon: .userPlus,
            accessibilityLabel: "Invite member",
            variant: .secondaryCreate,
            tint: .home
        ) { @Sendable [weak self] in
            Task { @MainActor in self?.pendingEvent = .openInvite }
        }
    }

    public private(set) var state: ListOfRowsState = .loading

    /// Event the host view reacts to. Set by FAB / row handlers; cleared
    /// by the view after dispatching.
    var pendingEvent: MembersListEvent?

    /// Surfaced by the view as an alert when a mutation fails (403 rank
    /// enforcement, network, …).
    public var actionError: String?
    /// The answer somebody chose on a row, until they confirm it.
    var tenantOrRoommate: TenantOrRoommateAnswer?

    /// Request id whose approve/decline is in flight — the view disables
    /// its buttons while set.
    public private(set) var busyRequestId: String?

    /// Whether the viewer may manage the roster (role changes, remove,
    /// and the Requests review queue). Mirrors the backend's
    /// `canReviewHouseholdAccessRequests` (`backend/routes/home.js:219`).
    public var canManageMembers: Bool {
        isCurrent && (access?.canManageMembers ?? false)
    }

    /// The server refused this viewer the member list (403) on its latest answer. The
    /// invitation entry is then an action they can't take; removal recovery stays, since it
    /// also covers the viewer's own leave. A refresh keeps it until a new answer arrives.
    public private(set) var memberListRefused = false

    /// An open report that the viewer moved out. They keep their access while Pantopus looks into it.
    public var movedOutAboutYou: MovedOutReportsDTO.AboutYou? {
        isCurrent ? movedOut?.aboutYou : nil
    }

    /// True while the viewer's "I still live here" is being saved.
    public private(set) var isAnsweringMovedOut = false

    /// A short confirmation ("Thanks. Pantopus will look into it and tell you.").
    public var toast: ToastMessage?

    // MARK: - Dependencies

    private let homeId: String
    private let api: APIClient
    private let now: @Sendable () -> Date
    private let calendar: Calendar
    private let timeZone: TimeZone
    private let currentUserId: String?
    private let session: HomeClaimSessionScope
    private let senderInvitations: (String, APIClient) async throws -> [PendingInviteDTO]
    private let residencyRequests: (String, APIClient) async throws -> [HomeResidencyQueueClaim]

    private var occupants: [OccupantDTO] = []
    /// The person each row is about, kept once read: a profile open beside the list stays while the list is read again.
    @ObservationIgnored private var rowProfiles: [String: String] = [:]
    private var pendingInvites: [PendingInviteDTO] = []
    private var accessRequests: [HouseholdAccessRequestDTO] = []
    /// People who added this address and said they live here. Nil when that list couldn't be read.
    private var residencyClaims: [HomeResidencyQueueClaim]? = []
    private var auditEntries: [HomeAuditEntryDTO] = []
    private var access: HomeAccessDTO?
    /// "This person moved out": a report about the viewer, and the members they reported or could.
    private var movedOut: MovedOutReportsDTO?
    private var loadedOnce = false
    private var fetchGeneration = 0
    private var isFetching = false
    private var fetchError: String?
    private var invitationsConfirmed = false

    init(
        homeId: String,
        api: APIClient = .shared,
        now: @escaping @Sendable () -> Date = { Date() },
        calendar: Calendar = .current,
        timeZone: TimeZone = .current,
        currentUserId: String? = nil,
        senderInvitations: ((String, APIClient) async throws -> [PendingInviteDTO])? = nil,
        residencyRequests: ((String, APIClient) async throws -> [HomeResidencyQueueClaim])? = nil,
        sessionIdentity: (() -> String?)? = nil
    ) {
        self.homeId = homeId
        self.api = api
        self.now = now
        self.calendar = calendar
        self.timeZone = timeZone
        // Resolved in the body, not as a default argument: a `@MainActor`
        // default expression on a `@MainActor` view-model init trips a
        // compiler crash on the Xcode 16.4 / Swift 6.1.2 toolchain CI uses.
        self.currentUserId = currentUserId ?? Self.signedInUserId()
        self.senderInvitations = senderInvitations ?? HomeInvitationSenderListLoader.load
        self.residencyRequests = residencyRequests ?? HomeResidencyQueuePage.waiting
        session = HomeClaimSessionScope(api: api, identity: sessionIdentity)
    }

    /// Session user id, used to keep the always-allowed self-leave path
    /// available even to members who can't manage anyone else.
    static func signedInUserId() -> String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    // MARK: - ListOfRowsDataSource

    public func load() async {
        if isFetching || (loadedOnce && fetchError == nil && (selectedTab != MembersTab.pending || invitationsConfirmed)) { return }
        state = .loading
        await fetch()
    }

    public func refresh() async {
        // A fetch shows loading rows, which replaces the list whose
        // pull-to-refresh started it, and SwiftUI then cancels that refresh.
        // Finish the read outside the gesture so the list comes back.
        await Task { await fetch() }.value
    }

    public func loadMoreIfNeeded() async {
        // Backend doesn't paginate /occupants.
    }

    // MARK: - Mutations

    /// Fold a freshly-created invite into the Pending bucket so the
    /// user sees the new row without waiting for a refetch.
    public func handleInvited(_ invitation: InvitationDTO) {
        let invite = PendingInviteDTO(
            id: invitation.id,
            userId: invitation.inviteeUserId,
            role: invitation.proposedRole,
            email: invitation.inviteeEmail,
            name: invitation.inviteeEmail ?? "Invited user",
            invitedBy: nil,
            createdAt: invitation.createdAt
        )
        pendingInvites.insert(invite, at: 0)
        applyState()
    }

    /// Whether this member is the person signed in.
    func isSignedInPerson(_ userId: String) -> Bool {
        currentUserId != nil && userId == currentUserId
    }

    /// Opens a fresh reviewed command for another member or self leave.
    /// No membership write occurs until that protected review is confirmed.
    public func remove(userId: String) async {
        guard isCurrent, loadedOnce, fetchError == nil, let occupant = occupants.first(where: { $0.userId == userId }),
              actionTarget(for: occupant, name: Self.displayName(for: occupant)).canRemove else { return }
        pendingEvent = .openMemberRemoval(.init(homeId: homeId, userId: userId))
    }

    /// `POST /api/homes/:id/members/:userId/confirm-claim` — "Yes, they live
    /// here" (`backend/routes/homeIam.js:314`). The roster refetches so the row
    /// shows the confirmation; the server's message shows on failure.
    public func confirmClaim(userId: String) async {
        guard isCurrent, loadedOnce, fetchError == nil, let occupant = occupants.first(where: { $0.userId == userId }),
              actionTarget(for: occupant, name: Self.displayName(for: occupant)).canConfirmClaim else { return }
        actionError = nil
        do {
            let _: ConfirmClaimMemberResponse = try await api.request(
                HomeAdminEndpoints.confirmClaimMember(homeId: homeId, userId: userId)
            )
            ScreenStore.store(for: api).markStale(topics: [ScreenTopic.home(homeId)])
            await fetch()
        } catch {
            actionError = (error as? APIError)?.errorDescription
                ?? "Could not confirm this member"
        }
    }

    /// `POST /api/homes/:id/moved-out-reports` — tells Pantopus that a member moved out
    /// (`backend/routes/homeOwnership.js:1770`). Nobody's access changes: the person is asked, and Pantopus decides.
    public func reportMovedOut(userId: String) async {
        guard isCurrent, loadedOnce, fetchError == nil, movedOut?.canReport.contains(userId) == true else { return }
        actionError = nil
        do {
            let _: MovedOutReportResponse = try await api.request(HomeAdminEndpoints.reportMovedOut(homeId: homeId, userId: userId))
            guard isCurrent else { return }
            toast = ToastMessage(text: "Thanks. Pantopus will look into it and tell you.", kind: .success)
            await loadMovedOut(fetchGeneration)
        } catch {
            actionError = (error as? APIError)?.errorDescription ?? "That wasn’t sent. Please try again."
        }
    }

    /// "I still live here": the viewer answers the report about them. Pantopus reads it with the report.
    public func answerStillHere() async {
        guard let report = movedOutAboutYou, !report.answered, !isAnsweringMovedOut else { return }
        isAnsweringMovedOut = true
        actionError = nil
        defer { isAnsweringMovedOut = false }
        do {
            let _: MovedOutAnswerResponse = try await api.request(
                HomeAdminEndpoints.answerMovedOutReport(homeId: homeId, reportId: report.id)
            )
            guard isCurrent else { return }
            toast = ToastMessage(text: "Thanks. Pantopus will see that you still live here.", kind: .success)
            await loadMovedOut(fetchGeneration)
        } catch {
            actionError = (error as? APIError)?.errorDescription ?? "Your answer wasn’t saved. Please try again."
        }
    }

    /// The question before a report is sent (the web Members page's words).
    static func movedOutPrompt(name: String) -> (title: String, message: String) {
        guard name != unnamedMember else {
            return (
                "Did this member move out?",
                "We’ll tell Pantopus that they don’t live here any more. They keep access until Pantopus decides, "
                    + "and are asked whether they still live here. They aren’t told who said so."
            )
        }
        return (
            "Did \(name) move out?",
            "We’ll tell Pantopus that \(name) doesn’t live here any more. \(name) keeps access until Pantopus decides, "
                + "and is asked whether they still live here. They aren’t told who said so."
        )
    }

    /// Withdrawal is an explicit invitation command. It never removes membership.
    public func cancelInvite(inviteId: String) async {
        guard canManageMembers, pendingInvites.contains(where: { $0.id == inviteId }) else { return }
        pendingEvent = .openInvitationSender(.init(action: .withdraw, invitationId: inviteId))
    }

    /// `POST /api/homes/:id/members/:userId/role` — route
    /// `backend/routes/homeIam.js:212`. Awaited (not optimistic): the
    /// backend enforces rank + owner-promotion rules, so we refetch the
    /// roster on success and surface the server's message on failure.
    public func changeRole(userId: String, to role: HomeAssignableRole) async {
        actionError = nil
        do {
            let _: ChangeMemberRoleResponse = try await api.request(
                HomeAdminEndpoints.changeMemberRole(
                    homeId: homeId,
                    userId: userId,
                    request: ChangeMemberRoleRequest(roleBase: role.rawValue)
                )
            )
            // The Home's kept copies (dashboard, settings, lists) are out of date (Instant Screens).
            ScreenStore.store(for: api).markStale(topics: [ScreenTopic.home(homeId)])
            await fetch()
        } catch {
            actionError = (error as? APIError)?.errorDescription
                ?? "Failed to update role"
        }
    }

    /// `POST …/household-access-requests/:requestId/approve` — route
    /// `backend/routes/home.js:2714`. Mints a personal invitation for
    /// the requester; the roster refetches so the row leaves the queue
    /// and shows up under Pending.
    public func approveAccessRequest(requestId: String) async {
        guard busyRequestId == nil else { return }
        busyRequestId = requestId
        actionError = nil
        defer { busyRequestId = nil }
        do {
            let _: HouseholdAccessRequestActionResponse = try await api.request(
                HomeAdminEndpoints.approveHouseholdAccessRequest(
                    homeId: homeId,
                    requestId: requestId
                )
            )
            await fetch()
        } catch {
            actionError = (error as? APIError)?.errorDescription
                ?? "Could not approve request"
        }
    }

    /// `POST …/household-access-requests/:requestId/reject` — route
    /// `backend/routes/home.js:2831`.
    public func rejectAccessRequest(requestId: String) async {
        guard busyRequestId == nil else { return }
        busyRequestId = requestId
        actionError = nil
        defer { busyRequestId = nil }
        do {
            let _: HouseholdAccessRequestActionResponse = try await api.request(
                HomeAdminEndpoints.rejectHouseholdAccessRequest(
                    homeId: homeId,
                    requestId: requestId
                )
            )
            await fetch()
        } catch {
            actionError = (error as? APIError)?.errorDescription
                ?? "Could not decline request"
        }
    }

    /// Opens a fresh authority/terms review; only confirmation submits a resend.
    public func resendInvite(inviteId: String) async {
        guard canManageMembers, pendingInvites.contains(where: { $0.id == inviteId }) else { return }
        pendingEvent = .openInvitationSender(.init(action: .resend, invitationId: inviteId))
    }

    // MARK: - Fetch

    var isCurrent: Bool {
        session.isCurrent
    }

    /// A removal sheet may commit even when its reply is lost or the user
    /// closes without acknowledging. Keep its protected original separate from
    /// this reader, and require a new read before exposing membership again.
    func suspend() {
        fetchGeneration += 1
        isFetching = false
        clearCurrentRead()
    }

    func retire() {
        suspend()
        fetchError = HomeInvitationSenderError.sessionChanged.localizedDescription
        applyState()
    }

    private func clearCurrentRead() {
        loadedOnce = false
        access = nil
        occupants = []
        pendingInvites = []
        invitationsConfirmed = false
        accessRequests = []
        auditEntries = []
        movedOut = nil
        fetchError = nil
        pendingEvent = nil
        state = .loading
    }

    private func requireCurrentFetch(_ generation: Int) throws {
        guard generation == fetchGeneration, !Task.isCancelled else { throw CancellationError() }
        guard isCurrent else { throw HomeInvitationSenderError.sessionChanged }
    }

    private func fetch() async {
        fetchGeneration += 1
        let generation = fetchGeneration
        isFetching = true
        clearCurrentRead()
        defer { if generation == fetchGeneration { isFetching = false } }
        do {
            try requireCurrentFetch(generation)
            // Keep every response local until all reads belong to the same
            // current fetch. Older access/queue replies cannot mutate the model.
            let accessResult = try? await api.request(HomeAdminEndpoints.myAccess(homeId: homeId), as: HomeAccessDTO.self)
            try requireCurrentFetch(generation)
            let response: OccupantsResponse = try await api.request(HomesEndpoints.listOccupants(homeId: homeId))
            try requireCurrentFetch(generation)
            let canManage = accessResult?.canManageMembers ?? false
            let currentInvitations = canManage ? try await senderInvitations(homeId, api) : []
            try requireCurrentFetch(generation)
            async let waiting = fetchResidencyClaims(canManage: canManage)
            let requests = await fetchAccessRequests(canManage: canManage)
            try requireCurrentFetch(generation)
            let audit = await fetchAuditLog(canManage: canManage)
            try requireCurrentFetch(generation)
            let claims = await waiting
            try requireCurrentFetch(generation)
            access = accessResult
            occupants = response.occupants.filter(\.isActive)
            pendingInvites = currentInvitations
            invitationsConfirmed = canManage
            accessRequests = requests
            residencyClaims = claims
            auditEntries = audit
            for occupant in occupants {
                rowProfiles[occupant.userId] = occupant.userId
            }
            for request in requests {
                rowProfiles[request.id] = request.requesterUserId
            }
            for claim in claims ?? [] {
                rowProfiles[claim.id] = claim.userId
            }
            loadedOnce = true
            fetchError = nil
            memberListRefused = false
            if [MembersTab.requests, MembersTab.audit].contains(selectedTab), !canManageMembers {
                selectedTab = MembersTab.members
            }
            if selectedTab == MembersTab.pending, access?.canManageMembers == false {
                selectedTab = MembersTab.members
            }
            applyState()
            // Shown after the roster, so it never holds the members back. Nobody can report an owner, and an owner
            // removes a member instead.
            if accessResult?.isOwner != true { await loadMovedOut(generation) }
        } catch {
            guard generation == fetchGeneration, !Task.isCancelled else { return }
            guard isCurrent else { retire()
                return
            }
            access = nil
            occupants = []
            pendingInvites = []
            invitationsConfirmed = false
            accessRequests = []
            residencyClaims = []
            auditEntries = []
            fetchError = (error as? APIError)?.errorDescription ?? (error as? HomeInvitationSenderError)?.localizedDescription
                ?? "Couldn't load members and invitations. Try again."
            if let apiError = error as? APIError, case .forbidden = apiError {
                memberListRefused = true
            } else {
                memberListRefused = false
            }
            applyState()
        }
    }

    /// Best-effort: without an answer the screen shows neither the notice nor "Moved out?".
    private func loadMovedOut(_ generation: Int) async {
        let reports = try? await api.request(HomeAdminEndpoints.movedOutReports(homeId: homeId), as: MovedOutReportsDTO.self)
        guard generation == fetchGeneration, isCurrent, !Task.isCancelled, loadedOnce, let reports else { return }
        movedOut = reports
        applyState()
    }

    /// Best-effort queues return values without publishing into another fetch.
    private func fetchAccessRequests(canManage: Bool) async -> [HouseholdAccessRequestDTO] {
        guard canManage else { return [] }
        let response = try? await api.request(
            HomeAdminEndpoints.householdAccessRequests(homeId: homeId),
            as: HouseholdAccessRequestsResponse.self
        )
        return response?.requests ?? []
    }

    private func fetchResidencyClaims(canManage: Bool) async -> [HomeResidencyQueueClaim]? {
        guard canManage else { return [] }
        return try? await residencyRequests(homeId, api)
    }

    private func fetchAuditLog(canManage: Bool) async -> [HomeAuditEntryDTO] {
        guard canManage else { return [] }
        let response = try? await api.request(HomeAdminEndpoints.auditLog(homeId: homeId), as: HomeAuditLogResponse.self)
        return response?.entries ?? []
    }

    // MARK: - Buckets

    private var members: [OccupantDTO] {
        occupants.filter { !MemberRole.guestRoles.contains(MemberRole.parse($0.role)) }
    }

    private var guests: [OccupantDTO] {
        occupants.filter { MemberRole.guestRoles.contains(MemberRole.parse($0.role)) }
    }

    private var pending: [PendingInviteDTO] {
        pendingInvites
    }

    // MARK: - State projection

    private func applyState() {
        if let fetchError { state = .error(message: fetchError)
            return
        }
        guard loadedOnce else { state = .loading
            return
        }
        switch selectedTab {
        case MembersTab.requests:
            let rows = (residencyClaims ?? []).map { row(forResidency: $0) } + accessRequests.map { row(forRequest: $0) }
            if rows.isEmpty, residencyClaims == nil {
                state = .error(message: "Couldn't load who is asking to join. Try again.")
                return
            }
            state = rows.isEmpty
                ? .empty(emptyContent(for: MembersTab.requests))
                : .loaded(sections: [RowSection(id: "requests", rows: rows)], hasMore: false)
        case MembersTab.audit:
            let rows = auditEntries.map { row(forAudit: $0) }
            state = rows.isEmpty
                ? .empty(emptyContent(for: MembersTab.audit))
                : .loaded(sections: [RowSection(id: "audit", rows: rows)], hasMore: false)
        case MembersTab.guests:
            let rows = guests.map { row(forOccupant: $0) }
            state = rows.isEmpty
                ? .empty(emptyContent(for: MembersTab.guests))
                : .loaded(sections: [RowSection(id: "guests", rows: rows)], hasMore: false)
        case MembersTab.pending:
            guard invitationsConfirmed else {
                state = .error(message: "Current invitation access is unavailable. Refresh to check your permission again.")
                return
            }
            let rows = pending.map { row(forPending: $0) }
            state = rows.isEmpty
                ? .empty(emptyContent(for: MembersTab.pending))
                : .loaded(sections: [RowSection(id: "pending", rows: rows)], hasMore: false)
        default:
            let rows = members.map { row(forOccupant: $0) }
            state = rows.isEmpty
                ? .empty(emptyContent(for: MembersTab.members))
                : .loaded(sections: [RowSection(id: "members", rows: rows)], hasMore: false)
        }
    }

    private func emptyContent(for tab: String) -> ListOfRowsState.EmptyContent {
        switch tab {
        case MembersTab.requests:
            // Review queue — no CTA, there is nothing for the owner to
            // create here. Copy mirrors RN's empty state.
            ListOfRowsState.EmptyContent(
                icon: .mailbox,
                headline: "No pending requests",
                subcopy: "When someone adds this address and asks to join, their request appears here."
            )
        case MembersTab.audit:
            // Read-only history — no CTA. Copy mirrors RN's empty state
            // (`src/app/homes/[id]/members/index.tsx:385`).
            ListOfRowsState.EmptyContent(
                icon: .fileText,
                headline: "No audit log entries",
                subcopy: "Role changes, removals, guest passes, and ownership actions on this home show up here."
            )
        case MembersTab.guests:
            ListOfRowsState.EmptyContent(
                icon: .users,
                headline: "No active guests",
                subcopy: "Add someone short-term — a sitter, visitor, or contractor — to share access while they're around.",
                ctaTitle: canManageMembers ? "Add a guest" : nil
            ) { @Sendable [weak self] in
                Task { @MainActor in self?.pendingEvent = .openAddGuest }
            }
        case MembersTab.pending:
            ListOfRowsState.EmptyContent(
                icon: .mailbox,
                headline: "No pending invites",
                subcopy: "Invitations you send to housemates appear here until they accept.",
                ctaTitle: canManageMembers ? "Invite member" : nil
            ) { @Sendable [weak self] in
                Task { @MainActor in self?.pendingEvent = .openInvite }
            }
        default:
            ListOfRowsState.EmptyContent(
                icon: .users,
                headline: "No members yet",
                subcopy: "Invite a housemate to share tasks, bills, calendar, and access codes for this home.",
                ctaTitle: canManageMembers ? "Invite someone" : nil
            ) { @Sendable [weak self] in
                Task { @MainActor in self?.pendingEvent = .openInvite }
            }
        }
    }

    // MARK: - Permission projection

    /// What the viewer may do to this member, derived from the same rank
    /// rules the backend enforces so we never offer a doomed action.
    ///
    ///  - role change: `members.manage` + `assertCanMutateTarget`
    ///    (`backend/routes/homeIam.js:218`, `:224`)
    ///  - removal: self may open a review; others require cached manage/rank,
    ///    or the server's `claim_review.can_remove` (someone who proved the
    ///    address deciding about a claim). The prepared server review and
    ///    command enforce current permission, target membership and
    ///    ownership/transfer restrictions.
    public func actionTarget(for occ: OccupantDTO, name: String) -> MemberActionTarget {
        let isSelf = isSignedInPerson(occ.userId)
        let assignable = canManageMembers
            ? HomeRoleAssignment.assignableRoles(
                actorRole: access?.roleBase,
                actorIsOwner: access?.isOwner ?? false,
                targetRole: occ.role,
                isSelf: isSelf
            )
            : []
        let targetIsOwner = occ.role?.lowercased() == "owner"
        let claimReview = isCurrent && !isSelf ? occ.claimReview : nil
        let canRemove: Bool = if isSelf {
            true
        } else {
            (canManageMembers
                && !targetIsOwner
                && HomeRoleAssignment.canMutate(
                    actorRole: (access?.isOwner ?? false) ? "owner" : access?.roleBase,
                    targetRole: occ.role
                ))
                || (claimReview?.canRemove == true && !targetIsOwner)
        }
        return MemberActionTarget(
            userId: occ.userId,
            name: name,
            currentRole: occ.role,
            assignableRoles: assignable,
            canRemove: canRemove,
            canConfirmClaim: claimReview?.canConfirm == true,
            canReportMovedOut: isCurrent && !isSelf && movedOut?.canReport.contains(occ.userId) == true
        )
    }

    // MARK: - Row mapping (pure projections, public for tests)

    public func row(forOccupant occ: OccupantDTO) -> RowModel {
        let role = MemberRole.parse(occ.role)
        let palette = role.palette
        let name = Self.displayName(for: occ)
        let chipTint: RowChip.Tint = .custom(
            background: palette.background,
            foreground: palette.foreground
        )
        let reported = movedOut?.reported.contains(occ.userId) == true
        let asked = canManageMembers && occ.roleQuestion == "tenant_or_roommate"
        let notes = [
            Self.claimNote(for: occ.claimReview), asked ? TenantOrRoommateAnswer.question : nil, reported ? Self.movedOutNote : nil
        ].compactMap { $0 }
        let bodyText = notes.isEmpty ? joinedText(for: occ) : notes.joined(separator: " ")
        let target = actionTarget(for: occ, name: name)
        let hasActions = !target.assignableRoles.isEmpty || target.canRemove || target.canConfirmClaim || target.canReportMovedOut
        var row = RowModel(
            id: occ.userId,
            title: name,
            subtitle: role.label,
            template: .avatarKebab,
            leading: .avatarWithBadge(
                name: name,
                imageURL: Self.avatarURL(occ.avatarUrl),
                background: .gradient(MemberAvatarTone.tone(for: occ.userId).gradient),
                size: .medium,
                verified: occ.hasAddressVerification
            ),
            trailing: hasActions ? .kebab : .none,
            onTap: profileTap(occ.userId),
            onSecondary: hasActions
                ? { @Sendable [weak self] in
                    Task { @MainActor in
                        self?.pendingEvent = .openMemberActions(target)
                    }
                }
                : nil,
            body: bodyText,
            subtitleIcon: role.icon,
            bodyIcon: notes.isEmpty ? (bodyText == nil ? nil : .clock) : .shieldAlert,
            inlineChip: RowChip(text: role.label, icon: role.icon, tint: chipTint),
            footer: asked ? tenantOrRoommateFooter(userId: occ.userId, name: name) : nil
        )
        row.bodyIsWhole = !notes.isEmpty
        return row
    }

    /// "Roommate" and "Tenant" on the row of somebody invited as either; the page asks once more.
    private func tenantOrRoommateFooter(userId: String, name: String) -> RowFooter {
        RowFooter(actions: [false, true].map { isTenant in
            let answer = TenantOrRoommateAnswer(userId: userId, name: name, isTenant: isTenant)
            let identifier = "membersList_answer_" + answer.role.rawValue
            return RowFooterAction(title: answer.title, variant: .ghost, identifier: identifier) { @Sendable [weak self] in
                Task { @MainActor in self?.tenantOrRoommate = answer }
            }
        })
    }

    /// The person whose profile a row opens (a member, a guest, someone asking to join); nil for an invitation or an entry
    /// of the log.
    func profile(ofRow id: String) -> String? {
        rowProfiles[id]
    }

    /// A row's tap: that person's profile.
    private func profileTap(_ userId: String) -> @Sendable () -> Void {
        { @Sendable [weak self] in
            Task { @MainActor in self?.pendingEvent = .openProfile(userId: userId) }
        }
    }

    /// The line on the row of a member the viewer reported, while Pantopus looks into it (the web's words).
    static let movedOutNote = "You said they moved out. Pantopus is looking into it."

    /// The line a viewer who proved the address sees on a claim member's row
    /// (same copy as the web Members page).
    static func claimNote(for review: MemberClaimReviewDTO?) -> String? {
        guard let review else { return nil }
        if review.reason == "unanswered" {
            return "Proved the address by mail, and nobody at home answered. They see only the overview and tasks "
                + "until you confirm they live here."
        }
        return review.setAside
            ? "Joined this home before you verified your address. They see only the overview and tasks "
            + "until you confirm they live here."
            : "Claimed this home. A verified resident confirmed they live here."
    }

    public func row(forPending invite: PendingInviteDTO) -> RowModel {
        let role = MemberRole.parse(invite.role)
        let name = invite.name
        let inviteId = invite.id
        let relative = Self.formatRelativeTime(
            invite.createdAt,
            now: now(),
            calendar: calendar,
            timeZone: timeZone
        ) ?? "recently"
        let expired = invite.expiresAt.flatMap(HomeInvitationValidation.date).map { $0 <= now() } ?? false
        let invitedText = expired ? "Expired invitation · Invited \(relative)" : "Invited \(relative)"
        return RowModel(
            id: invite.id,
            title: name,
            subtitle: role.label,
            template: .statusChip,
            leading: .avatarWithBadge(
                name: name,
                imageURL: nil,
                background: .gradient(MemberAvatarTone.tone(for: invite.id).gradient),
                size: .medium,
                verified: false
            ),
            body: invitedText,
            subtitleIcon: role.icon,
            bodyIcon: .mailbox,
            footer: canManageMembers ? RowFooter(actions: [
                RowFooterAction(
                    title: "Resend",
                    variant: .primary,
                    identifier: "membersInvitationResend_" + inviteId
                ) { @Sendable [weak self] in
                    Task { @MainActor in await self?.resendInvite(inviteId: inviteId) }
                },
                RowFooterAction(
                    title: "Withdraw",
                    variant: .ghost,
                    identifier: "membersInvitationWithdraw_" + inviteId
                ) { @Sendable [weak self] in
                    Task { @MainActor in await self?.cancelInvite(inviteId: inviteId) }
                }
            ]) : nil,
            titleLineLimit: nil
        )
    }

    /// Somebody who added this address and said they live here. "Review" opens the page where a request is let in or not.
    func row(forResidency claim: HomeResidencyQueueClaim) -> RowModel {
        let name = claim.applicantLabel
        let relative = Self.formatRelativeTime(claim.createdAt, now: now(), calendar: calendar, timeZone: timeZone) ?? "recently"
        return RowModel(
            id: claim.id,
            title: name,
            subtitle: claim.joinsAs.map { "Wants to join as \($0)" } ?? "Wants to join",
            template: .statusChip,
            leading: .avatarWithBadge(
                name: name,
                imageURL: nil,
                background: .gradient(MemberAvatarTone.tone(for: claim.userId).gradient),
                size: .medium,
                verified: false
            ),
            trailing: .pillButton(label: "Review", tone: .primary) { @Sendable [weak self] in
                Task { @MainActor in self?.pendingEvent = .openResidencyReview }
            },
            onTap: profileTap(claim.userId),
            body: "Requested \(relative)",
            subtitleIcon: .userPlus,
            bodyIcon: .clock,
            titleLineLimit: 6
        )
    }

    /// Requests tab row — Invite / Decline stacked at the trailing edge,
    /// separate from the Pending tab's reviewed Resend / Withdraw footer.
    public func row(forRequest request: HouseholdAccessRequestDTO) -> RowModel {
        let name = request.requesterDisplayName
        let requestId = request.id
        let identity = request.requestedIdentityLabel
        let relative = Self.formatRelativeTime(
            request.createdAt,
            now: now(),
            calendar: calendar,
            timeZone: timeZone
        ) ?? "recently"
        return RowModel(
            id: request.id,
            title: name,
            subtitle: "Wants to join as \(identity)",
            template: .statusChip,
            leading: .avatarWithBadge(
                name: name,
                imageURL: Self.avatarURL(request.requester?.profilePictureUrl),
                background: .gradient(MemberAvatarTone.tone(for: request.requesterUserId).gradient),
                size: .medium,
                verified: false
            ),
            trailing: .verticalActions(
                primary: VerticalAction(label: "Invite", variant: .primary) { @Sendable [weak self] in
                    Task { @MainActor in
                        self?.pendingEvent = .confirmApproveRequest(
                            requestId: requestId,
                            name: name
                        )
                    }
                },
                secondary: VerticalAction(label: "Decline", variant: .destructive) { @Sendable [weak self] in
                    Task { @MainActor in
                        self?.pendingEvent = .confirmDeclineRequest(
                            requestId: requestId,
                            name: name,
                            identity: identity
                        )
                    }
                }
            ),
            // The requester's profile, to see who is asking before deciding.
            onTap: profileTap(request.requesterUserId),
            body: "Requested \(relative)",
            subtitleIcon: .userPlus,
            bodyIcon: .clock,
            inlineChip: RowChip(
                text: identity,
                icon: .home,
                tint: .custom(
                    background: Theme.Color.homeBg,
                    foreground: Theme.Color.home
                )
            ),
            // The owner decides who joins the household, so the requester's
            // whole name shows. A line count rather than nil (the Pending
            // tab's), because nil also fixes the title's height and squeezes
            // the role chip beside it ("Househol…").
            titleLineLimit: 6
        )
    }

    /// Audit-log row — action verb as the title, `actor → target` as the
    /// subtitle, and the timestamp as the trailing meta. Read-only: no
    /// tap target, no trailing control. Mirrors RN's audit card
    /// (`src/app/homes/[id]/members/index.tsx:387-399`).
    public func row(forAudit entry: HomeAuditEntryDTO) -> RowModel {
        let actor = entry.actorDisplayName
        let subtitle = entry.targetLabel.map { "\(actor) → \($0)" } ?? actor
        let stamp = Self.formatRelativeTime(
            entry.createdAt,
            now: now(),
            calendar: calendar,
            timeZone: timeZone
        )
        return RowModel(
            id: entry.id,
            title: entry.actionLabel,
            subtitle: subtitle,
            template: .statusChip,
            leading: .typeIcon(
                .fileText,
                background: Theme.Color.homeBg,
                foreground: Theme.Color.home
            ),
            trailing: .none,
            onTap: { /* Audit rows are read-only. */ },
            body: nil,
            subtitleIcon: .user,
            timeMeta: stamp
        )
    }

    // MARK: - Helpers (pure)

    static func displayName(for occ: OccupantDTO) -> String {
        if let name = occ.displayName?.nilIfEmpty, !MadeUpUsername.isMadeUp(name) { return name }
        // A made-up username (user_…) is never shown as the member's name.
        return MadeUpUsername.handle(occ.username) ?? unnamedMember
    }

    /// What a member without a name of their own is called.
    static let unnamedMember = "Household member"

    static func avatarURL(_ raw: String?) -> URL? {
        guard let raw, !raw.isEmpty else { return nil }
        return URL(string: raw)
    }

    private func joinedText(for occ: OccupantDTO) -> String? {
        // Prefer joined_at, fall back to start_at or created_at.
        let raw = occ.joinedAt ?? occ.startAt ?? occ.createdAt
        guard let relative = Self.formatRelativeTime(
            raw,
            now: now(),
            calendar: calendar,
            timeZone: timeZone
        ) else {
            return nil
        }
        return "Joined \(relative)"
    }

    // MARK: - Date helpers (mirror Connections)

    private static let iso8601: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let iso8601NoFraction: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    private static func parseDate(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        return iso8601.date(from: raw) ?? iso8601NoFraction.date(from: raw)
    }

    public static func formatRelativeTime(
        _ raw: String?,
        now: Date,
        calendar: Calendar,
        timeZone: TimeZone
    ) -> String? {
        guard let date = parseDate(raw) else { return nil }
        let interval = now.timeIntervalSince(date)
        if interval < 60 { return "just now" }
        if interval < 3600 { return "\(Int(interval / 60))m ago" }
        if interval < 86400 { return "\(Int(interval / 3600))h ago" }
        var cal = calendar
        cal.timeZone = timeZone
        let startOfNow = cal.startOfDay(for: now)
        let startOfDate = cal.startOfDay(for: date)
        let dayDelta = cal.dateComponents([.day], from: startOfDate, to: startOfNow).day ?? 0
        if dayDelta == 1 { return "yesterday" }
        if dayDelta < 7 { return "\(dayDelta)d ago" }
        if dayDelta < 30 { return "\(dayDelta / 7)w ago" }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
