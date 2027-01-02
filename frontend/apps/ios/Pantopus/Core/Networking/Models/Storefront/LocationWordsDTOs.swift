//
//  LocationWordsDTOs.swift
//  Pantopus
//
//  Where to come and where to park, at each of a shop's locations: its own words, or the shop's where it has none. An order follows the
//  location it was placed for.
//

import Foundation

/// On the public page what counts at a location; in the settings only its own, nil where the shop's text counts.
public struct LocationWordsDTO: Decodable, Sendable, Hashable, Identifiable {
    public let locationId: String
    /// "Mill, Camas"; only in the settings.
    public let name: String?
    public var pickup: String?
    public var parkAt: String?

    public var id: String {
        locationId
    }

    private enum CodingKeys: String, CodingKey {
        case name
        case locationId = "location_id"
        case pickup = "pickup_instructions"
        case parkAt = "car_side_instructions"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        locationId = try c.decode(String.self, forKey: .locationId)
        name = c.lenient(String.self, forKey: .name)
        pickup = c.lenient(String.self, forKey: .pickup)
        parkAt = c.lenient(String.self, forKey: .parkAt)
    }
}

/// A change to them, by location: only the texts that differ from `from` are sent, and an emptied one as null.
public struct LocationWordsChange: Encodable, Sendable, Hashable {
    let changes: [String: [String: String?]]

    /// Nil where nothing changed. `cars`: whether where to park is on the screen at all.
    init?(from old: [LocationWordsDTO], to new: [LocationWordsDTO], cars: Bool) {
        var changes: [String: [String: String?]] = [:]
        for (was, now) in zip(old, new) where was.locationId == now.locationId {
            func note(_ key: String, _ before: String?, _ after: String?) {
                let after = after?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                guard after != before ?? "" else { return }
                changes[was.locationId, default: [:]][key] = .some(after.isEmpty ? nil : after)
            }
            note("pickup_instructions", was.pickup, now.pickup)
            if cars { note("car_side_instructions", was.parkAt, now.parkAt) }
        }
        guard !changes.isEmpty else { return nil }
        self.changes = changes
    }

    public func encode(to encoder: any Encoder) throws {
        try changes.encode(to: encoder)
    }
}

/// `delivery` or `shipping`, and what it costs there: "Shipping, $6.99 \u{00B7} Free from $50.00".
public struct ShopWayDTO: Decodable, Sendable, Hashable {
    public let kind: String
    public let text: String
}
