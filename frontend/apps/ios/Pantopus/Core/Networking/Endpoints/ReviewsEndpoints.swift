//
//  ReviewsEndpoints.swift
//  Pantopus
//
//  Endpoint builders for `backend/routes/reviews.js` — the lightweight
//  review surface invoked from My bids (after the gig is `completed`).
//

import Foundation

/// Endpoints under `/api/reviews/*`.
public enum ReviewsEndpoints {
    /// `POST /api/reviews` — create a review. Backend constraints:
    /// gig must be `completed`, reviewer must be owner or accepted
    /// worker, only one review per gig per reviewer. Route
    /// `backend/routes/reviews.js:35`.
    public static func create(body: CreateReviewBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/reviews", body: body)
    }

    /// `GET /api/reviews/my-pending` — completed gigs where the caller
    /// (as owner or worker) can still leave a review. Each row carries
    /// `gig_id`, `reviewee_id`, `role`, and a hydrated `reviewee_name`.
    /// Route `backend/routes/reviews.js:333`.
    public static func myPending() -> Endpoint {
        Endpoint(method: .get, path: "/api/reviews/my-pending")
    }

    // MARK: - Businesses (business Wave C)

    /// `GET /api/reviews/eligible?business_id=` — what the caller can review at
    /// this business now. Route `backend/routes/reviews.js` (`GET /eligible`).
    public static func eligible(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/reviews/eligible", query: ["business_id": businessId])
    }

    /// `POST /api/reviews` — a review of a business the caller paid or visited.
    /// Route `backend/routes/reviews.js` (`POST /`).
    public static func createForBusiness(_ body: CreateBusinessReviewBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/reviews", body: body)
    }

    /// `GET /api/reviews/user/:businessId?page=&limit=` — a business's reviews,
    /// with how many are from paid customers. Route `backend/routes/reviews.js`
    /// (`GET /user/:userId`).
    public static func forBusiness(businessId: String, page: Int, limit: Int = 20) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/reviews/user/\(businessId)",
            query: ["page": String(page), "limit": String(limit)]
        )
    }

    /// `POST /api/reviews/:reviewId/report` — route `backend/routes/reviews.js`.
    public static func report(reviewId: String, body: UserReportBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/reviews/\(reviewId)/report", body: body)
    }
}

/// Envelope from `GET /api/reviews/my-pending`.
public struct MyPendingReviewsResponse: Decodable, Sendable {
    public let pending: [PendingReviewDTO]
}

/// One reviewable gig from `GET /api/reviews/my-pending`.
public struct PendingReviewDTO: Decodable, Sendable, Hashable {
    public let gigId: String
    public let gigTitle: String?
    public let revieweeId: String
    public let role: String?
    public let revieweeName: String?

    enum CodingKeys: String, CodingKey {
        case gigId = "gig_id"
        case gigTitle = "gig_title"
        case revieweeId = "reviewee_id"
        case role
        case revieweeName = "reviewee_name"
    }
}

/// Body for `POST /api/reviews`. Mirrors the backend's required keys
/// (snake_case wire format).
public struct CreateReviewBody: Encodable, Sendable {
    public let gigId: String
    public let revieweeId: String
    public let rating: Int
    public let comment: String?

    public init(gigId: String, revieweeId: String, rating: Int, comment: String? = nil) {
        self.gigId = gigId
        self.revieweeId = revieweeId
        self.rating = rating
        self.comment = comment
    }

    enum CodingKeys: String, CodingKey {
        case gigId = "gig_id"
        case revieweeId = "reviewee_id"
        case rating
        case comment
    }
}
