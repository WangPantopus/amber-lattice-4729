//
//  ChatDTOs.swift
//  Pantopus
//
//  DTOs for `GET /api/chat/unified-conversations`, `/stats`, and the
//  socket payloads `badge:update` and `message:new`.
//
//  The unified-conversations response is a hetero union — each row is
//  either a person-grouped `conversation` (merging direct + gig rooms
//  by other participant) or a `room` (group / home). We decode both
//  variants into a single `UnifiedConversation` value with a `kind`
//  discriminator.
//

import Foundation

// swiftlint:disable file_length

// MARK: - Unified conversations

/// One entry in the unified conversations list. The backend tags rows
/// with `_type: "conversation" | "room"`; we map both into one struct
/// so the view can render either with a `ConversationRow`.
public struct UnifiedConversation: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Sendable, Hashable {
        case conversation, room
    }

    public let kind: Kind
    /// Stable id — for `.conversation` rows, the other participant id;
    /// for `.room` rows, the room id.
    public let id: String
    /// For `.room` rows: `group` | `home`. `nil` for `.conversation`.
    public let roomType: String?
    /// For `.room` rows: false once a group or a plan's chat is closed.
    public private(set) var isActive: Bool?
    /// For `.room` rows: associated gig id when the room is gig-typed.
    public let gigId: String?
    /// For `.room` rows: associated home id when the room is home-typed.
    public let homeId: String?
    /// For `.conversation` rows: every room the two people share, a task's
    /// among them. Empty for `.room`.
    public let roomIds: [String]
    /// Display name. For `.conversation`, the other participant's name;
    /// for `.room`, the room name.
    public let name: String?
    public let avatarURL: String?
    /// Last-message preview text — may be `nil` for empty rooms.
    public let lastMessagePreview: String?
    /// ISO8601 timestamp of the last message in the conversation, if any.
    public let lastMessageAt: String?
    /// Aggregate unread across all rooms in this conversation.
    public private(set) var totalUnread: Int
    public let notificationsEnabled: Bool?
    public let unmutedUnread: Int?
    /// Topic tags attached to a person-conversation. `topic_type`
    /// values include `gig` and `marketplace`; we project them into
    /// `topicKinds` for filtering.
    public let topicKinds: [String]
    public let topics: [ConversationTopicDTO]
    /// Identity disclosure — sourced from the conversation row's
    /// `other_participant_identity.identity_kind` (`personal` /
    /// `home` / `business`). `nil` for `.room` entries.
    public let identityKind: String?
    /// Whether the other participant is verified (for `.conversation`
    /// rows). The identity serializer reports it as a `verified_resident`
    /// badge (hidden when the person turns the badge off); an explicit
    /// `verified` flag wins when present. `nil` for rooms.
    public let isVerified: Bool?
    /// For `.conversation` rows: the other one is a business, which goes by its whole name.
    public private(set) var isBusiness = false
    /// The last message replied to a Moment (Moments contract "Chat"): the
    /// row says "Replied to your Moment" or "Replied to their Moment".
    public let lastMessageMoment: ChatMomentRefDTO?

    private enum RootKeys: String, CodingKey {
        case type = "_type"
        // .conversation keys
        case otherParticipantId = "other_participant_id"
        case otherParticipantName = "other_participant_name"
        case otherParticipantAvatar = "other_participant_avatar"
        case otherParticipantIdentity = "other_participant_identity"
        case otherParticipantIsBusiness = "other_participant_is_business"
        case roomIds = "room_ids"
        case totalUnread = "total_unread"
        case notificationsEnabled = "notifications_enabled"
        case unmutedUnread = "unmuted_unread"
        case lastMessageAt = "last_message_at"
        case lastMessagePreview = "last_message_preview"
        case lastMessageMoment = "last_message_moment"
        case topics
        case cachedTopicKinds = "cached_topic_kinds"
        // .room keys
        case id, roomType = "room_type"
        case roomName = "room_name"
        case gigId = "gig_id"
        case homeId = "home_id"
        case isActive = "is_active"
    }

    private enum TopicKeys: String, CodingKey {
        case topicType = "topic_type"
    }

    private enum IdentityKeys: String, CodingKey {
        case identityKind = "identity_kind"
        case verified
        case badges
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: RootKeys.self)
        let rawType = try c.decodeIfPresent(String.self, forKey: .type) ?? "conversation"
        kind = Kind(rawValue: rawType) ?? .conversation
        totalUnread = try c.decodeIfPresent(Int.self, forKey: .totalUnread) ?? 0
        notificationsEnabled = try c.decodeIfPresent(Bool.self, forKey: .notificationsEnabled)
        unmutedUnread = try c.decodeIfPresent(Int.self, forKey: .unmutedUnread)
        lastMessageAt = try c.decodeIfPresent(String.self, forKey: .lastMessageAt)
        lastMessagePreview = try c.decodeIfPresent(String.self, forKey: .lastMessagePreview)
        lastMessageMoment = try? c.decodeIfPresent(ChatMomentRefDTO.self, forKey: .lastMessageMoment)

        // Topics → kinds. Each topic object has a `topic_type`.
        if let savedKinds = try c.decodeIfPresent([String].self, forKey: .cachedTopicKinds) {
            topicKinds = savedKinds
        } else if let topics = try? c.decode([[String: JSONValue]].self, forKey: .topics) {
            topicKinds = topics.compactMap { dict in
                if case let .string(value) = dict["topic_type"] ?? .null { return value }
                return nil
            }
        } else {
            topicKinds = []
        }
        topics = (try? c.decode([ConversationTopicDTO].self, forKey: .topics)) ?? []

        switch kind {
        case .conversation:
            id = try c.decode(String.self, forKey: .otherParticipantId)
            name = try c.decodeIfPresent(String.self, forKey: .otherParticipantName)
            avatarURL = try c.decodeIfPresent(String.self, forKey: .otherParticipantAvatar)
            roomType = nil
            gigId = nil
            homeId = nil
            roomIds = (try? c.decodeIfPresent([String].self, forKey: .roomIds)) ?? []
            isBusiness = try c.decodeIfPresent(Bool.self, forKey: .otherParticipantIsBusiness) ?? false
            // Identity is a nested object emitted by the local-identity
            // serializer. Decode only the keys we render.
            if let identityContainer = try? c.nestedContainer(
                keyedBy: IdentityKeys.self, forKey: .otherParticipantIdentity
            ) {
                identityKind = try identityContainer.decodeIfPresent(String.self, forKey: .identityKind)
                let badges = try? identityContainer.decodeIfPresent([String].self, forKey: .badges)
                isVerified = try identityContainer.decodeIfPresent(Bool.self, forKey: .verified)
                    ?? badges?.contains("verified_resident")
            } else {
                identityKind = nil
                isVerified = nil
            }
        case .room:
            id = try c.decode(String.self, forKey: .id)
            name = try c.decodeIfPresent(String.self, forKey: .roomName)
            avatarURL = nil
            roomType = try c.decodeIfPresent(String.self, forKey: .roomType)
            gigId = try c.decodeIfPresent(String.self, forKey: .gigId)
            homeId = try c.decodeIfPresent(String.self, forKey: .homeId)
            isActive = try c.decodeIfPresent(Bool.self, forKey: .isActive)
            roomIds = []
            identityKind = nil
            isVerified = nil
        }
    }

    /// Preserve the API representation and every projected topic when saving
    /// the encrypted inbox, including minimal topic objects from older servers.
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: RootKeys.self)
        try c.encode(kind.rawValue, forKey: .type)
        try c.encode(totalUnread, forKey: .totalUnread)
        try c.encodeIfPresent(notificationsEnabled, forKey: .notificationsEnabled)
        try c.encodeIfPresent(unmutedUnread, forKey: .unmutedUnread)
        try c.encodeIfPresent(lastMessageAt, forKey: .lastMessageAt)
        try c.encodeIfPresent(lastMessagePreview, forKey: .lastMessagePreview)
        try c.encodeIfPresent(lastMessageMoment, forKey: .lastMessageMoment)
        try c.encode(topics, forKey: .topics)
        try c.encode(topicKinds, forKey: .cachedTopicKinds)
        switch kind {
        case .conversation:
            try c.encode(id, forKey: .otherParticipantId)
            try c.encodeIfPresent(name, forKey: .otherParticipantName)
            try c.encodeIfPresent(avatarURL, forKey: .otherParticipantAvatar)
            try c.encode(roomIds, forKey: .roomIds)
            if isBusiness { try c.encode(true, forKey: .otherParticipantIsBusiness) }
            var identity = c.nestedContainer(keyedBy: IdentityKeys.self, forKey: .otherParticipantIdentity)
            try identity.encodeIfPresent(identityKind, forKey: .identityKind)
            try identity.encodeIfPresent(isVerified, forKey: .verified)
        case .room:
            try c.encode(id, forKey: .id)
            try c.encodeIfPresent(name, forKey: .roomName)
            try c.encodeIfPresent(roomType, forKey: .roomType)
            try c.encodeIfPresent(gigId, forKey: .gigId)
            try c.encodeIfPresent(homeId, forKey: .homeId)
            try c.encodeIfPresent(isActive, forKey: .isActive)
        }
    }

    func withUnreadCount(_ count: Int) -> Self {
        var copy = self
        copy.totalUnread = max(0, count)
        return copy
    }
}

/// `GET /api/chat/rooms/:roomId` — room availability and participants.
public struct ChatRoomDetailResponse: Decodable, Sendable {
    public struct Room: Decodable, Sendable {
        public let type: String?
        /// The room's name; a Support Train's room goes by the train's title.
        public let name: String?
        public let isActive: Bool?
        public let participants: [Participant]?
        /// What the reader may do in a group people started; nil in any other room.
        public let group: GroupChatRights?

        private enum CodingKeys: String, CodingKey {
            case type, name, participants, group
            case isActive = "is_active"
        }
    }

    public struct Participant: Decodable, Sendable {
        public let userId: String?
        /// `owner`, `admin` or `member`.
        public let role: String?
        public let isActive: Bool?
        public let leftAt: String?
        /// The local-identity projection (`serializeUserAsLocalIdentity`).
        public let user: Identity?

        private enum CodingKeys: String, CodingKey {
            case userId = "user_id"
            case isActive = "is_active"
            case leftAt = "left_at"
            case user, role
        }
    }

    public struct Identity: Decodable, Sendable {
        public let displayName: String?
        public let handle: String?
        public let avatarUrl: String?
    }

    public let room: Room

    var hasCompleteReplyAudience: Bool {
        guard room.type != nil, room.isActive != nil, let participants = room.participants else { return false }
        return participants.allSatisfy { $0.userId != nil && $0.isActive != nil }
    }

    func isDirectConversation(senderId: String, peerId: String) -> Bool {
        guard senderId != peerId, room.type == "direct", room.isActive == true,
              let participants = room.participants, participants.count == 2,
              participants.allSatisfy({ $0.isActive == true && $0.leftAt == nil }) else { return false }
        return Set(participants.compactMap(\.userId)) == Set([senderId, peerId])
    }
}

public struct ConversationTopicDTO: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let topicType: String
    public let topicRefId: String?
    public let title: String
    public let status: String?
    public let lastActivityAt: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case topicType = "topic_type"
        case topicRefId = "topic_ref_id"
        case title
        case status
        case lastActivityAt = "last_activity_at"
    }
}

public struct ConversationTopicsResponse: Decodable, Sendable, Hashable {
    public let topics: [ConversationTopicDTO]
}

public struct FindOrCreateTopicResponse: Decodable, Sendable, Hashable {
    public let topic: ConversationTopicDTO
    public let created: Bool
}

/// `GET /api/chat/unified-conversations` envelope.
public struct UnifiedConversationsResponse: Codable, Sendable, Hashable {
    public let conversations: [UnifiedConversation]
    public let total: Int?
    public let totalUnread: Int?
    public let totalUnmutedUnread: Int?
    public var hasMore: Bool?
    public var nextCursor: String?

    private enum CodingKeys: String, CodingKey {
        case conversations, total, totalUnread, totalUnmutedUnread, hasMore, nextCursor
    }
}

// MARK: - Stats

/// `GET /api/chat/stats` envelope.
public struct ChatStatsResponse: Codable, Sendable, Hashable {
    public let stats: Stats

    public struct Stats: Codable, Sendable, Hashable {
        public let totalUnread: Int
        public let totalUnmutedUnread: Int?
        public let totalChats: Int?
        public let totalMessages: Int?
        public let directChats: Int?
        public let gigChats: Int?
        public let homeChats: Int?

        private enum CodingKeys: String, CodingKey {
            case totalUnread = "total_unread"
            case totalUnmutedUnread = "total_unmuted_unread"
            case totalChats = "total_chats"
            case totalMessages = "total_messages"
            case directChats = "direct_chats"
            case gigChats = "gig_chats"
            case homeChats = "home_chats"
        }
    }
}

// MARK: - Socket payloads

// `SocketClient` enables `keyDecodingStrategy = .convertFromSnakeCase`,
// so these payloads omit explicit CodingKeys — property names already
// match the converted form (`total_unread` → `totalUnread`, etc.).

/// `badge:update` socket event payload.
public struct ChatBadgeUpdate: Decodable, Sendable, Hashable {
    public let totalUnread: Int
    public let totalUnmutedUnread: Int?

    private enum CodingKeys: String, CodingKey {
        case totalUnread
        case unreadMessages
        case unmutedUnreadMessages
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        totalUnread = try c.decodeIfPresent(Int.self, forKey: .totalUnread)
            ?? c.decodeIfPresent(Int.self, forKey: .unreadMessages)
            ?? 0
        totalUnmutedUnread = try c.decodeIfPresent(Int.self, forKey: .unmutedUnreadMessages)
    }
}

public struct ChatPreferencesResponse: Decodable, Sendable {
    public let notificationsEnabled: Bool
    public let roomIds: [String]
}

/// A read response describes only the requested room/person scope.
struct ChatReadResponse: Decodable {
    let unreadCount: Int?
    let readScope: String?
    let topicId: String?
}

/// `message:new` socket event payload — just the fields the chat list
/// needs to update a row. The full message envelope decoded by the
/// conversation screen is richer; we only consume the room reference +
/// preview here.
public struct ChatMessageEvent: Decodable, Sendable, Hashable {
    public let id: String?
    public let roomId: String
    public let otherUserId: String?
    public let preview: String?
    public let createdAt: String?
    public let unreadFor: Int?
}

// MARK: - Messages (T2.2)

/// One sender row inline on a `ChatMessageDTO`. Only the fields the
/// conversation view actually reads.
public struct ChatMessageSender: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let username: String?
    public let name: String?
    public let profilePictureURL: String?
    /// The sender's public identity (`backend/serializers/identitySerializers.js`),
    /// which the messages routes send now; older servers send `name` and
    /// `username` instead.
    public internal(set) var displayName: String?
    public let handle: String?
    /// The identity's photo: the one the person shows neighbors, or a business's logo.
    public let avatarUrl: String?
    /// The identity's kind (`type`): `local` for a person, `business` for a business.
    public let identityType: String?

    private enum CodingKeys: String, CodingKey {
        case id, username, name, displayName, handle, avatarUrl
        case profilePictureURL = "profile_picture_url"
        case identityType = "type"
    }

    /// The photo beside the sender's messages; older servers send `profile_picture_url`.
    public var photoURL: URL? {
        (avatarUrl ?? profilePictureURL).flatMap(URL.init(string:))
    }
}

/// One message row in a chat thread. Backed by the `ChatMessage` row
/// joined with its sender (`user_id` → `sender`).
public struct ChatMessageDTO: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let roomId: String
    public let userId: String?
    public private(set) var messageText: String?
    public let messageType: String
    public private(set) var metadata: JSONValue?
    public let replyToId: String?
    /// Conversation-topic the message was filed under (`topic_id`
    /// column — the serializer spreads all message columns). `nil` for
    /// general/untopiced messages.
    public let topicId: String?
    public let clientMessageId: String?
    public let createdAt: String
    public private(set) var editedAt: String?
    public let deletedAt: String?
    public let deliveredAt: String?
    public private(set) var readAt: String?
    public private(set) var sender: ChatMessageSender?
    public let reactions: [ChatReactionSummary]
    public let attachments: [ChatAttachmentDTO]
    /// The person who wrote a message sent as a business (`actor_user_id`). The
    /// server names that only to the writer, so it is set on the business's
    /// messages you wrote yourself and nil everywhere else.
    public let actorUserId: String?
    /// A reply to a Moment names it, for the quote above the text (Moments contract "Chat").
    public let moment: ChatMomentRefDTO?
    /// An invoice's or a person's request's card, read live for the viewer: set only on a
    /// server-written `system` message whose `metadata.kind` is `money_request` (money loop contract 1a).
    public let moneyRequest: MoneyCardDTO?
    /// A business's quote as its card, read live for the viewer: set only on a server-written
    /// `system` message whose `metadata.kind` is `quote` (business Wave C).
    public let quote: BusinessQuoteCardDTO?
    /// Anything else in Pantopus this message is about, as this reader may see it (`backend/services/chatItems`).
    public let item: ChatItemCardDTO?
    /// It has a card this copy doesn't carry (one sent to the whole room): `ChatItemStore` asks for it.
    public let hasItem: Bool

    private enum CodingKeys: String, CodingKey {
        case id
        case roomId = "room_id"
        case userId = "user_id"
        case messageText = "message_text"
        case message
        case messageType = "message_type"
        case type
        case metadata
        case replyToId = "reply_to_id"
        case topicId = "topic_id"
        case clientMessageId = "client_message_id"
        case createdAt = "created_at"
        case editedAt = "edited_at"
        case deletedAt = "deleted_at"
        case deliveredAt = "delivered_at"
        case readAt = "read_at"
        case sender
        case reactions
        case attachments
        case actorUserId = "actor_user_id"
        case moment
        case moneyRequest = "money_request"
        case quote
        case item
        case hasItem = "has_item"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        roomId = try c.decode(String.self, forKey: .roomId)
        userId = try c.decodeIfPresent(String.self, forKey: .userId)
        messageText =
            try c.decodeIfPresent(String.self, forKey: .messageText)
                ?? c.decodeIfPresent(String.self, forKey: .message)
        messageType =
            try c.decodeIfPresent(String.self, forKey: .messageType)
                ?? c.decodeIfPresent(String.self, forKey: .type)
                ?? "text"
        metadata = try c.decodeIfPresent(JSONValue.self, forKey: .metadata)
        replyToId = try c.decodeIfPresent(String.self, forKey: .replyToId)
        topicId = try c.decodeIfPresent(String.self, forKey: .topicId)
        clientMessageId = try c.decodeIfPresent(String.self, forKey: .clientMessageId)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        editedAt = try c.decodeIfPresent(String.self, forKey: .editedAt)
        deletedAt = try c.decodeIfPresent(String.self, forKey: .deletedAt)
        deliveredAt = try c.decodeIfPresent(String.self, forKey: .deliveredAt)
        readAt = try c.decodeIfPresent(String.self, forKey: .readAt)
        sender = try c.decodeIfPresent(ChatMessageSender.self, forKey: .sender)
        reactions = try c.decodeIfPresent([ChatReactionSummary].self, forKey: .reactions) ?? []
        attachments = try c.decodeIfPresent([ChatAttachmentDTO].self, forKey: .attachments) ?? []
        actorUserId = try c.decodeIfPresent(String.self, forKey: .actorUserId)
        moment = try? c.decodeIfPresent(ChatMomentRefDTO.self, forKey: .moment)
        moneyRequest = try? c.decodeIfPresent(MoneyCardDTO.self, forKey: .moneyRequest)
        quote = try? c.decodeIfPresent(BusinessQuoteCardDTO.self, forKey: .quote)
        item = try? c.decodeIfPresent(ChatItemCardDTO.self, forKey: .item)
        hasItem = (try? c.decodeIfPresent(Bool.self, forKey: .hasItem)) ?? false
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(roomId, forKey: .roomId)
        try c.encodeIfPresent(userId, forKey: .userId)
        try c.encodeIfPresent(messageText, forKey: .messageText)
        try c.encode(messageType, forKey: .messageType)
        try c.encodeIfPresent(metadata, forKey: .metadata)
        try c.encodeIfPresent(replyToId, forKey: .replyToId)
        try c.encodeIfPresent(topicId, forKey: .topicId)
        try c.encodeIfPresent(clientMessageId, forKey: .clientMessageId)
        try c.encode(createdAt, forKey: .createdAt)
        try c.encodeIfPresent(editedAt, forKey: .editedAt)
        try c.encodeIfPresent(deletedAt, forKey: .deletedAt)
        try c.encodeIfPresent(deliveredAt, forKey: .deliveredAt)
        try c.encodeIfPresent(readAt, forKey: .readAt)
        try c.encodeIfPresent(sender, forKey: .sender)
        try c.encode(reactions, forKey: .reactions)
        try c.encode(attachments, forKey: .attachments)
        try c.encodeIfPresent(actorUserId, forKey: .actorUserId)
        try c.encodeIfPresent(moment, forKey: .moment)
        try c.encodeIfPresent(moneyRequest, forKey: .moneyRequest)
        try c.encodeIfPresent(quote, forKey: .quote)
        try c.encodeIfPresent(item, forKey: .item)
        if hasItem { try c.encode(hasItem, forKey: .hasItem) }
    }

    /// Edit responses carry the changed text, not hydrated files or viewer reactions.
    public func applyingEdit(_ edited: ChatMessageDTO) -> ChatMessageDTO {
        var updated = self
        updated.messageText = edited.messageText
        updated.editedAt = edited.editedAt
        // A line only the server writes, such as a voice call, says how it stands here.
        if messageType == "system", let metadata = edited.metadata { updated.metadata = metadata }
        return updated
    }

    public func replacingReadAt(_ readAt: String?) -> ChatMessageDTO {
        var updated = self
        updated.readAt = readAt
        return updated
    }

    /// Its sender under the name the reader may read now; a kept message has the one from when it was read.
    func namingSender(_ name: String) -> ChatMessageDTO {
        var updated = self
        updated.sender?.displayName = name
        return updated
    }

    public func replacingReactions(_ reactions: [ChatReactionSummary]) -> ChatMessageDTO {
        ChatMessageDTO(
            id: id,
            roomId: roomId,
            userId: userId,
            messageText: messageText,
            messageType: messageType,
            metadata: metadata,
            replyToId: replyToId,
            topicId: topicId,
            clientMessageId: clientMessageId,
            createdAt: createdAt,
            editedAt: editedAt,
            deletedAt: deletedAt,
            deliveredAt: deliveredAt,
            readAt: readAt,
            sender: sender,
            reactions: reactions,
            attachments: attachments,
            actorUserId: actorUserId,
            moment: moment,
            moneyRequest: moneyRequest,
            quote: quote,
            item: item,
            hasItem: hasItem
        )
    }

    public init(
        id: String,
        roomId: String,
        userId: String?,
        messageText: String?,
        messageType: String,
        metadata: JSONValue?,
        replyToId: String?,
        topicId: String? = nil,
        clientMessageId: String?,
        createdAt: String,
        editedAt: String?,
        deletedAt: String?,
        deliveredAt: String?,
        readAt: String?,
        sender: ChatMessageSender?,
        reactions: [ChatReactionSummary] = [],
        attachments: [ChatAttachmentDTO] = [],
        actorUserId: String? = nil,
        moment: ChatMomentRefDTO? = nil,
        moneyRequest: MoneyCardDTO? = nil,
        quote: BusinessQuoteCardDTO? = nil,
        item: ChatItemCardDTO? = nil,
        hasItem: Bool = false
    ) {
        self.id = id
        self.roomId = roomId
        self.userId = userId
        self.messageText = messageText
        self.messageType = messageType
        self.metadata = metadata
        self.replyToId = replyToId
        self.topicId = topicId
        self.clientMessageId = clientMessageId
        self.createdAt = createdAt
        self.editedAt = editedAt
        self.deletedAt = deletedAt
        self.deliveredAt = deliveredAt
        self.readAt = readAt
        self.sender = sender
        self.reactions = reactions
        self.attachments = attachments
        self.actorUserId = actorUserId
        self.moment = moment
        self.moneyRequest = moneyRequest
        self.quote = quote
        self.item = item
        self.hasItem = hasItem
    }
}

/// The Moment a chat message replies to (Moments contract "Chat"). The
/// picture's link is signed for 15 minutes and is never written to the
/// phone's chat cache; a quote read back from it shows the kind instead.
public struct ChatMomentRefDTO: Codable, Sendable, Hashable {
    public let id: String
    /// `photo`, `video` or `text`.
    public let kind: String
    public let thumbURL: String?
    public let ended: Bool
    /// On a conversation row: the viewer sent that reply.
    public let fromMe: Bool?
    /// A live text card's color name and its first words (contract v3.2); nil for a photo or video, once
    /// ended, and from a server that doesn't send them.
    public let background: String?
    public let excerpt: String?

    private enum CodingKeys: String, CodingKey {
        case id, kind, ended, background, excerpt
        case thumbURL = "thumb_url"
        case thumbURLCamel = "thumbUrl"
        case fromMe = "from_me"
        case fromMeCamel = "fromMe"
    }

    public init(
        id: String,
        kind: String,
        thumbURL: String?,
        ended: Bool,
        fromMe: Bool?,
        background: String? = nil,
        excerpt: String? = nil
    ) {
        self.id = id
        self.kind = kind
        self.thumbURL = thumbURL
        self.ended = ended
        self.fromMe = fromMe
        self.background = background
        self.excerpt = excerpt
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? "photo"
        // Socket frames arrive with camel-cased keys.
        thumbURL = try c.decodeIfPresent(String.self, forKey: .thumbURL) ?? c.decodeIfPresent(String.self, forKey: .thumbURLCamel)
        ended = try c.decodeIfPresent(Bool.self, forKey: .ended) ?? false
        fromMe = try c.decodeIfPresent(Bool.self, forKey: .fromMe) ?? c.decodeIfPresent(Bool.self, forKey: .fromMeCamel)
        background = try c.decodeIfPresent(String.self, forKey: .background)
        excerpt = try c.decodeIfPresent(String.self, forKey: .excerpt)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(kind, forKey: .kind)
        try c.encode(ended, forKey: .ended)
        try c.encodeIfPresent(fromMe, forKey: .fromMe)
        // The color is kept with the thread; the card's words, like the picture's link, are not.
        try c.encodeIfPresent(background, forKey: .background)
    }

    public var thumbnail: URL? {
        ended ? nil : thumbURL.flatMap(URL.init(string:))
    }
}

public struct ChatAttachmentDTO: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let fileURL: String?
    public let originalFilename: String?
    public let mimeType: String?
    public let fileSize: Int?
    public let fileType: String?
    public let liveVideoFileId: String?
    public let livePhotoFileId: String?
    /// Upright, in pixels; nil on older messages, like the two below.
    public let width: Int?
    public let height: Int?
    public let durationMs: Int?
    /// A small copy of a photo, or a video's first frame.
    public let thumbnailURL: String?

    private enum CodingKeys: String, CodingKey {
        case width, height
        case durationMs = "duration_ms"
        case thumbnailURL = "thumbnail_url"
        case id
        case fileURL = "file_url"
        case originalFilename = "original_filename"
        case mimeType = "mime_type"
        case fileSize = "file_size"
        case fileType = "file_type"
        case liveVideoFileId = "live_video_file_id"
        case livePhotoFileId = "live_photo_file_id"
    }
}

public struct ChatMediaUploadResponse: Decodable, Sendable, Hashable {
    public let message: String
    public let media: [ChatAttachmentDTO]
}

public struct AIMediaUploadResponse: Decodable, Sendable, Hashable {
    public struct Image: Decodable, Sendable, Hashable {
        public let url: String
        public let key: String?
        public let name: String?
        public let mimeType: String?
        public let size: Int?

        private enum CodingKeys: String, CodingKey {
            case url, key, name, size
            case mimeType = "mime_type"
        }
    }

    public let message: String
    public let images: [Image]
}

public struct ChatReactionSummary: Codable, Sendable, Hashable, Identifiable {
    public var id: String {
        reaction
    }

    public let reaction: String
    public let count: Int
    public let reactedByMe: Bool
    public let users: [User]?

    public struct User: Codable, Sendable, Hashable {
        public let id: String
    }

    public init(reaction: String, count: Int, reactedByMe: Bool, users: [User]? = nil) {
        self.reaction = reaction
        self.count = count
        self.reactedByMe = reactedByMe
        self.users = users
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        reaction = try container.decode(String.self, forKey: .reaction)
        count = try container.decode(Int.self, forKey: .count)
        reactedByMe = try container.decodeIfPresent(Bool.self, forKey: .reactedByMe) ?? false
        users = try container.decodeIfPresent([User].self, forKey: .users)
    }

    public func includes(_ viewerId: String) -> Bool {
        users.map { $0.contains { $0.id == viewerId } } ?? reactedByMe
    }

    private enum CodingKeys: String, CodingKey {
        case reaction, count, users
        case reactedByMe = "reacted_by_me"
    }
}

/// `GET /api/chat/rooms/:roomId/messages` /
/// `GET /api/chat/conversations/:otherUserId/messages` envelope.
public struct ChatMessagesResponse: Decodable, Sendable, Hashable {
    public let messages: [ChatMessageDTO]
    public let hasMore: Bool?
    public let nextCursor: String?
    public let roomIds: [String]?
    /// Set when the conversation takes no messages from you: a direct chat
    /// with a draft or closed business (`code` NOT_PUBLISHED). Nil from
    /// older servers, which leave the key out.
    public var sendRefusal: ChatSendRefusal?
    public var syncCursors: [String: Int64]?
    public var anchorMessageId: String?
    public var hasMoreAfter: Bool?

    private enum CodingKeys: String, CodingKey {
        case messages, hasMore, nextCursor, roomIds, sendRefusal, syncCursors, anchorMessageId, hasMoreAfter
    }
}

public struct ChatSearchResponse: Decodable, Sendable {
    public let messages: [ChatMessageDTO]
    public let roomContexts: [String: ChatSearchRoomContext]
    public let hasMore: Bool
    public let nextCursor: String?
}

public struct ChatSearchRoomContext: Decodable, Sendable {
    public let conversationId: String
    public let kind: String
    public let name: String
    public let identity: Identity?

    public struct Identity: Decodable, Sendable {
        public let identityKind: String?
        public let verified: Bool?
        public let badges: [String]?
        /// The person's photo, as the chat list shows it.
        public let avatarUrl: String?

        private enum CodingKeys: String, CodingKey {
            case identityKind = "identity_kind"
            case verified, badges, avatarUrl
        }
    }
}

/// A delta row is either a complete accepted message or a deletion tombstone.
public struct ChatMessageChange: Decodable, Sendable {
    public let id: String
    public let message: ChatMessageDTO?

    private enum CodingKeys: String, CodingKey { case id, deleted }

    public init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        message = try values.decodeIfPresent(Bool.self, forKey: .deleted) == true ? nil : ChatMessageDTO(from: decoder)
    }
}

public struct ChatChangesResponse: Decodable, Sendable {
    public let messages: [ChatMessageChange]
    public let roomIds: [String]
    public let resetRequired: Bool
    public let hasMore: Bool
    public let syncCursors: [String: Int64]
    public let untilCursors: [String: Int64]
    public let readReceipts: [ChatRealtimeRead]?
    public let messageReadReceipts: [ChatMessageReadReceipt]?
    /// A chat with one person: whether this person blocks the other one. Nil when the server couldn't tell.
    public var block: ChatBlock?
}

/// What somebody who blocks the other person reads where the message box is; nil while they don't.
public struct ChatBlock: Decodable, Sendable {
    public let refusal: ChatSendRefusal?
}

public struct ChatMessageReadReceipt: Decodable, Sendable {
    public let messageId: String
    public let readAt: String?
}

/// Why a conversation takes no messages, as the server words it (`backend/routes/chats.js`
/// `unpublishedDirectRoomRefusal`).
public struct ChatSendRefusal: Decodable, Sendable, Hashable {
    public let error: String
    public let code: String?
}

/// `POST /api/chat/messages` envelope.
public struct SendChatMessageResponse: Decodable, Sendable, Hashable {
    public let message: ChatMessageDTO
}

/// `POST /api/chat/direct` envelope. The backend also returns an
/// `otherUser` summary; the conversation flow only needs the room id.
public struct CreateDirectChatResponse: Decodable, Sendable, Hashable {
    public let roomId: String

    private enum CodingKeys: String, CodingKey {
        case roomId
    }
}

/// `POST /api/chat/messages/:id/react` envelope.
public struct ReactToChatMessageResponse: Decodable, Sendable, Hashable {
    public let messageId: String?
    public let reaction: String?
    public let counts: [String: Int]?
    public let reactions: [ChatReactionSummary]?

    private enum CodingKeys: String, CodingKey {
        case messageId = "message_id"
        case reaction, counts, reactions
    }
}

// MARK: - Realtime message envelopes

/// `message:new` socket payload at the conversation view-model layer
/// — richer than `ChatMessageEvent` used by the list. The socket
/// decoder converts snake_case → camelCase automatically.
/// Full socket row plus its recipient-specific person-thread routing hint.
public struct ChatRealtimeMessageEnvelope: Decodable, Sendable {
    public let message: ChatMessageDTO
    public let otherUserId: String?

    private enum CodingKeys: String, CodingKey {
        case otherUserId = "other_user_id"
    }

    public init(from decoder: any Decoder) throws {
        message = try ChatMessageDTO(from: decoder)
        otherUserId = try decoder.container(keyedBy: CodingKeys.self).decodeIfPresent(String.self, forKey: .otherUserId)
    }
}

public struct ChatRealtimeMessage: Decodable, Sendable, Hashable {
    public let id: String
    public let roomId: String
    public let userId: String?
    public let messageText: String?
    public let messageType: String?
    public let createdAt: String?
    public let clientMessageId: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case roomId
        case userId
        case messageText
        case messageType
        case createdAt
        case clientMessageId
        case message
        case type
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        roomId = try c.decode(String.self, forKey: .roomId)
        userId = try c.decodeIfPresent(String.self, forKey: .userId)
        messageText = try c.decodeIfPresent(String.self, forKey: .messageText)
            ?? c.decodeIfPresent(String.self, forKey: .message)
        messageType = try c.decodeIfPresent(String.self, forKey: .messageType)
            ?? c.decodeIfPresent(String.self, forKey: .type)
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
        clientMessageId = try c.decodeIfPresent(String.self, forKey: .clientMessageId)
    }
}

/// `message:edited` socket payload.
public struct ChatRealtimeMessageUpdate: Decodable, Sendable, Hashable {
    public let updatedMessage: ChatMessageDTO?
    public let id: String
    public let roomId: String?
    public let messageText: String?
    public let editedAt: String?
    public let deliveredAt: String?
    public let readAt: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case messageId
        case roomId
        case messageText
        case editedAt
        case deliveredAt
        case readAt
        case message
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        updatedMessage = try? c.decode(ChatMessageDTO.self, forKey: .message)
        let message = try c.decodeIfPresent([String: JSONValue].self, forKey: .message)
        id = try c.decodeIfPresent(String.self, forKey: .id)
            ?? c.decodeIfPresent(String.self, forKey: .messageId)
            ?? Self.string(from: message, key: "id")
            ?? ""
        roomId = try c.decodeIfPresent(String.self, forKey: .roomId)
            ?? Self.string(from: message, key: "room_id")
        messageText = try c.decodeIfPresent(String.self, forKey: .messageText)
            ?? Self.string(from: message, key: "message_text")
            ?? Self.string(from: message, key: "message")
        editedAt = try c.decodeIfPresent(String.self, forKey: .editedAt)
            ?? Self.string(from: message, key: "edited_at")
        deliveredAt = try c.decodeIfPresent(String.self, forKey: .deliveredAt)
            ?? Self.string(from: message, key: "delivered_at")
        readAt = try c.decodeIfPresent(String.self, forKey: .readAt)
            ?? Self.string(from: message, key: "read_at")
    }

    private static func string(from dict: [String: JSONValue]?, key: String) -> String? {
        guard let value = dict?[key], case let .string(raw) = value else { return nil }
        return raw
    }
}

/// `message:deleted` socket payload.
public struct ChatRealtimeMessageDelete: Decodable, Sendable, Hashable {
    public let id: String
    public let roomId: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case messageId
        case roomId
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(String.self, forKey: .id)
            ?? c.decodeIfPresent(String.self, forKey: .messageId)
            ?? ""
        roomId = try c.decodeIfPresent(String.self, forKey: .roomId)
    }
}

/// `message:reaction_updated` socket payload.
public struct ChatRealtimeReaction: Decodable, Sendable, Hashable {
    public let messageId: String
    public let reaction: String?
    public let counts: [String: Int]?
    public let reactions: [Summary]?

    public struct Summary: Decodable, Sendable, Hashable {
        public let reaction: String
        public let count: Int
        public let users: [User]?

        public struct User: Decodable, Sendable, Hashable {
            public let id: String
        }
    }
}

/// A recipient acknowledged a bounded position, not every message in the room.
public struct ChatRealtimeRead: Decodable, Sendable, Hashable {
    public var directReceiptEligible: Bool?
    public let userId: String
    public let roomId: String
    public let readAt: String?
    public let throughMessageId: String?
    public var throughCreatedAt: String?
}

/// Topic boundaries never imply reads outside this room and topic.
public struct ChatRealtimeTopicRead: Decodable, Sendable {
    public var directReceiptEligible: Bool?
    public let userId: String
    public let roomId: String
    public let topicId: String
    public let readAt: String?
    public let throughMessageId: String?
    public let throughCreatedAt: String?
}

/// `typing:user` / `typing:stopped` socket payloads — broadcast to a
/// room (excluding the sender) while a member types
/// (`backend/socket/chatSocketio.js:345-397`). `username` is omitted
/// here; the conversation header already knows the counterparty.
public struct ChatRealtimeTyping: Decodable, Sendable, Hashable {
    public let userId: String
    public let roomId: String
}

/// `user:online` / `user:offline` socket payloads — broadcast to every
/// connected client on a user's first connect / last disconnect
/// (`backend/socket/chatSocketio.js:240` / `:646`). Payload is
/// `{ userId }`.
public struct ChatRealtimePresence: Decodable, Sendable, Hashable {
    public let userId: String
}

/// `room:join` ack payload. Socket.IO returns recent messages as a
/// reconnect/backfill safety net after the server verifies membership.
public struct ChatRoomJoinAck: Decodable, Sendable, Hashable {
    public let success: Bool
    public let messages: [ChatMessageDTO]?
}
