//
//  StorefrontEndpoints.swift
//  Pantopus
//
//  Ordering from a business's storefront, and running its orders (Wave D, wire contract §5). Send them through
//  `StorefrontAPI.send`, which keeps the code of every refusal.
//

import Foundation

public enum StorefrontEndpoints {
    // MARK: - The buyer

    /// `POST /api/businesses/:businessId/orders/preview` — the bag as the server prices it now; nothing is saved.
    /// Route `backend/routes/businessOrders.js` (businessRouter).
    public static func preview(businessId: String, body: StorefrontOrderBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/orders/preview", body: body)
    }

    /// `POST /api/businesses/:businessId/orders` — places it. The same `client_request_id` again answers the same
    /// order. Route `backend/routes/businessOrders.js` (businessRouter).
    public static func placeOrder(businessId: String, body: StorefrontOrderBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/orders", body: body, timeout: 40)
    }

    /// `GET /api/businesses/:businessId/pickup-slots?location_id=&prep_minutes=&items=` — the times an order for later can be
    /// picked up, as many days ahead as the business takes them; with `prepMinutes`, only those that leave so long to make it.
    /// `items`: what is in the bag, where one of them is a batch with a pickup window of its own.
    /// Route `backend/routes/businessOrders.js` (businessRouter).
    public static func pickupSlots(
        businessId: String,
        locationId: String?,
        prepMinutes: Int? = nil,
        items: [String] = []
    ) -> Endpoint {
        var query: [String: String] = [:]
        if let locationId { query["location_id"] = locationId }
        if let prepMinutes { query["prep_minutes"] = String(prepMinutes) }
        if !items.isEmpty { query["items"] = items.joined(separator: ",") }
        return Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/pickup-slots",
            query: query,
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/orders/mine` — the signed-in person's orders, newest first. `status` is `active`, `past` or `all`.
    /// Route `backend/routes/businessOrders.js` (buyerRouter).
    public static func myOrders(status: String, cursor: String? = nil) -> Endpoint {
        var query = ["status": status]
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: "/api/orders/mine", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/orders/:orderId`. Route `backend/routes/businessOrders.js` (buyerRouter).
    public static func order(id: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/orders/\(Endpoint.pathSegment(id))", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/orders/:orderId/confirm-auth` — the card sheet finished: the server asks Stripe whether the card is
    /// held. Route `backend/routes/businessOrders.js` (buyerRouter).
    public static func confirmCard(orderId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/orders/\(orderId)/confirm-auth")
    }

    /// `POST /api/orders/:orderId/cancel` — before the business accepts. Lets go of the card, the stock and the
    /// coupon. Route `backend/routes/businessOrders.js` (buyerRouter).
    public static func cancel(orderId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/orders/\(orderId)/cancel")
    }

    /// `POST /api/orders/:orderId/pickup-code` — a new pickup code; the one before stops working. Route
    /// `backend/routes/businessOrders.js` (buyerRouter).
    public static func newPickupCode(orderId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/orders/\(orderId)/pickup-code")
    }

    /// `POST /api/orders/:orderId/here` — at the car, once the order is ready; what the shop should look for goes along. Route
    /// `backend/routes/businessOrders.js` (buyerRouter).
    static func sayHere(orderId: String, word: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/orders/\(orderId)/here", body: CarSideWordBody(word: word))
    }

    /// `POST /api/orders/:orderId/not-here` — tapped too early. Route `backend/routes/businessOrders.js` (buyerRouter).
    public static func takeBackHere(orderId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/orders/\(orderId)/not-here")
    }

    /// `GET /api/me/coupons?business_id=&usable=1` — the coupons the person or their home saved from this business
    /// that can be used now. Route `backend/routes/savedCoupons.js`.
    public static func usableCoupons(businessId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/me/coupons",
            query: ["business_id": businessId, "usable": "1"],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    // MARK: - The business's queue (`orders.manage`)

    private static func queue(_ businessId: String) -> String {
        "/api/businesses/\(businessId)/orders"
    }

    /// `GET /api/businesses/:businessId/orders?status=` — `active` (everything still open, oldest first) or
    /// `completed` (newest first), with the tabs' counts and the shop's settings. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    public static func businessOrders(businessId: String, status: String, cursor: String? = nil, limit: Int = 100) -> Endpoint {
        var query = ["status": status, "limit": String(limit)]
        if let cursor { query["cursor"] = cursor }
        return Endpoint(method: .get, path: queue(businessId), query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/businesses/:businessId/orders/:orderId`. Route `backend/routes/businessOrders.js` (businessRouter).
    public static func businessOrder(businessId: String, orderId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(queue(businessId))/\(Endpoint.pathSegment(orderId))",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET /api/businesses/:businessId/pickup-day?day=` — one pickup day counted; without a day, the latest with
    /// pickups. Route `backend/routes/businessOrders.js` (businessRouter).
    public static func pickupDay(businessId: String, day: String?) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/pickup-day",
            query: day.map { ["day": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST …/orders/:orderId/accept { prep_minutes }` — a card order is charged here. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    public static func accept(businessId: String, orderId: String, prepMinutes: Int?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(queue(businessId))/\(orderId)/accept",
            body: BusinessOrderAcceptBody(prepMinutes: prepMinutes),
            timeout: 40
        )
    }

    /// `POST …/orders/:orderId/status { status }`. Route `backend/routes/businessOrders.js` (businessRouter).
    public static func move(businessId: String, orderId: String, to status: BusinessOrderStatusBody.Status) -> Endpoint {
        Endpoint(method: .post, path: "\(queue(businessId))/\(orderId)/status", body: BusinessOrderStatusBody(status: status))
    }

    /// `POST …/orders/:orderId/hand-over { code }` — the four digits the customer says. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    public static func handOver(businessId: String, orderId: String, code: String) -> Endpoint {
        Endpoint(method: .post, path: "\(queue(businessId))/\(orderId)/hand-over", body: BusinessOrderHandOverBody(code: code))
    }

    /// `POST …/orders/:orderId/counter-payment { paid }` — money taken at the counter, or taken off again; the same twice
    /// is once. Route `backend/routes/businessOrders.js` (businessRouter).
    public static func counterPayment(businessId: String, orderId: String, paid: Bool) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(queue(businessId))/\(orderId)/counter-payment",
            body: BusinessOrderCounterPaymentBody(paid: paid)
        )
    }

    /// `POST …/orders/:orderId/decline { reason, note }` — also calls off one already accepted. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    public static func decline(businessId: String, orderId: String, body: BusinessOrderDeclineBody) -> Endpoint {
        Endpoint(method: .post, path: "\(queue(businessId))/\(orderId)/decline", body: body, timeout: 40)
    }

    /// `POST …/orders/:orderId/refund` (`finance.manage`) — the same `client_request_id` is the same refund. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    public static func refund(businessId: String, orderId: String, body: BusinessOrderRefundBody) -> Endpoint {
        Endpoint(method: .post, path: "\(queue(businessId))/\(orderId)/refund", body: body, timeout: 40)
    }

    /// `PATCH /api/businesses/:businessId/catalog/items/:itemId/stock` (`orders.manage` or `catalog.edit`) — sold out,
    /// or back in stock; with `option`, only that size or extra, and with `count` how many of that size there are now
    /// (`seen`: how many it showed). Route `backend/routes/businessOrders.js` (businessRouter).
    public static func setInStock(
        businessId: String,
        itemId: String,
        inStock: Bool,
        option: CatalogItemStockBody.Option? = nil,
        count: Int? = nil,
        seen: Int? = nil
    ) -> Endpoint {
        Endpoint(
            method: .patch,
            path: "/api/businesses/\(businessId)/catalog/items/\(itemId)/stock",
            body: CatalogItemStockBody(inStock: inStock, option: option, stockQuantity: count, seenQuantity: seen)
        )
    }

    /// The same route with a number: how many there are, only if the count is still what they saw.
    public static func keepCount(businessId: String, itemId: String, count: Int, seen: Int) -> Endpoint {
        Endpoint(
            method: .patch,
            path: "/api/businesses/\(businessId)/catalog/items/\(itemId)/stock",
            body: CatalogItemStockBody(inStock: count > 0, stockQuantity: count, seenQuantity: seen)
        )
    }

    /// `GET`, `POST` and `DELETE …/catalog/items/:itemId/batch` (`catalog.edit`): how an item's batch stands; offering, changing or
    /// looking at one; and stopping it, or with `ordinary` selling the item without a batch again. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    public static func batch(businessId: String, itemId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/catalog/items/\(itemId)/batch",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    public static func offerBatch(businessId: String, itemId: String, body: ItemBatchBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/catalog/items/\(itemId)/batch", body: body)
    }

    public static func stopBatch(businessId: String, itemId: String, ordinary: Bool) -> Endpoint {
        Endpoint(
            method: .delete,
            path: "/api/businesses/\(businessId)/catalog/items/\(itemId)/batch",
            query: ordinary ? ["ordinary": "1"] : [:]
        )
    }

    /// `POST /api/businesses/:businessId/catalog/items/orderable` (`catalog.edit`) — let people order these items, at most
    /// 500 at once. Route `backend/routes/businessOrders.js` (businessRouter).
    public static func makeOrderable(businessId: String, itemIds: [String]) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(businessId)/catalog/items/orderable",
            body: ["item_ids": itemIds]
        )
    }

    /// `GET /api/businesses/:businessId/commerce-settings`. Route `backend/routes/businessOrders.js` (businessRouter).
    public static func settings(businessId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/commerce-settings",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `PATCH /api/businesses/:businessId/commerce-settings` — a body with only the pause needs just `orders.manage`.
    /// Route `backend/routes/businessOrders.js` (businessRouter).
    public static func updateSettings(businessId: String, patch: CommerceSettingsPatch) -> Endpoint {
        Endpoint(method: .patch, path: "/api/businesses/\(businessId)/commerce-settings", body: patch)
    }

    // MARK: - Finding items

    /// `GET /api/businesses/items/search?q=&lat=&lon=&radius_miles=&page=&page_size=&shops=` (at most 50 a page). With
    /// `shops`, where little is found, also a few shops of the business map. Route `backend/routes/businessItemSearch.js`.
    public static func searchItems(
        q: String,
        latitude: Double?,
        longitude: Double?,
        radiusMiles: Double?,
        page: Int = 1,
        pageSize: Int = 20,
        shops: Bool = false
    ) -> Endpoint {
        var query = ["q": q, "page": String(page), "page_size": String(pageSize)]
        if let latitude, let longitude {
            query["lat"] = String(format: "%.5f", latitude)
            query["lon"] = String(format: "%.5f", longitude)
        }
        if let radiusMiles { query["radius_miles"] = String(format: "%.1f", min(max(radiusMiles, 0.5), 30)) }
        if shops { query["shops"] = "1" }
        return Endpoint(method: .get, path: "/api/businesses/items/search", query: query)
    }

    /// `GET /api/businesses/:businessId/items/:itemId/elsewhere?location_id=` — something like a thing that can't be
    /// ordered at its shop now, at one other shop near it. Signed in or out. Route `backend/routes/businessItemSearch.js`.
    public static func itemElsewhere(businessId: String, itemId: String, locationId: String?) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(businessId)/items/\(itemId)/elsewhere",
            query: locationId.map { ["location_id": $0] } ?? [:]
        )
    }

    /// `GET /api/marketplace/saved-searches?shops=1` — "Watch for this": the person's watches for what shops sell, which the
    /// list of saved item searches leaves out. Route `backend/routes/marketplace.js`.
    public static func itemWatches() -> Endpoint {
        Endpoint(method: .get, path: "/api/marketplace/saved-searches", query: ["shops": "1"])
    }
}
