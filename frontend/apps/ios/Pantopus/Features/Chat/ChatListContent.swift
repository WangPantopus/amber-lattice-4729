//
//  ChatListContent.swift
//  Pantopus
//
//  VM-prepared row + filter-tab models for the chat list. The view
//  consumes only these — DTO mapping lives in `ChatListViewModel`.
//

import Foundation

/// Filter-tab key.
public enum ChatFilter: String, CaseIterable, Sendable, Hashable {
    case all, unread, gigs, market

    public var label: String {
        switch self {
        case .all: "All"
        case .unread: "Unread"
        case .gigs: "Gigs"
        case .market: "Market"
        }
    }

    /// First-launch scope: the filter tabs shown. "Gigs" is launch cut #4
    /// (Open gigs) and "Market" launch cut #3 (Marketplace).
    public static var launchCases: [ChatFilter] {
        allCases.filter { filter in
            switch filter {
            case .all, .unread: true
            case .gigs: LaunchFeatures.openGigs
            case .market: LaunchFeatures.marketplace
            }
        }
    }
}

/// Variant for the per-row avatar treatment.
public enum ConversationRowVariant: Sendable, Hashable {
    case dm
    /// `startedByPeople`: a group chat people started goes by one mark, not by its members' initials.
    case group(extraAvatars: [String], extraCount: Int, startedByPeople: Bool = false)
    case aiAssistant
}

/// Identity disclosure chip rendered next to the name (business / home).
public enum ConversationIdentityChip: String, Sendable, Hashable {
    case business, home

    public var label: String {
        switch self {
        case .business: "Business"
        case .home: "Home"
        }
    }
}

/// One topic pill rendered under a row's preview line. `topicType`
/// drives the pill icon (`task`/`gig` → briefcase, `listing`/
/// `marketplace` → tag).
public struct ConversationRowTopic: Identifiable, Sendable, Hashable {
    public let id: String
    public let title: String
    public let topicType: String

    public init(id: String, title: String, topicType: String) {
        self.id = id
        self.title = title
        self.topicType = topicType
    }
}

/// One row in the chat list. Pure render — no DTOs.
public struct ConversationRowContent: Identifiable, Sendable, Hashable {
    public let id: String
    public let variant: ConversationRowVariant
    public let displayName: String
    /// Pre-resolved initials for the avatar placeholder.
    public let initials: String
    public let avatarURL: String?
    public let identityChip: ConversationIdentityChip?
    public let verified: Bool
    public var preview: String
    public var timeLabel: String
    public var unread: Int
    public let pinned: Bool
    /// Topic kinds — drives filtering (gigs / market).
    public let topicKinds: Set<String>
    /// Topic pills rendered under the preview (first 2 + "+N" overflow).
    public let topics: [ConversationRowTopic]
    /// For `.room` rows backed by a gig: the gig id, so the conversation
    /// screen can render the pinned gig context strip. `nil` otherwise.
    public let gigId: String?
    /// The room a window of its own opens the conversation by (`AppWindowLink.chat`); nil where the row stands for
    /// more than one room, or none.
    public let windowRoomId: String?
    /// Stable key for mute/hide persistence — `person:<id>` or `room:<id>`.
    public let storageKey: String
    /// Whether the user muted notifications for this conversation.
    public var isMuted: Bool
    /// A chat with a business, which goes by its whole name.
    public var isBusiness = false
    /// Every room a chat with one person stands for: a message waiting in one of them (from an order, a task) is this row's.
    public var roomIds: [String] = []
    /// The last message replied to a Moment (board N3).
    public var momentReply: ConversationMomentReply?

    public init(
        id: String,
        variant: ConversationRowVariant,
        displayName: String,
        initials: String,
        avatarURL: String?,
        identityChip: ConversationIdentityChip?,
        verified: Bool,
        preview: String,
        timeLabel: String,
        unread: Int,
        pinned: Bool,
        topicKinds: Set<String>,
        topics: [ConversationRowTopic] = [],
        gigId: String? = nil,
        windowRoomId: String? = nil,
        storageKey: String,
        isMuted: Bool = false,
        momentReply: ConversationMomentReply? = nil
    ) {
        self.id = id
        self.variant = variant
        self.displayName = displayName
        self.initials = initials
        self.avatarURL = avatarURL
        self.identityChip = identityChip
        self.verified = verified
        self.preview = preview
        self.timeLabel = timeLabel
        self.unread = unread
        self.pinned = pinned
        self.topicKinds = topicKinds
        self.topics = topics
        self.gigId = gigId
        self.windowRoomId = windowRoomId
        self.storageKey = storageKey
        self.isMuted = isMuted
        self.momentReply = momentReply
    }
}

/// A row whose last message replied to a Moment: "Replied to your Moment"
/// (someone replied to yours) or "Replied to their Moment" (you replied),
/// with the Moment's small picture while it runs.
public struct ConversationMomentReply: Sendable, Hashable {
    public let label: String
    public let thumbURL: URL?
    public let kind: String
    public let ended: Bool
    /// A text card's color name.
    public let background: String?

    init?(_ moment: ChatMomentRefDTO?) {
        guard let moment else { return nil }
        label = moment.fromMe == true ? "Replied to their Moment" : "Replied to your Moment"
        thumbURL = moment.thumbnail
        kind = moment.kind
        ended = moment.ended
        background = moment.ended ? nil : moment.background
    }
}

// MARK: - Cached mute / local hide preferences

/// Local hiding and the last confirmed server mute state. Account teardown
/// clears these caches; current inbox responses reconcile the mute keys.
@MainActor
public final class ChatConversationPreferences {
    public static let shared = ChatConversationPreferences()

    public static let hiddenStorageKey = "@chat_hidden_conversations"
    public static let mutedStorageKey = "@chat_muted_conversations"
    private static let hiddenUnreadBaselineKey = "@chat_hidden_unread_baselines"

    public static func personKey(_ participantId: String) -> String {
        "person:\(participantId)"
    }

    public static func roomKey(_ roomId: String) -> String {
        "room:\(roomId)"
    }

    private let defaults: UserDefaults
    private var migrationRunning = false
    private var nextMigrationAttempt = Date.distantPast
    private var migrationRequests: [String: Task<ChatPreferencesResponse, any Error>] = [:]
    private var userChanges: Set<String> = []

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func hiddenKeys() -> Set<String> {
        decodeSet(defaults.string(forKey: Self.hiddenStorageKey))
    }

    public func mutedKeys() -> Set<String> {
        decodeSet(defaults.string(forKey: Self.mutedStorageKey))
    }

    public func hide(
        _ key: String,
        unreadBaseline: Int
    ) {
        var next = hiddenKeys()
        next.insert(key)
        persist(next, key: Self.hiddenStorageKey)
        var baselines = hiddenUnreadBaselines()
        baselines[key] = unreadBaseline
        persistHiddenBaselines(baselines)
    }

    public func unhide(_ keys: some Sequence<String>) {
        var next = hiddenKeys()
        keys.forEach { next.remove($0) }
        persist(next, key: Self.hiddenStorageKey)
        var baselines = hiddenUnreadBaselines()
        keys.forEach { baselines.removeValue(forKey: $0) }
        persistHiddenBaselines(baselines)
    }

    public func shouldAutoUnhide(
        key: String,
        currentUnread: Int
    ) -> Bool {
        guard hiddenKeys().contains(key) else { return false }
        return currentUnread > (hiddenUnreadBaselines()[key] ?? 0)
    }

    @discardableResult
    public func toggleMute(_ key: String) -> Bool {
        var next = mutedKeys()
        let nowMuted: Bool
        if next.contains(key) {
            next.remove(key)
            nowMuted = false
        } else {
            next.insert(key)
            nowMuted = true
        }
        persist(next, key: Self.mutedStorageKey)
        return nowMuted
    }

    public func setMuted(_ key: String, muted: Bool) {
        var next = mutedKeys()
        if muted { next.insert(key) } else { next.remove(key) }
        persist(next, key: Self.mutedStorageKey)
    }

    /// Capture legacy local choices once. The server wins after a key has
    /// been confirmed, so a later remote unmute is never migrated back.
    public func pendingServerMuteKeys() -> Set<String> {
        guard let prefix = migrationPrefix else { return [] }
        if !defaults.bool(forKey: prefix + ".initialized") {
            persist(mutedKeys(), key: prefix + ".pending")
            defaults.set(true, forKey: prefix + ".initialized")
        }
        return decodeSet(defaults.string(forKey: prefix + ".pending"))
    }

    public func applyServer(_ conversations: [UnifiedConversation]) {
        let pending = pendingServerMuteKeys()
        for conversation in conversations {
            guard let enabled = conversation.notificationsEnabled else { continue }
            let key = conversation.kind == .room ? Self.roomKey(conversation.id) : Self.personKey(conversation.id)
            guard !pending.contains(key) || !enabled else { continue }
            setMuted(key, muted: !enabled)
            if pending.contains(key) { confirmServerMute(key) }
        }
    }

    func migrateLegacyMutes(api: APIClient) async {
        guard api === APIClient.shared, !migrationRunning, Date() >= nextMigrationAttempt,
              let prefix = migrationPrefix else { return }
        let keys = pendingServerMuteKeys().sorted().prefix(8)
        guard !keys.isEmpty else { return }
        migrationRunning = true
        nextMigrationAttempt = Date().addingTimeInterval(30)
        defer { migrationRunning = false }
        let session = AuthManager.shared.requestSessionGeneration
        for key in keys {
            guard session == AuthManager.shared.requestSessionGeneration, migrationPrefix == prefix, !Task.isCancelled else { return }
            guard !userChanges.contains(key) else { continue }
            let parts = key.split(separator: ":", maxSplits: 1).map(String.init)
            guard parts.count == 2, ["room", "person"].contains(parts[0]), UUID(uuidString: parts[1]) != nil else { continue }
            let request = Task {
                try await api.request(
                    ChatEndpoints.setPreferences(conversationId: parts[1], isRoom: parts[0] == "room", notificationsEnabled: false),
                    as: ChatPreferencesResponse.self
                )
            }
            migrationRequests[key] = request
            defer { migrationRequests[key] = nil }
            do {
                _ = try await request.value
                guard session == AuthManager.shared.requestSessionGeneration, migrationPrefix == prefix else { return }
                confirmServerMute(key)
            } catch {
                // Leave this key pending for a later foreground/reconnect.
                continue
            }
        }
    }

    private var migrationPrefix: String? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        let scope = ChatLocalStore.scope(server: APIClient.shared.apiBaseURL.absoluteString, account: user.id)
        return "@chat_server_mute_migration." + scope
    }

    func beginUserChange(_ key: String) {
        userChanges.insert(key)
    }

    func waitForMigration(_ key: String) async {
        if let request = migrationRequests[key] { _ = try? await request.value }
    }

    func endUserChange(_ key: String) {
        userChanges.remove(key)
    }

    func confirmServerMute(_ key: String) {
        guard let prefix = migrationPrefix else { return }
        var pending = decodeSet(defaults.string(forKey: prefix + ".pending"))
        pending.remove(key)
        persist(pending, key: prefix + ".pending")
        var completed = decodeSet(defaults.string(forKey: prefix + ".completed"))
        completed.insert(key)
        persist(completed, key: prefix + ".completed")
    }

    /// Sign-out: one account's hidden and muted conversations must never
    /// filter or quiet the next account's chats (like the feed's mutes).
    public func clear() {
        for key in [Self.hiddenStorageKey, Self.mutedStorageKey, Self.hiddenUnreadBaselineKey] {
            defaults.removeObject(forKey: key)
        }
    }

    private func persist(_ values: Set<String>, key: String) {
        let encoded = (try? JSONEncoder().encode(Array(values).sorted())) ?? Data("[]".utf8)
        defaults.set(String(data: encoded, encoding: .utf8), forKey: key)
    }

    private func decodeSet(_ raw: String?) -> Set<String> {
        guard let raw,
              let data = raw.data(using: .utf8),
              let array = try? JSONDecoder().decode([String].self, from: data)
        else {
            return []
        }
        return Set(array)
    }

    private func hiddenUnreadBaselines() -> [String: Int] {
        guard let raw = defaults.string(forKey: Self.hiddenUnreadBaselineKey),
              let data = raw.data(using: .utf8),
              let map = try? JSONDecoder().decode([String: Int].self, from: data)
        else {
            return [:]
        }
        return map
    }

    private func persistHiddenBaselines(_ map: [String: Int]) {
        let encoded = (try? JSONEncoder().encode(map)) ?? Data("{}".utf8)
        defaults.set(String(data: encoded, encoding: .utf8), forKey: Self.hiddenUnreadBaselineKey)
    }
}

public enum ChatUnreadBadgeMath {
    public static func adjustedTotal(
        serverTotal: Int,
        rows: [ConversationRowContent],
        mutedKeys: Set<String>
    ) -> Int {
        let mutedUnread = rows
            .filter { mutedKeys.contains($0.storageKey) }
            .reduce(0) { $0 + $1.unread }
        return max(0, serverTotal - mutedUnread)
    }
}

/// Filter-tab entry the view renders.
public struct ChatFilterTab: Identifiable, Sendable, Hashable {
    public let id: String
    public let filter: ChatFilter
    public let badgeCount: Int?

    public init(filter: ChatFilter, badgeCount: Int? = nil) {
        id = filter.rawValue
        self.filter = filter
        self.badgeCount = badgeCount
    }
}

/// Top-level render state for the chat list.
public enum ChatListState: Sendable {
    case loading
    case empty
    case loaded(rows: [ConversationRowContent])
    case error(message: String)
}
