//
//  WeekEndpoints.swift
//  Pantopus
//
//  "Your week": `backend/routes/week.js`, mounted at `/api/ai/week`. Every answer is the whole page again.
//

import Foundation

public enum WeekEndpoints {
    private static let path = "/api/ai/week"

    private static var zone: [String: String] {
        ["device_time_zone": TimeZone.current.identifier]
    }

    /// `GET /api/ai/week` — the week of the home Today shows. It never writes to the household.
    public static func week(homeId: String?) -> Endpoint {
        Endpoint(method: .get, path: path, query: zone.merging(homeId.map { ["home_id": $0] } ?? [:]) { $1 })
    }

    /// `POST /api/ai/week/add` — the ticked jobs become household tasks. Pressed twice, nothing is added twice.
    public static func add(weekId: String, rowIds: [String]) -> Endpoint {
        struct Body: Encodable {
            let week_id: String
            let row_ids: [String]
        }
        return Endpoint(method: .post, path: "\(path)/add", query: zone, body: Body(week_id: weekId, row_ids: rowIds))
    }

    /// `POST /api/ai/week/undo` — the tasks nobody has touched since go again.
    public static func undo(weekId: String, addedId: String) -> Endpoint {
        struct Body: Encodable {
            let week_id: String
            let added_id: String
        }
        return Endpoint(method: .post, path: "\(path)/undo", query: zone, body: Body(week_id: weekId, added_id: addedId))
    }

    /// `POST /api/ai/week/ask` — sends the words that were on the screen, or nothing when anything changed since.
    public static func ask(weekId: String, questionId: String, userId: String) -> Endpoint {
        struct Body: Encodable {
            let week_id: String
            let question_id: String
            let user_id: String
        }
        return Endpoint(
            method: .post,
            path: "\(path)/ask",
            query: zone,
            body: Body(week_id: weekId, question_id: questionId, user_id: userId)
        )
    }

    /// `POST /api/ai/week/mine` — "I'll do it": nothing is sent to anyone.
    public static func mine(weekId: String, questionId: String) -> Endpoint {
        struct Body: Encodable {
            let week_id: String
            let question_id: String
        }
        return Endpoint(method: .post, path: "\(path)/mine", query: zone, body: Body(week_id: weekId, question_id: questionId))
    }

    /// `POST /api/ai/week/not-now` — it leaves Needs you for this week.
    public static func notNow(weekId: String) -> Endpoint {
        struct Body: Encodable {
            let week_id: String
        }
        return Endpoint(method: .post, path: "\(path)/not-now", body: Body(week_id: weekId))
    }
}
