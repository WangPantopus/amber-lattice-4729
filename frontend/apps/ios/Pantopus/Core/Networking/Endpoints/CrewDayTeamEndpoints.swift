//
//  CrewDayTeamEndpoints.swift
//  Pantopus
//
//  A crew's teams, vehicles and barriers. Every write answers the teams page again. Route `backend/routes/crewDays.js`.
//

import Foundation

/// A team as it is sent: the whole of it, a cleared area or "any day" said as null.
struct CrewDayTeamBody: Encodable {
    struct Work: Encodable {
        let service: String
        let until: String?

        func encode(to encoder: any Encoder) throws {
            var values = encoder.container(keyedBy: CodingKeys.self)
            try values.encode(service, forKey: .service)
            try values.encode(until, forKey: .until)
        }

        private enum CodingKeys: String, CodingKey {
            case service, until
        }
    }

    /// Made by the app for a new team, so a second tap makes no second one.
    var id: String?
    var name: String
    var people: [String]
    var equipmentIds: [String]
    var work: [Work]
    var hours: [String: [CrewDayTeamsDTO.Span]]?
    var daysOff: [CrewDayTeamsDTO.Off]
    var area: CrewDayTeamsDTO.Area?
    var reachM: Int
    var minutesBetween: Int
    /// The version that was read, when changing one.
    var updatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, people, work, hours, area
        case equipmentIds = "equipment_ids"
        case daysOff = "days_off"
        case reachM = "reach_m"
        case minutesBetween = "minutes_between"
        case updatedAt = "updated_at"
    }

    func encode(to encoder: any Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encodeIfPresent(id, forKey: .id)
        try values.encode(name, forKey: .name)
        try values.encode(people, forKey: .people)
        try values.encode(equipmentIds, forKey: .equipmentIds)
        try values.encode(work, forKey: .work)
        try values.encode(hours, forKey: .hours)
        try values.encode(daysOff, forKey: .daysOff)
        try values.encode(area, forKey: .area)
        try values.encode(reachM, forKey: .reachM)
        try values.encode(minutesBetween, forKey: .minutesBetween)
        try values.encodeIfPresent(updatedAt, forKey: .updatedAt)
    }
}

/// A vehicle or a piece of equipment as it is sent.
struct CrewDayEquipmentBody: Encodable {
    var id: String?
    var name: String
    var kind: String
    var out: [CrewDayTeamsDTO.Off]
}

/// A river or a road that the way around takes longer.
struct CrewDayBarrierBody: Encodable {
    var id: String?
    var name: String
    var line: [[Double]]
    var minutes: Int
}

enum CrewDayTeamEndpoints {
    private static func business(_ id: String) -> String {
        "\(CrewDayEndpoints.base)/business/\(id)"
    }

    /// `GET /business/:id/teams`.
    static func teams(businessId: String) -> Endpoint {
        Endpoint(method: .get, path: "\(business(businessId))/teams", cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// `POST /teams` with no `id`, `PATCH /teams/:teamId` with one.
    static func save(team body: CrewDayTeamBody, id: String?, businessId: String) -> Endpoint {
        guard let id else { return Endpoint(method: .post, path: "\(business(businessId))/teams", body: body) }
        return Endpoint(method: .patch, path: "\(business(businessId))/teams/\(id)", body: body)
    }

    static func delete(team id: String, businessId: String) -> Endpoint {
        Endpoint(method: .delete, path: "\(business(businessId))/teams/\(id)")
    }

    static func save(equipment body: CrewDayEquipmentBody, id: String?, businessId: String) -> Endpoint {
        guard let id else { return Endpoint(method: .post, path: "\(business(businessId))/equipment", body: body) }
        return Endpoint(method: .patch, path: "\(business(businessId))/equipment/\(id)", body: body)
    }

    static func delete(equipment id: String, businessId: String) -> Endpoint {
        Endpoint(method: .delete, path: "\(business(businessId))/equipment/\(id)")
    }

    static func save(barrier body: CrewDayBarrierBody, id: String?, businessId: String) -> Endpoint {
        guard let id else { return Endpoint(method: .post, path: "\(business(businessId))/barriers", body: body) }
        return Endpoint(method: .patch, path: "\(business(businessId))/barriers/\(id)", body: body)
    }

    static func delete(barrier id: String, businessId: String) -> Endpoint {
        Endpoint(method: .delete, path: "\(business(businessId))/barriers/\(id)")
    }

    /// `GET /business/:id/schedule?from=&days=` (1 to 14).
    static func schedule(businessId: String, from: String, days: Int) -> Endpoint {
        Endpoint(method: .get, path: "\(business(businessId))/schedule", query: ["from": from, "days": String(days)])
    }
}
