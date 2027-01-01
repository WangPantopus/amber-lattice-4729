//
//  CrewDaySeasonEndpoints.swift
//  Pantopus
//

import Foundation

struct CrewDaySeasonChange: Encodable {
    let locationId: String
    let priceCents: Int
    let planRevision: String
    var cycleId: String?
    var homes: Int?

    private enum CodingKeys: String, CodingKey {
        case homes
        case locationId = "location_id"
        case priceCents = "price_cents"
        case planRevision = "plan_revision"
        case cycleId = "cycle_id"
    }
}

struct CrewDaySeasonEndpoints {
    let businessId: String

    private var base: String {
        "\(CrewDayEndpoints.base)/business/\(businessId)/season-plan"
    }

    func read(dayId: String? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: base,
            query: dayId.map { ["day_id": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    func statement(month: String, file: Bool = false) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(base)/cycles/\(month)" + (file ? "/statement.csv" : ""),
            headers: file ? ["Accept": "text/csv"] : [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    func plan(_ body: CrewDaySeasonChange, pause: Bool) -> Endpoint {
        Endpoint(method: .post, path: base + (pause ? "/pause" : "/resume"), body: body, retries: false)
    }

    func setCredit(_ body: CrewDaySeasonChange, dayId: String) -> Endpoint {
        Endpoint(method: .put, path: "\(base)/days/\(dayId)", body: body, retries: false)
    }
}
