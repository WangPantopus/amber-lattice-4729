//
//  StorefrontEndpoints+Delivery.swift
//  Pantopus
//
//  An order the shop brings, after it was placed. The address goes in a body or an answer, never in a path or a query.
//

import Foundation

extension StorefrontEndpoints {
    private static func order(_ businessId: String, _ orderId: String) -> String {
        "/api/businesses/\(Endpoint.pathSegment(businessId))/orders/\(Endpoint.pathSegment(orderId))"
    }

    /// `GET /api/orders/:orderId/address` — where the buyer's own order goes, while it is kept. Route
    /// `backend/routes/businessOrders.js` (buyerRouter).
    static func orderAddress(orderId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/orders/\(Endpoint.pathSegment(orderId))/address",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `PUT /api/orders/:orderId/address` — puts it right while it isn't on its way. Route `backend/routes/businessOrders.js`
    /// (buyerRouter).
    static func changeOrderAddress(orderId: String, to address: OrderAddressDTO) -> Endpoint {
        Endpoint(method: .put, path: "/api/orders/\(Endpoint.pathSegment(orderId))/address", body: address)
    }

    /// `POST …/orders/:orderId/delivery { step, seen, by?, why?, how? }` (`orders.manage`). Route `backend/routes/businessOrders.js`
    /// (businessRouter).
    static func moveDelivery(businessId: String, orderId: String, body: OrderDeliveryStepBody) -> Endpoint {
        Endpoint(method: .post, path: "\(order(businessId, orderId))/delivery", body: body)
    }

    /// `GET /api/businesses/:businessId/delivery-people` (`orders.manage`). Route `backend/routes/businessOrders.js` (businessRouter).
    static func deliveryPeople(businessId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/businesses/\(Endpoint.pathSegment(businessId))/delivery-people",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST …/orders/:orderId/address` (`orders.manage`) — where it goes, while it is being brought; the server writes down who
    /// looked. Route `backend/routes/businessOrders.js` (businessRouter).
    static func showOrderAddress(businessId: String, orderId: String) -> Endpoint {
        Endpoint(method: .post, path: "\(order(businessId, orderId))/address")
    }

    /// `POST …/orders/:orderId/left-out` (`orders.manage` and `finance.manage`). Route `backend/routes/businessOrders.js`
    /// (businessRouter).
    static func leaveOut(businessId: String, orderId: String, body: OrderLeftOutBody) -> Endpoint {
        Endpoint(method: .post, path: "\(order(businessId, orderId))/left-out", body: body, timeout: 40)
    }
}
