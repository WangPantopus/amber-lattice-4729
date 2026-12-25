//
//  DealEndpoints.swift
//  Pantopus
//
//  The deal agent's requests (`docs/product/deal-agent/02-pilot-contract.md`): what a job includes and Compare bids behind
//  `gig_scope`, a person's instructions behind `deal_agent`. With either off the server answers 404.
//

import Foundation

public enum GigScopeEndpoints {
    private struct RequirementsBody: Encodable {
        let category: String
        let text: String?
    }

    /// `POST /api/gigs/requirements` — what a job of this kind can include; `text` marks what the task's words name. They are
    /// sent in the body: they don't belong in an address. Route `backend/routes/gigs.js:3193`.
    public static func requirements(category: String, text: String? = nil) -> Endpoint {
        let words = text.map { String($0.prefix(5000)) }
        return Endpoint(method: .post, path: "/api/gigs/requirements", body: RequirementsBody(category: category, text: words))
    }

    /// `POST /api/gigs/:gigId/bid-preview` — what the helper would take home; nothing is stored.
    /// Route `backend/routes/gigs.js:4230`.
    public static func bidPreview(gigId: String, body: GigBidPreviewBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/bid-preview", body: body)
    }

    /// `GET /api/gigs/:gigId/compare` — the bids side by side, for the poster. Route `backend/routes/gigs.js:4217`.
    public static func compare(gigId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/gigs/\(gigId)/compare")
    }

    /// `GET /api/gigs/:gigId/bids/:bidId/counter-draft` — a change to ask for; nothing is sent.
    /// Route `backend/routes/gigs.js:4223`.
    public static func counterDraft(gigId: String, bidId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/gigs/\(gigId)/bids/\(bidId)/counter-draft")
    }
}

public enum DealEndpoints {
    /// `POST /api/ai/deals/preview` — the terms as the server understands them; no permission is written.
    /// Route `backend/routes/ai.js:882`.
    public static func preview(_ body: DealPreviewBody<some Encodable & Sendable>) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/deals/preview", body: body)
    }

    /// `POST /api/ai/rules` with a deal's card — turns on, or changes, exactly what was read. Sent twice it answers the same
    /// deal. Route `backend/routes/ai.js:835`.
    public static func confirm(cardId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/rules", body: DealConfirmBody(cardId: cardId))
    }

    /// `GET /api/ai/deals/:id` — a deal's own page, with the jobs that fit. Route `backend/routes/ai.js:886`.
    public static func page(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/deals/\(id)")
    }

    /// `POST /api/ai/deals/:id/end` — over for good; it stands in Off for a month. Route `backend/routes/ai.js:890`.
    public static func end(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/deals/\(id)/end")
    }

    /// `GET /api/ai/taken-care-of/pause-preview` — what Pause all would stop. Route `backend/routes/ai.js`.
    public static func pausePreview() -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/ai/taken-care-of/pause-preview",
            query: ["device_time_zone": TimeZone.current.identifier]
        )
    }
}
