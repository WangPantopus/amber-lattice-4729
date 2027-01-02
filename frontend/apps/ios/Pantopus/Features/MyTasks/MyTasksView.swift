//
//  MyTasksView.swift
//  Pantopus
//
//  T5.3.2 — My tasks V2. Thin wrapper around `ListOfRowsView`. The
//  shell renders the back chevron, centered "My tasks" title, trailing
//  filter icon, four tabs, the open-tab banner, the row cards (with
//  the bidder stack + status chip + footer actions), and the 56pt
//  canonical-create FAB ("Post a task"). All bespoke logic lives in
//  the ViewModel.
//

import SwiftUI

public struct MyTasksView: View {
    @State private var viewModel: MyTasksViewModel
    @Environment(\.openBeside) private var openBeside
    @State private var insights: InsightsPath?

    public init(viewModel: MyTasksViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        @Bindable var bindable = viewModel
        return ListOfRowsView(dataSource: viewModel) {
            // "Rebook a favorite helper". Renders above the list and collapses
            // to nothing when the server has no rebookable tasks, so it never
            // costs a task-less poster any vertical space.
            VStack(spacing: Spacing.s0) {
                if LaunchFeatures.openGigs {
                    VisitRequestCards(side: .sent)
                    InsightsRow(line: "Who looked, and what they offered") { insights = InsightsPath(path: "tasks") }
                }
                RebookRailView { gig in
                    viewModel.rebook(gig)
                }
                .id(viewModel.helperRefresh)
            }
        }
        .opensBeside(openBeside, placeholder: "Pick a task to see it here.", icon: .clipboardList) { row in
            [HubRoute.gigDetail(gigId: row.id), YouRoute.gigDetail(gigId: row.id)]
        }
        .modifier(TaskInsights(path: $insights) { await viewModel.refresh() })
        .accessibilityIdentifier("my-tasks")
        .onDisappear { viewModel.retire() }
        .onChange(of: viewModel.isCurrentAccount) { _, current in
            if !current { viewModel.retire() }
        }
        .sheet(isPresented: $bindable.isFilterPresented) {
            ActivityFilterSheet(
                statusTitle: viewModel.statusFilterTitle,
                statusOptions: viewModel.statusFilterOptions,
                sortOptions: viewModel.sortFilterOptions,
                filter: viewModel.activityFilter,
                onApply: { viewModel.applyFilter($0) },
                onClose: { viewModel.isFilterPresented = false }
            )
        }
    }
}

/// Insights can open another posted task. Edit the one the poster picked, even when the list is filtered.
@MainActor
struct TaskInsights: ViewModifier {
    @Binding var path: InsightsPath?
    let own: InsightDoers
    let onSaved: @MainActor () async -> Void
    @State private var editing: TaskInsightEdit?

    init(path: Binding<InsightsPath?>, own: InsightDoers = [:], onSaved: @escaping @MainActor () async -> Void) {
        _path = path
        self.own = own
        self.onSaved = onSaved
    }

    func body(content: Content) -> some View {
        content
            .opensInsights($path, own: actions)
            .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in editing = nil }
            .sheet(item: $editing) { task in
                if task.isCurrent {
                    PostGigV1View(
                        viewModel: PostGigV1ViewModel(editFromInsights: task),
                        onClose: { editing = nil },
                        onPosted: { _ in
                            editing = nil
                            Task { if task.isCurrent { await onSaved() } }
                        }
                    )
                    .presentationSizingPageOnIPad()
                    .sheetLeavesScreenColumn()
                }
            }
    }

    private var actions: InsightDoers {
        var actions = own
        let session = AuthManager.shared.requestSessionGeneration
        actions["edit_task"] = { action in
            guard let id = action.id, UUID(uuidString: id) != nil,
                  let poster = GigDetailViewModel.currentSignedInUserId() else { return }
            let task = TaskInsightEdit(id: id, poster: poster, session: session)
            if task.isCurrent { editing = task }
        }
        return actions
    }
}

#Preview {
    NavigationStack {
        MyTasksView(viewModel: MyTasksViewModel())
    }
}
