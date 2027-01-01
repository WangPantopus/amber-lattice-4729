//
//  InsightsEndpoints.swift
//  Pantopus
//

import Foundation

/// A person's own insights (`backend/routes/insights.js`). Each answers a whole page, for its owner alone.
public enum InsightsEndpoints {
    /// `GET /api/insights/<path>` — "money?period=month", "post/<id>", "moment/<id>", "plan/<id>", "listing/<id>",
    /// "listings?period=30", "task/<id>", "tasks?view=did". A page's tabs and rows name one by this path.
    public static func page(_ path: String) -> Endpoint {
        let parts = path.split(separator: "?", maxSplits: 1).map(String.init)
        let items = URLComponents(string: "?" + (parts.count > 1 ? parts[1] : ""))?.queryItems ?? []
        let query = Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: keepFirst)
        return Endpoint(method: .get, path: "/api/insights/" + (parts.first ?? ""), query: query)
    }

    /// `POST /api/insights/plan/:id/came` — the host's answer to "How many people came?"; nil skips it.
    public static func cameToPlan(id: String, count: Int?) -> Endpoint {
        Endpoint(method: .post, path: "/api/insights/plan/\(id)/came", body: CameBody(count: count))
    }

    private static func keepFirst(_ first: String, _: String) -> String {
        first
    }

    private struct CameBody: Encodable {
        let count: Int?

        enum CodingKeys: String, CodingKey { case count }

        /// A skip is sent as null: left out, it would say nothing.
        func encode(to encoder: any Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encode(count, forKey: .count)
        }
    }
}
