//
//  GuestClaimEndpoints.swift
//  Pantopus
//
//  Saving something paid for without an account to the account of whoever holds its claim link
//  (`backend/routes` guest checkout, PA-05). The token goes in the body only, never in a URL or a log.
//

import Foundation

public enum GuestClaimEndpoints {
    /// `POST /api/public/guest-claim/preview { claim_token }` — what it is, before it is saved. No session needed.
    /// Route `backend/routes/public.js:64`.
    public static func preview(token: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/public/guest-claim/preview", body: ["claim_token": token])
    }

    /// `POST /api/public/guest-claim { claim_token }` — saves it to the signed-in account. Again by the same person
    /// answers the same. Route `backend/routes/public.js:65`.
    public static func claim(token: String) -> Endpoint {
        Endpoint(method: .post, path: "/api/public/guest-claim", body: ["claim_token": token])
    }
}
