//
//  ListingItemEndpoints.swift
//  Pantopus
//
//  Buying and selling items with the deal agent (`docs/product/deal-agent/07-items-contract.md`), behind `deal_items`. With it off
//  the server answers 404 and the Marketplace is as it was.
//

import Foundation

/// `listingId` may be a private thing's `ItemRef.address`: the two kinds have the same calls, each under its own address.
public enum ListingItemEndpoints {
    /// `GET /api/listings/item-facts` — what a seller of this category can confirm; the listing's own words suggest the kind and
    /// some answers. Route `backend/routes/listingItems.js:34`.
    public static func facts(category: String, kind: String?, words: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/item-facts", query: [
            "category": category,
            "kind": kind,
            // An address has room for so many; the title comes first in it.
            "text": String(words.prefix(1500))
        ].compactMapValues { $0 })
    }

    /// `GET /api/listings/:id/item` — what the listing says about its item now. Route `backend/routes/listingItems.js:40`.
    public static func item(listingId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/\(listingId)/item")
    }

    /// `PUT /api/listings/:id/item` — the seller's changes, over the version they were made on.
    /// Route `backend/routes/listingItems.js:45`.
    public static func save(listingId: String, body: ItemChangesBody) -> Endpoint {
        Endpoint(method: .put, path: "/api/listings/\(listingId)/item", body: body)
    }

    /// `GET /api/listings/:id/offer-form` — what can be chosen in an offer. Route `backend/routes/listingItems.js:50`.
    public static func offerForm(listingId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/\(listingId)/offer-form")
    }

    /// `POST /api/listings/:id/offer-preview` — reads an offer back before it is sent; nothing is stored.
    /// Route `backend/routes/listingItems.js:54`.
    public static func offerPreview(listingId: String, terms: ItemTerms) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/offer-preview", body: ItemTermsBody(terms: terms))
    }

    /// `GET /api/listings/:id/inbox` — a seller's offers in their own order. Route `backend/routes/listingItems.js:58`.
    public static func inbox(listingId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/\(listingId)/inbox")
    }

    /// `GET /api/listings/private/:id/inbox` — the same for a private thing, for its owner. Route `backend/routes/privateItems.js`.
    public static func privateInbox(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/private/\(id)/inbox")
    }

    /// `POST /api/listings/:id/ask` — a buyer asks what the listing doesn't say. Route `backend/routes/listingItems.js:63`.
    public static func ask(listingId: String, keys: [String]) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/ask", body: ItemAskBody(keys: keys))
    }

    /// `GET /api/listings/:id/ask` — what waits for its seller. Route `backend/routes/listingItems.js:66`.
    public static func questions(listingId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/\(listingId)/ask")
    }

    /// `POST /api/listings/:id/ask/:key/answer` — to those who asked, or as a fact of the listing too.
    public static func answer(listingId: String, key: String, body: ItemAnswerBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/ask/\(key)/answer", body: body)
    }

    /// `POST /api/listings/:id/ask/:key/skip` — it isn't asked again, and nobody is told.
    public static func skip(listingId: String, key: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/ask/\(key)/skip")
    }

    /// `PUT /api/listings/private/:id/item` — all its owner confirms. A correction ends the offers on it, as `ends_line` said.
    /// Route `backend/routes/privateItems.js`.
    public static func savePrivate(id: String, body: PrivateFactsBody) -> Endpoint {
        Endpoint(method: .put, path: "/api/listings/private/\(id)/item", body: body)
    }

    /// `POST /api/listings/you-receive` — what is left of an amount for the person who asks. Route `backend/routes/listingItems.js`.
    public static func youReceive(cents: [Int]) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/you-receive", body: YouReceiveBody(cents: cents))
    }

    /// `GET /api/listings/selling` — everything a person sells or gives away, both kinds in one list.
    /// Route `backend/routes/privateItems.js`.
    public static func selling() -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/selling")
    }

    /// `GET /api/listings/audiences` — who can see something for sale, and what is missing for each.
    /// Route `backend/routes/privateItems.js`.
    public static func audiences(category: String?, isFree: Bool) -> Endpoint {
        let query = ["category": category, "free": isFree ? "1" : "0"]
        return Endpoint(method: .get, path: "/api/listings/audiences", query: query.compactMapValues { $0 })
    }

    /// `POST /api/listings/private/preview` — reads a private match back before it goes up; nothing is stored.
    /// Route `backend/routes/privateItems.js`.
    public static func previewPrivate(_ body: PrivateFormBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/private/preview", body: body)
    }
}
