//
//  PostCommentRequest.swift
//  Pantopus
//
//  Request + response payloads for `POST /api/posts/:id/comments` and
//  `GET /api/posts/:id/comments`. Routes: `backend/routes/posts.js:2431`
//  and `:2520`.
//

import Foundation

/// Optional single action chip attached to a verified business Pulse reply (`POST /api/posts/:id/comments`).
public struct BusinessReplyAttachmentRequest: Encodable, Sendable, Hashable {
    public let type: String
    public let id: String?
    public let planId: String?
    public let eventTypeId: String?

    public init(type: String, id: String? = nil, planId: String? = nil, eventTypeId: String? = nil) {
        self.type = type
        self.id = id
        self.planId = planId
        self.eventTypeId = eventTypeId
    }

    private enum CodingKeys: String, CodingKey {
        case type, id
        case planId = "plan_id"
        case eventTypeId = "event_type_id"
    }
}

/// `POST /api/posts/:id/comments` body. `parentCommentId` is omitted for
/// top-level comments.
public struct PostCommentRequest: Encodable, Sendable, Hashable {
    public let comment: String
    public let parentCommentId: String?
    public let clientRequestId: String?
    /// `pen_name` for a reply under the person's made-up name, or `business` for a Wave B verified business reply.
    public let postAs: String?
    /// Target verified business user id when `postAs == "business"`.
    public let businessId: String?
    /// Optional validated single action chip on a verified business reply.
    public let attachment: BusinessReplyAttachmentRequest?

    public init(
        comment: String,
        parentCommentId: String? = nil,
        clientRequestId: String? = nil,
        postAs: String? = nil,
        businessId: String? = nil,
        attachment: BusinessReplyAttachmentRequest? = nil
    ) {
        self.comment = comment
        self.parentCommentId = parentCommentId
        self.clientRequestId = clientRequestId
        self.postAs = postAs
        self.businessId = businessId
        self.attachment = attachment
    }

    private enum CodingKeys: String, CodingKey {
        case comment
        case parentCommentId
        case clientRequestId
        case postAs
        case businessId
        case attachment
    }
}

/// Rolling 7-day unsolicited (`organic_match`) reply quota for a verified business.
public struct BusinessReplyWeeklyQuotaDTO: Decodable, Sendable, Hashable {
    public let used: Int
    public let limit: Int
    public let remaining: Int
}

public struct BusinessReplyCatalogChoiceDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let label: String
}

public struct BusinessReplyPlanChoiceDTO: Decodable, Sendable, Hashable, Identifiable {
    public let planId: String
    public let title: String

    public var id: String {
        planId
    }

    private enum CodingKeys: String, CodingKey {
        case title
        case planId = "plan_id"
    }
}

public struct BusinessReplyBookingChoiceDTO: Decodable, Sendable, Hashable, Identifiable {
    public let eventTypeId: String
    public let name: String

    public var id: String {
        eventTypeId
    }

    private enum CodingKeys: String, CodingKey {
        case name
        case eventTypeId = "event_type_id"
    }
}

public struct BusinessReplyAttachmentChoicesDTO: Decodable, Sendable, Hashable {
    public let catalogItems: [BusinessReplyCatalogChoiceDTO]
    public let plans: [BusinessReplyPlanChoiceDTO]
    public let bookingLinks: [BusinessReplyBookingChoiceDTO]

    private enum CodingKeys: String, CodingKey {
        case plans
        case catalogItems = "catalog_items"
        case bookingLinks = "booking_links"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        catalogItems = (try? c.decodeIfPresent([BusinessReplyCatalogChoiceDTO].self, forKey: .catalogItems)) ?? []
        plans = (try? c.decodeIfPresent([BusinessReplyPlanChoiceDTO].self, forKey: .plans)) ?? []
        bookingLinks = (try? c.decodeIfPresent([BusinessReplyBookingChoiceDTO].self, forKey: .bookingLinks)) ?? []
    }

    public init(
        catalogItems: [BusinessReplyCatalogChoiceDTO] = [],
        plans: [BusinessReplyPlanChoiceDTO] = [],
        bookingLinks: [BusinessReplyBookingChoiceDTO] = []
    ) {
        self.catalogItems = catalogItems
        self.plans = plans
        self.bookingLinks = bookingLinks
    }
}

public struct BusinessReplyOptionDTO: Decodable, Sendable, Hashable, Identifiable {
    public let businessId: String
    public let name: String
    public let username: String?
    public let avatarURL: String?
    public let verified: Bool
    public let replyBasis: String
    public let alreadyReplied: Bool
    public let totalRepliesOnPost: Int
    public let canReply: Bool
    public let canReplyFollowup: Bool
    public let weeklyReplies: BusinessReplyWeeklyQuotaDTO
    public let attachmentChoices: BusinessReplyAttachmentChoicesDTO

    public var id: String {
        businessId
    }

    private enum CodingKeys: String, CodingKey {
        case name, username, verified
        case businessId = "business_id"
        case avatarURL = "avatar_url"
        case replyBasis = "reply_basis"
        case alreadyReplied = "already_replied"
        case totalRepliesOnPost = "total_replies_on_post"
        case canReply = "can_reply"
        case canReplyFollowup = "can_reply_followup"
        case weeklyReplies = "weekly_replies"
        case attachmentChoices = "attachment_choices"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        businessId = try c.decode(String.self, forKey: .businessId)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? "Business"
        username = try? c.decodeIfPresent(String.self, forKey: .username)
        avatarURL = try? c.decodeIfPresent(String.self, forKey: .avatarURL)
        verified = (try? c.decodeIfPresent(Bool.self, forKey: .verified)) ?? false
        replyBasis = (try? c.decodeIfPresent(String.self, forKey: .replyBasis)) ?? "organic_match"
        alreadyReplied = (try? c.decodeIfPresent(Bool.self, forKey: .alreadyReplied)) ?? false
        totalRepliesOnPost = (try? c.decodeIfPresent(Int.self, forKey: .totalRepliesOnPost)) ?? 0
        canReply = (try? c.decodeIfPresent(Bool.self, forKey: .canReply)) ?? false
        canReplyFollowup = (try? c.decodeIfPresent(Bool.self, forKey: .canReplyFollowup)) ?? false
        weeklyReplies = (try? c.decode(BusinessReplyWeeklyQuotaDTO.self, forKey: .weeklyReplies))
            ?? BusinessReplyWeeklyQuotaDTO(used: 0, limit: 5, remaining: 5)
        attachmentChoices = (try? c.decode(BusinessReplyAttachmentChoicesDTO.self, forKey: .attachmentChoices))
            ?? BusinessReplyAttachmentChoicesDTO()
    }
}

public struct BusinessReplyOptionsResponse: Decodable, Sendable {
    public let options: [BusinessReplyOptionDTO]
}

/// `POST /api/posts/:id/comments` envelope — returns the new row.
public struct PostCommentCreateResponse: Decodable, Sendable, Hashable {
    public let message: String?
    public let comment: PostCommentDTO
}

/// `GET /api/posts/:id/comments` envelope.
public struct PostCommentsResponse: Decodable, Sendable, Hashable {
    public let comments: [PostCommentDTO]
}
