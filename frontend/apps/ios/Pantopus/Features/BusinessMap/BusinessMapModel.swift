//
//  BusinessMapModel.swift
//  Pantopus
//
//  The business map (build contract §1 and §5): the map, what it holds, and where it goes. It reads
//  `GET /api/businesses/map?listings=1` each time the map comes to rest, 350 ms after, as the Pulse map does; the
//  server says whether the view is listing pins, count cells or "zoom in" (`listings_mode`), and the map draws what it
//  is given. Pins that overlap at this zoom gather in the Pulse map's grid pattern (`BusinessPinGroup.make`), worked
//  out only at rest, so several hundred pins pan and zoom smoothly. The area asked about is held inside the world by
//  the Pulse map's own box (`ReinventedMapBox`), unchanged.
//

import MapKit
import Observation
import SwiftUI

@Observable
@MainActor
final class BusinessMapModel {
    /// What the view shows, as the server said (`listings_mode`).
    enum Mode: Equatable {
        /// The first read is out.
        case loading
        case pins
        case cells
        case zoomIn
        /// A server that answered without listings (the switch went off): the Pantopus businesses alone.
        case pantopusOnly
    }

    var position: MapCameraPosition
    /// The area the map shows, last time it came to rest.
    private(set) var region: MKCoordinateRegion?
    /// The map's size on screen, to know how far apart pins must be not to overlap, and the zoom.
    var mapSize: CGSize = .zero {
        didSet { if mapSize != oldValue { regroup() } }
    }

    /// Where the list stands beside the map; nil where it is a sheet over it (phones, narrow windows).
    @ObservationIgnored var sides: BusinessMapSides? {
        didSet { if sides != oldValue { openPartChanged() } }
    }

    /// The list beside the map is put away at the window's edge.
    var listPutAway = false {
        didSet { if listPutAway != oldValue { openPartChanged() } }
    }

    /// The map is being moved (the rail fades meanwhile).
    var moving = false
    /// Counts the map's rests, so the list can follow the area.
    private(set) var rests = 0
    /// The area of the last rest the person moved the map to (a glide to a swiped card is not one).
    private(set) var restedBox: ReinventedMapBox?

    private(set) var mode: Mode = .loading
    private(set) var markers: [BusinessMapMarker] = []
    private(set) var listings: [BusinessMapListing] = []
    private(set) var cells: [BusinessMapCell] = []
    /// Every listing in view after the filters (`listings_total`); the pins may be fewer.
    private(set) var listingsTotal: Int?
    /// The sources line ("Listings: Overture Maps Foundation, …").
    private(set) var attribution: String?
    /// The last read failed; the pins of the one before stay.
    private(set) var couldNotRead = false

    /// The pins as drawn: overlapping ones as one group. In a wide view (`cells`), the Pantopus businesses only.
    private(set) var groups: [BusinessPinGroup] = []
    /// A tapped pin, a swiped card, a row: drawn on its own, larger, above everything.
    var chosen: BusinessMapItem? {
        didSet { if chosen?.id != oldValue?.id { regroup() } }
    }

    private(set) var filters = BusinessMapEndpoints.Filters()
    /// While a search is shown, the map draws its results instead of everything (nil otherwise).
    private(set) var searchPins: [BusinessMapItem]?
    /// Where distances are measured from: the person's home, else the phone.
    private(set) var origin: (coordinate: CLLocationCoordinate2D, home: Bool)?
    /// Street address or city/ZIP located from autocomplete (drops a pin for street addresses & shifts distance origin).
    var searchedAddress: BusinessMapSearchedAddress?

    @ObservationIgnored private var readTask: Task<Void, Never>?
    @ObservationIgnored private var glidingUntil: Date?
    /// Something the person tapped moved the map (a pin, a count, the rail): MapKit's `positionedByUser` is only for fingers.
    @ObservationIgnored private var flew = false
    /// Where the map was sent together with its chosen pin (`openAt`, `flyToSpot`): the glide that follows a choice isn't
    /// needed. It would go there at the zoom the map was left at, and leave what is there unread.
    @ObservationIgnored private var sentTo: CLLocationCoordinate2D?
    @ObservationIgnored private var started = false
    /// True once `start()` has said where a first visit opens; nothing is kept as "where the map was left" before.
    @ObservationIgnored private var opened = false
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let accountId: String?

    /// The whole of the lower 48, for a first visit with no home and no location.
    static let country = MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: 39.5, longitude: -98.35),
        span: MKCoordinateSpan(latitudeDelta: 26, longitudeDelta: 52)
    )

    /// A town's few streets: listing pins from the first frame.
    static let townSpan = MKCoordinateSpan(latitudeDelta: 0.025, longitudeDelta: 0.025)
    /// Tight street-level span for a chosen street address or business pin.
    static let addressSpan = MKCoordinateSpan(latitudeDelta: 0.008, longitudeDelta: 0.008)
    /// Wider town/ZIP span when locating a city or postal area.
    static let areaSpan = MKCoordinateSpan(latitudeDelta: 0.08, longitudeDelta: 0.08)

    convenience init(api: APIClient = .shared, defaults: UserDefaults = .standard) {
        self.init(api: api, defaults: defaults, accountId: Self.activeAccountId())
    }

    init(api: APIClient = .shared, defaults: UserDefaults = .standard, accountId: String?) {
        self.api = api
        self.defaults = defaults
        self.accountId = accountId
        // Clear any legacy unscoped viewport key once so another account's last location is never inherited.
        if defaults.object(forKey: Self.legacyKeptKey) != nil {
            defaults.removeObject(forKey: Self.legacyKeptKey)
        }
        position = .region(Self.kept(defaults, accountId: accountId) ?? Self.country)
    }

    /// Reads the in-memory signed-in account id without blocking @MainActor on Keychain IPC during SwiftUI redraws.
    private static func activeAccountId() -> String? {
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        return user.id
    }

    // MARK: - Where it opens

    /// Once a visit: where distances are measured from, and, the first time, the person's home or where they are.
    func start() async {
        guard !started else { return }
        started = true
        defer { opened = true }
        let kept = Self.kept(defaults, accountId: accountId) != nil
        if let home = await AddressSuggestions.anyHomePoint() {
            let point = CLLocationCoordinate2D(latitude: home.latitude, longitude: home.longitude)
            origin = (point, true)
            if !kept { open(at: point) }
            return
        }
        let location = DeviceLocationProvider.shared
        if location.isAuthorized, let here = location.lastKnown() {
            origin = (here, false)
            if !kept { open(at: here) }
        }
    }

    /// Never once the person has moved the map themselves: their home can take a while to read.
    private func open(at point: CLLocationCoordinate2D) {
        guard !position.positionedByUser, !flew else { return }
        position = .region(beside(MKCoordinateRegion(center: point, span: Self.townSpan)))
    }

    private static let legacyKeptKey = "pantopus.businessMap.region"

    private static func keptKey(for accountId: String?) -> String? {
        guard let accountId, !accountId.isEmpty else { return nil }
        return "\(legacyKeptKey).\(accountId)"
    }

    /// Signing out removes what Pantopus saved on this phone: every account's last place on this map goes too.
    static func signedOut(defaults: UserDefaults = .standard) {
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(legacyKeptKey) {
            defaults.removeObject(forKey: key)
        }
        BusinessMapSuggestModel.signedOut(defaults: defaults)
    }

    /// Where the map was left on this phone for this signed-in account, without leaking across users.
    private static func kept(_ defaults: UserDefaults, accountId: String?) -> MKCoordinateRegion? {
        guard let key = keptKey(for: accountId),
              let values = defaults.array(forKey: key) as? [Double], values.count == 4 else { return nil }
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: values[0], longitude: values[1]),
            span: MKCoordinateSpan(latitudeDelta: values[2], longitudeDelta: values[3])
        )
    }

    // MARK: - The map came to rest

    func moved(to region: MKCoordinateRegion) {
        guard region.span.latitudeDelta > 0, region.span.longitudeDelta > 0,
              region.span.latitudeDelta.isFinite, region.span.longitudeDelta.isFinite else { return }
        if let last = self.region, ReinventedMapBox(last).isAbout(ReinventedMapBox(region)) { return }
        self.region = region
        // A glide to a swiped card keeps the pins it had (the deck would change under the finger); a move of the
        // person's own reads again.
        if let glidingUntil, Date() < glidingUntil, !position.positionedByUser {
            regroup()
            return
        }
        rests += 1
        restedBox = box
        // The whole-country view the map is drawn with while a first visit looks for the person's home is not where
        // they left it: kept, it would be opened again in place of their home. Once they move it themselves, it is.
        if opened || flew || position.positionedByUser, let key = Self.keptKey(for: accountId) {
            defaults.set(
                [region.center.latitude, region.center.longitude, region.span.latitudeDelta, region.span.longitudeDelta],
                forKey: key
            )
        }
        regroup()
        readTask?.cancel()
        readTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            await self?.read()
        }
    }

    /// The chips changed: the map reads again with them.
    func apply(filters: BusinessMapEndpoints.Filters) {
        guard filters != self.filters else { return }
        self.filters = filters
        reread()
    }

    func reread() {
        readTask?.cancel()
        readTask = Task { [weak self] in await self?.read() }
    }

    /// A search's results on the map (nil: everything again).
    func show(search pins: [BusinessMapItem]?) {
        searchPins = pins
        regroup()
    }

    /// The box the map shows (beside the list, the part the list leaves), held inside the world.
    var box: ReinventedMapBox? {
        openRegion.map(ReinventedMapBox.init)
    }

    /// Leaflet's zoom for the area shown (the scale the server speaks): 0 is the world in 256 points.
    var zoom: Double {
        guard let region, mapSize.width > 0 else { return 3 }
        let span = max(region.span.longitudeDelta, 1e-6)
        return max(0, min(22, log2(360 * Double(mapSize.width) / (256 * span))))
    }

    private func read() async {
        guard let box else { return }
        let endpoint = BusinessMapEndpoints.map(
            south: box.south, west: box.west, north: box.north, east: box.east, zoom: zoom, filters: filters
        )
        do {
            let answer: BusinessMapResponse = try await api.request(endpoint)
            guard !Task.isCancelled else { return }
            couldNotRead = false
            markers = answer.markers
            listings = answer.listings
            cells = answer.cells
            listingsTotal = answer.listingsTotal
            attribution = answer.attribution ?? attribution
            mode = switch answer.listingsMode {
            case "pins": .pins
            case "cells": .cells
            case "zoom_in": .zoomIn
            default: .pantopusOnly
            }
            // No listings in the answer: the switch may have gone off for this account.
            if answer.listingsMode == nil { Task { await BusinessMapFlags.shared.recheck() } }
            if let chosen, !holds(chosen) { self.chosen = nil }
            regroup()
        } catch {
            guard !Task.isCancelled else { return }
            couldNotRead = true
            if mode == .loading { mode = .pantopusOnly }
        }
    }

    /// The chosen pin is still in what the map holds (else its card would point at nothing on the map).
    private func holds(_ item: BusinessMapItem) -> Bool {
        if searchPins?.contains(where: { $0.id == item.id }) == true { return true }
        switch item {
        case let .business(marker): return markers.contains { $0.businessUserId == marker.businessUserId }
        case .listing: return mode != .pins || listings.contains { BusinessMapItem.listing($0).id == item.id }
        }
    }

    // MARK: - Pins

    /// Every business the map holds, best first: the Pantopus businesses (verified first), then the listings in the
    /// server's order. The peek deck shows them in this order.
    var items: [BusinessMapItem] {
        if let searchPins { return searchPins }
        let businesses = markers.sorted { $0.verified && !$1.verified }.map(BusinessMapItem.business)
        return mode == .pins ? businesses + listings.map(BusinessMapItem.listing) : businesses
    }

    /// The listing pins show their group's icon from zoom 15, their names from 16.
    var showsIcons: Bool {
        zoom >= 15
    }

    var showsNames: Bool {
        zoom >= 16
    }

    /// Where a wide view's "14 on Pantopus" pill hangs: below the largest count bubble's edge (84 pt across) with a gap,
    /// as the design draws it. The pill's anchor is moved there rather than padded down to it: MapKit draws the more
    /// southern annotation on top, so the pill lies over the bubble it hangs under, never beneath it.
    func underBubble(_ coordinate: CLLocationCoordinate2D) -> CLLocationCoordinate2D {
        guard let region, mapSize.height > 0 else { return coordinate }
        let points = 42 + Double(Spacing.s3)
        return CLLocationCoordinate2D(
            latitude: coordinate.latitude - region.span.latitudeDelta / Double(mapSize.height) * points,
            longitude: coordinate.longitude
        )
    }

    /// Pantopus businesses gather when nearer than a pill's room; listings when their dots would touch. In a wide view
    /// the Pantopus businesses gather into one pill per area ("14 on Pantopus").
    private func regroup() {
        let wide = searchPins == nil && (mode == .cells || mode == .zoomIn)
        var all = items
        // The place the map was opened on has its pin at once, before the map's own answer holds it.
        if !wide, let chosen, !all.contains(where: { $0.id == chosen.id }) { all.append(chosen) }
        guard let region, mapSize.width > 0, mapSize.height > 0 else {
            groups = all.map { BusinessPinGroup(lead: $0, members: [$0]) }
            return
        }
        let perPoint = (region.span.latitudeDelta / Double(mapSize.height), region.span.longitudeDelta / Double(mapSize.width))
        let businesses = all.filter(\.isOnPantopus)
        let listed = all.filter { !$0.isOnPantopus }
        let pills = wide ? (perPoint.0 * 60, perPoint.1 * 140) : (perPoint.0 * 44, perPoint.1 * 120)
        // With names (zoom 16 and in) a pin needs its name's room to its right.
        let dots = showsNames ? (perPoint.0 * 36, perPoint.1 * 130) : (perPoint.0 * 34, perPoint.1 * 34)
        let alone = chosen?.id
        let pinned = BusinessPinGroup.make(businesses, apart: pills, alone: alone)
        let dotted = BusinessPinGroup.make(listed, apart: dots, alone: alone)
        // MapKit stacks pins by latitude, not by the order they are given: a listing's dot to the south of a Pantopus
        // pill or the chosen pin would cover it. So a dot under one is not drawn at this zoom (it stays in the list and
        // the deck, and shows again closer in): Pantopus businesses and the chosen pin are always above listings.
        let above = pinned.map(\.coordinate) + (chosen.map { [$0.coordinate] } ?? [])
        let clear = dotted.filter { group in
            group.id == alone || !above.contains { Self.covers($0, group.coordinate, perPoint: perPoint) }
        }
        var made = clear + pinned
        // The chosen pin last, so it is drawn above everything; Pantopus businesses above listings.
        if let alone, let index = made.firstIndex(where: { $0.id == alone }) { made.append(made.remove(at: index)) }
        if made != groups { groups = made }
    }

    /// A pill (or the chosen pin with its name) drawn at `pill` covers a dot drawn at `dot`: within about a pill's
    /// half width and its height on screen.
    private static func covers(
        _ pill: CLLocationCoordinate2D,
        _ dot: CLLocationCoordinate2D,
        perPoint: (Double, Double)
    ) -> Bool {
        abs(pill.latitude - dot.latitude) < perPoint.0 * 32 && abs(pill.longitude - dot.longitude) < perPoint.1 * 110
    }

    // MARK: - Moving the map

    /// The map's own flight, as the Pulse map's: beside the list it ends in the part the list leaves. It ends a glide
    /// still under way: the place it goes to is read.
    func fly(_ target: MKCoordinateRegion, seconds: Double = 0.6) {
        move(to: beside(target), seconds: seconds)
    }

    /// The whole map goes to `target`.
    func move(to target: MKCoordinateRegion, seconds: Double) {
        flew = true
        glidingUntil = nil
        withAnimation(.easeInOut(duration: seconds)) { position = .region(target) }
    }

    /// A swiped card or a row: the map glides (same zoom) so the pin lands in the middle of the part left open, from
    /// `openTop` to `openBottom` (fractions of the map's height).
    func glide(to coordinate: CLLocationCoordinate2D, openTop: CGFloat, openBottom: CGFloat) {
        let sent = sentTo
        sentTo = nil
        if let sent, ReinventedMapBox.near(sent, coordinate) { return }
        guard let region else { return }
        let middle = Double((openTop + openBottom) / 2)
        let latitude = coordinate.latitude - (0.5 - middle) * region.span.latitudeDelta
        let longitude = coordinate.longitude - besideShift * region.span.longitudeDelta
        let centre = CLLocationCoordinate2D(latitude: min(max(latitude, -85), 85), longitude: longitude)
        if ReinventedMapBox.near(centre, region.center) { return }
        move(to: MKCoordinateRegion(center: centre, span: region.span), seconds: 0.45)
        glidingUntil = Date().addingTimeInterval(1.2)
    }

    /// Locate me: the phone's own location, asked for the first time as the Pulse map asks; refused, the Pulse map's
    /// own "Location is off" alert says where to turn it on (`ReinventedLocationOffAlert`).
    func goToPhone() {
        let location = DeviceLocationProvider.shared
        if location.isAuthorized, let here = location.lastKnown() {
            fly(MKCoordinateRegion(center: here, span: Self.townSpan))
            return
        }
        Task {
            let here = await location.requestCurrent(timeoutSeconds: 6)
            guard location.isAuthorized else {
                ReinventedLocationOff.shared.said = true
                return
            }
            if let here {
                let point = CLLocationCoordinate2D(latitude: here.latitude, longitude: here.longitude)
                if origin == nil { origin = (point, false) }
                fly(MKCoordinateRegion(center: point, span: Self.townSpan))
            }
        }
    }
}

extension BusinessMapModel {
    // MARK: - Opened on something

    /// Opens on one place, its pin in the part of the map above the sheet, or beside the list.
    func openAt(_ coordinate: CLLocationCoordinate2D) {
        flew = true
        sentTo = coordinate
        let span = Self.addressSpan
        let below = sides == nil ? span.latitudeDelta * 0.17 : 0
        let centre = CLLocationCoordinate2D(latitude: coordinate.latitude - below, longitude: coordinate.longitude)
        position = .region(beside(MKCoordinateRegion(center: centre, span: span)))
    }

    /// Goes around `place` (else the person's home, else the phone); `wide` for a search, which looks further. Returns
    /// where it is going, nil when there is nowhere to go or the map is there already.
    func fly(around place: CLLocationCoordinate2D?, wide: Bool) -> CLLocationCoordinate2D? {
        guard let centre = place ?? origin?.coordinate else { return nil }
        let target = MKCoordinateRegion(center: centre, span: wide ? Self.areaSpan : Self.townSpan)
        if let region, ReinventedMapBox(region).isAbout(ReinventedMapBox(beside(target))) { return nil }
        fly(target)
        return centre
    }

    /// "0.4 mi from home" / "0.4 mi away", when there is somewhere to measure from.
    func distanceLine(to coordinate: CLLocationCoordinate2D?) -> String? {
        guard let coordinate else { return nil }
        if let addr = searchedAddress {
            let meters = CLLocation(latitude: addr.latitude, longitude: addr.longitude)
                .distance(from: CLLocation(latitude: coordinate.latitude, longitude: coordinate.longitude))
            return BusinessMapWords.distance(meters: meters) + " from here"
        }
        guard let origin else { return nil }
        let meters = CLLocation(latitude: origin.coordinate.latitude, longitude: origin.coordinate.longitude)
            .distance(from: CLLocation(latitude: coordinate.latitude, longitude: coordinate.longitude))
        return BusinessMapWords.distance(meters: meters) + (origin.home ? " from home" : " away")
    }

    // MARK: - The counts

    /// Every business in view: the listings after the filters and the Pantopus businesses.
    var totalHere: Int {
        (listingsTotal ?? listings.count) + markers.count
    }

    /// In a wide view: what the count bubbles hold, and the Pantopus businesses.
    var totalInCells: Int {
        cells.reduce(0) { $0 + $1.count } + markers.count
    }

    var largestCell: Int {
        cells.map(\.count).max() ?? 0
    }

    /// Locate a street address or city/ZIP chosen from autocomplete.
    func flyToAddress(_ address: BusinessMapSearchedAddress) {
        searchedAddress = address
        chosen = nil
        searchPins = nil
        let span = address.isAddress ? Self.addressSpan : Self.areaSpan
        fly(MKCoordinateRegion(center: address.coordinate, span: span))
    }

    func clearSearchedAddress() {
        searchedAddress = nil
    }

    /// Fly to a single business or listing picked from autocomplete (street-level zoom).
    func flyToSpot(_ coordinate: CLLocationCoordinate2D) {
        if sides != nil { sentTo = coordinate }
        fly(MKCoordinateRegion(center: coordinate, span: Self.addressSpan))
    }

    // MARK: - Beside the list

    /// The list was put away or brought back, or its side of the window is another: the map reads what it shows now. Not
    /// where a pin picked with the list away brought it back: the map glides to it, and what was read holds it still.
    private func openPartChanged() {
        guard let box, let last = restedBox, !last.isAbout(box) else { return }
        guard chosen == nil || box.east - box.west > last.east - last.west else { return }
        // A search keeps the area it was made for: "Search this area" is for a map the person moved.
        if searchPins == nil {
            restedBox = box
            rests += 1
        }
        reread()
    }
}
