//
//  PlacesBesideMap.swift
//  Pantopus
//
//  The places a list shows, on a map beside it on a big screen (an iPad window, the open iPhone Duo; founder,
//  2026-12-20): a tap on a pin does what the list's row does. The list says everything the map does, so VoiceOver reads
//  the list alone. Phones and narrow windows never show it.
//

import MapKit
import SwiftUI

struct PlacesBesideMap: View {
    struct Place: Identifiable, Equatable {
        let id: String
        let name: String
        let latitude: Double
        let longitude: Double
        var icon: PantopusIcon = .mapPin

        var coordinate: CLLocationCoordinate2D {
            CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        }
    }

    let places: [Place]
    /// The pin drawn larger.
    var selectedId: String?
    /// What the list is around, for a map with nothing to pin yet.
    var center: CLLocationCoordinate2D?
    /// Each pin's name under it, for a handful of pins.
    var showsNames = false
    var tint = Theme.Color.primarySolid
    let onTap: (String) -> Void

    @State private var camera: MapCameraPosition = .automatic

    var body: some View {
        Map(position: $camera, interactionModes: [.pan, .zoom]) {
            ForEach(places) { place in
                Annotation(place.name, coordinate: place.coordinate, anchor: .center) {
                    Button { onTap(place.id) } label: { pin(place) }
                        .buttonStyle(.plain)
                }
                .annotationTitles(showsNames ? .visible : .hidden)
            }
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .onAppear { camera = Self.camera(around: places, center: center) }
        .onChange(of: places) { _, places in
            withAnimation(.easeInOut(duration: 0.3)) { camera = Self.camera(around: places, center: center) }
        }
        .onChange(of: center.map { [$0.latitude, $0.longitude] }) { _, _ in
            if places.isEmpty { camera = Self.camera(around: places, center: center) }
        }
        .accessibilityHidden(true)
    }

    private func pin(_ place: Place) -> some View {
        let isSelected = place.id == selectedId
        return Icon(place.icon, size: isSelected ? 18 : 13, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
            .frame(width: isSelected ? 40 : 28, height: isSelected ? 40 : 28)
            .background(tint, in: Circle())
            .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
            .shadow(color: .black.opacity(0.25), radius: 3, y: 1)
            // A finger's target around the drawn pin.
            .frame(width: 44, height: 44)
            .contentShape(Circle())
    }

    /// Every place with room around it, never closer than a few streets; around `center` while there are none. A search
    /// can find one name on both sides of an ocean: a span over the globe's own is an error in MapKit, so it is capped.
    static func camera(around places: [Place], center: CLLocationCoordinate2D?) -> MapCameraPosition {
        guard let first = places.first else {
            return center.map { .region(MKCoordinateRegion(center: $0, latitudinalMeters: 3000, longitudinalMeters: 3000)) }
                ?? .automatic
        }
        let latitudes = places.map(\.latitude), longitudes = places.map(\.longitude)
        let south = latitudes.min() ?? first.latitude, north = latitudes.max() ?? first.latitude
        let west = longitudes.min() ?? first.longitude, east = longitudes.max() ?? first.longitude
        return .region(MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (south + north) / 2, longitude: (west + east) / 2),
            span: MKCoordinateSpan(
                latitudeDelta: min(120, max(0.006, (north - south) * 1.4)),
                longitudeDelta: min(300, max(0.006, (east - west) * 1.4))
            )
        ))
    }
}
