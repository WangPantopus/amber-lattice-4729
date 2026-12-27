//
//  OrderHelpEndpoints.swift
//  Pantopus
//
//  "Something was wrong" with an order, and the shop's no (contract 14, sections 7 and 8). None of these moves money: a
//  refund is still `StorefrontEndpoints.refund`.
//

import Foundation

public enum OrderHelpEndpoints {
    /// `POST /api/orders/:orderId/help` — asks for the money back, or only tells the shop. The same request again is
    /// answered as the first was. Route `backend/routes/businessOrders.js` (buyerRouter).
    public static func send(orderId: String, body: OrderHelpBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/orders/\(Endpoint.pathSegment(orderId))/help", body: body)
    }

    /// `DELETE /api/orders/:orderId/help` — takes the request back, until the shop has answered. Route
    /// `backend/routes/businessOrders.js` (buyerRouter).
    public static func takeBack(orderId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/orders/\(Endpoint.pathSegment(orderId))/help")
    }

    /// `POST /api/businesses/:businessId/orders/:orderId/refund-ask/decline` — "We can't refund this". Route
    /// `backend/routes/businessOrders.js` (businessRouter).
    public static func decline(businessId: String, orderId: String, note: String?) -> Endpoint {
        Endpoint(
            method: .post,
            path: "/api/businesses/\(Endpoint.pathSegment(businessId))/orders/\(Endpoint.pathSegment(orderId))/refund-ask/decline",
            body: OrderRefundDeclineBody(note: note)
        )
    }

    /// `POST /api/support/feedback` — a letter to the Pantopus team. Route `backend/routes/supportFeedback.js`.
    public static func writeToPantopus(_ message: String) -> Endpoint {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        return Endpoint(method: .post, path: "/api/support/feedback", body: SupportLetterBody(message: message, appVersion: version))
    }
}
