//
//  PlansMapBeside.swift
//  Pantopus
//
//  The Plans map beside the list's column (`PlansListColumn`), on a wide
//  screen (the iPhone Duo open, held sideways): the phone's map
//  (`PlansMapCanvas`), out to the screen's edge under the side tab bar, with
//  "Show my location" in its corner. A tapped pin opens its plan in the
//  column. The plan open there shows selected and the others dim; the
//  camera keeps its zoom, and moves only to bring that plan into sight.
//  With no location yet it stands where the open plan's own header shows it
//  (`PlansOpenPlan`) unless that place is in sight already, else around the
//  person's home; with neither nothing is drawn, since a map with nowhere to
//  look shows the whole country.
//  The map starts Plans, and reads them again when they change, since it
//  stays on screen while a plan covers the column's list (a plan link opens
//  the column on the plan): a request sent or answered there shows on its
//  pin at once.
//

import MapKit
import SwiftUI

struct PlansMapBeside: View {
    let viewModel: PlansMapViewModel
    /// The plan open in the column, shown selected.
    let selectedId: String?
    let onOpen: @MainActor (PlanPinDTO) -> Void
    @State private var camera: MapCameraPosition = .automatic
    /// The map has had its first look, or the last map's place: from then on a plan open in the column keeps it where it is.
    @State private var placed = false
    /// The camera stands somewhere: the map is drawn from then on.
    @State private var hasLook = false
    /// This map has not stood anywhere yet: it may take up the last map's place.
    @State private var isNew = true
    /// The plan open in the column, once it is read, and the plan that read was for.
    @State private var openPlan: PlansOpenPlan?
    @State private var readPlanId: String?
    /// The camera stands on the open plan alone: there is no location, or the plan is far from it. Closing the plan
    /// brings the map back.
    @State private var standsOnPlan = false
    /// The home the camera was put around, with no location: from then on the map stays where it is moved to.
    @State private var homeShown: UserCoordinate?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geo in
            let insets = geo.safeAreaInsets
            // The map runs under the status bar, the side tab bar and the home indicator. Its leading edge is the
            // list's: the list beside it sets that inset, and the map widens as the list slides away
            // (`PlansListStowing`). Never under the list, which would cover Apple's Maps mark and Legal link.
            let mapSize = CGSize(
                width: geo.size.width + insets.trailing,
                height: geo.size.height + insets.top + insets.bottom
            )
            let window = openMap(size: geo.size, insets: insets)
            ZStack(alignment: .topTrailing) {
                if hasLook {
                    PlansMapCanvas(
                        viewModel: viewModel,
                        camera: $camera,
                        selectedId: selectedId,
                        openPlan: shownPlan,
                        isBesidePlan: selectedId != nil,
                        pinHint: "Opens the plan",
                        onPin: onOpen,
                        onCluster: { zoom(to: $0, window: window, mapSize: mapSize) },
                        onBackground: {}
                    )
                    .ignoresSafeArea(edges: [.top, .bottom, .trailing])
                } else {
                    PlansMapWaiting(isAsking: viewModel.phase == .needsLocation && selectedId == nil)
                }
                if viewModel.phase == .ready, !viewModel.isEmpty {
                    PlansLocateButton(viewModel: viewModel)
                        .padding(.top, Spacing.s1)
                        .padding(.trailing, Spacing.s3)
                }
            }
            .onChange(of: mapSize.height, initial: true) { _, mapHeight in
                if abs(viewModel.mapPoints - mapHeight) > 1 { viewModel.mapPoints = mapHeight }
            }
            .onChange(of: mapSize) { _, _ in
                // No room to stand in until now.
                guard !hasLook else { return }
                restoreCamera(window: window, mapSize: mapSize)
                stand(on: anchor, window: window, mapSize: mapSize)
            }
            .onChange(of: viewModel.fitRequest) { _, _ in fitPlans(window: window, mapSize: mapSize) }
            .onChange(of: viewModel.widenRequest) { _, _ in widen(window: window, mapSize: mapSize) }
            .onChange(of: viewModel.recenterRequest) { before, _ in
                recenter(isFirst: before == 0, window: window, mapSize: mapSize)
            }
            .onChange(of: selectedId) { _, id in
                if id == nil { leavePlan(window: window, mapSize: mapSize) }
                bringIntoSight(id, window: window, mapSize: mapSize)
            }
            .onChange(of: openPlan?.id) { _, _ in bringIntoSight(selectedId, window: window, mapSize: mapSize) }
            .onAppear { restoreCamera(window: window, mapSize: mapSize) }
            .onChange(of: anchor, initial: true) { _, anchor in stand(on: anchor, window: window, mapSize: mapSize) }
        }
        .task { await viewModel.start() }
        .task(id: selectedId) { await readOpenPlan() }
        .refreshesOnStoreChange(affects: { PlansStoreReads.affects($0) }, perform: {
            async let plans: Void = viewModel.start()
            async let plan: Void = readOpenPlan(again: true)
            _ = await (plans, plan)
        })
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("plansMapBeside")
    }

    /// The map clear of "Show my location" and the edges, in the map's own coordinates (it starts under the
    /// status bar, at the list's edge, and runs under the side tab bar). A pin's head stands about 44 pt above its point.
    private func openMap(size: CGSize, insets: EdgeInsets) -> CGRect {
        CGRect(x: 32, y: insets.top + 72, width: size.width - 64, height: size.height - 72 - 32)
    }

    /// A map made again for the same plans (an unfold, a turn) opens where the last one was left, at its zoom; with
    /// a plan open in the column, with that plan in the open map's middle. Plans read before any map settled: the
    /// first look.
    private func restoreCamera(window: CGRect, mapSize: CGSize) {
        guard !hasLook, viewModel.center != nil else { return }
        if let id = selectedId, let pin = point(of: id), let span = viewModel.lastRegion?.span {
            camera = .region(centered(on: pin, span: span, window: window, mapSize: mapSize))
            placed = true
            hasLook = true
        } else if let last = viewModel.lastCamera {
            camera = .camera(last)
            placed = true
            hasLook = true
        } else {
            fitPlans(window: window, mapSize: mapSize)
            if !hasLook { recenter(isFirst: false, window: window, mapSize: mapSize) }
        }
    }

    /// F1's first look: you and the plans around you, inside the open map. Once the map is placed, a plan open in the
    /// column keeps it where it is; a plan link opens the column before the first look, which takes that plan in too.
    private func fitPlans(window: CGRect, mapSize: CGSize) {
        guard let center = viewModel.center, selectedId == nil || !placed, !standsOnPlan else { return }
        // The pins can still be another area's: those of a plan or a home the map stood on before there was a location.
        let plans = viewModel.pins
            .filter { viewModel.kindFilter == nil || $0.kind == viewModel.kindFilter || $0.id == selectedId }
            .map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
            .filter { PlansOpenPlan.isNear($0, center) }
        guard !plans.isEmpty else { return }
        let points = plans
            + [CLLocationCoordinate2D(latitude: center.latitude, longitude: center.longitude)]
            + openPoint(near: center)
        guard let region = PlansCameraFit.region(showing: points, in: window, mapSize: mapSize) else { return }
        placed = true
        hasLook = true
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.35)) { camera = .region(region) }
    }

    /// F4 "Show": out far enough that the town with plans, `miles` away in a direction we don't know, fits.
    private func widen(window: CGRect, mapSize: CGSize) {
        guard let center = viewModel.center else { return }
        let miles = Double(viewModel.nearestElsewhere?.miles ?? 8) * 1.25 + 2
        guard let region = PlansCameraFit.region(showing: box(around: center, miles: miles), in: window, mapSize: mapSize)
        else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.4)) { camera = .region(region) }
    }

    /// "Show my location": about 5 miles across, around you, inside the open map. The first location (`isFirst`) with a
    /// plan open takes that plan in too; a plan far from it keeps the map.
    private func recenter(isFirst: Bool, window: CGRect, mapSize: CGSize) {
        guard let center = viewModel.center else { return }
        if isFirst, standsOnPlan, let plan = selectedId.flatMap(point(of:)), !PlansOpenPlan.isNear(plan, center) { return }
        let points = box(around: center, miles: 2.5) + (isFirst ? openPoint(near: center) : [])
        guard let region = PlansCameraFit.region(showing: points, in: window, mapSize: mapSize) else { return }
        standsOnPlan = false
        hasLook = true
        camera = .region(region)
    }

    private func zoom(to cluster: PlansCluster, window: CGRect, mapSize: CGSize) {
        // More plans on one point than fit side by side: the column lists them.
        if cluster.isOnePoint, cluster.count > PlansClustering.fanLimit { return }
        let span = PlansClustering.span(toOpen: cluster)
        let points = [
            CLLocationCoordinate2D(latitude: cluster.latitude + span / 2, longitude: cluster.longitude),
            CLLocationCoordinate2D(latitude: cluster.latitude - span / 2, longitude: cluster.longitude)
        ]
        guard let region = PlansCameraFit.region(showing: points, in: window, mapSize: mapSize) else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.35)) { camera = .region(region) }
    }

    /// A plan opened in the column: its pin into the open map, at the same zoom, when it's out of sight.
    private func bringIntoSight(_ id: String?, window: CGRect, mapSize: CGSize) {
        guard let id, let pin = point(of: id), mapSize.width > 0, mapSize.height > 0 else { return }
        let hasPin = viewModel.pin(for: id) != nil
        // With no location yet, a plan without a pin is `stand(on:)`'s, and so is the map's first look.
        guard viewModel.center != nil || hasPin && hasLook else { return }
        guard let region = viewModel.lastRegion else {
            if !hasPin { takeIn(pin, window: window, mapSize: mapSize) }
            return
        }
        guard !isInSight(pin, of: region, window: window, mapSize: mapSize) else { return }
        // A plan with a pin is in the area being looked at, and the map stays there when it closes.
        if let center = viewModel.center, !hasPin {
            standsOnPlan = !PlansOpenPlan.isNear(pin, center)
        }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) {
            camera = .region(centered(on: pin, span: region.span, window: window, mapSize: mapSize))
        }
    }

    /// The open plan was read before the map settled for the first time: the look around you again, with that plan in
    /// it, or the map on a plan far from you.
    private func takeIn(_ plan: CLLocationCoordinate2D, window: CGRect, mapSize: CGSize) {
        guard let center = viewModel.center else { return }
        if PlansOpenPlan.isNear(plan, center) {
            recenter(isFirst: true, window: window, mapSize: mapSize)
        } else if let region = headerRegion(around: plan, window: window, mapSize: mapSize) {
            standsOnPlan = true
            hasLook = true
            camera = .region(region)
        }
    }

    /// A region of this span with the pin at the open map's middle.
    private func centered(
        on pin: CLLocationCoordinate2D,
        span: MKCoordinateSpan,
        window: CGRect,
        mapSize: CGSize
    ) -> MKCoordinateRegion {
        MKCoordinateRegion(
            center: CLLocationCoordinate2D(
                latitude: pin.latitude + (window.midY - mapSize.height / 2) * span.latitudeDelta / mapSize.height,
                longitude: pin.longitude - (window.midX - mapSize.width / 2) * span.longitudeDelta / mapSize.width
            ),
            span: span
        )
    }

    /// Four points `miles` north, south, east and west of a center.
    private func box(around center: UserCoordinate, miles: Double) -> [CLLocationCoordinate2D] {
        let latitude = miles / 69
        let longitude = miles / (69 * max(cos(center.latitude * .pi / 180), 0.2))
        return [
            CLLocationCoordinate2D(latitude: center.latitude + latitude, longitude: center.longitude),
            CLLocationCoordinate2D(latitude: center.latitude - latitude, longitude: center.longitude),
            CLLocationCoordinate2D(latitude: center.latitude, longitude: center.longitude + longitude),
            CLLocationCoordinate2D(latitude: center.latitude, longitude: center.longitude - longitude)
        ]
    }
}

// MARK: - No location yet, and a plan open beside the map

private extension PlansMapBeside {
    /// Where the map stands while there is no location.
    enum Anchor: Equatable {
        case plan(id: String)
        case home(UserCoordinate)
        /// No home either, and no plan open that has a place.
        case nowhere
    }

    /// Nil where the map stays as it is: there is a location, the open plan is still being read, or it was opened from
    /// its pin.
    var anchor: Anchor? {
        guard viewModel.center == nil else { return nil }
        if let selectedId {
            if shownPlan != nil { return .plan(id: selectedId) }
            // A plan with a pin is in sight already, once the map is drawn.
            if viewModel.pin(for: selectedId) != nil, !hasLook { return .plan(id: selectedId) }
            // One that was read and has no place is online.
            if readPlanId != selectedId { return nil }
        }
        guard viewModel.phase == .needsLocation else { return nil }
        return viewModel.homeCenter.map(Anchor.home) ?? .nowhere
    }

    /// The plan read for the one open now.
    var shownPlan: PlansOpenPlan? {
        openPlan?.id == selectedId ? openPlan : nil
    }

    /// Where a plan is on this map: its pin, else the open plan's own place.
    func point(of id: String) -> CLLocationCoordinate2D? {
        if let pin = viewModel.pin(for: id) {
            return CLLocationCoordinate2D(latitude: pin.latitude, longitude: pin.longitude)
        }
        return shownPlan?.id == id ? shownPlan?.point : nil
    }

    /// The open map holds this place in this look.
    func isInSight(_ place: CLLocationCoordinate2D, of seen: MKCoordinateRegion, window: CGRect, mapSize: CGSize) -> Bool {
        let west = seen.center.longitude - seen.span.longitudeDelta / 2
        let north = seen.center.latitude + seen.span.latitudeDelta / 2
        return window.contains(CGPoint(
            x: (place.longitude - west) / seen.span.longitudeDelta * mapSize.width,
            y: (north - place.latitude) / seen.span.latitudeDelta * mapSize.height
        ))
    }

    /// The open plan's place, where one look can hold it with the location.
    func openPoint(near center: UserCoordinate) -> [CLLocationCoordinate2D] {
        guard let plan = selectedId.flatMap(point(of:)), PlansOpenPlan.isNear(plan, center) else { return [] }
        return [plan]
    }

    /// Read as the plan's own page reads it, where the map had no pin for it when it opened. A read that failed is that
    /// page's to say; a plan this person may no longer see leaves the map too. `again`: Plans changed. A plan opened from
    /// its pin isn't read then either, so the map stays where it was moved to since.
    func readOpenPlan(again: Bool = false) async {
        guard let id = selectedId, readPlanId == id || !again && viewModel.pin(for: id) == nil else {
            openPlan = nil
            readPlanId = nil
            return
        }
        var plan = shownPlan
        do {
            plan = try await PlansOpenPlan(PlansStoreReads.detail(id: id))
        } catch {
            if let error = error as? APIError, ScreenStore.isRefusal(error) { plan = nil }
        }
        guard !Task.isCancelled, id == selectedId else { return }
        openPlan = plan
        readPlanId = id
    }

    /// No location yet: the map on the open plan, at its header's scale, or around the person's home. A map made again (an
    /// unfold) opens where the last one was left if that still shows it.
    func stand(on anchor: Anchor?, window: CGRect, mapSize: CGSize) {
        let target: CLLocationCoordinate2D
        let region: MKCoordinateRegion?
        switch anchor {
        case nil:
            return
        case .nowhere:
            hasLook = false
            standsOnPlan = false
            return
        case let .plan(id):
            guard let place = point(of: id) else { return }
            // In sight already: the map stays as it is, as it does with a location. While it is still moving, where it is
            // going counts too: the look it last settled on is the one it leaves.
            let looks = [camera.region, viewModel.lastRegion].compactMap { $0 }
            if hasLook, !looks.isEmpty, looks.allSatisfy({ isInSight(place, of: $0, window: window, mapSize: mapSize) }) { return }
            target = place
            region = headerRegion(around: target, window: window, mapSize: mapSize)
        case let .home(home):
            // A plan opened from its pin closed: the map is around the home, or where it was moved to since.
            if hasLook, !standsOnPlan, homeShown == home { return }
            target = CLLocationCoordinate2D(latitude: home.latitude, longitude: home.longitude)
            region = PlansCameraFit.region(showing: box(around: home, miles: 2.5), in: window, mapSize: mapSize)
        }
        var keepsLastPlace = false
        if isNew, let last = viewModel.lastCamera, let seen = viewModel.lastRegion, seen.span.latitudeDelta < 1,
           abs(seen.center.latitude - target.latitude) < seen.span.latitudeDelta / 2,
           abs(seen.center.longitude - target.longitude) < seen.span.longitudeDelta / 2 {
            camera = .camera(last)
            keepsLastPlace = true
        } else if let region {
            withAnimation(hasLook && !reduceMotion ? .easeOut(duration: 0.35) : nil) { camera = .region(region) }
        } else {
            return
        }
        hasLook = true
        isNew = false
        switch anchor {
        case let .home(home):
            homeShown = home
            standsOnPlan = false
        case let .plan(id):
            // An unfold with a pin's plan open near the home: the map was being looked around there, and stays.
            let home = viewModel.homeCenter
            let isAround = keepsLastPlace && viewModel.pin(for: id) != nil && home.map { PlansOpenPlan.isNear(target, $0) } == true
            homeShown = isAround ? home : nil
            standsOnPlan = !isAround
        case nil, .nowhere:
            break
        }
    }

    /// The plan closed: back around you, where the map stood on that plan alone. With no location it is `stand(on:)`'s.
    func leavePlan(window: CGRect, mapSize: CGSize) {
        guard standsOnPlan, viewModel.center != nil else { return }
        standsOnPlan = false
        recenter(isFirst: false, window: window, mapSize: mapSize)
    }

    /// The streets around a plan as its header draws them at its full height: about 700 meters over it.
    func headerRegion(around point: CLLocationCoordinate2D, window: CGRect, mapSize: CGSize) -> MKCoordinateRegion? {
        guard mapSize.width > 0, mapSize.height > 0 else { return nil }
        let perPoint = 700 / Double(PlanHeaderMap.height) / 111_000
        let cosine = max(cos(point.latitude * .pi / 180), 0.2)
        let span = MKCoordinateSpan(
            latitudeDelta: perPoint * mapSize.height,
            longitudeDelta: perPoint / cosine * mapSize.width
        )
        return centered(on: point, span: span, window: window, mapSize: mapSize)
    }
}
