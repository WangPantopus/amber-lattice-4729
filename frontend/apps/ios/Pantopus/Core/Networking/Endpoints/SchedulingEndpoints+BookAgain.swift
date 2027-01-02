//
//  SchedulingEndpoints+BookAgain.swift
//  Pantopus
//
//  A business books someone in again.
//

import Foundation

extension SchedulingEndpoints {
    /// `POST /bookings/rebook-account`: whose Pantopus account the booking would keep as the form stands. Books nothing.
    static func rebookAccount(owner: SchedulingOwner, _ request: RebookAccountRequest) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(owner.pathPrefix)/bookings/rebook-account",
            query: owner.queryItems,
            body: OwnerScopedBody(owner: owner, payload: request)
        )
    }

    /// `POST /bookings`, with the earlier booking this one is made from, so that its customer's account comes with it.
    static func bookAgain(owner: SchedulingOwner, _ request: BookAgainRequest) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(owner.pathPrefix)/bookings",
            query: owner.queryItems,
            body: OwnerScopedBody(owner: owner, payload: request)
        )
    }
}
