//
//  StorefrontEndpoints+Shipping.swift
//  Pantopus
//
//  A shop's shipping, as its team sets it, and an order that is shipped after it was placed. The settings are read with the
//  other ordering settings (`settings(businessId:)`), and the example with delivery's (`deliveryExample`).
//

import Foundation

extension StorefrontEndpoints {
    private static func shipper(_ businessId: String) -> String {
        "/api/businesses/\(Endpoint.pathSegment(businessId))"
    }

    /// `PATCH /api/businesses/:businessId/commerce-settings` with `{ shipping }` (`catalog.manage`; what it costs and whether it
    /// is on need `finance.manage` too). Route `backend/routes/businessOrders.js` (businessRouter).
    static func updateShipping(businessId: String, patch: ShippingSettingsPatch) -> Endpoint {
        Endpoint(method: .patch, path: "\(shipper(businessId))/commerce-settings", body: patch)
    }

    /// `POST /api/businesses/:businessId/catalog/items/shipped` (`catalog.edit`) — which items the shop ships. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    static func chooseShipped(businessId: String, change: BroughtItemsChange) -> Endpoint {
        Endpoint(method: .post, path: "\(shipper(businessId))/catalog/items/shipped", body: change)
    }

    /// `PATCH /api/businesses/:businessId/catalog/items/:itemId/big-item` (`catalog.edit` and `finance.manage`). Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    static func setBigItem(businessId: String, itemId: String, change: BigItemChange) -> Endpoint {
        Endpoint(
            method: .patch,
            path: "\(shipper(businessId))/catalog/items/\(Endpoint.pathSegment(itemId))/big-item",
            body: change
        )
    }

    /// `POST …/orders/:orderId/shipping { step, seen, carrier?, number?, why? }` (`orders.manage`). Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    static func moveShipping(businessId: String, orderId: String, body: OrderShippingStepBody) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(shipper(businessId))/orders/\(Endpoint.pathSegment(orderId))/shipping",
            body: body
        )
    }

    /// `POST /api/orders/:orderId/arrived` — the buyer says their parcel came; the shop's payout starts to count. Route
    /// `backend/routes/businessOrders.js` (buyerRouter).
    static func orderArrived(orderId: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/orders/\(Endpoint.pathSegment(orderId))/arrived")
    }
}
