//
//  PlacePickerRow.swift
//  Pantopus
//
//  One place in the "Add location" list: its kind's icon, its name and address, and how far it is.
//

import SwiftUI

struct PlacePickerRow: View {
    let place: GeoPlace
    /// Its pin was tapped on the map beside the list.
    let isPinned: Bool
    let onSelect: () -> Void

    var body: some View {
        Button(action: onSelect) {
            HStack(spacing: Spacing.s3) {
                Icon(PlacePickerSheet.icon(for: place), size: 16, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                VStack(alignment: .leading, spacing: 1) {
                    Text(place.name)
                        .pantopusTextStyle(.small)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                    if let secondary = PlacePickerSheet.secondaryLine(for: place) {
                        Text(secondary)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: Spacing.s2)
                if place.contains == true {
                    Text("Here")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                } else if let distance = place.distanceM {
                    Text(PlacePickerSheet.distanceLabel(meters: distance))
                        .pantopusTextStyle(.caption)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(minHeight: 44)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isPinned ? Theme.Color.primary50 : Color.clear)
            .pointerRowHover()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(place.name)
    }
}

extension PlacePickerSheet {
    /// A venue: its kind and address ("Barbecue restaurant · 123 Elm St").
    /// Otherwise address first, category fallback ("coffee shop, cafe"),
    /// locality full line last.
    static func secondaryLine(for place: GeoPlace) -> String? {
        if place.icon != nil {
            let parts = [place.category, place.address].compactMap { $0 }.filter { !$0.isEmpty }
            if !parts.isEmpty { return parts.joined(separator: " · ") }
        }
        if let address = place.address, !address.isEmpty { return address }
        if let category = place.category, !category.isEmpty { return category }
        if let full = place.fullAddress, !full.isEmpty, full != place.name { return full }
        return nil
    }

    /// Row icons by the server's venue `icon` key (as Android's
    /// `PLACE_ICONS`): a house for a street address.
    private static let icons: [String: PantopusIcon] = [
        "restaurant": .utensils,
        "bar": .utensils,
        "cafe": .coffee,
        "school": .graduationCap,
        "worship": .landmark,
        "museum": .landmark,
        "government": .landmark,
        "library": .landmark,
        "park": .trees,
        "stadium": .ticket,
        "venue": .ticket,
        "arts": .palette,
        "sports": .activity,
        "attraction": .camera,
        "zoo": .pawPrint,
        "pet": .pawPrint,
        "shop": .shoppingBag,
        "hotel": .building2,
        "transit": .bus,
        "airport": .plane,
        "health": .stethoscope,
        "community": .usersRound,
        "water": .waves,
        "address": .home
    ]

    /// The row's icon for a venue's kind; a pin for localities and
    /// anything unknown.
    static func icon(for place: GeoPlace) -> PantopusIcon {
        place.icon.flatMap { icons[$0] } ?? .mapPin
    }

    /// "450 ft" under a tenth of a mile, "0.3 mi" beyond.
    static func distanceLabel(meters: Double) -> String {
        let miles = meters / 1609.34
        if miles < 0.1 {
            return "\(Int((meters * 3.28084).rounded())) ft"
        }
        return String(format: "%.1f mi", miles)
    }
}
