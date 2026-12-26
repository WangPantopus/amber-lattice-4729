//
//  PrivateItemEndpoints.swift
//  Pantopus
//
//  Something for sale that only people it fits can see (`docs/product/deal-agent/08-private-matches-contract.md`). Its offers, its pickup
//  and its payment stay where they always were, under `/api/dispatch/goods`.
//

import Foundation

public enum PrivateItemEndpoints {
    /// `POST /api/listings/private/:id/ask` — what somebody wants to know. The owner reads the question, never who asked or how many.
    /// Route `backend/routes/privateItems.js`.
    public static func ask(id: String, keys: [String]) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/private/\(id)/ask", body: ["keys": keys])
    }
}
