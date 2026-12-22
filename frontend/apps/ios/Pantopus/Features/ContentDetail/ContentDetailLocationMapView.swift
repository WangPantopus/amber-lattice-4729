//
//  ContentDetailLocationMapView.swift
//  Pantopus
//
//  Mini map for gig/task detail — privacy-aware pin or ~500m circle,
//  tappable to open a full-screen interactive explorer, which on a big
//  screen says beside the map what it shows, with directions to an exact spot.
//

import MapKit
import SwiftUI

struct ContentDetailLocationMapView: View {
    let map: ContentDetailLocationMap
    var useLiveMap: Bool = true

    @State private var expanded = false
    /// The full-screen map's width.
    @State private var expandedWidth: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var cameraPosition: MapCameraPosition

    init(map: ContentDetailLocationMap, useLiveMap: Bool = true) {
        self.map = map
        self.useLiveMap = useLiveMap
        _cameraPosition = State(initialValue: Self.cameraPosition(for: map))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Button {
                if useLiveMap { expanded = true }
            } label: {
                ZStack(alignment: .bottomTrailing) {
                    mapCanvas(interactive: false)
                        .frame(height: 200)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                                .stroke(Theme.Color.appBorder, lineWidth: 1)
                        )
                        .shadow(color: .black.opacity(0.06), radius: 10, x: 0, y: 4)

                    if useLiveMap {
                        exploreChip
                            .padding(Spacing.s3)
                    }
                }
                .pointerCardHover()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("contentDetailLocationMapPreview")
            .accessibilityLabel(map.isApproximate ? "Approximate task location map" : "Task location map")
            .accessibilityHint("Opens an interactive map")

            Text(map.footnote)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s5)
        .fullScreenCover(isPresented: $expanded) {
            expandedMap
        }
    }

    private var exploreChip: some View {
        HStack(spacing: 4) {
            Icon(.externalLink, size: 12, strokeWidth: 2.2, color: Theme.Color.appText)
            Text("Explore")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(.ultraThinMaterial)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(Theme.Color.appBorder.opacity(0.7), lineWidth: 1))
    }

    private var expandedMap: some View {
        NavigationStack {
            ZStack(alignment: .topLeading) {
                mapCanvas(interactive: true)
                    .ignoresSafeArea()

                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Button {
                        expanded = false
                    } label: {
                        Icon(.x, size: 16, color: Theme.Color.appText)
                            .frame(width: 36, height: 36)
                            .background(.ultraThinMaterial)
                            .clipShape(Circle())
                            .overlay(Circle().stroke(Theme.Color.appBorder.opacity(0.7), lineWidth: 1))
                            .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("contentDetailLocationMapClose")
                    if WideLayout.isBigScreen, !dynamicTypeSize.isAccessibilitySize, expandedWidth >= 720 {
                        placeCard
                    }
                }
                .padding(.leading, Spacing.s4)
                .padding(.top, Spacing.s3)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { expandedWidth = $0 }
            .navigationBarHidden(true)
        }
        .accessibilityIdentifier("contentDetailLocationMapExpanded")
        .closesOnEscape { expanded = false }
    }

    /// What the map shows, over its corner on a big screen. An approximate spot has no directions; neither has an address,
    /// as on the page: a task's pickup address is not its pin's.
    private var placeCard: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                ContentDetailMapPin(color: map.category.color)
                VStack(alignment: .leading, spacing: 2) {
                    Text(map.isApproximate ? "Approximate area" : "Task location")
                        .pantopusTextStyle(.body)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(map.isApproximate ? "The circle covers about 500 m around the actual location." : map.category.label)
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s0)
            }
            HStack(spacing: Spacing.s2) {
                cardButton("Center map", icon: .locateFixed, identifier: "contentDetailLocationMapCenter") {
                    withAnimation { cameraPosition = Self.cameraPosition(for: map) }
                }
                if !map.isApproximate {
                    cardButton("Directions", icon: .navigation, identifier: "contentDetailLocationMapDirections") {
                        BusinessMapOpen.directions(
                            to: CLLocationCoordinate2D(latitude: map.latitude, longitude: map.longitude),
                            name: "Task location"
                        )
                    }
                }
            }
        }
        .padding(Spacing.s4)
        .frame(width: 320, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("contentDetailLocationMapPlace")
    }

    private func cardButton(
        _ title: String,
        icon: PantopusIcon,
        identifier: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 14, color: Theme.Color.primaryInkStrong)
                Text(title)
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.primaryInkStrong)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    @ViewBuilder
    private func mapCanvas(interactive: Bool) -> some View {
        if useLiveMap {
            Map(position: $cameraPosition, interactionModes: interactive ? [.pan, .zoom] : []) {
                mapAnnotations
            }
            .mapStyle(.standard(pointsOfInterest: .excludingAll))
            .mapControls {
                if interactive {
                    MapCompass()
                    MapScaleView()
                }
            }
        } else {
            staticMapPreview
        }
    }

    @MapContentBuilder
    private var mapAnnotations: some MapContent {
        let coordinate = CLLocationCoordinate2D(latitude: map.latitude, longitude: map.longitude)
        if map.isApproximate {
            MapCircle(center: coordinate, radius: 500)
                .foregroundStyle(Theme.Color.primaryInk.opacity(0.14))
                .stroke(Theme.Color.primary600.opacity(0.85), lineWidth: 2)
        } else {
            Annotation("", coordinate: coordinate, anchor: .center) {
                ContentDetailMapPin(color: map.category.color)
            }
        }
    }

    private var staticMapPreview: some View {
        ZStack {
            LinearGradient(
                colors: [Theme.Color.primary50, Theme.Color.appSurfaceSunken],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            ContentDetailMapPin(color: map.category.color)
        }
    }

    private static func cameraPosition(for map: ContentDetailLocationMap) -> MapCameraPosition {
        let center = CLLocationCoordinate2D(latitude: map.latitude, longitude: map.longitude)
        let spanMeters: CLLocationDistance = map.isApproximate ? 2400 : 900
        return .region(MKCoordinateRegion(
            center: center,
            latitudinalMeters: spanMeters,
            longitudinalMeters: spanMeters
        ))
    }
}

private struct ContentDetailMapPin: View {
    let color: Color

    var body: some View {
        ZStack {
            Circle()
                .fill(color.opacity(0.22))
                .frame(width: 42, height: 42)
            Circle()
                .fill(color)
                .frame(width: 24, height: 24)
                .overlay(Circle().stroke(Color.white, lineWidth: 2.5))
                .shadow(color: .black.opacity(0.28), radius: 3, x: 0, y: 2)
            Icon(.mapPin, size: 11, strokeWidth: 2.4, color: .white)
        }
        .frame(width: 44, height: 44)
        .accessibilityHidden(true)
    }
}

#if DEBUG
#Preview("Location map — exact") {
    ContentDetailLocationMapView(
        map: ContentDetailLocationMap(
            latitude: 45.587,
            longitude: -122.399,
            isApproximate: false,
            footnote: "Drag to pan · pinch to zoom.",
            category: .handyman
        ),
        useLiveMap: false
    )
}
#endif
