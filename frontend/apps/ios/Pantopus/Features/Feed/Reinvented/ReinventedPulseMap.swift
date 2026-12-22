//
//  ReinventedPulseMap.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 1, the one map (PHASE-1 §2 pieces 7 and 8, board B4 flat; CONTRACT 6b): behind the
//  list, and full screen at the Map height. A ring is a Moment, a mark on the ground is a post that stays (a kept
//  Moment too), a ticket is a plan. A Heads-up is red, pulsing and always on top. The time row starts on All time and
//  looks back (All time, Live, Today, This week) or forward (Tonight, This weekend: plans only). The map never frames
//  its own pins: where it opens and where it flies are set here and in `ReinventedMapStart`. Floating heights and
//  lanterns are phase 4.
//

import MapKit
import Observation
import SwiftUI

@Observable
@MainActor
final class ReinventedMapModel {
    /// One thing on the map.
    enum Item: Identifiable, Equatable {
        case ring(MomentRingDTO)
        case mark(ReinventedMarkDTO)
        case kept(ReinventedKeptDTO)
        case ticket(PlanPinDTO)

        var id: String {
            switch self {
            case let .ring(ring): "ring-\(ring.id)"
            case let .mark(mark): "mark-\(mark.id)"
            case let .kept(kept): "kept-\(kept.id)"
            case let .ticket(ticket): "ticket-\(ticket.id)"
            }
        }

        var coordinate: CLLocationCoordinate2D {
            switch self {
            case let .ring(ring): CLLocationCoordinate2D(latitude: ring.latitude, longitude: ring.longitude)
            case let .mark(mark): CLLocationCoordinate2D(latitude: mark.latitude, longitude: mark.longitude)
            case let .kept(kept): CLLocationCoordinate2D(latitude: kept.latitude, longitude: kept.longitude)
            case let .ticket(ticket): CLLocationCoordinate2D(latitude: ticket.latitude, longitude: ticket.longitude)
            }
        }
    }

    /// The time row and the Filters sheet's When, in the founder's order (2026-12-03).
    static let times: [(key: String, title: String)] = [
        ("all", "All time"), ("live", "Live"), ("today", "Today"), ("week", "This week"),
        ("tonight", "Tonight"), ("weekend", "This weekend")
    ]
    /// The When for a person who hasn't picked one (founder, 2026-12-03: with few people on Pantopus yet, posts and Moments
    /// both start on All time, not Live). Clear and "Clear filters" come back to it; filter counts and lines leave it out.
    static let defaultTime = "all"

    private(set) var time = ReinventedMapModel.defaultTime
    /// My Atlas (CONTRACT 6e): the map shows the person's own kept Moments instead of Pulse.
    private(set) var atlas = false
    private(set) var items: [Item] = []
    var position: MapCameraPosition = ReinventedMapModel.initialPosition()
    /// The pin that is lit (drawn on its own, never inside a group, but for `stack`'s lead).
    var focused: String? {
        didSet { if focused != oldValue { regroup() } }
    }

    /// A newly published Moment or Post id: it leads its group and is lit for a while (`ReinventedPulsePosting`).
    var spotlightId: String? {
        didSet { if spotlightId != oldValue { regroup() } }
    }

    @ObservationIgnored var spotlightTask: Task<Void, Never>?

    /// PHASE-6 L: the pins as drawn, those that overlap at this zoom as one group, worked out when the map rests.
    private(set) var groups: [ReinventedPinGroup] = []
    /// The groups whose pins draw their pictures: the 40 nearest the map's middle; the rest show faces.
    private(set) var picturing: Set<String> = []
    /// A group tapped where it no longer zooms in, by its lead: lit, it stays one group, so the next tap opens all of it.
    @ObservationIgnored var stack: String?
    /// The map's size on screen, to know how far apart pins must be not to overlap.
    @ObservationIgnored var mapSize: CGSize = .zero {
        didSet { if mapSize != oldValue { regroup() } }
    }

    /// The map is being moved (PHASE-6 A2: the rail fades meanwhile). Set once when a move starts and once at its end.
    var moving = false
    /// The filters on (CONTRACT 10a, without `when`: the time row is the map's When); nil sends today's request.
    private(set) var filters: [String: String]?
    /// Counts the map's rests, so the list can follow the area (PHASE-6 B) at once, before the map's own read.
    private(set) var rests = 0

    let inWindow = ReinventedPulseInWindow()
    @ObservationIgnored private var region: MKCoordinateRegion?
    @ObservationIgnored private var reading: Task<Void, Never>?
    /// The one more try a failed read gets has been used (`readAgainOnce`); a read that lands gives it back.
    @ObservationIgnored private var readAgain = false
    @ObservationIgnored private let api: APIClient
    /// Far out the map is a satellite globe (`MapGlobe`): from its first frame when it opens there.
    let globe = MapGlobe()
    /// How the map opened and where it goes from there (`ReinventedMapStart`).
    @ObservationIgnored var start = ReinventedMapOpening()
    /// The map's own flight lands by then: the globe keeps its style until it has (`fly(_:seconds:)`).
    @ObservationIgnored private(set) var landsBy = Date.distantPast

    init(api: APIClient = .shared) {
        self.api = api
        prepareOpening()
    }

    static func isHeadsUp(_ item: Item) -> Bool {
        if case let .mark(mark) = item { return mark.headsUp }
        return false
    }

    /// The area the map shows, last time it came to rest.
    var shownRegion: MKCoordinateRegion? {
        region
    }

    /// The pin of a Moment or a post of the list.
    func pin(ofMoment id: String) -> Item? {
        items.first { item in
            switch item {
            case let .ring(ring): ring.moments.contains { $0.id == id }
            case let .kept(kept): kept.moment.id == id
            default: false
            }
        }
    }

    func pin(ofPost id: String) -> Item? {
        items.first { if case let .mark(mark) = $0 { mark.post.id == id } else { false } }
    }

    /// A row tapped while the list follows the map (PHASE-6 B): its pin lights and flies into `open`'s middle (true: it moves).
    @discardableResult
    func light(_ pin: Item?, in open: ReinventedMapBox? = nil) -> Bool {
        guard let pin else { return false }
        focused = pin.id
        return fly(to: pin.coordinate, into: open)
    }

    func moved(to region: MKCoordinateRegion) {
        landsBy = .distantPast
        // No area (the globe turned to open sky, a screen with no size yet): nothing rests there.
        guard Self.isArea(region) else { return }
        Self.noteSeen()
        if start.restedAt == nil { start.restedAt = Date() }
        // The opening globe is not read while the map still finds where it starts (`ReinventedMapStart`).
        if holdsRest(region) { return }
        // A rest where the map already rests is not a new one: not counted (the list follows the count) and not grouped
        // again. Its pins are still read again, as before (coming back to Pulse refreshes them).
        if !(self.region.map { Self.same($0, region) } ?? false) {
            self.region = region
            rests += 1
            regroup()
        }
        reading?.cancel()
        reading = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            await self?.read()
        }
    }

    /// Into My Atlas or back to Pulse: the map reads again.
    func show(atlas: Bool) {
        guard atlas != self.atlas else { return }
        self.atlas = atlas
        items = []
        regroup()
        reading?.cancel()
        reading = Task { [weak self] in await self?.read() }
    }

    /// Reads the box again (or `overrideRegion` when prefetching a flight destination).
    func reread(in overrideRegion: MKCoordinateRegion? = nil) {
        reading?.cancel()
        reading = Task { [weak self] in await self?.read(in: overrideRegion) }
    }

    /// Reads the box again (or `overrideRegion` during a flight) and waits for the answer before clearing a posting ring.
    func rereadAndAwait(in overrideRegion: MKCoordinateRegion? = nil) async {
        reading?.cancel()
        let task = Task { [weak self] in
            guard let self else { return }
            await read(in: overrideRegion)
        }
        reading = task
        await task.value
    }

    /// Switches off forward-only times (`tonight`/`weekend`) without launching a separate read (caller reads once).
    func ensureShowingNow() {
        guard time == "tonight" || time == "weekend" else { return }
        time = Self.defaultTime
        keep(time: Self.defaultTime, persist: false)
    }

    func containsMoment(_ momentId: String) -> Bool {
        items.contains { $0.matches(spotlight: momentId) }
    }

    /// The filters changed: the map reads again with them.
    func apply(filters: [String: String]?) {
        guard filters != self.filters else { return }
        self.filters = filters
        reading?.cancel()
        reading = Task { [weak self] in await self?.read() }
    }

    func pick(time: String, persist: Bool = true) {
        guard time != self.time else { return }
        self.time = time
        keep(time: time, persist: persist) // kept with the filters, per person on this phone (or for this visit only)
        reading?.cancel()
        reading = Task { [weak self] in await self?.read() }
    }

    /// Flies the map to a place (a tapped row's pin), into `open`'s middle if given; false when it is there.
    @discardableResult
    func fly(to coordinate: CLLocationCoordinate2D, into open: ReinventedMapBox? = nil) -> Bool {
        let span = region?.span ?? MKCoordinateSpan(latitudeDelta: 0.05, longitudeDelta: 0.05)
        let centre = region.flatMap { region in open.map { $0.centre(putting: coordinate, in: region) } } ?? coordinate
        if let now = region?.center, ReinventedMapBox.near(now, centre) { return false }
        fly(MKCoordinateRegion(center: centre, span: span))
        return true
    }

    /// The map's own flight. One that starts on the globe and lands close in keeps the satellite style until it lands,
    /// and a short fade covers the change (`MapGlobe.coverLanding`): MapKit stops a camera animation when the style
    /// changes under it, and the map came to rest part of the way.
    func fly(_ target: MKCoordinateRegion, seconds: Double = 0.6) {
        start.onGlobe = false
        // No time at all (an opening move with Reduce Motion on): shown at once.
        guard seconds > 0 else {
            position = .region(target)
            return
        }
        landsBy = Date().addingTimeInterval(seconds + 0.25)
        withAnimation(.easeInOut(duration: seconds)) { position = .region(target) }
        if MapGlobe.widest(target.span) <= MapGlobe.leaveSpan { globe.coverLanding(in: seconds) }
    }

    private func read(in overrideRegion: MKCoordinateRegion? = nil) async {
        guard let targetRegion = overrideRegion ?? region else { return }
        // Held inside the world (`ReinventedMapBox`): out at the globe, the server answers it.
        let box = ReinventedMapBox(targetRegion)
        if atlas { return await readAtlas(box) }
        let endpoint = ReinventedEndpoints.map(
            south: box.south,
            west: box.west,
            north: box.north,
            east: box.east,
            time: time,
            filters: filters
        )
        let response = try? await api.requestDataResponse(endpoint, includingForbidden: true, includingNotFound: true)
        guard !Task.isCancelled else { return }
        guard let response else { return readAgainOnce() }
        switch response.response.statusCode {
        case 200..<300:
            // Read once, off the main thread (up to 200 whole posts): it was read on it, twice, as the map settled.
            let data = response.data
            let read = await Task.detached(priority: .userInitiated) {
                try? JSONDecoder().decode(ReinventedMapResponse.self, from: data)
            }.value
            guard !Task.isCancelled, let read, let map = answer(read, in: targetRegion) else { return }
            readAgain = false
            items = map.rings.filter { !$0.noLocation }.map(Item.ring) + map.marks.map(Item.mark)
                + map.kept.map(Item.kept) + map.tickets.map(Item.ticket)
            regroup()
            MomentsGuessSpots.shared.spots = map.guessSpots
            inWindow.living.answered(floats: map.floats, region: targetRegion, time: time) // phase 4: floating, sun, beams
        case 404:
            ReinventedServer.shared.markBehind()
        case 403:
            await PulseReinventedFlags.shared.recheck()
        default:
            readAgainOnce()
        }
    }

    /// A read that failed with no pin on the map is tried once more, two seconds on: the list beside it had its rows and
    /// the map nothing, until the person next moved it.
    private func readAgainOnce() {
        guard items.isEmpty, !readAgain else { return }
        readAgain = true
        reading = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled else { return }
            await self?.read()
        }
    }

    /// My Atlas on the map: every kept Moment of the person's in the box, as their own pins.
    private func readAtlas(_ box: ReinventedMapBox) async {
        let endpoint = ReinventedEndpoints.atlasBox(south: box.south, west: box.west, north: box.north, east: box.east)
        guard let page: ReinventedAtlasPage = try? await api.request(endpoint), !Task.isCancelled, atlas else { return }
        items = page.moments.filter { !$0.noLocation }.map { moment in
            .kept(ReinventedKeptDTO(id: moment.id, latitude: moment.latitude, longitude: moment.longitude, moment: moment))
        }
        regroup()
    }

    /// PHASE-6 L: pins nearer than 76 points on screen become one group so 64 pt rings and count badges never collide;
    /// Heads-ups stay on top; the 40 nearest the map's middle draw pictures. Runs only at rest.
    private func regroup() {
        let made: [ReinventedPinGroup]
        if let region, mapSize.width > 0, mapSize.height > 0 {
            let apart = (region.span.latitudeDelta * 76 / Double(mapSize.height), region.span.longitudeDelta * 76 / Double(mapSize.width))
            let alone = focused == stack ? nil : focused
            made = ReinventedPinGroup.make(
                items,
                apart: apart,
                alone: alone,
                spotlight: spotlightId,
                closeZoom: region.span.latitudeDelta < 0.08
            )
        } else {
            made = items.map { ReinventedPinGroup(lead: $0, members: [$0]) }
        }
        // Published only when they change: the same groups set again drew every pin again at each rest.
        let ordered: [ReinventedPinGroup]
        if let spotlightId {
            let base = made.filter { !Self.isHeadsUp($0.lead) && !$0.lead.matches(spotlight: spotlightId) }
            let alerts = made.filter { Self.isHeadsUp($0.lead) && !$0.lead.matches(spotlight: spotlightId) }
            let lit = made.filter { $0.lead.matches(spotlight: spotlightId) }
            ordered = base + alerts + lit
        } else {
            ordered = made.filter { !Self.isHeadsUp($0.lead) } + made.filter { Self.isHeadsUp($0.lead) }
        }
        if ordered != groups { groups = ordered }
        let pictured: Set<String>
        if let center = region?.center {
            let here = CLLocation(latitude: center.latitude, longitude: center.longitude)
            let meters = { (group: ReinventedPinGroup) in
                here.distance(from: CLLocation(latitude: group.lead.coordinate.latitude, longitude: group.lead.coordinate.longitude))
            }
            pictured = Set(made.sorted { meters($0) < meters($1) }.prefix(Self.pictured).map(\.id))
        } else {
            pictured = Set(made.prefix(Self.pictured).map(\.id))
        }
        if pictured != picturing { picturing = pictured }
    }

    private static let pictured = 40

    /// A tap on a group: the map zooms in until its pins part. False at one spot, or once the map shows the group's region
    /// along either side (a zoom is fitted to the screen, so the other side never comes closer): it opens, all of it (`stack`).
    func zoom(into group: ReinventedPinGroup) -> Bool {
        let target = group.region.span, now = region?.span ?? MKCoordinateSpan(latitudeDelta: .infinity, longitudeDelta: .infinity)
        let close = target.latitudeDelta >= now.latitudeDelta * 0.8 || target.longitudeDelta >= now.longitudeDelta * 0.8
        if group.oneSpot || close {
            stack = group.id
            return false
        }
        fly(group.region)
        return true
    }
}

/// The map: its pins, and a tap on one opens it, with the pins it stands for (a group's, its lead first).
struct ReinventedPulseMap: View {
    let model: ReinventedMapModel
    let onOpen: (ReinventedMapModel.Item, [ReinventedMapModel.Item]) -> Void
    @State private var uploads = MomentsUploader.shared
    @Environment(AuthManager.self) private var auth

    private var me: MomentAuthorDTO? {
        guard case let .signedIn(user) = auth.state else { return nil }
        return MomentAuthorDTO(me: user)
    }

    var body: some View {
        // Zoomed far out, the satellite globe you can turn, as today's Pulse and Moments maps (`MapGlobe`; founder,
        // 2026-11-28: the globe stays everywhere). Close in, the map's own look and its living layers are unchanged.
        let globe = model.globe
        Map(position: Binding(get: { model.position }, set: { model.position = $0 })) {
            UserAnnotation()
            // PHASE-6 L: one pin per group, its picture first; a group's count at its top right, a tap zooms in.
            ForEach(model.groups) { group in
                Annotation("", coordinate: group.lead.coordinate, anchor: .bottom) {
                    pin(group).pointerHighlight(cornerRadius: Radii.md)
                }
            }
            if !model.atlas {
                ForEach(
                    uploads.postings.filter {
                        !$0.noLocation && uploads.showsPin($0) && !($0.phase == .live && $0.momentId.map(model.containsMoment) == true)
                    }
                ) { posting in
                    Annotation(
                        "",
                        coordinate: CLLocationCoordinate2D(latitude: posting.latitude, longitude: posting.longitude),
                        anchor: MomentRingPin.anchor
                    ) {
                        MomentsPostingPinButton(
                            posting: posting,
                            me: me,
                            onRetry: uploads.retry,
                            onDiscard: uploads.discard
                        ).accessibilityIdentifier("reinventedPulse.posting")
                    }
                    .annotationTitles(.hidden)
                }
            }
            ReinventedBeamsContent(beams: model.atlas ? [] : model.inWindow.living.beams, night: model.inWindow.living.night)
        }
        .mapGlobe(globe, closeIn: .standard)
        .reinventedNight() // phase 4: the map turns dark when the sun is down over it
        .mapControls {}
        // The globe follows the person's zoom as it happens, not after the map stops; the map's own flight keeps the
        // style it started with until it lands (`ReinventedMapModel.fly`).
        .onMapCameraChange(frequency: .continuous) { context in
            if Date() >= model.landsBy, ReinventedMapModel.isArea(context.region) { globe.follow(context.region) }
            if !model.moving { model.moving = true }
        }
        .onMapCameraChange(frequency: .onEnd) { context in
            if ReinventedMapModel.isArea(context.region) { globe.follow(context.region) }
            model.moving = false
            model.moved(to: context.region)
        }
        .background {
            GeometryReader { geo in
                Color.clear
                    .onAppear { model.mapSize = geo.size }
                    .onChange(of: geo.size) { _, size in model.mapSize = size }
            }
        }
        .accessibilityIdentifier("reinventedPulse.map")
    }

    @ViewBuilder
    private func pin(_ group: ReinventedPinGroup) -> some View {
        let lit = model.focused == group.id || group.lead.matches(spotlight: model.spotlightId)
        let drawn = ReinventedMapPin(lead: group, focused: lit, pictures: model.picturing.contains(group.id))
        if group.count > 1 {
            drawn
                .scaleEffect(group.clusterScale, anchor: .bottom)
                .overlay(alignment: .topTrailing) { ReinventedPinCount(count: group.count).offset(x: 4, y: -4) }
                .onTapGesture { if !model.zoom(into: group) { onOpen(group.lead, group.members) } }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(group.count) here")
                .accessibilityHint("Zooms in")
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("reinventedPulse.group.\(group.id)")
        } else {
            drawn.onTapGesture { onOpen(group.lead, group.members) }
        }
    }
}

/// One pin: a ring for a Moment (today's ring pin), a mark on the ground for a post that stays, a ticket for a plan.
struct ReinventedMapPin: View {
    let item: ReinventedMapModel.Item
    let focused: Bool
    /// PHASE-6 L: false beyond the 40 pins nearest the map's middle (a post's or kept Moment's face only).
    var pictures = true
    var litAs: String? // its group's pin that matches what the map was asked (`ReinventedPinGroup.litAs`)
    var clustered = false
    var showElevation = true

    var body: some View {
        Group {
            switch item {
            case let .ring(ring):
                ReinventedLivingRing(ring: ring, clustered: clustered, showElevation: showElevation)
                    .accessibilityLabel("\(ring.author.shortName)'s Moment")
            case let .mark(mark):
                ReinventedPicturePin(item: item, pictures: pictures, clustered: clustered)
                    .accessibilityLabel(mark.headsUp ? "Heads-up" : "A post that stays")
            case .kept:
                ReinventedPicturePin(item: item, pictures: pictures, clustered: clustered)
                    .accessibilityLabel("A kept Moment")
            case let .ticket(ticket):
                ticketPin(ticket).reinventedBeacon(ticket) // phase 4: glows while rings float
            }
        }
        .scaleEffect(focused ? 1.18 : 1, anchor: .bottom)
        .reinventedLit(litAs ?? item.id) // phase 4: lit or dimmed while the map shows what it was asked
        .animation(.spring(response: 0.3), value: focused)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("reinventedPulse.pin.\(item.id)")
    }

    private func ticketPin(_ ticket: PlanPinDTO) -> some View {
        HStack(spacing: 4) {
            Icon(.calendarCheck, size: 13, strokeWidth: 2.2, color: .white)
            Text(ticket.title)
                .pulseFont(12, weight: .bold)
                .foregroundStyle(.white)
                .lineLimit(1)
        }
        .padding(.horizontal, 8)
        .frame(height: 26)
        .frame(maxWidth: 150)
        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Theme.Color.primarySolid))
        .shadow(color: .black.opacity(0.2), radius: 3, y: 1)
        .accessibilityLabel("Plan: \(ticket.title)")
    }
}
