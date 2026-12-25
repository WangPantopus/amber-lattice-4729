//
//  SavedEndpoints.swift
//  Pantopus
//
//  Everything a person saved, whatever it is. Only ever their own.
//

import Foundation

public enum SavedEndpoints {
    /// `GET /api/saved` — newest save first, with each category's count; `words` finds by what a row says. Route `backend/routes/saved.js`.
    public static func list(category: String? = nil, cursor: String? = nil, limit: Int = 30, words: String = "") -> Endpoint {
        var query = ["limit": String(limit)]
        if let category { query["category"] = category }
        if let cursor { query["cursor"] = cursor }
        if !words.isEmpty { query["q"] = words }
        return Endpoint(method: .get, path: "/api/saved", query: query)
    }

    /// `DELETE /api/saved/:kind/:id` — takes one off, even one that is gone. Route `backend/routes/saved.js`.
    public static func remove(kind: String, id: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/saved/\(kind)/\(id)")
    }

    /// `POST /api/saved/undo` — puts it back where it was. Route `backend/routes/saved.js`.
    public static func undo(_ token: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/saved/undo", body: SavedUndoBody(undo: token))
    }

    /// `PUT /api/saved/plan/:id` — saves a plan. Route `backend/routes/saved.js`.
    public static func savePlan(id: String) -> Endpoint {
        Endpoint(method: .put, path: "/api/saved/plan/\(id)")
    }

    /// `PUT /api/saved/product/:id` — saves one product or service of a business. Route `backend/routes/saved.js`.
    public static func saveProduct(id: String) -> Endpoint {
        Endpoint(method: .put, path: "/api/saved/product/\(id)")
    }

    /// `GET /api/saved/products` — which of a business's products and services are saved, for its page. Route `backend/routes/saved.js`.
    public static func products(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/saved/products", query: ["business_id": businessId])
    }
}
