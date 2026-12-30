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
    /// `owner`: asked again right before it leaves; it throws where somebody else is signed in.
    static func moveDelivery(
        businessId: String,
        orderId: String,
        body: OrderDeliveryStepBody,
        owner: (@MainActor @Sendable () throws -> Void)? = nil
    ) -> Endpoint {
        Endpoint(method: .post, path: "\(order(businessId, orderId))/delivery", body: body, dispatchGuard: owner)
    }

    /// `GET …/orders/:orderId` (`orders.manage`) — one order as it stands, for a photo that waited: with its own person's sign-in or not at
    /// all. Route `backend/routes/businessOrders.js` (businessRouter).
    static func orderOfPhoto(
        businessId: String,
        orderId: String,
        owner: @escaping @MainActor @Sendable () throws -> Void
    ) -> Endpoint {
        Endpoint(method: .get, path: order(businessId, orderId), dispatchGuard: owner)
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

    /// `GET …/orders/:orderId/delivery-photo` (`orders.manage`) — the photo it was left at the door with. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    static func deliveryPhoto(businessId: String, orderId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: deliveryPhotoPath(businessId: businessId, orderId: orderId),
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// Where the photo goes, too (`MultipartUploader+DeliveryPhoto`).
    static func deliveryPhotoPath(businessId: String, orderId: String) -> String {
        "\(order(businessId, orderId))/delivery-photo"
    }

    /// `GET /api/orders/:orderId/delivery-photo` — the same for its buyer, once it is delivered, with where it was taken. Route
    /// `backend/routes/businessOrders.js` (buyerRouter).
    static func ownDeliveryPhoto(orderId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/orders/\(Endpoint.pathSegment(orderId))/delivery-photo",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `GET …/orders/:orderId/delivery-seal` (`orders.manage`) — what was packed, its seal and what was reported missing. Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    static func deliverySeal(businessId: String, orderId: String) -> Endpoint {
        Endpoint(method: .get, path: deliverySealPath(businessId: businessId, orderId: orderId), cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// Where the photo of what was packed goes, too.
    static func deliverySealPath(businessId: String, orderId: String) -> String {
        "\(order(businessId, orderId))/delivery-seal"
    }

    /// `GET /api/orders/:orderId/delivery-seal` — the same for its buyer, once it is delivered. Route `backend/routes/businessOrders.js`
    /// (buyerRouter).
    static func ownDeliverySeal(orderId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/orders/\(Endpoint.pathSegment(orderId))/delivery-seal",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST …/orders/:orderId/left-out` (`orders.manage` and `finance.manage`). Route `backend/routes/businessOrders.js`
    /// (businessRouter).
    static func leaveOut(businessId: String, orderId: String, body: OrderLeftOutBody) -> Endpoint {
        Endpoint(method: .post, path: "\(order(businessId, orderId))/left-out", body: body, timeout: 40)
    }
}
