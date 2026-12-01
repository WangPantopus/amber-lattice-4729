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

extension ReinventedMapModel {
    /// The maps whose first answer has been looked at (kept here, weakly: the model's own file is at its length limit).
    private static let opened = NSHashTable<ReinventedMapModel>.weakObjects()
    /// Wider than this (degrees of latitude, about 220 km) is far out: nothing in reach fills it.
    private static let farOut = 2.0

    /// The wider first look hearing this map's answers (2026-11-29, `ReinventedFirstLook`).
    private static let looks = NSMapTable<ReinventedMapModel, ReinventedFirstLook>.weakToWeakObjects()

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
