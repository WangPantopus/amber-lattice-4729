//
//  GigSearchView.swift
//  Pantopus
//
//  Gig Search surface (P4.4). Built on the shared `SearchListShell`: the
//  search field lives in the shell header, the category-filter chip strip
//  sits in the shell's `filters` slot (above the results), and results
//  reuse the feed's `GigRow`. Reached from the Gigs feed search bar. On an
//  iPad and the open iPhone Duo a task opens beside the results, and the
//  newest tasks near you stand there before a word is typed, under what was
//  searched for lately.
//

import SwiftUI

/// Keyword search over open gigs, refined by the category chips.
public struct GigSearchView: View {
    @State private var viewModel: GigSearchViewModel
    /// A saved search's words, searched for as the page opens.
    private let startsWith: String?
    private let onOpenGig: @MainActor (String) -> Void
    private let onBack: @MainActor () -> Void
    @Environment(\.openBeside) private var openBeside

    init(
        viewModel: GigSearchViewModel = GigSearchViewModel(),
        startsWith: String? = nil,
        onOpenGig: @escaping @MainActor (String) -> Void = { _ in },
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        self.startsWith = startsWith
        self.onOpenGig = onOpenGig
        self.onBack = onBack
    }

    public var body: some View {
        search
            // A saved search opens on its results.
            .task {
                if let words = startsWith, !words.isEmpty, viewModel.isBlank { await viewModel.search(for: words) }
            }
            .onSubmit { viewModel.keepSearch() }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            // The shell paints its own header (back chevron + field); hide the
            // system bar so there's no double chrome.
            .toolbar(.hidden, for: .navigationBar)
            .accessibilityIdentifier("gigSearch")
            // Again when the Duo opens on this page.
            .task(id: WideLayout.isBigScreen) {
                if WideLayout.isBigScreen { await viewModel.listNewest() }
            }
    }

    private var search: some View {
        // On a big screen the page opens on tasks, not on an empty column beside an empty side; the keyboard waits for a tap
        // on the field, so it doesn't cover them.
        let listsNewest = WideLayout.isBigScreen
        let search = SearchListShell(
            placeholder: "Search tasks, skills, areas…",
            query: Binding(
                get: { viewModel.query },
                set: { newValue in
                    viewModel.query = newValue
                    viewModel.scheduleSearch()
                }
            ),
            results: viewModel.results,
            isLoading: viewModel.isLoading,
            // The shell's own list of them, where no newest task could be read.
            recentQueries: listsNewest ? viewModel.recentSearches : [],
            onRecentTap: searchAgain,
            filters: AnyView(
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    GigsCategoryChipRow(active: viewModel.activeCategory) { category in
                        Task { await viewModel.selectCategory(category) }
                    }
                    if listsNewest, viewModel.isBlank, !viewModel.recentSearches.isEmpty,
                       viewModel.isLoading || !viewModel.results.isEmpty {
                        GigSearchRecents(
                            searches: viewModel.recentSearches,
                            onSearch: searchAgain,
                            onRemove: viewModel.removeRecentSearch,
                            onClear: viewModel.clearRecentSearches
                        )
                    }
                    if listsNewest, viewModel.isBlank, !viewModel.results.isEmpty {
                        Text(viewModel.newestAreNear ? "New near you" : "Newest tasks", style: .overline)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .padding(.horizontal, Spacing.s4)
                            .padding(.bottom, Spacing.s2)
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("gigSearch.newest")
                    }
                }
            ),
            emptyState: viewModel.emptyStateContent,
            tryAgain: viewModel.tryAgain,
            focusesOnOpen: !listsNewest,
            listsBeforeTyping: listsNewest,
            // Two across where there is room for them but not for a task beside them (the open Duo held upright).
            resultColumns: WideLayout.gridColumns(phone: 1, minimum: 320, spacing: 0, alignment: .top),
            resultsFooter: moreFooter,
            row: { content in
                GigSearchRow(content: content, onOpenGig: openGig, onOpenedBeside: viewModel.keepSearch)
                    .onAppear { if content.id == viewModel.results.last?.id { Task { await viewModel.loadMore() } } }
            },
            onCancel: onBack
        )
        .opensFromKeys { openGig($0.id) }
        // No tab root to ask for the task's screen (the Tasks tab): it pushes there, as on a phone.
        guard let openBeside else { return search }
        return search.opensBeside(
            placeholder: "Pick a task to see it here.",
            searchFailed: viewModel.searchFailed,
            onItemChanged: { await viewModel.searchAgain() },
            { openBeside(HubRoute.gigDetail(gigId: $0.id), YouRoute.gigDetail(gigId: $0.id)) }
        )
    }

    /// Under the tasks while the next page is read, or when it couldn't be.
    private var moreFooter: AnyView? {
        if viewModel.moreFailed {
            return AnyView(RefreshNotice(text: "Couldn't load more.") { Task { await viewModel.loadMore() } })
        }
        guard viewModel.isLoadingMore else { return nil }
        return AnyView(Shimmer(height: 52, cornerRadius: Radii.lg).padding(Spacing.s4))
    }

    /// A search made before.
    private func searchAgain(_ words: String) {
        Task { await viewModel.search(for: words) }
    }

    /// A task it found, as a screen of its own.
    private func openGig(_ id: String) {
        viewModel.keepSearch()
        onOpenGig(id)
    }
}

/// One result, the feed's row: its task opens beside the results where they keep a column, else as a screen of its own.
private struct GigSearchRow: View {
    let content: GigCardContent
    let onOpenGig: @MainActor (String) -> Void
    let onOpenedBeside: @MainActor () -> Void
    @Environment(\.searchResultOpener) private var opener

    var body: some View {
        let isOpen = opener?.isOpen == true
        Button {
            if opener?(content) != true { onOpenGig(content.id) }
        } label: {
            // Two across, both cards of a row are as tall as the taller one.
            GigRow(content: content, fillsHeight: WideLayout.isBigScreen)
                // The task open beside the results, marked as the map's list marks a tapped pin's.
                .overlay {
                    if isOpen {
                        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                            .strokeBorder(content.category.color, lineWidth: 2)
                    }
                }
                .searchResultKeyTint(cornerRadius: Radii.xl)
                .pointerCardHover(cornerRadius: Radii.xl)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s1)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOpen ? .isSelected : [])
        .accessibilityIdentifier("gigsRow_\(content.id)")
        // By a tap or from the keys.
        .onChange(of: isOpen) { _, isOpen in
            if isOpen { onOpenedBeside() }
        }
    }
}

#Preview {
    GigSearchView()
}
