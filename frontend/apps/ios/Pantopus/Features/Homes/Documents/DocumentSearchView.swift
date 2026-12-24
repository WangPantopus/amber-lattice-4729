//
//  DocumentSearchView.swift
//  Pantopus
//
//  P4.5 — Document Search surface. Hosts the shared `SearchListShell`
//  (P4.1) and renders each match with the reused Documents row
//  (`RowView`) plus inline matched-tag chips. Replaces the
//  "Search documents" placeholder pushed from `DocumentsView`.
//

import SwiftUI

struct DocumentSearchView: View {
    @State private var viewModel: DocumentSearchViewModel

    init(viewModel: DocumentSearchViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        SensitiveScreenGuard(reason: DocumentsCopy.guardReason, onRejected: viewModel.onCancel) {
            guardedBody
        }
    }

    private var guardedBody: some View {
        // On a big screen the search opens on every document, not on an empty column beside an empty side; the keyboard
        // waits for a tap on the field, so it doesn't cover them.
        let listsAll = WideLayout.isBigScreen
        let failed = listsAll && viewModel.couldNotRead
        return SearchListShell(
            placeholder: "Search documents",
            query: Binding(
                get: { viewModel.query },
                set: { viewModel.query = $0 }
            ),
            results: listsAll && viewModel.isBlank ? viewModel.allDocuments : viewModel.results,
            isLoading: viewModel.isLoading,
            emptyState: failed ? Self.couldNotRead : viewModel.emptyState,
            focusesOnOpen: !listsAll,
            listsBeforeTyping: listsAll,
            row: { dto in
                ListRowCard(row: viewModel.rowModel(for: dto))
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s1)
            },
            onCancel: { viewModel.onCancel() }
        )
        .opensFromKeys { viewModel.rowModel(for: $0).onTap() }
        .opensBeside(
            placeholder: "Pick a document to see it here.",
            searchFailed: failed,
            onItemChanged: { await viewModel.reload() },
            { dto in
                AnyView(OpenedBesideList { list in
                    DocumentDetailView(
                        homeId: viewModel.homeId,
                        documentId: dto.id,
                        onBack: { list.close() },
                        onChanged: { Task { @MainActor in list.itemChanged() } }
                    )
                })
            }
        )
        // The shell paints its own header (back chevron + field); hide the
        // system bar so there's no double chrome.
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("documentSearch")
        .sensitiveScreen()
        .task { await viewModel.load() }
        .safeAreaInset(edge: .bottom) {
            if failed, !viewModel.isLoading {
                VStack(spacing: Spacing.s2) {
                    // With something typed the page says it itself.
                    if viewModel.isBlank {
                        Text("Couldn't load documents.")
                            .pantopusTextStyle(.small)
                    }
                    Button("Try again") { Task { await viewModel.tryAgain() } }
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("documentSearch.tryAgain")
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity)
                .background(Theme.Color.appBg)
            }
        }
    }

    private static let couldNotRead = EmptyStateContent(
        icon: .alertCircle,
        headline: "Couldn't load documents",
        subcopy: "Your search is kept. Try again to check current documents."
    )
}

#Preview {
    NavigationStack {
        DocumentSearchView(viewModel: DocumentSearchViewModel(homeId: "preview"))
    }
}
