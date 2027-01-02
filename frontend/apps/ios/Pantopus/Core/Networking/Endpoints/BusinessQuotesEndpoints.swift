//
//  BusinessQuotesEndpoints.swift
//  Pantopus
//
//  Quotes in chat (business Wave C): a business prices a job in a customer's
//  conversation, the customer accepts or declines it there, and the business
//  sends the final bill from it. Route file `backend/routes/quotes.js`; shapes
//  in `BusinessQuoteDTOs.swift` and `BusinessQuoteRequestDTOs.swift`.
//

import Foundation

public enum BusinessQuotesEndpoints {
    // MARK: Either side

    /// `GET /api/quotes/:quoteId` → `{ card, lines, … }` — route `backend/routes/quotes.js`.
    /// The card for a message that came by socket, and the whole quote behind a card.
    public static func quote(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/quotes/\(id)")
    }

    // MARK: The customer

    /// `GET /api/quotes/mine?status=&cursor=` → `{ quotes, next_cursor }`: the signed-in customer's own quotes, newest
    /// first, without those a newer one replaced — route `backend/routes/quotes.js`.
    static func mine(status: String, cursor: String?) -> Endpoint {
        var query = ["status": status, "limit": "50"]
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/quotes/mine", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/quotes/:quoteId/accept` → `{ card, pay }` — route `backend/routes/quotes.js`.
    public static func accept(id: String, expectedTotalCents: Int) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/quotes/\(id)/accept",
            body: BusinessQuoteAcceptRequest(expectedTotalCents: expectedTotalCents)
        )
    }

    /// `POST /api/quotes/:quoteId/decline` → `{ card }` — route `backend/routes/quotes.js`.
    public static func decline(id: String, reason: String?) -> Endpoint {
        Endpoint(method: .post, path: "/api/quotes/\(id)/decline", body: BusinessQuoteDeclineRequest(reason: reason))
    }

    /// `POST /api/quotes/:quoteId/cancel` → `{ card }` — route `backend/routes/quotes.js`.
    /// The customer calls off a job whose visit was unscheduled; the deposit comes back in full first.
    public static func cancelJob(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/quotes/\(id)/cancel")
    }

    // MARK: The business

    /// `GET /api/businesses/:businessId/quotes?status=&cursor=` → `{ quotes, next_cursor }` (`quotes.manage` or
    /// `finance.view`), newest first — route `backend/routes/quotes.js:126`.
    public static func list(businessId: String, status: String?, cursor: String?) -> Endpoint {
        var query: [String: String] = [:]
        if let status { query["status"] = status }
        if let cursor { query["cursor"] = cursor }
        return Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/quotes",
            query: query,
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/businesses/:businessId/quotes/preview` → `{ quote, payouts_ready }` — route `backend/routes/quotes.js`.
    public static func preview(businessId: String, body: BusinessQuotePreviewRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/quotes/preview", body: body)
    }

    /// `POST /api/businesses/:businessId/quotes` → `{ card, room_id, message_id }` — route `backend/routes/quotes.js`.
    public static func send(businessId: String, body: SendBusinessQuoteRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/quotes", body: body)
    }

    /// `POST /api/businesses/:businessId/quotes/:quoteId/withdraw` → `{ card }` — route `backend/routes/quotes.js`.
    public static func withdraw(businessId: String, id: String, expectedState: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/quotes/\(id)/withdraw",
            body: BusinessQuoteWithdrawRequest(expectedState: expectedState)
        )
    }

    /// `POST /api/businesses/:businessId/quotes/:quoteId/bill/preview` → the final bill as it would be sent —
    /// route `backend/routes/quotes.js`.
    public static func billPreview(businessId: String, id: String, body: BusinessQuoteBillRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/quotes/\(id)/bill/preview", body: body)
    }

    /// `POST /api/businesses/:businessId/quotes/:quoteId/bill` → `{ card, invoice_id }` — route `backend/routes/quotes.js`.
    public static func bill(businessId: String, id: String, body: BusinessQuoteBillRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/quotes/\(id)/bill", body: body)
    }

    /// `POST /api/businesses/:businessId/quotes/:quoteId/done` → `{ card }` — route `backend/routes/quotes.js`.
    public static func done(businessId: String, id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/quotes/\(id)/done")
    }

    /// `POST /api/businesses/:businessId/quotes/:quoteId/visit` → `{ card, booking_id }` — route
    /// `backend/routes/quotes.js`. Books the job's visit at the time the business picks.
    public static func bookVisit(businessId: String, id: String, body: BusinessQuoteVisitRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/quotes/\(id)/visit", body: body)
    }
}
