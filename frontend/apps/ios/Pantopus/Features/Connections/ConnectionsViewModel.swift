//
//  ConnectionsViewModel.swift
//  Pantopus
//
//  T5.2.3 — Connections. Drives the Connections center against the
//  shared `ListOfRows` archetype with the new design contract:
//
//    - Three equal-width tabs: "All (N)" / "Neighbors (N)" / "Pending (N)".
//    - Top-bar trailing `user-plus` icon invites somebody from the contacts (onInvite); the round button and an
//      empty list find people on Pantopus (onFindPeople).
//    - Search bar between the top bar and tab strip; filter is applied
//      client-side over the loaded rows on each tab.
//    - Each row uses Shape F:
//        - 44pt avatar with stable per-user gradient + optional verified
//          check overlay.
//        - Title: display name.
//        - Subtitle: locality ("city · state") prefixed by map-pin.
//        - Body: per-row interaction line ("Connected 3w ago") prefixed
//          by the matching interaction icon.
//        - Trailing: 38pt circular message-CTA on All / Neighbors,
//          stacked Accept / Ignore on Pending.
//    - Empty states per tab (matching the design's empty frame copy).
//
//  S5 (RN parity, `src/app/connections.tsx:16-21,70-82,126-148`) adds
//  the Sent + Blocked tabs, the per-row Remove (disconnect, confirmed)
//  and Unblock actions.
//
//  Backend (verified against `backend/routes/relationships.js`):
//    - `GET /api/relationships`                    :622 → Accepted list
//    - `GET /api/relationships/requests/pending`   :669 → Pending tab
//    - `GET /api/relationships/requests/sent`      :698 → Sent tab
//    - `GET /api/relationships/blocked`            :727 → Blocked tab
//    - `POST /api/relationships/:id/accept`        :217 → Accept
//    - `POST /api/relationships/:id/reject`        :295 → Ignore
//    - `DELETE /api/relationships/:id`             :578 → Remove
//    - `POST /api/relationships/:id/unblock`       :522 → Unblock
//
//  Two GETs fire in parallel on initial load; subsequent tab switches
//  segment over the cached payload (no extra fetch). Accept, Ignore,
//  Remove and Unblock wait for the server: the row stays with a busy
//  label until it answers, and a refusal leaves the lists as they were.
//

import Foundation
import Observation
import SwiftUI

// swiftlint:disable file_length type_body_length

/// Stable tab ids — public so the screen + tests can address them
/// without sprinkling string literals.
public enum ConnectionsTab {
    public static let all = "all"
    public static let neighbors = "neighbors"
    public static let pending = "pending"
    /// S5 — outbound requests still awaiting a decision. RN
    /// `src/app/connections.tsx:19`.
    public static let sent = "sent"
    /// S5 — people the viewer has blocked. RN
    /// `src/app/connections.tsx:20`.
    public static let blocked = "blocked"

    /// The tab a `connections?tab=` link opens. A connection request links
    /// `/app/connections?tab=requests` (backend `notificationService.js`), which
    /// is the Pending tab here; anything unknown opens All.
    public static func linked(_ tab: String?) -> String {
        guard let tab = tab?.lowercased() else { return all }
        if tab == "requests" { return pending }
        return [neighbors, pending, sent, blocked].contains(tab) ? tab : all
    }
}

/// Pending "remove this connection?" confirmation. Names the person so
/// the dialog copy can't be mistaken for a generic destructive prompt.
public struct ConnectionRemovalRequest: Sendable, Identifiable, Hashable {
    public let id: String
    public let displayName: String

    public init(id: String, displayName: String) {
        self.id = id
        self.displayName = displayName
    }
}

/// Routing payload emitted by the Connections row's message-CTA. The
/// host (`HubTabRoot`) maps this onto a `HubRoute.chatConversation`
/// push.
public struct ConnectionsChatTarget: Sendable, Hashable {
    public let userId: String
    public let displayName: String
    public let initials: String
    public let verified: Bool

    public init(userId: String, displayName: String, initials: String, verified: Bool) {
        self.userId = userId
        self.displayName = displayName
        self.initials = initials
        self.verified = verified
    }
}

/// Six-tone palette for the per-user avatar gradient. Stable mapping
/// from user id keeps the same person always rendering the same color.
public enum ConnectionAvatarTone: Sendable, Hashable, CaseIterable {
    case sky, teal, amber, rose, violet, slate

    /// Pick a deterministic tone for the given identifier so the same
    /// user renders the same color across sessions.
    public static func tone(for id: String) -> ConnectionAvatarTone {
        let palette = ConnectionAvatarTone.allCases
        let hash = id.unicodeScalars.reduce(0) { $0 &+ Int($1.value) }
        let index = abs(hash) % palette.count
        return palette[index]
    }

    public var gradient: GradientPair {
        // Each pair walks from a lighter to a darker shade of the same
        // hue. Only existing design tokens are used — no deep variants
        // exist for the semantic / identity scales today, so those
        // collapse the gradient onto two adjacent existing tokens.
        switch self {
        case .sky: GradientPair(start: Theme.Color.primary500, end: Theme.Color.primary700)
        case .teal: GradientPair(start: Theme.Color.success, end: Theme.Color.home)
        case .amber: GradientPair(start: Theme.Color.warning, end: Theme.Color.handyman)
        case .rose: GradientPair(start: Theme.Color.error, end: Theme.Color.vehicles)
        case .violet: GradientPair(start: Theme.Color.business, end: Theme.Color.goods)
        case .slate: GradientPair(start: Theme.Color.appTextSecondary, end: Theme.Color.appTextStrong)
        }
    }
}

@Observable
@MainActor
public final class ConnectionsViewModel: ListOfRowsDataSource {
    // MARK: - Public state

    public let title = "Connections"

    public var topBarAction: TopBarAction? {
        TopBarAction(
            icon: .userPlus,
            accessibilityLabel: "Invite someone"
        ) { [weak self] in
            MainActor.assumeIsolated { self?.onInvite() }
        }
    }

    public var tabs: [ListOfRowsTab] {
        [
            ListOfRowsTab(id: ConnectionsTab.all, label: "All", count: filteredAccepted.count),
            ListOfRowsTab(
                id: ConnectionsTab.neighbors,
                label: "Near you",
                count: filteredNeighbors.count
            ),
            ListOfRowsTab(id: ConnectionsTab.pending, label: "Pending", count: filteredPending.count),
            ListOfRowsTab(id: ConnectionsTab.sent, label: "Sent", count: filteredSent.count),
            ListOfRowsTab(id: ConnectionsTab.blocked, label: "Blocked", count: filteredBlocked.count)
        ]
    }

    /// Row awaiting disconnect confirmation. `nil` = no dialog.
    public var pendingRemoval: ConnectionRemovalRequest?

    public var selectedTab: String = ConnectionsTab.all {
        didSet {
            guard oldValue != selectedTab else { return }
            rebuild()
        }
    }

    public var fab: FABAction? {
        FABAction(
            icon: .search,
            accessibilityLabel: "Find people",
            variant: .secondaryCreate
        ) { [weak self] in
            MainActor.assumeIsolated { self?.onFindPeople() }
        }
    }

    public private(set) var state: ListOfRowsState = .loading

    public var searchBar: SearchBarConfig? {
        // The SwiftUI binding setter runs on MainActor; the `@Sendable`
        // closure shape lets us call back into the VM directly without
        // an extra Task hop.
        SearchBarConfig(
            placeholder: "Search by name or area",
            text: searchText
        ) { [weak self] value in
            MainActor.assumeIsolated { self?.updateSearch(value) }
        }
    }

    /// Live search query; bound to the search bar.
    public private(set) var searchText: String = ""

    /// Why a connection change didn't go through. The lists stay as they
    /// were; the shell shows it as a toast and clears it.
    public var refreshFailureMessage: String?

    // MARK: - Dependencies

    private let api: APIClient
    /// The lists as last read (Other people: fresh 5 minutes, not saved on
    /// the phone). Coming back inside the window shows them with no request;
    /// your own changes here and on profiles mark them out of date, and so
    /// does a connection request or acceptance arriving.
    private let store: ScreenStore
    private let onMessage: @MainActor (ConnectionsChatTarget) -> Void
    private let onFindPeople: @MainActor () -> Void
    private let onInvite: @MainActor () -> Void
    private let onOpenProfile: @MainActor (String) -> Void
    private let onOpenBlockedUsers: @MainActor () -> Void
    private let now: @Sendable () -> Date
    private let calendar: Calendar
    private let timeZone: TimeZone

    private var accepted: [RelationshipDTO] = []
    private var pending: [PendingRequestDTO] = []
    private var sent: [SentRequestDTO] = []
    private var blocked: [BlockedRelationshipDTO] = []
    private var loadedOnce: Bool = false
    /// Rows whose change the server hasn't answered yet, with the label
    /// their trailing slot shows meanwhile ("Accepting…").
    private var actions: [String: String] = [:]
    /// Counts started changes: a read that began before one can't put back
    /// the lists it changed.
    private var changesStarted = 0

    init(
        api: APIClient = .shared,
        initialTab: String? = nil,
        onMessage: @escaping @MainActor (ConnectionsChatTarget) -> Void = { _ in },
        onFindPeople: @escaping @MainActor () -> Void = {},
        onInvite: @escaping @MainActor () -> Void = {},
        onOpenProfile: @escaping @MainActor (String) -> Void = { _ in },
        onOpenBlockedUsers: @escaping @MainActor () -> Void = {},
        now: @escaping @Sendable () -> Date = { Date() },
        calendar: Calendar = .current,
        timeZone: TimeZone = .current
    ) {
        self.api = api
        selectedTab = ConnectionsTab.linked(initialTab)
        self.onMessage = onMessage
        self.onFindPeople = onFindPeople
        self.onInvite = onInvite
        self.onOpenProfile = onOpenProfile
        self.onOpenBlockedUsers = onOpenBlockedUsers
        self.now = now
        self.calendar = calendar
        self.timeZone = timeZone
        store = ScreenStore.store(for: api)
        showStoredCopy()
    }

    // MARK: - ListOfRowsDataSource

    /// Showing the screen: the lists as last read at once, then a quiet
    /// re-read of whichever is out of date.
    public func load() async {
        if !loadedOnce { state = .loading }
        await fetchAll(force: false)
    }

    public func refresh() async {
        await fetchAll(force: true)
    }

    /// The store's copies of the lists, if it holds the accepted list.
    private func showStoredCopy() {
        guard let connections = storedConnections() else { return }
        accepted = connections
        pending = store.peek(RelationshipsEndpoints.pending, as: PendingRequestsResponse.self)?.value.requests ?? []
        sent = store.peek(ConnectionsEndpoints.sentRequests, as: SentRequestsResponse.self)?.value.requests ?? []
        blocked = store.peek(ConnectionsEndpoints.blocked, as: BlockedRelationshipsResponse.self)?.value.blocked ?? []
        loadedOnce = true
        rebuild()
    }

    /// Every page of the accepted list the store holds; nil while one is missing.
    private func storedConnections() -> [RelationshipDTO]? {
        var people: [RelationshipDTO] = []
        while let page = store.peek(RelationshipsEndpoints.accepted(offset: people.count), as: RelationshipsListResponse.self) {
            people += page.value.relationships
            if page.value.relationships.count < RelationshipsEndpoints.pageSize { return people }
        }
        return nil
    }

    /// Your change went through: the next showing reads the lists again.
    private func listsChanged() {
        store.markStale(topics: [ScreenTopic.connections])
    }

    private func read<Value: Decodable & Sendable>(_ endpoint: Endpoint, as type: Value.Type, force: Bool) async throws -> Value {
        let started = changesStarted
        let value = try await store.load(endpoint, as: type, kind: .otherPeople, topics: [ScreenTopic.connections], force: force).value
        // A change started meanwhile: this reply may be from before it.
        guard changesStarted == started else { throw CancellationError() }
        return value
    }

    public func loadMoreIfNeeded() async {
        // Every page is read at once, so the search looks through all of them.
    }

    // MARK: - Search

    /// Update the live search query. The view layer wires this to the
    /// shared `SearchBarConfig.onChange` callback; tests call it
    /// directly to avoid the SwiftUI binding round-trip.
    public func updateSearch(_ value: String) {
        guard searchText != value else { return }
        searchText = value
        rebuild()
    }

    // MARK: - Accept / Reject (confirmed by the server)

    /// Accept a pending request. It stays in Pending as "Accepting…" until
    /// the server confirms, then moves to All.
    public func accept(requestId: String) async {
        guard let request = pending.first(where: { $0.id == requestId }),
              let user = request.requester else { return }
        await change(
            requestId,
            busy: "Accepting…",
            failure: "Couldn't accept the request.",
            RelationshipsEndpoints.accept(id: requestId)
        ) {
            // The guidance card "You're connected" follows in Messages.
            GuidanceCenter.shared.pend(.doneConnected)
            let acceptedAt = Self.iso8601String(from: now())
            pending.removeAll { $0.id == requestId }
            accepted.removeAll { $0.id == requestId }
            accepted.insert(
                RelationshipDTO(
                    id: requestId,
                    status: "accepted",
                    createdAt: request.createdAt,
                    respondedAt: acceptedAt,
                    acceptedAt: acceptedAt,
                    blockedBy: nil,
                    direction: "received",
                    otherUser: user
                ),
                at: 0
            )
        }
        // Connected people read each other's whole name: the row has it at once, not only at the next visit.
        guard accepted.contains(where: { $0.id == requestId }) else { return }
        let shown = accepted
        guard await fetchAccepted(force: true) else { return }
        if !accepted.contains(where: { $0.id == requestId }) { accepted = shown }
        rebuild()
    }

    /// Decline / ignore a pending request. It stays as "Ignoring…" until the
    /// server confirms.
    public func reject(requestId: String) async {
        guard pending.contains(where: { $0.id == requestId }) else { return }
        await change(
            requestId,
            busy: "Ignoring…",
            failure: "Couldn't ignore the request.",
            RelationshipsEndpoints.reject(id: requestId)
        ) {
            pending.removeAll { $0.id == requestId }
        }
    }

    // MARK: - Remove (disconnect) / Unblock

    /// Ask for confirmation before disconnecting. The screen renders a
    /// `confirmationDialog` off `pendingRemoval`; RN shows the same
    /// Cancel / Remove alert (`src/app/connections.tsx:70-77`).
    public func requestRemoval(relationshipId: String) {
        guard actions[relationshipId] == nil,
              let rel = accepted.first(where: { $0.id == relationshipId }) else { return }
        pendingRemoval = ConnectionRemovalRequest(
            id: relationshipId,
            displayName: Self.displayName(for: rel.otherUser) ?? "this connection"
        )
    }

    /// Dismiss the confirmation without disconnecting.
    public func cancelRemoval() {
        pendingRemoval = nil
    }

    /// Run the confirmed disconnect for the request the dialog showed. The
    /// dialog's dismissal clears `pendingRemoval` before this task runs.
    public func confirmRemoval(_ request: ConnectionRemovalRequest) async {
        pendingRemoval = nil
        await disconnect(relationshipId: request.id)
    }

    /// `DELETE /api/relationships/:id`. The row stays as "Removing…" until
    /// the server confirms.
    public func disconnect(relationshipId: String) async {
        guard accepted.contains(where: { $0.id == relationshipId }) else { return }
        await change(
            relationshipId,
            busy: "Removing…",
            failure: "Couldn't remove the connection.",
            ConnectionsEndpoints.disconnect(id: relationshipId)
        ) {
            accepted.removeAll { $0.id == relationshipId }
        }
    }

    /// `POST /api/relationships/:id/unblock`. The row stays in Blocked as
    /// "Unblocking…" until the server confirms. The backend deletes the row
    /// outright, so nothing moves into Connections.
    public func unblock(relationshipId: String) async {
        guard blocked.contains(where: { $0.id == relationshipId }) else { return }
        await change(
            relationshipId,
            busy: "Unblocking…",
            failure: "Couldn't unblock the connection.",
            ConnectionsEndpoints.unblock(id: relationshipId)
        ) {
            blocked.removeAll { $0.id == relationshipId }
        }
    }

    /// Runs one connection change. The row keeps its place with `busy` in its
    /// trailing slot, and repeat taps do nothing, until the server answers.
    /// A confirmed change is applied; a refusal leaves the lists as they
    /// were and says why.
    private func change(
        _ id: String,
        busy: String,
        failure: String,
        _ endpoint: Endpoint,
        confirmed: () -> Void
    ) async {
        guard actions[id] == nil else { return }
        actions[id] = busy
        changesStarted += 1
        refreshFailureMessage = nil
        rebuild()
        Self.announce(busy)
        do {
            let _: RelationshipActionEcho = try await api.request(endpoint)
            actions[id] = nil
            confirmed()
            listsChanged()
        } catch {
            actions[id] = nil
            let message = (error as? APIError)?.errorDescription ?? failure
            refreshFailureMessage = message
            Self.announce(message)
        }
        rebuild()
    }

    /// The trailing label of a row whose change the server hasn't answered.
    private func busyTrailing(_ id: String) -> RowTrailing? {
        actions[id].map { .statusChip(text: $0, variant: .warning) }
    }

    /// VoiceOver says it in full even while the row under its cursor changes.
    private static func announce(_ text: String) {
        var announcement = AttributedString(text)
        announcement.accessibilitySpeechAnnouncementPriority = .high
        AccessibilityNotification.Announcement(announcement).post()
    }

    // MARK: - Fetching

    private func fetchAll(force: Bool) async {
        // A change waiting for the server keeps the lists as they are.
        guard actions.isEmpty else { return }
        let started = changesStarted
        async let acceptedTask = fetchAccepted(force: force)
        async let pendingTask = fetchPending(force: force)
        async let sentTask = fetchSent(force: force)
        async let blockedTask = fetchBlocked(force: force)
        let (acceptedResult, pendingResult) = await (acceptedTask, pendingTask)
        let (sentResult, blockedResult) = await (sentTask, blockedTask)
        // Replies that may be from before a change aren't shown (`read`).
        guard changesStarted == started else { return }
        if !acceptedResult, !pendingResult, !sentResult, !blockedResult {
            // Everything failed → surface the error banner. Its Try again calls
            // load(), so nothing counts as loaded until a fetch succeeds.
            loadedOnce = false
            state = .error(message: "Couldn't load your connections. Try again.")
            return
        }
        loadedOnce = true
        rebuild()
    }

    private func fetchSent(force: Bool) async -> Bool {
        do {
            let response = try await read(ConnectionsEndpoints.sentRequests, as: SentRequestsResponse.self, force: force)
            sent = response.requests
            return true
        } catch {
            return false
        }
    }

    private func fetchBlocked(force: Bool) async -> Bool {
        do {
            let response = try await read(ConnectionsEndpoints.blocked, as: BlockedRelationshipsResponse.self, force: force)
            blocked = response.blocked
            return true
        } catch {
            return false
        }
    }

    private func fetchAccepted(force: Bool) async -> Bool {
        do {
            accepted = try await RelationshipsEndpoints.allAccepted { page in
                try await read(page, as: RelationshipsListResponse.self, force: force)
            }
            return true
        } catch {
            return false
        }
    }

    private func fetchPending(force: Bool) async -> Bool {
        do {
            let response = try await read(RelationshipsEndpoints.pending, as: PendingRequestsResponse.self, force: force)
            pending = response.requests
            return true
        } catch {
            return false
        }
    }

    // MARK: - State projection

    private var filteredAccepted: [RelationshipDTO] {
        applySearch(accepted) { rel in
            Self.searchableText(for: rel.otherUser)
        }
    }

    /// Neighbors = accepted relationships where the other user has
    /// populated a city. The current backend doesn't expose a richer
    /// "neighbor verified" signal, so locality presence is the honest
    /// stand-in until that lands.
    private var neighborsAccepted: [RelationshipDTO] {
        accepted.filter { ($0.otherUser?.city ?? "").isEmpty == false }
    }

    private var filteredNeighbors: [RelationshipDTO] {
        applySearch(neighborsAccepted) { rel in
            Self.searchableText(for: rel.otherUser)
        }
    }

    private var filteredPending: [PendingRequestDTO] {
        applySearch(pending) { req in
            Self.searchableText(for: req.requester)
        }
    }

    private var filteredSent: [SentRequestDTO] {
        applySearch(sent) { req in
            Self.searchableText(for: req.addressee)
        }
    }

    private var filteredBlocked: [BlockedRelationshipDTO] {
        applySearch(blocked) { rel in
            Self.searchableText(for: rel.blockedUser)
        }
    }

    private func applySearch<T>(_ items: [T], by text: (T) -> String) -> [T] {
        let words = SearchWords(searchText)
        return words.isEmpty ? items : items.filter { words.match(text($0)) }
    }

    private func rebuild() {
        // Nothing read yet (or every read failed): the loading or error state
        // stays, whatever the search or tab.
        guard loadedOnce else { return }
        let rows: [RowModel] = switch selectedTab {
        case ConnectionsTab.pending:
            filteredPending.map { rowForPending($0) }
        case ConnectionsTab.sent:
            filteredSent.map { rowForSent($0) }
        case ConnectionsTab.blocked:
            filteredBlocked.map { rowForBlocked($0) }
        case ConnectionsTab.neighbors:
            filteredNeighbors.map { rowForAccepted($0) }
        default:
            filteredAccepted.map { rowForAccepted($0) }
        }
        if rows.isEmpty {
            let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
            state = .empty(query.isEmpty ? emptyContent(for: selectedTab) : noMatchesContent(for: query))
            return
        }
        let section = RowSection(id: "connections", rows: rows)
        state = .loaded(sections: [section], hasMore: false)
    }

    /// The search filtered this tab down to nothing.
    private func noMatchesContent(for query: String) -> ListOfRowsState.EmptyContent {
        ListOfRowsState.EmptyContent(
            icon: .search,
            headline: "No matches",
            subcopy: "No one here matches \u{201C}\(query)\u{201D}. Try another name or area."
        )
    }

    private func emptyContent(for tab: String) -> ListOfRowsState.EmptyContent {
        switch tab {
        case ConnectionsTab.pending:
            ListOfRowsState.EmptyContent(
                icon: .mailbox,
                headline: "No pending requests",
                subcopy: "When someone sends you a connection request, it'll show up here."
            )
        case ConnectionsTab.sent:
            ListOfRowsState.EmptyContent(
                icon: .send,
                headline: "No sent requests",
                subcopy: "Requests you send will appear here until accepted or declined."
            )
        case ConnectionsTab.blocked:
            // This tab lists blocked connections only; a block from a profile or a chat
            // lives in Settings → Blocked users (as on the web), so say so and link there.
            ListOfRowsState.EmptyContent(
                icon: .ban,
                headline: "No blocked connections",
                subcopy: "People you blocked from their profile or a chat are in Blocked users, "
                    + "where you can unblock them.",
                ctaTitle: "Open Blocked users",
                onCTA: { [weak self] in
                    Task { @MainActor in self?.onOpenBlockedUsers() }
                },
                tint: Theme.Color.appSurfaceSunken,
                accent: Theme.Color.appTextSecondary
            )
        case ConnectionsTab.neighbors:
            ListOfRowsState.EmptyContent(
                icon: .mapPin,
                headline: "No one near you yet",
                subcopy:
                "Connections who share their locality show up here. " +
                    "Invite someone near you or accept a nearby request to get started."
            )
        default:
            ListOfRowsState.EmptyContent(
                icon: .userPlus,
                headline: "No connections yet",
                subcopy:
                "Meet people with a verified home. Browse Pulse, reply to a post, " +
                    "or invite someone you know on the block.",
                ctaTitle: "Find people"
            ) { [weak self] in
                MainActor.assumeIsolated { self?.onFindPeople() }
            }
        }
    }

    // MARK: - Row mapping (pure projections, public for tests)

    public func rowForAccepted(_ rel: RelationshipDTO) -> RowModel {
        let user = rel.otherUser
        let displayName = Self.displayName(for: user) ?? "Member"
        let initials = Self.initials(for: user, displayName: displayName)
        // The relationship payload carries no verification, so the chat
        // this opens doesn't claim "Verified neighbor".
        let target = ConnectionsChatTarget(
            userId: user?.id ?? rel.id,
            displayName: displayName,
            initials: initials,
            verified: false
        )
        let acceptedAtRaw = rel.acceptedAt ?? rel.createdAt
        let body = "Connected " + (
            Self.formatRelativeTime(
                acceptedAtRaw,
                now: now(),
                calendar: calendar,
                timeZone: timeZone
            ) ?? "recently"
        )
        let busy = actions[rel.id] != nil
        let removal = busy ? nil : RowDestructiveAction(
            label: "Remove",
            identifier: "connections.row.\(rel.id).remove"
        ) { [weak self] in
            Task { @MainActor in self?.requestRemoval(relationshipId: rel.id) }
        }
        return RowModel(
            id: rel.id,
            title: displayName,
            subtitle: Self.localityText(user),
            template: .statusChip,
            leading: .avatarWithBadge(
                name: displayName,
                imageURL: Self.avatarURL(user),
                background: .gradient(ConnectionAvatarTone.tone(for: user?.id ?? rel.id).gradient),
                size: .large,
                // No verification in the relationship payload, so no check.
                verified: false
            ),
            trailing: busyTrailing(rel.id) ?? .circularAction(
                icon: .messageCircle,
                accessibilityLabel: "Message \(displayName)",
                background: Theme.Color.primary50,
                foreground: Theme.Color.primary600
            ) { [weak self] in
                MainActor.assumeIsolated { self?.onMessage(target) }
            },
            onTap: profileTap(user?.id, busy: busy),
            body: body,
            subtitleIcon: Self.localityText(user) == nil ? nil : .mapPin,
            bodyIcon: .userPlus,
            destructiveAction: removal,
            momentsUserId: user?.id
        )
    }

    /// Outbound request row — no actions, just the "Pending" status the
    /// RN screen shows (`src/app/connections.tsx:141-143`).
    public func rowForSent(_ request: SentRequestDTO) -> RowModel {
        let user = request.addressee
        let displayName = Self.displayName(for: user) ?? "Member"
        let body = "Sent " + (
            Self.formatRelativeTime(
                request.createdAt,
                now: now(),
                calendar: calendar,
                timeZone: timeZone
            ) ?? "just now"
        )
        return RowModel(
            id: request.id,
            title: displayName,
            subtitle: Self.localityText(user),
            template: .statusChip,
            leading: .avatarWithBadge(
                name: displayName,
                imageURL: Self.avatarURL(user),
                background: .gradient(ConnectionAvatarTone.tone(for: user?.id ?? request.id).gradient),
                size: .large,
                verified: false
            ),
            trailing: .statusChip(text: "Pending", variant: .warning),
            onTap: profileTap(user?.id),
            body: body,
            subtitleIcon: Self.localityText(user) == nil ? nil : .mapPin,
            bodyIcon: .clock,
            momentsUserId: user?.id
        )
    }

    /// Blocked row — trailing neutral "Unblock" pill, matching the
    /// A14.4 blocked-users treatment the shell already ships.
    public func rowForBlocked(_ rel: BlockedRelationshipDTO) -> RowModel {
        let user = rel.blockedUser
        let displayName = Self.displayName(for: user) ?? "Member"
        let body = "Blocked " + (
            Self.formatRelativeTime(
                rel.respondedAt ?? rel.createdAt,
                now: now(),
                calendar: calendar,
                timeZone: timeZone
            ) ?? "recently"
        )
        let relationshipId = rel.id
        return RowModel(
            id: rel.id,
            title: displayName,
            subtitle: Self.localityText(user),
            template: .statusChip,
            leading: .avatarWithBadge(
                name: displayName,
                imageURL: Self.avatarURL(user),
                background: .gradient(ConnectionAvatarTone.tone(for: user?.id ?? rel.id).gradient),
                size: .large,
                verified: false
            ),
            trailing: busyTrailing(rel.id) ?? .pillButton(label: "Unblock", tone: .neutral) { [weak self] in
                Task { @MainActor in await self?.unblock(relationshipId: relationshipId) }
            },
            body: body,
            subtitleIcon: Self.localityText(user) == nil ? nil : .mapPin,
            bodyIcon: .ban,
            note: rel.blockReason?.isEmpty == false ? rel.blockReason : nil
        )
    }

    public func rowForPending(_ request: PendingRequestDTO) -> RowModel {
        let user = request.requester
        let displayName = Self.displayName(for: user) ?? "Member"
        let body = "New request " + (
            Self.formatRelativeTime(
                request.createdAt,
                now: now(),
                calendar: calendar,
                timeZone: timeZone
            ) ?? "just now"
        )
        let requestId = request.id
        let busy = actions[requestId] != nil
        return RowModel(
            id: request.id,
            title: displayName,
            subtitle: Self.localityText(user),
            template: .statusChip,
            leading: .avatarWithBadge(
                name: displayName,
                imageURL: Self.avatarURL(user),
                background: .gradient(ConnectionAvatarTone.tone(for: user?.id ?? request.id).gradient),
                size: .large,
                verified: false
            ),
            trailing: busyTrailing(requestId) ?? .verticalActions(
                primary: VerticalAction(label: "Accept", variant: .primary) { [weak self] in
                    Task { @MainActor in await self?.accept(requestId: requestId) }
                },
                secondary: VerticalAction(label: "Ignore", variant: .ghost) { [weak self] in
                    Task { @MainActor in await self?.reject(requestId: requestId) }
                }
            ),
            onTap: profileTap(user?.id, busy: busy),
            body: body,
            subtitleIcon: Self.localityText(user) == nil ? nil : .mapPin,
            bodyIcon: .userPlus,
            note: request.note?.isEmpty == false ? request.note : nil,
            momentsUserId: user?.id
        )
    }

    /// A row opens the person's public profile, as web's Connections rows do.
    /// Blocked rows don't; a row without a user id has nothing to open, and
    /// neither does one whose change the server hasn't answered yet.
    private func profileTap(_ userId: String?, busy: Bool = false) -> @Sendable () -> Void {
        guard let userId, !userId.isEmpty, !busy else { return {} }
        return { [weak self] in
            MainActor.assumeIsolated { self?.onOpenProfile(userId) }
        }
    }

    // MARK: - Helpers (pure)

    static func displayName(for user: RelationshipUserDTO?) -> String? {
        guard let user else { return nil }
        if let name = user.name, !name.isEmpty { return name }
        if let first = user.firstName, !first.isEmpty {
            if let last = user.lastName, !last.isEmpty {
                return "\(first) \(last)"
            }
            return first
        }
        // Only a username the person chose stands in for a name.
        return MadeUpUsername.chosen(user.username)
    }

    static func initials(for user: RelationshipUserDTO?, displayName: String) -> String {
        let parts = displayName.split(separator: " ").prefix(2)
        let derived = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        if !derived.isEmpty { return derived }
        if let first = user?.firstName?.first.map(String.init),
           let last = user?.lastName?.first.map(String.init) {
            return (first + last).uppercased()
        }
        return String(displayName.prefix(2)).uppercased()
    }

    static func localityText(_ user: RelationshipUserDTO?) -> String? {
        guard let user else { return nil }
        let city = (user.city ?? "").trimmingCharacters(in: .whitespaces)
        let state = (user.state ?? "").trimmingCharacters(in: .whitespaces)
        switch (city.isEmpty, state.isEmpty) {
        case (false, false): return "\(city), \(state)"
        case (false, true): return city
        case (true, false): return state
        default: return nil
        }
    }

    static func avatarURL(_ user: RelationshipUserDTO?) -> URL? {
        guard let raw = user?.profilePictureURL, !raw.isEmpty else { return nil }
        return URL(string: raw)
    }

    static func searchableText(for user: RelationshipUserDTO?) -> String {
        var parts: [String] = []
        if let name = displayName(for: user) { parts.append(name) }
        if let username = user?.username { parts.append(username) }
        if let city = user?.city { parts.append(city) }
        if let state = user?.state { parts.append(state) }
        return parts.joined(separator: " ")
    }

    // MARK: - Date helpers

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

    private static let iso8601Encoder: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    public static func parseDate(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        return iso8601.date(from: raw) ?? iso8601NoFraction.date(from: raw)
    }

    public static func iso8601String(from date: Date) -> String {
        iso8601Encoder.string(from: date)
    }

    /// Format a relative-time string for the row body. Shorter forms
    /// only — the full `Yesterday` / weekday escalation matches
    /// Notifications.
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
