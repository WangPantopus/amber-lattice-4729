//
//  ReinventedPulseView.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 1 (PHASE-1 §2 pieces 2 to 5; board B1): Pulse while `pulse_reinvented` is on.
//  Top row, Map | Atlas switch, chips, and list over the live map (sheet on phone, side panel when wide).
//  Built beside today's feed (`FeedView`), which shows whenever the switch is off.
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

    @State var model = ReinventedPulseModel()
    @State var map = ReinventedMapModel()
    @State private var strip = ReinventedStripModel()
    /// Opens at the size the person last chose by hand (`ReinventedSheetSize`); half at first.
    @State var height: Height = ReinventedSheetSize.kept
    @State var cameOpen = ReinventedSheetSize.kept == .full
    @Environment(\.scenePhase) private var phase
    @State private var showsFilters = false
    private let filterStore = ReinventedPulseFilterStore.shared
    /// My Atlas (CONTRACT 6e, `ReinventedAtlas`): the switch's third choice, and the kept Moment opened from it.
    @State private var atlas = ReinventedAtlasModel()
    @State var inAtlas = false
    @State private var atlasItem: MomentDTO?
    /// Someone's kept Moment that has ended, opened from its row or its pin: shown as its row shows it, never the viewer.
    @State private var keptItem: MomentDTO?
    /// Co-located posts/mixed pins at one spot (e.g. sharing an approximate-area cell): pick any item from the stack.
    @State private var spotGroup: ReinventedSpotGroup?
    /// "This Moment has ended." after a link to one that can't be played.
    @State var linkNote: String?
    /// 660 pt wide or more (PHASE-6 E): the list floats as a panel at the left, folded away to a peek when asked.
    @State private var folded = false
    /// 700 pt wide or more (PHASE-6 §8 O): a Moment opened here plays in its own window over the map.
    @State private var postWindow = ReinventedPostWindowModel()
    /// Side by side now: Filters is a card at the right instead of a sheet (PHASE-6 §8 N).
    @State var wide = false
    /// The wider first look (2026-11-29): an empty opening view looks for the nearest things, once a visit.
    @State private var firstLook = ReinventedFirstLook()

    var body: some View {
        // Read in layout, so the first pass already picks over the map or beside it.
        GeometryReader { geo in
            let sideBySide = ReinventedPulseColumns.listWindowFits(width: geo.size.width) || wide
            ZStack(alignment: .top) {
                ReinventedPulseMap(model: map) { open($0, group: $1, half: openArea(in: geo, sideBySide: sideBySide, rest: .half)) }
                    .modifier(ReinventedSpotSheetModifier(spotGroup: $spotGroup, model: model, onWatchMoments: playRun, onPick: openSingle))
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
                    // From 700 pt: narrower, a Moment's card would be under a phone's width (`panelFrom`).
                    wide: ReinventedPulseColumns.fits(width: geo.size.width),
                    size: geo.size,
                    // Where the list window rests (PHASE-6 §8 M); nil while it is put away.
                    besides: folded ? nil : map.listWindow.frame,
                    onRoute: onRoute,
                    onOpenPost: onOpenPost,
                    onKept: { if $1 { atlasItem = $0 } else { keptItem = $0 } },
                    map: map,
                    pulse: model
                )
            }
            .modifier(ReinventedFirstLookNote(
                look: firstLook,
                map: map,
                pulse: model,
                inAtlas: inAtlas,
                lensOpen: lensOpen,
                top: topHeight,
                leading: sideBySide ? map.listWindow.frame?.maxX ?? 0 : 0
            ))
            // The list follows what the map shows (PHASE-6 B): when the map rests, the sheet moves, or Atlas closes.
            .onChange(of: map.rests) { _, _ in follow(in: geo, sideBySide: sideBySide, moved: true) }
            .onChange(of: model.load) { _, _ in answered(in: geo, sideBySide: sideBySide) }
            .onChange(of: height) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            .onChange(of: phase) { _, now in if now == .active { lookAgain(in: geo, sideBySide: sideBySide) } }
            .onChange(of: inAtlas) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            .onChange(of: model.reach) { _, reach in
                // Close circle or Explore: the place searched goes (a search from there comes back to Around me).
                if reach != "around" { map.searched.clear() }
                follow(in: geo, sideBySide: sideBySide)
            }
            .onChange(of: folded) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            // The list window let go in a new place (PHASE-6 §8 M): asked again for the part it leaves open.
            .onChange(of: map.listWindow.frame) { _, _ in follow(in: geo, sideBySide: sideBySide) }
            .modifier(ReinventedStaysWide(fits: ReinventedPulseColumns.listWindowFits(width: geo.size.width), wide: $wide))
            .modifier(ReinventedOpenedRemembered(open: height == .full && !sideBySide))
        }
        .modifier(ReinventedKeyboardAside(on: !wide && !inAtlas))
        // The tab keeps its pages to a reading column: where the map fits beside the list, Pulse takes the width.
        .readableColumnWidens(from: ReinventedPulseColumns.widensFrom)
        .task {
            // The kept filters and When first (PHASE-5 B: remembered per person on this phone), so the first reads carry them.
            filterStore.read()
            map.pickKept(time: filterStore.time)
            map.apply(filters: filterStore.params(time: map.time, forList: false))
            model.prime(filters: filterStore.params(time: map.time, forList: true))
            // Only while nothing is shown: read again on each return (from a post, another tab), the list lost its pages.
            async let centered: Void = map.centerIfNeeded()
            if model.isEmpty { await model.refresh() }
            await centered
        }
        .task { await strip.read() }
        // A post made in the composer: the list it is in opens (Close circle or Around me) and says where it went.
        .modifier(ReinventedPostedNote(pulse: model, map: map, busy: lensOpen || postWindow.isOpen))
        .modifier(ReinventedMomentPostingHost(
            model: model,
            map: map,
            strip: strip,
            firstLook: firstLook,
            inAtlas: $inAtlas,
            height: $height,
            topOffset: topHeight
        ))
        .onChange(of: ReinventedFilterSnapshot(filters: filterStore.filters, time: map.time)) { _, _ in applyFilters() }
        // On a phone (or a narrow window) Filters is a sheet; side by side, a card at the right (`filtersCard`).
        .sheet(isPresented: Binding(get: { showsFilters && !wide }, set: { if !wide { showsFilters = $0 } })) {
            ReinventedPulseFiltersSheet(map: map) { showsFilters = false }
        }
        .sheet(item: $keptItem) { moment in
            ReinventedKeptItem(moment: moment, onClose: { keptItem = nil }, onAuthor: keptAuthor(moment))
                // From 700 pt a kept Moment opens in the window over the map: this is a narrower iPad window's, as tall as it is.
                .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        }
        .sheet(item: $atlasItem) { moment in
            ReinventedAtlasItem(moment: moment, model: atlas) { atlasItem = nil }
                // As the kept Moment's: a narrower iPad window's, or the open Duo's held upright.
                .presentationSizingPageFittedOnIPad([.large])
                .onDisappear { if inAtlas { map.reread() } } // deleted for good, it leaves the map too
        }
        .modifier(ReinventedPulseOverHost(pulse: model))
        // A Moment's link or notice (PHASE-1 §3): with every Moment in Pulse, it plays here.
        .modifier(ReinventedLinkedMomentWaits(play: playLinked))
        .alert(linkNote ?? "", isPresented: Binding(get: { linkNote != nil }, set: { if !$0 { linkNote = nil } })) {
            Button("OK", role: .cancel) {}
        }
        // The Studio closed (`ReinventedStudioCover`), what it posted may be in the list; or what Pulse leaves out changed.
        .onChange(of: ReinventedStudioPresenter.shared.closings + filterStore.leftOutChanges) { _, _ in
            Task { await model.refresh() }
        }
        .modifier(ReinventedPulseOwnWindow(map: map) { onRoute?(.compose(intent: PulseIntent.all.rawValue, opening: $0)) })
        // The viewer closed: what was watched is seen now, so the map reads again (its rings turn grey, and a group's
        // picture moves on to its next unseen one: PHASE-6 L).
        .onChange(of: ReinventedViewerPresenter.shared.closings + ReinventedViewerPresenter.shared.hides) { _, _ in map.reread() }
        .modifier(ReinventedAuthorChanges { // muted, blocked or shown again from a viewer: read without (or with) them
            map.reread()
            await model.refresh(forgettingKept: true)
            await strip.read()
        })
        // + asks "Moment or Post?" first; what was picked opens once the sheet has gone.
        .modifier(ReinventedCreateChoiceSheet())
        .modifier(MomentRetakeListSheet())
        .modifier(MomentConvergenceListSheet())
        .modifier(MomentPinboardListSheet())
    }

    /// + asks "Moment or Post?" (`ReinventedCreateChooser`). `small`: in the sheet's header at full, still 44 pt to the finger.
    private func addButton(small: Bool = false) -> some View {
        ReinventedAddButton(small: small)
    }

    // MARK: - Top

    /// Filters and When apply to Pulse's own list and map, not to My Atlas or Explore.
    private var filtering: Bool {
        !inAtlas && model.reach != "explore"
    }

    /// The filters on (or the When moved): the list and the map read again with them.
    private func applyFilters() {
        model.filtersChanged()
        map.apply(filters: filterStore.params(time: map.time, forList: false))
        Task { await model.apply(filters: filterStore.params(time: map.time, forList: true)) }
    }

    // MARK: - The list over the map

    /// List, Map or Atlas: Atlas shows the person's kept Moments in the list's place and on the map.
    private func show(atlas: Bool, at next: Height) {
        if atlas { (folded, model.followsPlace) = (false, false) }
        if atlas, !inAtlas { self.atlas.opens() }
        inAtlas = atlas
        map.show(atlas: atlas)
        setHeight(next)
    }

    func setHeight(_ next: Height) {
        withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) { height = next }
    }

    /// Under the top line and its pills: where the sheet's top stops at full.
    var topHeight: CGFloat {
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
            // The plans' tickets are on the map here too, though the list holds posts and Moments.
            return "\(max(0, count - model.leftList) + plansHere)\(model.countMore ? "+" : "") here · \(when)"
        }
        switch model.reach {
        case "close": return "Your circle · \(when)"
        case "explore": return "Today, elsewhere"
        default: return "Nearest first · \(when)"
        }
    }

    /// The viewer opens from the Pulse tab's root (`ReinventedStudioCover`), outside the tab's navigation stack; 700 pt
    /// wide or more, in its own window over the map (PHASE-6 §8 O).
    private func watch(_ request: MomentsWatchRequest) {
        let session = MomentsWatchSession(request: request) { [model] watched in model.markSeen(watched) }
        if !postWindow.open(session) { ReinventedViewerPresenter.shared.watching = session }
    }

    private func watch(_ ring: MomentRingDTO) {
        watch(MomentsWatchRequest(rings: [ring], start: 0, newOnly: false))
    }

    /// Rings as one run in the viewer: "Tonight in <town>" (8k), the film's Moments oldest first; a map group at one spot.
    private func playRun(_ rings: [MomentRingDTO]) {
        watch(MomentsWatchRequest(rings: rings, start: 0, newOnly: false))
    }

    func open(_ moment: MomentDTO, alone: Bool = false) {
        lightPin(map.pin(ofMoment: moment.id))
        if RetakePrompt.shared.opens(moment) || ConvergencePrompt.shared.opens(moment) { return postWindow.momentMakesWay() }
        if PinboardPrompt.shared.opens(moment, in: postWindow) { return }
        // Ended for everyone, it is here only because it was kept (LEAD-9 13:3x): the viewer would say "ended".
        if let end = moment.expiresAtDate, end <= Date() {
            if !postWindow.open(kept: moment) { keptItem = moment }
            return
        }
        watch(ReinventedPulseStream.request(startingAt: moment, in: model, alone: alone))
    }

    /// The Moment a link named: it plays at once, on its own; ended, or not one this person may see, a line says so.
    private func playLinked(_ id: String) {
        Task {
            let linked = await ReinventedLinkedMoment.read(id)
            if let moment = linked.moment { open(moment, alone: true) } else { linkNote = linked.note }
        }
    }

    /// A pin or a card on the map: a ring plays its Moments, a mark opens its post, a ticket its plan in Plans, a group at
    /// one spot its Moments as one run (`ReinventedPinGroup.run`). While the list follows the map (PHASE-6 B), a first tap
    /// lights the pin and scrolls the list to its row, looked for a few pages on (raising the sheet from its peek); a tap
    /// on the lit pin opens it. A ticket has no row: it opens at once.
    private func open(_ item: ReinventedMapModel.Item, group: [ReinventedMapModel.Item], half: ReinventedMapBox?) {
        postWindow.noteTap() // the same tap reaches the map: it never closes the post's window (PHASE-6 §8 O)
        if !inAtlas, ReinventedSpotSheetModifier.needsSpotSheet(group) {
            spotGroup = ReinventedSpotGroup(items: group)
            return
        }
        let rows = rowIds(of: item)
        if model.box != nil, map.focused != item.id, !rows.isEmpty {
            map.focused = item.id
            if height == .peek { raise(for: item, rows: rows, into: half) } else { model.find(rows) }
            return
        }
        if !inAtlas, let run = ReinventedPinGroup.run(of: group, isMine: { model.isMine($0) }) { return playRun(run) }
        openSingle(item)
    }
}

// MARK: - Over the map, or beside it

extension ReinventedPulseView {
    private func openSingle(_ item: ReinventedMapModel.Item) {
        switch item {
        case let .ring(ring): watch(ring)
        case let .mark(mark): if !postWindow.open(post: mark.post.id) { onOpenPost(mark.post.id) }
        case let .kept(kept):
            if inAtlas { postWindow.open(own: kept.moment, in: atlas, orIn: $atlasItem) } else { open(kept.moment) }
        case let .ticket(ticket): DeepLinkRouter.shared.handle(path: "/plans/\(ticket.id)")
        }
    }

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
            accessory: retryButton,
            content: panelContent,
            opensWithList: true,
            onHand: choseByHand
        ) { small in
            addButton(small: small)
        }
        header(sideBySide: false)
            .background(height == .full ? Theme.Color.appBg : Color.clear)
    }

    /// 660 pt wide or more (PHASE-6 E): the map fills the screen and the list floats as a panel at the left.
    private func panel(in geo: GeometryProxy) -> some View {
        ReinventedPulsePanel(
            folded: $folded,
            size: geo.size,
            // 12 pt under the top line and its pills (the header ends 8 pt under the top line's 44).
            top: topHeight + 4,
            header: header(sideBySide: true),
            line: sheetLine,
            lineDimmed: !inAtlas && model.box != nil && model.counting,
            accessory: retryButton,
            content: panelContent,
            add: addButton(),
            rail: rail,
            place: map.listWindow
        ) { if filtering { showsFilters = true } }
            .environment(postWindow) // the row of what it shows is marked in the list
            .pulseFiltersCard($showsFilters, map: map, top: topHeight + 4, height: geo.size.height, enabled: filtering)
    }

    /// In the sheet's header (PHASE-6 H): the last rows stay when a read fails or is slow; one small line asks again.
    @ViewBuilder private var retryButton: some View {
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
                    .pointerHighlight(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("reinventedPulse.retry")
        }
    }

    /// The rail of round buttons down the right edge (PHASE-6 A2).
    private var rail: some View {
        ReinventedPulseRail(map: map, filtering: filtering) { showsFilters = true }
    }

    /// The top line (or the lens, opened) and, under it, the pills.
    private func header(sideBySide: Bool) -> some View {
        VStack(spacing: 6) {
            if let search = model.over.search {
                ReinventedLensField(
                    map: map,
                    suggest: search,
                    onClose: { withAnimation(.snappy(duration: 0.2)) { lensOpen = false } },
                    onSearchAtlas: { words in
                        ReinventedAtlasSearchPending.words = words
                        lensOpen = false
                        show(atlas: true, at: sideBySide ? .half : .full)
                    },
                    onPlace: placePicker,
                    pickers: lensPickers,
                    placesOnly: model.reach == "explore",
                    sideBySide: sideBySide
                )
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 44, alignment: .top)
            } else {
                ReinventedPulseTopLine(
                    model: model,
                    placeSearched: map.searched.place,
                    inAtlas: inAtlas,
                    filtering: filtering,
                    showsFilters: $showsFilters,
                    onMap: { pick(.peek, sideBySide: sideBySide) },
                    onAtlas: { show(atlas: true, at: sideBySide ? .half : .full) },
                    onClearPlace: clearPlace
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

    /// A row opens on the first tap, and its pin lights where it is (founder, 2026-12-21): the map stays put, so the list
    /// that follows it does too.
    private func lightPin(_ pin: ReinventedMapModel.Item?) {
        if !inAtlas { map.focused = pin?.id }
    }

    /// A post opened from the list.
    func openPost(_ id: String) {
        lightPin(map.pin(ofPost: id))
        if postWindow.open(post: id) { return } // 700 pt wide or more: its own window over the map (PHASE-6 §8 O)
        onOpenPost(id)
    }

    /// The list, or My Atlas in its place.
    private var panelContent: some View {
        // The arrow keys are the playing Moment's then, and nothing's behind the Filters card.
        listOrAtlas.keysRest(while: postWindow.watching != nil || showsFilters)
    }

    @ViewBuilder private var listOrAtlas: some View {
        if inAtlas {
            ReinventedAtlasView(model: atlas, onOpen: { postWindow.open(own: $0, in: atlas, orIn: $atlasItem) }, onOpenPost: openPost)
        } else {
            ReinventedPulseList(
                model: model,
                strip: strip.strip,
                onOpenPost: openPost,
                onOpenMoment: { open($0) },
                // A strip card plays at once (§8 O); swipes smoothly through every person alive right now.
                onOpenRing: { ring in watch(ReinventedPulseStream.stripRequest(startingAt: ring, in: strip.strip)) },
                onRefreshStrip: { await strip.read() },
                onOpenRun: playRun,
                onClearFilters: clearFilters,
                onClearPlace: clearPlace,
                onOpenAuthor: openAuthor,
                nearMeMap: map,
                plansHere: plansHere,
                onBackToOwnPlace: backToOwnPlace,
                onNearMe: goNearMe,
                onAskCitation: openAskCitation,
                onSwitchAllTime: switchAskToAllTime
            )
            .onChange(of: map.ask.lit?.answer?.headline) { _, headline in
                if headline != nil, height == .peek { setHeight(.half) }
            }
            // On a big screen every answer brings the list back, one under the last one's headline too: it is drawn at
            // the list's top.
            .onChange(of: map.ask.answers) { _, _ in
                guard WideLayout.isBigScreen else { return }
                if height == .peek { setHeight(.half) }
                if folded { withAnimation(.interpolatingSpring(duration: 0.35, bounce: 0.14)) { folded = false } }
            }
        }
    }

    /// A kept Moment's sheet: who posted it opens their profile once the sheet is down.
    private func keptAuthor(_ moment: MomentDTO) -> (() -> Void)? {
        guard let link = ReinventedMomentWords.authorLink(moment.author) else { return nil }
        return {
            keptItem = nil
            openAuthor(link)
        }
    }

    private func clearFilters() {
        filterStore.clear()
        let time = ReinventedMapModel.defaultTime
        map.apply(filters: filterStore.params(time: time, forList: false), time: time)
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
