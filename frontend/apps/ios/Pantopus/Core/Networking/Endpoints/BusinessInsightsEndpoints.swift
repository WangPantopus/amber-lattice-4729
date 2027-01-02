//
//  BusinessInsightsEndpoints.swift
//  Pantopus
//
//  Business Insights, Local Potential, public-event beacons and the customer record's private tags and note
//  (Wave F, spec §4). The insights read itself is `BusinessesEndpoints.insights(businessId:period:refresh:)`.
//

import Foundation

public enum BusinessInsightsEndpoints {
    /// `GET /api/businesses/:businessId/local-potential` — banded verified-home reach around the business and local
    /// category demand (`insights.view`; the server caches it for five minutes). Route
    /// `backend/routes/businesses.js` (`/:businessId/local-potential`), reading `densityReader.localPotentialForBusiness`.
    public static func localPotential(businessId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/local-potential",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/businesses/:businessId/public-events` — one tap on the business's public surfaces
    /// (`{ event, source }`, 204). Fire-and-forget: one try, no retry, a failure is never an app error. Signed in, so
    /// the server can leave out taps by the business's own team. Route `backend/routes/businesses.js`
    /// (`/:businessId/public-events`).
    public static func publicEvent(
        businessId: String,
        event: BusinessPublicEvent,
        source: BusinessPageSource
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/public-events",
            body: BusinessPublicEventBody(event: event.rawValue, source: source.rawValue),
            timeout: 10,
            reportsServerErrors: false,
            retries: false
        )
    }

    /// `GET /api/businesses/:businessId/owner-letter` — how often the letter about the business comes to its owner's Mail,
    /// and whether this person is that owner (`insights.view`). Route `backend/routes/businesses.js` (`/:businessId/owner-letter`).
    public static func ownerLetter(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/owner-letter", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PATCH /api/businesses/:businessId/owner-letter` — `weekly`, `monthly` or `off`; only the owner it comes to. Same route file.
    public static func setOwnerLetter(businessId: String, choice: String) -> Endpoint {
        Endpoint(method: .patch, path: "/api/businesses/\(businessId)/owner-letter", body: ["owner_letter": choice])
    }

    /// `GET /api/businesses/:businessId/assistant-pause` — whether what Pantopus does for the business by itself is paused, in
    /// the server's words (`profile.edit`). Route `backend/routes/businesses.js` (`/:businessId/assistant-pause`).
    public static func assistantPause(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/assistant-pause", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PATCH /api/businesses/:businessId/assistant-pause` — pauses or resumes it for the whole team. Same route file.
    public static func setAssistantPause(businessId: String, paused: Bool) -> Endpoint {
        Endpoint(method: .patch, path: "/api/businesses/\(businessId)/assistant-pause", body: ["paused": paused])
    }

    /// `PATCH /api/businesses/:businessId/customers/:userId/meta` — the team's private tags (at most five) and note
    /// (at most 500 characters) on one customer. A nil field is left as it is; an empty note clears it. 404 once the
    /// person hid themselves or a block stands. Route `backend/routes/businessMoney.js`
    /// (`/:businessId/customers/:userId/meta`).
    public static func customerMeta(
        businessId: String,
        userId: String,
        tags: [String]?,
        privateNote: String?
    ) -> Endpoint {
        Endpoint(
            method: .patch,
            path: "/api/businesses/\(businessId)/customers/\(userId)/meta",
            body: BusinessCustomerMetaBody(tags: tags, privateNote: privateNote)
        )
    }
}

/// Body for `PATCH …/customers/:userId/meta`. A field left nil isn't sent; an empty note is sent as `null`, which
/// clears it.
public struct BusinessCustomerMetaBody: Encodable, Sendable, Equatable {
    public let tags: [String]?
    public let privateNote: String?

    private enum CodingKeys: String, CodingKey {
        case tags
        case privateNote = "private_note"
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(tags, forKey: .tags)
        if let privateNote {
            let trimmed = privateNote.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty {
                try container.encodeNil(forKey: .privateNote)
            } else {
                try container.encode(trimmed, forKey: .privateNote)
            }
        }
    }
}
