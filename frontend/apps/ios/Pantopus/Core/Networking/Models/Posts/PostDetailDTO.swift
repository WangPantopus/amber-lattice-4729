// DTOs for GET /api/posts/:id. A post's reactions (Going, or each emoji's
// count and the viewer's own) are set through `POST /api/posts/:id/like`.

import Foundation

// swiftlint:disable file_length

/// Public-profile credential supplied by the identity serializer.
public struct FeedAuthorCredentialDTO: Decodable, Sendable, Hashable {
    public let status: String?
}

/// Author / business-author projection on a post. Accepts the legacy
/// `{ username, name, first_name }` shape, the P0.4 identity projection
/// `{ handle, displayName, avatarUrl }` returned by `attachIdentityAuthors`,
/// and the Pulse author `{ display_name, avatar_url }` (contract 2.1).
public struct PostCreatorDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let username: String?
    public let name: String?
    public let firstName: String?
    public let lastName: String?
    public let profilePictureURL: String?
    public let city: String?
    public let state: String?
    public let accountType: String?
    /// The identity projection's kind (`type`): `business` for a post written
    /// as a business, whose `id` is then the business's.
    public let identityType: String?
    private let wireDisplayName: String?
    public let credential: FeedAuthorCredentialDTO?
    /// A made-up name (`type` `pen_name`, contract "What the server sends"): `id` is the made-up name's.
    public let madeUp: Bool
    /// `made_up_name`, `verified_home` on a made-up name.
    public let badges: [String]
    /// Sent only to the person who wrote it under their made-up name: the card says "(you)".
    public let isYou: Bool
    /// Wave B: business comment author metadata (`kind == "business"`, `verified`, `href`).
    public let kind: String?
    public let verified: Bool?
    public let href: String?

    private enum CodingKeys: String, CodingKey {
        case id, username, name, handle, kind, verified, href
        case identityType = "type"
        case displayName, credential
        case displayNameSnake = "display_name"
        case firstName = "first_name"
        case lastName = "last_name"
        case profilePictureURL = "profile_picture_url"
        case avatarUrl
        case avatarURLSnake = "avatar_url"
        case city, state
        case accountType = "account_type"
        case madeUp, badges, isYou
    }

    public init(
        id: String,
        username: String?,
        name: String?,
        firstName: String?,
        lastName: String?,
        profilePictureURL: String?,
        city: String?,
        state: String?,
        accountType: String?,
        identityType: String? = nil
    ) {
        self.id = id
        self.username = username
        self.name = name
        self.firstName = firstName
        self.lastName = lastName
        self.profilePictureURL = profilePictureURL
        self.city = city
        self.state = state
        self.accountType = accountType
        self.identityType = identityType
        wireDisplayName = nil
        credential = nil
        madeUp = identityType == "pen_name"
        badges = []
        isYou = false
        kind = nil
        verified = nil
        href = nil
    }

    /// Tolerant (Pulse S2): a field that is missing, null or of another shape
    /// reads as absent rather than failing the post or reply it belongs to.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let rawId = c.lenient(String.self, forKey: .id)
        let usernameValue = c.lenient(String.self, forKey: .username)
        let handleValue = c.lenient(String.self, forKey: .handle)
        id = rawId ?? usernameValue ?? handleValue ?? "pantopus"
        username = usernameValue ?? handleValue
        wireDisplayName = c.lenient(String.self, forKey: .displayName)
            ?? c.lenient(String.self, forKey: .displayNameSnake)
        credential = c.lenient(FeedAuthorCredentialDTO.self, forKey: .credential)
        name = c.lenient(String.self, forKey: .name)
        firstName = c.lenient(String.self, forKey: .firstName)
        lastName = c.lenient(String.self, forKey: .lastName)
        profilePictureURL = c.lenient(String.self, forKey: .profilePictureURL)
            ?? c.lenient(String.self, forKey: .avatarUrl)
            ?? c.lenient(String.self, forKey: .avatarURLSnake)
        city = c.lenient(String.self, forKey: .city)
        state = c.lenient(String.self, forKey: .state)
        accountType = c.lenient(String.self, forKey: .accountType)
        identityType = c.lenient(String.self, forKey: .identityType)
        madeUp = c.lenient(Bool.self, forKey: .madeUp) ?? (identityType == "pen_name")
        badges = c.lenient([String].self, forKey: .badges) ?? []
        isYou = c.lenient(Bool.self, forKey: .isYou) ?? false
        kind = c.lenient(String.self, forKey: .kind)
        verified = c.lenient(Bool.self, forKey: .verified)
        href = c.lenient(String.self, forKey: .href)
    }

    /// The made-up name's id, when this author is one; nil for a person, a business or a home.
    public var penNameId: String? {
        madeUp || identityType == "pen_name" ? id : nil
    }

    /// Best-effort display name across the various populated fields.
    public var displayName: String {
        if let wireDisplayName, !wireDisplayName.isEmpty { return wireDisplayName }
        if let name, !name.isEmpty { return name }
        let combined = [firstName, lastName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
        if !combined.isEmpty { return combined }
        if let handle = MadeUpUsername.handle(username) { return handle }
        return "Pantopus user"
    }

    /// The page a business author opens: its id, while the business is
    /// published (the identity carries its handle only then, as the web's
    /// `/b/` link). Nil for other authors and for a business without a page.
    public var businessPageId: String? {
        guard identityType == "business", username?.isEmpty == false else { return nil }
        return id
    }

    /// Locality summary — "City, ST" if both, else city, else state, else nil.
    public var locality: String? {
        switch (city?.isEmpty, state?.isEmpty) {
        case (false, false) where city != nil && state != nil: "\(city ?? ""), \(state ?? "")"
        case (false, _) where city != nil: city
        case (_, false) where state != nil: state
        default: nil
        }
    }
}

/// Home reference attached to a post.
public struct PostHomeRefDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let address: String?
    public let city: String?
    public let state: String?
}

/// One file attached to a comment — projected by
/// `attachFilesToComments` (`backend/routes/posts.js:422`).
public struct CommentAttachmentDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let fileURL: String
    public let mimeType: String?
    public let originalFilename: String?

    private enum CodingKeys: String, CodingKey {
        case id
        case fileURL = "file_url"
        case mimeType = "mime_type"
        case originalFilename = "original_filename"
    }
}

/// Wave B: single server-hydrated action chip on a verified business Pulse comment.
public struct PostCommentBusinessAttachmentDTO: Decodable, Sendable, Hashable {
    public let type: String
    public let id: String?
    public let planId: String?
    public let eventTypeId: String?
    public let businessId: String?
    public let label: String
    public let sublabel: String?
    public let status: String?
    public let href: String?

    public var isInactive: Bool {
        status == "ended" || status == "sold_out"
    }

    private enum CodingKeys: String, CodingKey {
        case type, id, label, sublabel, status, href
        case planId = "plan_id"
        case eventTypeId = "event_type_id"
        case businessId = "business_id"
    }
}

/// A single comment on a post. Route reference:
/// `backend/routes/posts.js:2157`.
public struct PostCommentDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let postId: String
    /// Nil for a reply whose author deleted their account ("Reply removed", contract 2.2).
    public let userId: String?
    public let parentCommentId: String?
    public let comment: String
    public let createdAt: String
    /// Deleted, or removed (`removed`, contract 2.2): this screen shows neither.
    public let isDeleted: Bool
    public let userHasLiked: Bool?
    public let likeCount: Int?
    public let author: PostCreatorDTO?
    public let attachments: [CommentAttachmentDTO]?
    /// Written under a made-up name (contract "What the server sends"); false from an older server.
    public let madeUpName: Bool
    /// The viewer wrote it (sent only to them on a made-up-name reply): the row says "(you)".
    public let viewerIsAuthor: Bool
    /// Wave B: `'business'` when written by a verified business.
    public let identityContextType: String?
    public let replyBasis: String?
    public let canDelete: Bool
    public let attachment: PostCommentBusinessAttachmentDTO?

    private enum CodingKeys: String, CodingKey {
        case id
        case postId = "post_id"
        case userId = "user_id"
        case parentCommentId = "parent_comment_id"
        case comment
        case createdAt = "created_at"
        case isDeleted = "is_deleted"
        case removed
        case userHasLiked
        case likeCount = "like_count"
        case author
        case attachments
        case madeUpName = "made_up_name"
        case viewerIsAuthor = "viewer_is_author"
        case identityContextType = "identity_context_type"
        case replyBasis = "reply_basis"
        case canDelete = "can_delete"
        case attachment
    }

    /// Tolerant (Pulse S2): only `id` is required; a field that is missing,
    /// null or of another shape reads as absent, and an unreadable
    /// attachment is left out.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        postId = c.lenient(String.self, forKey: .postId) ?? ""
        userId = c.lenient(String.self, forKey: .userId)
        parentCommentId = c.lenient(String.self, forKey: .parentCommentId)
        comment = c.lenient(String.self, forKey: .comment) ?? ""
        createdAt = c.lenient(String.self, forKey: .createdAt) ?? ""
        isDeleted = c.lenient(Bool.self, forKey: .isDeleted) == true || c.lenient(Bool.self, forKey: .removed) == true
        userHasLiked = c.lenient(Bool.self, forKey: .userHasLiked)
        likeCount = c.lenient(Int.self, forKey: .likeCount)
        author = c.lenient(PostCreatorDTO.self, forKey: .author)
        attachments = c.lenient(LossyList<CommentAttachmentDTO>.self, forKey: .attachments)?.items
        madeUpName = c.lenient(Bool.self, forKey: .madeUpName) ?? (author?.penNameId != nil)
        viewerIsAuthor = c.lenient(Bool.self, forKey: .viewerIsAuthor) ?? (author?.isYou == true)
        identityContextType = c.lenient(String.self, forKey: .identityContextType)
        replyBasis = c.lenient(String.self, forKey: .replyBasis)
        canDelete = c.lenient(Bool.self, forKey: .canDelete) ?? false
        attachment = c.lenient(PostCommentBusinessAttachmentDTO.self, forKey: .attachment)
    }

    /// The made-up name's id, on a reply written under one.
    public var penNameId: String? {
        madeUpName ? author?.penNameId : nil
    }
}

/// `GET /api/posts/:id` envelope — see `backend/routes/posts.js:2142`.
public struct PostDetailResponse: Decodable, Sendable, Hashable {
    public let post: PostDetailDTO
}

/// `Post` row + creator + comments — the union of columns the detail
/// handler selects. Many columns are optional because list endpoints
/// project different subsets.
public struct PostDetailDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let userId: String
    public let title: String?
    public let content: String
    public let postType: String?
    public let postFormat: String?
    public let purpose: String?
    public let mediaURLs: [String]
    public let mediaTypes: [String]?
    public let mediaThumbnails: [String]
    public let mediaLiveURLs: [String]
    public let createdAt: String
    public let updatedAt: String?
    public let isEdited: Bool?
    public let likeCount: Int
    public let commentCount: Int
    public let shareCount: Int?
    public let viewCount: Int?
    public let creator: PostCreatorDTO?
    public let home: PostHomeRefDTO?
    public let userHasLiked: Bool
    /// Each emoji's count, most used first (`PostReactions`); empty before anyone reacted and from older servers.
    public let reactions: [PostReactionCount]
    /// The viewer's own emoji; nil before they react and from older servers.
    public let userReaction: PostReactionEmoji?
    /// Pulse, reinvented (CONTRACT 4): the five signals' counts, sent only to a reader whose switch is on; nil otherwise.
    public let signals: [PostSignalCountDTO]?
    /// The reader's own signal, beside `signals`.
    public let userSignal: String?
    public let userHasSaved: Bool
    public let userHasReposted: Bool
    public let comments: [PostCommentDTO]
    /// Saved audience for edit-mode prefill.
    public let visibility: String?
    public let audience: String?
    public let readScope: String?
    public let allowExternalShare: Bool?
    public let moderationState: String?
    /// Event date in ISO-8601 — populated for `event` posts.
    public let eventDate: String?
    /// When the event ends, when the poster named an end time.
    public let eventEndDate: String?
    /// Event venue — populated for `event` posts.
    public let eventVenue: String?
    /// `lost` / `found` — populated for `lost_found` posts.
    public let lostFoundType: String?
    /// How the owner asked to be contacted: `dm`, `comment`, `phone` or
    /// `phone|<digits>` — populated for `lost_found` posts.
    public let lostFoundContactPref: String?
    /// Service category — populated for `ask_local` posts.
    public let serviceCategory: String?
    /// Business name for a Deal or Recommendation.
    public let dealBusinessName: String?
    /// Optional end of a Deal, stored by the existing composer.
    public let dealExpiresAt: String?
    public let safetyAlertKind: String?
    /// Post place label, preferred over the creator locality in the header.
    public let locationName: String?
    /// "photo" for a post its author's own photo or video placed, and when that was taken (`PostPhotoMark`).
    public let locationBasis: String?
    public let photoTakenAt: String?
    /// Posted far from the author's homes: the feed marks it "Visitor".
    public let isVisitorPost: Bool
    /// `moderation` when a moderator removed the post. Only its author can
    /// still open it then.
    public let archiveReason: String?
    /// Lifecycle state: `open`, `solved` or `archived`.
    public let state: String?
    /// How the post ended (Pulse S7, contract §1); nil while open.
    public let resolution: String?
    /// When the post ends (ISO 8601), when it names a time.
    public let expiresAt: String?
    /// `choose` or `first`; it means something only on an offer.
    public let claimMode: String?
    /// The asker already used "Keep open 7 more days" (`post_metadata.kept_open_at`).
    public let keptOpenAt: String?
    /// Where the post's story was published (`post_metadata.source_url`), as on its card.
    public let source: PostSource?
    /// Set on a story Today's Around you posted for an outlet (`post_metadata.around_you`), as on its card.
    public let aroundYou: PostAroundYou?
    /// A plan's own post (Plans marks it `post_metadata.plan`): its event
    /// times are real moments, not the composer's wall clock labelled UTC.
    public let isPlanPost: Bool
    /// Your own post only: whether it's pinned to your profile (PRF SRV-3);
    /// nil on other people's posts and when the server couldn't tell.
    public let profilePinned: Bool?
    /// False for a post that never shows on its author's profile (a plan's post).
    public let showOnProfile: Bool?
    /// The post this one quotes ("Repost with your words", PULSEREPOST contract §8); nil for an ordinary post.
    public let quotedPost: FeedQuotedPost?
    /// The identity projection of the author (`author`): on a made-up-name post it carries the marks and `isYou`.
    public let author: PostCreatorDTO?
    /// Written under a made-up name (contract "What the server sends"); false from an older server.
    public let madeUpName: Bool
    /// The viewer wrote it: sent only to them on a made-up-name post.
    public let viewerIsAuthor: Bool
    /// The reply box offers "Post as" (`takes_made_up_name_reply`): a post people nearby read, or a made-up-name
    /// post. False from an older server.
    public let takesMadeUpNameReply: Bool

    /// The made-up name's id, on a post written under one.
    public var penNameId: String? {
        madeUpName ? (author?.penNameId ?? creator?.penNameId) : nil
    }

    /// A moderator removed the post: neighbors can't see it or reply.
    public var isRemovedByModerator: Bool {
        archiveReason == "moderation"
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case userId = "user_id"
        case title, content
        case postType = "post_type"
        case postFormat = "post_format"
        case purpose
        case mediaURLs = "media_urls"
        case mediaTypes = "media_types"
        case mediaThumbnails = "media_thumbnails"
        case mediaLiveURLs = "media_live_urls"
        case createdAt = "created_at"
        case updatedAt = "updated_at"
        case isEdited = "is_edited"
        case likeCount = "like_count"
        case commentCount = "comment_count"
        case shareCount = "share_count"
        case viewCount = "view_count"
        case creator, home
        case userHasLiked, userHasSaved, userHasReposted
        case reactions, userReaction
        case signals, userSignal
        case comments
        case visibility
        case audience
        case readScope = "read_scope"
        case allowExternalShare = "allow_external_share"
        case moderationState = "moderation_state"
        case eventDate = "event_date"
        case eventEndDate = "event_end_date"
        case eventVenue = "event_venue"
        case lostFoundType = "lost_found_type"
        case lostFoundContactPref = "lost_found_contact_pref"
        case serviceCategory = "service_category"
        case dealBusinessName = "deal_business_name"
        case dealExpiresAt = "deal_expires_at"
        case safetyAlertKind = "safety_alert_kind"
        case locationName = "location_name"
        case locationBasis = "location_basis"
        case photoTakenAt = "photo_taken_at"
        case isVisitorPost = "is_visitor_post"
        case archiveReason = "archive_reason"
        case state, resolution
        case expiresAt = "expires_at"
        case claimMode = "claim_mode"
        case postMetadata = "post_metadata"
        case profilePinned = "profile_pinned"
        case showOnProfile = "show_on_profile"
        case quotedPost = "quoted_post"
        case author
        case madeUpName = "made_up_name"
        case viewerIsAuthor = "viewer_is_author"
        case takesMadeUpNameReply = "takes_made_up_name_reply"
    }

    /// Tolerant (Pulse S2): only `id` and `created_at` are required; any
    /// other field that is missing, null or of another shape reads as
    /// absent, and a reply this build can't read is left out.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        // Empty when the post comes without its author's id: nothing is owned or opened by it.
        userId = c.lenient(String.self, forKey: .userId) ?? ""
        title = c.lenient(String.self, forKey: .title)
        content = c.lenient(String.self, forKey: .content) ?? ""
        postType = c.lenient(String.self, forKey: .postType)
        postFormat = c.lenient(String.self, forKey: .postFormat)
        purpose = c.lenient(String.self, forKey: .purpose)
        // The four media lists are read side by side, so one is kept whole or not at all.
        mediaURLs = c.lenient([String].self, forKey: .mediaURLs) ?? []
        mediaTypes = c.lenient([String].self, forKey: .mediaTypes)
        mediaThumbnails = c.lenient([String].self, forKey: .mediaThumbnails) ?? []
        mediaLiveURLs = c.lenient([String].self, forKey: .mediaLiveURLs) ?? []
        createdAt = try c.decode(String.self, forKey: .createdAt)
        updatedAt = c.lenient(String.self, forKey: .updatedAt)
        isEdited = c.lenient(Bool.self, forKey: .isEdited)
        likeCount = c.lenient(Int.self, forKey: .likeCount) ?? 0
        commentCount = c.lenient(Int.self, forKey: .commentCount) ?? 0
        shareCount = c.lenient(Int.self, forKey: .shareCount)
        viewCount = c.lenient(Int.self, forKey: .viewCount)
        creator = c.lenient(PostCreatorDTO.self, forKey: .creator)
        home = c.lenient(PostHomeRefDTO.self, forKey: .home)
        userHasLiked = c.lenient(Bool.self, forKey: .userHasLiked) ?? false
        reactions = c.lossyList(PostReactionCount.self, forKey: .reactions)
        userReaction = c.lenient(PostReactionEmoji.self, forKey: .userReaction)
        signals = c.lenient(LossyList<PostSignalCountDTO>.self, forKey: .signals)?.items
        userSignal = c.lenient(String.self, forKey: .userSignal)
        userHasSaved = c.lenient(Bool.self, forKey: .userHasSaved) ?? false
        userHasReposted = c.lenient(Bool.self, forKey: .userHasReposted) ?? false
        comments = c.lossyList(PostCommentDTO.self, forKey: .comments)
        visibility = c.lenient(String.self, forKey: .visibility)
        audience = c.lenient(String.self, forKey: .audience)
        readScope = c.lenient(String.self, forKey: .readScope)
        allowExternalShare = c.lenient(Bool.self, forKey: .allowExternalShare)
        moderationState = c.lenient(String.self, forKey: .moderationState)
        eventDate = c.lenient(String.self, forKey: .eventDate)
        eventEndDate = c.lenient(String.self, forKey: .eventEndDate)
        eventVenue = c.lenient(String.self, forKey: .eventVenue)
        lostFoundType = c.lenient(String.self, forKey: .lostFoundType)
        lostFoundContactPref = c.lenient(String.self, forKey: .lostFoundContactPref)
        serviceCategory = c.lenient(String.self, forKey: .serviceCategory)
        dealBusinessName = c.lenient(String.self, forKey: .dealBusinessName)
        dealExpiresAt = c.lenient(String.self, forKey: .dealExpiresAt)
        safetyAlertKind = c.lenient(String.self, forKey: .safetyAlertKind)
        locationName = c.lenient(String.self, forKey: .locationName)
        locationBasis = c.lenient(String.self, forKey: .locationBasis)
        photoTakenAt = c.lenient(String.self, forKey: .photoTakenAt)
        isVisitorPost = c.lenient(Bool.self, forKey: .isVisitorPost) ?? false
        archiveReason = c.lenient(String.self, forKey: .archiveReason)
        state = c.lenient(String.self, forKey: .state)
        resolution = c.lenient(String.self, forKey: .resolution)
        expiresAt = c.lenient(String.self, forKey: .expiresAt)
        claimMode = c.lenient(String.self, forKey: .claimMode)
        let metadata = c.lenient(PostLifecycleMetadata.self, forKey: .postMetadata)
        keptOpenAt = metadata?.keptOpenAt
        source = PostSource(url: metadata?.sourceUrl, name: metadata?.sourceName)
        aroundYou = metadata?.aroundYou
        isPlanPost = metadata?.plan == true
        profilePinned = c.lenient(Bool.self, forKey: .profilePinned)
        showOnProfile = c.lenient(Bool.self, forKey: .showOnProfile)
        quotedPost = c.lenient(FeedQuotedPost.self, forKey: .quotedPost)
        author = c.lenient(PostCreatorDTO.self, forKey: .author)
        madeUpName = c.lenient(Bool.self, forKey: .madeUpName)
            ?? ((author?.penNameId ?? creator?.penNameId) != nil)
        viewerIsAuthor = c.lenient(Bool.self, forKey: .viewerIsAuthor) ?? (author?.isYou == true)
        takesMadeUpNameReply = c.lenient(Bool.self, forKey: .takesMadeUpNameReply) ?? false
    }
}

extension PostDetailDTO {
    /// The feed card's copy of a post, shown while the post and its comments
    /// load (Instant Screens). Nil for rows without an author (seeded facts).
    init?(feedPost post: FeedPostDTO) {
        guard let userId = post.userId else { return nil }
        id = post.id
        self.userId = userId
        title = post.title
        content = post.content
        postType = post.postType
        postFormat = nil
        purpose = nil
        mediaURLs = post.mediaURLs
        mediaTypes = post.mediaTypes
        mediaThumbnails = post.mediaThumbnails
        mediaLiveURLs = post.mediaLiveURLs
        createdAt = post.createdAt
        updatedAt = nil
        isEdited = nil
        likeCount = post.likeCount
        commentCount = post.commentCount
        shareCount = post.shareCount
        viewCount = nil
        creator = post.creator
        home = nil
        userHasLiked = post.userHasLiked
        reactions = post.reactions
        userReaction = post.userReaction
        signals = post.signals
        userSignal = post.userSignal
        userHasSaved = post.userHasSaved
        userHasReposted = post.userHasReposted
        comments = []
        visibility = post.visibility
        audience = post.audience
        readScope = post.readScope
        allowExternalShare = post.allowExternalShare
        moderationState = post.moderationState
        eventDate = post.eventDate
        eventEndDate = post.eventEndDate
        eventVenue = post.eventVenue
        lostFoundType = post.lostFoundType
        lostFoundContactPref = nil
        serviceCategory = nil
        dealBusinessName = nil
        dealExpiresAt = nil
        safetyAlertKind = nil
        locationName = post.locationName
        locationBasis = post.locationBasis
        photoTakenAt = post.photoTakenAt
        isVisitorPost = post.isVisitorPost
        archiveReason = nil
        state = post.state
        resolution = post.resolution
        expiresAt = post.expiresAt
        claimMode = post.claimMode
        keptOpenAt = post.keptOpenAt
        source = post.source
        aroundYou = post.aroundYou
        isPlanPost = post.isPlanPost
        profilePinned = post.profilePinned
        showOnProfile = post.showOnProfile
        quotedPost = post.quotedPost
        author = post.author
        madeUpName = post.madeUpName
        viewerIsAuthor = post.viewerIsAuthor
        takesMadeUpNameReply = post.takesMadeUpNameReply
    }
}

// MARK: - Interaction request/response payloads

/// Body for `POST /api/posts/:id/share` — `sharePostSchema`
/// (`backend/routes/posts.js:344`).
public struct PostShareRequest: Encodable, Sendable {
    public let shareType: String
    /// The repost state the person chose (`shareType: "repost"`), so a re-sent request can't
    /// flip it back. Omitted for external shares, and the server toggles when it's absent.
    public var reposted: Bool?
    public var checkOnly: Bool?
}

/// Body for `POST /api/posts/:id/like` and the comment like: the state the person chose, so a
/// re-sent request can't flip it back. Without a body the server toggles.
public struct PostLikeStateRequest: Encodable, Sendable {
    public let liked: Bool
}

/// Body for `POST /api/posts/:id/save`: the state the person chose (see `PostLikeStateRequest`).
public struct PostSaveStateRequest: Encodable, Sendable {
    public let saved: Bool
}

/// Body for `POST /api/posts/:id/report` — `reportPostSchema`
/// (`backend/routes/posts.js:339`).
public struct PostReportRequest: Encodable, Sendable {
    public let reason: String
    public let details: String?
}

/// `POST /:postId/comments/:commentId/like` response —
/// `backend/routes/posts.js:3056`.
public struct CommentLikeResponse: Decodable, Sendable, Hashable {
    public let liked: Bool
    public let likeCount: Int
}

/// `POST /:id/share` response — `shared` for external shares,
/// `reposted` for repost toggles (`backend/routes/posts.js:2895`).
public struct PostShareResponse: Decodable, Sendable, Hashable {
    public let canShare: Bool?
    public let shared: Bool?
    public let reposted: Bool?
    public let shareCount: Int?
}

/// `POST /:id/save` response — `backend/routes/posts.js:3294`.
public struct PostSaveResponse: Decodable, Sendable, Hashable {
    public let message: String?
    public let saved: Bool
}

/// Message-only acknowledgement (report / delete-comment routes).
public struct PostActionAckResponse: Decodable, Sendable, Hashable {
    public let message: String?
}

/// `GET /api/posts/place-eligibility` response — `backend/routes/posts.js:2264`.
public struct PlaceEligibilityResponse: Decodable, Sendable, Hashable {
    public let eligible: Bool
    public let readOnly: Bool?
    public let reason: String?
    /// Which way in counted: `resident`, `business`, `gps` or `photo`.
    public let basis: String?
    public let trustLevel: String?
    /// The Sky (phase A): there only while the server's `sky_places` switch is on for you.
    public let sky: Bool?
    /// The Sky: the area a post here floats over (its town, point and disc).
    public let area: PostSkyAreaDTO?

    public init(
        eligible: Bool,
        readOnly: Bool? = nil,
        reason: String? = nil,
        basis: String? = nil,
        trustLevel: String? = nil,
        sky: Bool? = nil,
        area: PostSkyAreaDTO? = nil
    ) {
        self.eligible = eligible
        self.readOnly = readOnly
        self.reason = reason
        self.basis = basis
        self.trustLevel = trustLevel
        self.sky = sky
        self.area = area
    }

    enum CodingKeys: String, CodingKey {
        case eligible
        case readOnly
        case reason
        case basis
        case trustLevel
        case sky
        case area
    }
}

/// `POST` / `DELETE /api/posts/:id/profile-pin` reply (PRF SRV-3).
public struct ProfilePinResponse: Decodable, Sendable, Hashable {
    public let postId: String?
    public let profilePinned: Bool

    private enum CodingKeys: String, CodingKey {
        case postId = "post_id"
        case profilePinned = "profile_pinned"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        postId = c.lenient(String.self, forKey: .postId)
        profilePinned = c.lenient(Bool.self, forKey: .profilePinned) ?? false
    }
}

/// The Sky: the area a Pulse post floats over, from `GET /api/posts/place-eligibility` (route backend/routes/posts.js,
/// place-eligibility).
public struct PostSkyAreaDTO: Decodable, Sendable, Hashable {
    public let label: String?
    public let latitude: Double?
    public let longitude: Double?
    public let radiusM: Double?

    private enum CodingKeys: String, CodingKey {
        case label, latitude, longitude
        case radiusM = "radius_m"
    }
}
