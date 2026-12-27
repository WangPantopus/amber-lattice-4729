//
//  BusinessLocationsMap.swift
//  Pantopus
//
//  The business's locations on a map, beside their list on a big screen while
//  none is open. A pin opens its location, as its row does.
//

import MapKit
import SwiftUI

struct BusinessLocationsMap: View {
    let locations: [BusinessLocationDTO]
    let onOpen: @MainActor (BusinessLocationDTO) -> Void

    private struct Pin: Identifiable {
        let location: BusinessLocationDTO
        let coordinate: CLLocationCoordinate2D

        var id: String {
            location.id
        }
    }

    /// The ones with a point; one still being looked up has none.
    private var pins: [Pin] {
        locations.compactMap { location in
            guard let point = location.location else { return nil }
            return Pin(location: location, coordinate: CLLocationCoordinate2D(latitude: point.lat, longitude: point.lng))
        }
    }

    /// What a tap on a pin or a row does.
    static let hintText = "Pick a location to see its address and hours."

    /// Whether there is anything to put on the map.
    static func shows(_ locations: [BusinessLocationDTO]) -> Bool {
        locations.contains { $0.location != nil }
    }

    var body: some View {
        let pins = pins
        Map(initialPosition: .region(Self.region(showing: pins.map(\.coordinate))), interactionModes: [.pan, .zoom]) {
            ForEach(pins) { pin in
                Annotation(BusinessLocationsViewModel.displayTitle(for: pin.location), coordinate: pin.coordinate, anchor: .center) {
                    Button { onOpen(pin.location) } label: {
                        Icon(.mapPin, size: 18, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
                            .frame(width: 38, height: 38)
                            .background(Theme.Color.businessSolid, in: Circle())
                            .overlay(Circle().strokeBorder(Theme.Color.appSurface, lineWidth: 2))
                            .pantopusShadow(.md)
                            .pointerLift(cornerRadius: Radii.pill)
                            .hitArea(horizontal: 3, vertical: 3)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(BusinessLocationsViewModel.displayTitle(for: pin.location))
                    .accessibilityHint("Opens this location")
                    .accessibilityIdentifier("businessLocations.pin.\(pin.id)")
                }
            }
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        // A location added, moved or removed is framed again.
        .id(pins.map { "\($0.id) \($0.coordinate.latitude) \($0.coordinate.longitude)" })
        .overlay(alignment: .top) { hint }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("businessLocations.map")
    }

    private var hint: some View {
        Text(Self.hintText)
            .scaledFont(14, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .multilineTextAlignment(.center)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pantopusShadow(.sm)
            .padding(Spacing.s4)
            .allowsHitTesting(false)
    }

    /// Every pin with room around it; about a mile across for one.
    private static func region(showing points: [CLLocationCoordinate2D]) -> MKCoordinateRegion {
        let latitudes = points.map(\.latitude)
        let longitudes = points.map(\.longitude)
        guard let south = latitudes.min(), let north = latitudes.max(),
              let west = longitudes.min(), let east = longitudes.max() else { return MKCoordinateRegion() }
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (south + north) / 2, longitude: (west + east) / 2),
            span: MKCoordinateSpan(
                latitudeDelta: min(max((north - south) * 1.6, 0.016), 160),
                longitudeDelta: min(max((east - west) * 1.6, 0.016), 340)
            )
        )
    }
}
