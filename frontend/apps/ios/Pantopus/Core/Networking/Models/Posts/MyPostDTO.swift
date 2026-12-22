//
//  MyPostDTO.swift
//  Pantopus
//
//  T5.3.3 — My posts. Decoder for `GET /api/posts/user/:userId` (route
//  `backend/routes/posts.js:3016`). Reuses the feed serializer on the
//  backend, so most fields mirror `FeedPostDTO`. `archivedAt` splits
//  the rows into the Active and Archived tabs (My posts asks for its
//  archived posts with `include_archived=true`).
//

import Foundation

/// One row in `GET /api/posts/user/:userId`.
public struct MyPostDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let userId: String
    public let title: String?
    public let content: String
    public let postType: String?
    public let createdAt: String
    public let likeCount: Int
    public let commentCount: Int
    public let userHasLiked: Bool
    /// Each emoji's count, most used first (`PostReactions`); empty before anyone reacted and from older servers.
    public let reactions: [PostReactionCount]
    /// The viewer's own emoji; nil before they react and from older servers.
    public let userReaction: PostReactionEmoji?
    public let locationName: String?
    public let eventDate: String?
    public let eventVenue: String?
    public let lostFoundType: String?
    /// Local mirror of `archived_at`. The current backend strips this from
    /// the `/user/:id` response (the SELECT applies `archived_at IS NULL`),
    /// so it always decodes as `nil` over the wire today. When the future
    /// `GET /api/posts/me?status=archived` lands, the decoder will start
    /// populating this field automatically.
    public let archivedAt: String?
    /// `moderation` when a moderator removed the post; the author can't
    /// restore it then.
    public let archiveReason: String?
    /// Who wrote it (`author.displayName`); the Saved tab's rows name the author.
    public let authorName: String?
    /// Lifecycle state: `open`, `solved` or `archived`.
    public let state: String?
    /// How the post ended (Pulse S7, contract §1); nil while open.
    public let resolution: String?
    /// When a question was answered, or a lost or found thing claimed (ISO 8601); nil while open.
    public let resolvedAt: String?
    /// When the post ends (ISO 8601), when it names a time.
    public let expiresAt: String?
    /// Whether it's pinned to your profile (PRF SRV-3); nil when the server
    /// didn't say (the Saved tab's posts by others, an older server).
    public let profilePinned: Bool?
    /// False for a post that never shows on your profile (a plan's post).
    public let showOnProfile: Bool?
    /// A plan's own post (Plans marks it `post_metadata.plan`): it's changed
    /// or cancelled from the plan, never edited, archived or deleted as a post.
    public let isPlanPost: Bool

    public init(
        id: String,
        userId: String,
        title: String? = nil,
        content: String = "",
        postType: String? = nil,
        createdAt: String,
        likeCount: Int = 0,
        commentCount: Int = 0,
        userHasLiked: Bool = false,
        reactions: [PostReactionCount] = [],
        userReaction: PostReactionEmoji? = nil,
        locationName: String? = nil,
        eventDate: String? = nil,
        eventVenue: String? = nil,
        lostFoundType: String? = nil,
        archivedAt: String? = nil,
        archiveReason: String? = nil,
        authorName: String? = nil,
        state: String? = nil,
        resolution: String? = nil,
        resolvedAt: String? = nil,
        expiresAt: String? = nil,
        profilePinned: Bool? = nil,
        showOnProfile: Bool? = nil,
        isPlanPost: Bool = false
    ) {
        self.id = id
        self.userId = userId
        self.title = title
        self.content = content
        self.postType = postType
        self.createdAt = createdAt
        self.likeCount = likeCount
        self.commentCount = commentCount
        self.userHasLiked = userHasLiked
        self.reactions = reactions
        self.userReaction = userReaction
        self.locationName = locationName
        self.eventDate = eventDate
        self.eventVenue = eventVenue
        self.lostFoundType = lostFoundType
        self.archivedAt = archivedAt
        self.archiveReason = archiveReason
        self.authorName = authorName
        self.state = state
        self.resolution = resolution
        self.resolvedAt = resolvedAt
        self.expiresAt = expiresAt
        self.profilePinned = profilePinned
        self.showOnProfile = showOnProfile
        self.isPlanPost = isPlanPost
    }

    /// A moderator removed the post, so it can't be restored.
    public var isRemovedByModerator: Bool {
        archiveReason == "moderation"
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case userId = "user_id"
        case title, content
        case postType = "post_type"
        case createdAt = "created_at"
        case likeCount = "like_count"
        case commentCount = "comment_count"
        case userHasLiked
        case reactions, userReaction
        case locationName = "location_name"
        case eventDate = "event_date"
        case eventVenue = "event_venue"
        case lostFoundType = "lost_found_type"
        case archivedAt = "archived_at"
        case archiveReason = "archive_reason"
        case author
        case state, resolution
        case resolvedAt = "resolved_at"
        case expiresAt = "expires_at"
        case profilePinned = "profile_pinned"
        case showOnProfile = "show_on_profile"
        case postMetadata = "post_metadata"
    }

    private struct AuthorBrief: Decodable {
        let displayName: String?
    }

    /// Tolerant (Pulse S2): only `id` and `created_at` are required; any
    /// other field that is missing, null or of another shape reads as absent.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        userId = c.lenient(String.self, forKey: .userId) ?? ""
        title = c.lenient(String.self, forKey: .title)
        content = c.lenient(String.self, forKey: .content) ?? ""
        postType = c.lenient(String.self, forKey: .postType)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        likeCount = c.lenient(Int.self, forKey: .likeCount) ?? 0
        commentCount = c.lenient(Int.self, forKey: .commentCount) ?? 0
        userHasLiked = c.lenient(Bool.self, forKey: .userHasLiked) ?? false
        reactions = c.lossyList(PostReactionCount.self, forKey: .reactions)
        userReaction = c.lenient(PostReactionEmoji.self, forKey: .userReaction)
        locationName = c.lenient(String.self, forKey: .locationName)
        eventDate = c.lenient(String.self, forKey: .eventDate)
        eventVenue = c.lenient(String.self, forKey: .eventVenue)
        lostFoundType = c.lenient(String.self, forKey: .lostFoundType)
        archivedAt = c.lenient(String.self, forKey: .archivedAt)
        archiveReason = c.lenient(String.self, forKey: .archiveReason)
        authorName = c.lenient(AuthorBrief.self, forKey: .author)?.displayName
        state = c.lenient(String.self, forKey: .state)
        resolution = c.lenient(String.self, forKey: .resolution)
        resolvedAt = c.lenient(String.self, forKey: .resolvedAt)
        expiresAt = c.lenient(String.self, forKey: .expiresAt)
        profilePinned = c.lenient(Bool.self, forKey: .profilePinned)
        showOnProfile = c.lenient(Bool.self, forKey: .showOnProfile)
        isPlanPost = c.lenient(PostLifecycleMetadata.self, forKey: .postMetadata)?.plan == true
    }
}

/// `GET /api/posts/saved` envelope: the viewer's saved posts they can still
/// open, newest save first. Offsets count saves, so a short page isn't the end.
/// `GET /api/posts/reposts` answers the same shape for the posts the viewer
/// reposted (PULSEREPOST contract §4).
public struct SavedPostsResponse: Decodable, Sendable {
    public struct Pagination: Decodable, Sendable {
        public let nextOffset: Int?
        public let hasMore: Bool?
    }

    public let posts: [MyPostDTO]
    /// The same posts read as the feed's (the server lists them with the feed's serializer), drawn as Pulse cards.
    public let feedPosts: [FeedPostDTO]
    public let pagination: Pagination?
    /// `GET /api/pen-names/me/posts` pages by time: where its next page starts; nil at the end and on the others.
    public let nextBefore: String?

    private enum CodingKeys: String, CodingKey {
        case posts
        case pagination
        case nextBefore = "next_before"
    }

    public init(posts: [MyPostDTO], feedPosts: [FeedPostDTO] = [], pagination: Pagination? = nil) {
        self.posts = posts
        self.feedPosts = feedPosts
        self.pagination = pagination
        nextBefore = nil
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // A row this build can't read is left out (Pulse S2).
        posts = c.lossyList(MyPostDTO.self, forKey: .posts)
        feedPosts = c.lossyList(FeedPostDTO.self, forKey: .posts)
        pagination = try? c.decodeIfPresent(Pagination.self, forKey: .pagination)
        nextBefore = c.lenient(String.self, forKey: .nextBefore)
    }
}

/// `GET /api/posts/user/:userId` response envelope. Pagination mirrors
/// the Pulse feed envelope.
public struct MyPostsResponse: Decodable, Sendable {
    public let posts: [MyPostDTO]
    /// The same posts read as the feed's (the route uses the feed's serializer), drawn as Pulse cards.
    public let feedPosts: [FeedPostDTO]
    public let pagination: FeedPagination?

    private enum CodingKeys: String, CodingKey {
        case posts
        case pagination
    }

    public init(posts: [MyPostDTO], feedPosts: [FeedPostDTO] = [], pagination: FeedPagination? = nil) {
        self.posts = posts
        self.feedPosts = feedPosts
        self.pagination = pagination
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // A row this build can't read is left out (Pulse S2).
        posts = c.lossyList(MyPostDTO.self, forKey: .posts)
        feedPosts = c.lossyList(FeedPostDTO.self, forKey: .posts)
        pagination = try? c.decodeIfPresent(FeedPagination.self, forKey: .pagination)
    }
}

/// Response for `POST /api/posts/:id/archive` and `/unarchive`.
public struct PostArchiveResponse: Decodable, Sendable, Hashable {
    public let archived: Bool
    public let archivedAt: String?

    private enum CodingKeys: String, CodingKey {
        case archived
        case archivedAt = "archived_at"
    }
}
