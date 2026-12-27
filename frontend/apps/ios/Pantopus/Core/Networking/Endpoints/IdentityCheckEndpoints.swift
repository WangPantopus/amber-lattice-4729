//
//  IdentityCheckEndpoints.swift
//  Pantopus
//
//  A person's own identity check (`docs/product/deal-agent/21-hiring-hold-contract.md`), without a home's claim: Stripe's page for a photo
//  of the ID and a selfie.
//

import Foundation

enum IdentityCheckEndpoints {
    /// `POST /api/identity-check`. `503 IDENTITY_CHECK_UNAVAILABLE`, `429 IDENTITY_CHECK_LIMIT`.
    static func start(back: IdentityCheckBack?) -> Endpoint {
        Endpoint(method: .post, path: "/api/identity-check", body: IdentityCheckBody(back: back))
    }

    /// `GET /api/identity-check`: where it stands, read from Stripe again.
    static let status = Endpoint(method: .get, path: "/api/identity-check", cachePolicy: .reloadIgnoringLocalAndRemoteCacheData)
}
