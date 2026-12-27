//
//  ExploreMapCanvas.swift
//  Pantopus
//
//  Explore's map: its pins, the clusters, where you are, and the empty
//  area's ring. Explore puts its pill, controls and list over it; Discover
//  shows it beside its cards on a big screen.
//

import CoreLocation
import MapKit
import SwiftUI

struct ExploreMapCanvas: View {
    let viewModel: ExploreMapViewModel
    @Binding var camera: MapCameraPosition
    /// No list beside this map: a cluster that no zoom takes apart lists its pins in a menu.
    var listsPinsTogether = false
    let onPin: @MainActor (ExploreEntity) -> Void

    /// Without a list beside it nothing says the map is still being read, so its ring waits for the answer.
    private var waitsForRead: Bool {
        listsPinsTogether && viewModel.hasUnresolvedRead
    }

    /// The map's first look at an area.
    static func region(around coord: UserCoordinate) -> MKCoordinateRegion {
        MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: coord.latitude, longitude: coord.longitude),
            span: MKCoordinateSpan(latitudeDelta: 0.024, longitudeDelta: 0.024)
        )
    }

    var body: some View {
        Map(position: $camera, interactionModes: [.pan, .zoom]) {
            if case let .loaded(loaded) = viewModel.state {
                ForEach(loaded.markers) { marker in
                    switch marker {
                    case let .entity(entity):
                        if entity.isArea {
                            MapCircle(center: entity.coordinate, radius: 500)
                                .foregroundStyle(entity.kind.color.opacity(loaded.selectedId == entity.id ? 0.16 : 0.08))
                                .stroke(entity.kind.color.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
                        }
                        Annotation("", coordinate: entity.coordinate, anchor: .center) {
                            Button {
                                onPin(entity)
                            } label: {
                                ExploreTypedPin(entity: entity, isActive: loaded.selectedId == entity.id)
                                    .pointerLift(cornerRadius: Radii.pill)
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("explorePin_\(entity.id)")
                            .accessibilityLabel("\(entity.kind.singularLabel): \(entity.title)")
                        }
                    case let .cluster(cluster):
                        Annotation("", coordinate: marker.coordinate, anchor: .center) {
                            clusterDot(cluster)
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("exploreCluster_\(cluster.id)")
                                .accessibilityLabel("Cluster of \(cluster.count) nearby pins")
                        }
                    }
                }
                if let coord = loaded.userCoordinate {
                    Annotation(
                        "",
                        coordinate: CLLocationCoordinate2D(latitude: coord.latitude, longitude: coord.longitude),
                        anchor: .center
                    ) {
                        ExploreYouAreHereDot()
                            .accessibilityLabel("You are here")
                    }
                }
                if loaded.isEmpty, !waitsForRead, let center = viewModel.viewingCenter {
                    MapCircle(
                        center: CLLocationCoordinate2D(latitude: center.latitude, longitude: center.longitude),
                        radius: 800
                    )
                    .foregroundStyle(Theme.Color.primaryInk.opacity(0.05))
                    .stroke(
                        Theme.Color.primary600.opacity(0.45),
                        style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])
                    )
                }
            }
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        // Collapse the constantly-changing MapKit a11y subtree to a single
        // labeled element (same rationale as the Nearby map) — the sheet
        // list stays the accessible affordance for the entities.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Explore map")
        .accessibilityHint(listsPinsTogether ? "Expand map lists what is on it" : "")
    }

    @ViewBuilder
    private func clusterDot(_ cluster: ExploreCluster) -> some View {
        let together = listsPinsTogether
            ? viewModel.pinsStayingTogether(in: cluster, radiusDegrees: Self.radius(for: Self.span(of: cluster)))
            : []
        if together.isEmpty {
            Button {
                zoomToCluster(cluster)
            } label: {
                ExploreClusterDot(cluster: cluster)
                    .pointerLift(cornerRadius: Radii.pill)
            }
        } else {
            Menu {
                ForEach(together) { entity in
                    Button {
                        onPin(entity)
                    } label: {
                        // A post without a title brings all its words.
                        Text(entity.title.prefix(80))
                        Text(entity.metaLead)
                    }
                }
            } label: {
                ExploreClusterDot(cluster: cluster)
                    .pointerLift(cornerRadius: Radii.pill)
            }
        }
    }

    private static func span(of cluster: ExploreCluster) -> MKCoordinateSpan {
        MKCoordinateSpan(
            latitudeDelta: max((cluster.maxLatitude - cluster.minLatitude) * 1.4, 0.004),
            longitudeDelta: max((cluster.maxLongitude - cluster.minLongitude) * 1.4, 0.004)
        )
    }

    static func radius(for span: MKCoordinateSpan) -> Double {
        max(span.latitudeDelta, span.longitudeDelta) * 0.25
    }

    private func zoomToCluster(_ cluster: ExploreCluster) {
        let span = Self.span(of: cluster)
        camera = .region(MKCoordinateRegion(
            center: CLLocationCoordinate2D(
                latitude: (cluster.minLatitude + cluster.maxLatitude) / 2,
                longitude: (cluster.minLongitude + cluster.maxLongitude) / 2
            ),
            span: span
        ))
        viewModel.setClusterRadius(Self.radius(for: span))
    }
}
