//
//  NewMessageViewModel.swift
//  Pantopus
//
//  Backs the New Message contact picker (T6.6b P25). Three sections
//  surface separate data sources:
//
//  - Connections — `GET /api/relationships?status=accepted` (existing
//    endpoint, same source as the Connections center).
//  - Recent — derived from `GET /api/chat/unified-conversations` (DM
//    peers, top 10 by `lastMessageAt`).
//  - People — search-driven via `GET /api/users/search?q=…` when
//    the search query reaches the backend's 2-character minimum. With
//    no query, this section is hidden; the Connections + Recent
//    sections remain visible.
//  - Groups — only for Today's "Send in a chat": recent group and
//    household chats from the same unified-conversations read.
//
//  Selecting a row emits a `NewMessageDestination` to the host; the
//  host pops the picker and pushes the chat-conversation route with a
//  `person(otherUserId:)` thread mode.
//

// swiftlint:disable type_body_length

import Foundation
import Logging
import Observation

@Observable
@MainActor
public final class NewMessageViewModel {
    public private(set) var state: NewMessageState = .loading

    /// Live search query — bound to the sticky search bar.
    public private(set) var searchText: String = ""

    /// Empty-state copy + CTA labels, sized for the design's pivot
    /// frame. Pure constants for now.
    public let emptyHeadline = "Search for someone to message"
    public let emptyBody =
        "Find people by name or username, " +
        "or invite someone who isn't on Pantopus yet."
    public let emptySearchHints = ["A person's name", "A username", "A local business"]

    private let api: APIClient
    /// Today's "Send in a chat" can send to a group chat too.
    private let includesGroups: Bool
    /// Only the viewer's connections are offered (no recents, groups or search of everyone): a Support Train invite
    /// by account is refused by the server for anyone else. Chats and the co-organizer picker keep the default.
    private let connectionsOnly: Bool
    private let onSelect: @MainActor (NewMessageDestination) -> Void
    private let onCancel: @MainActor () -> Void
    private let onInvite: @MainActor () -> Void
    private let logger = Logger(label: "app.pantopus.ios.NewMessage")

    private var accepted: [RelationshipDTO] = []
    private var recents: [UnifiedConversation] = []
    private var groups: [UnifiedConversation] = []
    private var verifiedResults: [UserSearchResultDTO] = []
    private var loadedOnce: Bool = false
    private var searchTask: Task<Void, Never>?
    /// Sequence guard — every search firing increments this. Late
    /// responses with a stale value are dropped so the rendered
    /// "All verified" rows always reflect the most recent query.
    private var searchSequence: Int = 0
    public private(set) var searchFailed = false
    public private(set) var isSearching = false

    init(
        api: APIClient = .shared,
        includesGroups: Bool = false,
        connectionsOnly: Bool = false,
        onSelect: @escaping @MainActor (NewMessageDestination) -> Void = { _ in },
        onCancel: @escaping @MainActor () -> Void = {},
        onInvite: @escaping @MainActor () -> Void = {}
    ) {
        self.api = api
        self.includesGroups = includesGroups
        self.connectionsOnly = connectionsOnly
        self.onSelect = onSelect
        self.onCancel = onCancel
        self.onInvite = onInvite
    }

    // MARK: - Public API

    public func load() async {
        if !normalizedSearch.isEmpty { scheduleSearch() }
        if loadedOnce { return }
        state = .loading
        await fetchInitial()
    }

    public func refresh() async {
        await fetchInitial()
    }

    public func updateSearch(_ value: String) {
        let text = String(value.prefix(100))
        guard searchText != text else { return }
        let previous = normalizedSearch
        searchText = text
        guard normalizedSearch != previous else { return }
        scheduleSearch()
    }

    public func clearSearch() {
        updateSearch("")
    }

    /// Runs the failed people search again for the same text.
    public func retrySearch() {
        scheduleSearch()
    }

    public func tapCancel() {
        stopSearch()
        onCancel()
    }

    public func stopSearch() {
        searchSequence += 1
        searchTask?.cancel()
        searchTask = nil
        isSearching = false
    }

    public func tapInvite() {
        onInvite()
    }

    /// Tap a row → emit a routing payload. The host swaps the picker
    /// for the chat conversation. Tapping does NOT depend on whether
    /// the contact has an existing room — the conversation endpoint
    /// resolves or creates the DM on first send.
    public func tap(row: NewMessageContactRow) {
        let destination = NewMessageDestination(
            userId: row.userId,
            displayName: row.name,
            initials: row.initials,
            verified: row.verified,
            locality: row.locality,
            identity: row.identity,
            avatarURL: row.avatarURL,
            roomId: row.roomId
        )
        onSelect(destination)
    }

    /// The group just started takes the picker's place, as a person picked does.
    func open(group: GroupChatRoomResponse.Room) {
        let name = group.name ?? "Group chat"
        onSelect(NewMessageDestination(
            userId: group.id,
            displayName: name,
            initials: GroupWords.initials(name),
            verified: false,
            locality: nil,
            roomId: group.id
        ))
    }

    // MARK: - Fetch

    private func fetchInitial() async {
        async let connectionsTask = fetchConnections()
        async let recentsTask = fetchRecents()
        let (connectionsOK, recentsOK) = await (connectionsTask, recentsTask)
        // Where only connections are offered, the recent chats and a search of everyone don't make up for them.
        let nothingElse = connectionsOnly || (!recentsOK && recents.isEmpty && normalizedSearch.isEmpty)
        if !connectionsOK, accepted.isEmpty, nothingElse {
            state = .error(message: "Couldn't load contacts. Try again.")
            return
        }
        loadedOnce = true
        rebuild()
    }

    private func fetchConnections() async -> Bool {
        do {
            accepted = try await RelationshipsEndpoints.allAccepted { try await api.request($0) }
            return true
        } catch {
            logger.warning("Connections fetch failed: \(error)")
            return false
        }
    }

    private func fetchRecents() async -> Bool {
        do {
            let response: UnifiedConversationsResponse = try await api.request(
                ChatEndpoints.unifiedConversations(limit: 50)
            )
            // Recent section is DM peers only (group / AI rows are
            // surfaced elsewhere in the chat list). Keep the top 10
            // by backend-supplied ordering (already lastMessageAt
            // desc).
            recents = Array(
                response.conversations
                    .filter { $0.kind == .conversation }
                    .prefix(10)
            )
            // Group and household chats, for a picker that sends to them.
            groups = includesGroups
                ? Array(
                    response.conversations
                        .filter { $0.kind == .room && Self.groupRooms.contains($0.roomType ?? "") && $0.isActive != false }
                        .prefix(10)
                )
                : []
            return true
        } catch {
            logger.warning("Recents fetch failed: \(error)")
            return false
        }
    }

    // MARK: - Search

    private func scheduleSearch() {
        stopSearch()
        let trimmed = normalizedSearch
        searchFailed = false
        isSearching = !connectionsOnly && trimmed.count >= 2
        // The people found last stay up until the next answer.
        if !isSearching { verifiedResults = [] }
        rebuild()
        guard isSearching else { return }
        let seq = searchSequence
        searchTask = Task { [weak self] in
            // 280ms debounce — matches the backend rate-limit budget
            // and keeps keystroke chatter manageable on the picker.
            // Cancellation throws out of Task.sleep; bail before the
            // network call so a quick-clear doesn't fire a stale
            // request.
            do {
                try await Task.sleep(nanoseconds: 280_000_000)
            } catch {
                return
            }
            await self?.runSearch(trimmed, sequence: seq)
        }
    }

    private func runSearch(_ query: String, sequence: Int) async {
        do {
            let response: UserSearchResponse = try await api.request(
                UsersEndpoints.search(query: query, limit: 20)
            )
            // Drop the response if the user has typed again since.
            guard sequence == searchSequence, !Task.isCancelled else { return }
            isSearching = false
            verifiedResults = response.users
            searchFailed = false
            rebuild()
        } catch {
            guard sequence == searchSequence, !Task.isCancelled else { return }
            // Search failures don't tip the whole screen into error
            // state — the Connections + Recent sections stay visible.
            // We clear "All verified"; with nothing else to show, the
            // body says the search failed rather than "No matches".
            isSearching = false
            verifiedResults = []
            searchFailed = true
            rebuild()
            logger.warning("User search failed: \(error)")
        }
    }

    // MARK: - Projection

    private func rebuild() {
        let connectionsSection = makeConnectionsSection()
        let recentSection = makeRecentSection(excluding: rowIds(connectionsSection))
        let groupsSection = makeGroupsSection()
        let allVerifiedSection = makeAllVerifiedSection(
            excluding: rowIds(connectionsSection).union(rowIds(recentSection))
        )

        var sections: [NewMessageSection] = []
        if !connectionsSection.rows.isEmpty { sections.append(connectionsSection) }
        if !connectionsOnly {
            if !recentSection.rows.isEmpty { sections.append(recentSection) }
            if !groupsSection.rows.isEmpty { sections.append(groupsSection) }
            if !allVerifiedSection.rows.isEmpty { sections.append(allVerifiedSection) }
        }

        let queryActive = !searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if sections.isEmpty {
            // No connections / recents / search hits → pivot the body
            // to the search-affordance empty frame. The search bar
            // remains sticky above.
            if !queryActive {
                state = .empty
            } else {
                state = searchFailed ? .searchFailed : .loaded(sections: [])
            }
            return
        }
        state = .loaded(sections: sections)
    }

    private func rowIds(_ section: NewMessageSection) -> Set<String> {
        Set(section.rows.map(\.userId))
    }

    private func makeConnectionsSection() -> NewMessageSection {
        let words = SearchWords(normalizedSearch)
        let filtered = accepted.filter { words.match(ConnectionsViewModel.searchableText(for: $0.otherUser)) }
        let rows: [NewMessageContactRow] = filtered.compactMap { rel in
            rowForConnection(rel)
        }
        return NewMessageSection(id: .connections, label: "Connections", rows: rows)
    }

    private func makeRecentSection(excluding: Set<String>) -> NewMessageSection {
        let words = SearchWords(normalizedSearch)
        let filtered = recents.filter { !excluding.contains($0.id) && words.match($0.name) }
        let rows: [NewMessageContactRow] = filtered.compactMap { rowForRecent($0) }
        return NewMessageSection(id: .recent, label: "Recent", rows: rows)
    }

    private func makeGroupsSection() -> NewMessageSection {
        let words = SearchWords(normalizedSearch)
        let rows = groups
            .filter { words.match($0.name) }
            .map { rowForGroup($0) }
        return NewMessageSection(id: .groups, label: "Groups", rows: rows)
    }

    private func makeAllVerifiedSection(excluding: Set<String>) -> NewMessageSection {
        // Hide the section when there's no active search query — the
        // verified directory is search-driven, not enumerated.
        guard !normalizedSearch.isEmpty else {
            return NewMessageSection(id: .allVerified, label: "People", rows: [])
        }
        let filtered = verifiedResults.filter { !excluding.contains($0.id) }
        let rows: [NewMessageContactRow] = filtered.map { rowForVerified($0) }
        return NewMessageSection(id: .allVerified, label: "People", rows: rows)
    }

    public var normalizedSearch: String {
        let trimmed = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        return String(trimmed.drop { $0 == "@" }).lowercased()
    }

    // MARK: - Row mapping (pure projections, public for tests)

    public func rowForConnection(_ rel: RelationshipDTO) -> NewMessageContactRow? {
        let user = rel.otherUser
        let displayName = ConnectionsViewModel.displayName(for: user) ?? "Member"
        let initials = ConnectionsViewModel.initials(for: user, displayName: displayName)
        return NewMessageContactRow(
            id: "connection_\(rel.id)",
            userId: user?.id ?? rel.id,
            name: displayName,
            initials: initials,
            locality: ConnectionsViewModel.localityText(user),
            sub: Self.connectionSub(for: rel),
            subIcon: Self.connectionSubIcon(for: rel),
            // Relationship rows carry no verification, so no badge.
            verified: false,
            identity: .personal,
            avatarURL: ConnectionsViewModel.avatarURL(user)
        )
    }

    public func rowForRecent(_ dto: UnifiedConversation) -> NewMessageContactRow? {
        let displayName = (dto.name?.isEmpty == false ? dto.name : nil) ?? "Pantopus user"
        let initials = Self.initials(from: displayName)
        let verified = dto.isVerified ?? false
        let identity: NewMessageIdentityBadge = Self.identity(for: dto.identityKind)
        return NewMessageContactRow(
            id: "recent_\(dto.id)",
            userId: dto.id,
            name: displayName,
            initials: initials,
            locality: Self.localityText(dto),
            sub: Self.recentSub(for: dto),
            subIcon: .messageCircle,
            verified: verified,
            identity: identity,
            avatarURL: dto.avatarURL.flatMap(URL.init(string:))
        )
    }

    public func rowForGroup(_ dto: UnifiedConversation) -> NewMessageContactRow {
        let name = (dto.name?.isEmpty == false ? dto.name : nil) ?? "Group chat"
        return NewMessageContactRow(
            id: "group_\(dto.id)",
            userId: dto.id,
            name: name,
            initials: Self.initials(from: name),
            locality: nil,
            sub: Self.recentSub(for: dto),
            subIcon: .users,
            verified: false,
            identity: .personal,
            roomId: dto.id
        )
    }

    public func rowForVerified(_ dto: UserSearchResultDTO) -> NewMessageContactRow {
        let displayName = (dto.name?.isEmpty == false ? dto.name : nil)
            ?? MadeUpUsername.chosen(dto.username)
            ?? "Member"
        let initials = Self.initials(from: displayName)
        let identity: NewMessageIdentityBadge = dto.accountType == "business" ? .business : .personal
        return NewMessageContactRow(
            id: "verified_\(dto.id)",
            userId: dto.id,
            name: displayName,
            initials: initials,
            locality: Self.searchLocalityText(dto),
            sub: nil,
            subIcon: nil,
            // Search results carry no verification, so no badge.
            verified: false,
            identity: identity,
            avatarURL: dto.profilePicture.flatMap(URL.init(string:))
        )
    }

    // MARK: - Helpers (static, pure)

    /// The chats with several people: a group's and a household's (not a plan's or a Support Train's).
    private static let groupRooms: Set<String> = ["group", "home"]

    private static func connectionSub(for rel: RelationshipDTO) -> String? {
        guard let raw = rel.acceptedAt ?? rel.createdAt, !raw.isEmpty else { return nil }
        guard let relative = formatRelative(raw) else { return nil }
        return "Connected \(relative)"
    }

    private static func connectionSubIcon(for rel: RelationshipDTO) -> PantopusIcon? {
        let raw = rel.acceptedAt ?? rel.createdAt
        return (raw?.isEmpty == false) ? .userPlus : nil
    }

    private static func recentSub(for dto: UnifiedConversation) -> String? {
        guard let timestamp = dto.lastMessageAt, let relative = formatRelative(timestamp) else {
            return "Last chat recently"
        }
        return "Last chat \(relative)"
    }

    private static func identity(for raw: String?) -> NewMessageIdentityBadge {
        switch raw {
        case "business": .business
        case "home": .home
        default: .personal
        }
    }

    private static func localityText(_ dto: UnifiedConversation) -> String? {
        // Unified conversation DTO has no city / state today; surface
        // the kind+verified hint instead so the row's secondary line
        // isn't blank.
        if dto.isVerified == true { return "Verified home" }
        return nil
    }

    private static func searchLocalityText(_ dto: UserSearchResultDTO) -> String? {
        let city = (dto.city ?? "").trimmingCharacters(in: .whitespaces)
        let state = (dto.state ?? "").trimmingCharacters(in: .whitespaces)
        switch (city.isEmpty, state.isEmpty) {
        case (false, false): return "\(city), \(state)"
        case (false, true): return city
        case (true, false): return state
        default: return nil
        }
    }

    private static func initials(from name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        let result = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return result.isEmpty ? "?" : result
    }

    private static func formatRelative(_ raw: String) -> String? {
        guard !raw.isEmpty else { return nil }
        let formatter1 = ISO8601DateFormatter()
        formatter1.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let formatter2 = ISO8601DateFormatter()
        guard let date = formatter1.date(from: raw) ?? formatter2.date(from: raw) else {
            return nil
        }
        let interval = Date().timeIntervalSince(date)
        if interval < 60 { return "just now" }
        if interval < 3600 { return "\(Int(interval / 60))m ago" }
        if interval < 86400 { return "\(Int(interval / 3600))h ago" }
        if interval < 7 * 86400 { return "\(Int(interval / 86400))d ago" }
        if interval < 30 * 86400 { return "\(Int(interval / (7 * 86400)))w ago" }
        return "\(Int(interval / (30 * 86400)))mo ago"
    }
}
