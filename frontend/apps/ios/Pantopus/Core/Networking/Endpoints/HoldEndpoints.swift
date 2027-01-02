//
//  HoldEndpoints.swift
//  Pantopus
//
//  "Reserve one match for me" and one automatic hold (`docs/product/deal-agent/09-commitment-contract.md`, section 10). Behind
//  `deal_auto_hold`: for everybody who isn't on its list each of these answers 404.
//

import Foundation

public extension DealEndpoints {
    /// `GET /api/ai/deals/:id/hold-permission`: both sheets, in the server's words. Never from a cache: nothing in it is chosen yet.
    static func holdPermission(dealId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/deals/\(dealId)/hold-permission", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/hold-permission/preview`: the exact words for what they chose. Nothing is allowed by it.
    static func holdPermissionWords(dealId: String, body: HoldPermissionBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/deals/\(dealId)/hold-permission/preview", body: body)
    }

    /// `POST …/hold-permission`: their yes, with a proof that is good once.
    static func allowHold(dealId: String, body: HoldPermissionBody, stepUpToken: String) -> Endpoint {
        var endpoint = Endpoint(
            method: .post,
            path: "/api/ai/deals/\(dealId)/hold-permission",
            body: body,
            headers: [APIClient.stepUpHeader: stepUpToken]
        )
        endpoint.asksForProofAgain = false
        return endpoint
    }

    /// `DELETE …/hold-permission`: taken back at once, also while the bank is being asked.
    static func takeBackHold(dealId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/ai/deals/\(dealId)/hold-permission")
    }

    /// `GET …/hold-permission/hours`: the hours they have. 404 where nothing is allowed.
    static func holdHours(dealId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/deals/\(dealId)/hold-permission/hours", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST …/hold-permission/hours/preview`: the exact words for other hours. Nothing is changed by it.
    static func holdHoursWords(dealId: String, body: HoldHoursBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/ai/deals/\(dealId)/hold-permission/hours/preview", body: body)
    }

    /// `POST …/hold-permission/hours`: their yes to other hours, with a proof of its own.
    static func changeHoldHours(dealId: String, body: HoldHoursBody, stepUpToken: String) -> Endpoint {
        var endpoint = Endpoint(
            method: .post,
            path: "/api/ai/deals/\(dealId)/hold-permission/hours",
            body: body,
            headers: [APIClient.stepUpHeader: stepUpToken]
        )
        endpoint.asksForProofAgain = false
        return endpoint
    }

    /// `GET /api/ai/hold-receipts/:id`: "See permission and receipt", for the buyer or the poster alone.
    /// `offerId`: a listing's offer, or a bid.
    static func holdReceipt(offerId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/ai/hold-receipts/\(offerId)", cachePolicy: .reloadIgnoringLocalCacheData)
    }
}
