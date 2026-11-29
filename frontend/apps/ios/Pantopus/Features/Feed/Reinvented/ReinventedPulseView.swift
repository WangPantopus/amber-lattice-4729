//
//  ReinventedPulseView.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 1 (PHASE-1 §2 pieces 2 to 5; board B1): Pulse as it opens while `pulse_reinvented` is on.
//  The top row (the side menu, the scope pill with the town's name, the chat button), the Map | Atlas switch, the chips
//  the place has, and the list over the map. Phase 6 (PHASE-6 §2 A3): on a phone the list is a sheet with three rests
//  (peek, half: how it opens, full), moved only by its header (`ReinventedPulseSheet`); the List button is gone, the
//  sheet is the list. A Moment that fades is borderless and full
//  width with its time left; a post that stays is today's Pulse card with a status line. Bands mark the distance; the
//  list ends "Caught up around you. Keep exploring?". Built beside today's feed (`FeedView`), which shows whenever the
//  switch is off.
//

import MapKit
import SwiftUI

struct ReinventedPulseView: View {
    /// The sheet's rests on a phone (PHASE-6 A3). Side by side: half shows both, full the list alone, peek the map.
    enum Height {
        case peek, half, full

        static let phone: [Height] = [.peek, .half, .full]
    }

    let onOpenPost: (String) -> Void
    /// A post's window (PHASE-6 §8 O) opens a profile or Edit on the Pulse tab's stack (`ReinventedPostWindow`).
    var onRoute: ((PulseRoute) -> Void)?

    @State private var model = ReinventedPulseModel()
    @State private var map = ReinventedMapModel()
    @State private var strip = ReinventedStripModel()
    @State private var height: Height = .half
    @State private var showsFilters = false
    @State private var lensOpen = false
    private let filterStore = ReinventedPulseFilterStore.shared
    /// My Atlas (CONTRACT 6e, `ReinventedAtlas`): the switch's third choice, and the kept Moment opened from it.
    @State private var atlas = ReinventedAtlasModel()
    @State private var inAtlas = false
    @State private var atlasItem: MomentDTO?
    /// Someone's kept Moment that has ended, opened from its row or its pin: shown as its row shows it, never the viewer.
    @State private var keptItem: MomentDTO?
    /// "This Moment has ended." after a link to one that can't be played.
    @State private var linkNote: String?
    /// 700 pt wide or more (PHASE-6 E): the list floats as a panel at the left, folded away to a peek when asked.
    @State private var folded = false
    /// 700 pt wide or more (PHASE-6 §8 O): a Moment opened here plays in its own window over the map.
    @State private var postWindow = ReinventedPostWindowModel()
    /// Side by side now: Filters is a card at the right instead of a sheet (PHASE-6 §8 N).
    @State private var wide = false

    var body: some View {
        // Read in layout, so the first pass already picks over the map or beside it.
        GeometryReader { geo in
            let sideBySide = ReinventedPulseColumns.fits(width: geo.size.width)
            ZStack(alignment: .top) {
                ReinventedPulseMap(model: map, onOpen: open)
                    .ignoresSafeArea()
                    .reinventedPostWindowTaps(postWindow)
                ReinventedPostWindowDim(model: postWindow)
                if sideBySide {
                    panel(in: geo)
                } else {
                    overMap(in: geo)
                }
                ReinventedPostWindowHost(
                    model: postWindow,
                    wide: sideBySide,
                    size: geo.size,
                    // Where the list window rests (PHASE-6 §8 M); nil while it is put away.
                    besides: folded ? nil : ReinventedPulseWindowPlace.shared.frame,
                    onRoute: onRoute,
                    onOpenPost: onOpenPost,
                    map: map
                )
            }
            // The list follows what the map shows (PHASE-6 B): when the map rests, the sheet moves, or Atlas closes.
            .onChange(of: map.rests) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            .onChange(of: height) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            .onChange(of: inAtlas) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            .onChange(of: model.reach) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            .onChange(of: folded) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            // The list window let go in a new place (PHASE-6 §8 M): asked again for the part it leaves open.
            .onChange(of: ReinventedPulseWindowPlace.shared.frame) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            .onChange(of: sideBySide, initial: true) { _, now in wide = now }
        }
        // The tab keeps its pages to a reading column: where the map fits beside the list, Pulse takes the width.
        .readableColumnWidens(from: ReinventedPulseColumns.widensFrom)
        .task {
            // The kept filters and When first (PHASE-5 B: remembered per person on this phone), so the first reads carry them.
            filterStore.read()
            map.pick(time: filterStore.time)
            map.apply(filters: filterStore.params(time: map.time, forList: false))
            model.prime(filters: filterStore.params(time: map.time, forList: true))
            await model.refresh()
        }
        .task { await strip.read() }
        .onChange(of: filterStore.filters) { _, _ in applyFilters() }
        .onChange(of: map.time) { _, _ in applyFilters() }
        // On a phone (or a narrow window) Filters is a sheet; side by side, a card at the right (`filtersCard`).
        .sheet(isPresented: Binding(get: { showsFilters && !wide }, set: { showsFilters = $0 })) {
            ReinventedPulseFiltersSheet(map: map) { showsFilters = false }
        }
        .sheet(item: $keptItem) { moment in
            ReinventedKeptItem(moment: moment) { keptItem = nil }
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
        .sheet(item: $atlasItem) { moment in
            ReinventedAtlasItem(moment: moment, model: atlas) { atlasItem = nil }
                .presentationDetents([.large])
                // A Moment deleted for good leaves the map too.
                .onDisappear { if inAtlas { map.reread() } }
        }
        // A Moment's link or notice (PHASE-1 §3): with every Moment in Pulse, it plays here.
        .onChange(of: MomentsNavigator.shared.pending, initial: true) { _, _ in playLinked() }
        .alert(linkNote ?? "", isPresented: Binding(get: { linkNote != nil }, set: { if !$0 { linkNote = nil } })) {
            Button("OK", role: .cancel) {}
        }
        // The Studio closed (`ReinventedStudioCover`, on the Pulse tab's root): what it posted may be in the list.
        .onChange(of: ReinventedStudioPresenter.shared.closings) { _, _ in
            Task { await model.refresh() }
        }
        // The viewer closed: what was watched is seen now, so the map reads again (its rings turn grey, and a group's
        // picture moves on to its next unseen one: PHASE-6 L).
        .onChange(of: ReinventedViewerPresenter.shared.closings) { _, _ in map.reread() }
        // Someone was muted, blocked or shown again from a viewer: everything here is read again without (or with) them.
        .onChange(of: ReinventedViewerPresenter.shared.authorChanges) { _, _ in
            map.reread()
            Task {
                await model.refresh()
                await strip.read()
            }
        }
        .modifier(MomentRetakeListSheet())
        .modifier(MomentConvergenceListSheet())
        .modifier(MomentPinboardListSheet())
        .modifier(MomentMailItHost())
    }

    /// One camera (PHASE-1 §2.11): + opens the Studio. Its "+ Ask / Kind" comes with that piece.
    private var addButton: some View {
        addButton(small: false)
    }

    /// `small`: in the sheet's header at full (PHASE-6 A4), still 44 pt to the finger.
    private func addButton(small: Bool) -> some View {
        Button {
            ReinventedStudioPresenter.shared.composing = MomentsComposeRequest(model: MomentsComposerModel(), studio: true)
        } label: {
            Icon(.plus, size: small ? 18 : 26, strokeWidth: 2.6, color: .white)
                .frame(width: small ? 32 : 58, height: small ? 32 : 58)
                .background(Circle().fill(Theme.Color.primarySolid))
                .shadow(color: .black.opacity(small ? 0 : 0.25), radius: 6, y: 3)
                .frame(width: small ? 44 : 58, height: small ? 44 : 58)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Add a Moment")
        .accessibilityIdentifier("reinventedPulse.add")
    }

    // MARK: - Top

    /// Filters and When apply to Pulse's own list and map, not to My Atlas or Explore.
    private var filtering: Bool {
        !inAtlas && model.reach != "explore"
    }

    /// The filters on (or the When moved): the list and the map read again with them.
    private func applyFilters() {
        map.apply(filters: filterStore.params(time: map.time, forList: false))
        Task { await model.apply(filters: filterStore.params(time: map.time, forList: true)) }
    }

    // MARK: - The list over the map

    /// List, Map or Atlas: Atlas shows the person's kept Moments in the list's place and on the map.
    private func show(atlas: Bool, at next: Height) {
        if atlas { folded = false }
        inAtlas = atlas
        map.show(atlas: atlas)
        setHeight(next)
    }

    private func setHeight(_ next: Height) {
        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { height = next }
    }

    /// Under the top line and its pills: where the sheet's top stops at full.
    private var topHeight: CGFloat {
        4 + 44 + 8 + CGFloat(ReinventedPulsePills.count(map: map, filtering: filtering)) * 38
    }

    /// The header's one line: how many things the map holds and when ("23 here · Live"); following the map, the list's
    /// own count of the area (CONTRACT 11a).
    private var sheetLine: String {
        if inAtlas {
            let count = map.items.count
            return count == 1 ? "1 kept here" : "\(count) kept here"
        }
        let when = ReinventedMapModel.times.first { $0.key == map.time }?.title ?? "Live"
        // Following the map: the list's own count of the area. Otherwise (full, Close circle, Explore) the whole list,
        // never a count of the map's pins, which would say another number than the list under it.
        if model.box != nil, let count = model.count {
            return "\(count)\(model.countMore ? "+" : "") here · \(when)"
        }
        switch model.reach {
        case "close": return "Your circle · \(when)"
        case "explore": return "Today, elsewhere"
        default: return "Nearest first · \(when)"
        }
    }

    /// The viewer opens from the Pulse tab's root (`ReinventedStudioCover`), outside the tab's navigation stack; 700 pt
    /// wide or more, in its own window over the map (PHASE-6 §8 O).
    private func watch(_ ring: MomentRingDTO) {
        let request = MomentsWatchRequest(rings: [ring], start: 0, newOnly: false)
        play(MomentsWatchSession(request: request) { _ in })
    }

    /// "Tonight in <town>" (8k): the film's Moments, oldest first, as one run in the viewer.
    private func playRun(_ rings: [MomentRingDTO]) {
        let request = MomentsWatchRequest(rings: rings, start: 0, newOnly: false)
        play(MomentsWatchSession(request: request) { _ in })
    }

    private func play(_ session: MomentsWatchSession) {
        if postWindow.open(session) { return }
        ReinventedViewerPresenter.shared.watching = session
    }

    private func open(_ moment: MomentDTO) {
        // Following the map, a row's Moment is flown to on the map behind it too (PHASE-6 B).
        if model.box != nil, map.light(map.pin(ofMoment: moment.id), in: model.box) { model.flying(toRow: "moment-\(moment.id)") }
        if RetakePrompt.shared.opens(moment) { return }
        if ConvergencePrompt.shared.opens(moment) { return }
        if PinboardPrompt.shared.opens(moment) { return }
        // Ended for everyone, it is here only because it was kept (LEAD-9 13:3x): the viewer would say "ended".
        if let end = moment.expiresAtDate, end <= Date() {
            if !postWindow.open(kept: moment) { keptItem = moment }
            return
        }
        let ring = MomentRingDTO(moment: moment, mine: model.isMine(moment))
        watch(ring)
    }

    /// The Moment a link named: it plays at once; ended, or not one this person may see, a line says so.
    private func playLinked() {
        guard let id = MomentsNavigator.shared.pending else { return }
        MomentsNavigator.shared.pending = nil
        Task {
            do {
                let moment = try await MomentsAPI.send(MomentsEndpoints.moment(id: id), as: MomentEnvelope.self).moment
                open(moment)
            } catch {
                let failure = error as? MomentsFailure
                // Ended, but perhaps kept: a kept Moment stays after it fades, while its own read answers "ended" for
                // every ended Moment. Atlas search, a circle's magazine, strands, constellations and the town film all
                // open a Moment by its id through here, and each said "This Moment has ended" for one that is still
                // theirs to see. The kept read answers it, and it opens as its kept card.
                if failure == .ended,
                   let kept = try? await MomentsAPI.send(ReinventedEndpoints.kept(id: id), as: KeptMomentEnvelope.self) {
                    open(kept.kept.moment)
                    return
                }
                linkNote = failure == .ended || failure == .notFound ? "This Moment has ended." : failure?.message
                    ?? "Couldn't open that Moment."
            }
        }
    }

    /// A pin or a card on the map: a ring plays its Moments, a mark opens its post, a ticket its plan in Plans. While the
    /// list follows the map (PHASE-6 B), a first tap lights the pin and scrolls the list to its row (raising the sheet
    /// from its peek); a tap on the lit pin opens it.
    private func open(_ item: ReinventedMapModel.Item) {
        postWindow.noteTap() // the same tap reaches the map: it never closes the post's window (PHASE-6 §8 O)
        if model.box != nil, map.focused != item.id, let row = rowId(of: item) {
            map.focused = item.id
            model.scrollTarget = row
            if height == .peek { setHeight(.half) }
            return
        }
        switch item {
        case let .ring(ring):
            watch(ring)
        case let .mark(mark):
            if !postWindow.open(post: mark.post.id) { onOpenPost(mark.post.id) }
        case let .kept(kept):
            if inAtlas { atlasItem = kept.moment } else { open(kept.moment) }
        case let .ticket(ticket):
            DeepLinkRouter.shared.handle(path: "/plans/\(ticket.id)")
        }
    }
}

// MARK: - Over the map, or beside it

extension ReinventedPulseView {
    /// A phone, or a screen too narrow for both: the rail on the map, the list's sheet over it, the top line on top.
    @ViewBuilder
    private func overMap(in geo: GeometryProxy) -> some View {
        rail
            .padding(.top, topHeight + Spacing.s3 - 8)
            .padding(.trailing, Spacing.s2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
        ReinventedPulseSheet(
            rest: $height,
            height: geo.size.height,
            fullTop: topHeight,
            line: sheetLine,
            lineDimmed: !inAtlas && model.box != nil && model.counting,
            accessory: noPlaceToggle,
            content: panelContent
        ) { small in
            addButton(small: small)
        }
        header(sideBySide: false)
            .background(height == .full ? Theme.Color.appBg : Color.clear)
    }

    /// 700 pt wide or more (PHASE-6 E): the map fills the screen and the list floats as a panel at the left.
    private func panel(in geo: GeometryProxy) -> some View {
        ReinventedPulsePanel(
            folded: $folded,
            size: geo.size,
            // 12 pt under the top line and its pills (the header ends 8 pt under the top line's 44).
            top: topHeight + 4,
            header: header(sideBySide: true),
            line: sheetLine,
            lineDimmed: !inAtlas && model.box != nil && model.counting,
            accessory: noPlaceToggle,
            content: panelContent,
            add: addButton,
            rail: rail
        ) { if filtering { showsFilters = true } }
            .pulseFiltersCard($showsFilters, map: map, top: topHeight + 4, height: geo.size.height, enabled: filtering)
    }

    /// "No place" (PHASE-6 A3, CONTRACT 11b): posts and Moments without a location follow the placed ones. Off at first.
    private var noPlaceToggle: some View {
        HStack(spacing: Spacing.s1) {
            // PHASE-6 H: the last rows stay when a read fails or is slow; one small line offers to ask again.
            if !inAtlas, model.couldNotRefresh {
                Button {
                    Task { await model.refresh() }
                } label: {
                    Text("Couldn\u{2019}t refresh \u{00B7} Try again")
                        .pulseFont(sized: 12, weight: .semibold)
                        .foregroundStyle(Theme.Color.primaryTint)
                        .lineLimit(1)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("reinventedPulse.retry")
            }
            noPlaceButton
        }
    }

    @ViewBuilder private var noPlaceButton: some View {
        if !inAtlas, model.reach == "around" {
            let on = model.noPlace
            Button {
                Task { await model.show(noPlace: !on) }
            } label: {
                HStack(spacing: 4) {
                    Icon(on ? .checkCircle : .mapPinOff, size: 13, strokeWidth: 2.2, color: on ? .white : Theme.Color.appTextSecondary)
                    Text("No place")
                        .pulseFont(12, weight: .semibold)
                        .foregroundStyle(on ? Color.white : Theme.Color.appTextSecondary)
                }
                .padding(.horizontal, 8)
                .frame(height: 24)
                .background(Capsule().fill(on ? Theme.Color.primarySolid : Theme.Color.appSurface))
                .overlay(Capsule().stroke(on ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Show posts without a place")
            .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
            .accessibilityIdentifier("reinventedPulse.noPlace")
        }
    }

    /// The area the list follows: the part of the map not under the top line or the sheet, while the sheet rests at peek
    /// or half; at full (the map covered), in My Atlas or away from Around me, nil: the reach's whole list.
    private func follow(in geo: GeometryProxy, sideBySide: Bool) {
        guard !inAtlas, model.reach == "around", sideBySide || height != .full, let region = map.shownRegion else {
            model.follow(nil)
            return
        }
        if sideBySide {
            // The window covers part of the map, wherever it was left (PHASE-6 §8 M): what shows is the largest open band
            // beside it. The map runs under the safe area's insets too.
            let inset = geo.safeAreaInsets
            let screen = CGSize(
                width: geo.size.width + inset.leading + inset.trailing,
                height: geo.size.height + inset.top + inset.bottom
            )
            let window = ReinventedPulseWindowPlace.shared.frame?.offsetBy(dx: inset.leading, dy: inset.top)
            return model.follow(ReinventedMapBox(ReinventedPulseWindowArea.shown(region, screen: screen, besides: window)))
        }
        // The map is drawn under the status bar and the tab bar too: what shows is between the top line and the sheet.
        let inset = geo.safeAreaInsets
        let whole = geo.size.height + inset.top + inset.bottom
        let top = (inset.top + topHeight) / whole
        let bottom = (inset.top + ReinventedPulseSheet<EmptyView, EmptyView, EmptyView>.top(
            of: height, in: geo.size.height, fullTop: topHeight
        )) / whole
        model.follow(ReinventedMapBox(ReinventedPulseWindowArea.shown(region, from: top, to: bottom)))
    }

    /// The rail of round buttons down the right edge (PHASE-6 A2).
    private var rail: some View {
        ReinventedPulseRail(map: map, filtering: filtering) { showsFilters = true }
    }

    /// The top line (or the lens, opened) and, under it, the pills.
    private func header(sideBySide: Bool) -> some View {
        VStack(spacing: 6) {
            if lensOpen {
                ReinventedLensField(map: map) {
                    withAnimation(.snappy(duration: 0.2)) { lensOpen = false }
                } onSearchAtlas: { words in
                    ReinventedAtlasSearchPending.words = words
                    lensOpen = false
                    show(atlas: true, at: sideBySide ? .half : .full)
                }
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44, alignment: .top)
            } else {
                ReinventedPulseTopLine(
                    model: model,
                    inAtlas: inAtlas,
                    filtering: filtering,
                    lensOpen: $lensOpen,
                    showsFilters: $showsFilters,
                    onMap: { pick(.peek, sideBySide: sideBySide) },
                    onAtlas: { show(atlas: true, at: sideBySide ? .half : .full) }
                )
            }
            ReinventedPulsePills(
                map: map,
                filtering: filtering,
                onFilters: { showsFilters = true },
                onClearFilters: clearFilters,
                onLens: openLens
            )
        }
        .padding(.top, 4)
        .padding(.bottom, 8)
    }

    private func openLens() {
        withAnimation(.snappy(duration: 0.2)) { lensOpen = true }
    }

    /// The list's row for a pin, when the list holds it.
    private func rowId(of item: ReinventedMapModel.Item) -> String? {
        let ids = Set(model.rows.map(\.id))
        let candidates: [String] = switch item {
        case let .ring(ring): ring.moments.map { "moment-\($0.id)" }
        case let .mark(mark): ["post-\(mark.post.id)"]
        case let .kept(kept): ["moment-\(kept.moment.id)"]
        case .ticket: []
        }
        return candidates.first(where: ids.contains)
    }

    /// A post opened from the list: following the map, its pin is flown to as well.
    private func openPost(_ id: String) {
        if model.box != nil, map.light(map.pin(ofPost: id), in: model.box) { model.flying(toRow: "post-\(id)") }
        if postWindow.open(post: id) { return } // 700 pt wide or more: its own window over the map (PHASE-6 §8 O)
        onOpenPost(id)
    }

    /// The list, or My Atlas in its place.
    @ViewBuilder private var panelContent: some View {
        if inAtlas {
            ReinventedAtlasView(model: atlas) { atlasItem = $0 }
        } else {
            ReinventedPulseList(
                model: model,
                strip: strip.strip,
                onOpenPost: openPost,
                onOpenMoment: open,
                // A strip card plays at once (§8 O); the pin's first-tap path would scroll the list away instead.
                onOpenRing: { ring in watch(ring) },
                onRefreshStrip: { await strip.read() },
                onOpenRun: playRun,
                onClearFilters: clearFilters
            )
        }
    }

    private func clearFilters() {
        filterStore.clear()
        map.pick(time: "live")
    }

    /// Map from the switch. On a phone the sheet lowers to its peek to show the map; on a big screen the panel folds
    /// away to its peek, and back. From My Atlas, back to Pulse.
    private func pick(_ next: Height, sideBySide: Bool) {
        if !sideBySide {
            show(atlas: false, at: next)
        } else if inAtlas {
            show(atlas: false, at: .half)
        } else {
            // The panel: Map folds it away to show the map, and brings it back.
            withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { folded.toggle() }
        }
    }
}
