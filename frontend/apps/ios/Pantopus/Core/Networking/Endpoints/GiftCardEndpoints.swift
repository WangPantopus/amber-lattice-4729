//
//  GiftCardEndpoints.swift
//  Pantopus
//
//  Buying, adding and listing gift cards (Phase C1). Each answers 404 while they are off for the person. Send them
//  through `StorefrontAPI.send`, which keeps the code of every refusal.
//

import Foundation

public enum GiftCardEndpoints {
    /// `POST /api/businesses/:businessId/gift-cards` — makes the card and the payment for it; the same
    /// `client_request_id` again is the same card. Route `backend/routes/businessGiftCards.js`.
    public static func buy(businessId: String, body: GiftCardPurchaseBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/gift-cards", body: body, timeout: 40)
    }

    /// `POST /api/gift-cards/:giftCardId/confirm` — the card sheet finished: the server asks Stripe whether it was paid.
    /// Route `backend/routes/businessGiftCards.js`.
    public static func confirm(giftCardId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/gift-cards/\(giftCardId)/confirm")
    }

    /// `POST /api/gift-cards/claim { code }` — puts a card on this person's account. Route
    /// `backend/routes/businessGiftCards.js`.
    public static func claim(code: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/gift-cards/claim", body: GiftCardClaimBody(code: code))
    }

    /// `GET /api/gift-cards/mine`. Route `backend/routes/businessGiftCards.js`.
    public static func mine() -> Endpoint {
        Endpoint(method: .get, path: "/api/gift-cards/mine", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `PUT /api/gift-cards/low-balance { on }` — the person's reminder when one of their cards gets low. Route
    /// `backend/routes/businessGiftCards.js`.
    public static func lowBalance(on: Bool) -> Endpoint {
        Endpoint(method: .put, path: "/api/gift-cards/low-balance", body: GiftCardReminderBody(on: on))
    }
}
