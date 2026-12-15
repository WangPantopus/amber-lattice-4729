//
//  CustomerTransactionsEndpoints.swift
//  Pantopus
//
//  Everything the person has with businesses, in one list, and the papers that go with it
//  (`backend/routes/customerTransactions.js`).
//

import Foundation

public enum CustomerTransactionsEndpoints {
    /// `GET /api/me/transactions?filter=&kind=&cursor=` — one page. Route `backend/routes/customerTransactions.js:35`.
    public static func list(filter: String, kinds: [String], cursor: String?) -> Endpoint {
        var query = ["filter": filter]
        if !kinds.isEmpty { query["kind"] = kinds.joined(separator: ",") }
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/me/transactions", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// The receipt of a paid invoice, a counter payment or a payment link, for `paper(path:)`.
    public static func receiptPath(invoiceId: String) -> String {
        "/api/me/transactions/invoice/\(Endpoint.pathSegment(invoiceId))/receipt.pdf"
    }

    /// A receipt's or a quote's PDF, at the path the server named in the list. Route
    /// `backend/routes/customerTransactions.js:46`.
    public static func paper(path: String) -> Endpoint {
        Endpoint(method: .get, path: path, cachePolicy: .reloadIgnoringLocalCacheData)
    }
}
