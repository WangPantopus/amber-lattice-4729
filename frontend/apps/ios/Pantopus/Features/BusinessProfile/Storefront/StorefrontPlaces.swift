//
//  StorefrontPlaces.swift
//  Pantopus
//
//  Which of a business's locations has an item: "Only at Downtown, Camas" for its customers, "Sold at" for its team.
//

import Foundation

extension Storefront.Place {
    /// "Downtown, Camas": a location told from the business's others.
    init(_ location: BusinessLocationDTO) {
        let label = location.label?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let city = location.city?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let name = if label.isEmpty {
            location.streetLine ?? (city.isEmpty ? "This location" : city)
        } else {
            city.isEmpty || label.localizedCaseInsensitiveContains(city) ? label : "\(label), \(city)"
        }
        self.init(
            id: location.id,
            name: name,
            address: location.streetLine,
            timezone: location.timezone,
            isMain: location.isPrimary != false
        )
    }
}

enum SoldAt {
    /// "Only at Downtown, Camas"; nil for what every location has, or none that is known.
    static func words(_ ids: [String]?, of places: [Storefront.Place]) -> String? {
        guard let ids else { return nil }
        let at = places.filter { ids.contains($0.id) }
        guard let first = at.first, at.count < places.count else { return nil }
        switch at.count {
        case 1: return "Only at \(first.name)"
        case 2: return "Only at \(first.name) and \(at[1].name)"
        default: return "Only at \(first.name) and \(at.count - 1) other locations"
        }
    }
}
