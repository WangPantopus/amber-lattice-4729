//
//  PulsePostsRefresh.swift
//  Pantopus
//
//  Broadcast when a Pulse post is created or edited so feed + My Posts
//  lists refetch without holding shared view-model references.
//

import Foundation

public extension Notification.Name {
    static let pulsePostsDidChange = Notification.Name("pulsePostsDidChange")
}

/// One post's new values after an action on its own page, or that it is gone.
/// The feed changes that card where it is (as web's `patchPostInFeedCaches`
/// does) instead of reading its first page again, which dropped the pages
/// below and the reader's place.
public struct PulsePostChange: Sendable {
    public let postId: String
    public var removed = false
    /// An Event's Going.
    public var isGoing: Bool?
    public var goingCount: Int?
    /// Every other post's emoji reactions.
    public var reactions: PostReactions?
    public var isSaved: Bool?
    /// The viewer's repost, and the post's share count with it.
    public var isReposted: Bool?
    public var shareCount: Int?
    public var commentCount: Int?

    public init(postId: String) {
        self.postId = postId
    }
}

/// A post the person just made, and who it went to: connections only (the new Pulse's Close circle lists it) or people
/// nearby (Around me lists it).
public struct PulsePostCreated: Sendable {
    public let postId: String
    public let toConnections: Bool
    public let latitude: Double?
    public let longitude: Double?
    /// Made from the new Pulse's + (its form or its Studio): it leads the list it is in. Not a quote.
    public let fromPulse: Bool

    public init(
        postId: String,
        toConnections: Bool,
        latitude: Double? = nil,
        longitude: Double? = nil,
        fromPulse: Bool = false
    ) {
        self.postId = postId
        self.toConnections = toConnections
        self.latitude = latitude
        self.longitude = longitude
        self.fromPulse = fromPulse
    }
}

public enum PulsePostsRefresh {
    /// Where `notifyPostChanged` puts its `PulsePostChange` in the notification.
    public static let changeKey = "change"
    /// Where `notifyPostCreated` puts its `PulsePostCreated`.
    public static let createdKey = "created"

    /// Lists on screen refetch; the store's copies of post lists are marked
    /// out of date, so a list opened later reads again too. A saved post's
    /// `postId` marks its own page's copy as well, so going back to that
    /// page after an edit shows the saved values.
    @MainActor
    public static func notifyPostsDidChange(postId: String? = nil) {
        var topics: Set<String> = [ScreenTopic.posts]
        if let postId { topics.insert(ScreenTopic.post(postId)) }
        ScreenStore.shared.markStale(topics: topics)
        NotificationCenter.default.post(name: .pulsePostsDidChange, object: nil)
    }

    /// A new post: every list reads again as for `notifyPostsDidChange`, and the new Pulse opens the list it is in
    /// and says where it went (`ReinventedPulseModel.showPosted`).
    @MainActor
    public static func notifyPostCreated(_ created: PulsePostCreated) {
        ScreenStore.shared.markStale(topics: [ScreenTopic.posts, ScreenTopic.post(created.postId)])
        NotificationCenter.default.post(name: .pulsePostsDidChange, object: nil, userInfo: [createdKey: created])
    }

    /// One post changed on its own page: a list showing it changes that row in
    /// place (My posts still refetches); the store's copies are marked out of
    /// date as above.
    @MainActor
    public static func notifyPostChanged(_ change: PulsePostChange) {
        ScreenStore.shared.markStale(topics: [ScreenTopic.posts, ScreenTopic.post(change.postId)])
        NotificationCenter.default.post(name: .pulsePostsDidChange, object: nil, userInfo: [changeKey: change])
    }
}
