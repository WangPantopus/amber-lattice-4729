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
    /// Spotlights a newly published Moment or Post above clusters for 20 seconds.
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

    /// Flies (and zooms in when zoomed far out) so `coordinate` is comfortably visible; returns the destination region when flying.
    @discardableResult
    func bringIntoView(_ coordinate: CLLocationCoordinate2D, into open: ReinventedMapBox? = nil) -> MKCoordinateRegion? {
        let tooWide: Bool = if let region = shownRegion {
            region.span.latitudeDelta > 0.35 || region.span.longitudeDelta > 0.35
        } else {
            true
        }
        let visible: Bool = if let open {
            coordinate.latitude >= open.south && coordinate.latitude <= open.north &&
                coordinate.longitude >= open.west && coordinate.longitude <= open.east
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
        let target = MKCoordinateRegion(center: coordinate, span: span)
        let centre = open?.centre(putting: coordinate, in: target) ?? coordinate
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

    func body(content: Content) -> some View {
        content
            .onChange(of: uploads.postings.last?.id) { _, _ in
                guard let latest = uploads.postings.last, !latest.noLocation else { return }
                prepareForSpot(rereadIfTimeChanged: true)
                map.bringIntoView(CLLocationCoordinate2D(latitude: latest.latitude, longitude: latest.longitude))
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

    private func prepareForSpot(rereadIfTimeChanged: Bool, stepDownSheet: Bool = true) {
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
    }

    private func handlePostCreated(_ created: PulsePostCreated) {
        let placed = created.latitude != nil && created.longitude != nil
        prepareForSpot(rereadIfTimeChanged: false, stepDownSheet: placed)
        map.spotlight(created.postId)
        let destination: MKCoordinateRegion? = if let lat = created.latitude, let lng = created.longitude {
            map.bringIntoView(CLLocationCoordinate2D(latitude: lat, longitude: lng))
        } else {
            nil
        }
        map.reread(in: destination)
    }

    private func handleFinished() {
        let spot = uploads.liveSpot
        uploads.liveSpot = nil
        let momentId = uploads.liveMomentId
        uploads.liveMomentId = nil
        var destination: MKCoordinateRegion?
        if let spot {
            prepareForSpot(rereadIfTimeChanged: false)
            destination = map.bringIntoView(spot)
        } else {
            prepareForSpot(rereadIfTimeChanged: false, stepDownSheet: false)
        }
        if let momentId {
            map.spotlight(momentId)
        }
        let leaveExplore = model.reach == "explore"
        let miles = model.miles
        Task {
            async let mapDone: Void = map.rereadAndAwait(in: destination)
            async let listDone: Void = leaveExplore
                ? model.pick(reach: "around", miles: miles)
                : model.refresh(forgettingKept: true)
            async let stripDone: Void = strip.read()
            _ = await (mapDone, listDone, stripDone)
            uploads.clearLive()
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
