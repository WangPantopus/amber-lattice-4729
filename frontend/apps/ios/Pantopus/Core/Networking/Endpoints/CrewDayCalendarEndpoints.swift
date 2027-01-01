//
//  CrewDayCalendarEndpoints.swift
//  Pantopus
//
//  The busy times a person or team shares with the crew. Routes in backend/routes/crewDays.js.
//

import Foundation

enum CrewDayCalendarEndpoints {
    private struct Begin: Encodable {
        let provider: String?
        let owner: [String: String]?
        let calendarId: String?
        let returnTo = "app"

        private enum CodingKeys: String, CodingKey {
            case provider
            case owner = "for"
            case calendarId = "calendar_id"
            case returnTo = "return_to"
        }
    }

    private static func base(_ business: String) -> String {
        "\(CrewDayEndpoints.base)/business/\(business)/calendars"
    }

    static func list(_ business: String) -> Endpoint {
        Endpoint(method: .get, path: base(business))
    }

    static func begin(_ business: String, provider: String, teamId: String?) -> Endpoint {
        let owner = teamId.map { ["kind": "team", "id": $0] } ?? ["kind": "person"]
        return Endpoint(method: .post, path: base(business), body: Begin(provider: provider, owner: owner, calendarId: nil))
    }

    static func reconnect(_ business: String, id: String) -> Endpoint {
        Endpoint(method: .post, path: base(business), body: Begin(provider: nil, owner: nil, calendarId: id))
    }

    static func finish(state: String, code: String) -> Endpoint {
        Endpoint(method: .post, path: "\(CrewDayEndpoints.base)/calendars/finish", body: ["state": state, "code": code])
    }

    static func refresh(_ business: String, id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(base(business))/\(id)/refresh")
    }

    static func disconnect(_ business: String, id: String) -> Endpoint {
        Endpoint(method: .delete, path: "\(base(business))/\(id)")
    }
}
