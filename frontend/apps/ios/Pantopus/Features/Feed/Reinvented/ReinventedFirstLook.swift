//
//  ReinventedFirstLook.swift
//  Pantopus
//
//  The wider first look (the founder, 2026-11-29; the web's in `ReinventedPulse.tsx`). Only Around me's first view of
//  this visit: when the list's first page for the part of the map it follows and the map's own answer for the view it
//  settled on are both empty, the server is asked once where the nearest things are (`GET /api/reinvented/nearest`,
//  within 25 miles, else 100, with the map's time and filters). With a box the map flies there and a note says "Nothing
//  nearby yet. Showing the closest posts, about 30 miles away." for about 4 seconds; with nothing within 100 miles (and
//  no filters on) it stays and says "No posts here yet. Be the first." for about 3. Any move of the person's before the
//  answer (a hand on the map, the lens, another reach, My place, a pin or a row lit, My Atlas) drops it. A far-out first
//  view is left to `ReinventedMapStart`'s repair, and when that repair moves the map there is no wider look at all. The
//  note is announced to VoiceOver without interrupting, fades only without Reduce Motion, and sits under the top line
//  and its pills, clear of the rail.
//

import MapKit
import Observation
import SwiftUI

@Observable
@MainActor
final class ReinventedFirstLook {
    struct Note: Equatable {
        let text: String
        let seconds: Double
        let id = UUID()
    }

    private enum Stage { case waiting, asked, done }

    private(set) var note: Note?
    @ObservationIgnored private var stage = Stage.waiting
    /// Counts the person's moves: an answer asked before one of them is dropped.
    @ObservationIgnored private var moves = 0
    /// The map's latest answer: the area it was read for, and every drawn pin's coordinate (so First Look checks only the
    /// open part above the sheet, never a pin hidden underneath it).
    @ObservationIgnored private var mapAnswer: (region: MKCoordinateRegion, coordinates: [CLLocationCoordinate2D])?
    @ObservationIgnored private weak var map: ReinventedMapModel?
    @ObservationIgnored private weak var pulse: ReinventedPulseModel?
    @ObservationIgnored private let api: APIClient

    /// Wider than this (degrees of latitude) is far out: not a view of the person's place.
    private static let farOut = 2.0

    init(api: APIClient = .shared) {
        self.api = api
    }

    func attach(map: ReinventedMapModel, pulse: ReinventedPulseModel) {
        self.map = map
        self.pulse = pulse
        map.watch(self)
    }

    /// The person moved (or the map was moved for them to where things are): nothing is asked any more, and an answer
    /// already asked for is dropped.
    func moved() {
        moves += 1
        if stage == .waiting { stage = .done }
    }

    /// One of the map's answers (`ReinventedMapStart.answer`), with the area it was read for.
    func mapAnswered(_ answer: ReinventedMapResponse, in region: MKCoordinateRegion) {
        let rings = answer.rings.filter { !$0.noLocation }.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
        let marks = answer.marks.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
        let kept = answer.kept.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
        let tickets = answer.tickets.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
        mapAnswer = (region, rings + marks + kept + tickets)
        check()
    }

    /// Whether the opening view's two first answers are in: the list's first page for the part of the map it follows,
    /// and the map's answer for the view it rests on. Both empty in the visible open part: the nearest is asked, once.
    func check() {
        guard stage == .waiting, let map, let pulse, !map.isLocatingStart else { return }
        if map.position.positionedByUser || pulse.reach != "around" || pulse.load == .needsPlace || map.atlas
            || ReinventedSearchedPlace.shared.place != nil {
            stage = .done
            return
        }
        guard let answered = mapAnswer, let box = pulse.box, let shown = map.shownRegion, !map.moving,
              !pulse.counting, !pulse.stale, pulse.load == .loaded, shown.span.latitudeDelta <= Self.farOut,
              Self.same(answered.region, shown), Self.box(box, liesIn: ReinventedMapBox(shown)) else { return }
        stage = .done
        let openEmpty = !answered.coordinates.contains { box.holds($0) }
        guard openEmpty, pulse.isLocallyEmpty else { return }
        stage = .asked
        let asked = moves
        Task { await ask(asked, at: shown) }
    }

    private func ask(_ asked: Int, at region: MKCoordinateRegion) async {
        guard let map else { return }
        let here = DeviceLocationProvider.shared.lastKnown()
        let endpoint = ReinventedEndpoints.nearest(
            at: here.map { ($0.latitude, $0.longitude) },
            time: map.time,
            filters: map.filters
        )
        stage = .done
        // An older server (404) or a failed read: the map stays where it opened, as before.
        guard let found: ReinventedNearestResponse = try? await api.request(endpoint), asked == moves,
              !map.position.positionedByUser, !map.moving, !map.atlas,
              let shown = map.shownRegion, Self.same(shown, region), pulse?.reach == "around",
              ReinventedSearchedPlace.shared.place == nil else { return }
        if let box = found.box {
            if let widened = found.time, widened != map.time {
                map.pick(time: widened, persist: false)
            }
            map.flyFit(box, into: ReinventedSearchedPlace.shared.lastOpen)
            show(Note(text: Self.foundLine(time: found.time, miles: found.miles ?? 0), seconds: 4))
        } else if map.filters == nil, ["live", "all"].contains(map.time) {
            // Nothing within 100 miles at all (All time, or Live that widened to All time): true to say. With filters on, or a
            // narrower When, the filters' own empty words stay and say it.
            show(Note(text: "No posts here yet. Be the first.", seconds: 3))
        }
    }

    /// Note shown when First Look widens time and/or moves to the closest posts.
    private static func foundLine(time: String?, miles: Int) -> String {
        let away = distance(miles)
        switch time {
        case "week": return "Quiet in the last 24h. Showing posts from this week, \(away)."
        case "all": return "Quiet right now. Showing earlier posts, \(away)."
        default: return "Nothing nearby yet. Showing the closest posts, \(away)."
        }
    }

    private func show(_ next: Note) {
        note = next
        // Spoken after whatever VoiceOver is saying, never over it.
        var words = AttributedString(next.text)
        words.accessibilitySpeechAnnouncementPriority = .default
        AccessibilityNotification.Announcement(words).post()
    }

    /// The note's time is over.
    func clear(_ shown: Note) {
        if note == shown { note = nil }
    }

    /// "within 1 mile", "within 5 miles" up to 25 (the list's own bands), else "about 30 miles away".
    static func distance(_ miles: Int) -> String {
        let words = miles == 1 ? "1 mile" : "\(miles) miles"
        return miles > 25 ? "about \(words) away" : "within \(words)"
    }

    /// The same area within a nudge (matching `ReinventedPulseModel`), so slight GPS updates never cancel First Look.
    private static func same(_ one: MKCoordinateRegion, _ other: MKCoordinateRegion) -> Bool {
        ReinventedMapBox(one).isAbout(ReinventedMapBox(other))
    }

    /// Within the nudge the list itself lets pass (`ReinventedMapBox.nudge`): it keeps its area for a move that small, so
    /// held to a metre, a map that had only been nudged never counted as showing the list's area and nothing was asked.
    private static func box(_ inner: ReinventedMapBox, liesIn outer: ReinventedMapBox) -> Bool {
        let slack = inner.nudge
        return inner.south >= outer.south - slack.latitude && inner.north <= outer.north + slack.latitude
            && inner.west >= outer.west - slack.longitude && inner.east <= outer.east + slack.longitude
    }
}

extension ReinventedMapModel {
    /// Flies the map so `box` fills `open` (the part above the sheet and under the top line, or beside the list window),
    /// with air around it; `open` unknown, the whole map.
    func flyFit(_ box: ReinventedNearestResponse.Box, into open: ReinventedMapBox?, seconds: Double = 0.6) {
        var span = MKCoordinateSpan(latitudeDelta: (box.north - box.south) * 1.3, longitudeDelta: (box.east - box.west) * 1.3)
        var centre = CLLocationCoordinate2D(latitude: (box.south + box.north) / 2, longitude: (box.west + box.east) / 2)
        if let region = shownRegion, let open, open.east - open.west < 360, open.north > open.south, open.east > open.west {
            // The open part's share of the map: the box fills that share, not the whole map under the sheet.
            let latShare = (open.north - open.south) / max(region.span.latitudeDelta, 1e-6)
            let lngShare = (open.east - open.west) / max(region.span.longitudeDelta, 1e-6)
            span.latitudeDelta /= min(max(latShare, 0.2), 1)
            span.longitudeDelta /= min(max(lngShare, 0.2), 1)
            // The map's own shape, kept (MapKit would widen one side to fit it), so the offset lands where it is aimed.
            let shape = region.span.longitudeDelta / max(region.span.latitudeDelta, 1e-6)
            if span.longitudeDelta / span.latitudeDelta < shape {
                span.longitudeDelta = span.latitudeDelta * shape
            } else {
                span.latitudeDelta = span.longitudeDelta / shape
            }
            // The open part's offset from the map's middle, scaled from today's span to the new one.
            centre.latitude += (region.center.latitude - (open.south + open.north) / 2) * span.latitudeDelta / region.span.latitudeDelta
            centre.longitude += (region.center.longitude - (open.west + open.east) / 2) * span.longitudeDelta
                / region.span.longitudeDelta
        }
        fly(MKCoordinateRegion(center: centre, span: span), seconds: seconds)
    }
}

/// The first look's hooks and its note, over the Pulse view: the note under the top line and its pills (`top`), past
/// the list window side by side (`leading`), clear of the rail at the right.
struct ReinventedFirstLookNote: ViewModifier {
    let look: ReinventedFirstLook
    let map: ReinventedMapModel
    let pulse: ReinventedPulseModel
    let inAtlas: Bool
    let lensOpen: Bool
    let top: CGFloat
    let leading: CGFloat
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) { note }
            .animation(still ? nil : .easeInOut(duration: 0.3), value: look.note)
            .onAppear { look.attach(map: map, pulse: pulse) }
            .onChange(of: pulse.counting) { _, _ in look.check() }
            .onChange(of: pulse.load) { _, _ in look.check() }
            .onChange(of: map.moving) { _, moving in if !moving { look.check() } }
            // The person's own moves: a hand on the map, the lens, another reach, My Atlas, a pin or a row lit.
            .onChange(of: map.position.positionedByUser) { _, byHand in if byHand { look.moved() } }
            .onChange(of: lensOpen) { _, open in if open { look.moved() } }
            .onChange(of: pulse.reach) { _, _ in look.moved() }
            .onChange(of: inAtlas) { _, _ in look.moved() }
            .onChange(of: map.focused) { _, lit in if lit != nil { look.moved() } }
            // Back at the front: location may have been allowed in Settings meanwhile, and the map may now know where to go.
            .onChange(of: phase) { _, now in if now == .active { Task { await map.centerIfNeeded() } } }
    }

    @ViewBuilder private var note: some View {
        if let note = look.note {
            Text(note.text)
                .pulseFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14)
                .padding(.vertical, Spacing.s2)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .shadow(color: .black.opacity(0.12), radius: 8, y: 2)
                .frame(maxWidth: 420)
                .padding(.top, top + 6)
                .padding(.leading, leading + 64)
                .padding(.trailing, 64)
                .allowsHitTesting(false)
                .transition(still ? .identity : .opacity)
                .accessibilityIdentifier("reinventedPulse.firstLook")
                .task(id: note.id) {
                    try? await Task.sleep(for: .seconds(note.seconds))
                    look.clear(note)
                }
        }
    }
}
