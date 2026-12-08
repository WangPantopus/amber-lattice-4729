//
//  BusinessInboxDTOs.swift
//  Pantopus
//
//  Wire shapes for the business-side inbox:
//    · `GET /api/chat/business/:businessUserId/rooms`
//      (`backend/routes/chats.js:756-775` builds the row);
//    · `GET /api/businesses/:businessId/matched-posts`
//      (`backend/routes/businesses.js:4380` selects the columns).
//
//  Snake_case is mapped explicitly — `APIClient` does not apply
//  `convertFromSnakeCase`.
//

import Foundation

// MARK: - Messages

/// Envelope for the business chat inbox. Encodable too: the last confirmed
/// envelope is kept in the encrypted chat store (`ChatLocalStore`).
public struct BusinessInboxRoomsResponse: Codable, Sendable {
    public let rooms: [BusinessInboxRoomDTO]
    public let total: Int?
    public let totalUnread: Int?
    public let hasMore: Bool?
    public let nextCursor: String?

    enum CodingKeys: String, CodingKey {
        case rooms, total, totalUnread, hasMore, nextCursor
    }
}

/// One room the business identity participates in. The serializer flattens
/// the counterpart onto `other_participant_*` fields rather than nesting a
/// participants array.
public struct BusinessInboxRoomDTO: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let roomType: String?
    public let roomName: String?
    public let lastMessageAt: String?
    public let lastMessagePreview: String?
    public let unreadCount: Int?
    public let otherParticipantName: String?
    public let otherParticipantUsername: String?
    /// The counterpart's public identity; only its photo is read.
    public let otherParticipantIdentity: Identity?

    /// The photo the counterpart shows neighbors.
    public struct Identity: Codable, Sendable, Hashable {
        public let avatarUrl: String?
    }

    enum CodingKeys: String, CodingKey {
        case id
        case roomType = "room_type"
        case roomName = "room_name"
        case lastMessageAt = "last_message_at"
        case lastMessagePreview = "last_message_preview"
        case unreadCount = "unread_count"
        case otherParticipantName = "other_participant_name"
        case otherParticipantUsername = "other_participant_username"
        case otherParticipantIdentity = "other_participant_identity"
    }
}

// MARK: - Mentions

/// Envelope for the matched-posts ("Mentions") section.
public struct BusinessMatchedPostsResponse: Decodable, Sendable {
    public let posts: [BusinessMatchedPostDTO]
    public let pagination: BusinessMatchedPostsPageDTO?
    public let weeklyReplies: BusinessReplyWeeklyQuotaDTO?
    public let canReplyAsBusiness: Bool
    public let verificationRequired: Bool
    public let attachmentChoices: BusinessReplyAttachmentChoicesDTO?

    enum CodingKeys: String, CodingKey {
        case posts, pagination
        case weeklyReplies = "weekly_replies"
        case canReplyAsBusiness = "can_reply_as_business"
        case verificationRequired = "verification_required"
        case attachmentChoices = "attachment_choices"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        posts = (try? c.decodeIfPresent([BusinessMatchedPostDTO].self, forKey: .posts)) ?? []
        pagination = try? c.decodeIfPresent(BusinessMatchedPostsPageDTO.self, forKey: .pagination)
        weeklyReplies = try? c.decodeIfPresent(BusinessReplyWeeklyQuotaDTO.self, forKey: .weeklyReplies)
        canReplyAsBusiness = (try? c.decodeIfPresent(Bool.self, forKey: .canReplyAsBusiness)) ?? false
        verificationRequired = (try? c.decodeIfPresent(Bool.self, forKey: .verificationRequired)) ?? false
        attachmentChoices = try? c.decodeIfPresent(BusinessReplyAttachmentChoicesDTO.self, forKey: .attachmentChoices)
    }
}

public struct BusinessMatchedPostsPageDTO: Decodable, Sendable, Hashable {
    public let page: Int?
    public let pageSize: Int?
    public let totalCount: Int?
    public let totalPages: Int?

    enum CodingKeys: String, CodingKey {
        case page
        case pageSize = "page_size"
        case totalCount = "total_count"
        case totalPages = "total_pages"
    }
}

/// One neighborhood post whose `matched_business_ids` contains this
/// business (or mentions / venue-tags it).
public struct BusinessMatchedPostDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String?
    public let content: String?
    public let postType: String?
    public let likeCount: Int?
    public let commentCount: Int?
    public let createdAt: String?
    public let creator: BusinessMatchedPostCreatorDTO?
    public let replyBasis: String?
    public let alreadyReplied: Bool
    public let canReply: Bool

    enum CodingKeys: String, CodingKey {
        case id, title, content, creator
        case postType = "post_type"
        case likeCount = "like_count"
        case commentCount = "comment_count"
        case createdAt = "created_at"
        case replyBasis = "reply_basis"
        case alreadyReplied = "already_replied"
        case canReply = "can_reply"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try? c.decodeIfPresent(String.self, forKey: .title)
        content = try? c.decodeIfPresent(String.self, forKey: .content)
        postType = try? c.decodeIfPresent(String.self, forKey: .postType)
        likeCount = try? c.decodeIfPresent(Int.self, forKey: .likeCount)
        commentCount = try? c.decodeIfPresent(Int.self, forKey: .commentCount)
        createdAt = try? c.decodeIfPresent(String.self, forKey: .createdAt)
        creator = try? c.decodeIfPresent(BusinessMatchedPostCreatorDTO.self, forKey: .creator)
        replyBasis = try? c.decodeIfPresent(String.self, forKey: .replyBasis)
        alreadyReplied = (try? c.decodeIfPresent(Bool.self, forKey: .alreadyReplied)) ?? false
        canReply = (try? c.decodeIfPresent(Bool.self, forKey: .canReply)) ?? false
    }
}

public struct BusinessMatchedPostCreatorDTO: Decodable, Sendable, Hashable {
    public let id: String?
    public let name: String?
    public let username: String?
    public let profilePictureUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, name, username
        case profilePictureUrl = "profile_picture_url"
    }
}
