//
//  MoneyEndpoints.swift
//  Pantopus
//
//  The money loop's routes (December 3, 2026): the card in a conversation,
//  the "To pay" number, the fee quotes and money between two people. Route
//  file `backend/routes/money.js` (mounted at `/api/money`) unless a helper
//  says otherwise; shapes in `MoneyDTOs.swift`.
//

import Foundation

public enum MoneyEndpoints {
    /// `GET /api/money/cards/:invoiceId` → `{ card }` — route `backend/routes/money.js`
    /// (`GET /cards/:invoiceId`). Either party; a card that came by socket has no `money_request` yet.
    public static func card(invoiceId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/money/cards/\(invoiceId)")
    }

    /// `GET /api/money/to-pay` → `{ count }` — route `backend/routes/money.js` (`GET /to-pay`).
    public static func toPayCount() -> Endpoint {
        Endpoint(method: .get, path: "/api/money/to-pay")
    }

    /// `POST /api/businesses/:businessId/invoices/quote` → `{ quote }` — route
    /// `backend/routes/businessMoney.js` (`POST /:businessId/invoices/quote`).
    public static func businessInvoiceQuote(businessId: String, body: BusinessInvoiceQuoteRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/invoices/quote", body: body)
    }

    /// `POST /api/money/requests/quote { amount_cents }` → `{ quote }` — route
    /// `backend/routes/money.js` (`POST /requests/quote`).
    public static func requestQuote(amountCents: Int) -> Endpoint {
        Endpoint(method: .post, path: "/api/money/requests/quote", body: PersonRequestQuoteRequest(amountCents: amountCents))
    }

    /// `GET /api/money/people/:userId` — route `backend/routes/money.js` (`GET /people/:userId`).
    public static func people(userId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/money/people/\(userId)")
    }

    /// `POST /api/money/requests` — route `backend/routes/money.js` (`POST /requests`): I ask you.
    public static func createRequest(_ body: PersonMoneyRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/money/requests", body: body)
    }

    /// `POST /api/money/pay` — route `backend/routes/money.js` (`POST /pay`): I pay you; answers the card sheet.
    public static func startPay(_ body: PersonMoneyRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/money/pay", body: body)
    }

    /// `POST /api/money/requests/:invoiceId/decline` → `{ card }` — route `backend/routes/money.js`: the payer.
    public static func decline(invoiceId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/money/requests/\(invoiceId)/decline")
    }

    /// `POST /api/money/requests/:invoiceId/cancel` → `{ card }` — route `backend/routes/money.js`: the asker.
    public static func cancel(invoiceId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/money/requests/\(invoiceId)/cancel")
    }

    /// `POST /api/money/requests/:invoiceId/refund { client_request_id }` → `{ card }` — route
    /// `backend/routes/money.js`: the person who was paid, until the payout.
    public static func refund(invoiceId: String, clientRequestId: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/money/requests/\(invoiceId)/refund",
            body: MoneyRefundRequest(clientRequestId: clientRequestId)
        )
    }

    /// `POST /api/money/adult-confirm` → `{ adult_confirmed }` — route `backend/routes/money.js`.
    public static func adultConfirm() -> Endpoint {
        Endpoint(method: .post, path: "/api/money/adult-confirm")
    }
}
