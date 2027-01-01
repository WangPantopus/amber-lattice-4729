//
//  PostsEndpoints.swift
//  Pantopus
//
//  Endpoint builders for `backend/routes/posts.js` — feed list, detail,
//  reactions, comments, compose.
//

import Foundation

/// Endpoints under `/api/posts/*`.
public enum PostsEndpoints {
    /// `GET /api/posts/feed` — paged feed for the Pulse tab. The backend
    /// requires `surface` and (for `place`) coordinates. Route
    /// `backend/routes/posts.js:1449`.
    public static func feed(
        surface: String = "place",
        latitude: Double? = nil,
        longitude: Double? = nil,
        radiusMiles: Double? = nil,
        postType: String? = nil,
        limit: Int = 20,
        cursorCreatedAt: String? = nil,
        cursorId: String? = nil,
        cursorRankBucket: Int? = nil,
        topic: String? = nil,
        sportsMode: String? = nil,
        eventKey: String? = nil
    ) -> Endpoint {
        var query: [String: String] = [
            "surface": surface,
            "limit": String(limit)
        ]
        if let latitude { query["latitude"] = String(latitude) }
        if let longitude { query["longitude"] = String(longitude) }
        if let radiusMiles { query["radiusMiles"] = String(radiusMiles) }
        if let postType { query["postType"] = postType }
        if let cursorCreatedAt { query["cursorCreatedAt"] = cursorCreatedAt }
        if let cursorId { query["cursorId"] = cursorId }
        // The Sports lane pages on (rank bucket, created_at, id).
        if let cursorRankBucket { query["cursorRankBucket"] = String(cursorRankBucket) }
        // Topic lane params — validated at
        // `backend/routes/posts.js:1478-1489`. `topic` is Place-only and
        // `sportsMode` must be one of for_you|local|event|watch.
        if let topic { query["topic"] = topic }
        if let sportsMode { query["sportsMode"] = sportsMode }
        if let eventKey { query["eventKey"] = eventKey }
        return Endpoint(method: .get, path: "/api/posts/feed", query: query)
    }

    /// `POST /api/posts/feed/seen` — moves the person's Nearby marker to now,
    /// so the assistant's catch-up and the morning brief start after what the
    /// feed has shown (`docs/product/ai-assistant-phase2-contract-2026-10-20.md`
    /// §6.1). No body.
    public static func feedSeen() -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/feed/seen")
    }

    /// `POST /api/posts` — create a new post. Body keys are validated
    /// by `createPostSchema` at `backend/routes/posts.js:196-300`. Route
    /// `backend/routes/posts.js:862`.
    public static func createPost(body: PostCreateRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts", body: body)
    }

    /// `PATCH /api/posts/:id` — author-only edit. Body keys are validated
    /// by `updatePostSchema` at `backend/routes/posts.js:298-328`. Route
    /// `backend/routes/posts.js:2428`.
    public static func updatePost(id: String, body: PostUpdateRequest) -> Endpoint {
        Endpoint(method: .patch, path: "/api/posts/\(id)", body: body)
    }

    /// `GET /api/posts/:id` — route `backend/routes/posts.js:2354`.
    public static func detail(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/posts/\(id)")
    }

    /// `GET /api/posts/place-eligibility` — can the signed-in user post
    /// to the Place feed at these coordinates? `media` is the draft's
    /// attachment taken nearest the place, when one is geotagged. With
    /// `homeId` the answer is for a post as that Home. Route
    /// `backend/routes/posts.js:2264`.
    public static func placeEligibility(
        latitude: Double,
        longitude: Double,
        gpsTimestamp: String? = nil,
        gpsLatitude: Double? = nil,
        gpsLongitude: Double? = nil,
        media: PostMediaLocation? = nil,
        postType: String? = nil,
        homeId: String? = nil
    ) -> Endpoint {
        var query: [String: String] = [
            "latitude": String(latitude),
            "longitude": String(longitude)
        ]
        if let gpsTimestamp { query["gpsTimestamp"] = gpsTimestamp }
        if let gpsLatitude { query["gpsLatitude"] = String(gpsLatitude) }
        if let gpsLongitude { query["gpsLongitude"] = String(gpsLongitude) }
        if let media {
            query["mediaLatitude"] = String(media.latitude)
            query["mediaLongitude"] = String(media.longitude)
            if let capturedAt = media.capturedAt { query["mediaCapturedAt"] = capturedAt }
        }
        if let postType { query["postType"] = postType }
        if let homeId { query["homeId"] = homeId }
        return Endpoint(method: .get, path: "/api/posts/place-eligibility", query: query)
    }

    /// `POST /api/posts/:id/like` — sets the like to `liked` (the state the person chose; a
    /// re-sent request can't flip it back), or toggles when it's nil; returns the new
    /// `{liked, likeCount}` state. An Event's Going. Route `backend/routes/posts.js:3423`.
    public static func toggleLike(id: String, liked: Bool? = nil) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/\(id)/like", body: liked.map { PostLikeStateRequest(liked: $0) })
    }

    /// `POST /api/posts/:id/like` with `{"reaction": "❤️"}` — sets the viewer's emoji on any
    /// post but an Event (adding it, or switching from another), or with `{"reaction": null}`
    /// takes it away; a re-sent request leaves the same state. Returns `{liked, likeCount,
    /// reaction, reactions}` (`PostLikeResponse`). Route `backend/routes/posts.js:3423`.
    public static func setReaction(id: String, reaction: PostReactionEmoji?) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/\(id)/like", body: PostReactionRequest(reaction: reaction))
    }

    /// `GET /api/posts/:id/comments` — paged. Route
    /// `backend/routes/posts.js:2743`.
    public static func comments(id: String, limit: Int = 50, offset: Int = 0) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/posts/\(id)/comments",
            query: ["limit": String(limit), "offset": String(offset)]
        )
    }

    /// `POST /api/posts/:id/comments` — create a new comment. Route
    /// `backend/routes/posts.js:2651`.
    public static func createComment(id: String, body: PostCommentRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/\(id)/comments", body: body)
    }

    /// `GET /api/posts/:id/business-reply-options` — verified businesses the caller manages that may reply on this
    /// post, with weekly unsolicited quota and attachable items (Wave B).
    public static func businessReplyOptions(postId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/posts/\(postId)/business-reply-options",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/posts/user/:userId` — paged list of posts authored by a
    /// user. Active posts only, unless the signed-in user asks for their own
    /// list with `includeArchived` ("My posts"); the backend ignores the
    /// flag for anyone else's list. `previewAs` (`anyone`, `neighbors`,
    /// `connections`) is the owner's Preview as: the list that audience
    /// sees (route `backend/routes/posts.js:4223`). `includeReposts` is the
    /// profile's Posts list: the posts the person reposted join theirs, each
    /// at the time of the repost, for the owner and their connections
    /// (PULSEREPOST contract §3); never sent from My posts.
    public static func userPosts(
        userId: String,
        limit: Int = 50,
        cursorCreatedAt: String? = nil,
        cursorId: String? = nil,
        includeArchived: Bool = false,
        previewAs: String? = nil,
        includeReposts: Bool = false
    ) -> Endpoint {
        var query: [String: String] = ["limit": String(limit)]
        if let cursorCreatedAt { query["cursorCreatedAt"] = cursorCreatedAt }
        if let cursorId { query["cursorId"] = cursorId }
        if includeArchived { query["include_archived"] = "true" }
        if let previewAs { query["as"] = previewAs }
        if includeReposts { query["include_reposts"] = "true" }
        return Endpoint(method: .get, path: "/api/posts/user/\(userId)", query: query)
    }

    /// `GET /api/posts/user/:userId/pinned` — up to three posts the person
    /// pinned to their profile, newest pin first, filtered like their posts
    /// for you; `previewAs` is the owner's Preview as (PRF SRV-3). Route
    /// `backend/routes/posts.js:3952`.
    public static func userPinnedPosts(userId: String, previewAs: String? = nil) -> Endpoint {
        Endpoint(method: .get, path: "/api/posts/user/\(userId)/pinned", query: previewAs.map { ["as": $0] } ?? [:])
    }

    /// `POST /api/posts/:id/profile-pin` — pins your own post to your
    /// profile. A fourth pin answers 409 with the sentence to show
    /// ("You can pin up to 3 posts. Unpin one first."). Route
    /// `backend/routes/posts.js:3090`.
    public static func pinToProfile(postId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/\(postId)/profile-pin")
    }

    /// `DELETE /api/posts/:id/profile-pin` — unpins it (also fine when it
    /// wasn't pinned). Route `backend/routes/posts.js:3121`.
    public static func unpinFromProfile(postId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/posts/\(postId)/profile-pin")
    }

    /// `GET /api/posts/saved` — the viewer's saved posts they can still
    /// open, newest save first; offset paging over saves.
    public static func savedPosts(limit: Int = 50, offset: Int = 0) -> Endpoint {
        Endpoint(method: .get, path: "/api/posts/saved", query: ["limit": String(limit), "offset": String(offset)])
    }

    /// `GET /api/posts/reposts` — the posts the viewer reposted and can still
    /// open, newest repost first; offset paging over reposts, the same
    /// envelope as `savedPosts` (PULSEREPOST contract §4; new route beside
    /// `GET /api/posts/saved`, `backend/routes/posts.js:2232` on dev). An
    /// older server answers 404.
    public static func repostedPosts(limit: Int = 50, offset: Int = 0) -> Endpoint {
        Endpoint(method: .get, path: "/api/posts/reposts", query: ["limit": String(limit), "offset": String(offset)])
    }

    /// `DELETE /api/posts/:id` — author-only delete. Route
    /// `backend/routes/posts.js:2483`.
    public static func deletePost(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/posts/\(id)")
    }

    /// `POST /api/posts/:postId/comments/:commentId/like` — toggles a
    /// heart on a comment; returns `{liked, likeCount}`. Route
    /// `backend/routes/posts.js:2983`.
    public static func toggleCommentLike(postId: String, commentId: String, liked: Bool? = nil) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/posts/\(postId)/comments/\(commentId)/like",
            body: liked.map { PostLikeStateRequest(liked: $0) }
        )
    }

    /// `DELETE /api/posts/:postId/comments/:commentId` — author-only
    /// comment delete (soft-deletes server-side). Route
    /// `backend/routes/posts.js:2955`.
    public static func deleteComment(postId: String, commentId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/posts/\(postId)/comments/\(commentId)")
    }

    /// `POST /api/posts/:id/share` — records an external share
    /// (`shareType: "external"`) or toggles a repost (`"repost"`);
    /// returns `{shared|reposted, shareCount}`. Route
    /// `backend/routes/posts.js:2829`.
    public static func share(id: String, shareType: String = "external", reposted: Bool? = nil, checkOnly: Bool? = nil) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/posts/\(id)/share",
            body: PostShareRequest(shareType: shareType, reposted: reposted, checkOnly: checkOnly)
        )
    }

    /// `POST /api/posts/:id/report` — files a report with one of the
    /// `reportPostSchema` reasons. Route `backend/routes/posts.js:3167`.
    public static func report(id: String, reason: String, details: String? = nil) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/\(id)/report", body: PostReportRequest(reason: reason, details: details))
    }

    /// `POST /api/posts/:postId/comments/:commentId/report` — reports someone
    /// else's reply with the same reasons as a post; one report per person
    /// per reply, a retry answers the same.
    public static func reportComment(postId: String, commentId: String, reason: String, details: String? = nil) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/posts/\(postId)/comments/\(commentId)/report",
            body: PostReportRequest(reason: reason, details: details)
        )
    }

    /// `POST /api/posts/:id/save` — saves the post for the viewer (or takes
    /// it out of Saved); returns `{saved}`. Route `backend/routes/posts.js:4354`.
    public static func toggleSave(id: String, saved: Bool? = nil) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/\(id)/save", body: saved.map { PostSaveStateRequest(saved: $0) })
    }

    /// `POST /api/posts/:id/archive` — author-only archive.
    public static func archive(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/\(id)/archive")
    }

    /// `POST /api/posts/:id/unarchive` — author-only restore.
    public static func unarchive(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/posts/\(id)/unarchive")
    }
}

/// Endpoint builders for public profile fetch. Lives alongside posts
/// because both screens land together in P17 and share a navigation
/// surface.
public enum PublicProfileEndpoints {
    /// `GET /api/users/id/:id` — route `backend/routes/users.js:2041`.
    public static func profile(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/users/id/\(id)")
    }

    /// Your own profile as `audience` (`anyone`, `neighbors`, `connections`)
    /// sees it: the owner-only Preview as. Route `backend/routes/users.js:3755`.
    public static func profile(id: String, previewAs audience: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/users/id/\(id)", query: ["as": audience])
    }

    /// `GET /api/users/:id/in-common` — what you and this person share: people
    /// you both know, plans, Support Trains and skills (PRF SRV-1). Route
    /// `backend/routes/users.js:3846`.
    public static func inCommon(userId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/users/\(userId)/in-common")
    }
}
