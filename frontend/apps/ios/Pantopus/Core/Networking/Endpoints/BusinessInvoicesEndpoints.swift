//
//  BusinessInvoicesEndpoints.swift
//  Pantopus
//
//  Recipient-side business invoices (`backend/routes/businessMoney.js`,
//  mounted at `/api/businesses`, `app.js:541`). These are the literal
//  `/invoices/*` routes the backend declares *before* its `/:businessId/...`
//  routes: read the invoice you were billed (with the server's quote), price
//  a custom tip, start a Stripe PaymentIntent for it, then confirm the charge
//  landed. The server owns the amount, the tip choices, the fee split and
//  the status transitions — the client never computes money.
//

import Foundation

public enum BusinessInvoicesEndpoints {
    /// `GET /api/businesses/invoices/{invoiceId}` — route
    /// `backend/routes/businessMoney.js:132`. Returns `{ invoice, pay }`
    /// scoped to the calling recipient (404 for anyone else); `pay` is the
    /// server's quote, with tip choices when the invoice takes a tip.
    public static func receivedInvoice(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/invoices/\(id)")
    }

    /// `GET /api/businesses/invoices/received` — route
    /// `backend/routes/businessMoney.js:103`. Paged list of invoices billed to
    /// the caller (`sent / viewed / overdue / paid`). `state` (money loop contract 1b): `owed` (unpaid, oldest due
    /// first) or `paid` (paid, newest first, including those refunded since); without it, the old list.
    public static func receivedInvoices(page: Int = 1, pageSize: Int = 20, state: String? = nil) -> Endpoint {
        var query = ["page": String(page), "page_size": String(pageSize)]
        if let state { query["state"] = state }
        return Endpoint(method: .get, path: "/api/businesses/invoices/received", query: query)
    }

    /// `POST /api/businesses/invoices/{invoiceId}/quote { tip_cents }` — route
    /// `backend/routes/businessMoney.js:166`. Prices a custom tip: `{ pay }`,
    /// or 422 with the custom tip's limits in the message.
    public static func quoteInvoice(id: String, tipCents: Int) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/invoices/\(id)/quote",
            body: PayInvoiceRequest(tipCents: tipCents)
        )
    }

    /// `POST /api/businesses/invoices/{invoiceId}/pay` — route
    /// `backend/routes/businessMoney.js:182`. Creates the PaymentIntent for the
    /// server's total with the tip the payer chose and returns its
    /// `client_secret`; 409 `QUOTE_CHANGED` when the
    /// total the payer saw no longer holds. The invoice itself stays unpaid
    /// until `confirmInvoicePayment` (or the Stripe webhook) lands.
    public static func payInvoice(id: String, body: PayInvoiceRequest = .init()) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/invoices/\(id)/pay", body: body)
    }

    /// `POST /api/businesses/invoices/{invoiceId}/confirm` — route
    /// `backend/routes/businessMoney.js:217`. Idempotent: flips the invoice to
    /// `paid` (with `paid_at`) once the PaymentIntent has been confirmed
    /// client-side. Returns the updated `{ invoice }`.
    public static func confirmInvoicePayment(id: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/invoices/\(id)/confirm")
    }
}
