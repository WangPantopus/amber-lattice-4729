import Foundation
import Logging
import Observation

// swiftlint:disable file_length type_body_length

@Observable
@MainActor
public final class ChatListViewModel {
    public private(set) var state: ChatListState = .loading
    public var refreshFailureMessage: String?
    public private(set) var isLoadingMore = false
    public var nextPageCursor: String? {
        inboxResponse?.hasMore == true ? inboxResponse?.nextCursor : nil
    }

    public private(set) var activeFilter: ChatFilter = .all

    public private(set) var emptyFilter: ChatFilter?

    /// The Unread filter's badge; other filter badges remain hidden.
    public private(set) var unreadByFilter: [ChatFilter: Int] = [:]

    private let api: APIClient
    private let store: ScreenStore
    private let socket: SocketClient
    private let preferences: ChatConversationPreferences
    private let logger = Logger(label: "app.pantopus.ios.ChatList")
    private var allRows: [ConversationRowContent] = []
    private var activityDates: [String: Date] = [:]
    private var seenMessageIds: Set<String> = []
    private var recentMessageIds: [String] = []
    private var refreshTask: Task<Void, Never>?
    private var inboxResponse: UnifiedConversationsResponse?
    private var inboxConfirmedAt: Date?
    private var cacheGeneration = ChatLocalStore.shared.version
    private var fetchGeneration = 0
    private var activeFetchGeneration: Int?
    private var serverTotalUnread: Int = 0
    private var serverTotalUnmutedUnread: Int?
    private var pendingMuteKeys: Set<String> = []
    /// What muting or unmuting did, over the list for a moment.
    var muteNotice: ToastMessage?
    private var preferencesTask: Task<Void, Never>?
    private var hiddenKeys: Set<String> = []
    /// Chats with a person whose hiding the server hasn't answered yet.
    private var hidingKeys: Set<String> = []
    private var mutedKeys: Set<String> = []
    private var badgeTask: Task<Void, Never>?
    private var messageTask: Task<Void, Never>?
    private var unsentTask: Task<Void, Never>?
    /// What still waits on this phone to go out, by the chat's key: its last line in the list until it has.
    private var unsent: [String: String] = [:]
    /// When the list's latest read that answered was sent. A new screen for
    /// the list (a fold or a turn), or the list back on screen, reads again
    /// only if a change signal named Messages since (`load()`).
    private var listReadSentAt: Date?
    /// The screens showing this list (`presentationDidAppear()`).
    private var presentationCount = 0
    /// The teardown waiting a moment after the last screen left.
    private var pendingTeardown: Task<Void, Never>?
    init(
        api: APIClient = .shared,
        socket: SocketClient = .shared,
        preferences: ChatConversationPreferences = .shared
    ) {
        self.api = api
        store = ScreenStore.store(for: api)
        self.socket = socket
        self.preferences = preferences
        if api !== APIClient.shared,
           let copy = store.peek(ChatEndpoints.unifiedConversations(), as: UnifiedConversationsResponse.self) {
            inboxConfirmedAt = copy.fetchedAt
            apply(copy.value, stats: store.peek(ChatEndpoints.stats(), as: ChatStatsResponse.self)?.value.stats)
        }
    }

    /// Restore offline navigation, then reconcile every return to the inbox.
    public func load() async {
        _ = ensureCacheVersion(cacheGeneration)
        subscribeToSockets()
        if allRows.isEmpty, let scope = localCacheScope {
            let session = AuthManager.shared.requestSessionGeneration
            let version = ChatLocalStore.shared.version
            let cached = await ChatLocalStore.shared.inbox(scope: scope)
            guard session == AuthManager.shared.requestSessionGeneration, !Task.isCancelled else { return }
            guard ensureCacheVersion(version) else { return }
            if allRows.isEmpty, let cached {
                inboxConfirmedAt = cached.confirmedAt
                apply(cached.response, stats: cached.stats)
                ChatPerformance.mark("InboxCached", rows: allRows.count)
            }
        }
        // `ScreenStoreLive` marks Messages for every chat change it is told
        // of (a message, a read, a membership, a mute) and after any drop of
        // the socket: with none since the list's last read, it has them all.
        // A row whose last message replied to a Moment that still reads as running is the exception:
        // the Moment ending is no chat change, so only a read says whether its picture still shows.
        if let listReadSentAt, showsAnswer, !allRows.contains(where: { $0.momentReply?.ended == false }),
           !store.wasMarked(topics: [ScreenTopic.chats], kind: .messagesList, since: listReadSentAt) {
            allRows = Self.relabelingTimes(allRows, activity: activityDates)
            applyFilter()
            return
        }
        await fetch(force: false)
    }

    /// The list shows the server's answer (conversations or none), not a load or an error.
    private var showsAnswer: Bool {
        switch state {
        case .loaded, .empty: true
        case .loading, .error: false
        }
    }

    /// The Inbox tab keeps this list above its two layouts: a fold or a turn
    /// puts up a new list screen, which can appear before the old one
    /// leaves. The list stops listening only when the last screen showing it
    /// leaves.
    func presentationDidAppear() {
        presentationCount += 1
        pendingTeardown?.cancel()
        pendingTeardown = nil
    }

    /// The old screen can also leave before the new one appears: the list
    /// waits a moment before it stops listening, so a fold or a turn keeps
    /// it live. Leaving the list tears it down as before, a moment later.
    func presentationDidDisappear() {
        presentationCount = max(presentationCount - 1, 0)
        guard presentationCount == 0 else { return }
        pendingTeardown?.cancel()
        pendingTeardown = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard let self, !Task.isCancelled, presentationCount == 0 else { return }
            pendingTeardown = nil
            teardown()
        }
    }

    private var localCacheScope: String? {
        guard api === APIClient.shared, case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return ChatLocalStore.scope(server: api.apiBaseURL.absoluteString, account: user.id)
    }

    public func refresh() async {
        await fetch(force: true)
    }

    /// Older inbox rows are fetched when their existing list reaches the end.
    public func loadMore() async {
        guard ensureCacheVersion(cacheGeneration) else { return }
        guard activeFetchGeneration == nil, !isLoadingMore, let cursor = nextPageCursor, let current = inboxResponse else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        let generation = fetchGeneration
        let session = AuthManager.shared.requestSessionGeneration
        let scope = localCacheScope
        let checkpoint = ChatLocalStore.shared.inboxCheckpoint
        let confirmedAt = inboxConfirmedAt
        do {
            let page: UnifiedConversationsResponse = try await api.request(ChatEndpoints.unifiedConversations(before: cursor))
            guard ensureCacheVersion(checkpoint.version) else { return }
            guard generation == fetchGeneration, session == AuthManager.shared.requestSessionGeneration, !Task.isCancelled else { return }
            guard page.hasMore != true || (page.nextCursor != nil && page.nextCursor != cursor) else { throw APIError.invalidResponse }
            let combined = Self.appending(page, to: current)
            // A socket may have updated a displayed preview while the older
            // page was in flight. Appending must not restore its old snapshot.
            let displayed = Dictionary(uniqueKeysWithValues: allRows.map { ($0.storageKey, $0) })
            let displayedDates = activityDates
            apply(combined, stats: nil)
            allRows = allRows.map { displayed[$0.storageKey] ?? $0 }
            activityDates.merge(displayedDates) { _, displayed in displayed }
            applyFilter()
            publishBadgeCount()
            if let scope, let confirmedAt {
                await ChatLocalStore.shared.saveInbox(
                    ChatInboxMemory(response: combined, stats: nil, confirmedAt: confirmedAt), scope: scope, checkpoint: checkpoint
                )
            }
        } catch {
            guard ensureCacheVersion(checkpoint.version) else { return }
            guard generation == fetchGeneration, session == AuthManager.shared.requestSessionGeneration, !Task.isCancelled else { return }
            if ScreenStore.isRefusal(error) {
                if let scope { ChatLocalStore.shared.removeInbox(scope: scope) }
                inboxResponse = nil
                allRows = []
                state = .error(message: "Couldn't load conversations.")
                return
            }
            refreshFailureMessage = "Couldn't load more conversations. Try again."
        }
    }

    /// Several message/participant changes can describe the same inbox update.
    /// Keep the immediate socket patch visible and coalesce their canonical read.
    public func refreshAfterChange() {
        guard refreshTask == nil else { return }
        refreshTask = Task { [weak self] in
            do { try await Task.sleep(nanoseconds: 500_000_000) } catch { return }
            guard let self else { return }
            await fetch(force: false)
            refreshTask = nil
        }
    }

    public func selectFilter(_ filter: ChatFilter) {
        guard filter != activeFilter else { return }
        activeFilter = filter
        applyFilter()
    }

    public func teardown() {
        fetchGeneration += 1
        badgeTask?.cancel()
        messageTask?.cancel()
        unsentTask?.cancel()
        unsentTask = nil
        badgeTask = nil
        messageTask = nil
        preferencesTask?.cancel()
        preferencesTask = nil
        refreshTask?.cancel()
        refreshTask = nil
    }

    /// Swipe action — remove the conversation from the list until new unread arrives. A chat with a person is hidden by
    /// the server, so on every device, and never kept hidden on this phone too: it would hold back the next messages by
    /// what was unread before. A group's is hidden on this phone alone.
    public func hideConversation(storageKey: String) {
        guard storageKey != aiRow.storageKey else { return }
        guard let row = allRows.first(where: { $0.storageKey == storageKey }), storageKey == "person:\(row.id)" else {
            preferences.hide(storageKey, unreadBaseline: allRows.first { $0.storageKey == storageKey }?.unread ?? 0)
            hiddenKeys.insert(storageKey)
            applyFilter()
            publishBadgeCount()
            return
        }
        hidingKeys.insert(storageKey)
        applyFilter()
        let session = AuthManager.shared.requestSessionGeneration
        Task { [self] in
            let hidden = await HiddenChats.shared.hide(otherUserId: row.id, api: api)
            hidingKeys.remove(storageKey)
            guard session == AuthManager.shared.requestSessionGeneration else { return }
            guard hidden else {
                refreshFailureMessage = "Couldn't hide this chat. Please try again."
                applyFilter()
                return
            }
            // The server leaves it out from here on, and brings it back with the next message.
            allRows.removeAll { $0.storageKey == storageKey }
            applyFilter()
            await fetch(force: true)
            await ChatBadgeStore.shared.refresh()
        }
    }

    /// Mute is confirmed by the server so other devices and push agree.
    public func toggleMute(storageKey: String) {
        guard storageKey != aiRow.storageKey,
              let row = allRows.first(where: { $0.storageKey == storageKey }),
              pendingMuteKeys.insert(storageKey).inserted else { return }
        let session = AuthManager.shared.requestSessionGeneration
        preferences.beginUserChange(storageKey)
        Task { [self] in
            defer {
                pendingMuteKeys.remove(storageKey)
                preferences.endUserChange(storageKey)
            }
            await preferences.waitForMigration(storageKey)
            guard session == AuthManager.shared.requestSessionGeneration else { return }
            do {
                let response = try await api.request(
                    ChatEndpoints.setPreferences(
                        conversationId: row.id,
                        isRoom: storageKey.hasPrefix("room:"),
                        notificationsEnabled: row.isMuted
                    ),
                    as: ChatPreferencesResponse.self
                )
                guard session == AuthManager.shared.requestSessionGeneration else { return }
                preferences.confirmServerMute(storageKey)
                preferences.setMuted(storageKey, muted: !response.notificationsEnabled)
                mutedKeys = preferences.mutedKeys()
                decorateRowsWithMuteState()
                applyFilter()
                muteNotice = ToastMessage(
                    text: response.notificationsEnabled ? "Notifications from \(row.displayName) are on again."
                        : "Muted. Messages from \(row.displayName) arrive without a notification."
                )
                store.markStale(topics: [ScreenTopic.chats])
                await fetch(force: true)
                await ChatBadgeStore.shared.refresh()
            } catch {
                guard session == AuthManager.shared.requestSessionGeneration else { return }
                refreshFailureMessage = "Couldn't change notifications. Try again."
            }
        }
    }

    private func fetch(force: Bool) async {
        _ = ensureCacheVersion(cacheGeneration)
        fetchGeneration += 1
        let generation = fetchGeneration
        activeFetchGeneration = generation
        defer { if activeFetchGeneration == generation { activeFetchGeneration = nil } }
        let session = AuthManager.shared.requestSessionGeneration
        let cacheCheckpoint = ChatLocalStore.shared.inboxCheckpoint
        let scope = localCacheScope
        let minimumCount = inboxResponse?.conversations.count ?? 0
        let sentAt = Date()
        async let conversationsTask: (response: UnifiedConversationsResponse, confirmedAt: Date)? = optional(
            refuseInbox: true,
            isCurrent: {
                generation == self.fetchGeneration && session == AuthManager.shared.requestSessionGeneration
            },
            {
                // Canonical history must not reuse a generic request that began
                // before an encrypted-cache retirement. Offline restoration is
                // already supplied by the generation/epoch-validated chat store.
                let response: UnifiedConversationsResponse = try await self.api.request(ChatEndpoints.unifiedConversations())
                return (response, Date())
            }
        )
        async let statsTask: ChatStatsResponse? = optional {
            try await self.store.load(
                ChatEndpoints.stats(),
                as: ChatStatsResponse.self,
                kind: .messagesList,
                topics: [ScreenTopic.chats],
                force: force
            ).value
        }
        let fetched = await conversationsTask
        guard ensureCacheVersion(cacheCheckpoint.version), generation == fetchGeneration,
              session == AuthManager.shared.requestSessionGeneration, !Task.isCancelled else { return }
        guard var response = fetched else {
            switch state {
            case .loaded, .empty:
                // Keep the list on screen; a failed refresh only toasts.
                refreshFailureMessage = "Couldn't refresh conversations."
            case .loading, .error:
                state = .error(message: "Couldn't load conversations.")
            }
            return
        }
        let stats = await statsTask?.stats
        guard ensureCacheVersion(cacheCheckpoint.version), generation == fetchGeneration,
              session == AuthManager.shared.requestSessionGeneration, !Task.isCancelled else { return }
        do {
            response.response = try await Self.revalidatedInbox(response.response, minimumCount: minimumCount, api: api) {
                generation == self.fetchGeneration && session == AuthManager.shared.requestSessionGeneration && !Task.isCancelled
            }
        } catch {
            guard ensureCacheVersion(cacheCheckpoint.version), generation == fetchGeneration,
                  session == AuthManager.shared.requestSessionGeneration, !Task.isCancelled else { return }
            if ScreenStore.isRefusal(error) {
                if let scope { ChatLocalStore.shared.removeInbox(scope: scope) }
                inboxResponse = nil
                allRows = []
                state = .error(message: "Couldn't load conversations.")
            } else {
                refreshFailureMessage = "Couldn't refresh conversations."
            }
            return
        }
        guard ensureCacheVersion(cacheCheckpoint.version), generation == fetchGeneration,
              session == AuthManager.shared.requestSessionGeneration, !Task.isCancelled else { return }
        inboxConfirmedAt = response.confirmedAt
        apply(response.response, stats: stats)
        listReadSentAt = sentAt
        ChatPerformance.mark("InboxNetwork", rows: allRows.count)
        if let scope {
            await ChatLocalStore.shared.saveInbox(
                ChatInboxMemory(response: response.response, stats: stats, confirmedAt: response.confirmedAt),
                scope: scope,
                checkpoint: cacheCheckpoint
            )
        }
    }

    private func apply(_ response: UnifiedConversationsResponse, stats: ChatStatsResponse.Stats?) {
        inboxResponse = response
        preferences.applyServer(response.conversations)
        loadPreferences()
        serverTotalUnmutedUnread = stats?.totalUnmutedUnread ?? response.totalUnmutedUnread
        serverTotalUnread = stats?.totalUnread ?? response.totalUnread ?? Self.rowsUnreadTotal(from: response.conversations)
        activityDates = Dictionary(uniqueKeysWithValues: response.conversations.map {
            ($0.id, $0.lastMessageAt.flatMap(Self.parseISO) ?? .distantPast)
        })
        allRows = response.conversations.map { Self.project($0, mutedKeys: mutedKeys) }
        updateUnreadByFilter()
        applyFilter()
        publishBadgeCount()
    }

    private func loadPreferences() {
        hiddenKeys = preferences.hiddenKeys()
        mutedKeys = preferences.mutedKeys()
    }

    private func updateUnreadByFilter() {
        let adjustedUnread = serverTotalUnmutedUnread ?? ChatUnreadBadgeMath.adjustedTotal(
            serverTotal: serverTotalUnread,
            rows: allRows,
            mutedKeys: mutedKeys
        )
        unreadByFilter = [
            .all: 0,
            .unread: adjustedUnread,
            .gigs: allRows.filter { $0.topicKinds.contains("gig") }.count,
            .market: allRows.filter { $0.topicKinds.contains("marketplace") }.count
        ]
    }

    private func publishBadgeCount() {
        ChatBadgeStore.shared.applyListSnapshot(
            totalUnread: serverTotalUnread,
            totalUnmutedUnread: serverTotalUnmutedUnread,
            rows: allRows
        )
    }

    private func optional<T: Sendable>(
        refuseInbox: Bool = false,
        isCurrent: (@MainActor @Sendable () -> Bool)? = nil,
        _ operation: @Sendable () async throws -> T
    ) async -> T? {
        do {
            return try await operation()
        } catch {
            guard isCurrent?() != false else { return nil }
            logger.warning("Chat-list fetch failed: \(error)")
            if refuseInbox, ScreenStore.isRefusal(error) {
                if let scope = localCacheScope { ChatLocalStore.shared.removeInbox(scope: scope) }
                inboxResponse = nil
                allRows = []
                state = .error(message: "Couldn't load conversations.")
            }
            return nil
        }
    }

    private func applyFilter() {
        autoUnhideConversationsWithUnread()
        let visibleRows = allRows.filter { !hiddenKeys.contains($0.storageKey) && !hidingKeys.contains($0.storageKey) }
        let filtered: [ConversationRowContent] =
            switch activeFilter {
            case .all: visibleRows
            case .unread: visibleRows.filter { $0.unread > 0 }
            case .gigs: visibleRows.filter { $0.topicKinds.contains("gig") }
            case .market: visibleRows.filter { $0.topicKinds.contains("marketplace") }
            }
        let rows = [aiRow] + filtered
        // Pinned-first ordering — AI is always pinned; user-pinned
        // conversations come next; rest follow.
        let pinnedFirst = rows.sorted { lhs, rhs in
            if lhs.id == aiRow.id { return rhs.id != aiRow.id }
            if rhs.id == aiRow.id { return false }
            if lhs.pinned != rhs.pinned { return lhs.pinned }
            return (activityDates[lhs.id] ?? .distantPast, lhs.id) > (activityDates[rhs.id] ?? .distantPast, rhs.id)
        }
        if filtered.isEmpty, activeFilter == .all {
            emptyFilter = nil
            state = .empty
        } else {
            // A filter with no matches keeps the AI row and says what it
            // filtered for, instead of claiming there are no conversations.
            emptyFilter = filtered.isEmpty ? activeFilter : nil
            state = .loaded(rows: pinnedFirst)
        }
        updateUnreadByFilter()
    }

    private func autoUnhideConversationsWithUnread() {
        let toUnhide =
            allRows
                .filter { preferences.shouldAutoUnhide(key: $0.storageKey, currentUnread: $0.unread) }
                .map(\.storageKey)
        guard !toUnhide.isEmpty else { return }
        preferences.unhide(toUnhide)
        hiddenKeys.subtract(toUnhide)
    }

    private func decorateRowsWithMuteState() {
        allRows = Self.decoratingMuteState(allRows, mutedKeys: mutedKeys)
    }

    private func subscribeToSockets() {
        if preferencesTask == nil {
            preferencesTask = Task { [weak self] in
                guard let stream = self?.socket.events(named: "chat:preferences_changed", as: JSONValue.self) else { return }
                for await _ in stream {
                    guard let self, !Task.isCancelled else { return }
                    store.markStale(topics: [ScreenTopic.chats])
                    refreshAfterChange()
                }
            }
        }
        if badgeTask == nil {
            badgeTask = Task { [weak self] in
                guard let stream = self?.socket.events(named: "badge:update", as: ChatBadgeUpdate.self) else { return }
                for await update in stream {
                    guard let self, !Task.isCancelled else { return }
                    serverTotalUnread = update.totalUnread
                    serverTotalUnmutedUnread = update.totalUnmutedUnread
                    updateUnreadByFilter()
                    publishBadgeCount()
                }
            }
        }
        if messageTask == nil {
            messageTask = Task { [weak self] in
                guard let stream = self?.socket.events(named: "message:new", as: ChatMessageEvent.self) else { return }
                for await event in stream {
                    guard let self, !Task.isCancelled else { return }
                    handleMessage(event)
                }
            }
        }
        listenForUnsent()
    }

    private func listenForUnsent() {
        guard unsentTask == nil else { return }
        unsentTask = Task { [weak self] in
            for await _ in ChatOutbox.shared.events() {
                guard let self, !Task.isCancelled else { return }
                let lines = Self.unsentLines(ChatOutbox.shared.messages, isOnline: NetworkMonitor.shared.isOnline)
                if lines != unsent { unsent = lines }
            }
        }
    }

    /// The newest waiting message of each chat, in the person's own name.
    private static func unsentLines(_ messages: [ChatOutboxMessage], isOnline: Bool) -> [String: String] {
        var lines: [String: String] = [:]
        for message in messages.sorted(by: { $0.queuedAt < $1.queuedAt }) where message.businessUserId == nil {
            guard let line = message.unsentLine(isOnline: isOnline) else { continue }
            lines["\(message.destination.rawValue):\(message.targetId)"] = line
        }
        return lines
    }

    /// The row as it shows: a message that still waits stands where the last one does.
    func shown(_ row: ConversationRowContent) -> ConversationRowContent {
        guard !unsent.isEmpty, let line = unsent[row.storageKey] ?? row.windowRoomId.flatMap({ unsent["room:\($0)"] }) else { return row }
        var row = row
        row.preview = line
        return row
    }

    private func handleMessage(_ event: ChatMessageEvent) {
        guard ensureCacheVersion(cacheGeneration) else {
            refreshAfterChange()
            return
        }
        if let id = event.id {
            guard seenMessageIds.insert(id).inserted else { return }
            recentMessageIds.append(id)
            if recentMessageIds.count > 1000 { seenMessageIds.remove(recentMessageIds.removeFirst()) }
        }
        // Match a person thread by other-user-id, or a group/home by room id.
        // Unknown conversations require a canonical inbox read.
        // The row is patched here; the stored list re-checks on the next visit.
        store.markStale(topics: [ScreenTopic.chats])
        let targetId = event.otherUserId ?? event.roomId
        guard let index = allRows.firstIndex(where: { $0.id == targetId }) else {
            refreshAfterChange()
            return
        }
        let original = allRows[index]
        let nextUnread = event.unreadFor ?? (original.unread + 1)
        let eventDate = event.createdAt.flatMap(Self.parseISO) ?? Date()
        let isLatest = eventDate >= (activityDates[targetId] ?? .distantPast)
        let preview = isLatest ? (event.preview ?? original.preview) : original.preview
        let time = isLatest ? (event.createdAt.flatMap(Self.relative(timestamp:)) ?? "now") : original.timeLabel
        if isLatest { activityDates[targetId] = eventDate }
        let updated = ConversationRowContent(
            id: original.id,
            variant: original.variant,
            displayName: original.displayName,
            initials: original.initials,
            avatarURL: original.avatarURL,
            identityChip: original.identityChip,
            verified: original.verified,
            preview: preview,
            timeLabel: time,
            unread: nextUnread,
            pinned: original.pinned,
            topicKinds: original.topicKinds,
            topics: original.topics,
            gigId: original.gigId,
            windowRoomId: original.windowRoomId,
            storageKey: original.storageKey,
            isMuted: original.isMuted,
            // A newer message took the row's last line: the Moment it named was the older one's
            // (the next read of the list says whether the new one names a Moment too).
            momentReply: isLatest ? nil : original.momentReply
        )
        allRows[index] = updated
        serverTotalUnread = max(0, serverTotalUnread + nextUnread - original.unread)
        applyFilter()
        publishBadgeCount()
    }

    /// A retired generation cannot revive an in-memory inbox or late response.
    private func ensureCacheVersion(_ expected: Int) -> Bool {
        let current = ChatLocalStore.shared.version
        guard expected != current else { return true }
        store.remove(ChatEndpoints.unifiedConversations())
        store.remove(ChatEndpoints.stats())
        if cacheGeneration != current {
            cacheGeneration = current
            inboxResponse = nil
            inboxConfirmedAt = nil
            listReadSentAt = nil
            allRows = []
            activityDates = [:]
            state = .loading
        }
        return false
    }
}
