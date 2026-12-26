//
//  TaxAppealEndpoints.swift
//  Pantopus
//
//  "Tax appeal" and its packet.
//

import Foundation

enum TaxAppealEndpoints {
    struct CheckoutBody: Encodable {
        let requestId: String
        let noticeDate: String?

        enum CodingKeys: String, CodingKey {
            case requestId = "request_id"
            case noticeDate = "notice_date"
        }
    }

    struct ConfirmBody: Encodable {
        let reference: String
    }

    /// `GET /api/tax-appeal?home_id=&notice_date=` — route `backend/routes/taxAppeal.js:24`. The default home's page
    /// without `homeId`. `noticeDate` is the date to file by on the person's own notice, "YYYY-MM-DD".
    static func page(homeId: String?, noticeDate: String?) -> Endpoint {
        var query: [String: String] = [:]
        if let homeId { query["home_id"] = homeId }
        if let noticeDate { query["notice_date"] = noticeDate }
        return Endpoint(method: .get, path: "/api/tax-appeal", query: query)
    }

    /// `POST /api/homes/:id/appeal-packet/checkout` — route `backend/routes/home.js`. Stripe's page, opened in the
    /// browser. One `requestId` is one payment page, however often it is sent.
    static func checkout(homeId: String, requestId: String, noticeDate: String?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/homes/\(homeId)/appeal-packet/checkout",
            body: CheckoutBody(requestId: requestId, noticeDate: noticeDate)
        )
    }

    /// `POST /api/homes/:id/appeal-packet/confirm` — route `backend/routes/home.js`. Back from that page: the server asks
    /// Stripe, and answers 409 while nothing is paid.
    static func confirm(homeId: String, reference: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/homes/\(homeId)/appeal-packet/confirm", body: ConfirmBody(reference: reference))
    }

    /// `GET /api/homes/:id/appeal-packet/pdf?value_year=` — route `backend/routes/home.js`. The packet's bytes, for the
    /// person who bought it (fetch with `APIClient.requestData`).
    static func pdf(homeId: String, valueYear: Int?) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/homes/\(homeId)/appeal-packet/pdf",
            query: valueYear.map { ["value_year": String($0)] } ?? [:]
        )
    }
}
