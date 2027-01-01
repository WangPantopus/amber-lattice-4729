//
//  MyHomesListView.swift
//  Pantopus
//
//  Concrete List-of-Rows screen backed by `MyHomesListViewModel`.
//

import SwiftUI

/// `GET /api/homes/my-homes` wrapped in the List-of-Rows archetype.
/// Rows whose `can_delete_home` flag is set expose a kebab that opens the
/// destructive "Delete home" confirm (`DELETE /api/homes/:id`).
struct MyHomesListView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openBeside) private var openBeside
    @State private var isVisible = false
    @State private var wasInBackground = false
    @State private var viewModel: MyHomesListViewModel
    @State private var deleteTarget: DeleteTarget?
    @State private var showingRemovalRecovery = false
    @State private var savedAttempts = SavedHouseholdAttempts()

    init(viewModel: MyHomesListViewModel = MyHomesListViewModel()) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if let url = URL(string: InviteLinks.publicPageURLString(path: "/app/landlord/properties")) {
                Link("Rental properties on the web", destination: url)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .besideFold()
            }
            if savedAttempts.removal {
                Button("Check an unfinished removal") { showingRemovalRecovery = true }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("myHomesRemovalRecovery")
            }
            ListOfRowsView(dataSource: viewModel)
                // Someone's only Home opens beside the list by itself.
                .opensBeside(openBeside, placeholder: "Pick a Home to see it here.", icon: .home, opensOnlyRow: true) { row in
                    guard viewModel.opensOverview(row.id) else { return [] }
                    return [HubRoute.homeDashboard(homeId: row.id), YouRoute.homeDashboard(homeId: row.id)]
                }
                .rowDialogs { row in AnyView(deleteQuestion(ofHome: row.id)) }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("myHomesList")
        .accessibilityElement(children: .contain)
        .onChange(of: showingRemovalRecovery) { _, presented in
            if presented { viewModel.suspend() } else { savedAttempts = .current() }
        }
        .sheet(isPresented: $showingRemovalRecovery, onDismiss: { Task { await viewModel.refresh() } }, content: {
            HomeMemberRemovalView { _ in showingRemovalRecovery = false }
                // A card sized to what it says in the middle of an iPad window; the full sheet on phones, as before.
                .presentationDetentsFittingContentOnIPad([.large])
        })
        .onAppear { isVisible = true
            savedAttempts = .current()
            Analytics.track(.screenMyHomesViewed)
        }
        .onDisappear { isVisible = false
            deleteTarget = nil
            viewModel.suspend()
        }
        // Inactive (Control Center, Notification Center, the app switcher, a
        // system prompt) still shows the list, so it stays. Only the background
        // suspends it, and coming back from there re-reads it.
        .onChange(of: scenePhase) { _, phase in
            guard isVisible else { return }
            switch phase {
            case .background:
                deleteTarget = nil
                wasInBackground = true
                viewModel.suspendInBackground()
            case .active where wasInBackground:
                wasInBackground = false
                Task { await viewModel.refresh() }
            default:
                break
            }
        }
        .onChange(of: viewModel.isCurrent) { _, current in
            if !current { deleteTarget = nil
                viewModel.retireSession()
            }
        }
        // A home added, claimed, verified or left, or a household change
        // (`homes`): the open list re-reads, its rows staying on screen.
        .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.homes, kind: .homes) }, perform: {
            await viewModel.refreshIfShown()
        })
        .onChange(of: viewModel.pendingEvent) { _, event in
            handle(event)
        }
        .alert(
            "Couldn’t delete home",
            isPresented: Binding(
                get: { viewModel.actionError != nil },
                set: { if !$0 { viewModel.actionError = nil } }
            )
        ) {
            Button("OK", role: .cancel) { viewModel.actionError = nil }
        } message: {
            Text(viewModel.actionError ?? "")
        }
    }

    /// Asked at the home's own ···.
    private func deleteQuestion(ofHome homeId: String) -> some View {
        Color.clear.confirmationDialog(
            "Delete home",
            isPresented: DialogPlace.button(homeId).isPresented($deleteTarget),
            titleVisibility: .visible,
            presenting: deleteTarget
        ) { target in
            Button("Delete", role: .destructive) {
                Task { await viewModel.deleteHome(homeId: target.homeId) }
                deleteTarget = nil
            }
            .accessibilityIdentifier("myHomesList_deleteConfirm")
            Button("Cancel", role: .cancel) { deleteTarget = nil }
        } message: { target in
            Text(
                "Are you sure you want to permanently delete “\(target.name)”? "
                    + "This removes it for all members."
            )
        }
    }

    private func handle(_ event: MyHomesListEvent?) {
        guard let event else { return }
        switch event {
        case let .confirmDelete(homeId, name):
            deleteTarget = DeleteTarget(homeId: homeId, name: name)
        }
        viewModel.pendingEvent = nil
    }

    private struct DeleteTarget: Identifiable, Equatable {
        let homeId: String
        let name: String
        var id: String {
            homeId
        }
    }
}

#Preview {
    NavigationStack { MyHomesListView() }
}
