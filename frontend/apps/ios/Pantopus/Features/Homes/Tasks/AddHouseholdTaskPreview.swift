//
//  AddHouseholdTaskPreview.swift
//  Pantopus
//
//  The task being added, beside its fields on a big screen (`FormShell.livePreview`): its row as the household's task
//  list draws it, in its place among the tasks that are open already, so whoever adds it sees what is due around it and
//  who has what. An edit shows its own row alone; the form reads no other task then. The rows are pictures: nothing opens.
//

import SwiftUI

struct AddHouseholdTaskPreview: View {
    let viewModel: AddHouseholdTaskFormViewModel

    /// The open tasks shown before and after the new one; the rest are counted.
    private static let shownBefore = 3
    private static let shownAfter = 4

    var body: some View {
        let now = Date()
        let task = viewModel.taskAsTyped
        let place = viewModel.placeAmongOpenTasks(of: task)
        let earlier = viewModel.around.openTasks.prefix(place)
        let later = viewModel.around.openTasks.dropFirst(place)
        HomeFormPreview(title: "How it shows in Tasks", caption: caption(for: task), identifier: "addHouseholdTaskPreview") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                count(earlier.count - Self.shownBefore, "due before these")
                ForEach(earlier.suffix(Self.shownBefore)) { row(for: $0, now: now) }
                row(for: task, now: now, isNew: true)
                ForEach(later.prefix(Self.shownAfter)) { row(for: $0, now: now) }
                count(later.count - Self.shownAfter, "after these")
            }
            .allowsHitTesting(false)
        }
    }

    private func caption(for task: HomeTaskDTO) -> String? {
        let order = viewModel.around.openTasks.isEmpty ? nil : "Open tasks stand in the order they are due."
        let recurring = HouseholdTasksListViewModel.passes(task, tab: .recurring, now: Date()) ? "This one is under Recurring too." : nil
        let sentences = [order, recurring].compactMap { $0 }
        return sentences.isEmpty ? nil : sentences.joined(separator: " ")
    }

    @ViewBuilder private func count(_ number: Int, _ words: String) -> some View {
        if number > 0 {
            Text("\(number) more \(words)")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.horizontal, Spacing.s3)
        }
    }

    private func row(for task: HomeTaskDTO, now: Date, isNew: Bool = false) -> some View {
        var row = HouseholdTasksListViewModel.rowModel(
            id: task.id,
            projection: HouseholdTasksListViewModel.project(
                task: task,
                now: now,
                memberNames: viewModel.around.memberNames,
                viewerId: viewModel.access.openingActorId
            ),
            tab: .active,
            trailing: .none
        ) {}
        row.titleIsExample = isNew && !viewModel.hasTypedTitle
        return RowView(row: row, isOpen: isNew)
            .accessibilityElement(children: .combine)
            // The list's own row, here only to look at.
            .accessibilityRemoveTraits(.isButton)
            .accessibilityIdentifier(isNew ? "addHouseholdTaskPreview_new" : "addHouseholdTaskPreview_open")
    }
}

/// The household around the task in the form, as the form read it.
@MainActor
struct HouseholdTaskSurroundings {
    /// The open tasks in the list's order, from the read that allows adding one. None for an edit, which reads only its
    /// own task.
    var openTasks: [HomeTaskDTO] = [] {
        didSet { dueDates = openTasks.map { $0.dueAt.flatMap { HouseholdTasksListViewModel.parseDate($0) } } }
    }

    /// When each of them is due, read once rather than at every letter typed.
    private(set) var dueDates: [Date?] = []
    /// The members' names as the task list says them, the viewer's own too.
    var memberNames: [String: String] = [:]
    /// The task being edited, as it was read.
    var savedTask: HomeTaskDTO?
}

extension AddHouseholdTaskFormViewModel {
    /// Whether the task has a title yet: until then its picture says "Your task", in gray.
    var hasTypedTitle: Bool {
        !buildCreateRequest().title.isEmpty
    }

    /// What is typed and picked, as the task the server will make of it. An edited task keeps what the form doesn't
    /// change: whether it is done, and the schedule that makes the next one.
    var taskAsTyped: HomeTaskDTO {
        let typed = buildCreateRequest()
        return HomeTaskDTO(
            id: "task-as-typed",
            homeId: homeId,
            taskType: typed.taskType,
            title: typed.title.isEmpty ? "Your task" : typed.title,
            description: typed.description,
            assignedTo: typed.assignedTo,
            dueAt: typed.dueAt,
            recurrenceRule: typed.recurrenceRule,
            status: around.savedTask?.status ?? "open",
            completedAt: around.savedTask?.completedAt,
            updatedAt: around.savedTask?.updatedAt,
            automaticRecurrence: around.savedTask?.automaticRecurrence
        )
    }

    /// Where the new task goes among the open ones, in the order the server lists them (`compareHomeTasks`, home.js):
    /// by the day they are due, those without one last, and the newest first where that is the same.
    func placeAmongOpenTasks(of task: HomeTaskDTO) -> Int {
        let due = task.dueAt.flatMap(HouseholdTasksListViewModel.parseDate)
        let after = around.dueDates.firstIndex { other in
            guard let other else { return true }
            return due.map { other >= $0 } ?? false
        }
        return after ?? around.openTasks.count
    }
}
