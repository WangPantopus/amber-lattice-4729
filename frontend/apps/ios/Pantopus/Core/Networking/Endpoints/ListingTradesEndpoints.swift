//
//  ListingTradesEndpoints.swift
//  Pantopus
//
//  Trading one item for another (`docs/product/trades/api.md`). Routes in `backend/routes/listingTrades.js`.
//

import Foundation

public enum ListingTradesEndpoints {
    /// `GET /api/listings/:listingId/trades` — the seller gets every trade for the item, anybody else their own; also
    /// the trades this item is offered in. Newest first.
    public static func list(listingId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/listings/\(listingId)/trades")
    }

    /// `POST /api/listings/:listingId/trades` — offers one.
    public static func propose(listingId: String, body: ProposeTradeBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/listings/\(listingId)/trades", body: body)
    }

    /// `POST /api/trades/:tradeId/respond` — the owner's `accept` or `decline`.
    public static func respond(tradeId: String, action: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/trades/\(tradeId)/respond", body: ["action": action])
    }

    /// `POST /api/trades/:tradeId/swapped` — `yes` we swapped, `not_yet` (clears the other one's yes) or `take_back` (mine).
    /// The second yes finishes the trade.
    public static func swapped(tradeId: String, answer: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/trades/\(tradeId)/swapped", body: ["answer": answer])
    }

    /// `POST /api/trades/:tradeId/cancel` — taking an offer back, or calling a trade off.
    public static func cancel(tradeId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/trades/\(tradeId)/cancel")
    }
}
