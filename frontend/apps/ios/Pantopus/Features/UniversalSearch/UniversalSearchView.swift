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
    private let onBrowseNearbyBusinesses: @MainActor () -> Void
    private let onBack: @MainActor () -> Void

    @FocusState private var fieldFocused: Bool
    /// The field takes the keyboard when search opens, not again on the way
    /// back from a result (founder report 2026-10-29).
    @State private var focusedOnOpen = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(
        viewModel: UniversalSearchViewModel = UniversalSearchViewModel(),
        onOpen: @escaping @MainActor (UniversalSearchDestination) -> Void = { _ in },
        onBrowseNearbyBusinesses: @escaping @MainActor () -> Void = {},
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onOpen = onOpen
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
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            guard !focusedOnOpen else { return }
            focusedOnOpen = true
            fieldFocused = true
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
            .onSubmit { fieldFocused = false }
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
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
        }
        .background(Theme.Color.appSurface)
        .accessibilityIdentifier("universalSearchTabs")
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

    /// Launch cuts #4 / #1 / #6: the field prompt names only the sources
    /// still searched ("Search people…" with all three hidden).
    private static var searchPrompt: String {
        let names = [
            LaunchFeatures.openGigs ? "tasks" : nil,
            "people",
            LaunchFeatures.beacon ? "Beacons" : nil,
            LaunchFeatures.businessDirectory ? "businesses" : nil
        ].compactMap { $0 }
        return "Search \(names.joined(separator: ", "))…"
    }

    /// Launch cuts #4 / #1 / #6: the idle copy names only the sources still
    /// searched ("Find people and homes nearby." with all three hidden).
    private static var idleSubcopy: String {
        let names = [
            LaunchFeatures.openGigs ? "tasks" : nil,
            "people",
            LaunchFeatures.beacon ? "Beacons" : nil,
            LaunchFeatures.businessDirectory ? "businesses" : nil,
            "homes"
        ].compactMap { $0 }
        let list = names.count > 2
            ? names.dropLast().joined(separator: ", ") + ", and " + names[names.count - 1]
            : names.joined(separator: " and ")
        return "Find \(list) nearby."
    }

    // MARK: - Phase body

    @ViewBuilder private var phaseBody: some View {
        switch viewModel.state {
        case .idle:
            promptSection(
                identifier: "universalSearchIdle",
                headline: "Search Pantopus",
                subcopy: Self.idleSubcopy
            )
        case .loading:
            shimmerSection
        case let .loaded(sections):
            resultsSection(sections)
        case .empty:
            promptSection(
                identifier: "universalSearchEmpty",
                headline: viewModel.beaconsUnavailable ? "Beacon search is off" : "No results found",
                subcopy: viewModel.beaconsUnavailable
                    ? "Beacon discovery isn't enabled on this server yet. Try another tab."
                    : "Try a different search term or category."
            )
        case let .error(message):
            ErrorState(headline: "Couldn't search", message: message) {
                await viewModel.refresh()
            }
            .accessibilityIdentifier("universalSearchError")
        }
    }

    private func promptSection(
        identifier: String,
        headline: String,
        subcopy: String
    ) -> some View {
        VStack(spacing: Spacing.s0) {
            if viewModel.activeTab == .businesses {
                UniversalSearchBrowseNearbyCard(onTap: onBrowseNearbyBusinesses)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
            }
            EmptyState(icon: .search, headline: headline, subcopy: subcopy)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier(identifier)
    }

    private var shimmerSection: some View {
        ScrollView {
            // Two across where they fit.
            FittingColumns(minimum: 288, spacing: Spacing.s3) {
                ForEach(0..<6, id: \.self) { _ in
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
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("universalSearchShimmer")
    }

    private func resultsSection(_ sections: [UniversalSearchSection]) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: Spacing.s0) {
                if viewModel.activeTab == .businesses {
                    UniversalSearchBrowseNearbyCard(onTap: onBrowseNearbyBusinesses)
                        .padding(.top, Spacing.s3)
                }
                items
                ForEach(viewModel.failedSources, id: \.self) { kind in
                    UniversalSearchNotice(kind: kind) { await viewModel.refresh() }
                }
                if sections.count > 1 {
                    // Where the window holds two columns, the groups (Tasks, People, Businesses…) sit side by side, each
                    // column in the written order; one column (phones, narrow windows) is the list as before.
                    WideColumns {
                        ForEach(Array(sections.enumerated()), id: \.element.id) { index, section in
                            resultsGroup(section)
                                .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
                        }
                    }
                } else {
                    // One group (a tab page, or one kind found) keeps the page's whole width.
                    ForEach(sections) { section in
                        resultsGroup(section)
                    }
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s10)
            // While the field has the keyboard, a tap on the results only
            // closes it (founder request 2026-10-29); tap again to open one.
            .closesKeyboardFirst(fieldFocused)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("universalSearchResults")
        .listKeys(lines: { resultLines(sections, width: $0) }, open: { openRow($0, in: sections) })
    }

    private func open(_ destination: UniversalSearchDestination) {
        fieldFocused = false
        // A business found here: its page views say Search (Wave F).
        if case let .business(businessId) = destination {
            BusinessPageOpenSource.mark(.search, businessKey: businessId)
        }
        onOpen(destination)
    }

    /// A group of results: its header in All, then its card.
    private func resultsGroup(_ section: UniversalSearchSection) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if viewModel.showsSectionHeaders {
                UniversalSearchSectionHeader(section: section)
            }
            UniversalSearchResultsCard(section: section) { open($0) }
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
                UniversalSearchItemList(items: viewModel.items, hasMore: viewModel.itemsHaveMore, onOpen: open) {
                    await viewModel.loadMoreItems()
                }
            default:
                EmptyView()
            }
        }
    }

    /// The business's page, at this item.
    private func open(_ item: BusinessItemSearchResponse.Item) {
        fieldFocused = false
        BusinessPageOpenSource.mark(.globalSearch, businessKey: item.business.id)
        StorefrontOpening.want(.item(item.id), businessId: item.business.id)
        onOpen(.business(businessId: item.business.id))
    }
}

// MARK: - Arrow keys

private extension UniversalSearchView {
    /// What the arrow keys go through, line by line: the "Items" tab's cards, or the results, whose groups lie in two
    /// columns where the window holds them. The strip of items over them in "All" has its tab for that.
    func resultLines(_ sections: [UniversalSearchSection], width: CGFloat) -> [[String]] {
        if viewModel.activeTab == .items {
            let asCards = !dynamicTypeSize.isAccessibilitySize
            let columns = WideLayout.gridColumnCount(width: width - 2 * Spacing.s4, phone: 1, minimum: 190, spacing: Spacing.s3)
            return viewModel.items.shown.map(\.id).inLines(of: asCards ? columns : 1)
        }
        let groups = sections.map { $0.results.map(\.rowId) }
        guard groups.count > 1, WideLayout.splits(width: width, margin: Spacing.s4, dynamicTypeSize: dynamicTypeSize) else {
            return groups.flatMap { $0.inLines(of: 1) }
        }
        let left = groups.enumerated().filter { $0.offset.isMultiple(of: 2) }.flatMap(\.element)
        let right = groups.enumerated().filter { !$0.offset.isMultiple(of: 2) }.flatMap(\.element)
        return (0..<max(left.count, right.count)).map { line in
            [left, right].compactMap { line < $0.count ? $0[line] : nil }
        }
    }

    func openRow(_ id: String, in sections: [UniversalSearchSection]) {
        if let item = viewModel.items.shown.first(where: { $0.id == id }) {
            open(item)
        } else if let result = sections.flatMap(\.results).first(where: { $0.rowId == id }) {
            open(result.destination)
        }
    }
}

#Preview {
    UniversalSearchView()
}
