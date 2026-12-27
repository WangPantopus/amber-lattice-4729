//
//  HouseholdTasksListView.swift
//  Pantopus
//
//  T6.3c — Concrete List-of-Rows screen backed by
//  `HouseholdTasksListViewModel`. Wired to `GET /api/homes/:id/tasks`
//  (route `backend/routes/home.js:4170`).
//
//  Distinct from `MyTasksView` (T5.3.2) which lists the user's
//  posted-to-neighbours gigs reached via `me.gigs`.
//

import SwiftUI

struct HouseholdTasksListView: View {
    @State private var viewModel: HouseholdTasksListViewModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openBeside) private var openBeside
    @State private var deleteTarget: DeleteTarget?
    @State private var isVisible = false
    private let isActive: Bool

    init(viewModel: HouseholdTasksListViewModel, isActive: Bool = true) {
        self.isActive = isActive
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        ListOfRowsView(dataSource: viewModel)
            .opensTasks(beside: openBeside, of: viewModel)
            .rowDialogs { row in AnyView(deleteQuestion(ofTask: row.id)) }
            .accessibilityIdentifier("householdTasksList")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .onAppear { isVisible = true
                Analytics.track(.screenHouseholdTasksViewed)
            }
            .onDisappear { isVisible = false
                viewModel.suspend()
                deleteTarget = nil
            }
            .onChange(of: isActive) { _, active in
                // NavigationStack can retain the list without another appearance
                // callback. Reload from the server when Back makes it current.
                if active { resumeCurrentScreen() } else {
                    viewModel.suspend()
                    deleteTarget = nil
                }
            }
            .onChange(of: scenePhase) { _, phase in
                guard isVisible, isActive else { return }
                if phase == .active {
                    resumeCurrentScreen()
                } else { viewModel.suspend()
                    deleteTarget = nil
                }
            }
            .onChange(of: viewModel.isCurrent) { _, _ in viewModel.accessChanged() }
            .onChange(of: viewModel.hasLoadedContent) { _, loaded in if !loaded { deleteTarget = nil } }
            .onChange(of: viewModel.pendingEvent) { _, event in
                handle(event)
            }
            .alert(
                "Task action unavailable",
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

    /// Asked at the task's own buttons.
    private func deleteQuestion(ofTask taskId: String) -> some View {
        Color.clear.confirmationDialog(
            "Delete task",
            isPresented: DialogPlace.button(taskId).isPresented($deleteTarget),
            titleVisibility: .visible,
            presenting: deleteTarget
        ) { target in
            Button("Delete", role: .destructive) {
                Task { await viewModel.deleteTask(taskId: target.taskId) }
                deleteTarget = nil
            }
            .accessibilityIdentifier("householdTasksList_deleteConfirm")
            Button("Cancel", role: .cancel) { deleteTarget = nil }
        } message: { target in
            Text("Delete “\(target.title)”? This can’t be undone.")
        }
    }

    private func resumeCurrentScreen() {
        let revision = viewModel.activationRevision
        Task {
            guard isActive, scenePhase == .active else { return }
            await viewModel.resume(ifCurrent: revision)
        }
    }

    private func handle(_ event: HouseholdTasksListEvent?) {
        guard let event else { return }
        switch event {
        case let .confirmDelete(taskId, title):
            deleteTarget = DeleteTarget(taskId: taskId, title: title)
        }
        viewModel.pendingEvent = nil
    }

    private struct DeleteTarget: Identifiable, Equatable {
        let taskId: String
        let title: String
        var id: String {
            taskId
        }
    }
}

#Preview {
    NavigationStack {
        HouseholdTasksListView(viewModel: HouseholdTasksListViewModel(homeId: "preview"))
    }
}

private extension ListOfRowsView {
    /// On a big screen a task opens beside the list, told its row's status: the row's checkbox changes it too.
    func opensTasks(beside openBeside: OpenBeside?, of viewModel: HouseholdTasksListViewModel) -> Self {
        guard let openBeside else { return self }
        return opensBeside(placeholder: "Pick a task to see it here.", icon: .listChecks) { row in
            guard let screen = openBeside(
                HubRoute.householdTaskDetail(homeId: viewModel.homeId, taskId: row.id),
                YouRoute.householdTaskDetail(homeId: viewModel.homeId, taskId: row.id)
            ) else { return nil }
            return AnyView(
                screen
                    .environment(\.householdTaskRowStatus, viewModel.status(ofTask: row.id))
                    .environment(\.householdTaskIsGone, viewModel.isGone(task: row.id))
            )
        }
    }
}
