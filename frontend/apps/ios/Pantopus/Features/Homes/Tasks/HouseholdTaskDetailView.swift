import SwiftUI

/// Task browsing is independent of the editable creation form.
struct HouseholdTaskDetailView: View {
    @Environment(\.scenePhase) private var scenePhase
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
        Group {
            if viewModel.loading {
                ProgressView("Loading task…")
            } else if let task = viewModel.task, viewModel.isCurrent {
                Form {
                    Section {
                        Text(task.title).font(.headline)
                        if let description = task.description, !description.isEmpty { Text(description) }
                    }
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
                    Section {
                        Button("Repeat schedule") {
                            guard viewModel.isCurrent, isVisible else { return }
                            recurrencePresentation = RecurrencePresentation(model: HomeTaskRecurrenceViewModel(
                                homeId: homeId,
                                taskId: taskId
                            ))
                        }.accessibilityIdentifier("householdTaskDetail.recurrence")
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
        .navigationTitle("Task")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("householdTaskDetail")
        .sheet(item: $attachmentPresentation) { presentation in
            HomeTaskMediaView(model: presentation.model)
                // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before. The
                // screen's reading-column margins don't apply inside it, so a bar that spans the window stays on the sheet.
                .environment(\.readableColumnInsets, .zero)
                .presentationSizingPageOnIPad()
        }
        .sheet(item: $recurrencePresentation, onDismiss: { resumeCurrentScreen() }, content: { presentation in
            HomeTaskRecurrenceView(model: presentation.model)
                // A card sized for this short form in the middle of an iPad window (the height is set: a Form or stack
                // doesn't pass its content's height to the card); the full sheet on phones, as before.
                .frame(idealHeight: 760)
                .presentationDetentsFittingContentOnIPad([.large])
        })
        .sheet(item: $gigPresentation, onDismiss: { resumeCurrentScreen() }, content: { presentation in
            HomeTaskGigView(model: presentation.model)
                // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before. The
                // screen's reading-column margins don't apply inside it, so a bar that spans the window stays on the sheet.
                .environment(\.readableColumnInsets, .zero)
                .presentationSizingPageOnIPad()
        })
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
