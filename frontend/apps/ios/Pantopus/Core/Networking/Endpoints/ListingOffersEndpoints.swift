//
//  ListingOffersEndpoints.swift
//  Pantopus
//
//  T5.3.4 — endpoints for the per-listing offers screen. Distinct from
//  `ListingsEndpoints` (which deals with the listing itself) and from
//  `OffersEndpoints` (which deals with the cross-listing gig-bid surface).
//

import Foundation

/// Endpoints under `/api/listings/:listingId/offers/*`. All routes live
/// in `backend/routes/listingOffers.js`.
public enum ListingOffersEndpoints {
    /// `GET /api/listings/:listingId/offers` — list every offer the
    /// caller can see for the listing. Seller sees all; buyer sees their
    /// own. Route `backend/routes/listingOffers.js:78`.
    public static func list(listingId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/\(listingId)/offers")
    }

    /// `POST /api/listings/:listingId/offers` — the buyer's offer, which the seller sees under
    /// "View offers". Route `backend/routes/listingOffers.js:58`.
    public static func create(listingId: String, body: CreateListingOfferBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/offers", body: body)
    }

    /// `POST /api/listings/:listingId/offers/:offerId/accept`. `termsKey`: of the offer that was read, so that the yes counts for
    /// that one alone. Route `backend/routes/listingOffers.js:163`.
    /// `overLimit`: the buyer's second yes, to more than they said they'd pay.
    public static func accept(listingId: String, offerId: String, termsKey: String? = nil, overLimit: Bool = false) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/listings/\(listingId)/offers/\(offerId)/accept",
            body: termsKey == nil && !overLimit ? nil : AcceptListingOfferBody(termsKey: termsKey, overLimit: overLimit ? true : nil)
        )
    }

    /// `POST …/offers/:offerId/review` — keep it as it is after the seller corrected something, or leave one that was accepted.
    public static func review(listingId: String, offerId: String, body: ReviewListingOfferBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/offers/\(offerId)/review", body: body)
    }

    /// `POST …/offers/:offerId/complete` — the buyer has it and pays, or a sale without a card is done.
    public static func complete(listingId: String, offerId: String, body: CompleteListingOfferBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/offers/\(offerId)/complete", body: body)
    }

    // MARK: Handing it over (`docs/product/deal-agent/09-commitment-contract.md`, section 5.1)

    /// `POST …/let-go`: either of the two lets go of what is kept. `reason`: once the server asks for one.
    public static func letGo(listingId: String, offerId: String, reason: String? = nil) -> Endpoint {
        handover(listingId, offerId, "let-go", HandoverReasonBody(reason: reason))
    }

    /// `POST …/problem`: the buyer says that something is wrong.
    public static func problem(listingId: String, offerId: String, body: HandoverProblemBody) -> Endpoint {
        handover(listingId, offerId, "problem", body)
    }

    /// `POST …/dont-have`: the buyer goes home without it while a payment is checked.
    public static func dontHave(listingId: String, offerId: String) -> Endpoint {
        handover(listingId, offerId, "dont-have")
    }

    /// `POST …/still-have`: the seller has it still.
    public static func stillHave(listingId: String, offerId: String) -> Endpoint {
        handover(listingId, offerId, "still-have")
    }

    /// `POST …/handed-over`: the seller says that the buyer has it. It charges nothing.
    public static func handedOver(listingId: String, offerId: String) -> Endpoint {
        handover(listingId, offerId, "handed-over")
    }

    /// `POST …/code`: the buyer's six digits, for a door without a connection.
    public static func handoverCode(listingId: String, offerId: String, body: HandoverTotalBody) -> Endpoint {
        handover(listingId, offerId, "code", body)
    }

    /// `POST …/code/confirm`: the seller types them.
    public static func confirmCode(listingId: String, offerId: String, code: String) -> Endpoint {
        handover(listingId, offerId, "code/confirm", HandoverCodeBody(code: code))
    }

    /// `POST …/time`: another time is suggested, taken back, or answered.
    public static func time(listingId: String, offerId: String, body: HandoverTimeBody) -> Endpoint {
        handover(listingId, offerId, "time", body)
    }

    private static func handover(
        _ listingId: String, _ offerId: String, _ step: String, _ body: (any Encodable & Sendable)? = nil
    ) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/offers/\(offerId)/\(step)", body: body)
    }

    /// `POST /api/listings/:listingId/offers` with its day, hour and loading.
    public static func create(listingId: String, body: ItemOfferBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/offers", body: body)
    }

    /// `POST /api/listings/:listingId/offers/:offerId/decline`. Route
    /// `backend/routes/listingOffers.js:180`.
    public static func decline(listingId: String, offerId: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/listings/\(listingId)/offers/\(offerId)/decline"
        )
    }

    /// `POST /api/listings/:listingId/offers/:offerId/withdraw` — the buyer
    /// withdraws their pending or countered offer. Route
    /// `backend/routes/listingOffers.js:198`.
    public static func withdraw(listingId: String, offerId: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/listings/\(listingId)/offers/\(offerId)/withdraw"
        )
    }

    /// `POST /api/listings/:listingId/offers/:offerId/counter`. Route
    /// `backend/routes/listingOffers.js:144`.
    public static func counter(
        listingId: String,
        offerId: String,
        body: CounterListingOfferBody
    ) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/listings/\(listingId)/offers/\(offerId)/counter",
            body: body
        )
    }
}
