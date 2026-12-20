//
//  DispatchGoodsEndpoints.swift
//  Pantopus
//
//  Sub-Wave 2C (addendum `ta-goods` 2C.9): `/api/dispatch/goods/*`, route `backend/routes/dispatchGoods.js`. Every route
//  answers 404 while `real_world_dispatch` is off for the person, and a paid mode 404 while `paid_goods` is off.
//

import Foundation

public enum DispatchGoodsEndpoints {
    private static func path(_ rest: String) -> String {
        "/api/dispatch/goods\(rest)"
    }

    /// `GET /goods/options` — modes, categories, conditions, limits. Route `backend/routes/dispatchGoods.js` (2C.9).
    public static func options() -> Endpoint {
        Endpoint(method: .get, path: path("/options"), cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /goods/items/draft-from-photos` — 1–3 photos to a suggestion; nothing is saved. Route
    /// `backend/routes/dispatchGoods.js` (2C.9).
    public static func draftFromPhotos(_ body: GoodsPhotoDraftBody) -> Endpoint {
        Endpoint(method: .post, path: path("/items/draft-from-photos"), body: body, timeout: 30)
    }

    /// `POST /goods/items` — the item, in `drafting`. Route `backend/routes/dispatchGoods.js` (2C.9).
    public static func createItem(_ body: GoodsItemBody) -> Endpoint {
        Endpoint(method: .post, path: path("/items"), body: body, timeout: 30)
    }

    /// `POST /goods/:id/publish { floor_cents? }` — open it to private matches. Route `backend/routes/dispatchGoods.js`.
    public static func publish(id: String, floorCents: Int?) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/publish"), body: GoodsFloorBody(floorCents: floorCents), timeout: 30)
    }

    /// `PUT /goods/:id/floor` — the standing price floor (the owner only ever reads it). Route
    /// `backend/routes/dispatchGoods.js`.
    public static func floor(id: String, cents: Int) -> Endpoint {
        Endpoint(method: .put, path: path("/\(id)/floor"), body: GoodsFloorBody(floorCents: cents))
    }

    /// `POST /goods/:id/unpublish` — take it down (open offers are told kindly). Route `backend/routes/dispatchGoods.js`.
    public static func unpublish(id: String) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/unpublish"), body: DispatchActBody())
    }

    /// `GET /goods/mine?side=offer|want&status=active|closed` — what the person owns, wants or has an offer on. Route
    /// `backend/routes/dispatchGoods.js`.
    public static func mine(side: String, status: String = "active") -> Endpoint {
        Endpoint(
            method: .get,
            path: path("/mine"),
            query: ["side": side, "status": status],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /goods/:id` — the item for the caller's role. Route `backend/routes/dispatchGoods.js`.
    public static func item(id: String) -> Endpoint {
        Endpoint(method: .get, path: path("/\(id)"), cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /goods/matches?want_id=` — matched items, or the watch offer. Route `backend/routes/dispatchGoods.js`.
    public static func matches(wantId: String) -> Endpoint {
        Endpoint(method: .get, path: path("/matches"), query: ["want_id": wantId], cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /goods/wants/:id/watch` — Demand Watch: a quiet heads-up when one comes up. Route
    /// `backend/routes/dispatchGoods.js`.
    /// `POST /goods/wants { prompt, home_id?, client_request_id }` → `201 { dispatch (the want), matches, watch_offer? }`.
    /// The words alone are enough. Route `backend/routes/dispatchGoods.js` (addendum `ta-goods` 2C.13).
    public static func want(_ body: GoodsWantBody) -> Endpoint {
        Endpoint(method: .post, path: path("/wants"), body: body)
    }

    public static func watch(wantId: String) -> Endpoint {
        Endpoint(method: .post, path: path("/wants/\(wantId)/watch"), body: DispatchActBody())
    }

    /// `DELETE /goods/wants/:id/watch`. Route `backend/routes/dispatchGoods.js`.
    public static func unwatch(wantId: String) -> Endpoint {
        Endpoint(method: .delete, path: path("/wants/\(wantId)/watch"))
    }

    /// `POST /goods/:id/questions` — answered from the item's own facts only. Route `backend/routes/dispatchGoods.js`.
    public static func ask(id: String, question: String) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/questions"), body: GoodsQuestionBody(question: question), timeout: 20)
    }

    /// `POST /goods/:id/offers { amount_cents?, window, client_request_id }`. Route `backend/routes/dispatchGoods.js`.
    public static func offer(id: String, body: GoodsOfferBody) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/offers"), body: body, timeout: 30)
    }

    /// `DELETE /goods/:id/offers/mine` — take the offer back (a hold is released). Route `backend/routes/dispatchGoods.js`.
    public static func withdraw(id: String) -> Endpoint {
        Endpoint(method: .delete, path: path("/\(id)/offers/mine"))
    }

    /// `POST /goods/:id/offers/:offerId/approve { terms_digest, access_instructions?, client_request_id }`. Route
    /// `backend/routes/dispatchGoods.js`.
    public static func approve(id: String, offerId: String, body: GoodsApproveBody) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/offers/\(offerId)/approve"), body: body, timeout: 30)
    }

    /// `POST /goods/:id/offers/:offerId/decline` — one tap, no reason. Route `backend/routes/dispatchGoods.js`.
    public static func decline(id: String, offerId: String) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/offers/\(offerId)/decline"), body: DispatchActBody())
    }

    /// `POST /goods/:id/pay { terms_digest, client_request_id }` — the card holds. Route `backend/routes/dispatchGoods.js`.
    public static func pay(id: String, body: DispatchReapproveBody) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/pay"), body: body, timeout: 40)
    }

    /// `POST /goods/:id/pay/confirm` — asks Stripe now when the webhook is late (2C.14). Route
    /// `backend/routes/dispatchGoods.js`.
    public static func payConfirm(id: String) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/pay/confirm"), body: DispatchActBody(), timeout: 40)
    }

    /// `POST /goods/:id/handoff { step, media_file_ids?, notes?, client_request_id }`. Route `backend/routes/dispatchGoods.js`.
    public static func handoff(id: String, body: GoodsHandoffBody) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/handoff"), body: body, timeout: 30)
    }

    /// `POST /goods/:id/cancel { relist?, client_request_id }`. Route `backend/routes/dispatchGoods.js`.
    public static func cancel(id: String, relist: Bool?) -> Endpoint {
        Endpoint(
            method: .post,
            path: path("/\(id)/cancel"),
            body: GoodsCancelBody(relist: relist, clientRequestId: UUID().uuidString.lowercased()),
            timeout: 40
        )
    }

    /// `POST /goods/:id/refund` — the owner, before payout. Route `backend/routes/dispatchGoods.js`.
    public static func refund(id: String) -> Endpoint {
        Endpoint(
            method: .post,
            path: path("/\(id)/refund"),
            body: GoodsCancelBody(clientRequestId: UUID().uuidString.lowercased()),
            timeout: 40
        )
    }

    /// `POST /goods/:id/attention { kind, notes? }` — "There's a problem": capture and payout frozen at once. Route
    /// `backend/routes/dispatchGoods.js`.
    public static func attention(id: String, kind: String) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/attention"), body: GoodsAttentionBody(kind: kind), timeout: 30)
    }

    /// `POST /goods/:id/pickup-run { window, drop_home_id, client_request_id }` — ask a verified helper to bring it.
    /// Route `backend/routes/dispatchGoods.js` (2C.8).
    public static func pickupRun(id: String, body: GoodsPickupRunBody) -> Endpoint {
        Endpoint(method: .post, path: path("/\(id)/pickup-run"), body: body, timeout: 30)
    }
}

// MARK: - Bodies

public struct GoodsPhotoDraftBody: Encodable, Sendable, Hashable {
    public let photoFileIds: [String]
    public var hint: String?
    public var homeId: String?

    private enum CodingKeys: String, CodingKey {
        case hint
        case photoFileIds = "photo_file_ids"
        case homeId = "home_id"
    }
}

/// A new item: what it is and the owner's terms.
public struct GoodsItemBody: Encodable, Sendable, Hashable {
    public struct Specs: Encodable, Sendable, Hashable {
        public var title: String
        public var category: String?
        public var condition: String?
        public var description: String?
        public var photoFileIds: [String]

        private enum CodingKeys: String, CodingKey {
            case title, category, condition, description
            case photoFileIds = "photo_file_ids"
        }
    }

    public struct Terms: Encodable, Sendable, Hashable {
        public var askCents: Int?
        public var rentDayCents: Int?
        public var depositCents: Int?
        public var maxDays: Int?
        public var allowRunner: Bool?
        public var accessKind: String?
        public var pickupWindows: [GoodsPickupWindowDTO]?

        private enum CodingKeys: String, CodingKey {
            case askCents = "ask_cents"
            case rentDayCents = "rent_day_cents"
            case depositCents = "deposit_cents"
            case maxDays = "max_days"
            case allowRunner = "allow_runner"
            case accessKind = "access_kind"
            case pickupWindows = "pickup_windows"
        }
    }

    public let routeMode: String
    public var homeId: String?
    public var itemSpecs: Specs
    public var terms: Terms
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case terms
        case routeMode = "route_mode"
        case homeId = "home_id"
        case itemSpecs = "item_specs"
        case clientRequestId = "client_request_id"
    }
}

public struct GoodsFloorBody: Encodable, Sendable, Hashable {
    public var floorCents: Int?

    private enum CodingKeys: String, CodingKey {
        case floorCents = "floor_cents"
    }
}

public struct GoodsQuestionBody: Encodable, Sendable, Hashable {
    public let question: String
}

public struct GoodsOfferBody: Encodable, Sendable, Hashable {
    public var amountCents: Int?
    public var window: DispatchWindowDTO
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case window
        case amountCents = "amount_cents"
        case clientRequestId = "client_request_id"
    }
}

public struct GoodsApproveBody: Encodable, Sendable, Hashable {
    public let termsDigest: String
    public var accessInstructions: String?
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case termsDigest = "terms_digest"
        case accessInstructions = "access_instructions"
        case clientRequestId = "client_request_id"
    }
}

/// `handed_off` (owner), `picked_up` and `returned` (the other person), `return_confirmed` (owner).
public struct GoodsHandoffBody: Encodable, Sendable, Hashable {
    public let step: String
    public var mediaFileIds: [String]?
    public var notes: String?
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case step, notes
        case mediaFileIds = "media_file_ids"
        case clientRequestId = "client_request_id"
    }
}

public struct GoodsCancelBody: Encodable, Sendable, Hashable {
    public var relist: Bool?
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case relist
        case clientRequestId = "client_request_id"
    }
}

public struct GoodsAttentionBody: Encodable, Sendable, Hashable {
    /// `not_as_described`, `no_show`, `damaged`, `not_returned`, `other`.
    public let kind: String
}

public struct GoodsPickupRunBody: Encodable, Sendable, Hashable {
    public let window: DispatchWindowDTO
    public var dropHomeId: String?
    public let clientRequestId: String

    private enum CodingKeys: String, CodingKey {
        case window
        case dropHomeId = "drop_home_id"
        case clientRequestId = "client_request_id"
    }
}
