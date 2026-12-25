import Foundation

extension ChatListViewModel {
    var aiRow: ConversationRowContent {
        Self.assistantRow
    }

    private static let activityISOStyle = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    private static let activityPlainISOFormatter = ISO8601DateFormatter()
    /// One formatter for every row: making one per row cost each inbox
    /// projection (cached, network and every live message) a formatter per
    /// conversation.
    private static let relativeFormatter: RelativeDateTimeFormatter = {
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = .autoupdatingCurrent
        formatter.unitsStyle = .short
        return formatter
    }()

    static func parseISO(_ raw: String) -> Date? {
        (try? activityISOStyle.parse(raw)) ?? activityPlainISOFormatter.date(from: raw)
    }

    static func decoratingMuteState(_ rows: [ConversationRowContent], mutedKeys: Set<String>) -> [ConversationRowContent] {
        rows.map { row in
            ConversationRowContent(
                id: row.id,
                variant: row.variant,
                displayName: row.displayName,
                initials: row.initials,
                avatarURL: row.avatarURL,
                identityChip: row.identityChip,
                verified: row.verified,
                preview: row.preview,
                timeLabel: row.timeLabel,
                unread: row.unread,
                pinned: row.pinned,
                topicKinds: row.topicKinds,
                topics: row.topics,
                gigId: row.gigId,
                windowRoomId: row.windowRoomId,
                storageKey: row.storageKey,
                isMuted: mutedKeys.contains(row.storageKey),
                momentReply: row.momentReply
            )
        }
    }

    static func rowsUnreadTotal(from conversations: [UnifiedConversation]) -> Int {
        conversations.reduce(0) { $0 + $1.totalUnread }
    }

    static let assistantRow: ConversationRowContent = .init(
        id: "ai_assistant",
        variant: .aiAssistant,
        displayName: "Pantopus AI",
        initials: "AI",
        avatarURL: nil,
        identityChip: nil,
        verified: false,
        preview: "Pickup days, alerts, posts and more.",
        timeLabel: "now",
        unread: 0,
        pinned: true,
        topicKinds: [],
        storageKey: "ai_assistant"
    )

    /// Revalidate the previously displayed depth before replacing its rows.
    /// Do not splice an old tail onto a new authorized head: revoked entries
    /// must disappear, and the cursor must match the rows actually retained.
    static func revalidatedInbox(
        _ head: UnifiedConversationsResponse, minimumCount: Int, api: APIClient, isCurrent: () -> Bool
    ) async throws -> UnifiedConversationsResponse {
        var result = head
        guard result.hasMore != true || result.nextCursor != nil else { throw APIError.invalidResponse }
        var cursors: Set<String> = []
        while result.conversations.count < minimumCount, result.hasMore == true {
            guard isCurrent() else { throw CancellationError() }
            guard let cursor = result.nextCursor, cursors.insert(cursor).inserted else { throw APIError.invalidResponse }
            let page: UnifiedConversationsResponse = try await api.request(ChatEndpoints.unifiedConversations(before: cursor))
            guard isCurrent() else { throw CancellationError() }
            guard page.hasMore != true || (page.nextCursor != nil && page.nextCursor != cursor) else { throw APIError.invalidResponse }
            result = appending(page, to: result)
        }
        return result
    }

    static func appending(_ page: UnifiedConversationsResponse, to current: UnifiedConversationsResponse) -> UnifiedConversationsResponse {
        var seen = Set(current.conversations.map { "\($0.kind):\($0.id)" })
        let appended = page.conversations.filter { seen.insert("\($0.kind):\($0.id)").inserted }
        return UnifiedConversationsResponse(
            conversations: current.conversations + appended,
            total: page.total,
            totalUnread: page.totalUnread,
            totalUnmutedUnread: page.totalUnmutedUnread,
            hasMore: page.hasMore,
            nextCursor: page.nextCursor
        )
    }

    // MARK: - Projection

    static func project(
        _ dto: UnifiedConversation,
        mutedKeys: Set<String>
    ) -> ConversationRowContent {
        let unread = dto.totalUnread
        let preview = dto.lastMessagePreview ?? defaultPreview(for: dto)
        let time = dto.lastMessageAt.flatMap(relative(timestamp:)) ?? ""
        let identityChip = identityChip(for: dto)
        let displayName = dto.name?.nilIfEmpty ?? defaultName(for: dto)
        let storageKey =
            switch dto.kind {
            case .conversation: ChatConversationPreferences.personKey(dto.id)
            case .room: ChatConversationPreferences.roomKey(dto.id)
            }
        return ConversationRowContent(
            id: dto.id,
            variant: variant(for: dto),
            displayName: displayName,
            initials: initials(from: displayName),
            avatarURL: dto.avatarURL,
            identityChip: identityChip,
            verified: dto.isVerified ?? false,
            preview: preview,
            timeLabel: time,
            unread: unread,
            pinned: false,
            topicKinds: Set(dto.topicKinds),
            // Launch cut #3 (Marketplace): no listing topic pills; the
            // direct-message thread itself stays.
            topics: dto.topics.filter { LaunchFeatures.marketplace || !["listing", "marketplace"].contains($0.topicType) }.map {
                ConversationRowTopic(id: $0.id, title: $0.title, topicType: $0.topicType)
            },
            gigId: dto.gigId,
            windowRoomId: windowRoomId(for: dto),
            storageKey: storageKey,
            isMuted: mutedKeys.contains(storageKey),
            momentReply: ConversationMomentReply(dto.lastMessageMoment)
        )
    }

    /// A person's row opens by their direct chat's room. The server lists a task's rooms beside it without saying which
    /// is which, so only a row with one room, and no task, has it.
    private static func windowRoomId(for dto: UnifiedConversation) -> String? {
        guard dto.kind == .conversation else { return dto.id }
        let hasTask = dto.topicKinds.contains { ["gig", "task"].contains($0) }
        return dto.roomIds.count == 1 && !hasTask ? dto.roomIds.first : nil
    }

    static func variant(for dto: UnifiedConversation) -> ConversationRowVariant {
        switch dto.kind {
        case .conversation:
            .dm
        case .room:
            .group(extraAvatars: [], extraCount: 0, startedByPeople: dto.roomType == "group")
        }
    }

    static func identityChip(for dto: UnifiedConversation) -> ConversationIdentityChip? {
        switch (dto.kind, dto.identityKind, dto.roomType) {
        case (.conversation, "business"?, _): .business
        case (.conversation, "home"?, _): .home
        case (.room, _, "home"?): .home
        default: nil
        }
    }

    static func defaultName(for dto: UnifiedConversation) -> String {
        switch dto.kind {
        case .room: dto.name ?? "Group"
        case .conversation: dto.name ?? "Pantopus user"
        }
    }

    static func defaultPreview(for dto: UnifiedConversation) -> String {
        switch dto.kind {
        case .conversation: "Start the conversation"
        case .room: "No messages yet"
        }
    }

    static func initials(from name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        let result = parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
        return result.isEmpty ? "?" : result
    }

    static func relative(timestamp: String) -> String {
        guard let date = parseISO(timestamp) else {
            return timestamp
        }
        return relative(date: date)
    }

    static func relative(date: Date) -> String {
        // A message can be a hair ahead of the phone's clock; "in 0 sec." reads as a bug.
        if Date().timeIntervalSince(date) < 60 { return "Just now" }
        return relativeFormatter.localizedString(for: date, relativeTo: Date())
    }

    /// The rows' "5 min. ago" as of now, for a list shown again without a read.
    static func relabelingTimes(_ rows: [ConversationRowContent], activity: [String: Date]) -> [ConversationRowContent] {
        rows.map { row in
            guard let date = activity[row.id], date != .distantPast else { return row }
            return ConversationRowContent(
                id: row.id,
                variant: row.variant,
                displayName: row.displayName,
                initials: row.initials,
                avatarURL: row.avatarURL,
                identityChip: row.identityChip,
                verified: row.verified,
                preview: row.preview,
                timeLabel: relative(date: date),
                unread: row.unread,
                pinned: row.pinned,
                topicKinds: row.topicKinds,
                topics: row.topics,
                gigId: row.gigId,
                windowRoomId: row.windowRoomId,
                storageKey: row.storageKey,
                isMuted: row.isMuted,
                momentReply: row.momentReply
            )
        }
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
