//
//  ReinventedPulsePosting.swift
//  Pantopus
//
//  Connects `MomentsUploader` to the reinvented Pulse tab: brings newly started or live Moments into view,
//  spotlights newly posted pins above clusters so they never disappear behind older pins, refreshes map, list
//  and strip as soon as an upload finishes, and clears the optimistic posting ring only after the real ring lands.
//

import CoreLocation
import MapKit
import SwiftUI

extension ReinventedMapModel.Item {
    /// The viewer's own Moment or Post published in the last 15 minutes: leads its cluster so it never hides.
    func isFreshOwn(at now: Date) -> Bool {
        let age = now.timeIntervalSince(newest)
        guard age >= -60, age <= 15 * 60 else { return false }
        switch self {
        case let .ring(ring): return ring.mine
        case let .mark(mark): return mark.post.viewerIsAuthor
        case .kept, .ticket: return false
        }
    }

    /// Matches a spotlighted Moment or Post id (just published by the viewer).
    func matches(spotlight: String?) -> Bool {
        guard let spotlight else { return false }
        switch self {
        case let .ring(ring): return ring.moments.contains { $0.id == spotlight }
        case let .mark(mark): return mark.post.id == spotlight
        case let .kept(kept): return kept.moment.id == spotlight
        case .ticket: return false
        }
    }
}

extension ReinventedMapModel {
    /// Spotlights a newly published Moment or Post for 20 seconds: it leads its group (`ReinventedPinGroup.make`) and is
    /// lit. Never a pin of its own over the group it left: MapKit draws the pin further south on top, and of two at
    /// one point either one (measured 2026-12-07), so the group it left covered it.
    func spotlight(_ id: String?) {
        guard let id, !id.isEmpty else { return }
        spotlightId = id
        spotlightTask?.cancel()
        spotlightTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(20))
            guard !Task.isCancelled, let self, spotlightId == id else { return }
            spotlightId = nil
        }
    }

    /// Flies (and zooms in when zoomed far out) so `coordinate` is comfortably visible; returns the destination region when
    /// flying. `open`: the part of the map not under the top line or the list's sheet; a spot outside it is not visible,
    /// and the flight puts the spot in its middle.
    @discardableResult
    func bringIntoView(_ coordinate: CLLocationCoordinate2D, into open: ReinventedMapBox? = nil) -> MKCoordinateRegion? {
        let tooWide: Bool = if let region = shownRegion {
            region.span.latitudeDelta > 0.35 || region.span.longitudeDelta > 0.35
        } else {
            true
        }
        let visible: Bool = if let open {
            // A pin stands above its spot, as wide as it is tall: clear of the open part's sides and top, not just in it.
            open.holds(coordinate) && open.holds(CLLocationCoordinate2D(
                latitude: coordinate.latitude + (open.north - open.south) * 0.15,
                longitude: coordinate.longitude
            )) && abs(coordinate.longitude - (open.west + open.east) / 2) <= (open.east - open.west) * 0.4
        } else if let region = shownRegion {
            abs(coordinate.latitude - region.center.latitude) <= region.span.latitudeDelta * 0.4 &&
                abs(coordinate.longitude - region.center.longitude) <= region.span.longitudeDelta * 0.4
        } else {
            false
        }
        guard !visible || tooWide else { return nil }
        let span = if let current = shownRegion?.span, !tooWide {
            current
        } else {
            MKCoordinateSpan(latitudeDelta: 0.035, longitudeDelta: 0.035)
        }
        var centre = coordinate
        if let open, let now = shownRegion {
            // The open part keeps its place on screen: its middle's offset from the map's, at the span flown to.
            let whole = open.centre(putting: coordinate, in: now)
            let north = (whole.latitude - coordinate.latitude) * span.latitudeDelta / max(now.span.latitudeDelta, 1e-9)
            var east = whole.longitude - coordinate.longitude
            east = (east - 360 * (east / 360).rounded()) * span.longitudeDelta / max(now.span.longitudeDelta, 1e-9)
            centre = CLLocationCoordinate2D(latitude: coordinate.latitude + north, longitude: coordinate.longitude + east)
        }
        let destination = MKCoordinateRegion(center: centre, span: span)
        fly(destination)
        return destination
    }
}

/// Observes `MomentsUploader` on the reinvented Pulse tab: frames newly posted Moments, refreshes map/list/strip
/// once upload + picture check settle, clears live posting rings without flicker, and shows the live status pill.
struct ReinventedMomentPostingHost: ViewModifier {
    let model: ReinventedPulseModel
    let map: ReinventedMapModel
    let strip: ReinventedStripModel
    let firstLook: ReinventedFirstLook
    @Binding var inAtlas: Bool
    @Binding var height: ReinventedPulseView.Height
    let topOffset: CGFloat

    @State private var uploads = MomentsUploader.shared
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content
            .onChange(of: uploads.postings.map(\.id)) { before, _ in
                // With two windows, only the one in use goes to it: the other keeps its place.
                guard AppScenes.shared.takesLinks(in: sceneID) else { return }
                // The posting just started (new ones go in at the front, `MomentsUploader.start`): never one that is
                // only left over when another ends or is discarded.
                // One shared later is on no map until its time: nothing goes to it.
                guard let latest = uploads.postings.first(where: { !before.contains($0.id) && !$0.noLocation && !$0.later })
                else { return }
                let open = prepareForSpot(rereadIfTimeChanged: true)
                map.bringIntoView(CLLocationCoordinate2D(latitude: latest.latitude, longitude: latest.longitude), into: open)
            }
            .onChange(of: uploads.finished) { _, _ in
                handleFinished()
            }
            .onReceive(NotificationCenter.default.publisher(for: .pulsePostsDidChange)) { change in
                guard let created = change.userInfo?[PulsePostsRefresh.createdKey] as? PulsePostCreated else { return }
                handlePostCreated(created)
            }
            .overlay(alignment: .top) {
                if let note = uploads.liveNote ?? uploads.plainNote ?? uploads.notice {
                    ReinventedMomentLivePill(text: note, confirms: uploads.liveNote != nil)
                        .padding(.top, topOffset + Spacing.s2)
                        .transition(.move(edge: .top).combined(with: .opacity))
                        .task(id: note) {
                            try? await Task.sleep(for: .seconds(4))
                            if uploads.liveNote != nil { GuidanceCenter.shared.pend(.doneFirstMoment) }
                            uploads.liveNote = nil
                            uploads.plainNote = nil
                            uploads.notice = nil
                        }
                }
            }
            .animation(.easeOut(duration: 0.25), value: uploads.liveNote ?? uploads.plainNote ?? uploads.notice)
    }

    /// Makes the map ready to show a new spot. Answers the part of the map left open for it (not under the top line or
    /// the list's sheet), as the list last followed it: the sheet's at half when it steps down from full here.
    @discardableResult
    private func prepareForSpot(rereadIfTimeChanged: Bool, stepDownSheet: Bool = true) -> ReinventedMapBox? {
        let searched = map.searched
        let open = stepDownSheet && height == .full ? searched.halfOpen ?? searched.lastOpen : searched.lastOpen
        firstLook.moved()
        if rereadIfTimeChanged {
            if map.time == "tonight" || map.time == "weekend" {
                map.pick(time: ReinventedMapModel.defaultTime, persist: false)
            }
        } else {
            map.ensureShowingNow()
        }
        if inAtlas {
            inAtlas = false
            map.show(atlas: false)
        }
        if stepDownSheet, height == .full { height = .half }
        return open
    }

    private func handlePostCreated(_ created: PulsePostCreated) {
        // Another window keeps its place, and only reads again.
        guard AppScenes.shared.takesLinks(in: sceneID) else { return map.reread() }
        let placed = created.latitude != nil && created.longitude != nil
        let open = prepareForSpot(rereadIfTimeChanged: false, stepDownSheet: placed)
        map.spotlight(created.postId)
        let destination: MKCoordinateRegion? = if let lat = created.latitude, let lng = created.longitude {
            map.bringIntoView(CLLocationCoordinate2D(latitude: lat, longitude: lng), into: open)
        } else {
            nil
        }
        map.reread(in: destination)
    }

    private func handleFinished() {
        // One window goes to it: the one in use. The others only read again.
        let goes = AppScenes.shared.takesLinks(in: sceneID)
        let (spot, momentId) = uploads.takeLive(in: sceneID)
        // Only a Moment that went live at a spot moves the map, the time, My Atlas or Explore. One held for review,
        // shared later, without a place or in while the app was closed has no new pin: the lists are only read again.
        let destination: MKCoordinateRegion? = if let spot {
            map.bringIntoView(spot, into: prepareForSpot(rereadIfTimeChanged: false))
        } else {
            nil
        }
        if let momentId {
            map.spotlight(momentId)
        }
        let leaveExplore = spot != nil && model.reach == "explore"
        let miles = model.miles
        Task {
            async let mapDone: Void = map.rereadAndAwait(in: destination)
            async let listDone: Void = leaveExplore
                ? model.pick(reach: "around", miles: miles)
                : model.refresh(forgettingKept: true)
            async let stripDone: Void = strip.read()
            _ = await (mapDone, listDone, stripDone)
            // The flight's landing cancels the read above (`moved(to:)`) and the map reads again where it rests. Until
            // it has the real ring the posting ring stays: the map hides it then, and the uploader lets it go by itself.
            if let momentId, spot != nil, !map.containsMoment(momentId) { return }
            // A window that didn't go there is done first: the ring is still needed on the map of the one that did.
            if goes { uploads.clearLive() }
        }
    }
}

private struct ReinventedMomentLivePill: View {
    let text: String
    let confirms: Bool

    var body: some View {
        HStack(spacing: Spacing.s2) {
            if confirms { Icon(.check, size: 16, strokeWidth: 2.75, color: Theme.Color.success) }
            Text(text)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 10)
        .momentsGlass(Capsule())
        .padding(.horizontal, Spacing.s6)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("reinventedPulse.liveNote")
    }
}

extension ReinventedPulseModel {
    /// A post was just made: the list it is in opens with it at its top. One sent to connections only is in Close
    /// circle, one sent to people nearby in Around me; on the other list it was missing, as if it hadn't posted. Moved,
    /// the answer is the line that says where it went; on its own list already, the list reads again so the post shows,
    /// and there is no line. `moves` is false in an app window it wasn't posted from: that one keeps its list.
    func showPosted(_ created: PulsePostCreated, moves: Bool) async -> String? {
        let home = created.toConnections ? "close" : "around"
        guard reach != home else {
            await refresh()
            return nil
        }
        guard moves else { return nil }
        Task { await pick(reach: home, miles: miles) }
        return created.toConnections
            ? "Posted to your connections. It's here in Close circle."
            : "Posted for people near you. It's here in Around me."
    }
}

/// A post made in the composer (`PulsePostsRefresh.notifyPostCreated`): the new Pulse opens the list it is in (Close
/// circle or Around me, `ReinventedPulseModel.showPosted`) and, when that moved the list, says where it went until the
/// line fades.
struct ReinventedPostedNote: ViewModifier {
    let pulse: ReinventedPulseModel
    let map: ReinventedMapModel
    @State private var note: String?
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .pulsePostsDidChange)) { change in
                guard let created = change.userInfo?[PulsePostsRefresh.createdKey] as? PulsePostCreated else {
                    // A post deleted on its own page (in its window, the list stays beside it), or one edited, closed
                    // or its author blocked: the list reads again, as today's feed does. One changed where it is (a
                    // reaction, a save, a reply) leaves the list and the reader's place in it alone.
                    let changed = change.userInfo?[PulsePostsRefresh.changeKey] as? PulsePostChange
                    // The loaded list hears this itself (`ReinventedPulseList`): read here only when it is not drawn
                    // (its skeleton or failure, or My Atlas in its place). Both reading, one cancelled the other.
                    let listHears = pulse.load == .loaded && !map.atlas
                    if !listHears, changed == nil || changed?.removed == true {
                        Task { await pulse.refresh(forgettingKept: true) }
                    }
                    return
                }
                let moves = AppScenes.shared.takesLinks(in: sceneID)
                Task { note = await pulse.showPosted(created, moves: moves) }
            }
            .overlay(alignment: .bottom) {
                if let note {
                    ToastView(message: ToastMessage(text: note, kind: .success))
                        .padding(.bottom, Spacing.s10)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .dismissToast(after: note, minimum: 4) { self.note = nil }
                        .accessibilityIdentifier("reinventedPulse.postedNote")
                }
            }
    }
}
