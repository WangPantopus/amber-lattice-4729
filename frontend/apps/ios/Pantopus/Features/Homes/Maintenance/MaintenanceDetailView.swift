//
//  MaintenanceDetailView.swift
//  Pantopus
//
//  P2.9 — Read-only detail surface for a single maintenance entry.
//  Built on the shared `ContentDetailShell`. Reads the parent
//  maintenance list to find the row by id (the backend has no
//  GET-by-id endpoint today; the list is small enough that
//  re-fetching is cheap, mirroring `BillDetailView`).
//
//  The shell renders: category-tinted header + key/value detail grid +
//  vendor + cost + completion date + notes block + saved receipt. Bottom actions are Edit + Delete; both wired via
//  the existing `PUT /api/homes/:id/maintenance/:taskId` and
//  `DELETE /api/homes/:id/maintenance/:taskId` endpoints.
//

// swiftlint:disable file_length

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class MaintenanceDetailViewModel {
    enum State: Equatable {
        case loading
        case loaded(MaintenanceTaskDTO)
        case error(message: String)
    }

    private(set) var state: State = .loading
    private(set) var isMutating: Bool = false
    private(set) var actionError: String?
    private(set) var canManage = false

    let homeId: String
    private let taskId: String
    private let api: APIClient
    private let store: ScreenStore
    private let authority: HomeDashboardAccess
    private let draftStore: MaintenanceDraftStore
    private let onChanged: @Sendable () -> Void
    private let onDeleted: @Sendable () -> Void

    init(
        homeId: String,
        taskId: String,
        api: APIClient = .shared,
        draftStore: MaintenanceDraftStore = .shared,
        onChanged: @escaping @Sendable () -> Void = {},
        onDeleted: @escaping @Sendable () -> Void = {}
    ) {
        self.homeId = homeId
        self.taskId = taskId
        self.api = api
        store = ScreenStore.store(for: api)
        authority = HomeDashboardAccess(homeId: homeId, api: api)
        self.draftStore = draftStore
        self.onChanged = onChanged
        self.onDeleted = onDeleted
        // The entry from the log's kept copy (Instant Screens), for household access only.
        if HomeCopyGate.showsCopy(homeId: homeId, store: store),
           let task = store.peek(HomesEndpoints.maintenance(homeId: homeId), as: GetHomeMaintenanceResponse.self)?
           .value.tasks.first(where: { $0.id == taskId }) {
            state = .loaded(task)
        }
    }

    var draft: MaintenanceDraft? {
        draftStore.draft(for: taskId)
    }

    func load() async {
        await fetch(force: false)
    }

    func refresh() async {
        await fetch(force: true)
    }

    func delete() async {
        guard !isMutating else { return }
        isMutating = true
        actionError = nil
        defer { isMutating = false }
        do {
            _ = try await api.request(
                HomesEndpoints.deleteMaintenance(homeId: homeId, taskId: taskId)
            )
            draftStore.remove(id: taskId)
            store.markStale(topics: [ScreenTopic.home(homeId)])
            Analytics.track(.ctaMaintenanceDelete(result: .success))
            onChanged()
            onDeleted()
        } catch {
            Analytics.track(.ctaMaintenanceDelete(result: .error))
            actionError = (error as? APIError)?.errorDescription
                ?? "Couldn't delete this maintenance entry."
        }
    }

    /// The log through the screen store (the list's entry): at once when fresh, read again when out of date.
    private func fetch(force: Bool) async {
        async let permissions: Void = refreshPermissions()
        await fetchEntry(force: force)
        await permissions
    }

    private func refreshPermissions() async {
        canManage = false
        canManage = await (try? authority.read().access?.canManageMaintenance) == true
    }

    private func fetchEntry(force: Bool) async {
        let household = HomeCopyGate.showsCopy(homeId: homeId, store: store)
        let gate: @Sendable (GetHomeMaintenanceResponse) -> Bool = { _ in household }
        do {
            let response = try await store.load(
                HomesEndpoints.maintenance(homeId: homeId),
                as: GetHomeMaintenanceResponse.self,
                kind: .homes,
                topics: [ScreenTopic.home(homeId)],
                force: force || !household,
                showsBeforeRecheck: gate
            ).value
            guard let task = response.tasks.first(where: { $0.id == taskId }) else {
                state = .error(message: "This maintenance entry is no longer available.")
                return
            }
            state = .loaded(task)
        } catch is CancellationError {
            return
        } catch {
            // A failed refresh keeps the entry on screen; a refusal shows the error.
            if case .loaded = state, !ScreenStore.isRefusal(error) { return }
            state = .error(
                message: (error as? APIError)?.errorDescription
                    ?? "Couldn't load this maintenance entry."
            )
        }
    }
}

public struct MaintenanceDetailView: View {
    @State private var viewModel: MaintenanceDetailViewModel
    @State private var showDeleteConfirm: Bool = false
    @State private var receiptId: String?
    private let onBack: @Sendable () -> Void
    private let onEdit: @Sendable () -> Void

    public init(
        homeId: String,
        taskId: String,
        onBack: @escaping @Sendable () -> Void,
        onEdit: @escaping @Sendable () -> Void,
        onChanged: @escaping @Sendable () -> Void = {}
    ) {
        let backHandler = onBack
        _viewModel = State(initialValue: MaintenanceDetailViewModel(
            homeId: homeId,
            taskId: taskId,
            onChanged: onChanged
        ) { Task { @MainActor in backHandler() } })
        self.onBack = onBack
        self.onEdit = onEdit
    }

    public var body: some View {
        Group {
            switch viewModel.state {
            case .loading:
                LoadingBody(onBack: onBack)
            case let .loaded(task):
                LoadedBody(
                    task: task,
                    draft: viewModel.draft,
                    isMutating: viewModel.isMutating,
                    canManage: viewModel.canManage,
                    actionError: viewModel.actionError,
                    onBack: onBack,
                    onEdit: onEdit,
                    onReceipt: { receiptId = task.documentId },
                    onDelete: { showDeleteConfirm = true }
                )
            case let .error(message):
                let vm = viewModel
                ErrorBody(
                    message: message,
                    onBack: onBack
                ) { Task { await vm.refresh() } }
            }
        }
        .background(Theme.Color.appBg.ignoresSafeArea())
        .accessibilityIdentifier("maintenanceDetail")
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .onAppear { Analytics.track(.screenMaintenanceDetailViewed) }
        .task { await viewModel.load() }
        .sheet(isPresented: Binding(get: { receiptId != nil }, set: { if !$0 { receiptId = nil } })) {
            if let receiptId {
                DocumentDetailView(homeId: viewModel.homeId, documentId: receiptId, onBack: dismissReceipt)
                    .closesOnEscape("Back", perform: dismissReceipt)
                    // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before.
                    .presentationSizingPageOnIPad()
            }
        }
        // Someone changed this Home (`sync:changed`) or the socket came back: re-check the open entry,
        // which stays on screen meanwhile (Instant Screens).
        .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.home(viewModel.homeId), kind: .homes) }, perform: {
            await viewModel.load()
        })
        .confirmationDialog(
            "Delete this maintenance entry?",
            isPresented: $showDeleteConfirm,
            titleVisibility: .visible
        ) {
            Button("Delete", role: .destructive) {
                Task { await viewModel.delete() }
            }
            .accessibilityIdentifier("maintenanceDetail_deleteConfirm")
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("It won't appear in the maintenance log anymore.")
        }
    }

    private func dismissReceipt() {
        receiptId = nil
    }
}

// MARK: - Shells

private struct LoadingBody: View {
    let onBack: () -> Void

    var body: some View {
        ContentDetailShell(
            title: "Maintenance",
            onBack: onBack,
            header: {
                Shimmer(height: 100, cornerRadius: Radii.lg)
                    .padding(.horizontal, Spacing.s4)
            },
            body: {
                VStack(spacing: Spacing.s3) {
                    Shimmer(height: 60, cornerRadius: Radii.md)
                    Shimmer(height: 60, cornerRadius: Radii.md)
                    Shimmer(height: 120, cornerRadius: Radii.md)
                }
                .padding(.horizontal, Spacing.s4)
            }
        )
        .headerBeside()
    }
}

private struct ErrorBody: View {
    let message: String
    let onBack: () -> Void
    let onRetry: () -> Void

    var body: some View {
        ContentDetailShell(
            title: "Maintenance",
            onBack: onBack,
            header: { EmptyView() },
            body: {
                EmptyState(
                    icon: .alertCircle,
                    headline: "Couldn't load this entry",
                    subcopy: message,
                    cta: EmptyState.CTA(title: "Try again") {
                        onRetry()
                    }
                )
                .homeStateFrame()
            }
        )
    }
}

private struct LoadedBody: View {
    let task: MaintenanceTaskDTO
    let draft: MaintenanceDraft?
    let isMutating: Bool
    let canManage: Bool
    let actionError: String?
    let onBack: @Sendable () -> Void
    let onEdit: @Sendable () -> Void
    let onReceipt: () -> Void
    let onDelete: () -> Void

    var body: some View {
        let projection = MaintenanceListViewModel.project(task: task, now: Date())
        return ContentDetailShell(
            title: "Maintenance",
            onBack: onBack,
            header: {
                MaintenanceHeader(task: task, projection: projection)
                    .padding(.horizontal, Spacing.s4)
            },
            body: {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    DetailGrid(task: task, draft: draft)
                    if let notes = task.notes, !notes.isEmpty {
                        NotesBlock(notes: notes)
                    }
                    if task.documentId != nil {
                        Button(action: onReceipt) { ReceiptRow() }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("maintenanceDetail_receipt")
                    }
                    if let actionError {
                        Text(actionError)
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.error)
                            .accessibilityIdentifier("maintenanceDetail_actionError")
                    }
                    if canManage {
                        DetailActions(
                            isMutating: isMutating,
                            onEdit: onEdit,
                            onDelete: onDelete
                        )
                    }
                }
                .padding(.horizontal, Spacing.s4)
            }
        )
        // On a big screen: the job and its cost in a panel, its details, notes and receipt beside it.
        .headerBeside()
    }
}

// MARK: - Sub-views

/// What the entry's page says, for the form that writes it (`FormShell.livePreview`): a picture, with nothing to press.
struct MaintenanceEntryPicture: View {
    let task: MaintenanceTaskDTO
    let draft: MaintenanceDraft

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            MaintenanceHeader(
                task: task,
                projection: MaintenanceListViewModel.project(task: task, now: Date()),
                example: task.task.isEmpty ? "Your entry" : nil
            )
            DetailGrid(task: task, draft: draft)
            if let notes = task.notes, !notes.isEmpty {
                NotesBlock(notes: notes)
            }
            if task.documentId != nil {
                ReceiptRow()
            }
        }
        .allowsHitTesting(false)
    }
}

private struct ReceiptRow: View {
    var body: some View {
        HStack(spacing: Spacing.s3) {
            Icon(.fileText, size: 20, color: Theme.Color.primaryInk)
            Text("View receipt")
                .pantopusTextStyle(.body)
            Spacer()
            Icon(.chevronRight, size: 18, color: Theme.Color.appTextSecondary)
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md))
        .pointerCardHover(cornerRadius: Radii.md)
    }
}

private struct MaintenanceHeader: View {
    let task: MaintenanceTaskDTO
    let projection: MaintenanceRowProjection
    /// In the title's place, gray, while none is typed.
    var example: String?

    var body: some View {
        let category = projection.category
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.md)
                        .fill(category.background)
                        .frame(width: 48, height: 48)
                    Icon(category.icon, size: 24, color: category.foreground)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(example ?? projection.title)
                        .pantopusTextStyle(.h3)
                        .foregroundStyle(example == nil ? Theme.Color.appText : Theme.Color.appTextMuted)
                        .accessibilityAddTraits(.isHeader)
                    Text(category == .landscape ? "Yard" : category.label)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s0)
                Text(projection.amount)
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
            }
            StatusChip(projection.chipText, variant: projection.chipVariant, icon: projection.chipIcon)
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg)
                .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
        )
    }
}

private struct DetailGrid: View {
    let task: MaintenanceTaskDTO
    let draft: MaintenanceDraft?

    var body: some View {
        VStack(spacing: Spacing.s0) {
            row(label: "Status", value: task.status.capitalized.replacingOccurrences(of: "_", with: " "))
            divider
            row(label: "Done by", value: performedByValue)
            if let completed = task.performedAt.flatMap(MaintenanceListViewModel.parseDate) {
                divider
                row(label: "Completed on", value: completed.formatted(date: .abbreviated, time: .omitted))
            }
            if let contact = task.performerContact, !contact.isEmpty {
                divider
                row(label: "Contact", value: contact)
            }
            if let due = MaintenanceListViewModel.formatDateShort(iso: task.dueDate) {
                divider
                row(label: "Next due", value: due)
            }
            divider
            row(label: "Recurrence", value: recurrenceLabel)
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg)
                .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
        )
    }

    private var performedByValue: String {
        let trimmedVendor = task.vendor?.trimmingCharacters(in: .whitespaces) ?? ""
        if let draft {
            let storedVendor = draft.performedBy == .self ? "" : draft.performerName.trimmingCharacters(in: .whitespaces)
            guard storedVendor == trimmedVendor else { return trimmedVendor.isEmpty ? "The household" : trimmedVendor }
            switch draft.performedBy {
            // The draft is this phone's own: they entered it.
            case .self: return "You"
            case .member:
                let trimmed = draft.performerName.trimmingCharacters(in: .whitespaces)
                return trimmed.isEmpty ? "The household" : trimmed
            case .contractor:
                let trimmed = draft.performerName.trimmingCharacters(in: .whitespaces)
                return trimmed.isEmpty ? "A pro" : trimmed
            }
        }
        return trimmedVendor.isEmpty ? "The household" : trimmedVendor
    }

    private var recurrenceLabel: String {
        switch task.recurrence {
        case "one_time": "One-time"
        case "monthly": "Monthly"
        case "quarterly": "Quarterly"
        case "yearly": "Yearly"
        case "weekly": "Weekly"
        default: task.recurrence.capitalized
        }
    }

    private func row(label: String, value: String) -> some View {
        HStack {
            Text(label)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer()
            Text(value)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appText)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
    }

    private var divider: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
    }
}

private struct NotesBlock: View {
    let notes: String

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Notes", style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Text(notes)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(Spacing.s4)
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg)
                        .stroke(Theme.Color.appBorderSubtle, lineWidth: 1)
                )
                .accessibilityIdentifier("maintenanceDetail_notes")
        }
    }
}

private struct DetailActions: View {
    let isMutating: Bool
    let onEdit: () -> Void
    let onDelete: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s3) {
            Button(action: onEdit) {
                HStack(spacing: Spacing.s2) {
                    Icon(.pencil, size: 16, color: Theme.Color.primaryInk)
                    Text("Edit")
                        .pantopusTextStyle(.body)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.primaryInk)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Theme.Color.primary50)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .disabled(isMutating)
            .accessibilityIdentifier("maintenanceDetail_edit")

            Button(role: .destructive, action: onDelete) {
                HStack(spacing: Spacing.s2) {
                    Icon(.trash2, size: 16, color: Theme.Color.error)
                    Text("Delete")
                        .pantopusTextStyle(.body)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.error)
                }
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Theme.Color.errorBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .disabled(isMutating)
            .accessibilityIdentifier("maintenanceDetail_delete")
        }
    }
}

#Preview {
    MaintenanceDetailView(
        homeId: "preview",
        taskId: "preview-task",
        onBack: {},
        onEdit: {}
    )
}
