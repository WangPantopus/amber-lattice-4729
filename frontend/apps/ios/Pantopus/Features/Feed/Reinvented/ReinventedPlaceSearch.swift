//
//  ReinventedPlaceSearch.swift
//  Pantopus
//
//  The lens finds places too (founder, 2026-11-29), as the web's (`AskTheMap.tsx`): as the words are typed, up to four
//  towns or places come first ("Seattle, WA", from the phone's own place search, the one Places you follow uses), and
//  picking one takes the map there at a town's size; the list follows the map, so it lists that place. While a place is
//  searched the full-height list keeps listing it, and a pill with ✕ names it in the top line and at the top of the list.
//  ✕ flies the map back to the person's own place; the locate button or a new search clears it; a rest of the map with
//  the place out of view (the person panned away) drops it. A fresh launch starts around the person.
//

import MapKit
import Observation
import SwiftUI

/// The place searched in the lens, and the part of the map the list read for it last.
@Observable
@MainActor
final class ReinventedSearchedPlace {
    struct Place: Equatable {
        let label: String
        let latitude: Double
        let longitude: Double

        var coordinate: CLLocationCoordinate2D {
            CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        }

        /// The town's name alone ("Seattle"), for the pill.
        var name: String {
            label.components(separatedBy: ",").first ?? label
        }
    }

    static let shared = ReinventedSearchedPlace()
    private static var byWindow: [String: ReinventedSearchedPlace] = [:]

    /// One per window of the app (`\.appSceneID`): the first has the shared one, so with one window there is only that.
    static func of(window id: String?) -> ReinventedSearchedPlace {
        guard let id else { return shared }
        if let known = byWindow[id] { return known }
        let place = byWindow.isEmpty ? shared : ReinventedSearchedPlace()
        byWindow[id] = place
        return place
    }

    private(set) var place: Place?
    /// The part of the map the list last read while the map showed: at full height the list keeps reading it.
    @ObservationIgnored var box: ReinventedMapBox?
    /// From the pick until a rest with the place in view: the rests on the way there never drop it.
    @ObservationIgnored private var flying = false
    /// The part of the map the list follows, at its last rest with the map in view (whatever the reach): a place picked
    /// is flown into it, not under the sheet.
    @ObservationIgnored var lastOpen: ReinventedMapBox?
    /// The same with the sheet at half, whatever its rest: where a sheet stepped down from full leaves the map open.
    @ObservationIgnored var halfOpen: ReinventedMapBox?
    /// The part of the map the list followed at its last rest, unless the person's own place was in it (`kept`).
    private(set) var away: ReinventedMapBox?
    /// That part, wherever their place is: what an open list is with nothing of their own area within reach (2026-12-22).
    @ObservationIgnored private(set) var part: ReinventedMapBox?
    /// Where the map stood then.
    @ObservationIgnored private var stood: MKCoordinateRegion?

    /// Where the person is, as the map opens on it: the phone's last fix, else the Home this phone already holds.
    static var ownPlace: CLLocationCoordinate2D? {
        if let here = DeviceLocationProvider.shared.lastKnown() { return here }
        let home = HomesStoreReads.peekMyHomes()?.value.homes.lazy.compactMap(\.location).first
        return home.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
    }

    /// The map was left away from the person's own place (founder, 2026-12-04): at full height the list keeps listing that part
    /// of it, under "Back to where I am". Nil at their place, and while none is known. That is asked now, not at the last rest:
    /// location may have been allowed since, or their homes read.
    var kept: ReinventedMapBox? {
        guard let away, let own = Self.ownPlace, !away.holds(own) else { return nil }
        return away
    }

    func set(_ label: String, at coordinate: CLLocationCoordinate2D) {
        place = Place(label: label, latitude: coordinate.latitude, longitude: coordinate.longitude)
        box = nil
        flying = true
    }

    func clear() {
        if place != nil { place = nil }
        box = nil
        flying = false
    }

    /// The account signed out (or another signed in): nothing of the last one's stays here for the next.
    static func signedOut() {
        for place in [shared] + byWindow.values {
            place.clear()
            (place.away, place.part, place.stood) = (nil, nil, nil)
        }
    }

    /// The map stands where it did when the list last followed it.
    func stands(at region: MKCoordinateRegion) -> Bool {
        stood.map { ReinventedMapModel.same($0, region) } ?? false
    }

    /// The map came to rest at `region` with `open` showing and the list following `shown` (`open` grown to its pins), or
    /// under an open list, with what will show once it is small: a searched place's box is kept for full height, and a place
    /// out of view goes (the person panned away from it). Away from the person's own place, what the list follows is kept
    /// for full height too.
    func rested(open: ReinventedMapBox, shown: ReinventedMapBox, at region: MKCoordinateRegion) {
        (part, stood) = (shown, region)
        let next = Self.ownPlace.map(shown.holds) == true ? nil : shown
        if next != away { away = next }
        guard let place else { return }
        let inView = place.latitude >= open.south && place.latitude <= open.north
            && place.longitude >= open.west && place.longitude <= open.east
        if inView {
            flying = false
            box = open
        } else if !flying {
            clear()
        }
    }
}

extension ReinventedMapModel {
    /// About a town across the phone's map (the web's zoom 12, Android's `OPEN_ZOOM`).
    static let townSpan = MKCoordinateSpan(latitudeDelta: 0.2, longitudeDelta: 0.2)
    /// Tight street-level zoom for a specific street address picked in the lens.
    static let addressSpan = MKCoordinateSpan(latitudeDelta: 0.015, longitudeDelta: 0.015)

    /// Flies the map to a place or street address searched, into `open`'s middle when given (the part above the sheet).
    func flyTown(to coordinate: CLLocationCoordinate2D, into open: ReinventedMapBox? = nil, isAddress: Bool = false) {
        let span = isAddress ? Self.addressSpan : Self.townSpan
        var centre = coordinate
        if let region = shownRegion, let open, open.east - open.west < 360 {
            // The open part's offset from the map's middle, scaled from today's span to the town's.
            let latitude = coordinate.latitude
                + (region.center.latitude - (open.south + open.north) / 2) * span.latitudeDelta / max(region.span.latitudeDelta, 1e-6)
            let longitude = coordinate.longitude
                + (region.center.longitude - (open.west + open.east) / 2) * span.longitudeDelta / max(region.span.longitudeDelta, 1e-6)
            centre = CLLocationCoordinate2D(latitude: min(max(latitude, -85), 85), longitude: longitude)
        }
        fly(MKCoordinateRegion(center: centre, span: span))
    }
}

/// A place or street address the lens found: its label, whether it is a street address, and the completion.
struct ReinventedFoundPlace: Identifiable {
    let completion: MKLocalSearchCompletion
    let label: String
    let isAddress: Bool

    var id: String {
        label
    }

    /// Up to four towns, places, or street addresses with their region; "Search Nearby" left out.
    static func found(_ results: [MKLocalSearchCompletion]) -> [ReinventedFoundPlace] {
        var seen = Set<String>()
        var out: [ReinventedFoundPlace] = []
        for result in results {
            let title = result.title.trimmingCharacters(in: .whitespaces)
            guard !title.isEmpty, result.subtitle != "Search Nearby" else { continue }
            let isAddress = title.first?.isNumber == true
            let region = result.subtitle.components(separatedBy: ",").first?.trimmingCharacters(in: .whitespaces) ?? ""
            let label = title.contains(",") || region.isEmpty ? title : "\(title), \(region)"
            guard seen.insert(label).inserted else { continue }
            out.append(ReinventedFoundPlace(completion: result, label: label, isAddress: isAddress))
            if out.count == 4 { break }
        }
        return out
    }
}

/// Under the open lens's field, once it holds words: the places & street addresses found, with Follow on towns/areas.
struct ReinventedLensPlaces: View {
    let words: String
    let onPlace: (String, CLLocationCoordinate2D, Bool) -> Void
    @State private var search = ReinventedPlaceSearch()
    @State private var following: [String: Bool] = [:] // label: true once followed, false while saving
    private let places = ReinventedPlacesYouFollow.shared
    /// The place tapped, while where it is is looked up; and that the last one tapped couldn't be found.
    @State private var finding: Task<Void, Never>?
    @State private var notFound = false

    var body: some View {
        let found = words.count >= 2 ? ReinventedFoundPlace.found(search.results) : []
        VStack(alignment: .leading, spacing: 0) {
            ForEach(found) { place in
                row(place)
                Divider()
            }
            if let error = places.error, !following.isEmpty {
                Text(error)
                    .pulseFont(sized: 12, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s1)
            }
            if notFound {
                Text("Couldn\u{2019}t find that place. Try again.")
                    .pulseFont(sized: 12, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s1)
                    .accessibilityIdentifier("reinventedPulse.lens.placeNotFound")
            }
        }
        .onChange(of: words, initial: true) { _, now in
            search.text = now.count >= 2 ? now : ""
            notFound = false
        }
        .onDisappear { finding?.cancel() }
    }

    private func row(_ place: ReinventedFoundPlace) -> some View {
        HStack(spacing: Spacing.s2) {
            Button {
                // One look-up at a time, let go when another place is tapped or the lens closes: an answer that came late
                // moved the map after the person had gone on, and one that failed did nothing, with no word.
                finding?.cancel()
                notFound = false
                finding = Task {
                    let coordinate = await search.coordinate(of: place.completion)
                    guard !Task.isCancelled else { return }
                    if let coordinate { onPlace(place.label, coordinate, place.isAddress) } else { notFound = true }
                }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(place.isAddress ? .navigation : .mapPin, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryTint)
                    Text(place.label)
                        .pulseFont(sized: 14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("reinventedPulse.lens.place")
            if !place.isAddress {
                followButton(place)
            }
        }
        .padding(.horizontal, Spacing.s3)
    }

    private func followButton(_ place: ReinventedFoundPlace) -> some View {
        let state = following[place.label]
        return Button {
            guard state == nil else { return }
            following[place.label] = false
            Task {
                guard let coordinate = await search.coordinate(of: place.completion) else {
                    following[place.label] = nil
                    return
                }
                let done = await places.follow(label: place.completion.title, at: coordinate)
                following[place.label] = done ? true : nil
            }
        } label: {
            Text(state == true ? "Following" : "Follow")
                .pulseFont(sized: 12, weight: .bold)
                .foregroundStyle(state == nil ? Theme.Color.primaryTint : Theme.Color.appTextSecondary)
                .padding(.horizontal, 10)
                .frame(height: 30)
                .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                .pointerHighlight(cornerRadius: Radii.pill)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(state != nil)
        .accessibilityLabel(state == true ? "Following \(place.label)" : "Follow \(place.label)")
        .accessibilityIdentifier("reinventedPulse.lens.follow")
    }
}

/// The place searched, as a pill with ✕ (the top line, and the top of the list).
struct ReinventedPlacePill: View {
    let place: ReinventedSearchedPlace.Place
    let onClear: () -> Void
    /// On a phone's top line this pill is the scope pill too (2026-12-22): its pin and name open the reach dial, and a
    /// name longer than the room left is cut at its end.
    var onOpenDial: (() -> Void)?

    var body: some View {
        HStack(spacing: 2) {
            if let onOpenDial {
                Button(action: onOpenDial) {
                    pinAndName.frame(height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .frame(height: 32)
                .accessibilityLabel("Showing \(place.label). Change what Pulse shows")
                .accessibilityIdentifier("reinventedPulse.scope")
            } else {
                pinAndName
            }
            Button(action: onClear) {
                // 30 drawn, 44 to the finger, over the end of the name: on its other side Map begins.
                Icon(.x, size: 13, strokeWidth: 2.4, color: Theme.Color.primaryTint)
                    .frame(width: 30, height: 44)
                    .frame(width: 44, alignment: .trailing)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .frame(width: 30, height: 32, alignment: .trailing)
            .accessibilityLabel("Stop showing \(place.label)")
            .accessibilityIdentifier("reinventedPulse.place.clear")
        }
        .frame(height: 32)
        .background(Capsule().fill(.regularMaterial))
        .overlay(Capsule().fill(Theme.Color.primaryTint.opacity(0.12)).allowsHitTesting(false))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedPulse.place")
    }

    private var pinAndName: some View {
        HStack(spacing: 2) {
            Icon(.mapPin, size: 13, strokeWidth: 2.2, color: Theme.Color.primaryTint)
            Text(place.name)
                .pulseFont(sized: 13, weight: .semibold)
                .foregroundStyle(Theme.Color.primaryTint)
                .lineLimit(1)
                .minimumScaleFactor(0.85) // as the town's in the scope pill
        }
        .padding(.leading, 10)
    }
}

// MARK: - A place searched in the lens (2026-11-29)

extension ReinventedPulseView {
    /// What a place or street address picked in the lens does; none in My Atlas.
    var placePicker: ((String, CLLocationCoordinate2D, Bool) -> Void)? {
        if inAtlas { return nil }
        return { label, coordinate, isAddress in pickPlace(label, coordinate, isAddress: isAddress) }
    }

    /// The part of the map not under the top line or the sheet (beside the list window, side by side); nil at full.
    /// `pins`: what the list follows, grown to every pin whose picture shows there (a pin stands on its spot, so one
    /// whose spot is just under the sheet's edge still shows above it: `ReinventedPulseWindowArea.reachingPins`).
    /// `rest`: for the sheet at that rest instead of where it is now.
    func openArea(in geo: GeometryProxy, sideBySide: Bool, pins: Bool = false, rest: Height? = nil) -> ReinventedMapBox? {
        let sheet = rest ?? height
        guard sideBySide || sheet != .full, let region = map.shownRegion else { return nil }
        if sideBySide {
            // The window covers part of the map, wherever it was left (PHASE-6 §8 M): what shows is the largest open band
            // beside it. The map runs under the safe area's insets too.
            let inset = geo.safeAreaInsets
            let screen = CGSize(
                width: geo.size.width + inset.leading + inset.trailing,
                height: geo.size.height + inset.top + inset.bottom
            )
            let window = map.listWindow.frame?.offsetBy(dx: inset.leading, dy: inset.top)
            return ReinventedMapBox(ReinventedPulseWindowArea.shown(region, screen: screen, besides: window, pins: pins))
        }
        // The map is drawn under the status bar and the tab bar too: what shows is between the top line and the sheet.
        let inset = geo.safeAreaInsets
        let whole = max(geo.size.height + inset.top + inset.bottom, 1)
        let top = (inset.top + topHeight) / whole
        let sheetTop = inset.top + ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.top(
            of: sheet, in: geo.size.height, fullTop: topHeight
        )
        let bottom = min(sheetTop + (pins ? ReinventedPulseWindowArea.pinHeight : 0), whole) / whole
        return ReinventedMapBox(ReinventedPulseWindowArea.shown(region, from: top, to: bottom))
    }

    func openLens() {
        withAnimation(.snappy(duration: 0.2)) { lensOpen = true }
    }

    /// The plans' tickets on the part of the map the list follows. The list holds posts and Moments, so the sheet's count
    /// and its empty note name them, never "nothing here" beside a ticket on the map.
    var plansHere: Int {
        guard let box = model.box, !inAtlas else { return 0 }
        return map.items.filter { item in
            if case .ticket = item { return box.holds(item.coordinate) }
            return false
        }.count
    }

    /// A place or street address picked in the lens: lit words clear, Close circle or Explore becomes Around me, and
    /// the map flies there (street zoom for an address, town zoom for a town); the list follows the map.
    func pickPlace(_ label: String, _ coordinate: CLLocationCoordinate2D, isAddress: Bool = false) {
        map.ask.clear()
        withAnimation(.snappy(duration: 0.2)) { lensOpen = false }
        let searched = map.searched
        searched.set(label, at: coordinate)
        if model.reach != "around" { Task { await model.pick(reach: "around", miles: model.miles) } }
        if !wide, height == .full { setHeight(.half) }
        map.flyTown(to: coordinate, into: searched.lastOpen, isAddress: isAddress)
    }

    /// ✕ on the place's pill: it goes, and the map flies back to where the person is.
    func clearPlace() {
        map.searched.clear()
        if !wide, height == .full { setHeight(.half) }
        map.goToPhone()
    }

    /// "See what's near me" is about to fly the map to where they are: an open list steps down to show it.
    func goNearMe() {
        if !wide, height == .full { setHeight(.half) }
    }

    /// The area the list follows: the part of the map not under the top line or the sheet, while the sheet rests at peek
    /// or half; in My Atlas or away from Around me, nil: the reach's whole list. `moved`: the map came to rest elsewhere.
    func follow(in geo: GeometryProxy, sideBySide: Bool, moved: Bool = false) {
        let searched = map.searched
        let open = openArea(in: geo, sideBySide: sideBySide)
        let half = openArea(in: geo, sideBySide: sideBySide, rest: .half)
        // Under the open list nothing of the map shows: what a flight aims for is what will, once the sheet steps down to
        // half (Pulse can open with the list open, 2026-12-21).
        if let part = open ?? half { searched.lastOpen = part }
        searched.halfOpen = half
        // After a flight of the app's own the list starts at its top (`fly`), and so does one opened while it is in the air.
        let flying = map.moving || Date() < map.landsBy
        let toTop = (moved || flying) && map.start.fresh && !map.position.positionedByUser
        if moved { map.start.fresh = false }
        guard !inAtlas, model.reach == "around", let region = map.shownRegion else {
            model.follow(nil)
            return
        }
        // At full the map is covered: the list keeps the part of the map it last followed, while a place is searched
        // (2026-11-29) or the map was left away from the person's own place (2026-12-04). At their own place, the
        // reach's whole list, or that part when nothing of their own area is within reach (2026-12-22).
        guard let open else {
            // The map has come to rest elsewhere under the open list (a flight, "Zoom out"), or was moved in another reach:
            // the part is what will show at half. A whole list on the screen stays, but for a place searched.
            if !searched.stands(at: region), searched.place != nil || !model.place.wholeShown, let half,
               let shown = openArea(in: geo, sideBySide: sideBySide, pins: true, rest: .half) {
                searched.rested(open: half, shown: shown, at: region)
            }
            // Still on its way to a place searched: what is drawn stays until it is there.
            if searched.place != nil, searched.box == nil { return }
            // (Pulse came up with its list open: the first answer says whether it stays so, `answered`.)
            let part = cameOpen ? nil : searched.part
            return model.follow(searched.place == nil ? searched.kept : searched.box, or: part, toTop: toTop)
        }
        // Every pin whose picture shows is in the list, its spot under the sheet's edge too.
        let shown = openArea(in: geo, sideBySide: sideBySide, pins: true) ?? open
        model.follow(shown, toTop: toTop)
        searched.rested(open: open, shown: shown, at: region)
    }

    /// The app is in front again with a place of theirs known since the map's last rest (location allowed in Settings): the
    /// open list goes by it now. A map nobody has moved, nor a pin lit on, flies there by itself, and the list goes along
    /// (`centerIfNeeded`).
    func lookAgain(in geo: GeometryProxy, sideBySide: Bool) {
        guard map.searched.away != nil, ReinventedSearchedPlace.ownPlace != nil,
              map.position.positionedByUser || map.focused != nil else { return }
        follow(in: geo, sideBySide: sideBySide)
    }

    /// "Back to where I am", at the top of a full list that kept another part of the map (2026-12-04); nil anywhere
    /// else, and with no place of their own to go back to. The sheet steps down to half and the map flies back to the
    /// person's own place, as Pulse opened.
    var backToOwnPlace: (() -> Void)? {
        let searched = map.searched
        guard !wide, height == .full, searched.place == nil, searched.kept != nil else { return nil }
        return {
            guard let own = ReinventedSearchedPlace.ownPlace else { return }
            setHeight(.half)
            map.flyTown(to: own, into: searched.lastOpen)
        }
    }

    /// The rows a pin stands for in the list, a ring's newest Moment first; a plan's ticket has none.
    func rowIds(of item: ReinventedMapModel.Item) -> [String] {
        switch item {
        case let .ring(ring): ring.moments.map { "moment-\($0.id)" }
        case let .mark(mark): ["post-\(mark.post.id)"]
        case let .kept(kept): ["moment-\(kept.moment.id)"]
        case .ticket: []
        }
    }

    /// A pin's first tap with the sheet at its peek: the sheet rises to half, which leaves the list a smaller part of the
    /// map to follow. That part's first page keeps the pin's row in view, and a pin the sheet would cover is flown into
    /// what stays open (`half`). Without these the list went back to its top and the pin ended under the sheet.
    func raise(for item: ReinventedMapModel.Item, rows: [String], into half: ReinventedMapBox?) {
        let flies = half.map { !$0.holds(item.coordinate) } ?? false
        model.goTo(rows: rows, flies: flies)
        setHeight(.half)
        if flies { map.light(item, in: half) }
    }
}
