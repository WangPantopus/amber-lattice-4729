//
//  PlacesBesideMap.swift
//  Pantopus
//
//  The places a list shows, on a map beside it on a big screen (an iPad window, the open iPhone Duo; founder,
//  2026-12-20). What a tapped pin does is the list's to say: Add a home picks the address, "Add location" marks the
//  place in the list. The list says everything the map does, so VoiceOver reads the list alone. Phones and narrow
//  windows never show it.
//

import MapKit
import SwiftUI

/// A place on `PlacesBesideMap`.
struct PinnedPlace: Identifiable, Equatable {
    let id: String
    let name: String
    let latitude: Double
    let longitude: Double
    var icon: PantopusIcon = .mapPin

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

struct PlacesBesideMap<Card: View>: View {
    let places: [PinnedPlace]
    /// What the places are of (the words searched, the area they are in). The map frames a new list and the first places
    /// of one; as more of the same list arrive, a map the person has moved stays where they put it.
    let subject: String
    /// The pin drawn larger.
    var selectedId: String?
    /// What the list is around, for a map with nothing to pin yet.
    var center: CLLocationCoordinate2D?
    /// Said in the map's place while there is nothing to frame; nil shows the place alone.
    let emptyNote: String?
    /// Each pin's name under it, for a handful of pins.
    var showsNames = false
    var tint = Theme.Color.primarySolid
    let onTap: (String) -> Void
    /// About the tapped pin, at the map's bottom: inside the map, so Apple's logo and the pins stay above it.
    @ViewBuilder let card: Card

    @State private var camera: MapCameraPosition = .automatic
    /// What the camera last framed; nil while there is nothing to frame, and the note stands in the map's place.
    @State private var framedSubject: String?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        ZStack {
            if framedSubject == nil {
                note
            } else {
                map
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipShape(shape)
        .overlay(shape.stroke(Theme.Color.appBorder, lineWidth: 1))
        .onAppear {
            // Only the first time: back from another tab, the map is where the person left it.
            if framedSubject == nil { frameMap() }
        }
        .onChange(of: places) { old, places in
            if camera.positionedByUser {
                // More of the same list, or a search that found nothing: the map stays where the person put it.
                if subject == framedSubject, !old.isEmpty { return }
                if places.isEmpty, center != nil { return }
            }
            frameMap()
        }
        .onChange(of: center.map { [$0.latitude, $0.longitude] }) { _, _ in
            guard places.isEmpty else { return }
            if subject == framedSubject, camera.positionedByUser { return }
            frameMap()
        }
    }

    private var map: some View {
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
        .accessibilityHidden(true)
        .safeAreaInset(edge: .bottom, spacing: 0) { card }
    }

    private var note: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.mapPin, size: 28, color: Theme.Color.appTextMuted)
            if let emptyNote {
                Text(emptyNote)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
            }
        }
        .padding(Spacing.s6)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.Color.appSurfaceSunken)
        .accessibilityHidden(true)
    }

    private func pin(_ place: PinnedPlace) -> some View {
        let isSelected = place.id == selectedId
        return Icon(place.icon, size: isSelected ? 18 : 13, strokeWidth: 2.2, color: Theme.Color.appTextInverse)
            .frame(width: isSelected ? 40 : 28, height: isSelected ? 40 : 28)
            .background(tint, in: Circle())
            .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
            .shadow(color: .black.opacity(0.25), radius: 3, y: 1)
            .pointerLift(cornerRadius: Radii.pill)
            // A finger's target around the drawn pin.
            .frame(width: 44, height: 44)
            .contentShape(Circle())
    }

    /// Shows the places, or what the list is around while there are none; with neither, the note.
    private func frameMap() {
        guard let region = Self.region(around: places, center: center) else {
            framedSubject = nil
            return
        }
        withAnimation(framedSubject == nil ? nil : .easeInOut(duration: 0.3)) { camera = .region(region) }
        framedSubject = subject
    }

    /// Every place with room around it, never closer than a few streets; around `center` while there are none. A search
    /// can find one name on both sides of an ocean: a span over the globe's own is an error in MapKit, so it is capped.
    private static func region(around places: [PinnedPlace], center: CLLocationCoordinate2D?) -> MKCoordinateRegion? {
        guard let first = places.first else {
            return center.map { MKCoordinateRegion(center: $0, latitudinalMeters: 3000, longitudinalMeters: 3000) }
        }
        let latitudes = places.map(\.latitude), longitudes = places.map(\.longitude)
        let south = latitudes.min() ?? first.latitude, north = latitudes.max() ?? first.latitude
        let west = longitudes.min() ?? first.longitude, east = longitudes.max() ?? first.longitude
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (south + north) / 2, longitude: (west + east) / 2),
            span: MKCoordinateSpan(
                latitudeDelta: min(120, max(0.006, (north - south) * 1.4)),
                longitudeDelta: min(300, max(0.006, (east - west) * 1.4))
            )
        )
    }
}
