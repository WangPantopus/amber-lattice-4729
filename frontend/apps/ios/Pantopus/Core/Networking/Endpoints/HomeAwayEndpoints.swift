//
//  HomeAwayEndpoints.swift
//  Pantopus
//
//  "Home while you're away" (contract 16, sections 4 to 6). Each tap answers with the whole page. Routes
//  `backend/routes/away.js`. A tap here says that somebody's home is empty, so none is reported or traced: see
//  `Observability`, which leaves these addresses out of everything it sends.
//

import Foundation

public enum HomeAwayEndpoints {
    private static let base = "/api/ai/away"

    /// The page tells its times for the home; the phone's own zone goes along as on Today.
    private static var zone: [String: String] {
        ["device_time_zone": TimeZone.current.identifier]
    }

    /// `GET /api/ai/away`: changes nothing, and no copy of it is kept. `id`: one of two trips; without it the one they are
    /// on, or the next.
    public static func page(id: String? = nil) -> Endpoint {
        let query = zone.merging(id.map { ["id": $0] } ?? [:]) { $1 }
        return Endpoint(method: .get, path: base, query: query, cachePolicy: .reloadIgnoringLocalCacheData, reportsServerErrors: false)
    }

    /// `POST /api/ai/away/ask`: sends the words that were on the screen.
    public static func ask(id: String, rowId: String, userId: String) -> Endpoint {
        tap("ask", ["id": id, "row_id": rowId, "user_id": userId])
    }

    /// `POST /api/ai/away/hide`, "It can wait"; `/show` is its undo.
    public static func hide(id: String, rowId: String, hides: Bool) -> Endpoint {
        tap(hides ? "hide" : "show", ["id": id, "row_id": rowId])
    }

    /// `POST /api/ai/away/pause`.
    public static func pause(id: String, ruleId: String) -> Endpoint {
        tap("pause", ["id": id, "rule_id": ruleId])
    }

    /// `POST /api/ai/away/done`, "Leave them off".
    public static func leaveOff(id: String) -> Endpoint {
        tap("done", ["id": id])
    }

    private static func tap(_ what: String, _ body: [String: String]) -> Endpoint {
        Endpoint(method: .post, path: "\(base)/\(what)", query: zone, body: body, reportsServerErrors: false)
    }
}
