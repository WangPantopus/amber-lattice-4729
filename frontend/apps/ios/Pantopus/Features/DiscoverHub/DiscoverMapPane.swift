//
//  DiscoverMapPane.swift
//  Pantopus
//
//  Discover on a big screen: the map right of the cards, as tall as the screen
//  (from the fold on the open iPhone Duo held sideways), in place of the
//  strip a phone has over them. It is Explore's map of the same area, with the same
//  pins; until the area is known, the drawn map stands in for it. A Home has no page
//  to open, so its pin shows a card on the map. Moved away from its area, the map has a
//  button back.
//

import MapKit
import SwiftUI

/// What the map keeps while its pane is away (the Duo folded or upright, a narrow window).
@MainActor
@Observable
final class DiscoverMapMemory {
    /// Made when the pane first shows: a phone never makes one.
    @ObservationIgnored private(set) lazy var map = ExploreMapViewModel(
        api: .shared,
        location: LocationWithoutAsking(),
        followsSavedArea: true
    )
    /// Where the person left the map, and the area it was last put on.
    @ObservationIgnored fileprivate var lastCamera: MapCamera?
    @ObservationIgnored fileprivate var framed: UserCoordinate?

    /// The map's five nearest posts, for the cards beside it.
    var nearestPosts: [ExploreEntity] {
        guard map.viewingCenter != nil, case let .loaded(loaded) = map.state else { return [] }
        return Array(loaded.entities.filter { $0.kind == .post }.prefix(5))
    }
}

struct DiscoverMapPane: View {
    /// What covers the map's edges: the status bar, the Duo's side tab bar, an iPad's bottom one.
    let insets: EdgeInsets
    let memory: DiscoverMapMemory
    /// The Posts chip over the cards is on: the map shows posts alone too. It has none of the other chips' pins.
    let postsOnly: Bool
    let onPin: @MainActor (ExploreEntity) -> Void
    let onOpenMap: () -> Void

    @State private var camera: MapCameraPosition
    /// The map was moved or zoomed away from its area.
    @State private var isAway = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(
        insets: EdgeInsets,
        memory: DiscoverMapMemory,
        postsOnly: Bool,
        onPin: @escaping @MainActor (ExploreEntity) -> Void,
        onOpenMap: @escaping () -> Void
    ) {
        self.insets = insets
        self.memory = memory
        self.postsOnly = postsOnly
        self.onPin = onPin
        self.onOpenMap = onOpenMap
        // A pane that is back opens where the last one was left.
        _camera = State(initialValue: memory.lastCamera.map { .camera($0) } ?? .automatic)
    }

    private var map: ExploreMapViewModel {
        memory.map
    }

    var body: some View {
        ZStack {
            if map.viewingCenter == nil {
                DiscoverCompactMapPreview(pins: [], cluster: nil, onOpenMap: onOpenMap)
                    .transition(.opacity)
            } else {
                ExploreMapCanvas(viewModel: map, camera: $camera, listsPinsTogether: true, onPin: open)
                    .onMapCameraChange(frequency: .onEnd) { seen in
                        memory.lastCamera = seen.camera
                        isAway = map.viewingCenter.map { Self.isAway(from: $0, in: seen.region) } ?? false
                    }
                    .safeAreaPadding(.top, insets.top)
                    .safeAreaPadding(.trailing, insets.trailing)
                    .safeAreaPadding(.bottom, insets.bottom)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: map.viewingCenter == nil)
        // Up under the status bar and out under the Duo's side tab bar, as a map that fills the screen.
        .ignoresSafeArea(.container, edges: [.top, .trailing])
        .overlay(alignment: .bottom) {
            VStack(spacing: Spacing.s2) {
                if let words = note { noteCard(words) }
                if let home = markedHome { homeCard(home) }
            }
            .padding(.horizontal, Spacing.s3)
            // Over "Expand map".
            .padding(.bottom, insets.bottom + Spacing.s3 + 44 + Spacing.s2)
        }
        .overlay(alignment: .topTrailing) {
            if isAway, map.viewingCenter != nil {
                areaButton
                    .padding(.top, Spacing.s1)
                    .padding(.trailing, Spacing.s3)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: isAway)
        .onChange(of: postsOnly, initial: true) { _, postsOnly in map.selectKind(postsOnly ? .post : nil) }
        .onChange(of: map.viewingCenter, initial: true) { _, center in
            guard let center, center != memory.framed || memory.lastCamera == nil else { return }
            memory.framed = center
            memory.lastCamera = nil
            camera = .region(ExploreMapCanvas.region(around: center))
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

    /// The pin stays marked, so it is found again on the way back.
    private func open(_ entity: ExploreEntity) {
        map.selectEntity(entity.id)
        onPin(entity)
    }

    /// The Home whose pin was tapped, while it is marked.
    private var markedHome: ExploreEntity? {
        guard case let .loaded(loaded) = map.state, let id = loaded.selectedId else { return nil }
        return loaded.entities.first { $0.id == id && $0.kind == .home }
    }

    /// The area's middle is out by the map's edge or past it, or the map is zoomed well in or out of the look it opened
    /// with.
    private static func isAway(from area: UserCoordinate, in seen: MKCoordinateRegion) -> Bool {
        let look = ExploreMapCanvas.region(around: area).span
        // That look fits one side of the map and leaves the other longer.
        let zoom = min(seen.span.latitudeDelta / look.latitudeDelta, seen.span.longitudeDelta / look.longitudeDelta)
        return abs(seen.center.latitude - area.latitude) > seen.span.latitudeDelta / 3
            || abs(seen.center.longitude - area.longitude) > seen.span.longitudeDelta / 3
            || zoom < 0.5 || zoom > 2.5
    }

    /// The map as it opened, its pins gathered again.
    private func backToArea() {
        guard let area = map.viewingCenter else { return }
        let look = ExploreMapCanvas.region(around: area)
        map.setClusterRadius(ExploreMapCanvas.radius(for: look.span))
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.35)) { camera = .region(look) }
    }

    private var areaButton: some View {
        Button(action: backToArea) {
            Icon(.locateFixed, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .background(Circle().fill(Theme.Color.appSurface.opacity(0.96)))
                .overlay(Circle().stroke(Theme.Color.appBorder, lineWidth: 1))
                .shadow(color: .black.opacity(0.10), radius: 6, x: 0, y: 3)
                .contentShape(Circle())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back to your area")
        .accessibilityIdentifier("discoverHubMapArea")
    }

    /// What the map can't say by itself: a read that failed, no area to look at, or an area with nothing in it yet.
    private var note: String? {
        if map.lastReadFailed {
            if map.hasNoArea { return "Choose an area in Pulse, or expand the map to use your location." }
            return map.viewingCenter == nil ? "Couldn't load the map." : "Couldn't load everything on the map."
        }
        guard map.viewingCenter != nil, !map.hasUnresolvedRead, case let .loaded(loaded) = map.state, loaded.isEmpty else {
            return nil
        }
        return "No posts here yet."
    }

    /// Reading again helps only where a read failed.
    private var canRetry: Bool {
        map.lastReadFailed && !map.hasNoArea
    }

    private func noteCard(_ message: String) -> some View {
        mapCard {
            Text(message)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            if canRetry {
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
        }
    }

    /// Where the marked Home is, in the words of Explore's own card.
    private func homeCard(_ home: ExploreEntity) -> some View {
        mapCard {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text(home.title)
                    .pantopusTextStyle(.small)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                Text("\(home.metaLead) · \(home.distanceLabel)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, Spacing.s2)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("discoverHubMapHome")
            Button {
                map.selectEntity(nil)
            } label: {
                Icon(.x, size: 16, strokeWidth: 2, color: Theme.Color.appTextMuted)
                    .frame(width: 44, height: 44)
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
        }
    }

    private func mapCard(@ViewBuilder _ content: () -> some View) -> some View {
        HStack(spacing: Spacing.s2) { content() }
            .frame(minHeight: 44)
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
