//
//  ReinventedPulseList.swift
//  Pantopus
//
//  The new Pulse's list (PHASE-1 §2 pieces 3 and 4): two looks for two lifetimes. A Moment that fades is a borderless
//  tile, two to a row, with its time left (`ReinventedMomentTiles.swift`); a post that stays is today's Pulse card
//  (`PulsePostCard`, its reactions, Save, Repost and Reply as everywhere) under a status line ("Question · 3 answers",
//  "Heads-up · Road hazard", "Spot", "Plan"). The band's label where the distance band changes ("Your street", "Camas", "2 mi"); the
//  end line from the server ("Caught up around you. Keep exploring?").
//

import CoreLocation
import SwiftUI

struct ReinventedPulseList: View {
    let model: ReinventedPulseModel
    /// Alive right now, over the list; nil or empty draws nothing.
    let strip: ReinventedStripResponse?
    let onOpenPost: (String) -> Void
    let onOpenMoment: (MomentDTO) -> Void
    let onOpenRing: (MomentRingDTO) -> Void
    let onRefreshStrip: () async -> Void
    /// "Tonight in <town>" (8k): the film's Moments as one run in the viewer.
    var onOpenRun: ([MomentRingDTO]) -> Void = { _ in }
    /// Nothing passed the filters (PHASE-5 B): clear them.
    var onClearFilters: () -> Void = {}
    /// ✕ on the place searched in the lens (2026-11-29).
    var onClearPlace: () -> Void = {}
    /// A post's or a Moment's face and name: the author's profile (a business's page). Nil leaves them plain.
    var onOpenAuthor: ((PulseAuthorLink) -> Void)?
    /// The map "See what's near me" flies (2026-11-30); nil offers no chip.
    var nearMeMap: ReinventedMapModel?
    /// The plans' tickets on the part of the map the list follows (the list holds posts and Moments only).
    var plansHere = 0
    /// "Back to where I am" (2026-12-04): the full list kept a part of the map away from the person's own place.
    var onBackToOwnPlace: (() -> Void)?
    /// "See what's near me" found where they are, and the map is about to fly there.
    var onNearMe: () -> Void = {}
    /// Tapping a citation chip on the grounded Ask-the-Map answer card.
    var onAskCitation: ((PulseAskCitation) -> Void)?
    /// 1-tap recovery when Ask-the-Map found matches in All time.
    var onSwitchAllTime: (() -> Void)?

    /// Where the phone is, for "380 ft away" beside a Moment with a row to itself.
    @State private var here: CLLocation?
    @State private var keys = ReinventedListKeys()
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        switch model.load {
        case .loading:
            ScrollView { ReinventedTilesSkeleton().modifier(ReinventedRaisesSheet()) }
                .accessibilityLabel("Loading Pulse")
        case let .failed(message):
            EmptyState(
                icon: .alertTriangle,
                headline: "Pulse didn't load",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await model.refresh() }
            )
            .padding(.top, Spacing.s5)
        case .needsPlace:
            EmptyState(
                icon: .mapPin,
                headline: "Where should Pulse look?",
                subcopy: "Turn on location for Pantopus in Settings, or add your home in Place, to see what's around you.",
                cta: EmptyState.CTA(title: "Show my circle instead") { await model.pick(reach: "close", miles: model.miles) }
            )
            .padding(.top, Spacing.s5)
        case .loaded:
            VStack(spacing: 0) {
                if let ask = nearMeMap?.ask, let lit = ask.lit, let answer = lit.answer, let onAskCitation {
                    ReinventedPulseAnswerCard(
                        answer: answer,
                        fallbackTime: lit.fallbackTime,
                        fallbackCount: lit.fallbackCount,
                        onCitation: onAskCitation,
                        onSwitchAllTime: onSwitchAllTime
                    ) { ask.clear() }
                }
                // "Back to where I am" (2026-12-04) stays over the list: as a row at its top it was added above the
                // first row on screen and stayed scrolled out of sight.
                if model.reach == "around", let onBackToOwnPlace {
                    ReinventedOwnPlaceChip(action: onBackToOwnPlace).padding(.bottom, Spacing.s2)
                }
                list.modifier(ReinventedCardSurfaces(cards: model.cards))
            }
        }
    }

    /// The rows as drawn: fading Moments two to a row, the odd one of a run with a row to itself. More pages come by
    /// themselves except where Explore pauses; at the largest text sizes every Moment has a row to itself.
    private var lines: [ReinventedPulseLine] {
        ReinventedPulseLine.lines(
            of: model.rows,
            growing: model.hasMore && model.pause == nil && !model.moreFailed,
            single: textSize.isAccessibilitySize,
            seenIds: model.seenIds
        )
    }

    private var list: some View {
        let lines = lines
        return ScrollViewReader { proxy in
            scroll(lines)
                .modifier(ReinventedListArrowKeys(keys: keys, lines: lines.map { ReinventedKeyLine($0) }, proxy: proxy) { row in
                    lines.lazy.compactMap { $0.opens(row) }.first?.open(post: onOpenPost, moment: onOpenMoment)
                })
                // A pin tapped on the map (PHASE-6 B): the list goes to the line that shows its row.
                .onChange(of: model.scrollTarget) { _, target in
                    guard let target else { return }
                    model.place.leavesOff(gliding: model.landings)
                    let line = lines.first { $0.shows(target) }?.id ?? target
                    withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(line, anchor: .top) }
                    model.scrollTarget = nil
                }
                // Another list's rows (PHASE-6 B, H): the row first on the screen stays where it is (founder, 2026-12-21),
                // or the list starts at its top.
                .onChange(of: model.landings) { _, _ in
                    // Asked for in the same moment, the glide to a pin's row has the last word.
                    guard model.place.glided != model.landings else { return }
                    guard let spot = model.place.landing, let row = spot.rows.first,
                          let line = lines.first(where: { $0.shows(row) }) else { return proxy.scrollTo(Self.top, anchor: .top) }
                    proxy.scrollTo(line.id, anchor: model.place.anchor(keeping: spot))
                    model.place.check(spot)
                }
        }
    }

    /// The list's top, to scroll back to.
    private static let top = "reinventedPulse.list.top"

    /// The kinds picked in the Filters sheet.
    private var filterKinds: [String] {
        ReinventedPulseFilterStore.shared.filters.kinds
    }

    /// What the list shows above its rows, each part only where it has something to say.
    @ViewBuilder private var aboveRows: some View {
        // "See what's near me" (2026-11-30): no Home and no location shared yet; the location is asked on a tap.
        if let nearMeMap, ReinventedNearMeChip.offered(reach: model.reach, searched: nearMeMap.searched.place) {
            ReinventedNearMeChip(map: nearMeMap, onFound: onNearMe).padding(.horizontal, Spacing.s3)
        }
        // The place searched in the lens, at the top of its list (2026-11-29).
        if model.reach == "around", let place = nearMeMap?.searched.place {
            ReinventedPlacePill(place: place, onClear: onClearPlace).padding(.horizontal, Spacing.s3)
        }
        // "Alive right now" is Moments: with only other kinds picked (Posts, the original Pulse), it steps aside,
        // and so do the day's own photos and the town's film of Moments.
        let momentsShow = ReinventedPulseFilterStore.shared.filters.showsMoments
        if let strip, !strip.isEmpty, model.reach != "explore", momentsShow {
            ReinventedAliveStrip(strip: strip, onOpenMoment: onOpenMoment, onOpenRing: onOpenRing)
        }
        // Your day (CONTRACT 8k): in the evening, the person's own photos of the day, private until they share.
        if model.reach == "around", model.chip == "all", momentsShow { YourDayCard() }
        // Tonight in <town> (CONTRACT 8k): in the evening, on Around me's whole list, read once the list has come.
        if model.reach == "around", model.chip == "all", momentsShow { ReinventedTownFilmCard(onPlay: onOpenRun) }
        // Eyes on near you (CONTRACT 8f): read only once the Ask chip is picked.
        // (By the Filters sheet's "Asks": the chip row this once hung on was replaced by Filters, so nothing set
        // `model.chip` any more and the section could never show.)
        if filterKinds.contains("ask") { EyesOnNearSection(viewer: model.viewer) }
        // Relics near you (CONTRACT 8g): read only once the Spots chip is picked.
        if filterKinds.contains("spots") { RelicsNearSection() }
        // Places you follow (CONTRACT 9c, phase 4): at the top of Explore.
        if model.reach == "explore" { ReinventedFollowedPlacesSection(pulse: model, moment: onOpenMoment, post: onOpenPost) }
        if model.reach == "close" { ReinventedWindowsRow() } // phase 4: homes talk to homes (CONTRACT 9f)
    }

    private func scroll(_ lines: [ReinventedPulseLine]) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s3) {
                Color.clear.frame(height: 0).id(Self.top)
                aboveRows
                if model.isLocallyEmpty {
                    emptyNote
                }
                ForEach(lines) { line in
                    lineView(line)
                        .reinventedKeyLine(line.id, keys)
                        .modifier(ReinventedOwnLight(rows: line.things))
                        // A heading is no row to keep a place by.
                        .background { if !line.things.isEmpty { ReinventedLineMark(rows: line.things, place: model.place) } }
                        .id(line.id)
                }
                // After the last placed item: the reader's people's posts and Moments without a place (2026-11-29).
                if !model.isLocallyEmpty, !model.hasMore { ReinventedNoPlaceRow(model: model).padding(.horizontal, Spacing.s3) }
                more
            }
            // An older area's rows while the new one's read is out (PHASE-6 B): dimmed, never emptied.
            .opacity(model.stale ? 0.6 : 1)
            .animation(.easeOut(duration: 0.2), value: model.stale)
            .padding(.bottom, 120)
            .modifier(ReinventedRaisesSheet { list in
                if model.place.found(list) { Task { await model.goBackToLine() } }
            })
        }
        .refreshable {
            await model.pulled()
            await onRefreshStrip()
        }
        // Tonight in <town> (8k): only in the evening, only once the list's first page is here (this view is the loaded list).
        .task(id: model.reach == "around" && model.chip == "all") {
            if model.reach == "around", model.chip == "all" {
                async let day: Void = YourDayModel.shared.read()
                await ReinventedTownFilmModel.shared.read()
                await day
            }
        }
        .task {
            here = DeviceLocationProvider.shared.lastKnown().map { CLLocation(latitude: $0.latitude, longitude: $0.longitude) }
        }
        // A post edited or deleted on its own page, or someone blocked there: the list reads again, as today's Pulse does
        // (coming back no longer reads it). A reaction, a save or a reply changes its card where it is ("1 answer") and
        // leaves the list and its pages, and a new post is shown by `ReinventedPostedNote`.
        .onReceive(NotificationCenter.default.publisher(for: .pulsePostsDidChange)) { note in
            guard note.userInfo?[PulsePostsRefresh.createdKey] == nil else { return }
            if let change = note.userInfo?[PulsePostsRefresh.changeKey] as? PulsePostChange, !change.removed {
                model.cards.apply(change)
            } else {
                Task { await model.refresh(forgettingKept: true) }
            }
        }
        .accessibilityIdentifier("reinventedPulse.list")
    }

    @ViewBuilder private var more: some View {
        if model.hasMore, let pause = model.pause {
            // Explore pauses: more only when asked.
            Button(pause) { Task { await model.loadMore() } }
                .pulseFont(15, weight: .bold)
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s4)
                .accessibilityIdentifier("reinventedPulse.keepExploring")
        } else if model.hasMore, model.moreFailed {
            // The next page didn't come: asked again from its own row, with the pages already here kept.
            Button("Couldn\u{2019}t load more \u{00B7} Try again") { Task { await model.loadMore() } }
                .pulseFont(14, weight: .semibold)
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s4)
                .accessibilityIdentifier("reinventedPulse.moreFailed")
        } else if model.hasMore {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s4)
                // Once per page: a row that stays on screen after a page came (or after the area's first page came back)
                // reads the next one, instead of spinning. And again when a read ends without a page (one of an area the
                // list had left was dropped): the row is still here and nothing else asked.
                .task(id: "\(model.nextPage ?? "")|\(model.loadingMore)|\(model.counting)") { await model.loadMore() }
        } else if let end = model.end, !model.isEmpty {
            Text(end)
                .pulseFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
                .padding(.vertical, Spacing.s5)
                .accessibilityIdentifier("reinventedPulse.end")
        }
    }

    /// A Moment its author kept: a post that stays, in the bordered look, under "Kept · stays".
    private func keptCard(_ cell: ReinventedMomentCell) -> some View {
        let moment = cell.moment
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            // A Retake's row (CONTRACT 8e) says so; it opens the whole Retake.
            Text(moment.together.retake?.tag ?? moment.together.convergence?.tag ?? moment.together.pinboard?.tag ?? "Kept · stays")
                .pulseFont(12.5, weight: .bold)
                .foregroundStyle(Theme.Color.primaryTint)
                .padding(.horizontal, Spacing.s3)
                .padding(.top, Spacing.s3)
            ReinventedMomentLead(cell: cell, kept: true, here: here, onOpen: { open(cell) }, onAuthor: authorTap(moment))
                .padding(.horizontal, Spacing.s3)
                .padding(.bottom, Spacing.s3)
        }
        .background(ReinventedCardFill())
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .reinventedKeyRing(keys, row: cell.rowId)
        .padding(.horizontal, Spacing.s3)
        .accessibilityIdentifier("reinventedPulse.kept.\(moment.id)")
    }

    private func heading(_ words: String) -> some View {
        Text(words)
            .pulseFont(17, weight: .bold)
            .foregroundStyle(Theme.Color.appText)
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s2)
            .accessibilityAddTraits(.isHeader)
    }

    /// The band's label, at the list's left edge like "Alive right now".
    private func bandLine(_ band: ReinventedBandDTO) -> some View {
        Text(band.label)
            .pulseFont(13, weight: .bold)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s1)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("reinventedPulse.band.\(band.band)")
    }

    /// A post that stays: its status line over today's Pulse card, in a border.
    private func postCard(_ card: PulsePostCardContent) -> some View {
        let cards = model.cards
        let postId = card.id
        let open: @MainActor () -> Void = {
            keys.opened("post-\(postId)")
            onOpenPost(postId)
        }
        let going: @MainActor () -> Void = { Task { await cards.tapReaction(postId: postId) } }
        return VStack(alignment: .leading, spacing: 0) {
            Text(Self.status(of: card))
                .pulseFont(12.5, weight: .bold)
                .foregroundStyle(Theme.Color.primaryTint)
                .padding(.horizontal, Spacing.s3)
                .padding(.top, Spacing.s3)
                .accessibilityIdentifier("reinventedPulse.status.\(postId)")
            if let line = model.travel(of: postId)?.line {
                Text(line)
                    .pulseFont(12.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.top, Spacing.s1)
                    .accessibilityIdentifier("reinventedPulse.travel.\(postId)")
            }
            PulsePostCard(
                content: card,
                showsKind: false,
                onTap: open,
                onPickReaction: { emoji in Task { await cards.pickReaction(postId: postId, emoji: emoji) } },
                onRSVP: card.attendees == nil ? nil : going,
                onToggleSave: { Task { await cards.toggleSave(postId: postId) } },
                onToggleRepost: { cards.openRepostChooser(postId: postId) },
                // The author's photo and name open their profile, as in today's Pulse.
                onOpenAuthor: card.authorLink.flatMap { link in onOpenAuthor.map { open in { open(link) } } },
                repostChooser: PulseCardRepostChooser(
                    target: Binding(get: { cards.repostChooser }, set: { cards.repostChooser = $0 }),
                    onToggle: { postId in Task { await cards.toggleRepost(postId: postId) } },
                    onQuote: { postId in cards.beginQuote(postId: postId) }
                ),
                onReply: open
            )
            .opensInOwnWindow(card.windowLink)
            // Something is placed on the first photo: its tile is marked, and today's viewer draws it there.
            .environment(\.postMediaCover, model.cover(of: postId))
            if let travel = model.travel(of: postId) {
                ReinventedPassItOn(postId: postId, travel: travel, pulse: model)
            }
        }
        .background(ReinventedCardFill())
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .reinventedKeyRing(keys, row: "post-\(postId)")
        .padding(.horizontal, Spacing.s3)
    }

    /// The one line over a post that stays, and the only place its card says its kind (`ReinventedPostKind`); a story from
    /// Around you says its topic.
    static func status(of card: PulsePostCardContent) -> String {
        card.story?.topic ?? card.postKind.line(
            answers: card.commentCount,
            wantToGo: card.reaction.signals.map { PostSignalStore.shared.shown($0).count(of: .wantToGo) } ?? 0,
            going: card.reaction.likeCount
        )
    }
}

// MARK: - Nothing here

extension ReinventedPulseList {
    /// Nothing here: what there is to do.
    private var emptyNote: some View {
        VStack(spacing: Spacing.s2) {
            Text(Self.emptyTitle(model.reach))
                .pulseFont(17, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
            Text(Self.emptyLine(model.reach, following: model.box != nil, plans: plansHere))
                .pulseFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            ReinventedNoPlaceRow(model: model).padding(.top, Spacing.s1)
            ReinventedEmptyActions(
                model: model,
                map: nearMeMap,
                onClearFilters: onClearFilters
            ) {
                Task { await widen() }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s5)
        .accessibilityIdentifier("reinventedPulse.empty")
    }

    /// One step wider: Close circle to Around me, Around me to its farthest, then Explore.
    private func widen() async {
        if model.reach == "close" {
            await model.pick(reach: "around", miles: model.miles)
        } else if model.miles < 25 {
            await model.pick(reach: "around", miles: 25)
        } else {
            await model.pick(reach: "explore", miles: model.miles)
        }
    }

    /// `following`: the list is what the map shows (PHASE-6 B), so moving the map or searching a place finds more.
    /// `plans`: the plans' tickets on that part of the map, which open from the map.
    static func emptyLine(_ reach: String, following: Bool = false, plans: Int = 0) -> String {
        if reach == "explore" { return "Explore shows only what people chose to share with everyone. Check back later today." }
        if following, reach == "around", plans > 0 {
            return plans == 1 ? "No posts or Moments here right now. The plan on the map opens from its ticket."
                : "No posts or Moments here right now. The \(plans) plans on the map open from their tickets."
        }
        if following, reach == "around" { return "Nothing on this part of the map right now. Move the map, or search for a place." }
        return "Post a Moment with + and it shows here first. Or widen what Pulse shows from the pill at the top."
    }

    static func emptyTitle(_ reach: String) -> String {
        switch reach {
        case "close": "Nothing from your circle right now"
        case "explore": "Nothing from elsewhere yet today"
        default: "Quiet around here right now"
        }
    }
}

// MARK: - Lines

extension ReinventedPulseList {
    private func rowView(_ row: ReinventedPulseModel.Row) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            switch row {
            case let .band(band):
                bandLine(band)
            case let .heading(words):
                heading(words)
            case let .moment(moment, why, kept):
                // A fading Moment reaches here only as a line of its own (`lineView`); this is the kept one's card.
                let cell = ReinventedMomentCell(
                    moment: moment,
                    why: why,
                    rowId: row.id,
                    seen: moment.seen || model.seenIds.contains(moment.id)
                )
                if kept {
                    keptCard(cell)
                } else {
                    ReinventedMomentLead(cell: cell, here: here, onOpen: { onOpenMoment(moment) }, onAuthor: authorTap(moment))
                        .padding(.horizontal, Spacing.s3)
                }
            case let .post(card, why):
                postCard(card)
                if let why { ReinventedWhyLine(why: why).padding(.horizontal, Spacing.s3) }
            }
        }
    }

    /// One line of the list: a row with the list's width, or fading Moments side by side (`ReinventedMomentTiles.swift`).
    @ViewBuilder
    private func lineView(_ line: ReinventedPulseLine) -> some View {
        switch line {
        case let .row(row):
            rowView(row)
        case let .pair(first, second):
            HStack(alignment: .top, spacing: Spacing.s2) {
                tile(first)
                tile(second)
            }
            .padding(.horizontal, Spacing.s3)
        case let .lead(cell):
            ReinventedMomentLead(cell: cell, here: here, onOpen: { open(cell) }, onAuthor: authorTap(cell.moment))
                .reinventedKeyRing(keys, row: cell.rowId, rows: cell.rowIds, outset: Spacing.s1)
                .padding(.horizontal, Spacing.s3)
        case let .waiting(cell):
            HStack(alignment: .top, spacing: Spacing.s2) {
                tile(cell)
                ReinventedTilePlaceholder()
            }
            .padding(.horizontal, Spacing.s3)
        }
    }

    private func tile(_ cell: ReinventedMomentCell) -> some View {
        ReinventedMomentTile(cell: cell, onOpen: { open(cell) }, onAuthor: authorTap(cell.moment))
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .reinventedKeyRing(keys, row: cell.rowId, rows: cell.rowIds, outset: Spacing.s1 - 1)
    }

    /// A Moment opened by hand.
    private func open(_ cell: ReinventedMomentCell) {
        keys.opened(cell.rowId)
        onOpenMoment(cell.moment)
    }

    /// A Moment's face and name open its author's profile (none for the Pantopus account or a made-up name).
    private func authorTap(_ moment: MomentDTO) -> (() -> Void)? {
        guard let onOpenAuthor, let link = ReinventedMomentWords.authorLink(moment.author) else { return nil }
        return { onOpenAuthor(link) }
    }
}
