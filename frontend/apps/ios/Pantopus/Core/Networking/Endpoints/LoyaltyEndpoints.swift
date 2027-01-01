//
//  LoyaltyEndpoints.swift
//  Pantopus
//
//  Punch cards (Phase C1). Send them through `StorefrontAPI.send`, which keeps the code of every refusal; a server
//  without them answers 404.
//

import Foundation

public enum LoyaltyEndpoints {
    /// `GET /api/loyalty/mine` — the signed-in person's cards with something on them. Route
    /// `backend/routes/businessLoyalty.js`.
    public static func mine() -> Endpoint {
        Endpoint(method: .get, path: "/api/loyalty/mine", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/businesses/:businessId/loyalty` (`catalog.view` or `orders.manage`). Route
    /// `backend/routes/businessLoyalty.js`.
    public static func program(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/loyalty", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PUT /api/businesses/:businessId/loyalty` (`catalog.manage`) — makes or changes the card. Route
    /// `backend/routes/businessLoyalty.js`.
    public static func save(businessId: String, body: LoyaltyProgramBody) -> Endpoint {
        Endpoint(method: .put, path: "/api/businesses/\(businessId)/loyalty", body: body)
    }
}
