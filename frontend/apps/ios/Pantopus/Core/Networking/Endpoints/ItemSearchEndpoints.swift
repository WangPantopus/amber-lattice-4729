//
//  ItemSearchEndpoints.swift
//  Pantopus
//
//  A person's saved searches for items. Only ever their own.
//

import Foundation

public enum ItemSearchEndpoints {
    /// `GET /api/marketplace/saved-searches` — newest first. Route `backend/routes/marketplace.js`.
    public static func list() -> Endpoint {
        Endpoint(method: .get, path: "/api/marketplace/saved-searches")
    }

    /// `GET /api/marketplace/saved-searches?shops=1` — the shop watches ("Watch for this"), which the list above leaves
    /// out. Route `backend/routes/marketplace.js`.
    public static func watches() -> Endpoint {
        Endpoint(method: .get, path: "/api/marketplace/saved-searches", query: ["shops": "1"])
    }

    /// `POST /api/marketplace/saved-searches` — the same words and filters again change that search's distance and alerts.
    /// Route `backend/routes/marketplace.js`.
    public static func save(_ body: SaveItemSearchBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/marketplace/saved-searches", body: body)
    }

    /// `DELETE /api/marketplace/saved-searches/:id` — the search and its alerts. Route `backend/routes/marketplace.js`.
    public static func delete(id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/marketplace/saved-searches/\(id)")
    }
}
