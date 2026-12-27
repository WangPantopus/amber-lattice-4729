import SwiftUI

extension EnvironmentValues {
    /// The status the task's row shows, for a task open beside its list (`HouseholdTasksListView`).
    @Entry var householdTaskRowStatus: String?
    /// The list beside the task no longer has it: it was deleted.
    @Entry var householdTaskIsGone = false
}

/// Task browsing is independent of the editable creation form.
struct HouseholdTaskDetailView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.besideList) private var besideList
    @Environment(\.householdTaskRowStatus) private var rowStatus
    /// `listedFacts` as last read: reading the task again takes it off the screen meanwhile.
    @State private var knownFacts: [String?]?
    /// The task's version as last read, kept the same way.
    @State private var readVersion: String?
    @State private var viewModel: HouseholdTaskDetailViewModel
    @State private var isVisible = false
    @State private var mountOwner: UUID?
    @State private var mediaModel: HomeTaskMediaViewModel?
    @State private var attachmentPresentation: AttachmentPresentation?
    @State private var recurrencePresentation: RecurrencePresentation?
    @State private var gigPresentation: GigPresentation?
    private let homeId: String
    private let taskId: String
    private let onEdit: @MainActor () -> Void

    init(
        homeId: String,
        taskId: String,
        viewModel: HouseholdTaskDetailViewModel? = nil,
        onEdit: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel ?? HouseholdTaskDetailViewModel(homeId: homeId, taskId: taskId))
        self.onEdit = onEdit
        self.homeId = homeId
        self.taskId = taskId
    }

    private func dueLabel(_ value: String) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let fractional = formatter.date(from: value)
        formatter.formatOptions = [.withInternetDateTime]
        guard let date = fractional ?? formatter.date(from: value) else { return "Date unavailable" }
        return date.formatted(date: .abbreviated, time: .shortened)
    }

    var body: some View {
        HouseholdTaskBesideSchedule(
            homeId: homeId,
            taskId: taskId,
            isOn: viewModel.isCurrent && knownFacts != nil && viewModel.error == nil && recurrencePresentation == nil,
            taskVersion: readVersion,
            onChanged: { resumeCurrentScreen() },
            page: { beside in page(besideSchedule: beside) }
        )
        .navigationTitleUnlessBesideList("Task")
        .navigationBarTitleDisplayMode(.inline)
        .homeSheet(item: $attachmentPresentation) { presentation in
            HomeTaskMediaView(model: presentation.model)
        }
        .sheet(item: $recurrencePresentation, onDismiss: { resumeCurrentScreen() }, content: { presentation in
            HomeTaskRecurrenceView(model: presentation.model)
                // A card sized for this short form in the middle of an iPad window (the height is set: a Form or stack
                // doesn't pass its content's height to the card); the full sheet on phones, as before.
                .cardIdealHeight(760)
                .presentationDetentsFittingContentOnIPad([.large])
        })
        .sheet(item: $gigPresentation, onDismiss: { resumeCurrentScreen() }, content: { presentation in
            HomeTaskGigView(model: presentation.model)
                // As wide as a page on an iPad, for what helpers will see beside the form, and as tall as the form: it may
                // only say why the task can't be published. Phones as before.
                .cardIdealHeight(900)
                .presentationSizingPageFittedOnIPad([.large])
        })
        .onChange(of: listedFacts) { _, facts in
            guard let facts else { return }
            readVersion = viewModel.task?.updatedAt
            if let knownFacts, knownFacts != facts { besideList?.itemChanged() }
            knownFacts = facts
        }
        .onChange(of: rowStatus) { _, status in
            // Checked off in its row, or put back: the page reads it again.
            if let status, let task = viewModel.task, task.status != status { resumeCurrentScreen() }
        }
        .onAppear { isVisible = true
            attachIfNeeded()
        }
        .task {
            guard !Task.isCancelled, scenePhase == .active else { return }
            attachIfNeeded()
            await viewModel.load()
        }
        .onChange(of: scenePhase) { _, phase in
            guard isVisible else { return }
            if phase == .active { resumeCurrentScreen() } else { viewModel.suspend() }
        }
        .onChange(of: viewModel.loading) { _, loading in
            if !loading, isVisible, viewModel.isCurrent, viewModel.task != nil || viewModel.error != nil {
                DeepLinkRouter.shared.completeHomeTaskArrival(homeId: homeId, taskId: taskId)
            }
        }
        .onChange(of: viewModel.isCurrent) { _, current in
            viewModel.accessChanged()
            if !current { mediaModel?.retire()
                mediaModel = nil
                attachmentPresentation = nil
                recurrencePresentation?.model.retire()
                recurrencePresentation = nil
                gigPresentation?.model.retire()
                gigPresentation = nil
            }
        }
        .onDisappear { isVisible = false
            if let owner = mountOwner {
                mountOwner = nil
                if viewModel.detachView(owner) {
                    DeepLinkRouter.shared.completeHomeTaskArrival(homeId: homeId, taskId: taskId)
                }
            }
            if attachmentPresentation == nil { mediaModel?.retire()
                mediaModel = nil
            }
        }
    }

    /// The task itself. `besideSchedule`: its repeat schedule stands past it.
    private func page(besideSchedule: Bool) -> some View {
        Group {
            if viewModel.loading {
                ProgressView("Loading task…")
            } else if let task = viewModel.task, viewModel.isCurrent {
                Form {
                    Section {
                        Text(task.title).font(.headline)
                        if let description = task.description, !description.isEmpty { Text(description) }
                    }
                    details(task)
                    actions(task, besideSchedule: besideSchedule)
                }
                .refreshable {
                    guard isVisible, scenePhase == .active else { return }
                    await viewModel.load()
                }
            } else {
                ContentUnavailableView {
                    Label("Task unavailable", systemImage: "checklist")
                } description: {
                    Text(viewModel.error ?? "This task is unavailable.")
                } actions: {
                    if viewModel.isCurrent {
                        Button("Retry") { resumeCurrentScreen() }
                    }
                }
            }
        }
        .accessibilityIdentifier("householdTaskDetail")
    }

    private func details(_ task: HomeTaskDTO) -> some View {
        Section("Details") {
            LabeledContent("Status", value: task.status.replacingOccurrences(of: "_", with: " ").capitalized)
            if let priority = task.priority { LabeledContent("Priority", value: priority.capitalized) }
            if let due = task.dueAt { LabeledContent("Due", value: dueLabel(due)) }
            if let assignee = viewModel.assignee { LabeledContent("Assigned to", value: assignee) }
            if let automatic = task.automaticRecurrence {
                Text(automatic.label)
            } else if let recurrence = HouseholdTasksListViewModel.humanRecurrence(rule: task.recurrenceRule) {
                LabeledContent("Repeat preference", value: recurrence)
                Text("Automatic repeats are off.").font(.caption)
            }
            if task.capabilities?.canComplete == true {
                Button(task.status == "done" ? "Mark not done" : "Mark done") {
                    Task { await viewModel.toggleDone() }
                }
                .disabled(viewModel.acting)
                .accessibilityIdentifier("householdTaskDetail.complete")
            }
        }
    }

    @ViewBuilder private func actions(_ task: HomeTaskDTO, besideSchedule: Bool) -> some View {
        Section {
            // Not beside the schedule itself.
            if !besideSchedule {
                Button("Repeat schedule") {
                    guard viewModel.isCurrent, isVisible else { return }
                    recurrencePresentation = RecurrencePresentation(model: HomeTaskRecurrenceViewModel(
                        homeId: homeId,
                        taskId: taskId
                    ))
                }.accessibilityIdentifier("householdTaskDetail.recurrence")
            }
            Button("Private attachments") {
                guard viewModel.isCurrent, isVisible else { return }
                if mediaModel == nil { mediaModel = HomeTaskMediaViewModel(homeId: homeId, taskId: taskId) }
                if let mediaModel { attachmentPresentation = AttachmentPresentation(model: mediaModel) }
            }
            .accessibilityIdentifier("householdTaskDetail.attachments")
        }
        if task.capabilities?.canEdit == true {
            Section {
                // Launch cut #4 (Open gigs): publishing a household task as
                // an open Gig is hidden; Edit task stays.
                if LaunchFeatures.openGigs {
                    Button("Review Gig publication") {
                        guard viewModel.isCurrent, isVisible else { return }
                        gigPresentation = GigPresentation(model: HomeTaskGigViewModel(homeId: homeId, taskId: taskId))
                    }.disabled(viewModel.acting).accessibilityIdentifier("householdTaskDetail.gig")
                }
                Button("Edit task") { Task { await viewModel.edit(onAllowed: onEdit) } }
                    .disabled(viewModel.acting)
            }
        }
    }

    /// Present the model atomically. A separate Boolean can present the sheet
    /// before SwiftUI observes the lazily initialized model, leaving it empty.
    private struct AttachmentPresentation: Identifiable {
        let id = UUID()
        let model: HomeTaskMediaViewModel
    }

    private struct GigPresentation: Identifiable {
        let id = UUID()
        let model: HomeTaskGigViewModel
    }

    private struct RecurrencePresentation: Identifiable {
        let id = UUID()
        let model: HomeTaskRecurrenceViewModel
    }

    /// What the household's list shows of this task: a change here (done, a new repeat) reads the rows beside it again.
    private var listedFacts: [String?]? {
        viewModel.task.map { task in
            [task.title, task.status, task.priority, task.dueAt, task.assignedTo, task.recurrenceRule, task.automaticRecurrence?.label]
        }
    }

    private func resumeCurrentScreen() {
        let revision = viewModel.activationRevision
        Task {
            guard isVisible, scenePhase == .active else { return }
            await viewModel.resume(ifCurrent: revision)
        }
    }

    private func attachIfNeeded() {
        if mountOwner == nil { mountOwner = viewModel.attachView() }
    }
}
