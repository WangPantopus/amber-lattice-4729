//
//  MailOffersEndpoints.swift
//  Pantopus
//
//  A resident's Local Offers (Wave E): the offer, its timed read, clipping,
//  the in-store QR, taking it off the shelf, the household's offer settings,
//  paying at the business's counter with the coupon, and the Earn summary.
//  Every route answers 404 while `business_mail_campaigns` is off for the
//  person (the Earn summary: while `mailbox_earn_rewards` is closed where
//  they live).
//

import Foundation

public enum MailOffersEndpoints {
    private static func base(_ deliveryId: String) -> String {
        "/api/mailbox/v2/offers/\(deliveryId)"
    }

    /// `GET /api/mailbox/v2/offers/:deliveryId` → `{ offer }` — route `backend/routes/mailOfferCoupons.js`.
    public static func offer(deliveryId: String) -> Endpoint {
        Endpoint(method: .get, path: base(deliveryId))
    }

    /// `POST …/read/start` — route `backend/routes/mailOfferCoupons.js`. Opens a timed read and marks it opened.
    public static func readStart(deliveryId: String, deviceId: String?) -> Endpoint {
        Endpoint(method: .post, path: "\(base(deliveryId))/read/start", body: OfferReadStartRequest(deviceId: deviceId))
    }

    /// `POST …/read/heartbeat` — route `backend/routes/mailOfferCoupons.js`. "Still on screen, in the foreground."
    public static func readHeartbeat(deliveryId: String, sessionId: String, nonce: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base(deliveryId))/read/heartbeat",
            body: OfferReadBeatRequest(sessionId: sessionId, sessionNonce: nonce)
        )
    }

    /// `POST …/read/close` — route `backend/routes/mailOfferCoupons.js`. The server decides whether the read counts.
    public static func readClose(deliveryId: String, sessionId: String, nonce: String, activeTimeMs: Int) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base(deliveryId))/read/close",
            body: OfferReadBeatRequest(sessionId: sessionId, sessionNonce: nonce, activeTimeMs: activeTimeMs)
        )
    }

    /// `POST …/clip { save_to_vault }` — route `backend/routes/mailOfferCoupons.js`. One coupon per home.
    public static func clip(deliveryId: String, saveToVault: Bool) -> Endpoint {
        Endpoint(method: .post, path: "\(base(deliveryId))/clip", body: OfferClipRequest(saveToVault: saveToVault))
    }

    /// `GET …/qr` — route `backend/routes/mailOfferCoupons.js`. The 5-minute QR and the typed code.
    public static func qr(deliveryId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base(deliveryId))/qr", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/release { expected_reservation_version }` — route `backend/routes/mailOfferCoupons.js`. Calls off the
    /// checkout holding the coupon: the one `version` names, never a newer one (409 `COUPON_HOLD_CHANGED`). A checkout
    /// that lets go of what it held itself has none to give.
    public static func release(
        deliveryId: String,
        version: String? = nil,
        dispatchGuard: (@MainActor @Sendable () throws -> Void)? = nil
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(base(deliveryId))/release",
            body: OfferReleaseRequest(expectedReservationVersion: version),
            dispatchGuard: dispatchGuard
        )
    }

    /// `POST …/dismiss { stop_business }` — route `backend/routes/mailOffers.js`. Off the shelf; with
    /// `stop_business`, no more offers from that business either.
    public static func dismiss(deliveryId: String, stopBusiness: Bool) -> Endpoint {
        Endpoint(method: .post, path: "\(base(deliveryId))/dismiss", body: OfferDismissRequest(stopBusiness: stopBusiness))
    }

    /// `POST /api/mailbox/v2/offers/seen { delivery_ids }` — route `backend/routes/mailOfferCoupons.js`. Pieces that were
    /// on screen on the open shelf. For the businesses' totals; nothing waits for it.
    public static func seen(deliveryIds: [String]) -> Endpoint {
        Endpoint(method: .post, path: "/api/mailbox/v2/offers/seen", body: OffersSeenRequest(deliveryIds: deliveryIds))
    }

    /// `POST …/tap { what }` — route `backend/routes/mailOfferCoupons.js`. `directions`, `profile`, `website` or `order`.
    public static func tap(deliveryId: String, what: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(deliveryId))/tap", body: OfferTapRequest(what: what))
    }

    /// `POST …/share` → `{ shared_with, text }` — route `backend/routes/mailOfferCoupons.js`. Tells the others at home,
    /// once for each offer.
    public static func share(deliveryId: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(deliveryId))/share")
    }

    /// `GET /api/mailbox/v2/offers/savings` → `{ page }` — route `backend/routes/mailOffers.js`. This person's own savings.
    public static func savings() -> Endpoint {
        Endpoint(method: .get, path: "/api/mailbox/v2/offers/savings")
    }

    /// `POST …/feedback { what }` → `{ feedback, text, removed }` — route `backend/routes/mailOffers.js`. What a home says
    /// about an offer; the business never sees it.
    public static func feedback(deliveryId: String, what: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(deliveryId))/feedback", body: OfferFeedbackRequest(what: what))
    }

    /// `POST …/preview { subtotal_cents, page_slug, event_type_slug }` — route `backend/routes/mailOfferCoupons.js`. What
    /// the clipped coupon takes off a service's price, and what booking it then charges; nothing is held.
    public static func preview(deliveryId: String, _ body: OfferPreviewRequest) -> Endpoint {
        Endpoint(method: .post, path: "\(base(deliveryId))/preview", body: body)
    }

    /// `GET /api/homes/:homeId/mail-preferences` — route `backend/routes/homeMailPreferences.js`.
    public static func homePreferences(homeId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/homes/\(homeId)/mail-preferences")
    }

    /// `PATCH /api/homes/:homeId/mail-preferences` — route `backend/routes/homeMailPreferences.js`. The Home's
    /// owner or an admin.
    public static func updateHomePreferences(homeId: String, changes: HomeMailPreferencesPatch) -> Endpoint {
        Endpoint(method: .patch, path: "/api/homes/\(homeId)/mail-preferences", body: changes)
    }

    /// `GET /api/pay-links/b/:username` — route `backend/routes/payLinks.js:64`. The business's counter.
    public static func counterPage(username: String) -> Endpoint {
        let safe = username.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? username
        return Endpoint(method: .get, path: "/api/pay-links/b/\(safe)")
    }

    /// `POST /api/businesses/:businessId/counter-pay/quote` — route `backend/routes/businessMoney.js:741`.
    /// The lines for an amount with the coupon taken off; nothing saved.
    public static func counterQuote(businessId: String, body: CounterPayRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/counter-pay/quote", body: body)
    }

    /// `POST /api/businesses/:businessId/counter-pay` — route `backend/routes/businessMoney.js:754`. The payment
    /// sheet for an invoice of the payer's own; confirmed through `BusinessInvoicesEndpoints.confirmInvoicePayment`.
    public static func counterPay(businessId: String, body: CounterPayRequest) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/counter-pay", body: body)
    }

    /// `GET /api/mailbox/v2/earn/summary` → `{ earn }` — route `backend/routes/mailboxEarn.js`.
    public static func earnSummary() -> Endpoint {
        Endpoint(method: .get, path: "/api/mailbox/v2/earn/summary")
    }

    /// `PATCH /api/mailbox/v2/earn/preference { opted_in }` — route `backend/routes/mailboxEarn.js`. The person's
    /// own switch; off, offers still arrive and nothing is earned.
    public static func earnPreference(optedIn: Bool) -> Endpoint {
        Endpoint(method: .patch, path: "/api/mailbox/v2/earn/preference", body: MailEarnPreference(optedIn: optedIn))
    }
}
