//
//  BusinessEndorsementsEndpoints.swift
//  Pantopus
//
//  Endorsements of a business by verified homes nearby (`backend/routes/businessDiscovery.js`). One per home and
//  category; the server says who may give one and why not.
//

import Foundation

public enum BusinessEndorsementsEndpoints {
    /// `GET /api/businesses/:businessId/endorsements` → `{ count, by_category, show }`, from homes near the person's own.
    /// Route `backend/routes/businessDiscovery.js:1161`.
    public static func summary(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/endorsements")
    }

    /// `GET …/endorsements/mine` → `{ endorsed_categories }`, the person's own home's.
    /// Route `backend/routes/businessDiscovery.js:1380`.
    public static func mine(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/endorsements/mine")
    }

    /// `POST …/endorsements { category }` — 403 with a sentence without a home verified for two weeks.
    /// Route `backend/routes/businessDiscovery.js:1217`.
    public static func endorse(businessId: String, category: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/endorsements", body: ["category": category])
    }

    /// `DELETE …/endorsements/:category`. Route `backend/routes/businessDiscovery.js:1332`.
    public static func retract(businessId: String, category: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/businesses/\(businessId)/endorsements/\(Endpoint.pathSegment(category))")
    }
}
