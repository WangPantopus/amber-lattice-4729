//
//  ConnectionsView.swift
//  Pantopus
//
//  T5.2.3 — Connections. Thin wrapper around the shared `ListOfRowsView`.
//  The shell renders the back chevron, centered title, trailing
//  `user-plus` action, search bar, three tabs, and the row card body.
//

import SwiftUI

public struct ConnectionsView: View {
    @State private var viewModel: ConnectionsViewModel
    @Environment(\.openBeside) private var openBeside

    public init(viewModel: ConnectionsViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel)
            // On a big screen a person's profile opens beside the list. A blocked row has none to open.
            .opensBeside(
                openBeside,
                placeholder: viewModel.selectedTab == ConnectionsTab.blocked ? "" : "Pick someone to see their profile here.",
                icon: .users
            ) { row in
                guard let userId = row.momentsUserId else { return [] }
                return [HubRoute.publicProfile(userId: userId), YouRoute.publicProfile(userId: userId)]
            }
            .accessibilityIdentifier("connections")
            .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.connections) }, perform: { await viewModel.load() })
            .confirmationDialog(
                "Remove connection?",
                isPresented: asksRemoval(at: .screen),
                titleVisibility: .visible,
                presenting: viewModel.pendingRemoval,
                actions: removalAnswers,
                message: removalMessage
            )
            // On a big screen, where a dialog is a bubble at the list's middle without its Cancel, an alert.
            .alert(
                "Remove connection?",
                isPresented: asksRemoval(at: .itsButton),
                presenting: viewModel.pendingRemoval,
                actions: removalAnswers,
                message: removalMessage
            )
    }

    private func asksRemoval(at place: DialogPlace) -> Binding<Bool> {
        place.isPresented(viewModel.pendingRemoval == nil ? nil : "its") { viewModel.cancelRemoval() }
    }

    @ViewBuilder
    private func removalAnswers(_ request: ConnectionRemovalRequest) -> some View {
        Button("Remove", role: .destructive) {
            Task { @MainActor in await viewModel.confirmRemoval(request) }
        }
        .accessibilityIdentifier("connections.removeConfirm")
        Button("Cancel", role: .cancel) { viewModel.cancelRemoval() }
            .accessibilityIdentifier("connections.removeCancel")
    }

    private func removalMessage(_ request: ConnectionRemovalRequest) -> some View {
        Text(
            "\(request.displayName) will be removed from your connections. " +
                "You can send a new request later."
        )
    }
}

#Preview {
    NavigationStack {
        ConnectionsView(viewModel: ConnectionsViewModel())
    }
}
