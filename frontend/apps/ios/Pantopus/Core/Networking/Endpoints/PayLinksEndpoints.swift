//
//  PayLinksEndpoints.swift
//  Pantopus
//
//  A business's single-use payment link, paid by whoever holds it (`backend/routes/payLinks.js`). Signed in, the app
//  pays as the person; the business's counter is in `MailOffersEndpoints`.
//

import Foundation

public enum PayLinksEndpoints {
    private static func base(_ token: String) -> String {
        "/api/pay-links/\(Endpoint.pathSegment(token))"
    }

    /// `GET /api/pay-links/:token` — what is asked and what this person can do about it. Route
    /// `backend/routes/payLinks.js:87`.
    public static func preview(token: String) -> Endpoint {
        Endpoint(method: .get, path: base(token), cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/quote` — the lines and total for a tip, with a coupon taken off; nothing saved. Route `payLinks.js:135`.
    public static func quote(token: String, body: PayLinkRequest) -> Endpoint {
        Endpoint(method: .post, path: "\(base(token))/quote", body: body)
    }

    /// `POST …/pay` — holds the link for ten minutes and answers the payment sheet. Route `payLinks.js:150`.
    public static func pay(token: String, body: PayLinkRequest) -> Endpoint {
        Endpoint(method: .post, path: "\(base(token))/pay", body: body)
    }

    /// `POST …/confirm` → `{ paid_screen }` once Stripe says it is paid. Safe to repeat. Route `payLinks.js:169`.
    public static func confirm(token: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(token))/confirm")
    }

    /// `POST …/stop-emails` — "Don't send me payment requests". Route `payLinks.js:286`.
    public static func stopEmails(token: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(token))/stop-emails")
    }
}
