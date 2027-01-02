//
//  SchedulingEndpoints+WalkInLine.swift
//  Pantopus
//
//  The walk-in line of a shop, for whoever manages its bookings. Every change answers the whole line. 404: this server has none.
//

import Foundation

extension SchedulingEndpoints {
    /// `GET /walk-in-line`. Without a place, the business's main one.
    static func walkInLine(owner: SchedulingOwner, placeId: String?) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(owner.pathPrefix)/walk-in-line",
            query: owner.query(merging: placeId.map { ["location_id": $0] } ?? [:])
        )
    }

    /// `POST /walk-in-line`: somebody who came in, at the end of the line.
    static func addToLine(owner: SchedulingOwner, _ request: AddToLineRequest) -> Endpoint {
        lineChange(.post, owner, "", request)
    }

    /// `POST /walk-in-line/:id/call`: books them from the next full minute, with whoever is free.
    static func callFromLine(owner: SchedulingOwner, id: String) -> Endpoint {
        lineChange(.post, owner, "/\(id)/call", NoLineFields())
    }

    /// `POST /walk-in-line/:id/skip`: behind the next person.
    static func skipInLine(owner: SchedulingOwner, id: String, _ request: SkipInLineRequest) -> Endpoint {
        lineChange(.post, owner, "/\(id)/skip", request)
    }

    /// `POST /walk-in-line/:id/remove`: off the line.
    static func removeFromLine(owner: SchedulingOwner, id: String) -> Endpoint {
        lineChange(.post, owner, "/\(id)/remove", NoLineFields())
    }

    /// `PUT /walk-in-line/settings`.
    static func setLine(owner: SchedulingOwner, _ request: LineSettingsRequest) -> Endpoint {
        lineChange(.put, owner, "/settings", request)
    }

    private static func lineChange(
        _ method: Endpoint.Method,
        _ owner: SchedulingOwner,
        _ path: String,
        _ request: some Encodable & Sendable
    ) -> Endpoint {
        Endpoint(
            method: method,
            path: "\(owner.pathPrefix)/walk-in-line\(path)",
            query: owner.queryItems,
            body: OwnerScopedBody(owner: owner, payload: request)
        )
    }
}
