//
//  MomentsMapViewModel+Moves.swift
//  Pantopus
//
//  When the map moves by itself (founder, 2026-11-11: "automatically move the
//  map zoomed in or out with some kind of triggering events"), and the rules
//  that keep it from fighting the person: it moves once per thing they did,
//  never while a crowded spot is open, never after they have moved the map
//  themselves, and opening on you it only ever zooms out.
//
//  - The place under a Moment's name, tapped: the map closes in on it.
//  - The viewer closes (a push's Moment included): the last person watched is
//    brought into view when the map isn't showing them.
//  - The map opens on you: what's new just outside the view is framed with
//    you, and with nothing in view at all the nearest Moments are.
//
//  Also here: opening a crowded spot, which the tap on its bubble zooms into.
//

import Foundation
import MapKit
import SwiftUI

extension MomentsMapViewModel {
    // MARK: - A crowded spot

    /// Board M2: the strip shows only this spot, and the pill takes you back.
    /// `camera`: where back goes, when it isn't where the map is now (the open Duo's card had moved it).
    func focus(on cluster: MomentsCluster, from camera: MapCamera? = nil) {
        let title = cluster.placeName ?? areaName ?? "This spot"
        focus = MomentsFocus(
            title: title,
            ringIds: Set(cluster.rings.map(\.id)),
            previousCamera: camera ?? lastCamera,
            latitude: cluster.coordinate.latitude,
            longitude: cluster.coordinate.longitude
        )
    }

    // MARK: - Moves

    /// The place under a Moment's name, tapped in the viewer.
    func showPlace(latitude: Double, longitude: Double) {
        ask(MomentsPlaceRequest(latitude: latitude, longitude: longitude))
    }

    /// The viewer closed on this person: the map shows where that was, when it isn't showing it already. A place
    /// asked for in the same breath (its name tapped, which also closes the viewer) keeps the map.
    func showWatched(_ ring: MomentRingDTO?) {
        guard let ring, !ring.noLocation else { return }
        if let asked = placeRequest, asked.move == .closeIn, Date().timeIntervalSince(asked.askedAt) < 1 { return }
        ask(MomentsPlaceRequest(latitude: ring.latitude, longitude: ring.longitude, move: .intoView))
    }

    /// Called after each read. Once after the map opens on you (the tab opening, "Show my location", "Your home"),
    /// when the camera has settled there, it looks around.
    func lookAroundIfOpening() {
        guard looksAround, focus == nil, let center, let region = lastRegion else { return }
        // The first read can come before the camera reports where it settled: wait for the one after.
        guard region.shows(CLLocationCoordinate2D(latitude: center.latitude, longitude: center.longitude)) else { return }
        looksAround = false
        let nothingInView = !visibleRings.contains { !$0.noLocation }
        Task { [weak self] in await self?.lookAround(from: center, region: region, nothingInView: nothingInView) }
    }

    /// Reads the box the tab's dot counts in (about two miles around you). New Moments there that the map isn't
    /// showing are framed with you. With nothing in view at all it looks further (about 10, then 50 miles) and
    /// frames the nearest.
    private func lookAround(from center: UserCoordinate, region: MKCoordinateRegion, nothingInView: Bool) async {
        var reach = 1.0
        for step in 0..<3 {
            let box = MomentsViewport(
                south: center.latitude - 0.015 * reach,
                west: center.longitude - 0.02 * reach,
                north: center.latitude + 0.015 * reach,
                east: center.longitude + 0.02 * reach,
                zoom: 14 - step * 2
            )
            guard let reply: MomentsMapResponse = try? await MomentsAPI.send(box.endpoint, api: api) else { return }
            // Only what the time filter and "Live now" show is worth a move.
            let since = timeFilter.since(Date())
            let placed = reply.rings
                .filter { !$0.noLocation && (!liveOnly || $0.isLive(at: Date())) }
                .compactMap { $0.posted(since: since) }
            let fresh = placed.filter { ring in !ring.mine && ring.moments.contains { !$0.seen } }
            // With something in view only what's new is worth a move; with nothing, anything is.
            var wanted = fresh.isEmpty && nothingInView ? placed : fresh
            if step > 0 { wanted = Self.nearest(wanted, to: center) }
            if !wanted.isEmpty {
                frame(wanted, around: center, from: region)
                return
            }
            guard nothingInView else { return }
            reach *= 5
        }
    }

    /// Frames these rings with you in the middle, unless the map shows them all already or has been moved since.
    private func frame(_ rings: [MomentRingDTO], around center: UserCoordinate, from region: MKCoordinateRegion) {
        guard self.center == center, focus == nil, let current = lastRegion,
              abs(current.center.latitude - region.center.latitude) < region.span.latitudeDelta * 0.1,
              abs(current.center.longitude - region.center.longitude) < region.span.longitudeDelta * 0.1,
              abs(current.span.latitudeDelta - region.span.latitudeDelta) < region.span.latitudeDelta * 0.2 else { return }
        let outside = rings.contains { !region.shows(CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude)) }
        guard outside else { return }
        let tall = rings.map { abs($0.latitude - center.latitude) }.max() ?? 0
        let wide = rings.map { abs($0.longitude - center.longitude) }.max() ?? 0
        // Room around the farthest one, and never closer in than the map is.
        ask(MomentsPlaceRequest(
            latitude: center.latitude,
            longitude: center.longitude,
            move: .frame(
                latitudeSpan: max(tall * 3.4, region.span.latitudeDelta),
                longitudeSpan: max(wide * 3.4, region.span.longitudeDelta)
            )
        ))
    }

    /// The nearest ring and the ones about as near (within half again its distance).
    private static func nearest(_ rings: [MomentRingDTO], to center: UserCoordinate) -> [MomentRingDTO] {
        func distance(_ ring: MomentRingDTO) -> Double {
            hypot(ring.latitude - center.latitude, (ring.longitude - center.longitude) * cos(center.latitude * .pi / 180))
        }
        guard let closest = rings.map(distance).min() else { return [] }
        return rings.filter { distance($0) <= closest * 1.5 + 0.002 }
    }

    /// What plays after a tapped face: that person's spots, then the others as after a tapped ring.
    func watchQueue(from person: MomentsStripPerson) -> [MomentRingDTO] {
        guard let first = person.rings.first else { return [] }
        let theirs = Set(person.rings.map(\.id))
        return person.rings + watchQueue(from: first).filter { !theirs.contains($0.id) }
    }

    /// What plays after a tapped ring: that ring, then the others shown, new
    /// before watched, nearest to the tapped one first.
    func watchQueue(from tapped: MomentRingDTO) -> [MomentRingDTO] {
        let origin = CLLocationCoordinate2D(latitude: tapped.latitude, longitude: tapped.longitude)
        let cosLat = cos(origin.latitude * .pi / 180)
        let cosLatSq = cosLat * cosLat
        let others = stripRings.filter { $0.id != tapped.id }.sorted { first, second in
            if first.isNew != second.isNew { return first.isNew }
            return Self.distSq(from: origin, cosLatSq: cosLatSq, to: first) < Self.distSq(from: origin, cosLatSq: cosLatSq, to: second)
        }
        return [tapped] + others
    }

    /// "8 new near you" counts people with something new, never yourself.
    nonisolated static func newPeople(in rings: [MomentRingDTO]) -> Int {
        Set(rings.filter { $0.isNew && !$0.mine }.map(\.author.id)).count
    }

    nonisolated static func people(in rings: [MomentRingDTO]) -> Int {
        Set(rings.map(\.author.id)).count
    }
}
