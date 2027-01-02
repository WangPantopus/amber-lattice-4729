//
//  BusinessMoneyEndpoints.swift
//  Pantopus
//
//  Wave A business money, the business side, mounted at `/api/businesses`
//  from `backend/routes/businessMoney.js` (`app.js:541`): the Money hub's
//  switches, pay-links, the counter QR, payments and refunds, the monthly
//  statement and "People you know". Plus "Businesses that know me" from
//  `backend/routes/myBusinesses.js` (`app.js:469`). The named-invoice routes
//  stay in `BusinessFinanceEndpoints`.
//

import Foundation

public enum BusinessMoneyEndpoints {
    // MARK: - The hub

    /// `GET /api/businesses/:businessId/money` — route
    /// `backend/routes/businessMoney.js:688`. Any active team member; 403
    /// `not_your_business` otherwise. `{ can_view, can_manage,
    /// can_see_customers, switches, payouts_ready, verified_published,
    /// counter_qr_url }`.
    public static func money(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/money", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    // MARK: - Pay-links and the counter QR

    /// `POST /api/businesses/:businessId/pay-links` — route
    /// `backend/routes/businessMoney.js:736`. `finance.manage`, a verified
    /// and published business. 201 `{ invoice, email }`.
    public static func createPayLink(businessId: String, body: CreatePayLinkRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/pay-links", body: body)
    }

    /// `GET /api/businesses/:businessId/counter-qr` — route
    /// `backend/routes/businessMoney.js:775`. `finance.view`.
    public static func counterQR(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/counter-qr", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PATCH /api/businesses/:businessId/counter-qr { tips_on }` — route
    /// `backend/routes/businessMoney.js:790`. `finance.manage`; answers the GET
    /// shape (only `{ tips_on }` while the business has no username).
    public static func updateCounterQR(businessId: String, tipsOn: Bool) -> Endpoint {
        Endpoint(
            method: .patch,
            path: "/api/businesses/\(businessId)/counter-qr",
            body: CounterQRUpdateRequest(tipsOn: tipsOn)
        )
    }

    // MARK: - Payments and refunds

    /// `GET /api/businesses/:businessId/payments?before=&limit=` — route
    /// `backend/routes/businessMoney.js:857`. `finance.view`; 404 while
    /// both the statement and refunds switches are off.
    public static func payments(businessId: String, before: String? = nil, limit: Int = 20) -> Endpoint {
        var query = ["limit": String(limit)]
        if let before { query["before"] = before }
        return Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/payments",
            query: query,
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/businesses/:businessId/payments/:paymentId` — route
    /// `backend/routes/businessMoney.js:873`. `{ payment }` with its lines,
    /// payout and what can be refunded.
    public static func payment(businessId: String, paymentId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/payments/\(paymentId)",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/businesses/:businessId/payments/:paymentId/refund` — route
    /// `backend/routes/businessMoney.js:901`. `finance.manage`, refunds
    /// switch. A retry with the same `client_request_id` is the same refund.
    public static func refund(businessId: String, paymentId: String, body: BusinessRefundRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/payments/\(paymentId)/refund", body: body)
    }

    /// `POST /api/businesses/:businessId/payments/:paymentId/fee-question` — route
    /// `backend/routes/businessMoney.js:878`. `finance.view` and `finance.manage`. "This was already my customer";
    /// answers `{ payment }`. A second press reads the first question.
    public static func askAboutFee(businessId: String, paymentId: String, body: BusinessFeeQuestionRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/payments/\(paymentId)/fee-question", body: body)
    }

    // MARK: - Statement

    /// `GET /api/businesses/:businessId/statement?month=YYYY-MM` — route
    /// `backend/routes/businessMoney.js:920`. `finance.view`; 404 while the
    /// statement switch is off. No month answers the current one.
    public static func statement(businessId: String, month: String?) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/statement",
            query: month.map { ["month": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/businesses/:businessId/statement/comparison?month=YYYY-MM` — route
    /// `backend/routes/businessMoney.js:881`. `finance.view`; 404 while its
    /// switch is off. The first answer for a month is the only one it can have.
    public static func closedMonth(businessId: String, month: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/statement/comparison",
            query: ["month": month],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/businesses/:businessId/statement.csv?month=YYYY-MM` — route
    /// `backend/routes/businessMoney.js:938`. A `text/csv` attachment.
    public static func statementCSV(businessId: String, month: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/statement.csv",
            query: ["month": month],
            headers: ["Accept": "text/csv"],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    // MARK: - People you know

    /// `GET /api/businesses/:businessId/customers?q=&filter=&cursor=&limit=`
    /// — route `backend/routes/businessMoney.js:959`. `insights.view`.
    /// `tag` (Wave F) narrows the list to one of the team's tags.
    public static func customers(
        businessId: String,
        query: String,
        filter: String,
        tag: String? = nil,
        cursor: String? = nil,
        limit: Int = 30
    ) -> Endpoint {
        var params = ["filter": filter, "limit": String(limit)]
        if !query.isEmpty { params["q"] = query }
        if let tag, !tag.isEmpty { params["tag"] = tag }
        if let cursor { params["cursor"] = cursor }
        return Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/customers",
            query: params,
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/businesses/:businessId/customers/:userId/history` — route
    /// `backend/routes/businessMoney.js:894`. `insights.view` (Wave F); amounts only with `finance.view`.
    public static func customerHistory(businessId: String, userId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/customers/\(userId)/history",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    // MARK: - Businesses that know me

    /// `GET /api/users/me/businesses` — route
    /// `backend/routes/myBusinesses.js:17`. 404 while the feature is off.
    public static var knownBusinesses: Endpoint {
        Endpoint(method: .get, path: "/api/users/me/businesses", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/users/me/businesses/:businessUserId/hide` — route
    /// `backend/routes/myBusinesses.js:28`. Idempotent; `{ hidden_at, text }`.
    public static func hideFromBusiness(businessUserId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/users/me/businesses/\(businessUserId)/hide")
    }
}
