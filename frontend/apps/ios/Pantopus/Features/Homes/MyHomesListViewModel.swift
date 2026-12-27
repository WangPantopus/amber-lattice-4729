// Reading through the screen store (Instant Screens) pushed this past 500 lines.
// swiftlint:disable file_length

import Foundation
import Observation
import SwiftUI

enum MyHomesListEvent: Equatable {
    case confirmDelete(homeId: String, name: String)
}

/// The server distinguishes current household access, private setup and personal
/// verification. Neither an address nor an ownership role changes that boundary.
@Observable
@MainActor
final class MyHomesListViewModel: ListOfRowsDataSource {
    let title = "My homes"
    let tabs: [ListOfRowsTab] = []
    var selectedTab = ""
    var topBarAction: TopBarAction? {
        TopBarAction(icon: .search, accessibilityLabel: "Find or add a home", handler: onFindHome)
    }

    /// One add control: with no Homes the empty state's button adds one.
    var fab: FABAction? {
        guard case .loaded = state, !entries.isEmpty || !shownClaims.isEmpty || !refused.isEmpty else { return nil }
        return FABAction(icon: .plusCircle, accessibilityLabel: "Add a home", variant: .secondaryCreate, tint: .home, handler: onAddHome)
    }

    var banner: BannerConfig? {
        guard case .loaded = state, !entries.isEmpty else { return nil }
        let count = entries.count
        return BannerConfig(
            icon: .home,
            title: count == 1 ? "1 saved Home" : "\(count) saved Homes",
            subtitle: "Open your household, private tasks or verification progress",
            tint: .home
        )
    }

    private(set) var state: ListOfRowsState = .loading
    var pendingEvent: MyHomesListEvent?
    var actionError: String?
    private(set) var deletingHomeId: String?
    private let api: APIClient
    /// The screen store (Instant Screens): one home list for every screen,
    /// shown at once and re-checked once out of date (Homes: 2 minutes).
    private let store: ScreenStore
    private let scope: HomeClaimSessionScope
    private let onOpenHome: (String) -> Void
    private let onOpenTasks: (@Sendable (String) -> Void)?
    private let onAddHome: @Sendable () -> Void
    private let onFindHome: @Sendable () -> Void
    private let onUploadOwnershipEvidence: (@Sendable (String) -> Void)?
    private let onVerifyResidency: (@Sendable (String) -> Void)?
    /// "Send another document" after one that wasn't approved: the page that takes it.
    private let onSendResidencyDocument: (@Sendable (String) -> Void)?
    private let onOpenWaitingRoom: (@Sendable (String) -> Void)?
    private var generation = 0
    private var visible = false
    private var entries: [MyHome] = []
    /// The Homes whose row opened their overview when last read: one open beside the list stays while the list, put away
    /// under another screen, is empty.
    @ObservationIgnored private var overviewIds: Set<String> = []
    private var requests: [PersonalHomeResidencyRequest] = []
    private var nextCursor: String?
    private var homesError: String?
    private var historyError: String?
    private var loadingHistory = false
    /// The person's claims; the ones in review for a Home not listed here show
    /// under "Verification in progress" (a claim makes a Home theirs only once
    /// it's approved), as on web My Homes.
    private var claims: [OwnershipClaimDTO] = []
    private var claimsError: String?
    /// The claims Pantopus turned down ("Not approved", as on web My Homes).
    private var refused: [RefusedClaimDTO] = []

    init(
        api: APIClient = .shared,
        identity: (() -> String?)? = nil,
        onOpenHome: @escaping (String) -> Void = { _ in },
        onOpenTasks: (@Sendable (String) -> Void)? = nil,
        onAddHome: @escaping @Sendable () -> Void = {},
        onFindHome: @escaping @Sendable () -> Void = {},
        onUploadOwnershipEvidence: (@Sendable (String) -> Void)? = nil,
        onVerifyResidency: (@Sendable (String) -> Void)? = nil,
        onSendResidencyDocument: (@Sendable (String) -> Void)? = nil,
        onOpenWaitingRoom: (@Sendable (String) -> Void)? = nil
    ) {
        self.api = api
        store = ScreenStore.store(for: api)
        scope = HomeClaimSessionScope(api: api, identity: identity)
        self.onOpenHome = onOpenHome
        self.onOpenTasks = onOpenTasks
        self.onAddHome = onAddHome
        self.onFindHome = onFindHome
        self.onUploadOwnershipEvidence = onUploadOwnershipEvidence
        self.onVerifyResidency = onVerifyResidency
        self.onSendResidencyDocument = onSendResidencyDocument ?? onVerifyResidency
        self.onOpenWaitingRoom = onOpenWaitingRoom
    }

    var isCurrent: Bool {
        scope.isCurrent
    }

    func suspend() {
        generation += 1
        visible = false
        entries = []
        requests = []
        nextCursor = nil
        homesError = nil
        historyError = nil
        loadingHistory = false
        claims = []
        refused = []
        claimsError = nil
        pendingEvent = nil
        actionError = nil
        state = .loading
    }

    func retireSession() {
        suspend()
        state = .error(message: "Your session changed. Reopen your Homes list to continue.")
    }

    func load() async {
        await reload(force: false)
    }

    func refresh() async {
        await reload(force: true)
    }

    /// A change signal named the home list while it's on screen: re-read what
    /// went stale. Not while suspended (in the background, or the removal
    /// check is open: closing it re-reads) or while a failed delete's alert
    /// is up (a re-read would close it unread).
    func refreshIfShown() async {
        guard visible, actionError == nil else { return }
        await load()
    }

    private func reload(force: Bool) async {
        guard isCurrent else { retireSession()
            return
        }
        suspend()
        visible = true
        let revision = generation
        // Keep eligible saved content visible even during a forced re-check.
        // The store withholds guest, temporary and other restricted copies.
        let homes = store.peek(HomesEndpoints.myHomes(), as: MyHomesResponse.self)?.value
        let page = store.peek(Self.residencyPage(cursor: nil), as: PersonalHomeResidencyPage.self)?.value
        let claimsCopy = HomesStoreReads.peekMyClaims(store: store)?.value
        entries = homes?.homes ?? []
        requests = page?.requests ?? []
        claims = claimsCopy?.claims ?? []
        refused = claimsCopy?.refused ?? []
        nextCursor = page?.nextCursor
        // The store holds the Homes back when one of them is a guest's or ends on a date. Drawn without them, the list on
        // a big screen would close the Home open beside it; it stays loading until they are read.
        if homes != nil || (!WideLayout.isBigScreen && (page != nil || claimsCopy != nil)) {
            render(revision: revision)
        }
        // The three are asked together and taken in the list's order.
        let claimsRead = Task { [store] in try await HomesStoreReads.myClaims(store: store, force: force).value }
        let requestsRead = Task { [store] in try await Self.firstRequests(store: store, force: force) }
        do {
            try scope.requireCurrent()
            let response = try await HomesStoreReads.myHomes(store: store, force: force).value
            guard current(revision), !Task.isCancelled else { return }
            guard response.homes.allSatisfy(\.hasValidListContext),
                  Set(response.homes.map(\.id)).count == response.homes.count else { throw APIError.invalidResponse }
            entries = response.homes
        } catch {
            guard current(revision) else { return }
            if ScreenStore.isRefusal(error) { entries = [] }
            homesError = "Your saved Homes could not be checked. Retry."
        }
        guard current(revision) else { return }
        await loadClaims(claimsRead, revision: revision)
        guard current(revision) else { return }
        await loadHistory(revision: revision, cursor: nil, first: requestsRead)
    }

    func loadMoreIfNeeded() async {
        guard current(generation), !loadingHistory, let cursor = nextCursor else { return }
        await loadHistory(revision: generation, cursor: cursor)
    }

    private func loadHistory(
        revision: Int,
        cursor: String?,
        first: Task<PersonalHomeResidencyPage, any Error>? = nil
    ) async {
        guard current(revision), !loadingHistory else { return }
        loadingHistory = true
        historyError = nil
        render(revision: revision)
        do {
            let page: PersonalHomeResidencyPage = if let first {
                try await first.value
            } else if cursor == nil {
                try await Self.firstRequests(store: store, force: false)
            } else {
                try await api.request(Self.residencyPage(cursor: cursor))
            }
            guard current(revision), !Task.isCancelled else { return }
            if cursor == nil { requests = [] }
            guard page.follows(cursor), Set(requests.map(\.id)).isDisjoint(with: page.requests.map(\.id)) else {
                throw APIError.invalidResponse
            }
            requests.append(contentsOf: page.requests)
            nextCursor = page.nextCursor
        } catch {
            guard current(revision) else { return }
            if ScreenStore.isRefusal(error) {
                requests = []
                nextCursor = nil
                store.remove(Self.residencyPage(cursor: nil))
            }
            historyError = cursor == nil ? "Your residency requests could not be checked. Retry."
                : "More residency requests could not be checked. Retry."
        }
        guard current(revision) else { return }
        loadingHistory = false
        render(revision: revision)
    }

    private func current(_ revision: Int) -> Bool {
        visible && generation == revision && isCurrent
    }

    func deleteHome(homeId: String) async {
        let revision = generation
        guard current(revision), deletingHomeId == nil,
              entries.contains(where: { $0.id == homeId && $0.canDeleteHome == true }) else { return }
        deletingHomeId = homeId
        actionError = nil
        defer { deletingHomeId = nil }
        do {
            try scope.requireCurrent()
            let _: DeleteHomeResponse = try await api.request(HomeAdminEndpoints.deleteHome(homeId: homeId))
            store.markStale(topics: [ScreenTopic.homes, ScreenTopic.home(homeId), ScreenTopic.today])
            guard current(revision) else { return }
            await refresh()
        } catch {
            guard current(revision) else { return }
            actionError = (error as? APIError)?.errorDescription ?? "Failed to delete. Reload your Homes to check."
        }
    }

    enum PendingVerification: Equatable { case owner, residency }
    /// A renter's residency document is a residency request, not an ownership one.
    static func pendingVerification(for entry: MyHome) -> PendingVerification? {
        guard entry.accessKind == "verification" else { return nil }
        return entry.ownershipStatus == "pending" || entry.hasPendingOwnershipClaim ? .owner : .residency
    }

    private func open(_ entry: MyHome, revision: Int) {
        guard current(revision) else { return }
        switch entry.accessKind {
        case "shared": onOpenHome(entry.id)
        case "private_setup": onOpenTasks?(entry.id)
        case "verification":
            if showsClaimStatus(entry) {
                onOpenWaitingRoom?(entry.id)
            } else if Self.pendingVerification(for: entry) == .owner {
                onUploadOwnershipEvidence?(entry.id)
            } else {
                onVerifyResidency?(entry.id)
            }
        default: break
        }
    }

    private func row(for entry: MyHome, revision: Int) -> RowModel {
        if entry.accessKind == "shared" { overviewIds.insert(entry.id) } else { overviewIds.remove(entry.id) }
        let home = entry.home
        let personal = Self.pendingVerification(for: entry) == .residency ? requests.first { $0.homeId == entry.id } : nil
        let fallback = Self.pendingVerification(for: entry) == .residency ? "Residency request · \(entry.id.suffix(8))" : "Home"
        let title = personal?.label ?? home.name?.nilIfEmpty ?? home.address?.nilIfEmpty ?? fallback
        let locality = [home.city, home.state].compactMap { $0?.nilIfEmpty }.joined(separator: ", ").nilIfEmpty
        let unit = entry.accessKind == "verification" ? nil : home.address2?.nilIfEmpty.map { Self.unitText($0) }
        let subtitle = [unit, roleLabel(for: entry), locality].compactMap { $0 }.joined(separator: " · ")
        var chips: [RowChip] = []
        if entry.accessKind == "private_setup" { chips.append(.init(text: "Private setup", icon: .home, tint: .status(.warning))) }
        // Requests already say "Verification in progress". A claim Pantopus asked more of says so instead.
        if entry.accessKind != "verification", let review = entry.pendingClaimReviewLabel {
            let asked = claims.contains { $0.homeId == entry.id && $0.openInfoRequest != nil }
            // An owner's check (VERIFY2) says the same here as on the claim's own row.
            let owner = claims.first { $0.homeId == entry.id && $0.isInReview && $0.ownerWaitingLabel != nil }?.ownerWaitingLabel
            chips.append(.init(
                text: asked ? OwnershipClaimDTO.infoRequestLabel : owner ?? review,
                icon: .clock,
                tint: .status(.warning)
            ))
        }
        if entry.hasSharedAccess, entry.ownershipStatus == "verified" { chips.append(.init(
            text: "Ownership verified",
            icon: .shieldCheck,
            tint: .status(.success)
        )) }
        // A verified occupancy confirms household admission. Invitation
        // acceptance can create it without independent residency evidence.
        if entry.hasSharedAccess, entry.occupancy?.verificationStatus == "verified" { chips.append(.init(
            text: "Household access",
            icon: .home,
            tint: .status(.success)
        )) }
        let pending = Self.pendingVerification(for: entry)
        if let chip = Self.pendingChip(pending, entry: entry, review: personal?.reviewLabel) { chips.append(chip) }
        let canDelete = entry.canDeleteHome == true
        let rowFooter = footer(for: entry, pending: pending, revision: revision)
        let secondary: (@Sendable () -> Void)? = if canDelete {
            { [weak self] in
                Task<Void, Never> { @MainActor in
                    guard let self, self.current(revision) else { return }
                    self.pendingEvent = .confirmDelete(homeId: entry.id, name: title)
                }
            }
        } else {
            nil
        }
        return RowModel(
            id: entry.id,
            title: title,
            subtitle: subtitle,
            template: .avatarKebab,
            leading: .typeIcon(.home, background: Theme.Color.homeBg, foreground: Theme.Color.home),
            trailing: canDelete ? .kebab : .chevron,
            onTap: { [weak self] in Task<Void, Never> { @MainActor in self?.open(entry, revision: revision) } },
            onSecondary: secondary,
            chips: chips.isEmpty ? nil : chips,
            // Status chips wrap instead of cutting "Ownership verified" to
            // "Ownership ver…", which reads the same as a pending one.
            wrapChips: true,
            footer: rowFooter
        )
    }

    private func roleLabel(for entry: MyHome) -> String? {
        if entry.accessKind == "private_setup" { return "Your private Home" }
        if entry
            .accessKind ==
            "verification" { return Self.pendingVerification(for: entry) == .owner ? "Ownership request" : "Residency request" }
        switch entry.roleBase {
        case "owner": return "Owner role"
        case "admin": return "Administrator"
        case "manager": return "Manager"
        case "lease_resident": return "Resident"
        case "member": return "Member"
        case "restricted_member": return "Restricted member"
        case "guest": return "Guest"
        case "service_provider": return "Service provider"
        default: return nil
        }
    }
}

// MARK: - Units

extension MyHomesListViewModel {
    /// "301" reads "Unit 301"; a unit stored with its own designator
    /// ("Apt 4B", "Unit 12", "#3") stays as it is instead of "Unit Apt 4B".
    static func unitText(_ unit: String) -> String {
        unit.range(of: unitDesignatorPattern, options: [.regularExpression, .caseInsensitive]) == nil ? "Unit \(unit)" : unit
    }

    /// USPS secondary-unit designators (and their long forms), or a leading "#".
    private static let unitDesignatorPattern = "^(#|(" + [
        "apt", "apartment", "unit", "ste", "suite", "bldg", "building", "fl", "floor", "rm", "room",
        "lot", "spc", "space", "trlr", "trailer", "ph", "penthouse", "bsmt", "basement", "dept", "ofc",
        "office", "lowr", "lower", "uppr", "upper", "frnt", "front", "rear", "side", "pier", "slip",
        "hngr", "hangar", "lbby", "lobby", "key", "stop"
    ].joined(separator: "|") + #")(?=[\s.#0-9]|$))"#
}

// MARK: - Row footers

extension MyHomesListViewModel {
    /// What a Home the person only asked for waits on; a request the household turned down says so.
    static func pendingChip(_ pending: PendingVerification?, entry: MyHome, review: String?) -> RowChip? {
        guard let pending else { return nil }
        if pending == .residency, entry.requestStatus == "rejected" {
            return RowChip(text: "Request not accepted", icon: .xCircle, tint: .status(.error))
        }
        return RowChip(text: review ?? "Verification in progress", icon: .clock, tint: .status(.warning))
    }

    /// The row opens a Home's overview, not its tasks or a step of its verification.
    func opensOverview(_ rowId: String) -> Bool {
        overviewIds.contains(rowId)
    }

    /// A claim (ownership, or a renter's residency document) is already filed
    /// for this Home. Its status lives in the Waiting Room (which also offers
    /// "Update evidence"), not a blank upload.
    private func showsClaimStatus(_ entry: MyHome) -> Bool {
        entry.pendingClaimId != nil && onOpenWaitingRoom != nil
    }

    private func footer(for entry: MyHome, pending: PendingVerification?, revision: Int) -> RowFooter? {
        // A resident (e.g. address-verified by mail) whose ownership claim or residency document still waits.
        if entry.accessKind == "shared", showsClaimStatus(entry) {
            let action = RowFooterAction(
                title: entry.hasPendingOwnershipClaim ? "Check ownership claim" : "Check residency status",
                icon: .arrowRight,
                variant: .ghost,
                identifier: "myHomes.row_\(entry.id).claim"
            ) { [weak self] in
                Task<Void, Never> { @MainActor in
                    guard let self, self.current(revision) else { return }
                    self.onOpenWaitingRoom?(entry.id)
                }
            }
            return RowFooter(actions: [action])
        }
        let ownerAction = showsClaimStatus(entry) ? "Check ownership claim" : "Continue ownership verification"
        let footerTitle = entry
            .accessKind == "private_setup" ? "Home tasks" : pending == .owner ? ownerAction : pending == .residency ?
            "Check residency status" : nil
        return footerTitle.map { text in
            let action = RowFooterAction(
                title: text,
                icon: .arrowRight,
                variant: .primary,
                identifier: "myHomes.row_\(entry.id).continue"
            ) { [weak self] in
                Task<Void, Never> { @MainActor in self?.open(entry, revision: revision) }
            }
            var actions = [action]
            if entry.accessKind == "private_setup", onVerifyResidency != nil {
                actions.append(RowFooterAction(
                    title: "Check status",
                    icon: .shieldCheck,
                    variant: .ghost,
                    identifier: "myHomes.row_\(entry.id).verification"
                ) { [weak self] in
                    Task<Void, Never> { @MainActor in
                        guard let self, self.current(revision) else { return }
                        if self.showsClaimStatus(entry) {
                            self.onOpenWaitingRoom?(entry.id)
                        } else {
                            self.onVerifyResidency?(entry.id)
                        }
                    }
                })
            }
            return RowFooter(actions: actions)
        }
    }
}

extension MyHomesListViewModel {
    /// The app went to the background. A list whose every Home may show before
    /// its re-check (an owner's, a household member's, a private setup, or one
    /// the person asked to claim or join), or no Homes at all, stays on screen
    /// for the app switcher and the first frame back; a list with a guest's or
    /// expiring access blanks until the server answers (founder decision 3).
    /// Coming back re-reads either way.
    func suspendInBackground() {
        guard state.showsContent, entries.allSatisfy(\.showsInListBeforeRecheck), isCurrent else {
            suspend()
            return
        }
        generation += 1
        visible = false
        pendingEvent = nil
        actionError = nil
    }
}

private extension MyHomesListViewModel {
    /// The first page is a store entry; later pages are not.
    static func firstRequests(store: ScreenStore, force: Bool) async throws -> PersonalHomeResidencyPage {
        try await store.load(
            residencyPage(cursor: nil),
            as: PersonalHomeResidencyPage.self,
            kind: .homes,
            topics: [ScreenTopic.homes],
            force: force
        ).value
    }

    static func residencyPage(cursor: String?) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/homes/my-residency",
            query: cursor.map { ["after": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    static let checkingRequests = "Checking residency requests…"

    /// On a big screen the note that the requests are being read is a line under the Homes, not a row: with a second row
    /// the list would have more than one to pick from, and someone's only Home wouldn't open beside it by itself.
    var checksRequestsUnderHomes: Bool {
        loadingHistory && WideLayout.isBigScreen && !entries.isEmpty
    }

    func homesSection(revision: Int) -> RowSection {
        RowSection(
            id: "homes",
            footer: checksRequestsUnderHomes ? Self.checkingRequests : nil,
            rows: entries.map { row(for: $0, revision: revision) }
        )
    }

    func render(revision: Int) {
        guard current(revision) else { return }
        if homesError != nil, historyError != nil, entries.isEmpty, requests.isEmpty, shownClaims.isEmpty {
            state = .error(message: "Your Homes and residency requests could not be checked. Retry.")
            return
        }
        var sections = claimSections(revision: revision)
        if !entries.isEmpty {
            sections.append(homesSection(revision: revision))
        }
        if let homesError {
            sections.append(RowSection(id: "homes-error", rows: [
                recoveryRow(
                    id: "homes-retry",
                    message: homesError,
                    title: "Retry saved Homes",
                    revision: revision,
                    refreshAll: true
                )
            ]))
        }
        let represented = Set(entries.filter { Self.pendingVerification(for: $0) == .residency }.map(\.id))
        var history = requests.filter { !represented.contains($0.homeId ?? "") }.map { request in
            let open: @Sendable () -> Void = { [weak self] in
                Task { @MainActor in
                    guard let self, self.current(revision), let homeId = request.homeId else { return }
                    self.onVerifyResidency?(homeId)
                }
            }
            return RowModel(
                id: "residency-request_" + request.id,
                title: request.label,
                subtitle: request.reviewLabel,
                template: .avatarKebab,
                leading: .typeIcon(.home, background: Theme.Color.homeBg, foreground: Theme.Color.home),
                trailing: request.homeId == nil ? .none : .chevron,
                onTap: open,
                body: request.homeId == nil ? "This saved request is no longer linked to a Home."
                    : "Your submitted request. Check current status before continuing.",
                footer: request.homeId.map { _ in
                    RowFooter(actions: [
                        RowFooterAction(
                            title: "Check residency status",
                            icon: .arrowRight,
                            variant: .primary,
                            identifier: "myResidency.request_" + request.id + ".continue",
                            handler: open
                        )
                    ])
                }
            )
        }
        if loadingHistory {
            if !checksRequestsUnderHomes {
                history.append(RowModel(id: "residency-loading", title: Self.checkingRequests, template: .avatarKebab))
            }
        } else if let historyError {
            history.append(recoveryRow(id: "residency-retry", message: historyError, title: "Retry residency requests", revision: revision))
        } else if nextCursor != nil {
            history.append(recoveryRow(
                id: "residency-more",
                message: "More personal requests are available.",
                title: "Load more requests",
                revision: revision
            ))
        }
        if !history.isEmpty {
            sections.append(RowSection(
                id: "residency-history",
                header: "Homes you asked to join",
                footer: "You see a home once somebody there lets you in, or you have shown that you live there.",
                rows: history
            ))
        }
        sections += refusedSections(revision: revision)
        state = sections.isEmpty ? .empty(nothingSaved) : .loaded(sections: sections, hasMore: false)
    }

    var nothingSaved: ListOfRowsState.EmptyContent {
        ListOfRowsState.EmptyContent(
            icon: .home,
            headline: "No saved Homes yet",
            subcopy: "Add a Home to organize your private tasks, or continue a household invitation.",
            ctaTitle: "Add a home",
            onCTA: onAddHome
        )
    }

    func recoveryRow(id: String, message: String, title: String, revision: Int, refreshAll: Bool = false) -> RowModel {
        let action: @Sendable () -> Void = { [weak self] in
            Task { @MainActor in
                guard let self, self.current(revision) else { return }
                if refreshAll { await self.refresh() } else { await self.loadHistory(revision: revision, cursor: self.nextCursor) }
            }
        }
        return RowModel(
            id: id,
            title: message,
            template: .avatarKebab,
            onTap: action,
            footer: RowFooter(actions: [
                RowFooterAction(
                    title: title,
                    icon: .arrowRight,
                    variant: .primary,
                    identifier: "myHomes." + id,
                    handler: action
                )
            ])
        )
    }
}

// MARK: - Claims in review

private extension MyHomesListViewModel {
    /// Claims in review for a Home the list doesn't show already. A private
    /// setup is not a verification receipt, so its claim still shows (web).
    var shownClaims: [OwnershipClaimDTO] {
        let listed = Set(entries.filter { $0.accessKind != "private_setup" }.map(\.id))
        let shared = Set(entries.filter { $0.accessKind == "shared" }.map(\.id))
        return claims.filter { $0.isInReview && (!listed.contains($0.homeId) || ($0.claimType == "owner" && shared.contains($0.homeId))) }
    }

    func loadClaims(_ read: Task<MyOwnershipClaimsResponse, any Error>, revision: Int) async {
        do {
            try scope.requireCurrent()
            let response = try await read.value
            guard current(revision), !Task.isCancelled else { return }
            claims = response.claims
            refused = response.refusedClaims(beside: entries)
            claimsError = nil
        } catch {
            guard current(revision) else { return }
            if ScreenStore.isRefusal(error) {
                claims = []
                refused = []
            }
            claimsError = "Your claims could not be checked. Retry."
        }
    }

    /// "Verification in progress" comes first, as on web My Homes.
    func claimSections(revision: Int) -> [RowSection] {
        var rows = shownClaims.map { claimRow(for: $0, revision: revision) }
        if let claimsError {
            rows.append(recoveryRow(id: "claims-retry", message: claimsError, title: "Retry claims", revision: revision, refreshAll: true))
        }
        return rows.isEmpty ? [] : [RowSection(id: "claims", header: "Verification in progress", rows: rows)]
    }

    func refusedSections(revision: Int) -> [RowSection] {
        guard !refused.isEmpty else { return [] }
        return [RowSection(id: "refused", header: "Not approved", rows: refused.map { refusedRow(for: $0, revision: revision) })]
    }

    /// What was turned down, why, and the way on: where the notice about it leads.
    func refusedRow(for claim: RefusedClaimDTO, revision: Int) -> RowModel {
        let open: @Sendable () -> Void = { [weak self] in
            Task { @MainActor in
                guard let self, self.current(revision) else { return }
                if claim.isResident { self.onSendResidencyDocument?(claim.homeId) } else { self.onUploadOwnershipEvidence?(claim.homeId) }
            }
        }
        let waits = claim.waits()
        let words = [claim.words, claim.quotedReason, waits].compactMap { $0 }.joined(separator: " ")
        return RowModel(
            id: "refused_" + claim.id,
            title: claim.home?.street ?? "Home",
            subtitle: claim.home?.locality,
            template: .avatarKebab,
            leading: .typeIcon(.home, background: Theme.Color.homeBg, foreground: Theme.Color.home),
            trailing: .none,
            body: words,
            footer: waits != nil ? nil : RowFooter(actions: [
                RowFooterAction(
                    title: "Send another document",
                    icon: .arrowRight,
                    variant: .primary,
                    identifier: "myHomes.refused_\(claim.id).again",
                    handler: open
                )
            ]),
            bodyText: AttributedString(words)
        )
    }

    /// The address claimed, the claim's kind and what it waits on. It opens
    /// the claim's Waiting Room: its checklist, documents and withdraw.
    func claimRow(for claim: OwnershipClaimDTO, revision: Int) -> RowModel {
        let open: @Sendable () -> Void = { [weak self] in
            Task { @MainActor in
                guard let self, self.current(revision) else { return }
                self.onOpenWaitingRoom?(claim.homeId)
            }
        }
        return RowModel(
            id: "claim_" + claim.id,
            title: claim.home?.street ?? "Home",
            subtitle: [claim.kindLabel, claim.home?.locality].compactMap { $0 }.joined(separator: " · "),
            template: .avatarKebab,
            leading: .typeIcon(.home, background: Theme.Color.homeBg, foreground: Theme.Color.home),
            trailing: .chevron,
            onTap: open,
            body: "This claim does not grant household access.",
            chips: [RowChip(text: claim.waitingLabel, icon: .clock, tint: .status(.warning))],
            wrapChips: true,
            footer: RowFooter(actions: [
                RowFooterAction(
                    title: "Check claim status",
                    icon: .arrowRight,
                    variant: .primary,
                    identifier: "myHomes.claim_\(claim.id).continue",
                    handler: open
                )
            ])
        )
    }
}

extension OwnershipClaimDTO {
    /// A Pantopus reviewer asked for more and no document answered it yet (the web says the same).
    static let infoRequestLabel = "Pantopus asked for more"

    /// "Ownership claim", or "Residency claim" for a renter's residency document.
    var kindLabel: String {
        claimType == "resident" ? "Residency claim" : "Ownership claim"
    }

    /// What the claim waits on, as web My Homes says it.
    var waitingLabel: String {
        if let ownerWaitingLabel { return ownerWaitingLabel }
        if openInfoRequest != nil { return Self.infoRequestLabel }
        if let approval { return WaitingRoomApproval.summary(approval) }
        switch hasEvidence {
        case false?: return "Document needed"
        case true?: return "Under review"
        case nil: return "Check document status"
        }
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
