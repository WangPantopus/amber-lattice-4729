//
//  PlacePickerMap.swift
//  Pantopus
//
//  The map beside the "Add location" list on a big screen: the listed places as pins. A tapped pin is marked in the
//  list and named under the map, with a button that adds it; a tap on its row still adds it at once.
//

import CoreLocation
import SwiftUI

struct PlacePickerMap: View {
    let places: [GeoPlace]
    /// What they are of: the words searched, the chip they are around.
    let subject: String
    let center: CLLocationCoordinate2D?
    @Binding var selectedId: String?
    let onAdd: (GeoPlace) -> Void

    var body: some View {
        PlacesBesideMap(
            places: places.map { place in
                PinnedPlace(
                    id: place.id,
                    name: place.name,
                    latitude: place.center.lat,
                    longitude: place.center.lng,
                    icon: PlacePickerSheet.icon(for: place)
                )
            },
            subject: subject,
            selectedId: selected?.id,
            center: center,
            emptyNote: "The places in the list show on a map here.",
            onTap: { selectedId = $0 },
            card: {
                if let selected { card(selected).padding(Spacing.s3) }
            }
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("placePickerMap")
    }

    private var selected: GeoPlace? {
        places.first { $0.id == selectedId }
    }

    private func card(_ place: GeoPlace) -> some View {
        HStack(spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 1) {
                Text(place.name)
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(2)
                if let secondary = PlacePickerSheet.secondaryLine(for: place) {
                    Text(secondary)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button { onAdd(place) } label: {
                Text("Add")
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, Spacing.s4)
                    .frame(minHeight: 44)
                    .background(Theme.Color.primarySolid, in: Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Add \(place.name)")
            .accessibilityIdentifier("placePickerMapAdd")
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .shadow(color: .black.opacity(0.15), radius: 8, y: 3)
    }
}
