//
//  SupportTrainsSearchView.swift
//  Pantopus
//
//  P4.6 — Support Trains search. Thin wrapper around the shared
//  `SearchListShell`: the shell owns the field, debounce, and the
//  recent / typing / results / empty phases; this view supplies the
//  filtered results and the per-row template (`ListRowCard`, the same
//  visual the Support Trains list renders). On an iPad and the open iPhone
//  Duo a train opens beside the results, as beside the list.
//

import SwiftUI

public struct SupportTrainsSearchView: View {
    @State private var viewModel: SupportTrainsSearchViewModel
    @Environment(\.openBeside) private var openBeside

    public init(viewModel: SupportTrainsSearchViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        search
            .toolbar(.hidden, for: .navigationBar)
            .accessibilityIdentifier("supportTrainsSearch")
            .task { await viewModel.load() }
            .onReceive(NotificationCenter.default.publisher(for: .supportTrainDeleted)) { _ in
                Task { await viewModel.load() }
            }
    }

    private var search: some View {
        @Bindable var viewModel = viewModel
        // On a big screen the search opens on every train, not on an empty column beside an empty side; the keyboard waits
        // for a tap on the field, so it doesn't cover them.
        let listsAll = WideLayout.isBigScreen
        let search = SearchListShell(
            placeholder: "Search support trains",
            query: $viewModel.query,
            results: listsAll && viewModel.isBlank ? viewModel.allTrains : viewModel.results,
            isLoading: viewModel.isLoading,
            filters: viewModel.errorMessage.map { message in
                AnyView(RefreshNotice(text: message) {
                    Task { await viewModel.load() }
                })
            },
            emptyState: EmptyStateContent(
                icon: .search,
                headline: viewModel.errorMessage == nil ? "No matching trains" : "Search unavailable",
                subcopy: viewModel.errorMessage == nil
                    ? "Try a different name or train type, or check the spelling."
                    : "Retry above to load your support trains. Your search is kept."
            ),
            focusesOnOpen: !listsAll,
            listsBeforeTyping: listsAll,
            // Two across where there is room for them but not for a train beside them (the open Duo held upright).
            resultColumns: WideLayout.gridColumns(phone: 1, minimum: 320, spacing: 0, alignment: .top),
            row: { train in
                ListRowCard(row: viewModel.rowModel(for: train))
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
            },
            onCancel: { viewModel.cancel() }
        )
        .opensFromKeys { viewModel.openResult($0) }
        // No tab root to ask for the train's screen (the Tasks tab): it pushes there, as on a phone.
        guard let openBeside else { return search }
        // No `searchFailed`: trains that couldn't be read again stay in the search as they were.
        return search.opensBeside(
            placeholder: "Pick a train to see it here.",
            onItemChanged: { await viewModel.reload() },
            { train in
                openBeside(
                    HubRoute.supportTrainDetail(supportTrainId: train.id),
                    YouRoute.supportTrainDetail(supportTrainId: train.id)
                )
            }
        )
    }
}

#Preview {
    NavigationStack {
        SupportTrainsSearchView(viewModel: SupportTrainsSearchViewModel())
    }
}
