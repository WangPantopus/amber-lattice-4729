//
//  VisitRequestEndpoints.swift
//  Pantopus
//
//  One new visit asked of a helper a person already had. Routes `backend/routes/gigRequests.js`.
//

import Foundation

public enum VisitRequestEndpoints {
    /// `GET /api/gigs/:gigId/book-again` — what the form starts from, with the sums of `price`. 404: this finished task has no
    /// such button.
    public static func page(gigId: String, price: Double? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/gigs/\(gigId)/book-again",
            query: price.map { ["price": String($0)] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/gigs/:gigId/book-again`
    public static func ask(gigId: String, body: VisitAskBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/\(gigId)/book-again", body: body)
    }

    /// `GET /api/gigs/requests` — the person's own, sent and received.
    public static let list = Endpoint(method: .get, path: "/api/gigs/requests", cachePolicy: .reloadIgnoringLocalCacheData)

    /// `GET /api/gigs/requests/:id` — for its two people; 404 for anyone else.
    public static func request(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/gigs/requests/\(id)", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/gigs/requests/:id/answer`. The last yes to a price waits for the bank.
    public static func answer(id: String, body: VisitAnswerBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/gigs/requests/\(id)/answer", body: body, timeout: 60)
    }
}
