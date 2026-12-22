//
//  ReinventedMapStart.swift
//  Pantopus
//
//  Where the new Pulse's map opens, and where it goes from there by itself. Every position is one this file or the model
//  sets: the map never frames its own pins. It used to, wherever the phone had no fix (`.userLocation(fallback:
//  .automatic)`): the pins it framed are groups worked out from the zoom, so framing them changed the zoom, which
//  changed the groups, which were framed again. For some sets of pins that never settled, all on the main thread, and
//  iOS ended the app (the App Store's 2.2.0, 2026-12-03).
//
//  - The phone's last fix is known: the map opens on the person's town at once.
//  - It is not: the map opens on the globe, turned to the person's side of the world, and is taken once to where they
//    are (location allowed: the fix, waited for up to 3 seconds), else to their Home's town. Nothing is read for the
//    globe meanwhile. With neither it stays on the globe and is taken once to where its first pins are; "See what's
//    near me" asks for the location on a tap (`ReinventedNearMeChip`).
//  - Location allowed later (the chip, or Settings and back): the map is taken to the person once, unless they have
//    moved it by hand, lit a pin, searched a place or opened My Atlas.
//
//  With the filters leaving Moments out there may be nothing to settle on far out: the first answer of the map's life is
//  looked at once, and far out, empty and filtered, the map is moved to where its pins are without the filters.
//

import MapKit
import SwiftUI
import UIKit

/// How a map opened and what is still to come of it (`ReinventedMapModel.start`).
struct ReinventedMapOpening {
    /// It opened on the globe and may yet be taken to the person or their Home: the globe's own area is not read
    /// meanwhile, and the wider first look waits.
    var locating = false
    /// It opened on the globe and no position has been set since: by the map itself (`left()`), or by the person's hand
    /// (the position then says so). Kept as a fact of its own, never read back from the camera's numbers.
    var onGlobe = false
    /// The lookup is out (one at a time).
    var looking = false
    /// The globe's rest, held back while `locating`.
    var held: MKCoordinateRegion?
    /// When the globe first came to rest on screen: it is left there a moment before the map flies in (`showGlobeFirst`).
    var restedAt: Date?
    /// The map has been taken somewhere from the globe it opened on (the person, their Home, its first pins).
    var flown = false
    /// Location was not allowed when it opened, and the map has not been taken to the person since.
    var withoutLocation = false
    /// The flight out takes the person somewhere new (from the opening globe to its pins, or to where they are): nobody has
    /// read the list there, so it starts at its top, not at the row that was first on the screen.
    var fresh = false
}

/// The Home, or the limit, whichever comes first: the one who waits is answered once.
@MainActor
private final class ReinventedFirstAnswer {
    var waiting: CheckedContinuation<UserCoordinate?, Never>?

    func give(_ home: UserCoordinate?) {
        waiting?.resume(returning: home)
        waiting = nil
    }
}

extension ReinventedMapModel {
    /// The maps whose first answer has been looked at.
    private static let opened = NSHashTable<ReinventedMapModel>.weakObjects()
    /// Wider than this (degrees of latitude, about 220 km) is far out: nothing in reach fills it.
    private static let farOut = 2.0
    /// The opening flight, from the globe down to a town: long enough to see the world turn into the place.
    private static let flyInSeconds = 1.4
    /// How long the globe is on screen before that flight, at least: time for its picture to be drawn and seen.
    private static let globeSeconds = 1.6

    /// The wider first look hearing this map's answers (2026-11-29, `ReinventedFirstLook`).
    private static let looks = NSMapTable<ReinventedMapModel, ReinventedFirstLook>.weakToWeakObjects()

    // MARK: - Opening

    /// The globe a map opens on without a fix: seen whole, turned to the meridian the phone's clock is set by.
    static let globeStart: MapCameraPosition = .camera(MapCamera(centerCoordinate: globeCentre(), distance: 23_000_000))

    static func globeCentre(zone: TimeZone = .current, now: Date = Date()) -> CLLocationCoordinate2D {
        let hours = (Double(zone.secondsFromGMT(for: now)) - zone.daylightSavingTimeOffset(for: now)) / 3600
        return CLLocationCoordinate2D(latitude: 35, longitude: min(max(hours * 15, -180), 180))
    }

    /// Initial camera position. The first time Pulse is seen on this phone it opens on the globe, whatever is already
    /// known, and is flown in from there (the founder, 2026-12-03: the globe at the very beginning, then the zoom in to
    /// where they are). After that it opens at once where it can: town scale centered on the phone's cached fix (shifted
    /// up into the open half on phones), matching Android's `OPEN_ZOOM` and Web's zoom 12; with location off, on the
    /// town of the Home this phone already holds; with neither, the globe.
    static func initialPosition() -> MapCameraPosition {
        guard UserDefaults.standard.bool(forKey: globeSeenKey) else { return globeStart }
        let location = DeviceLocationProvider.shared
        if let here = location.lastKnown() { return .region(townRegion(around: here)) }
        if !location.isAuthorized, let home = HomesStoreReads.peekMyHomes()?.value.homes.lazy.compactMap(\.location).first {
            return .region(townRegion(around: CLLocationCoordinate2D(latitude: home.latitude, longitude: home.longitude)))
        }
        return globeStart
    }

    /// Kept on this phone once Pulse's map has been on screen: every later open may skip the globe.
    private static let globeSeenKey = "pulse.reinvented.map.seen"

    /// The map came to rest on screen for the first time on this phone.
    static func noteSeen() {
        if !UserDefaults.standard.bool(forKey: globeSeenKey) { UserDefaults.standard.set(true, forKey: globeSeenKey) }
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

    /// Once, as the map is made. One that opens on the globe draws it from its first frame, and holds its reads while
    /// there is somewhere for it to go: the phone's fix when location is allowed, else the person's Home.
    func prepareOpening() {
        let location = DeviceLocationProvider.shared
        start.withoutLocation = !location.isAuthorized
        guard position == Self.globeStart else { return }
        start.onGlobe = true
        globe.startOnGlobe()
        start.locating = location.isAuthorized || !RootTabOrder.knownNoHome()
    }

    /// Whether the map is still finding where it starts (the wider first look waits for it).
    var isLocatingStart: Bool {
        start.locating
    }

    /// Still on the globe it opened on: not moved by the person, nor taken anywhere by the map itself.
    var restsOnOpeningGlobe: Bool {
        start.onGlobe && !position.positionedByUser
    }

    /// True while the opening globe waits to know where the map starts: its rest is kept for then. The lookup is started
    /// from here as well, so the hold never depends on who else asks for it.
    func holdsRest(_ region: MKCoordinateRegion) -> Bool {
        guard start.locating else { return false }
        start.held = region
        if !start.looking { Task { await centerIfNeeded() } }
        return true
    }

    /// Takes the map to where the person is, or to their Home, when it has not been there: each time Pulse shows and each
    /// time the app comes back to the front (location may have been allowed meanwhile). Location is never asked for here.
    func centerIfNeeded() async {
        guard !start.looking else { return }
        let location = DeviceLocationProvider.shared
        guard wantsStart(location), location.isAuthorized || !RootTabOrder.knownNoHome() else { return settleStart() }
        start.looking = true
        let found = await Self.startPoint(location)
        // A place known at once (a fix the phone holds) sent the map off before the globe had been drawn: the first
        // thing on screen was the town. The globe is given its moment first.
        if found != nil, restsOnOpeningGlobe, !UIAccessibility.isReduceMotionEnabled { await showGlobeFirst() }
        start.looking = false
        guard let found, wantsStart(location) else { return settleStart() }
        let fromGlobe = restsOnOpeningGlobe
        start.flown = true
        if found.isPhone { start.withoutLocation = false }
        // The globe's own rest is dropped: the landing is what is read, and what the first look looks at.
        start.locating = false
        start.held = nil
        start.fresh = true
        fly(Self.townRegion(around: found.point), seconds: fromGlobe ? Self.openingSeconds : 0.6)
    }

    /// How long an opening move from the globe takes: none with Reduce Motion on (the map is shown there at once).
    private static var openingSeconds: Double {
        UIAccessibility.isReduceMotionEnabled ? 0 : flyInSeconds
    }

    /// Waits until the globe has been on screen for `globeSeconds` (from its first rest; a map that never comes to rest,
    /// off screen, is waited for three seconds at most).
    private func showGlobeFirst() async {
        var waits = 0
        while start.restedAt == nil, waits < 30, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(100))
            waits += 1
        }
        guard let rested = start.restedAt else { return }
        let left = Self.globeSeconds - Date().timeIntervalSince(rested)
        if left > 0 { try? await Task.sleep(for: .seconds(left)) }
    }

    /// The map may still be taken to the person or their Home: it rests on the globe it opened on, or location was
    /// allowed after it opened and the person has not since moved the map by hand or lit a pin. Never in My Atlas or
    /// over a searched place.
    private func wantsStart(_ location: DeviceLocationProvider) -> Bool {
        guard !atlas, ReinventedSearchedPlace.shared.place == nil else { return false }
        if restsOnOpeningGlobe { return !start.flown }
        return start.withoutLocation && location.isAuthorized && !position.positionedByUser && focused == nil
    }

    /// The map stays where it is (no fix, no Home, or the person got there first): what the opening globe held back is
    /// read now, and the first look, which waited for this, looks at the answers.
    private func settleStart() {
        guard start.locating else { return }
        start.locating = false
        if let held = start.held {
            start.held = nil
            moved(to: held)
        }
        Self.looks.object(forKey: self)?.check()
    }

    /// Where a map that opened without a fix starts: the phone's fix when location is already allowed (never asked
    /// here), else the person's Home; nil when neither is known within 3 seconds.
    private static func startPoint(_ location: DeviceLocationProvider) async -> (point: CLLocationCoordinate2D, isPhone: Bool)? {
        if location.isAuthorized {
            if let cached = location.lastKnown() { return (cached, true) }
            if let fix = await location.requestCurrent(timeoutSeconds: 3) {
                return (CLLocationCoordinate2D(latitude: fix.latitude, longitude: fix.longitude), true)
            }
        }
        guard !RootTabOrder.knownNoHome(), let home = await homeWithin(seconds: 3) else { return nil }
        return (CLLocationCoordinate2D(latitude: home.latitude, longitude: home.longitude), false)
    }

    /// The person's Home, when the phone holds it or the server answers in time: a slow read never holds the map back.
    private static func homeWithin(seconds: Double) async -> UserCoordinate? {
        let first = ReinventedFirstAnswer()
        return await withCheckedContinuation { continuation in
            first.waiting = continuation
            Task { await first.give(MomentsMapViewModel.homeCoordinate(store: ScreenStore.store(for: .shared))) }
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                first.give(nil)
            }
        }
    }

    /// A map still on the globe it opened on, with no fix and no Home to go to, is taken once to where its pins are, as
    /// it used to settle by framing them itself. True when it flies.
    private func settlesOnPins(_ answer: ReinventedMapResponse) -> Bool {
        guard restsOnOpeningGlobe, !start.flown, !atlas, ReinventedSearchedPlace.shared.place == nil,
              let pins = Self.area(of: answer, least: Self.townSpan) else { return false }
        start.flown = true
        start.fresh = true
        flyFit(pins, into: ReinventedSearchedPlace.shared.lastOpen, seconds: Self.openingSeconds)
        return true
    }

    /// The box that holds an answer's pins, at least `least` across; nil without pins.
    private static func area(of answer: ReinventedMapResponse, least: MKCoordinateSpan) -> ReinventedNearestResponse.Box? {
        let pins = answer.rings.filter { !$0.noLocation }.map(Item.ring) + answer.marks.map(Item.mark) + answer.kept.map(Item.kept)
        let latitudes = pins.map(\.coordinate.latitude)
        let longitudes = pins.map(\.coordinate.longitude)
        guard let south = latitudes.min(), let north = latitudes.max(),
              let west = longitudes.min(), let east = longitudes.max() else { return nil }
        // `flyFit` adds air around the box (1.3): a single pin, or pins on one street, still open a town.
        let padLat = max(0, least.latitudeDelta / 1.3 - (north - south)) / 2
        let padLng = max(0, least.longitudeDelta / 1.3 - (east - west)) / 2
        return ReinventedNearestResponse.Box(south: south - padLat, west: west - padLng, north: north + padLat, east: east + padLng)
    }

    // MARK: - The When, kept or for this visit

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
        let wider = MKCoordinateRegion(
            center: current.center,
            span: MKCoordinateSpan(latitudeDelta: latDelta, longitudeDelta: lngDelta)
        )
        fly(wider, seconds: 0.5)
    }

    // MARK: - The first look, and the map's answers

    func watch(_ look: ReinventedFirstLook) {
        Self.looks.setObject(look, forKey: self)
    }

    /// The person moved the map themselves (My place, "See what's near me"): the wider first look drops its answer, and
    /// the map is not taken anywhere by itself any more.
    func lookMoved() {
        start.flown = true
        start.withoutLocation = false
        Self.looks.object(forKey: self)?.moved()
    }

    /// The map's answer as it is taken, or nil when it is dropped because the map is moving to where things are.
    func answer(_ map: ReinventedMapResponse, in region: MKCoordinateRegion) -> ReinventedMapResponse? {
        let look = Self.looks.object(forKey: self)
        // Moved to where its pins are without the filters: that is this visit's first look, so no wider one.
        if opensFarOut(map, region) {
            look?.moved()
            return nil
        }
        // Taken from the opening globe to its pins: they are drawn as it flies, and no wider look follows.
        if settlesOnPins(map) {
            look?.moved()
        } else {
            look?.mapAnswered(map, in: region)
        }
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
        start.flown = true
        fly(MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (south + north) / 2, longitude: (west + east) / 2),
            span: MKCoordinateSpan(
                latitudeDelta: max((north - south) * 1.3, 0.04),
                longitudeDelta: max((east - west) * 1.3, 0.04)
            )
        ))
    }

    // MARK: - Rests

    /// A real area: finite numbers and a size. The globe turned to open sky, or a screen with no size yet, gives none.
    static func isArea(_ region: MKCoordinateRegion) -> Bool {
        [region.center.latitude, region.center.longitude, region.span.latitudeDelta, region.span.longitudeDelta]
            .allSatisfy(\.isFinite) && region.span.latitudeDelta > 0 && region.span.longitudeDelta > 0
    }

    /// The same view, to a millionth of its own height (never held to less than a centimetre).
    static func same(_ one: MKCoordinateRegion, _ other: MKCoordinateRegion) -> Bool {
        let slack = max(1e-7, one.span.latitudeDelta * 1e-6)
        return abs(one.center.latitude - other.center.latitude) < slack && abs(one.center.longitude - other.center.longitude) < slack
            && abs(one.span.latitudeDelta - other.span.latitudeDelta) < slack
            && abs(one.span.longitudeDelta - other.span.longitudeDelta) < slack
    }
}
