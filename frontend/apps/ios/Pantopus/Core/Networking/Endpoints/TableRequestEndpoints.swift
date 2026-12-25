//
//  TableRequestEndpoints.swift
//  Pantopus
//
//  Asking a café for a table, and the café's answers (contract 15, section 6). Send them through `StorefrontAPI.send`, which
//  keeps a refusal's sentence. Routes `backend/routes/tableRequests.js`.
//

import Foundation

public enum TableRequestEndpoints {
    private static let base = "/api/table-requests"

    /// `GET /api/table-requests/places?business_id=`: theirs alone, never on the business's public page.
    public static func places(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/places", query: ["business_id": businessId], cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `GET /api/table-requests/preview`: sends nothing.
    public static func preview(_ ask: TableAskBody) -> Endpoint {
        var query = ["business_id": ask.businessId, "at": ask.at, "people": String(ask.people)]
        if let place = ask.locationId { query["location_id"] = place }
        if let plan = ask.planId { query["plan_id"] = plan }
        return Endpoint(method: .get, path: "\(base)/preview", query: query, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/table-requests`.
    public static func ask(_ body: TableAskBody) -> Endpoint {
        Endpoint(method: .post, path: base, body: body)
    }

    /// `GET /api/table-requests/:id`.
    public static func one(id: String) -> Endpoint {
        Endpoint(method: .get, path: "\(base)/\(id)", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/table-requests/:id/take`, `/let-go` or `/withdraw`. `change`: "Take it for 10:00 AM", though the plan is at
    /// another time now.
    public static func move(id: String, _ move: TableMove, change: JSONValue? = nil) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/\(move.rawValue)", body: change.map { ["change": $0] })
    }

    /// `POST /api/table-requests/:id/ask-again`: the same café at the plan's new time, and the old table goes back.
    public static func askAgain(id: String, _ body: TableAgainBody) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/ask-again", body: body)
    }

    /// `POST /api/table-requests/:id/keep`: the table stays as it is, though its plan has changed.
    public static func keep(id: String, change: JSONValue) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(id)/keep", body: ["change": change])
    }

    /// `GET /api/businesses/:id/table-requests`, for the café's team.
    public static func cafe(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "/api/businesses/\(businessId)/table-requests", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /api/businesses/:id/table-requests/:request/answer`.
    public static func answer(businessId: String, requestId: String, _ body: CafeTableAnswerBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/businesses/\(businessId)/table-requests/\(requestId)/answer", body: body)
    }
}

/// What the person can do with their request.
public enum TableMove: String, Sendable, Hashable {
    case take
    case letGo = "let-go"
    case withdraw

    init?(_ kind: TableActionDTO.Kind?) {
        switch kind {
        case .take: self = .take
        case .letGo: self = .letGo
        case .withdraw: self = .withdraw
        default: return nil
        }
    }

    /// What it leads to.
    var leadsTo: TableRequestDTO.State {
        switch self {
        case .take: .taken
        case .letGo: .letGo
        case .withdraw: .withdrawn
        }
    }
}
