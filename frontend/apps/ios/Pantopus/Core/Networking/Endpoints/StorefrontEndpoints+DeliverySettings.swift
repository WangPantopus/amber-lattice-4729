//
//  StorefrontEndpoints+DeliverySettings.swift
//  Pantopus
//
//  A shop's own delivery, as its team sets it. Read with the other ordering settings (`settings(businessId:)`).
//

import Foundation

extension StorefrontEndpoints {
    private static func shop(_ businessId: String) -> String {
        "/api/businesses/\(Endpoint.pathSegment(businessId))"
    }

    /// `PATCH /api/businesses/:businessId/commerce-settings` with `{ delivery }` (`catalog.manage`; what it costs and whether it
    /// is on need `finance.manage` too). Route `backend/routes/businessOrders.js` (businessRouter).
    static func updateDelivery(businessId: String, patch: DeliverySettingsPatch) -> Endpoint {
        Endpoint(method: .patch, path: "\(shop(businessId))/commerce-settings", body: patch)
    }

    /// `GET /api/businesses/:businessId/commerce-settings/delivery-example?fee_cents=&free_from_cents=&min_order_cents=&with_offer=`
    /// (or `shipping-example`, which has no smallest order) — what one example order would cost with amounts that aren't saved
    /// yet. Writes nothing. Route `backend/routes/businessOrders.js` (businessRouter).
    static func deliveryExample(businessId: String, ask: DeliveryExampleAsk) -> Endpoint {
        var query = [
            "fee_cents": String(ask.feeCents),
            "free_from_cents": ask.freeFrom.queryValue,
            "with_offer": ask.withOffer ? "1" : "0"
        ]
        if !ask.isShipping { query["min_order_cents"] = ask.minOrder.queryValue }
        return Endpoint(
            method: .get,
            path: "\(shop(businessId))/commerce-settings/\(ask.isShipping ? "shipping" : "delivery")-example",
            query: query,
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/businesses/:businessId/catalog/items/brought` (`catalog.edit`) — which items the shop brings itself. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    static func chooseBrought(businessId: String, change: BroughtItemsChange) -> Endpoint {
        Endpoint(method: .post, path: "\(shop(businessId))/catalog/items/brought", body: change)
    }
}

/// The amounts an example order is worked out with, as they stand on the screen.
struct DeliveryExampleAsk: Hashable {
    let feeCents: Int
    let freeFrom: DeliveryLimit
    let minOrder: DeliveryLimit
    var withOffer = true
    var isShipping = false
}
