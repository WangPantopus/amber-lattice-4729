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
    public static func accept(listingId: String, offerId: String, termsKey: String? = nil) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/listings/\(listingId)/offers/\(offerId)/accept",
            body: termsKey.map { AcceptListingOfferBody(termsKey: $0) }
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
