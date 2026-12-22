//
//  DiscoverMapPane.swift
//  Pantopus
//
//  Discover on a big screen: the map beside the cards, as tall as the screen
//  (to the fold on the open iPhone Duo held sideways), in place of the strip
//  a phone has over them. It is Explore's map of the same area, with the same
//  pins; until the area is known, the drawn map stands in for it.
//

import MapKit
import SwiftUI

struct DiscoverMapPane: View {
    /// What the tab bar covers at the bottom.
    let bottomInset: CGFloat
    let onPin: @MainActor (ExploreEntity) -> Void
    let onOpenMap: () -> Void

    @State private var map = ExploreMapViewModel(api: .shared, location: LocationWithoutAsking())
    @State private var camera: MapCameraPosition = .automatic
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The room the bar over the map takes, where no pin is framed.
    private static let barRoom: CGFloat = 68

    var body: some View {
        ZStack {
            if map.viewingCenter == nil {
                DiscoverCompactMapPreview(pins: [], cluster: nil, onOpenMap: onOpenMap)
                    .transition(.opacity)
            } else {
                ExploreMapCanvas(viewModel: map, camera: $camera, onPin: onPin)
                    .safeAreaPadding(.top, Self.barRoom)
                    .safeAreaPadding(.bottom, bottomInset)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: map.viewingCenter == nil)
        // Up under the status bar, as a map that fills the screen.
        .ignoresSafeArea(.container, edges: .top)
        .onChange(of: map.viewingCenter, initial: true) { _, center in
            if let center { camera = .region(ExploreMapCanvas.region(around: center)) }
        }
        // Read, checked again and put away as on Explore: Homes' pins are never kept off screen.
        .onDisappear { map.suspend() }
        .refreshesOnStoreChange(
            affects: { map.isAffected(by: $0) },
            recheckOnAttach: true,
            onBackground: {
                map.suspend()
                return true
            },
            perform: { await map.load() }
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("discoverHubMapPreview")
    }
}

/// The device's location, never with the system's question: a map that opens by itself beside the cards doesn't ask for it.
/// "Expand map" opens Explore, which does.
private final class LocationWithoutAsking: LocationProviding {
    private let device = DeviceLocationProvider.shared

    func cachedCoordinate() -> UserCoordinate? {
        device.cachedCoordinate()
    }

    func requestCurrent(timeoutSeconds: TimeInterval) async -> UserCoordinate? {
        guard await device.canLocateWithoutAsking else { return nil }
        return await device.requestCurrent(timeoutSeconds: timeoutSeconds)
    }

    @MainActor var canLocateWithoutAsking: Bool {
        device.canLocateWithoutAsking
    }
}
