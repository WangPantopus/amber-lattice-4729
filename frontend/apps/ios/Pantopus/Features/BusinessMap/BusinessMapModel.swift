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
    /// What stood in the middle of the part left open then, and how many degrees of longitude there were to a point.
    @ObservationIgnored var middle: Middle?
    /// The window changed its shape and the map hasn't come to rest since: what is to come back to the middle, and since when.
    @ObservationIgnored var stays: (middle: Middle, since: Date)?
    /// The map's size on screen, to know how far apart pins must be not to overlap, and the zoom.
    var mapSize: CGSize = .zero {
        didSet {
            guard mapSize != oldValue else { return }
            aimAgain()
            regroup()
        }
    }

    /// Where the list stands beside the map; nil where it is a sheet over it (phones, narrow windows).
    @ObservationIgnored var sides: BusinessMapSides? {
        didSet { if sides != oldValue { openPartChanged() } }
    }

    /// The list beside the map is put away at the window's edge.
    var listPutAway = false {
        didSet { if listPutAway != oldValue { openPartChanged() } }
    }

    /// The part of the map its sheet leaves open, as fractions of its height: known when the screen appears.
    @ObservationIgnored var openPart: (top: CGFloat, bottom: CGFloat) = (0, 1)

    /// The map is being moved (the rail fades meanwhile).
    var moving = false
    /// Counts the map's rests, so the list can follow the area.
    private(set) var rests = 0
    /// Counts the times it stood still on another area, glides too.
    private(set) var stops = 0
    /// Counts the times it came to a place just picked, opened or searched for (`arrivedAt`), so its pin can be seen to.
    private(set) var arrivals = 0
    @ObservationIgnored private(set) var arrivedAt: CLLocationCoordinate2D?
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
        didSet {
            if let picked, picked.id != chosen?.id { self.picked = nil }
            if chosen?.id != oldValue?.id { regroup() }
        }
    }

    /// The business picked from the suggestions, or the listing opened from elsewhere in the app. An area's own read can
    /// leave it out (where they stand close it answers only so many), so it is on the map until another one is chosen.
    private(set) var picked: BusinessMapItem?

    private(set) var filters = BusinessMapEndpoints.Filters()
    /// While a search is shown, the map draws its results instead of everything (nil otherwise).
    private(set) var searchPins: [BusinessMapItem]?
    /// Where distances are measured from: the person's home, else the phone.
    private(set) var origin: (coordinate: CLLocationCoordinate2D, home: Bool)?
    /// Street address or city/ZIP located from autocomplete (drops a pin for street addresses & shifts distance origin).
    var searchedAddress: BusinessMapSearchedAddress?

    @ObservationIgnored private var readTask: Task<Void, Never>?
    @ObservationIgnored var glidingUntil: Date?
    /// Where the map is on its way to, close in: a business just picked, a listing just opened or an address searched for.
    /// Nil once it is there, or on its way elsewhere.
    @ObservationIgnored private(set) var spot: CLLocationCoordinate2D?
    /// Where a first visit opens, and what a search made elsewhere flies around, until the map has come to rest.
    @ObservationIgnored private var opensAt: CLLocationCoordinate2D?
    @ObservationIgnored var surroundings: Surroundings?
    /// Something the person tapped moved the map (a pin, a count, the rail): MapKit's `positionedByUser` is only for fingers.
    @ObservationIgnored private var flew = false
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

    convenience init(api: APIClient = .shared, defaults: UserDefaults = .standard, opening: BusinessMapListingRef? = nil) {
        self.init(api: api, defaults: defaults, accountId: Self.activeAccountId(), opening: opening)
    }

    /// `opening`: the listing the map opens on, lit, close in (nil: where the map was left, or the person's home).
    init(api: APIClient = .shared, defaults: UserDefaults = .standard, accountId: String?, opening: BusinessMapListingRef? = nil) {
        self.api = api
        self.defaults = defaults
        self.accountId = accountId
        // Clear any legacy unscoped viewport key once so another account's last location is never inherited.
        if defaults.object(forKey: Self.legacyKeptKey) != nil {
            defaults.removeObject(forKey: Self.legacyKeptKey)
        }
        position = .region(Self.kept(defaults, accountId: accountId) ?? Self.country)
        guard let pin = opening?.pin else { return }
        position = .region(MKCoordinateRegion(center: pin.coordinate, span: Self.addressSpan))
        spot = pin.coordinate
        flew = true
        picked = pin
        chosen = pin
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
        opensAt = point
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
        arrive(in: region)
        if let last = self.region, ReinventedMapBox(last).isAbout(ReinventedMapBox(region)) { return }
        self.region = region
        middle = openMiddle
        stops += 1
        if let there = surroundings?.asked, position.positionedByUser || box?.shows(there) == true { surroundings = nil }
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

    /// `asks`: the first look at a place is answered before all its shops are read; the map asks again, three times at most,
    /// for the same `place`, though it has glided to a swiped card since.
    private func read(asks: Int = 1, of place: ReinventedMapBox? = nil) async {
        guard let box = place ?? box else { return }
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
            mode = Mode(said: answer.listingsMode)
            // No listings in the answer: the switch may have gone off for this account.
            if answer.listingsMode == nil { Task { await BusinessMapFlags.shared.recheck() } }
            if let chosen, !holds(chosen) { self.chosen = nil }
            regroup()
            guard answer.listingsPending, asks < 3 else { return }
            try? await Task.sleep(for: .milliseconds(1500))
            guard !Task.isCancelled else { return }
            await read(asks: asks + 1, of: box)
        } catch {
            guard !Task.isCancelled, asks == 1 else { return }
            couldNotRead = true
            if mode == .loading { mode = .pantopusOnly }
        }
    }

    /// The chosen pin is still in what the map holds (else its card would point at nothing on the map).
    private func holds(_ item: BusinessMapItem) -> Bool {
        if picked?.id == item.id || searchPins?.contains(where: { $0.id == item.id }) == true { return true }
        switch item {
        case let .business(marker): return markers.contains { $0.businessUserId == marker.businessUserId }
        case .listing: return mode != .pins || listings.contains { BusinessMapItem.listing($0).id == item.id }
        }
    }

    // MARK: - Pins

    /// Every business the map holds, best first: the Pantopus businesses (verified first), then the listings in the
    /// server's order. The peek deck shows them in this order.
    var items: [BusinessMapItem] {
        let all = searchPins ?? everything
        guard let picked, !all.contains(where: { $0.id == picked.id }) else { return all }
        return [picked] + all
    }

    private var everything: [BusinessMapItem] {
        let businesses = markers.sorted { $0.verified && !$1.verified }.map(BusinessMapItem.business)
        return mode == .pins ? businesses + listings.map(BusinessMapItem.listing) : businesses
    }

    /// Pantopus businesses gather when nearer than a pill's room; listings when their dots would touch. In a wide view
    /// the Pantopus businesses gather into one pill per area ("14 on Pantopus").
    private func regroup() {
        guard let region, mapSize.width > 0, mapSize.height > 0 else {
            groups = items.map { BusinessPinGroup(lead: $0, members: [$0]) }
            return
        }
        let perPoint = (region.span.latitudeDelta / Double(mapSize.height), region.span.longitudeDelta / Double(mapSize.width))
        let wide = searchPins == nil && (mode == .cells || mode == .zoomIn)
        let all = items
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
        spot = nil
        surroundings = nil
        stays = nil
        withAnimation(.easeInOut(duration: seconds)) { position = .region(target) }
    }

    /// A swiped card or a row: the map glides (same zoom) so the pin lands in the middle of the part left open, from
    /// `openTop` to `openBottom` (fractions of the map's height). One just picked or opened is still on its way there:
    /// that flight goes on, close in, and what is around it is read.
    func glide(to coordinate: CLLocationCoordinate2D, openTop: CGFloat, openBottom: CGFloat) {
        if let spot, ReinventedMapBox.near(spot, coordinate) {
            fly(to: coordinate, span: Self.addressSpan, openTop: openTop, openBottom: openBottom)
            self.spot = coordinate
            return
        }
        guard let region else { return }
        let middle = centre(putting: coordinate, on: region.span, openTop: openTop, openBottom: openBottom)
        if ReinventedMapBox.near(middle, region.center) { return }
        move(to: MKCoordinateRegion(center: middle, span: region.span), seconds: 0.45)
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
    /// Locate a street address or city/ZIP chosen from autocomplete.
    func flyToAddress(_ address: BusinessMapSearchedAddress) {
        searchedAddress = address
        chosen = nil
        searchPins = nil
        let span = address.isAddress ? Self.addressSpan : Self.areaSpan
        fly(MKCoordinateRegion(center: address.coordinate, span: span))
        if address.isAddress { spot = address.coordinate }
    }

    func clearSearchedAddress() {
        searchedAddress = nil
    }

    /// A business or listing picked from autocomplete, or one whose card has just said where it is: lit, and the map
    /// flies to it, close in.
    func pick(_ item: BusinessMapItem) {
        picked = item
        chosen = item
        fly(MKCoordinateRegion(center: item.coordinate, span: Self.addressSpan))
        spot = item.coordinate
    }

    /// The map came to rest: close in on the place it was on its way to, or a finger took it elsewhere. A rest from before
    /// the flight (the map's first frame, when a card answers sooner) is neither. Beside the list, what the list leaves of
    /// the map is as close as asked; the whole map shows more.
    private func arrive(in region: MKCoordinateRegion) {
        guard let spot else { return }
        let open = leftOpen(of: region)
        let closeIn = min(open.span.latitudeDelta, open.span.longitudeDelta) < Self.addressSpan.latitudeDelta * 1.25
        if closeIn, ReinventedMapBox(open).holds(spot) {
            arrivedAt = spot
            arrivals += 1
            self.spot = nil
        } else if position.positionedByUser {
            self.spot = nil
        }
    }

    /// A listing opened by its id (a link, a search elsewhere in the app), now that its card has been read: its pin says
    /// what the card does, and the map goes to it when where it is wasn't known.
    func opened(_ detail: BusinessListingDetail, from ref: BusinessMapListingRef) {
        guard ref.name.isEmpty || ref.coordinate == nil, detail.claimedBy == nil,
              let pin = BusinessMapListingRef(detail).pin else { return }
        guard let there = ref.coordinate, ReinventedMapBox.near(there, pin.coordinate) else { return pick(pin) }
        picked = pin
        chosen = pin
        regroup()
    }

    // MARK: - Beside the list

    /// The map's size, the list's side and, on the Duo, the fold are known only once the screen is laid out, one after
    /// the other: until the map has come to rest on the place it opened on, or is on its way to, each of them sends it
    /// there again.
    private func aimAgain() {
        guard sides != nil, !position.positionedByUser else { return }
        if region == nil, let opensAt { open(at: opensAt) }
        guard let spot else { return }
        fly(to: spot, span: Self.addressSpan, openTop: openPart.top, openBottom: openPart.bottom)
        self.spot = spot
    }

    /// The list was put away or brought back, or its side of the window is another: the map reads what it shows now. Not
    /// where a pin picked with the list away brought it back: the map glides to it, and what was read holds it still.
    private func openPartChanged() {
        aimAgain()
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
