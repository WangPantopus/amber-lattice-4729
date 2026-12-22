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
    let onPin: @MainActor (ExploreEntity) -> Void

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
                        Annotation("", coordinate: entity.coordinate, anchor: .center) {
                            Button {
                                onPin(entity)
                            } label: {
                                ExploreTypedPin(entity: entity, isActive: loaded.selectedId == entity.id)
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("explorePin_\(entity.id)")
                            .accessibilityLabel("\(entity.kind.singularLabel): \(entity.title)")
                        }
                    case let .cluster(cluster):
                        Annotation("", coordinate: marker.coordinate, anchor: .center) {
                            Button {
                                zoomToCluster(cluster)
                            } label: {
                                ExploreClusterDot(cluster: cluster)
                            }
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
                if loaded.isEmpty, let center = viewModel.viewingCenter {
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
    }

    private func zoomToCluster(_ cluster: ExploreCluster) {
        let latDelta = max((cluster.maxLatitude - cluster.minLatitude) * 1.4, 0.004)
        let lonDelta = max((cluster.maxLongitude - cluster.minLongitude) * 1.4, 0.004)
        camera = .region(MKCoordinateRegion(
            center: CLLocationCoordinate2D(
                latitude: (cluster.minLatitude + cluster.maxLatitude) / 2,
                longitude: (cluster.minLongitude + cluster.maxLongitude) / 2
            ),
            span: MKCoordinateSpan(latitudeDelta: latDelta, longitudeDelta: lonDelta)
        ))
        viewModel.setClusterRadius(max(latDelta, lonDelta) * 0.25)
    }
}
