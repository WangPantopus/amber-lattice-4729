//
//  StorefrontEndpoints+Returns.swift
//  Pantopus
//
//  Sending something back: the buyer's calls, the shop's answers, and the shop's setting. The settings are read with the other
//  ordering settings (`settings(businessId:)`). Routes `backend/routes/businessOrders.js`.
//

import Foundation

extension StorefrontEndpoints {
    private static func returnPath(orderId: String) -> String {
        "/api/orders/\(Endpoint.pathSegment(orderId))/return"
    }

    /// The photo's upload goes here too (`MultipartUploader.uploadReturnPhoto`).
    static func shopReturnPath(businessId: String, orderId: String) -> String {
        "/api/businesses/\(Endpoint.pathSegment(businessId))/orders/\(Endpoint.pathSegment(orderId))/return"
    }

    /// `POST /api/orders/:orderId/return` — asks to send something back. The same asking again is answered as the first was.
    static func askReturn(orderId: String, body: ReturnAskBody) -> Endpoint {
        Endpoint(method: .post, path: returnPath(orderId: orderId), body: body)
    }

    /// `POST /api/orders/:orderId/return/sent` — "I sent it", or the number put right.
    static func returnSent(orderId: String, body: ReturnSentBody) -> Endpoint {
        Endpoint(method: .post, path: "\(returnPath(orderId: orderId))/sent", body: body)
    }

    /// `DELETE /api/orders/:orderId/return` — "I'm keeping it".
    static func keepReturn(orderId: String) -> Endpoint {
        Endpoint(method: .delete, path: returnPath(orderId: orderId))
    }

    /// `GET /api/orders/:orderId/return/photo`.
    static func ownReturnPhoto(orderId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(returnPath(orderId: orderId))/photo", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/orders/:orderId/return/answer` (`finance.manage`).
    static func answerReturn(businessId: String, orderId: String, body: ReturnAnswerBody) -> Endpoint {
        Endpoint(method: .post, path: "\(shopReturnPath(businessId: businessId, orderId: orderId))/answer", body: body)
    }

    /// `POST …/orders/:orderId/return/came-back` — the shop has it and refunds.
    static func returnCameBack(businessId: String, orderId: String, body: ReturnCameBackBody) -> Endpoint {
        Endpoint(method: .post, path: "\(shopReturnPath(businessId: businessId, orderId: orderId))/came-back", body: body)
    }

    /// `GET …/orders/:orderId/return/photo`.
    static func shopReturnPhoto(businessId: String, orderId: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(shopReturnPath(businessId: businessId, orderId: orderId))/photo",
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `PATCH /api/businesses/:businessId/commerce-settings` with `{ returns }` (`finance.manage`).
    static func updateReturns(businessId: String, patch: ReturnSettingsPatch) -> Endpoint {
        Endpoint(method: .patch, path: "/api/businesses/\(Endpoint.pathSegment(businessId))/commerce-settings", body: patch)
    }

    /// `POST /api/businesses/:businessId/catalog/items/returnable` — which items can be returned.
    static func chooseReturnable(businessId: String, change: ReturnableChange) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(Endpoint.pathSegment(businessId))/catalog/items/returnable", body: change)
    }
}
