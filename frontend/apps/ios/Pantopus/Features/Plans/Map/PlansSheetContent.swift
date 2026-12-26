//
//  PlansSheetContent.swift
//  Pantopus
//
//  What the Plans sheet holds: the first plans at its lowest stop (F1), the
//  whole list pulled up (F2: Yours, then each day, then More nearby
//  with Pulse and Connections while the Pulse redesign is on), a tapped
//  pin's card (F3), "Nothing planned yet" (F4) and "See plans near you" (F5).
//  In the column beside the map (the open iPhone Duo) it is the whole list,
//  scrolling, with no stops: a tapped pin opens its plan in the column.
//

import SwiftUI

struct PlansSheetContent: View {
    let viewModel: PlansMapViewModel
    let actions: PlansMapActions
    let onStop: (PlansSheetStop) -> Void
    /// In the list's column beside the map instead of the sheet over it.
    var inColumn = false

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            switch viewModel.phase {
            case .locating:
                loading
            case .needsLocation:
                PlansLocationCard(viewModel: viewModel, actions: actions)
            case .ready:
                ready
            }
        }
        .padding(.horizontal, Spacing.s4)
    }

    @ViewBuilder private var ready: some View {
        if let id = viewModel.selectedId, !inColumn {
            PlanPinCard(viewModel: viewModel, planId: id, actions: actions)
        } else if !viewModel.listLoaded, let error = viewModel.listError {
            errorState(error)
        } else if !viewModel.listLoaded {
            loading
        } else if viewModel.isEmpty {
            PlansEmptyCard(viewModel: viewModel, actions: actions)
        } else if viewModel.sheetStop == .peek, !inColumn {
            peek
        } else {
            PlansListSheet(viewModel: viewModel, actions: actions, onStop: onStop, showsMapButton: !inColumn)
        }
    }

    // MARK: - Peek (F1)

    private var peek: some View {
        let cards = viewModel.visibleCards
        // The two soonest near you (your own plans among them); one at the
        // largest text sizes, so the row has room for its words.
        let first = Array(cards.prefix(typeSize.isAccessibilitySize ? 1 : 2))
        return VStack(alignment: .leading, spacing: 2) {
            // The lowest stop shows the title and the soonest plan over the map;
            // the next one waits just below it, one drag away.
            VStack(alignment: .leading, spacing: 2) {
                // Side by side; stacked when the text is too large for one line.
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline) {
                        peekTitleText
                        Spacer(minLength: Spacing.s2)
                        seeAll(count: cards.count)
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        peekTitleText
                        seeAll(count: cards.count)
                    }
                }
                // Plans with businesses (board G1): the filter, only once a business has a plan here.
                if viewModel.hasBusinessPlans {
                    PlansHostFilterBar(selection: viewModel.hostFilter) { viewModel.setHostFilter($0) }
                        .padding(.vertical, Spacing.s1)
                }
                if let soonest = first.first {
                    peekRow(soonest, showsDivider: false)
                } else if viewModel.shownHostFilter == .businesses {
                    PlansBusinessesEmpty(window: viewModel.window) { viewModel.setHostFilter(.all) }
                        .padding(.vertical, Spacing.s2)
                } else {
                    Text("Nothing within 5 miles \(windowPhrase). Plans farther away show on the map.")
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(.vertical, Spacing.s3)
                }
            }
            .plansSheetPeek(.list)
            ForEach(first.dropFirst(), id: \.id) { card in
                peekRow(card, showsDivider: true).hiddenUnderPlansTabBar()
            }
        }
        // Whole lines even when the stop is too short for them (the largest
        // text): the sheet cuts off the bottom instead of shrinking the words.
        .fixedSize(horizontal: false, vertical: true)
    }

    private func peekRow(_ card: PlanCardDTO, showsDivider: Bool) -> some View {
        PlanRow(model: rowModel(card).withTrailing(.chevron), showsDivider: showsDivider) {
            actions.openPlan(card, card.id, .view)
        }
        // The plan opens out of this row and closes back into it.
        .itemZoomSource(.plan, id: card.id)
    }

    private var peekTitleText: some View {
        Text(peekTitle)
            .planFont(.h4)
            .foregroundStyle(Theme.Color.appText)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private func seeAll(count: Int) -> some View {
        // The second row lies under the tab bar at this stop, so from two on the title says there are more.
        if count > 1 {
            Button("See all \(count)") { onStop(.full) }
                .planFont(.smallStrong)
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minHeight: 44)
                .accessibilityIdentifier("plansSeeAll")
        }
    }

    private func rowModel(_ card: PlanCardDTO) -> PlanRowModel {
        if viewModel.yourPlans.contains(where: { $0.id == card.id }) {
            return .mine(card, requestsCount: card.requestsCount)
        }
        return .listed(card)
    }

    private var peekTitle: String {
        switch viewModel.window {
        case .now: "Happening now near you"
        case .today: "Today near you"
        case .week: "This week near you"
        case .weekend: "This weekend near you"
        }
    }

    private var windowPhrase: String {
        switch viewModel.window {
        case .now: "right now"
        case .today: "today"
        case .week: "this week"
        case .weekend: "this weekend"
        }
    }

    // MARK: - Loading and errors

    private var loading: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Shimmer(width: 180, height: 20, cornerRadius: Radii.sm)
            ForEach(0..<2, id: \.self) { _ in
                HStack(spacing: Spacing.s3) {
                    Shimmer(width: 44, height: 44, cornerRadius: Radii.lg)
                    VStack(alignment: .leading, spacing: 6) {
                        Shimmer(width: 200, height: 14, cornerRadius: Radii.xs)
                        Shimmer(width: 140, height: 12, cornerRadius: Radii.xs)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .plansSheetPeek(.status)
        .plansSheetDragArea()
        .accessibilityElement()
        .accessibilityLabel("Loading plans")
        // Gone at once when the plans arrive. Removed inside an animation, the shimmers' endless sweep kept the
        // placeholder alive: unseen over the top of the map, still animating, and its drag area swallowing taps on
        // the side menu, the area pill and the kind chips.
        .transition(.identity)
    }

    private func errorState(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Text(message)
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button("Try again") { Task { await viewModel.refresh() } }
                .planButton(.secondary, size: .small)
                .frame(maxWidth: 200)
                .accessibilityIdentifier("plansRetry")
        }
        .frame(maxWidth: .infinity)
        .padding(.top, Spacing.s3)
        .plansSheetPeek(.status)
        .plansSheetDragArea()
    }
}

extension PlanRowModel {
    func withTrailing(_ trailing: PlanRowTrailing) -> PlanRowModel {
        PlanRowModel(
            id: id,
            kind: kind,
            title: title,
            subtitle: subtitle,
            trailing: trailing,
            accessibilityLabel: accessibilityLabel,
            isBusiness: isBusiness,
            isPrivate: isPrivate,
            repeatLine: repeatLine
        )
    }
}

// MARK: - The list pulled up (F2)

struct PlansListSheet: View {
    private typealias PlansDay = (title: String, cards: [PlanCardDTO])

    let viewModel: PlansMapViewModel
    let actions: PlansMapActions
    let onStop: (PlansSheetStop) -> Void
    /// "Back to the map", which a list beside the map doesn't need.
    var showsMapButton = true
    /// The venues whose later plans are unfolded (board P3).
    @State private var openFolds: Set<String> = []
    /// The plan an iPad's arrow keys are on.
    @State private var highlighted: String?

    var body: some View {
        let days = plansByDay
        let yours = viewModel.visibleYourPlans
        VStack(spacing: 0) {
            // The header never scrolls: a drag on it moves the sheet at every stop.
            header.plansSheetDragArea()
            ScrollViewReader { proxy in
                list(yours: yours, days: days)
                    // ↑ ↓ go through the plans, ↩ opens the one they are on.
                    .arrowKeysMove(
                        selection: $highlighted,
                        through: keyOrder(yours + days.flatMap(\.cards)),
                        scrollingWith: proxy
                    ) { id in
                        actions.openPlan((yours + days.flatMap(\.cards)).first { $0.id == id }, id, .view)
                    }
                    .onChange(of: highlighted) { _, id in
                        // The first of a day goes up with its heading: a day further down isn't drawn yet, and only its
                        // heading can be scrolled to.
                        guard let day = days.first(where: { $0.cards.first?.id == id }) else { return }
                        withAnimation(.easeOut(duration: 0.15)) { proxy.scrollTo(day.title, anchor: .top) }
                    }
            }
        }
    }

    /// The plans as they lie on the page: each, then its place's later ones while those are unfolded. A plan listed twice
    /// (yours, and a later one at its place) counts where it comes first, or the keys would go round between the two.
    private func keyOrder(_ cards: [PlanCardDTO]) -> [String] {
        var seen: Set<String> = []
        return cards
            .flatMap { card in
                [card.id] + (openFolds.contains(card.id) ? viewModel.laterPlans(of: card)?.items.map(\.id) ?? [] : [])
            }
            .filter { seen.insert($0).inserted }
    }

    private func list(yours: [PlanCardDTO], days: [PlansDay]) -> some View {
        PlansSheetScroll {
            LazyVStack(alignment: .leading, spacing: 0) {
                if !yours.isEmpty {
                    section(PlansListSection.yoursTitle, cards: yours, mine: true)
                }
                ForEach(days, id: \.title) { day in
                    section(day.title, cards: day.cards, mine: false)
                }
                if days.isEmpty, viewModel.shownHostFilter == .businesses {
                    PlansBusinessesEmpty(window: viewModel.window) { viewModel.setHostFilter(.all) }
                        .padding(.top, Spacing.s4)
                        .hiddenUnderPlansTabBar()
                } else if days.isEmpty {
                    Text(PlanKindsMore.noneNearby(viewModel.kindFilter))
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(.top, Spacing.s4)
                        .hiddenUnderPlansTabBar()
                }
                if let openPulse = actions.openPulse, let openConnections = actions.openConnections {
                    moreNearby(openPulse: openPulse, openConnections: openConnections).hiddenUnderPlansTabBar()
                }
            }
            .padding(.bottom, Spacing.s6)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            titleRow
            // Plans with businesses (board G2): under the title, only once a business has a plan here.
            if viewModel.hasBusinessPlans {
                PlansHostFilterBar(selection: viewModel.hostFilter) { viewModel.setHostFilter($0) }
            }
        }
        .padding(.bottom, Spacing.s2)
    }

    private var titleRow: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 0) {
                Text("Plans near \(viewModel.areaName ?? "you")")
                    .planFont(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text("\(windowName) · within 5 mi")
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // Ask is the chrome's sparkle just above: the list stops under it now.
            if showsMapButton {
                Button { onStop(.peek) } label: {
                    Icon(.map, size: 20, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(Theme.Color.appSurfaceSunken))
                        .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back to the map")
                .accessibilityIdentifier("plansBackToMap")
            }
        }
    }

    private var windowName: String {
        switch viewModel.window {
        case .now: "Happening now"
        case .today: "Today"
        case .week: "This week"
        case .weekend: "This weekend"
        }
    }

    /// The plans near you that aren't yours, by day.
    private var plansByDay: [PlansDay] {
        let mine = Set(viewModel.yourPlans.map(\.id))
        var order: [String] = []
        var grouped: [String: [PlanCardDTO]] = [:]
        for card in viewModel.visibleCards where !mine.contains(card.id) {
            // A playdate's time is hidden until you're in; its day (`starts_on`) still heads it.
            // A week or more out goes under "Later", as on Android.
            let title = card.state == .live ? "Today" : (card.startsAtDate ?? card.startsOnDate).map {
                PlanFormat.listSection($0, calendar: PlanFormat.calendar(for: card.timezone))
            } ?? "This week"
            if grouped[title] == nil { order.append(title) }
            grouped[title, default: []].append(card)
        }
        return order.map { ($0, grouped[$0] ?? []) }
    }

    private func section(_ title: String, cards: [PlanCardDTO], mine: Bool) -> some View {
        PlansListSection(
            title: title,
            cards: cards,
            mine: mine,
            viewModel: viewModel,
            actions: actions,
            openFolds: $openFolds,
            highlighted: highlighted
        )
    }

    private func moreNearby(
        openPulse: @escaping @MainActor () -> Void,
        openConnections: @escaping @MainActor () -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text.planOverline("More nearby")
                .padding(.top, Spacing.s4)
                .padding(.bottom, 2)
            doorRow(title: "Pulse", subtitle: "Local posts and questions", icon: .rss, divider: false, action: openPulse)
                .accessibilityIdentifier("plansDoor.pulse")
            doorRow(
                title: "Connections",
                subtitle: "Keep up with people you know",
                icon: .users,
                divider: true,
                action: openConnections
            )
            .accessibilityIdentifier("plansDoor.connections")
        }
    }

    private func doorRow(
        title: String,
        subtitle: String,
        icon: PantopusIcon,
        divider: Bool,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(spacing: 0) {
                if divider { Divider().overlay(Theme.Color.appBorder) }
                HStack(spacing: Spacing.s3) {
                    RoundedRectangle(cornerRadius: 13, style: .continuous)
                        .fill(Theme.Color.primarySolid)
                        .frame(width: 44, height: 44)
                        .overlay(Icon(icon, size: 22, color: Theme.Color.appTextInverse))
                    VStack(alignment: .leading, spacing: 0) {
                        Text(title).planFont(.rowTitle).foregroundStyle(Theme.Color.appText)
                        Text(subtitle).planFont(.footnote).foregroundStyle(Theme.Color.appTextSecondary).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
                .padding(.vertical, 11)
            }
            .contentShape(Rectangle())
            .planRowInCard()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}
