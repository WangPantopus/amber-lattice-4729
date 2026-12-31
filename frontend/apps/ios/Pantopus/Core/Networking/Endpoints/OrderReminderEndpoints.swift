//
//  OrderReminderEndpoints.swift
//  Pantopus
//
//  "Remind me to order this again" (docs/product/order-again-reminder/api.md). A reminder orders nothing and touches no
//  card. Route `backend/routes/businessOrders.js` (buyerRouter).
//

import Foundation

public enum OrderReminderEndpoints {
    private struct SkipBody: Encodable {
        let nextOn: String

        enum CodingKeys: String, CodingKey {
            case nextOn = "next_on"
        }
    }

    private static func path(_ orderId: String) -> String {
        "/api/orders/\(Endpoint.pathSegment(orderId))/reorder-reminder"
    }

    /// `GET /api/orders/:orderId/reorder-reminder`.
    public static func read(orderId: String) -> Endpoint {
        Endpoint(method: .get, path: path(orderId), cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/orders/:orderId/reorder-reminder` — sets it, or changes it. The same choice sent again changes nothing.
    public static func set(orderId: String, choice: OrderReminderChoice) -> Endpoint {
        Endpoint(method: .post, path: path(orderId), body: choice)
    }

    /// `POST …/skip` — leaves out the date the person sees. Sent twice it skips one date.
    public static func skip(orderId: String, nextOn: String) -> Endpoint {
        Endpoint(method: .post, path: path(orderId) + "/skip", body: SkipBody(nextOn: nextOn))
    }

    /// `POST …/pause`.
    public static func pause(orderId: String) -> Endpoint {
        Endpoint(method: .post, path: path(orderId) + "/pause")
    }

    /// `POST …/resume`.
    public static func resume(orderId: String) -> Endpoint {
        Endpoint(method: .post, path: path(orderId) + "/resume")
    }

    /// `DELETE …` — ends it. Ending one that is over is no refusal.
    public static func end(orderId: String) -> Endpoint {
        Endpoint(method: .delete, path: path(orderId))
    }

    /// `GET /api/orders/reorder-reminders`.
    public static var list: Endpoint {
        Endpoint(method: .get, path: "/api/orders/reorder-reminders", cachePolicy: .reloadIgnoringLocalCacheData)
    }
}
