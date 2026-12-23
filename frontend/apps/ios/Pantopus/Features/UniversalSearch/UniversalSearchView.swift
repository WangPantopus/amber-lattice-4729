//
//  UniversalSearchView.swift
//  Pantopus
//
//  S2 — Universal search. Search field + six tab chips (All / Tasks /
//  People / Beacons / Businesses / Homes) over grouped result sections,
//  mirroring RN `src/app/discover.tsx` and the A08 "Discover hub"
//  design frame (top bar → chip strip → overline section headers →
//  hairline rows inside a rounded card).
//
//  Reached from the navigation drawer's "Search" row; gig-only search
//  stays reachable from the Tasks tab here and from the Gigs feed
//  search bar.
//

import SwiftUI

/// Universal search across tasks, people, Beacons, businesses, and homes.
public struct UniversalSearchView: View {
    @State private var viewModel: UniversalSearchViewModel
    private let onOpen: @MainActor (UniversalSearchDestination) -> Void
    /// A card to send ("birthday card"), or with no kind all of them; nil where cards aren't offered.
    private let onOpenCard: (@MainActor (CardSheetList.Kind?, CardGoing) -> Void)?
    private let onBrowseNearbyBusinesses: @MainActor () -> Void
    private let onBack: @MainActor () -> Void

    @FocusState private var fieldFocused: Bool
    /// The field takes the keyboard when search opens, not again on the way
    /// back from a result (founder report 2026-10-29).
    @State private var focusedOnOpen = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.keysRest) private var keysRest
    /// The room the chips scroll in, for their margin.
    @State private var stripWidth: CGFloat = 0
    /// How many of the item cards stand in a line.
    @State private var itemsAcross = 1
    /// The result the arrow keys are on.
    @State private var keyRow: String?

    init(
        viewModel: UniversalSearchViewModel = UniversalSearchViewModel(),
        onOpen: @escaping @MainActor (UniversalSearchDestination) -> Void = { _ in },
        onOpenCard: (@MainActor (CardSheetList.Kind?, CardGoing) -> Void)? = nil,
        onBrowseNearbyBusinesses: @escaping @MainActor () -> Void = {},
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onOpen = onOpen
        self.onOpenCard = onOpenCard
        self.onBrowseNearbyBusinesses = onBrowseNearbyBusinesses
        self.onBack = onBack
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            Divider().background(Theme.Color.appBorderSubtle).topBarSpansWindow()
            tabStrip
            phaseBody
        }
        // On a big screen that holds two columns the page takes the window's whole width, in every state: its chips and
        // its rows stay where they are from one letter to the next.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !typeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
        )
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            guard !focusedOnOpen else { return }
            focusedOnOpen = true
            // Opened on words typed before: their results, not the keyboard.
            if viewModel.query.isEmpty { fieldFocused = true } else { viewModel.onQueryChanged() }
        }
        .accessibilityIdentifier("universalSearch")
    }

    // MARK: - Header

    private var header: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(spacing: Spacing.s2) {
                Button { onBack() } label: {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("universalSearchBack")

                searchField
                    // On an iPad the field keeps its place over the results while the header spans the window.
                    .keepsColumnWidthInSpanningBar(besides: 3 * Spacing.s2 + 44)
            }
            if let hint = viewModel.thresholdHint {
                Text(hint)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .padding(.leading, Spacing.s12 + Spacing.s3)
                    // Under the field, where it was.
                    .keepsColumnWidthInSpanningBar(besides: 2 * Spacing.s2, alignment: .leading)
                    .accessibilityIdentifier("universalSearchHint")
            }
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        // On an iPad the header runs the window's width, Back in its top-left corner.
        .topBarSpansWindow()
    }

    private var searchField: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.search, size: 16, color: Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
            TextField(
                Self.searchPrompt,
                text: Binding(
                    get: { viewModel.query },
                    set: { newValue in
                        viewModel.query = newValue
                        viewModel.onQueryChanged()
                    }
                )
            )
            .font(Theme.Font.role(.body))
            .foregroundStyle(Theme.Color.appText)
            .submitLabel(.search)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .focused($fieldFocused)
            .onSubmit {
                viewModel.keepSearch()
                fieldFocused = false
            }
            .onKeyPress(.downArrow) { goToResults() }
            .onChange(of: fieldFocused) { _, isTyping in
                if isTyping { keyRow = nil }
            }
            .accessibilityIdentifier("universalSearchField")

            if !viewModel.query.isEmpty {
                Button {
                    viewModel.clearQuery()
                    fieldFocused = true
                } label: {
                    Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                        .frame(width: 32, height: 32)
                        .contentShape(Rectangle())
                        .pointerHighlight(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
                .accessibilityIdentifier("universalSearchClear")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        // Clearing the field keeps typing.
        .typesInFieldOnTap($fieldFocused)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    // MARK: - Tabs

    private var tabStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                // Launch cuts #4 / #1 / #6: no Tasks, Beacons or Businesses chips.
                ForEach(viewModel.tabs, id: \.self) { tab in
                    tabChip(tab)
                }
            }
            .padding(.horizontal, chipsMargin)
            .padding(.vertical, Spacing.s3)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { stripWidth = $0 }
        .background(Theme.Color.appSurface)
        .accessibilityIdentifier("universalSearchTabs")
    }

    /// The results' own margin, by the strip's width: around the chips `wideColumnsMargins()` would measure the chips.
    private var chipsMargin: CGFloat {
        WideLayout.splits(width: stripWidth, dynamicTypeSize: typeSize) ? WideLayout.margin(in: stripWidth) : Spacing.s4
    }

    private func tabChip(_ tab: UniversalSearchTab) -> some View {
        let isActive = tab == viewModel.activeTab
        return Button { viewModel.selectTab(tab) } label: {
            Text(tab.title)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(isActive ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
                .padding(.horizontal, 14)
                .frame(height: 28)
                .background(isActive ? Theme.Color.primarySolid : Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                        .stroke(isActive ? .clear : Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
                .pointerHighlight(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tab.title)
        .accessibilityAddTraits(isActive ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("universalSearchTab_\(tab.rawValue)")
    }

    // MARK: - Phase body

    @ViewBuilder private var phaseBody: some View {
        switch viewModel.state {
        case .idle:
            if WideLayout.isBigScreen {
                beforeTyping
            } else {
                promptSection(
                    identifier: "universalSearchIdle",
                    headline: "Search Pantopus",
                    subcopy: Self.idleSubcopy
                )
            }
        case .loading:
            shimmerSection
        case let .loaded(sections):
            resultsSection(sections)
        case .empty:
            promptSection(
                identifier: "universalSearchEmpty",
                headline: viewModel.beaconsUnavailable ? "Beacon search is off" : card == nil ? "No results found" : "Nothing else found",
                subcopy: viewModel.beaconsUnavailable
                    ? "Beacon discovery isn't enabled on this server yet. Try another tab."
                    : "Try a different search term or category."
            )
        case let .error(message):
            VStack(spacing: Spacing.s0) {
                cardAnswer
                ErrorState(headline: "Couldn't search", message: message) {
                    await viewModel.refresh()
                }
                .accessibilityIdentifier("universalSearchError")
            }
        }
    }

    private func promptSection(
        identifier: String,
        headline: String,
        subcopy: String
    ) -> some View {
        VStack(spacing: Spacing.s0) {
            cardAnswer
            if viewModel.activeTab == .businesses {
                UniversalSearchBrowseNearbyCard(onTap: onBrowseNearbyBusinesses)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
                    .readableWidth()
            }
            EmptyState(icon: .search, headline: headline, subcopy: subcopy)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier(identifier)
    }

    /// The "Items" tab's cards, or their shapes while they load.
    private var showsItemCards: Bool {
        viewModel.activeTab == .items && UniversalSearchItemList.showsCards(typeSize)
    }

    private func resultsSection(_ sections: [UniversalSearchSection]) -> some View {
        ScrollViewReader { proxy in
            resultsScroll(sections)
                .environment(\.universalSearchKeyRow, keyRow)
                .background {
                    UniversalSearchKeyButtons(row: $keyRow, lines: keyLines, proxy: proxy, open: openFromKeys)
                }
        }
    }

    private func resultsScroll(_ sections: [UniversalSearchSection]) -> some View {
        ScrollView {
            cardAnswer
            ListKeySections {
                if viewModel.activeTab == .businesses {
                    UniversalSearchBrowseNearbyCard(onTap: onBrowseNearbyBusinesses)
                        .padding(.top, Spacing.s3)
                        .readableWidth()
                        .frame(maxWidth: .infinity)
                }
                items
                ForEach(viewModel.failedSources, id: \.self) { kind in
                    UniversalSearchNotice(kind: kind) { await viewModel.refresh() }
                        .readableWidth()
                        .frame(maxWidth: .infinity)
                }
                if sections.count > 1 || sections.first?.results.count == 1 {
                    // Where the window holds two columns, the groups (Tasks, People, Businesses…) sit side by side, each
                    // column in the written order; one column (phones, narrow windows) is the list as before. One
                    // result alone keeps the reading width, under the field and off the Duo's fold.
                    WideColumns {
                        ForEach(Array(sections.enumerated()), id: \.element.id) { index, section in
                            resultsGroup(section)
                                .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
                        }
                    }
                } else {
                    // One group of several (a tab page, or one kind found): its rows run down both columns (its card).
                    ForEach(sections) { section in
                        resultsGroup(section, isOnly: true)
                    }
                }
            }
            .wideColumnsMargins()
            .padding(.bottom, Spacing.s10)
            // While the field has the keyboard, a tap on the results only
            // closes it (founder request 2026-10-29); tap again to open one.
            .closesKeyboardFirst(fieldFocused)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("universalSearchResults")
    }

    /// A group of results: its header in All, then its card.
    private func resultsGroup(_ section: UniversalSearchSection, isOnly: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if viewModel.showsSectionHeaders {
                UniversalSearchSectionHeader(section: section)
            }
            UniversalSearchResultsCard(section: section, isOnlyGroup: isOnly, onOpen: open)
        }
    }

    // MARK: - Items nearby (Phase C1)

    /// A strip over the other results in "All", the whole list under "Items"; nothing when none was found.
    @ViewBuilder private var items: some View {
        if !viewModel.items.isEmpty {
            switch viewModel.activeTab {
            case .all:
                UniversalSearchItemStrip(items: viewModel.items, onOpen: open) { viewModel.selectTab(.items) }
            case .items:
                UniversalSearchItemList(
                    items: viewModel.items,
                    hasMore: viewModel.itemsHaveMore,
                    across: $itemsAcross,
                    onOpen: open
                ) { await viewModel.loadMoreItems() }
            default:
                EmptyView()
            }
        }
    }
}

// MARK: - Opening

private extension UniversalSearchView {
    func open(_ destination: UniversalSearchDestination) {
        fieldFocused = false
        viewModel.keepSearch()
        // A business found here: its page views say Search (Wave F).
        if case let .business(businessId) = destination {
            BusinessPageOpenSource.mark(.search, businessKey: businessId)
        }
        onOpen(destination)
    }

    /// The business's page, at this item.
    func open(_ item: BusinessItemSearchResponse.Item) {
        fieldFocused = false
        viewModel.keepSearch()
        BusinessPageOpenSource.mark(.globalSearch, businessKey: item.business.id)
        StorefrontOpening.want(.item(item.id), businessId: item.business.id)
        onOpen(.business(businessId: item.business.id))
    }
}

// MARK: - Keys

private extension UniversalSearchView {
    var foundSections: [UniversalSearchSection] {
        if case let .loaded(sections) = viewModel.state { return sections }
        return []
    }

    /// The items over the results, as this tab shows them.
    var shownItems: [BusinessItemSearchResponse.Item] {
        viewModel.activeTab == .all || viewModel.activeTab == .items ? viewModel.items.shown : []
    }

    /// In the order the page reads: the items (a strip is one line, their grid several), then group after group. One
    /// group alone runs across both columns.
    var keyLines: [[String]] {
        var found = UniversalSearchKeyLines()
        let items = shownItems.map { UniversalSearchKeyLines.id($0) }
        let isStrip = viewModel.activeTab == .all
        found.add(items, across: isStrip ? items.count : (showsItemCards ? itemsAcross : 1))
        let sections = foundSections
        let splits = sections.count == 1 && WideLayout.splits(width: stripWidth, dynamicTypeSize: typeSize)
        for section in sections {
            found.add(section.results.map { UniversalSearchKeyLines.id($0) }, across: splits ? 2 : 1)
        }
        return found.lines
    }

    /// ↓ in the field: out of it, onto the first result.
    func goToResults() -> KeyPress.Result {
        guard WideLayout.isBigScreen, case .loaded = viewModel.state, let first = keyLines.first?.first,
              TextEditingState.arrowMayLeaveField(keysRest: keysRest) else { return .ignored }
        fieldFocused = false
        keyRow = first
        return .handled
    }

    /// ↩: what a tap on it does.
    func openFromKeys(_ id: String) {
        if let item = shownItems.first(where: { UniversalSearchKeyLines.id($0) == id }) {
            open(item)
        } else if let result = foundSections.flatMap(\.results).first(where: { UniversalSearchKeyLines.id($0) == id }) {
            open(result.destination)
        }
    }
}

// MARK: - Before typing, and loading

private extension UniversalSearchView {
    var beforeTyping: some View {
        UniversalSearchBefore(
            recents: viewModel.recentSearches,
            activeTab: viewModel.activeTab,
            onRecent: { words in
                fieldFocused = false
                viewModel.query = words
                viewModel.onQueryChanged()
            },
            onRemoveRecent: { viewModel.removeRecentSearch($0) },
            onClearRecents: { viewModel.clearRecentSearches() },
            onKind: { tab in
                viewModel.selectTab(tab)
                fieldFocused = true
            },
            onBrowseNearbyBusinesses: onBrowseNearbyBusinesses
        )
        // Another window may have searched or cleared since.
        .onAppear { viewModel.readRecentSearches() }
    }

    var shimmerSection: some View {
        ScrollView {
            cardAnswer
            Group {
                if showsItemCards {
                    LazyVGrid(columns: UniversalSearchItemList.columns, spacing: Spacing.s3) {
                        ForEach(0..<12, id: \.self) { _ in Shimmer(height: 244, cornerRadius: Radii.xl) }
                    }
                    .besideFold()
                } else {
                    shimmerRows
                }
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("universalSearchShimmer")
    }

    var shimmerRows: some View {
        // In the results' own places.
        WideColumns {
            ForEach(0..<6, id: \.self) { index in
                HStack(spacing: Spacing.s3) {
                    Shimmer(width: 40, height: 40, cornerRadius: Radii.lg)
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        Shimmer(width: 180, height: 14)
                        Shimmer(width: 120, height: 12)
                    }
                    Spacer()
                }
                .padding(Spacing.s3)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .padding(.top, index == 0 ? 0 : Spacing.s3)
                .placeColumn(
                    index.isMultiple(of: 2) ? .leading : .trailing,
                    order: index,
                    trimsTop: index == 1 ? Spacing.s3 : 0
                )
            }
        }
    }
}

// MARK: - A card to send

extension UniversalSearchView {
    /// The card these words ask for, matched on this phone; "gift card" and "birthday cake" ask for none.
    private var card: CardSearchAnswer.Answer? {
        guard onOpenCard != nil, viewModel.activeTab == .all else { return nil }
        return CardSearchAnswer.Answer(viewModel.query, in: HolidayCardDoors.shared.sheet)
    }

    /// It stands over whatever else the words find, and while they are still being looked for.
    @ViewBuilder private var cardAnswer: some View {
        if let card, let onOpenCard {
            CardSearchAnswer(
                answer: card,
                onOpen: { kind, going in
                    fieldFocused = false
                    onOpenCard(kind, going)
                },
                onAll: {
                    fieldFocused = false
                    onOpenCard(nil, CardGoing())
                }
            )
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
        }
    }
}

#Preview {
    UniversalSearchView()
}
