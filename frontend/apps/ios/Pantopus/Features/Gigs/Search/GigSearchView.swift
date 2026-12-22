//
//  GigSearchView.swift
//  Pantopus
//
//  Gig Search surface (P4.4). Built on the shared `SearchListShell`: the
//  search field lives in the shell header, the category-filter chip strip
//  sits in the shell's `filters` slot (above the results), and results
//  reuse the feed's `GigRow`. Reached from the Gigs feed search bar. On an
//  iPad and the open iPhone Duo a task opens beside the results.
//

import SwiftUI

/// Keyword search over open gigs, refined by the category chips.
public struct GigSearchView: View {
    @State private var viewModel: GigSearchViewModel
    private let onOpenGig: @MainActor (String) -> Void
    private let onBack: @MainActor () -> Void
    @Environment(\.openBeside) private var openBeside

    init(
        viewModel: GigSearchViewModel = GigSearchViewModel(),
        onOpenGig: @escaping @MainActor (String) -> Void = { _ in },
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onOpenGig = onOpenGig
        self.onBack = onBack
    }

    public var body: some View {
        search
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            // The shell paints its own header (back chevron + field); hide the
            // system bar so there's no double chrome.
            .toolbar(.hidden, for: .navigationBar)
            .accessibilityIdentifier("gigSearch")
    }

    private var search: some View {
        let search = SearchListShell(
            placeholder: "Search gigs, skills, areas…",
            query: Binding(
                get: { viewModel.query },
                set: { newValue in
                    viewModel.query = newValue
                    viewModel.scheduleSearch()
                }
            ),
            results: viewModel.results,
            isLoading: viewModel.isLoading,
            filters: AnyView(
                GigsCategoryChipRow(active: viewModel.activeCategory) { category in
                    Task { await viewModel.selectCategory(category) }
                }
            ),
            emptyState: viewModel.emptyStateContent,
            // Two across where there is room for them but not for a task beside them (the open Duo held upright).
            resultColumns: WideLayout.gridColumns(phone: 1, minimum: 320, spacing: 0, alignment: .top),
            row: { GigSearchRow(content: $0, onOpenGig: onOpenGig) },
            onCancel: onBack
        )
        .opensFromKeys { onOpenGig($0.id) }
        // No tab root to ask for the task's screen (the Tasks tab): it pushes there, as on a phone.
        guard let openBeside else { return search }
        return search.opensBeside(
            placeholder: "Pick a task to see it here.",
            searchFailed: viewModel.searchFailed,
            onItemChanged: { await viewModel.searchAgain() },
            { openBeside(HubRoute.gigDetail(gigId: $0.id), YouRoute.gigDetail(gigId: $0.id)) }
        )
    }
}

/// One result, the feed's row: its task opens beside the results where they keep a column, else as a screen of its own.
private struct GigSearchRow: View {
    let content: GigCardContent
    let onOpenGig: @MainActor (String) -> Void
    @Environment(\.searchResultOpener) private var opener

    var body: some View {
        let isOpen = opener?.isOpen == true
        Button {
            if opener?(content) != true { onOpenGig(content.id) }
        } label: {
            GigRow(content: content)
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
    }
}

#Preview {
    GigSearchView()
}
