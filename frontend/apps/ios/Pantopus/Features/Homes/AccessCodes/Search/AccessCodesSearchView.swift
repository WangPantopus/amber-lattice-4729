//
//  AccessCodesSearchView.swift
//  Pantopus
//
//  P4.6 — Access codes search. Thin wrapper around the shared
//  `SearchListShell`: the shell owns the field, debounce, and the
//  recent / typing / results / empty phases; this view supplies the
//  filtered results and the per-row template (`ListRowCard` mirroring
//  the Access codes list row, with a drill-in chevron).
//

import SwiftUI

struct AccessCodesSearchView: View {
    @State private var viewModel: AccessCodesSearchViewModel
    @State private var isVisible = false
    @State private var needsForegroundRead = false
    @Environment(\.scenePhase) private var scenePhase

    init(viewModel: AccessCodesSearchViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        SensitiveScreenGuard(reason: AccessCodesCopy.guardReason, onRejected: viewModel.cancel) {
            guardedBody
        }
    }

    private var guardedBody: some View {
        @Bindable var viewModel = viewModel
        // On a big screen the search opens on every code, hidden as in the list, not on an empty column beside an empty
        // side; the keyboard waits for a tap on the field, so it doesn't cover them.
        let listsAll = WideLayout.isBigScreen
        return SearchListShell(
            placeholder: "Search access codes",
            query: $viewModel.query,
            results: listsAll && viewModel.isBlank ? viewModel.allCodes : viewModel.results,
            isLoading: viewModel.isLoading,
            // A failed read is not "no matches": say so above the Try again bar.
            emptyState: viewModel.errorMessage == nil
                ? EmptyStateContent(
                    icon: .search,
                    headline: "No matching codes",
                    subcopy: "Try a different label or category, or check the spelling."
                )
                : viewModel.accessDenied
                ? EmptyStateContent(
                    icon: .alertCircle,
                    headline: "No permission to view codes",
                    subcopy: "Your search is kept. Try again once a household manager gives you access."
                )
                : EmptyStateContent(
                    icon: .alertCircle,
                    headline: "Couldn't load access codes",
                    subcopy: "Your search is kept. Try again to check current codes."
                ),
            focusesOnOpen: !listsAll,
            listsBeforeTyping: listsAll,
            row: { secret in
                ListRowCard(row: viewModel.rowModel(for: secret))
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
            },
            onCancel: { viewModel.cancel() }
        )
        .opensFromKeys { viewModel.openResult($0) }
        // Nothing on the code's page changes it: Edit pushes, and the codes are read again on the way back.
        .opensBeside(
            placeholder: "Pick a code to see it here.",
            // Refused: there is no code to keep open.
            searchFailed: viewModel.errorMessage != nil && !viewModel.accessDenied,
            onItemChanged: {},
            { code in AnyView(AccessCodePage(viewModel: viewModel, codeId: code.id)) }
        )
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("accessCodesSearch")
        .sensitiveScreen()
        .task { await viewModel.load() }
        .onAppear {
            isVisible = true
            needsForegroundRead = false
        }
        .onDisappear {
            isVisible = false
            viewModel.suspend()
        }
        .onChange(of: scenePhase) { _, phase in
            guard isVisible else { return }
            if phase == .background {
                needsForegroundRead = true
                viewModel.suspend()
            } else if phase == .active, needsForegroundRead {
                needsForegroundRead = false
                Task { await viewModel.load() }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if let message = viewModel.errorMessage {
                VStack(spacing: Spacing.s2) {
                    Text(message)
                        .pantopusTextStyle(.small)
                    Button("Try again") { Task { await viewModel.load() } }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity)
                .background(Theme.Color.appBg)
            }
        }
    }
}

#Preview {
    NavigationStack {
        AccessCodesSearchView(viewModel: AccessCodesSearchViewModel(homeId: "home_1"))
    }
}
