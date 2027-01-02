//
//  BusinessesEndpoints.swift
//  Pantopus
//
//  Endpoint builders for `backend/routes/businesses.js`. T6.3f added
//  the `myBusinesses()` helper that backs the My businesses screen.
//  Business discovery (search / nearby) lives in its own namespace
//  under `BusinessDiscoveryEndpoints`.
//

import Foundation

/// Endpoints under `/api/businesses/*`.
public enum BusinessesEndpoints {
    /// `GET /api/businesses/my-businesses` — every business the current
    /// user owns or staffs (via BusinessSeat or legacy BusinessTeam).
    /// Route `backend/routes/businesses.js:682`.
    public static func myBusinesses() -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/my-businesses")
    }

    /// `GET /api/businesses/:businessId` — the authenticated detail
    /// fetch. Returns `business + profile + locations + access`. The
    /// `access` block tells the caller whether the viewer owns / staffs
    /// the business; for a non-owning viewer the rest of the response
    /// still renders (this is the public-style read).
    /// Route `backend/routes/businesses.js:912`.
    public static func business(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)")
    }

    /// `GET /api/businesses/:businessId/plans?biz=1` — the business's upcoming
    /// plans, soonest first, for its page (Plans with businesses, board B6).
    /// Empty for anyone its plans don't exist for. Route
    /// `backend/routes/businesses.js` (`/:businessId/plans`).
    public static func plans(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/plans", query: PlansEndpoints.biz())
    }

    /// `GET /api/businesses/public/:username` — unauthenticated public
    /// view used to surface hours + catalog + founding badge for a
    /// published business. The viewer only knows the business UUID at
    /// tap time, so the Business Profile screen calls
    /// [business(businessId:)] first to resolve `username`, then folds
    /// this response in for the Overview hours and Services tabs. The
    /// endpoint 404s for unpublished businesses; the VM absorbs that
    /// silently and renders the empty state for the affected tabs.
    /// Signed in, the answer also knows who is looking (business map contract §11: the live Moments the reader may
    /// see, `booking` and `can_ask_quote` say nothing to the business's own team); the owner's preview reads it signed
    /// out, as a customer would.
    /// Route `backend/routes/businesses.js:3277`.
    /// `source` (Wave F, spec §4.1) says where the page was opened from, for the business's "where people found you".
    public static func publicBusiness(
        username: String,
        signedIn: Bool = false,
        source: BusinessPageSource? = nil
    ) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/public/\(username)",
            query: source.map { ["source": $0.rawValue] } ?? [:],
            authenticated: signedIn
        )
    }

    /// `GET /api/b/:username/catalog/items?ids=` — those items of a public menu too long for its page, 40 at most.
    /// Route `backend/routes/businessPublicPage.js`.
    public static func menuItems(username: String, ids: [String]) -> Endpoint {
        Endpoint(method: .get, path: "/api/b/\(username)/catalog/items", query: ["ids": ids.prefix(40).joined(separator: ",")])
    }

    /// `GET /api/businesses/:businessId/catalog/items` — the owner/staff
    /// catalog list (requires `catalog.view`). Unlike
    /// [publicBusiness(username:)] this answers before the profile is
    /// published, so the editor's setup checklist can tick "Services" on a
    /// business that has never been published. `limit`: how many at most (the server's own is 100).
    /// Route `backend/routes/businesses.js:2386`.
    public static func catalogItems(businessId: String, status: String? = nil, limit: Int? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/catalog/items",
            query: ["status": status, "limit": limit.map(String.init)].compactMapValues { $0 }
        )
    }

    /// `GET /api/businesses/:businessId/dashboard` — the owner-scoped fetch.
    /// Returns the publish state, edit recency, and the onboarding checklist
    /// that backs the owner dashboard's profile-strength card. 403s for a
    /// viewer with no access. Route `backend/routes/businesses.js:979`.
    public static func dashboard(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/dashboard")
    }

    /// `GET /api/businesses/:businessId/needs-you` — what waits for this member at the business, in one list, by what
    /// their role may open at this read. 403 without a role there. Route `backend/routes/businesses.js:1680`.
    public static func needsYou(businessId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/needs-you",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/businesses/:businessId/insights` — the owner analytics fetch: views / followers / reviews with
    /// trends against the previous window, and with `business_insights_v2` on the Wave F sections (funnel, Moments and
    /// Pulse, quotes and bookings, customers, revenue for `finance.view`, Local Potential, the action queue). `period`
    /// is `7d | 30d | 90d`; `refresh` (pull to refresh) skips the server's 60-second cache. Backs the owner
    /// dashboard's tiles and Business Insights. Route `backend/routes/businesses.js:4506`.
    public static func insights(businessId: String, period: String = "30d", refresh: Bool = false) -> Endpoint {
        var query = ["period": period]
        if refresh { query["refresh"] = "1" }
        return Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/insights",
            query: query,
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/businesses/:businessId/reviews` — the owner reviews list
    /// (enriched with reviewer + gig + any published owner response). Backs
    /// the owner dashboard's reply composer. Route
    /// `backend/routes/businesses.js:3441`.
    public static func reviews(businessId: String, page: Int = 1, limit: Int = 20) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/reviews",
            query: ["page": "\(page)", "limit": "\(limit)"]
        )
    }

    /// `POST /api/businesses/:businessId/reviews/:reviewId/respond` — save or
    /// update the owner's reply on a review. Route
    /// `backend/routes/businesses.js:3552`.
    public static func respondToReview(
        businessId: String,
        reviewId: String,
        response: String
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/reviews/\(reviewId)/respond",
            body: ["response": response]
        )
    }

    /// `POST /api/businesses/:businessId/follow` — follow a business.
    /// Route `backend/routes/businesses.js:4247`.
    public static func follow(businessId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/follow")
    }

    /// `DELETE /api/businesses/:businessId/follow` — unfollow it.
    /// Route `backend/routes/businesses.js:4281`.
    public static func unfollow(businessId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/businesses/\(businessId)/follow")
    }

    /// `GET /api/businesses/:businessId/follow/status` — `{ following, follower_count }` for the person signed in.
    /// Route `backend/routes/businesses.js:4302`.
    public static func followStatus(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/follow/status")
    }

    /// `POST /api/businesses/:businessId/inbox/start` — open (or resume) a
    /// direct inquiry chat with a business. Body `{ subject?, catalog_item_id?, intent?, source? }`
    /// (`intent: "quote"` counts a quote request in the business's Insights, and `source` says where the
    /// conversation was opened from, Wave F);
    /// returns `{ roomId, existing, draft_text }`. Route `backend/routes/businesses.js:4442`.
    public static func startInquiry(
        businessId: String,
        subject: String? = nil,
        catalogItemId: String? = nil,
        intent: String? = nil,
        source: BusinessPageSource? = nil
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/inbox/start",
            body: StartBusinessInquiryBody(subject: subject, catalogItemId: catalogItemId, intent: intent, source: source?.rawValue)
        )
    }

    /// `GET /api/businesses/:businessId/locations` — owner/staff list of
    /// active locations. Route `backend/routes/businesses.js:1742`.
    public static func locations(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/locations")
    }

    /// `PATCH /api/businesses/:businessId` — update business profile fields
    /// (`name`, `tagline`, `description`, contact, categories, …).
    /// Route `backend/routes/businesses.js:1134`.
    public static func updateBusiness(
        businessId: String,
        body: UpdateBusinessRequest
    ) -> Endpoint {
        Endpoint(method: .patch, path: "/api/businesses/\(businessId)", body: body)
    }

    /// `POST /api/businesses/:businessId/publish` — publish the business
    /// profile. Route `backend/routes/businesses.js:1350`.
    public static func publishBusiness(businessId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/publish")
    }

    /// `POST /api/businesses/:businessId/unpublish` — hide a published page until it's published again
    /// (`profile.edit`). Route `backend/routes/businesses.js:1736`.
    public static func unpublishBusiness(businessId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/unpublish")
    }

    /// `DELETE /api/businesses/:businessId` — the owner closes the business:
    /// the profile is unpublished and every team member's access ends, in
    /// one transaction. 403 for anyone but an active owner, 503
    /// `BUSINESS_DELETE_UNAVAILABLE` when nothing could be changed.
    /// Route `backend/routes/businesses.js:1600`.
    public static func closeBusiness(businessId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/businesses/\(businessId)")
    }

    /// `GET /api/businesses/:businessId/locations/:locationId/hours` —
    /// weekly hours for a location. Route `backend/routes/businesses.js:2084`.
    public static func locationHours(businessId: String, locationId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/locations/\(locationId)/hours"
        )
    }

    /// `PUT /api/businesses/:businessId/locations/:locationId/hours` — bulk
    /// replace weekly hours. Route `backend/routes/businesses.js:2023`.
    public static func setLocationHours(
        businessId: String,
        locationId: String,
        body: SetBusinessHoursRequest
    ) -> Endpoint {
        Endpoint(
            method: .put,
            path: "/api/businesses/\(businessId)/locations/\(locationId)/hours",
            body: body
        )
    }

    /// `PATCH /api/businesses/:businessId/locations/:locationId` — update a
    /// location row. Route `backend/routes/businesses.js:1776`.
    public static func updateLocation(
        businessId: String,
        locationId: String,
        body: UpdateBusinessLocationRequest
    ) -> Endpoint {
        Endpoint(
            method: .patch,
            path: "/api/businesses/\(businessId)/locations/\(locationId)",
            body: body
        )
    }

    /// `POST /api/businesses/:businessId/locations` — add a location; the address check runs on the server and
    /// refuses a home's street (`422`). Route `backend/routes/businesses.js:1882`.
    public static func createLocation(businessId: String, body: CreateBusinessLocationRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/locations", body: body)
    }

    /// `GET /api/businesses/check-username` — username availability check
    /// (no auth). Returns `{ available, reason? }`.
    /// Route `backend/routes/businesses.js:358`.
    public static func checkUsername(username: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/check-username",
            query: ["username": username],
            authenticated: false
        )
    }

    /// `POST /api/businesses/create-full` — atomic create with optional
    /// location + hours. Route `backend/routes/businesses.js:554`.
    public static func createBusinessFull(_ body: CreateBusinessFullRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/create-full", body: body)
    }
}
