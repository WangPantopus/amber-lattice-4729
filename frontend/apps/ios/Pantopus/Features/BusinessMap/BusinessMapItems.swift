//
//  BusinessMapItems.swift
//  Pantopus
//
//  The business map (build contract §1, §3): the thirteen groups and their chips, what one thing on the map is (a
//  business on Pantopus or a listing not claimed yet), and how pins that overlap at a zoom gather into one, in the
//  Pulse map's grid pattern (`ReinventedPinGroup.make`) with the business map's own ranks.
//

import MapKit
import SwiftUI

/// The groups of contract §3. The keys are fixed; the labels are the chips.
enum BusinessMapGroup: String, CaseIterable, Identifiable {
    case foodDrink = "food_drink"
    case coffee
    case shops
    case groceries
    case homeServices = "home_services"
    case health
    case beauty
    case auto
    case fitness
    case pets
    case kids
    case professional
    case other

    var id: String {
        rawValue
    }

    /// The chips, in the plan's order (`other` has none).
    static let chips: [BusinessMapGroup] = allCases.filter { $0 != .other }

    init(key: String?) {
        self = key.flatMap(BusinessMapGroup.init(rawValue:)) ?? .other
    }

    var label: String {
        switch self {
        case .foodDrink: "Food & drink"
        case .coffee: "Coffee"
        case .shops: "Shops"
        case .groceries: "Groceries"
        case .homeServices: "Home services"
        case .health: "Health"
        case .beauty: "Beauty"
        case .auto: "Auto"
        case .fitness: "Fitness"
        case .pets: "Pets"
        case .kids: "Kids"
        case .professional: "Professional"
        case .other: "Business"
        }
    }

    var icon: PantopusIcon {
        switch self {
        case .foodDrink: .utensils
        case .coffee: .coffee
        case .shops: .shoppingBag
        case .groceries: .store
        case .homeServices: .wrench
        case .health: .stethoscope
        case .beauty: .scissors
        case .auto: .car
        case .fitness: .activity
        case .pets: .pawPrint
        case .kids: .baby
        case .professional: .briefcase
        case .other: .building2
        }
    }

    /// A listing pin's fill: one colour per group, from the app's own palette.
    var color: Color {
        switch self {
        case .foodDrink: Theme.Color.magic
        case .coffee: Theme.Color.warmAmber
        case .shops: Theme.Color.rose
        case .groceries: Theme.Color.successSolid
        case .homeServices: Theme.Color.handyman
        case .health: Theme.Color.errorSolid
        case .beauty: Theme.Color.categoryParty
        case .auto: Theme.Color.slate
        case .fitness: Theme.Color.categoryPlanWalk
        case .pets: Theme.Color.petCare
        case .kids: Theme.Color.childCare
        case .professional: Theme.Color.tech
        case .other: Theme.Color.appTextSecondary
        }
    }
}

/// One thing on the map: a business on Pantopus (always above listings) or a listing not claimed yet.
enum BusinessMapItem: Identifiable, Equatable {
    case business(BusinessMapMarker)
    case listing(BusinessMapListing)

    var id: String {
        switch self {
        case let .business(marker): "business-\(marker.businessUserId)"
        case let .listing(listing): "listing-\(listing.id)"
        }
    }

    var coordinate: CLLocationCoordinate2D {
        switch self {
        case let .business(marker): CLLocationCoordinate2D(latitude: marker.latitude, longitude: marker.longitude)
        case let .listing(listing): CLLocationCoordinate2D(latitude: listing.lat, longitude: listing.lng)
        }
    }

    var name: String {
        switch self {
        case let .business(marker): marker.name
        case let .listing(listing): listing.name
        }
    }

    var group: BusinessMapGroup {
        switch self {
        case let .business(marker): BusinessMapGroup(key: marker.group)
        case let .listing(listing): BusinessMapGroup(key: listing.group)
        }
    }

    var isOnPantopus: Bool {
        if case .business = self { return true }
        return false
    }

    /// The kind in words: the listing's own category, the business's first category, else its group.
    var kind: String {
        switch self {
        case let .business(marker):
            marker.categories.first.map(BusinessMapWords.kindLabel) ?? marker.businessType.map(BusinessMapWords.kindLabel)
                ?? group.label
        case let .listing(listing):
            listing.category.map(BusinessMapWords.kindLabel) ?? group.label
        }
    }

    /// true, false, or nil when not known (never guessed).
    var openNow: Bool? {
        switch self {
        case let .business(marker): marker.isOpenNow
        case let .listing(listing): listing.openNow
        }
    }

    /// What VoiceOver says for its pin, as the drawn screens name them.
    var spokenName: String {
        switch self {
        case let .business(marker): "\(marker.name), on Pantopus\(marker.verified ? ", verified" : "")"
        case let .listing(listing): "\(listing.name), listing"
        }
    }
}

/// Pins that overlap at this zoom, drawn as one: `lead` is the best of them.
struct BusinessPinGroup: Identifiable, Equatable {
    let lead: BusinessMapItem
    let members: [BusinessMapItem]

    var id: String {
        lead.id
    }

    var count: Int {
        members.count
    }

    /// Where the group is drawn: its lead's spot.
    var coordinate: CLLocationCoordinate2D {
        lead.coordinate
    }

    private struct GridCell: Hashable {
        let x: Int
        let y: Int
    }

    /// Groups overlapping pins in O(N) with a grid and the screen distance, as the Pulse map does
    /// (`ReinventedPinGroup.make`). The items come best first (the server's order, verified Pantopus businesses first)
    /// and keep it: each group's lead is its best. `alone` (the chosen pin) never joins a group.
    static func make(_ items: [BusinessMapItem], apart: (latitude: Double, longitude: Double), alone: String?) -> [Self] {
        let stepLat = max(apart.latitude, 1e-7)
        let stepLng = max(apart.longitude, 1e-7)
        let cells = items.map { item in
            GridCell(
                x: Int(max(min((item.coordinate.longitude / stepLng).rounded(.down), 1e8), -1e8)),
                y: Int(max(min((item.coordinate.latitude / stepLat).rounded(.down), 1e8), -1e8))
            )
        }
        var grid: [GridCell: [Int]] = [:]
        grid.reserveCapacity(items.count)
        for (index, item) in items.enumerated() where item.id != alone {
            grid[cells[index], default: []].append(index)
        }
        var taken = Array(repeating: false, count: items.count)
        var groups: [Self] = []
        groups.reserveCapacity(items.count)
        for (leadIndex, lead) in items.enumerated() where !taken[leadIndex] {
            taken[leadIndex] = true
            guard lead.id != alone else {
                groups.append(Self(lead: lead, members: [lead]))
                continue
            }
            let here = lead.coordinate
            var joined: [Int] = []
            for dx in -1...1 {
                for dy in -1...1 {
                    guard let bucket = grid[GridCell(x: cells[leadIndex].x + dx, y: cells[leadIndex].y + dy)] else { continue }
                    for index in bucket where !taken[index] {
                        let there = items[index].coordinate
                        let dLat = (there.latitude - here.latitude) / stepLat
                        let dLng = (there.longitude - here.longitude) / stepLng
                        if dLat * dLat + dLng * dLng < 1 {
                            taken[index] = true
                            joined.append(index)
                        }
                    }
                }
            }
            groups.append(Self(lead: lead, members: [lead] + joined.sorted().map { items[$0] }))
        }
        return groups
    }

    /// The area that holds every member, a little wider, for a tap that zooms in on the group.
    var region: MKCoordinateRegion {
        let lats = members.map(\.coordinate.latitude), lngs = members.map(\.coordinate.longitude)
        let south = lats.min() ?? 0, north = lats.max() ?? 0, west = lngs.min() ?? 0, east = lngs.max() ?? 0
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (south + north) / 2, longitude: (west + east) / 2),
            span: MKCoordinateSpan(
                latitudeDelta: max((north - south) * 2.2, 0.0015),
                longitudeDelta: max((east - west) * 2.2, 0.0015)
            )
        )
    }

    /// Its pins stand at one spot (within 0.0003° both ways, as the Pulse map): no zoom parts them.
    var oneSpot: Bool {
        let lats = members.map(\.coordinate.latitude), lngs = members.map(\.coordinate.longitude)
        return (lats.max() ?? 0) - (lats.min() ?? 0) < 0.0003 && (lngs.max() ?? 0) - (lngs.min() ?? 0) < 0.0003
    }
}

/// The map's words and numbers.
enum BusinessMapWords {
    /// "12,400".
    static func count(_ value: Int) -> String {
        value.formatted(.number.grouping(.automatic))
    }

    /// A count bubble's short number: "640", "8.9k", "12.4k", "1.2M".
    static func short(_ value: Int) -> String {
        switch value {
        case ..<1000: "\(value)"
        case ..<1_000_000: trimmed(Double(value) / 1000) + "k"
        default: trimmed(Double(value) / 1_000_000) + "M"
        }
    }

    private static func trimmed(_ value: Double) -> String {
        value >= 100 ? String(Int(value.rounded())) : String(format: "%.1f", (value * 10).rounded(.down) / 10)
            .replacingOccurrences(of: ".0", with: "")
    }

    /// "coffee_shop" → "Coffee shop".
    static func kindLabel(_ raw: String) -> String {
        let words = raw.replacingOccurrences(of: "_", with: " ").trimmingCharacters(in: .whitespaces)
        return words.prefix(1).uppercased() + words.dropFirst()
    }

    /// "0.4 mi" (a tenth of a mile under ten miles), from metres.
    static func distance(meters: Double) -> String {
        let miles = meters / 1609.344
        return miles < 10 ? String(format: "%.1f mi", max(miles, 0.1)) : "\(Int(miles.rounded())) mi"
    }

    /// "November 2026" from "2026-11-18".
    static func monthYear(_ raw: String?) -> String? {
        guard let raw, raw.count >= 7 else { return nil }
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy-MM"
        guard let date = parser.date(from: String(raw.prefix(7))) else { return nil }
        let out = DateFormatter()
        out.dateFormat = "MMMM yyyy"
        return out.string(from: date)
    }

    /// "+15550100142" → "(555) 010-0142"; another country's number stays as it came.
    static func phone(_ e164: String) -> String {
        let digits = e164.filter(\.isNumber)
        guard e164.hasPrefix("+1"), digits.count == 11 else { return e164 }
        let n = Array(digits.dropFirst())
        return "(\(String(n[0..<3]))) \(String(n[3..<6]))-\(String(n[6..<10]))"
    }

    /// "https://www.corneroven.example/menu" → "corneroven.example".
    static func site(_ url: URL) -> String {
        let host = url.host ?? url.absoluteString
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    /// A website as a link: "corneroven.example" gets https.
    static func webURL(_ raw: String?) -> URL? {
        guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
        let withScheme = raw.lowercased().hasPrefix("http") ? raw : "https://" + raw
        guard let url = URL(string: withScheme), url.host != nil else { return nil }
        return url
    }
}
