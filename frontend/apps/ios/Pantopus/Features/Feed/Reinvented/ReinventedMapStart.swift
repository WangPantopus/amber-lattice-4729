//
//  ReinventedMapStart.swift
//  Pantopus
//
//  Where the new Pulse's map opens when the filters leave Moments out. Without a fix from the phone the map opens far
//  out and settles on the pins of its first answer; far out the server answers kept Moments only, so with Filters →
//  Posts (or Ask, Spots…) kept on the phone there was nothing to settle on: the map stayed over the continent and the
//  list, which follows it, said "0 here". The map's first answer of its life is looked at once: far out, empty and
//  filtered, the map is moved to where its pins are without the filters, and reads again there with them.
//

import MapKit
import SwiftUI
import UIKit

extension ReinventedMapModel {
    /// The maps whose first answer has been looked at (kept here, weakly: the model's own file is at its length limit).
    private static let opened = NSHashTable<ReinventedMapModel>.weakObjects()
    /// Maps currently resolving their initial town center asynchronously (First Look waits until this completes).
    private static let locating = NSHashTable<ReinventedMapModel>.weakObjects()
    /// Wider than this (degrees of latitude, about 220 km) is far out: nothing in reach fills it.
    private static let farOut = 2.0

    /// The wider first look hearing this map's answers (2026-11-29, `ReinventedFirstLook`).
    private static let looks = NSMapTable<ReinventedMapModel, ReinventedFirstLook>.weakToWeakObjects()

    /// Whether the map is still resolving its starting town coordinate (so First Look waits for it).
    var isLocatingStart: Bool {
        Self.locating.contains(self)
    }

    /// Initial camera position: town scale centered on the phone's cached fix (shifted up into the open half on phones),
    /// matching Android's `OPEN_ZOOM` and Web's zoom 12 instead of MapKit's ~0.7 mi street-level `.userLocation` default.
    static func initialPosition() -> MapCameraPosition {
        guard let here = DeviceLocationProvider.shared.lastKnown() else {
            return .userLocation(fallback: .automatic)
        }
        return .region(townRegion(around: here))
    }

    /// A town-sized region around `coordinate`; on phones, shifted south so the point rests in the open top half above the sheet.
    static func townRegion(around coordinate: CLLocationCoordinate2D) -> MKCoordinateRegion {
        let shift = UIDevice.current.userInterfaceIdiom == .phone ? townSpan.latitudeDelta * 0.18 : 0
        let center = CLLocationCoordinate2D(
            latitude: min(max(coordinate.latitude - shift, -85), 85),
            longitude: coordinate.longitude
        )
        return MKCoordinateRegion(center: center, span: townSpan)
    }

    /// If the map couldn't open directly at town scale (no cached fix yet, or location off for a homeowner), resolve the
    /// phone's fix (only if already authorized, never prompting) or primary Home once and settle at town scale.
    func centerIfNeeded() async {
        guard position.region == nil, !Self.locating.contains(self) else { return }
        let location = DeviceLocationProvider.shared
        guard location.isAuthorized || !RootTabOrder.knownNoHome() else { return }
        Self.locating.add(self)
        let target = await Self.startPoint(location)
        Self.locating.remove(self)
        guard let target, !position.positionedByUser, !moving, !atlas, ReinventedSearchedPlace.shared.place == nil else {
            // Stays where it opened: the first look waited for this, so it looks at the answers already in.
            Self.looks.object(forKey: self)?.check()
            return
        }
        // Moved: the first look looks at the answer for where the map lands (`answer(_:in:)`), never the old view's.
        if let open = ReinventedSearchedPlace.shared.lastOpen, shownRegion != nil {
            flyTown(to: target, into: open)
        } else {
            position = .region(Self.townRegion(around: target))
        }
    }

    /// Where a map that opened without a cached fix starts: the phone's fix when location is already allowed (never
    /// asked here), else the person's Home; nil when neither is known.
    private static func startPoint(_ location: DeviceLocationProvider) async -> CLLocationCoordinate2D? {
        if location.isAuthorized {
            if let cached = location.lastKnown() { return cached }
            guard let fix = await location.requestCurrent(timeoutSeconds: 3) else { return nil }
            return CLLocationCoordinate2D(latitude: fix.latitude, longitude: fix.longitude)
        }
        guard let home = await MomentsMapViewModel.homeCoordinate(store: ScreenStore.store(for: .shared)) else { return nil }
        return CLLocationCoordinate2D(latitude: home.latitude, longitude: home.longitude)
    }

    /// Maps whose When the wider first look widened for this visit only (`pick(time:persist: false)`). The kept When is
    /// not put back over it each time Pulse shows again (from a post, another tab); the person's own pick ends it.
    private static let visitTimed = NSHashTable<ReinventedMapModel>.weakObjects()

    /// The When kept on this phone (`ReinventedPulseFilterStore`), unless this visit's first look widened it.
    func pickKept(time: String) {
        guard !Self.visitTimed.contains(self) else { return }
        pick(time: time)
    }

    /// A new When: kept with the filters, per person on this phone, or (the first look's widening) for this visit only.
    func keep(time: String, persist: Bool) {
        if persist {
            Self.visitTimed.remove(self)
            ReinventedPulseFilterStore.shared.set(time: time)
        } else {
            Self.visitTimed.add(self)
        }
    }

    /// Widens the map ~2.5x around its current center (used by the empty state's "Zoom out" button).
    func zoomOut() {
        guard let current = shownRegion else { return }
        let latDelta = min(max(current.span.latitudeDelta * 2.5, Self.townSpan.latitudeDelta), 120)
        let lngDelta = min(max(current.span.longitudeDelta * 2.5, Self.townSpan.longitudeDelta), 180)
        let next = MKCoordinateRegion(
            center: current.center,
            span: MKCoordinateSpan(latitudeDelta: latDelta, longitudeDelta: lngDelta)
        )
        withAnimation(.easeInOut(duration: 0.5)) {
            position = .region(next)
        }
    }

    func watch(_ look: ReinventedFirstLook) {
        Self.looks.setObject(look, forKey: self)
    }

    /// The person moved the map themselves (My place): the wider first look drops its answer.
    func lookMoved() {
        Self.looks.object(forKey: self)?.moved()
    }

    /// The map's answer, or nil when it can't be read or is dropped because the map is moving to where things are.
    func answer(_ data: Data, in region: MKCoordinateRegion) -> ReinventedMapResponse? {
        guard let map = try? JSONDecoder().decode(ReinventedMapResponse.self, from: data) else { return nil }
        let look = Self.looks.object(forKey: self)
        // Moved to where its pins are without the filters: that is this visit's first look, so no wider one.
        if opensFarOut(map, region) {
            look?.moved()
            return nil
        }
        look?.mapAnswered(map, in: region)
        return map
    }

    /// The first answer of this map's life. True when it is dropped because the map is being moved to where things are
    /// (it reads again where it lands); false for every other answer.
    func opensFarOut(_ answer: ReinventedMapResponse, _ region: MKCoordinateRegion) -> Bool {
        guard !Self.opened.contains(self) else { return false }
        Self.opened.add(self)
        let empty = answer.rings.isEmpty && answer.marks.isEmpty && answer.kept.isEmpty && answer.tickets.isEmpty
        guard empty, filters != nil, region.span.latitudeDelta > Self.farOut else { return false }
        Task { await settleWhereThingsAre(in: region) }
        return true
    }

    /// Moves the map over the pins the same area has without the filters. Nothing there either: it stays.
    private func settleWhereThingsAre(in region: MKCoordinateRegion) async {
        let box = ReinventedMapBox(region)
        let endpoint = ReinventedEndpoints.map(
            south: box.south,
            west: box.west,
            north: box.north,
            east: box.east,
            time: time,
            filters: nil
        )
        guard let map: ReinventedMapResponse = try? await APIClient.shared.request(endpoint) else { return }
        // Only a map still where it opened is moved. An answer that came after the person had moved it themselves (a pinch
        // toward their town, a place searched, "See what's near me", My Atlas) flew it away from where they had just gone.
        guard !position.positionedByUser, !moving, !atlas, ReinventedSearchedPlace.shared.place == nil, let shown = shownRegion,
              ReinventedMapBox.near(shown.center, region.center),
              abs(shown.span.latitudeDelta - region.span.latitudeDelta) < 1e-4 else { return }
        let pins = map.rings.filter { !$0.noLocation }.map(Item.ring) + map.marks.map(Item.mark) + map.kept.map(Item.kept)
        let latitudes = pins.map(\.coordinate.latitude)
        let longitudes = pins.map(\.coordinate.longitude)
        guard let south = latitudes.min(), let north = latitudes.max(),
              let west = longitudes.min(), let east = longitudes.max() else { return }
        let target = MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (south + north) / 2, longitude: (west + east) / 2),
            span: MKCoordinateSpan(
                latitudeDelta: max((north - south) * 1.3, 0.04),
                longitudeDelta: max((east - west) * 1.3, 0.04)
            )
        )
        withAnimation(.easeInOut(duration: 0.6)) { position = .region(target) }
    }
}
