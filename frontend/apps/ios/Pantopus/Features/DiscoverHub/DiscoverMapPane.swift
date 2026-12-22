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

    @State private var map = ExploreMapViewModel(api: .shared, location: LocationWithoutAsking(), followsSavedArea: true)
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
                ExploreMapCanvas(viewModel: map, camera: $camera, listsPinsTogether: true, onPin: onPin)
                    .safeAreaPadding(.top, Self.barRoom)
                    .safeAreaPadding(.bottom, bottomInset)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: map.viewingCenter == nil)
        // Up under the status bar, as a map that fills the screen.
        .ignoresSafeArea(.container, edges: .top)
        .overlay(alignment: .bottom) {
            if let failure {
                failureNote(failure)
                    .padding(.horizontal, Spacing.s3)
                    // Over "Expand map".
                    .padding(.bottom, bottomInset + Spacing.s3 + 44 + Spacing.s2)
            }
        }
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

    /// A read that failed says so: the map alone would look as if nothing were there.
    private var failure: String? {
        guard map.lastReadFailed else { return nil }
        if case let .error(message) = map.state { return message }
        return "Couldn't load everything on the map."
    }

    private func failureNote(_ message: String) -> some View {
        HStack(spacing: Spacing.s2) {
            Text(message)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                Task { await map.load() }
            } label: {
                Text("Try again")
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("discoverHubMapRetry")
        }
        .padding(.horizontal, Spacing.s3)
        .background(Theme.Color.appSurface.opacity(0.96))
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.10), radius: 6, x: 0, y: 3)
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
